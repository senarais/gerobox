import { route } from '@/server/http';
import { processWithdrawal } from '@/server/services/admin';

export const PATCH = route(async (req, p) => processWithdrawal(req, p.id));
