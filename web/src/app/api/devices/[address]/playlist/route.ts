import { route } from '@/server/http';
import { playlist } from '@/server/services/stb';

export const GET = route(async (_req, p) => playlist(p.address));
