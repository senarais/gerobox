import { route } from '@/server/http';
import { flagDispute } from '@/server/services/admin';

export const maxDuration = 60;
export const POST = route(async (req, p) => flagDispute(req, p.payoutId));
