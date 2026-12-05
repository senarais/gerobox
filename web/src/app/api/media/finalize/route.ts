import { route } from '@/server/http';
import { mediaFinalize } from '@/server/services/campaigns';

export const maxDuration = 60;
export const POST = route(async (req) => mediaFinalize(req));
