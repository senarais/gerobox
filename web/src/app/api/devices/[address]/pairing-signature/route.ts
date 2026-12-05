import { readJson, route } from '@/server/http';
import { pairingSignature } from '@/server/services/stb';

export const POST = route(async (req, p) => pairingSignature(p.address, await readJson(req)));
