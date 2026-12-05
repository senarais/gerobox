import { readJson, route } from '@/server/http';
import { heartbeat } from '@/server/services/stb';

export const POST = route(async (req) => heartbeat(await readJson(req)));
