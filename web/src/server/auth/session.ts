import 'server-only';
import { keccak256, stringToHex } from 'viem';
import { db } from '../db';
import { env } from '../env';

/**
 * Id akun berformat address: 0x + 20 byte terakhir keccak256(user id Supabase).
 * Tanpa private key; dipakai sebagai host/advertiser di DB & kontrak, dan pesan pairing STB tetap sama.
 */
export const accountIdOf = (userId: string) => `0x${keccak256(stringToHex(userId)).slice(-40)}`.toLowerCase();

export interface Session {
  userId: string;
  email: string;
  account: string;
  isAdmin: boolean;
}

/** Verifikasi access token Supabase Auth (login Google) lewat Auth server. */
export async function sessionFromToken(token: string): Promise<Session | null> {
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user?.email) return null;
  const email = data.user.email.toLowerCase();
  return { userId: data.user.id, email, account: accountIdOf(data.user.id), isAdmin: env().ADMIN_EMAILS.includes(email) };
}
