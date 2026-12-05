import { readJson, route } from '@/server/http';
import { heartbeat } from '@/server/services/stb';

// Alias dokumentasi PRD untuk POST /heartbeat.
export const POST = route(async (req, p) => heartbeat(await readJson(req), p.address));
