import { route } from '@/server/http';
import { rejectedLogs } from '@/server/services/admin';

export const GET = route(async (req) => rejectedLogs(req));
