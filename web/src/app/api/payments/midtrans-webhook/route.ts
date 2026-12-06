import { route } from '@/server/http';
import { midtransWebhook } from '@/server/services/payments';

export const maxDuration = 60;
export const POST = route(async (req) => midtransWebhook(req));
