import { runSettlementBatch } from '@/server/aggregator/settler';
import { requireCron } from '@/server/auth/guards';
import { route } from '@/server/http';

export const maxDuration = 60;
// Vercel Cron: settlement berkala (PRD: tiap 1 jam di produksi; Hobby plan maks 1x/hari).
export const GET = route(async (req) => {
  await requireCron(req);
  return runSettlementBatch();
});
