import { route } from '@/server/http';
import { publicStats } from '@/server/services/devices';

export const GET = route(async () => publicStats());
