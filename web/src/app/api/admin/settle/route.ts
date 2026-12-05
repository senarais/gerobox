import { route } from '@/server/http';
import { settleNow } from '@/server/services/admin';

export const maxDuration = 60;
export const POST = route(async (req) => settleNow(req));
