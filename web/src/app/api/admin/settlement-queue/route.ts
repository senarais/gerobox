import { route } from '@/server/http';
import { settlementQueue } from '@/server/services/admin';

export const GET = route(async (req) => settlementQueue(req));
