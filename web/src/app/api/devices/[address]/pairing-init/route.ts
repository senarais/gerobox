import { route } from '@/server/http';
import { pairingInit } from '@/server/services/devices';

export const POST = route(async (req, p) => pairingInit(req, p.address));
