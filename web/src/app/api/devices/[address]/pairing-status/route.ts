import { route } from '@/server/http';
import { pairingStatus } from '@/server/services/stb';

export const GET = route(async (_req, p) => pairingStatus(p.address));
