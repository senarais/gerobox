import { route } from '@/server/http';
import { uploadMedia } from '@/server/services/campaigns';

export const maxDuration = 60;
export const POST = route(async (req) => uploadMedia(req));
