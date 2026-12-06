import { route } from '@/server/http';
import { paymentStatus } from '@/server/services/payments';

export const maxDuration = 60;
export const GET = route(async (req, p) => paymentStatus(req, p.orderId));
