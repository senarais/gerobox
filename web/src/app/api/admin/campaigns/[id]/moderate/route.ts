import { route } from '@/server/http';
import { moderateCampaign } from '@/server/services/admin';

export const maxDuration = 60;
export const PATCH = route(async (req, p) => moderateCampaign(req, p.id));
