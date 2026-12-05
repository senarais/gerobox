import 'server-only';
import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { env } from './env';
import { ApiError } from './http';

export type Db = SupabaseClient<Database>;
let client: Db | undefined;

/** Client service_role (bypass RLS). HANYA dipakai di server; tabel tertutup untuk anon via RLS. */
export function db(): Db {
  client ??= createClient<Database>(env().SUPABASE_URL, env().SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/** Ambil `data` dari hasil query supabase-js; error DB -> 500 (bukan 200 diam-diam). */
type Ok<R> = R extends { error: null; data: infer D } ? D : never;

export function must<R extends { data: unknown; error: PostgrestError | null }>(res: R): Ok<R> {
  if (res.error) {
    throw new ApiError(500, 'DB_ERROR', `Database error: ${res.error.message}`, {
      code: res.error.code,
      hint: res.error.hint,
    });
  }
  return res.data as Ok<R>;
}

/**
 * Kolom BIGINT dikembalikan PostgREST sebagai JSON number. Nilai di atas 2^53 akan kehilangan presisi,
 * jadi ditolak keras alih-alih dibulatkan diam-diam.
 * shortcut: micro-USDC realistis << 2^53 (9 miliar USDC); bila perlu > itu, select kolom dengan cast `::text`.
 */
export function big(v: number | string | null | undefined): bigint {
  if (v === null || v === undefined) return 0n;
  if (typeof v === 'number' && !Number.isSafeInteger(v)) {
    throw new ApiError(500, 'BIGINT_PRECISION', `Nilai BIGINT di luar batas aman JS: ${v}`);
  }
  return BigInt(v);
}

/** bigint -> number untuk ditulis ke kolom BIGINT lewat supabase-js (ditolak bila tidak aman). */
export function num(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new ApiError(500, 'BIGINT_PRECISION', `Nilai ${v} terlalu besar untuk ditulis lewat Data API.`);
  }
  return Number(v);
}
