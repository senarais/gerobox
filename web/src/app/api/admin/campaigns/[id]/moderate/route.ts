import { route } from '@/server/http';
import { moderateCampaign } from '@/server/services/admin';

export const PATCH = route(async (req, p) => moderateCampaign(req, p.id));
