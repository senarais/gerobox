import { z } from 'zod';
import { requireUser } from '@/server/auth/guards';
import { parse, route } from '@/server/http';
import { getPlaceDetails, zPlaceId, zSessionToken } from '@/server/services/places';

export const GET = route(async (req, p) => {
  await requireUser(req);
  const placeId = parse(zPlaceId, p.placeId);
  const url = new URL(req.url);
  const { sessionToken } = parse(
    z.object({ sessionToken: zSessionToken.optional() }),
    Object.fromEntries(url.searchParams),
  );
  return getPlaceDetails(placeId, sessionToken, { includePreviewPhoto: true });
});
