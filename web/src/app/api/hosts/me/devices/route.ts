import { route } from '@/server/http';
import { hostDevices } from '@/server/services/devices';

export const GET = route(async (req) => hostDevices(req));
