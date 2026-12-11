-- Pin batch Merkle proofRoot before sending settle tx so retries never double-settle a different subset.
ALTER TABLE public.play_logs ADD COLUMN IF NOT EXISTS pinned_root varchar(66);
