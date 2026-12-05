import { route } from '@/server/http';
import { deviceSlots } from '@/server/services/devices';

export const GET = route(async (req, p) => deviceSlots(p.address, new URL(req.url)));
