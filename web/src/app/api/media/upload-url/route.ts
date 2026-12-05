import { route } from '@/server/http';
import { mediaUploadUrl } from '@/server/services/campaigns';

export const POST = route(async (req) => mediaUploadUrl(req));
