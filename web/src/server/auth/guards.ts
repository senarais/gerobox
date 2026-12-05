import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { isAddress } from 'viem';
import { env } from '../env';
import { ApiError } from '../http';
import { verifyJwt } from './siwe';

export interface Caller {
  /** Alamat wallet terautentikasi (lowercase); undefined untuk admin via API key. */
  wallet?: string;
  isAdmin: boolean;
}

async function bearer(req: Request) {
  const h = req.headers.get('authorization');
  return h?.startsWith('Bearer ') ? verifyJwt(h.slice(7)) : null;
}

function safeEqual(given: string | null, expected: string) {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const adminKeyOk = (req: Request) => safeEqual(req.headers.get('x-admin-api-key'), env().ADMIN_API_KEY);

/** Host & Advertiser: JWT SIWE, atau header `x-wallet-address` saat DEMO_MODE (PRD Backend §3.1). */
export async function requireWallet(req: Request): Promise<{ wallet: string; isAdmin: boolean }> {
  const jwt = await bearer(req);
  if (jwt) return { wallet: jwt.address, isAdmin: jwt.role === 'ADMIN' };
  const demo = req.headers.get('x-wallet-address');
  if (env().DEMO_MODE && demo && isAddress(demo, { strict: false })) return { wallet: demo.toLowerCase(), isAdmin: false };
  throw new ApiError(401, 'UNAUTHORIZED', 'Butuh Authorization: Bearer <jwt> (SIWE).');
}

/** Admin: `x-admin-api-key` ATAU JWT dengan address ∈ ADMIN_WALLETS. Tetap ketat walau DEMO_MODE. */
export async function requireAdmin(req: Request): Promise<Caller> {
  if (adminKeyOk(req)) return { isAdmin: true };
  const jwt = await bearer(req);
  if (jwt?.role === 'ADMIN') return { wallet: jwt.address, isAdmin: true };
  throw new ApiError(403, 'FORBIDDEN', 'Endpoint admin butuh x-admin-api-key atau JWT wallet admin.');
}

export async function isAdminRequest(req: Request): Promise<boolean> {
  return adminKeyOk(req) || (await bearer(req))?.role === 'ADMIN';
}

/** Vercel Cron (`Authorization: Bearer <CRON_SECRET>`) atau admin. */
export async function requireCron(req: Request): Promise<void> {
  const secret = env().CRON_SECRET;
  if (secret && safeEqual(req.headers.get('authorization'), `Bearer ${secret}`)) return;
  await requireAdmin(req);
}
