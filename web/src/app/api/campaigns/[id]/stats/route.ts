import { route } from '@/server/http';
import { campaignStats } from '@/server/services/campaigns';

export const GET = route(async (_req, p) => campaignStats(p.id));
