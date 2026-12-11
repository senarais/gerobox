import { json, route } from '@/server/http';
import { uploadScreenshot } from '@/server/services/stb';

// Headroom untuk callback after() (verifikasi vision) setelah response dikirim.
export const maxDuration = 60;
export const POST = route(async (req) => json(await uploadScreenshot(req), 201));
