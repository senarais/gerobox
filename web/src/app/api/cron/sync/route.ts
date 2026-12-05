import { syncOnce } from '@/server/aggregator/indexer';
import { requireCron } from '@/server/auth/guards';
import { route } from '@/server/http';

export const maxDuration = 60;
// Vercel Cron: sinkron event on-chain (pelengkap indexer lazy di endpoint baca).
export const GET = route(async (req) => {
  await requireCron(req);
  await syncOnce();
  return { ok: true };
});
