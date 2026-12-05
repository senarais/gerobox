import { json, route } from '@/server/http';
import { uploadScreenshot } from '@/server/services/stb';

export const POST = route(async (req) => json(await uploadScreenshot(req), 201));
