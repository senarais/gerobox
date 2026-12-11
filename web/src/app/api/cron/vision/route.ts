import { requireCron } from '@/server/auth/guards';
import { env } from '@/server/env';
import { route } from '@/server/http';
import { runVisionSweep } from '@/server/vision/verifyScreenshot';

export const maxDuration = 60;
// Vercel Cron: jaring aman — sapu screenshot yang belum terverifikasi vision (bila `after()` sempat gagal).
export const GET = route(async (req) => {
  await requireCron(req);
  return runVisionSweep(env().VISION_MAX_PER_RUN);
});
