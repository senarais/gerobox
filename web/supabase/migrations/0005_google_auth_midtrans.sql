-- Google login (Supabase Auth) + Midtrans sandbox. Uang dalam Rupiah (bigint, tanpa desimal).
-- account_id = 0x + 20 byte terakhir keccak256(auth.users.id): id berformat address, tanpa private key,
-- dipakai di kolom host_address / advertiser dan di kontrak (operator yang mengirim tx).

-- 1. Order Midtrans. draft = metadata kampanye, didaftarkan setelah lunas.
CREATE TABLE public.payments (
  order_id        text PRIMARY KEY,
  account_id      varchar(42) NOT NULL,
  email           text NOT NULL,
  gross_idr       bigint NOT NULL CHECK (gross_idr > 0),
  -- PENDING -> PAID -> SUBMITTING -> ACTIVE | NEEDS_REFUND ; PENDING -> EXPIRED/FAILED
  status          text NOT NULL DEFAULT 'PENDING',
  midtrans_status text,
  draft           jsonb NOT NULL,
  campaign_id     bigint,
  tx_hash         varchar(66),
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_account_idx ON public.payments(account_id, created_at DESC);

-- 2. Penarikan saldo host (diproses manual oleh admin).
CREATE TABLE public.withdrawals (
  id             bigserial PRIMARY KEY,
  account_id     varchar(42) NOT NULL,
  email          text NOT NULL,
  amount_idr     bigint NOT NULL CHECK (amount_idr > 0),
  bank_name      text NOT NULL,
  account_number text NOT NULL,
  account_holder text NOT NULL,
  status         text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'PAID', 'REJECTED')),
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  processed_at   timestamptz
);
CREATE INDEX withdrawals_account_idx ON public.withdrawals(account_id, created_at DESC);
CREATE INDEX withdrawals_status_idx ON public.withdrawals(status);

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;

-- 3. Saldo host: payout lewat challenge window, tidak disputed/slashed, dikurangi withdraw non-REJECTED.
CREATE OR REPLACE FUNCTION public.host_balance(p_account text)
RETURNS TABLE (earned bigint, pending bigint, withdrawn bigint, available bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH s AS (
    SELECT
      coalesce(sum(host_amount) FILTER (WHERE NOT slashed), 0)::bigint AS earned,
      coalesce(sum(host_amount) FILTER (WHERE NOT slashed AND (disputed OR unlock_at > now())), 0)::bigint AS pending,
      coalesce(sum(host_amount) FILTER (WHERE NOT slashed AND NOT disputed AND unlock_at <= now()), 0)::bigint AS unlocked
    FROM public.settlements WHERE host_address = p_account
  ), w AS (
    SELECT coalesce(sum(amount_idr), 0)::bigint AS withdrawn
    FROM public.withdrawals WHERE account_id = p_account AND status <> 'REJECTED'
  )
  SELECT s.earned, s.pending, w.withdrawn, (s.unlocked - w.withdrawn) FROM s, w;
$$;

-- 4. Request withdraw atomik: kunci per akun agar dua request paralel tidak melebihi saldo.
CREATE OR REPLACE FUNCTION public.request_withdrawal(w jsonb) RETURNS public.withdrawals
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_acc   text   := w->>'account_id';
  v_amt   bigint := (w->>'amount_idr')::bigint;
  v_avail bigint;
  v_row   public.withdrawals;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('withdraw:' || v_acc));
  SELECT available INTO v_avail FROM public.host_balance(v_acc);
  IF v_amt > v_avail THEN
    RAISE EXCEPTION 'INSUFFICIENT_BALANCE' USING ERRCODE = 'P0001', DETAIL = json_build_object('available', v_avail)::text;
  END IF;
  INSERT INTO public.withdrawals (account_id, email, amount_idr, bank_name, account_number, account_holder)
  VALUES (v_acc, w->>'email', v_amt, w->>'bank_name', w->>'account_number', w->>'account_holder')
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.host_balance(text), public.request_withdrawal(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.host_balance(text), public.request_withdrawal(jsonb) TO service_role;

-- 5. SIWE tidak dipakai lagi.
DROP TABLE IF EXISTS public.auth_nonces;
