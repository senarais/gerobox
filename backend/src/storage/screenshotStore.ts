import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { env } from '../config/env.js';
import { ApiError } from '../lib/http.js';
import { UPLOAD_DIR } from './pinata.js';

/**
 * Simpan JPEG screenshot (PRD Backend §7.1 #2).
 * Path objek: screenshots/<deviceAddress>/<campaignId>/<timestampSec>_<sha256.slice(2,10)>.jpg
 * Supabase Storage bila SUPABASE_URL + SERVICE_ROLE_KEY diset, selain itu disk lokal (mode prototype).
 */
export async function storeScreenshot(buf: Buffer, device: string, campaignId: bigint, sha256: string) {
  const objectPath = `${device}/${campaignId}/${Math.floor(Date.now() / 1000)}_${sha256.slice(2, 10)}.jpg`;
  const storageKey = `screenshots/${objectPath}`;

  if (env.STORAGE_SUPABASE) {
    const bucket = env.SUPABASE_SCREENSHOT_BUCKET;
    const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${bucket}/${objectPath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: env.SUPABASE_SERVICE_ROLE_KEY!,
        'Content-Type': 'image/jpeg',
        'x-upsert': 'true',
      },
      body: new Uint8Array(buf),
    });
    if (!res.ok) throw new ApiError(502, 'STORAGE_UPLOAD_FAILED', `Supabase Storage menolak upload (HTTP ${res.status}).`);
    return { storageKey, url: `${env.SUPABASE_URL}/storage/v1/object/public/${bucket}/${objectPath}` };
  }

  const file = join(UPLOAD_DIR, storageKey);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, buf);
  return { storageKey, url: `${env.PUBLIC_BASE_URL}/files/${storageKey}` };
}
