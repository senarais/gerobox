import { route } from '@/server/http';
import { setCampaignActive } from '@/server/services/campaigns';

export const maxDuration = 60;
export const PATCH = route(async (req, p) => setCampaignActive(req, p.id));
