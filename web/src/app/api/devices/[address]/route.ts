import { route } from '@/server/http';
import { patchDevice } from '@/server/services/devices';

export const maxDuration = 60;
export const PATCH = route(async (req, p) => patchDevice(req, p.address));
