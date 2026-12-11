import { route } from '@/server/http';
import { proxyPlacePhoto } from '@/server/services/places';

export const GET = route(async (req) => {
  const url = new URL(req.url);
  return proxyPlacePhoto(url.searchParams.get('name') ?? '', url.searchParams.get('w') ?? undefined);
});
