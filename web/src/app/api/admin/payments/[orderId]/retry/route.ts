import { route } from '@/server/http';
import { retryPayment } from '@/server/services/admin';

export const maxDuration = 60;
export const POST = route(async (req, p) => retryPayment(req, p.orderId));
