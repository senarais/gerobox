import { route } from '@/server/http';
import { listPayments } from '@/server/services/payments';

export const GET = route(async (req) => listPayments(req));
