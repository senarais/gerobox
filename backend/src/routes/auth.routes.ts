import type { FastifyInstance } from 'fastify';
import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { createNonce, verifySiwe } from '../auth/siwe.js';
import { parse, zAddress } from '../lib/http.js';

export default async function authRoutes(app: FastifyInstance) {
  const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  app.post('/auth/nonce', limit, async (req) => {
    const body = parse(z.object({ address: zAddress.optional() }).default({}), req.body ?? {});
    return createNonce(body.address);
  });

  app.post('/auth/verify', limit, async (req) => {
    const body = parse(
      z.object({
        address: zAddress,
        message: z.string().min(1).max(2000),
        signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
      }),
      req.body,
    );
    return verifySiwe(body.address as Address, body.message, body.signature as Hex);
  });
}
