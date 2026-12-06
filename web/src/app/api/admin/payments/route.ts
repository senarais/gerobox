import { route } from '@/server/http';
import { listAdminPayments } from '@/server/services/admin';

export const GET = route(async (req) => listAdminPayments(req));
