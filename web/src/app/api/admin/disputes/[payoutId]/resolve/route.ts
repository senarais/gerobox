import { route } from '@/server/http';
import { resolveDispute } from '@/server/services/admin';

export const maxDuration = 60;
export const POST = route(async (req, p) => resolveDispute(req, p.payoutId));
