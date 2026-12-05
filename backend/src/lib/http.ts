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
  .refine((v) => /^\d+$/.test(v), 'harus string integer micro-USDC')
  .transform((v) => BigInt(v));

export const zHour = z.coerce.number().int().min(0).max(23);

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
export const toIso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
