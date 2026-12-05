import { route } from '@/server/http';
import { createCampaign, listCampaigns } from '@/server/services/campaigns';

export const maxDuration = 60;
export const GET = route(async (req) => listCampaigns(new URL(req.url)));
export const POST = route(async (req) => createCampaign(req));
