import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../env';
import { ApiError } from '../http';
import { sessionFromToken, type Session } from './session';

export type { Session };

async function bearer(req: Request) {
  const h = req.headers.get('authorization');
  return h?.startsWith('Bearer ') ? sessionFromToken(h.slice(7)) : null;
}

function safeEqual(given: string | null, expected: string) {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const adminKeyOk = (req: Request) => safeEqual(req.headers.get('x-admin-api-key'), env().ADMIN_API_KEY);

/** Host & Advertiser: access token Supabase (login Google). */
export async function requireUser(req: Request): Promise<Session> {
  const s = await bearer(req);
  if (s) return s;
  throw new ApiError(401, 'UNAUTHORIZED', 'Silakan masuk dengan Google.');
}

/** Admin: `x-admin-api-key` (script/cron) ATAU login Google dengan email ∈ ADMIN_EMAILS. */
export async function requireAdmin(req: Request): Promise<{ email?: string }> {
  if (adminKeyOk(req)) return {};
  const s = await bearer(req);
  if (s?.isAdmin) return { email: s.email };
  throw new ApiError(403, 'FORBIDDEN', 'Endpoint admin butuh akun Google admin atau x-admin-api-key.');
}

export async function isAdminRequest(req: Request): Promise<boolean> {
  return adminKeyOk(req) || !!(await bearer(req))?.isAdmin;
}

/** Vercel Cron (`Authorization: Bearer <CRON_SECRET>`) atau admin. */
export async function requireCron(req: Request): Promise<void> {
  const secret = env().CRON_SECRET;
  if (secret && safeEqual(req.headers.get('authorization'), `Bearer ${secret}`)) return;
  await requireAdmin(req);
}
