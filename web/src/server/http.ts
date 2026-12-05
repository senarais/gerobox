import { isAddress } from 'viem';
import { z } from 'zod';

/** Error API dengan format seragam `{ error: { code, message, details } }` (PRD Backend §3). */
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const ZERO_BYTES32 = `0x${'0'.repeat(64)}` as const;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** Alamat Ethereum, dinormalisasi lowercase (Konvensi Wajib #1). */
export const zAddress = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), 'alamat Ethereum tidak valid')
  .transform((v) => v.toLowerCase() as `0x${string}`);

/** Hash 32-byte `0x` + 64 hex, lowercase (Konvensi Wajib #3). */
export const zBytes32 = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, 'harus 0x + 64 hex')
  .transform((v) => v.toLowerCase() as `0x${string}`);

/** Nilai micro-USDC sebagai string integer (Konvensi Wajib #2). */
export const zMicroUsdc = z
  .union([z.string(), z.number()])
  .transform((v) => String(v))
  .refine((v) => /^\d{1,18}$/.test(v), 'harus string integer micro-USDC')
  .transform((v) => BigInt(v));

export const zHour = z.coerce.number().int().min(0).max(23);
export const zId = z
  .union([z.string().regex(/^\d{1,15}$/), z.number().int().positive()])
  .transform((v) => BigInt(v));
export const zTxHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((v) => v.toLowerCase() as `0x${string}`);

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request tidak valid.', {
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

export const nowSec = () => Math.floor(Date.now() / 1000);
export const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null);

/** JSON response; BigInt diserialisasi sebagai string integer. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Body harus JSON valid.');
  }
}

type Ctx = { params: Promise<Record<string, string>> };

/**
 * Pembungkus route handler: hasil biasa -> 200 JSON, `Response` diteruskan apa adanya,
 * ApiError -> status + format error seragam, error lain -> 500 tanpa membocorkan detail.
 */
export function route(fn: (req: Request, params: Record<string, string>) => Promise<unknown>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      const out = await fn(req, (await ctx?.params) ?? {});
      return out instanceof Response ? out : json(out);
    } catch (e) {
      if (e instanceof ApiError) {
        return json({ error: { code: e.code, message: e.message, details: e.details } }, e.statusCode);
      }
      console.error(e);
      return json({ error: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan server.' } }, 500);
    }
  };
}
