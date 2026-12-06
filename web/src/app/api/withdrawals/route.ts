import { route } from '@/server/http';
import { requestWithdrawal } from '@/server/services/devices';

export const POST = route(async (req) => requestWithdrawal(req));
