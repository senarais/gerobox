import { readJson, route } from '@/server/http';
import { processLogs } from '@/server/services/stb';

export const maxDuration = 60;
export const POST = route(async (req) => processLogs(await readJson(req)));
