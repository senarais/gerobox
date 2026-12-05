import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { isAddress } from 'viem';
import { env } from '../config/env.js';
import { ApiError } from '../lib/http.js';
import { verifyJwt } from './siwe.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Alamat wallet terautentikasi (lowercase). */
    wallet?: string;
    isAdmin?: boolean;
  }
}

async function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? verifyJwt(h.slice(7)) : null;
}

function adminKeyOk(req: FastifyRequest): boolean {
  const key = req.headers['x-admin-api-key'];
  if (typeof key !== 'string') return false;
  const a = Buffer.from(key);
  const b = Buffer.from(env.ADMIN_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Host & Advertiser: JWT SIWE, atau header `x-wallet-address` saat DEMO_MODE (PRD Backend §3.1). */
export async function requireWallet(req: FastifyRequest) {
  const jwt = await bearer(req);
  if (jwt) {
    req.wallet = jwt.address;
    req.isAdmin = jwt.role === 'ADMIN';
    return;
  }
  const demo = req.headers['x-wallet-address'];
  if (env.DEMO_MODE && typeof demo === 'string' && isAddress(demo, { strict: false })) {
    req.wallet = demo.toLowerCase();
    req.isAdmin = false;
    return;
  }
  throw new ApiError(401, 'UNAUTHORIZED', 'Butuh Authorization: Bearer <jwt> (SIWE).');
}

/** Admin: `x-admin-api-key` ATAU JWT dengan address ∈ ADMIN_WALLETS. Tetap ketat walau DEMO_MODE. */
export async function requireAdmin(req: FastifyRequest) {
  if (adminKeyOk(req)) {
    req.isAdmin = true;
    return;
  }
  const jwt = await bearer(req);
  if (jwt?.role === 'ADMIN') {
    req.wallet = jwt.address;
    req.isAdmin = true;
    return;
  }
  throw new ApiError(403, 'FORBIDDEN', 'Endpoint admin butuh x-admin-api-key atau JWT wallet admin.');
}

/** True bila request membawa kredensial admin; tanpa kredensial tidak error. */
export async function detectAdmin(req: FastifyRequest): Promise<boolean> {
  if (adminKeyOk(req)) return true;
  return (await bearer(req))?.role === 'ADMIN';
}
