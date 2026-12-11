-- AI vision Proof-of-Render: verdict per screenshot (PASS/FAIL/UNSURE/SKIPPED) + alasan singkat.
ALTER TABLE public.screenshots
  ADD COLUMN IF NOT EXISTS vision_verdict varchar(8),
  ADD COLUMN IF NOT EXISTS vision_reason text,
  ADD COLUMN IF NOT EXISTS vision_checked_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'screenshots_vision_verdict_chk') THEN
    ALTER TABLE public.screenshots
      ADD CONSTRAINT screenshots_vision_verdict_chk CHECK (vision_verdict IN ('PASS', 'FAIL', 'UNSURE', 'SKIPPED'));
  END IF;
END $$;

-- Sapuan cron hanya menyentuh screenshot yang belum diverifikasi.
CREATE INDEX IF NOT EXISTS screenshots_vision_pending_idx
  ON public.screenshots (captured_at) WHERE vision_verdict IS NULL;

-- Dedup: cek "sudah diverifikasi < N menit untuk (campaign, device) ini".
CREATE INDEX IF NOT EXISTS screenshots_campaign_device_vision_idx
  ON public.screenshots (campaign_id, device_address, vision_checked_at DESC);
