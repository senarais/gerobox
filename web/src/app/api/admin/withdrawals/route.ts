import { route } from '@/server/http';
import { listWithdrawals } from '@/server/services/admin';

export const GET = route(async (req) => listWithdrawals(req));
