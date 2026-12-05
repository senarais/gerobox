-- Supabase-native (tanpa Prisma) & siap Vercel serverless.
-- Diterapkan via Supabase MCP `apply_migration`; file ini adalah sumber kebenaran di repo.

-- 1. Bookkeeping Prisma tidak dipakai lagi.
DROP TABLE IF EXISTS public."_prisma_migrations";

-- 2. TIMESTAMP -> TIMESTAMPTZ: supabase-js/PostgREST mengembalikan `timestamp` tanpa zona waktu
--    sehingga `new Date()` di JS akan salah membaca sebagai jam lokal. Data lama disimpan UTC.
ALTER TABLE public.devices
  ALTER COLUMN last_heartbeat_at TYPE timestamptz USING last_heartbeat_at AT TIME ZONE 'UTC',
  ALTER COLUMN pairing_initiated_at TYPE timestamptz USING pairing_initiated_at AT TIME ZONE 'UTC',
  ALTER COLUMN registered_at TYPE timestamptz USING registered_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now(),
  ADD COLUMN last_challenge_at timestamptz;
ALTER TABLE public.campaigns
  ALTER COLUMN ends_at TYPE timestamptz USING ends_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.campaign_devices
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.play_logs
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.screenshots
  ALTER COLUMN captured_at TYPE timestamptz USING captured_at AT TIME ZONE 'UTC',
  ALTER COLUMN captured_at SET DEFAULT now();
ALTER TABLE public.settlements
  ALTER COLUMN unlock_at TYPE timestamptz USING unlock_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.auth_nonces
  ALTER COLUMN expires_at TYPE timestamptz USING expires_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.sync_cursors
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC',
  ALTER COLUMN updated_at SET DEFAULT now();

-- 3. updated_at otomatis (dulu @updatedAt Prisma di sisi aplikasi).
CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER devices_set_updated_at BEFORE UPDATE ON public.devices FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER campaigns_set_updated_at BEFORE UPDATE ON public.campaigns FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER settlements_set_updated_at BEFORE UPDATE ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER sync_cursors_set_updated_at BEFORE UPDATE ON public.sync_cursors FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Random Challenge Screenshot persisten (serverless tidak punya memori bersama).
CREATE TABLE public.capture_challenges (
  nonce          VARCHAR(64) PRIMARY KEY,
  device_address VARCHAR(42) NOT NULL REFERENCES public.devices(address) ON DELETE CASCADE,
  campaign_id    BIGINT NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  expires_at     timestamptz NOT NULL,
  used           BOOLEAN NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX capture_challenges_device_address_idx ON public.capture_challenges(device_address);
CREATE INDEX capture_challenges_campaign_id_idx ON public.capture_challenges(campaign_id);
CREATE INDEX capture_challenges_expires_at_idx ON public.capture_challenges(expires_at);
ALTER TABLE public.capture_challenges ENABLE ROW LEVEL SECURITY;

-- Index FK yang ditandai advisor.
CREATE INDEX play_logs_settlement_id_idx ON public.play_logs(settlement_id);
CREATE INDEX settlements_device_address_idx ON public.settlements(device_address);

-- 5. RPC atomik (pengganti transaksi Prisma + SELECT ... FOR UPDATE).

-- POST /logs: simpan 1 PlayLog. Aturan #1-#5 & #7 dievaluasi di aplikasi (crypto/timezone);
-- Aturan #6 (seq & rate limit) dicek ulang di bawah row lock agar batch paralel tidak balapan.
-- Mengembalikan reject_reason final (NULL = VALID).
CREATE OR REPLACE FUNCTION public.record_play_log(
  p jsonb, p_signature text, p_reason text, p_demo boolean, p_server_now bigint
) RETURNS text
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_device   text   := p->>'device';
  v_campaign bigint := (p->>'campaignId')::bigint;
  v_seq      bigint := (p->>'seq')::bigint;
  v_played   bigint := (p->>'playedAt')::bigint;
  v_dur      int    := (p->>'durationSec')::int;
  v_shot     text   := p->>'screenshotHash';
  v_zero     text   := '0x0000000000000000000000000000000000000000000000000000000000000000';
  v_reason   text   := p_reason;
  d          public.devices%ROWTYPE;
  v_hs       bigint;
  v_cnt      int;
  v_linked   boolean;
  v_url      text;
BEGIN
  SELECT * INTO d FROM public.devices WHERE address = v_device FOR UPDATE;
  IF NOT FOUND THEN
    RETURN v_reason; -- FK play_logs -> devices: tidak bisa disimpan
  END IF;

  -- Aturan #6 mendahului #7, jadi dicek ulang bila hasil awal VALID atau ANOMALY.
  IF v_reason IS NULL OR v_reason = 'ANOMALY_BSSID_EDID' THEN
    IF v_seq <= d.last_seq THEN
      v_reason := 'INVALID_SEQ_REPLAY';
    ELSE
      v_hs := v_played - (v_played % 3600);
      SELECT count(*) INTO v_cnt FROM public.play_logs
        WHERE device_address = v_device AND status = 'VALID' AND played_at >= v_hs AND played_at < v_hs + 3600;
      IF v_played > p_server_now + 120
         OR v_played < p_server_now - 86400
         OR v_played < d.last_played_at + (CASE WHEN p_demo THEN 3 ELSE v_dur END)
         OR (NOT p_demo AND v_cnt >= d.max_slots_per_hour) THEN
        v_reason := 'RATE_LIMIT_EXCEEDED';
      END IF;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.campaigns WHERE id = v_campaign) THEN
    RETURN v_reason; -- FK play_logs -> campaigns: tidak bisa disimpan
  END IF;
  v_linked := EXISTS (SELECT 1 FROM public.campaign_devices WHERE campaign_id = v_campaign AND device_address = v_device);
  IF v_shot <> v_zero THEN
    SELECT url INTO v_url FROM public.screenshots
      WHERE device_address = v_device AND sha256 = v_shot ORDER BY captured_at DESC LIMIT 1;
  END IF;

  INSERT INTO public.play_logs (
    device_address, campaign_id, seq, played_at, duration_sec, hdmi_connected, media_hash, edid_hash,
    wifi_bssid_hash, screenshot_hash, screenshot_url, signature, status, reject_reason
  ) VALUES (
    v_device, v_campaign, v_seq, v_played, v_dur, (p->>'hdmiConnected')::boolean, p->>'mediaHash', p->>'edidHash',
    p->>'wifiBssidHash', v_shot, v_url, p_signature,
    (CASE WHEN v_reason IS NULL THEN 'VALID' ELSE 'REJECTED' END)::public."PlayLogStatus",
    v_reason::public."RejectReason"
  );

  IF v_linked AND v_shot <> v_zero THEN
    UPDATE public.campaign_devices SET first_play_captured = true
      WHERE campaign_id = v_campaign AND device_address = v_device;
  END IF;
  IF v_reason IS NULL THEN
    UPDATE public.devices SET last_seq = v_seq, last_played_at = v_played WHERE address = v_device;
  ELSIF v_reason = 'ANOMALY_BSSID_EDID' THEN
    UPDATE public.devices SET anomaly_flag = true WHERE address = v_device;
  END IF;
  RETURN v_reason;
