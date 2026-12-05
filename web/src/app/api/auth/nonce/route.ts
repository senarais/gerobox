import { z } from 'zod';
import { createNonce } from '@/server/auth/siwe';
import { ApiError, parse, route, zAddress } from '@/server/http';

export const POST = route(async (req) => {
  const raw = await req.text();
  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Body harus JSON valid.');
    }
  }
  return createNonce(parse(z.object({ address: zAddress.optional() }), body).address);
});
