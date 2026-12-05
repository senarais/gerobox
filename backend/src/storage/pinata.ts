import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { env } from '../config/env.js';
import { ApiError } from '../lib/http.js';

export const UPLOAD_DIR = join(process.cwd(), 'uploads');

export const sha256Hex = (buf: Buffer) => `0x${createHash('sha256').update(buf).digest('hex')}` as const;

/**
 * Upload materi iklan ke Pinata IPFS (PRD Backend §7.1 #1).
 * Tanpa PINATA_JWT: disimpan lokal di uploads/media dan disajikan backend (mode prototype).
 */
export async function uploadMedia(buf: Buffer, filename: string, mime: string, ext: string) {
  const mediaHash = sha256Hex(buf);
  if (!env.PINATA_JWT) {
    const name = `${mediaHash.slice(2)}.${ext}`;
    await mkdir(join(UPLOAD_DIR, 'media'), { recursive: true });
    await writeFile(join(UPLOAD_DIR, 'media', name), buf);
    const url = `${env.PUBLIC_BASE_URL}/files/media/${name}`;
    return { cid: `local-${mediaHash.slice(2, 50)}`, mediaUrl: url, mediaHash };
  }

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename);
  form.append('pinataMetadata', JSON.stringify({ name: filename }));
  const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.PINATA_JWT}` },
    body: form,
  });
  if (!res.ok) {
    throw new ApiError(502, 'IPFS_UPLOAD_FAILED', `Pinata menolak upload (HTTP ${res.status}).`);
  }
  const { IpfsHash } = (await res.json()) as { IpfsHash: string };
  return { cid: IpfsHash, mediaUrl: `${env.PINATA_GATEWAY_URL}/ipfs/${IpfsHash}`, mediaHash };
}
