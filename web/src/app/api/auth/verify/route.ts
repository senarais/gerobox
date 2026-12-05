import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { verifySiwe } from '@/server/auth/siwe';
import { parse, readJson, route, zAddress } from '@/server/http';

export const POST = route(async (req) => {
  const b = parse(
    z.object({ address: zAddress, message: z.string().min(1).max(2000), signature: z.string().regex(/^0x[0-9a-fA-F]+$/) }),
    await readJson(req),
  );
  return verifySiwe(b.address as Address, b.message, b.signature as Hex);
});
