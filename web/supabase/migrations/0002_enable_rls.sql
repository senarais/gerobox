-- Tutup akses Supabase Data API (anon/authenticated key) ke semua tabel: RLS aktif tanpa policy = deny.
-- Backend konek langsung ke Postgres sebagai owner tabel (tidak terkena RLS), jadi tidak terdampak.
ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "campaign_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "play_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "screenshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "settlements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auth_nonces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_cursors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
