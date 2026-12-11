import { z } from 'zod';
import { requireUser } from '@/server/auth/guards';
import { parse, route } from '@/server/http';
import { autocompletePlaces, zSessionToken } from '@/server/services/places';

export const GET = route(async (req) => {
  await requireUser(req);
  const url = new URL(req.url);
  const { q, sessionToken } = parse(
    z.object({
      q: z.string().max(120).optional(),
      sessionToken: zSessionToken.optional(),
    }),
    Object.fromEntries(url.searchParams),
  );
  return autocompletePlaces(q ?? '', sessionToken);
});
