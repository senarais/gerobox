import { route } from '@/server/http';
import { hostDevices } from '@/server/services/devices';

export const GET = route(async (_req, p) => hostDevices(p.address));
