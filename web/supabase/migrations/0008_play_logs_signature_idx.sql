-- Fast lookup for duplicate signed-log uploads (processLogs dedupe).
CREATE INDEX IF NOT EXISTS play_logs_signature_idx ON public.play_logs (signature);