END $$;

-- POST /campaigns: kuota slot dicek & disimpan di bawah row lock device (anti-oversell, PRD Backend §5.2 #3).
CREATE OR REPLACE FUNCTION public.register_campaign(c jsonb, p_devices text[]) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id    bigint := (c->>'id')::bigint;
  v_start int    := (c->>'slot_start_hour')::int;
  v_end   int    := (c->>'slot_end_hour')::int;
  v_spr   int    := (c->>'slots_per_hour')::int;
  v_dev   text;
  v_max   int;
  v_used  int;
  h       int;
BEGIN
  PERFORM 1 FROM public.devices WHERE address = ANY (p_devices) ORDER BY address FOR UPDATE;

  IF EXISTS (SELECT 1 FROM public.campaign_devices WHERE campaign_id = v_id)
     OR EXISTS (SELECT 1 FROM public.campaigns WHERE id = v_id AND media_cid <> '') THEN
    RAISE EXCEPTION 'CAMPAIGN_ALREADY_REGISTERED' USING ERRCODE = 'P0001';
  END IF;

  FOREACH v_dev IN ARRAY p_devices LOOP
    SELECT max_slots_per_hour INTO v_max FROM public.devices WHERE address = v_dev;
    FOR h IN v_start..v_end LOOP
      SELECT coalesce(sum(cc.slots_per_hour), 0) INTO v_used
        FROM public.campaign_devices cd
        JOIN public.campaigns cc ON cc.id = cd.campaign_id
        WHERE cd.device_address = v_dev
          AND cc.status = 'ACTIVE'
          AND cc.ends_at > now()
          AND cc.budget - cc.spent_amount >= cc.price_per_play
          AND h BETWEEN cc.slot_start_hour AND cc.slot_end_hour;
      IF v_used + v_spr > v_max THEN
        RAISE EXCEPTION 'SLOT_CAPACITY_EXCEEDED' USING ERRCODE = 'P0001',
          DETAIL = json_build_object('deviceAddress', v_dev, 'hour', h, 'availableSlots', greatest(0, v_max - v_used),
                                     'requestedSlots', v_spr, 'maxSlots', v_max)::text;
      END IF;
    END LOOP;
  END LOOP;

  INSERT INTO public.campaigns (
    id, advertiser, title, media_cid, media_url, media_hash, media_type, format, duration_sec, slot_tier,
    slot_start_hour, slot_end_hour, slots_per_hour, price_per_play, budget, ends_at, status, tx_hash
  ) VALUES (
    v_id, c->>'advertiser', c->>'title', c->>'media_cid', c->>'media_url', c->>'media_hash',
    (c->>'media_type')::public."MediaType", (c->>'format')::public."AdFormat", (c->>'duration_sec')::int,
    (c->>'slot_tier')::public."SlotTier", v_start, v_end, v_spr, (c->>'price_per_play')::bigint,
    (c->>'budget')::bigint, (c->>'ends_at')::timestamptz, (c->>'status')::public."CampaignStatus", c->>'tx_hash'
  )
  ON CONFLICT (id) DO UPDATE SET
    advertiser = EXCLUDED.advertiser, title = EXCLUDED.title, media_cid = EXCLUDED.media_cid,
    media_url = EXCLUDED.media_url, media_hash = EXCLUDED.media_hash, media_type = EXCLUDED.media_type,
    format = EXCLUDED.format, duration_sec = EXCLUDED.duration_sec, slot_tier = EXCLUDED.slot_tier,
    slot_start_hour = EXCLUDED.slot_start_hour, slot_end_hour = EXCLUDED.slot_end_hour,
    slots_per_hour = EXCLUDED.slots_per_hour, price_per_play = EXCLUDED.price_per_play, budget = EXCLUDED.budget,
    ends_at = EXCLUDED.ends_at, status = EXCLUDED.status, tx_hash = EXCLUDED.tx_hash;

  INSERT INTO public.campaign_devices (campaign_id, device_address) SELECT v_id, unnest(p_devices);
END $$;

-- Settler: catat settlement + tautkan log + tambah spent_amount secara atomik (idempoten per payout).
CREATE OR REPLACE FUNCTION public.record_settlement(s jsonb, p_log_ids bigint[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_row   public.settlements%ROWTYPE;
  v_count int;
BEGIN
  INSERT INTO public.settlements (
    payout_id_onchain, campaign_id, device_address, host_address, plays, gross_amount, host_amount,
    fee_amount, proof_root, unlock_at, tx_hash
  ) VALUES (
    (s->>'payout_id_onchain')::bigint, (s->>'campaign_id')::bigint, s->>'device_address', s->>'host_address',
    (s->>'plays')::int, (s->>'gross_amount')::bigint, (s->>'host_amount')::bigint, (s->>'fee_amount')::bigint,
    s->>'proof_root', (s->>'unlock_at')::timestamptz, s->>'tx_hash'
  ) ON CONFLICT (payout_id_onchain) DO NOTHING;

  SELECT * INTO v_row FROM public.settlements WHERE payout_id_onchain = (s->>'payout_id_onchain')::bigint;
  UPDATE public.play_logs SET settlement_id = v_row.id WHERE id = ANY (p_log_ids) AND settlement_id IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count > 0 THEN
    UPDATE public.campaigns SET spent_amount = spent_amount + v_row.gross_amount WHERE id = v_row.campaign_id;
  END IF;
  RETURN jsonb_build_object(
    'payout_id_onchain', v_row.payout_id_onchain::text, 'campaign_id', v_row.campaign_id::text,
    'device_address', v_row.device_address, 'plays', v_row.plays, 'host_amount', v_row.host_amount::text,
    'fee_amount', v_row.fee_amount::text, 'proof_root', v_row.proof_root, 'unlock_at', v_row.unlock_at,
    'tx_hash', v_row.tx_hash
  );
END $$;

-- Indexer: kursor hanya maju (aman bila dua sinkronisasi berjalan bersamaan).
CREATE OR REPLACE FUNCTION public.advance_sync_cursor(p_name text, p_block bigint) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.sync_cursors (contract_name, last_synced_block) VALUES (p_name, p_block)
  ON CONFLICT (contract_name) DO UPDATE
    SET last_synced_block = greatest(public.sync_cursors.last_synced_block, EXCLUDED.last_synced_block),
        updated_at = now();
$$;

-- Agregat (Data API Supabase tidak mengaktifkan SUM/GROUP BY). Nilai uang dikirim sebagai text (presisi).
CREATE OR REPLACE FUNCTION public.public_stats(p_online_sec int) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'activeDevices', (SELECT count(*) FROM public.devices WHERE status = 'ACTIVE' AND registered_onchain),
    'onlineDevices', (SELECT count(*) FROM public.devices WHERE status = 'ACTIVE' AND registered_onchain
                        AND last_heartbeat_at >= now() - make_interval(secs => p_online_sec)),
    'verifiedPlaysTotal', (SELECT count(*) FROM public.play_logs WHERE status = 'VALID'),
    'rejectedPlaysTotal', (SELECT count(*) FROM public.play_logs WHERE status = 'REJECTED'),
    'totalEscrowUsdc', (SELECT coalesce(sum(budget - spent_amount), 0)::text FROM public.campaigns WHERE status <> 'ENDED'),
    'settledPayoutUsdc', (SELECT coalesce(sum(host_amount), 0)::text FROM public.settlements WHERE NOT slashed),
    'activeCampaigns', (SELECT count(*) FROM public.campaigns WHERE status = 'ACTIVE' AND ends_at > now() AND media_cid <> '')
  );
$$;

CREATE OR REPLACE FUNCTION public.unsettled_groups(p_campaign_id bigint DEFAULT NULL, p_device text DEFAULT NULL)
RETURNS TABLE (campaign_id text, device_address text, venue_name text, unsettled_plays int, price_per_play text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pl.campaign_id::text, pl.device_address, d.name, count(*)::int, c.price_per_play::text
  FROM public.play_logs pl
  JOIN public.devices d ON d.address = pl.device_address
  JOIN public.campaigns c ON c.id = pl.campaign_id
  WHERE pl.status = 'VALID' AND pl.settlement_id IS NULL
    AND (p_campaign_id IS NULL OR pl.campaign_id = p_campaign_id)
    AND (p_device IS NULL OR pl.device_address = p_device)
  GROUP BY pl.campaign_id, pl.device_address, d.name, c.price_per_play
  ORDER BY pl.campaign_id, pl.device_address;
$$;

CREATE OR REPLACE FUNCTION public.campaign_play_counts(p_ids bigint[])
RETURNS TABLE (campaign_id text, valid_plays int, rejected_plays int)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT campaign_id::text,
         (count(*) FILTER (WHERE status = 'VALID'))::int,
         (count(*) FILTER (WHERE status = 'REJECTED'))::int
  FROM public.play_logs WHERE campaign_id = ANY (p_ids) GROUP BY campaign_id;
$$;

-- Tayangan per (device, jam lokal venue) untuk GET /campaigns/:id/stats.
CREATE OR REPLACE FUNCTION public.campaign_hourly(p_id bigint)
RETURNS TABLE (device_address text, hour int, valid_plays int, rejected_plays int, last_played_at bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pl.device_address,
         extract(hour FROM to_timestamp(pl.played_at) AT TIME ZONE d.timezone)::int,
         (count(*) FILTER (WHERE pl.status = 'VALID'))::int,
         (count(*) FILTER (WHERE pl.status = 'REJECTED'))::int,
         max(pl.played_at) FILTER (WHERE pl.status = 'VALID')
  FROM public.play_logs pl JOIN public.devices d ON d.address = pl.device_address
  WHERE pl.campaign_id = p_id
  GROUP BY 1, 2;
$$;

-- RPC hanya untuk server (service_role); Data API publik (anon/authenticated) tidak boleh memanggil.
REVOKE EXECUTE ON FUNCTION
  public.set_updated_at(),
  public.record_play_log(jsonb, text, text, boolean, bigint),
  public.register_campaign(jsonb, text[]),
  public.record_settlement(jsonb, bigint[]),
  public.advance_sync_cursor(text, bigint),
  public.public_stats(int),
  public.unsettled_groups(bigint, text),
  public.campaign_play_counts(bigint[]),
  public.campaign_hourly(bigint)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_play_log(jsonb, text, text, boolean, bigint),
  public.register_campaign(jsonb, text[]),
  public.record_settlement(jsonb, bigint[]),
  public.advance_sync_cursor(text, bigint),
  public.public_stats(int),
  public.unsettled_groups(bigint, text),
  public.campaign_play_counts(bigint[]),
  public.campaign_hourly(bigint)
TO service_role;

-- 6. Bucket materi iklan (maks 20 MB). Upload > 4.5 MB (batas body Vercel) lewat signed upload URL.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('media', 'media', true, 20971520, ARRAY['video/mp4', 'video/webm', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
