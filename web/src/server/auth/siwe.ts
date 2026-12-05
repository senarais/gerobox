import 'server-only';
import { randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { Address, Hex } from 'viem';
import { chain } from '../chain/client';
import { db, must } from '../db';
import { env } from '../env';
import { ApiError } from '../http';

const NONCE_TTL_MS = 10 * 60 * 1000;
const secret = () => new TextEncoder().encode(env().JWT_SECRET);

export type Role = 'USER' | 'ADMIN';
export const roleOf = (address: string): Role => (env().ADMIN_WALLETS.includes(address.toLowerCase()) ? 'ADMIN' : 'USER');

export async function createNonce(address?: string) {
  const nonce = randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS).toISOString();
  must(await db().from('auth_nonces').insert({ nonce, address: address?.toLowerCase() ?? null, expires_at: expiresAt }));
  return { nonce, expiresAt };
}

/** SIWE ringan: pesan memuat `Nonce: <nonce>`, nonce valid & sekali pakai, signature cocok address. */
export async function verifySiwe(address: Address, message: string, signature: Hex) {
  const nonce = /^Nonce: ([0-9a-f]{32})$/m.exec(message)?.[1];
  if (!nonce) throw new ApiError(400, 'INVALID_MESSAGE', 'Pesan tidak memuat baris "Nonce: <nonce>".');

  const row = must(await db().from('auth_nonces').select('*').eq('nonce', nonce).maybeSingle());
  if (!row || row.used || Date.parse(row.expires_at) <= Date.now()) {
    throw new ApiError(401, 'INVALID_NONCE', 'Nonce tidak ditemukan, sudah dipakai, atau kedaluwarsa.');
  }
  if (row.address && row.address !== address.toLowerCase()) {
    throw new ApiError(401, 'INVALID_NONCE', 'Nonce diterbitkan untuk alamat lain.');
  }
  // publicClient.verifyMessage mendukung EOA dan smart wallet (ERC-1271/6492).
  const ok = await chain().publicClient.verifyMessage({ address, message, signature }).catch(() => false);
  if (!ok) throw new ApiError(401, 'INVALID_SIGNATURE', 'Signature tidak cocok dengan alamat.');

  // Konsumsi atomik: hanya satu request yang berhasil menandai used=true.
  const used = must(await db().from('auth_nonces').update({ used: true }).eq('nonce', nonce).eq('used', false).select('nonce'));
  if (used.length !== 1) throw new ApiError(401, 'INVALID_NONCE', 'Nonce sudah dipakai.');

  const addr = address.toLowerCase();
  const role = roleOf(addr);
  const token = await new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(addr)
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(secret());
  return { token, address: addr, role };
}

export async function verifyJwt(token: string): Promise<{ address: string; role: Role } | null> {
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string') return null;
    return { address: payload.sub, role: roleOf(payload.sub) };
  } catch {
    return null;
  }
}
