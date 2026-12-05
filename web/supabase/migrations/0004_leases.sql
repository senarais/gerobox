-- Lease lintas instance serverless: mencegah dua batch settlement paralel men-settle log yang sama
-- dengan proofRoot berbeda (on-chain usedRoots hanya menolak root yang identik).
CREATE TABLE public.leases (
  name       VARCHAR(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.leases ENABLE ROW LEVEL SECURITY;

-- TRUE bila lease didapat (belum ada / sudah kedaluwarsa).
CREATE OR REPLACE FUNCTION public.acquire_lease(p_name text, p_ttl_sec int) RETURNS boolean
LANGUAGE sql SET search_path = '' AS $$
  WITH up AS (
    INSERT INTO public.leases (name, expires_at) VALUES (p_name, now() + make_interval(secs => p_ttl_sec))
    ON CONFLICT (name) DO UPDATE SET expires_at = EXCLUDED.expires_at
      WHERE public.leases.expires_at < now()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM up);
$$;

CREATE OR REPLACE FUNCTION public.release_lease(p_name text) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.leases WHERE name = p_name;
$$;

REVOKE EXECUTE ON FUNCTION public.acquire_lease(text, int), public.release_lease(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_lease(text, int), public.release_lease(text) TO service_role;
