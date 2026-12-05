import { route } from '@/server/http';
import { listDevices } from '@/server/services/devices';

export const GET = route(async (req) => listDevices(new URL(req.url)));
