import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { db } from '../db';
import { env } from '../env';
import { ApiError } from '../http';

export const sha256Hex = (buf: Uint8Array) => `0x${createHash('sha256').update(buf).digest('hex')}` as const;

export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
export const MAX_VENUE_PHOTO_BYTES = 4 * 1024 * 1024;
export const MAX_VENUE_PHOTOS = 4;

/** MIME yang diterima + pengecekan magic bytes agar tipe tidak bisa dipalsukan. */
export const MEDIA_TYPES: Record<string, { kind: 'VIDEO' | 'IMAGE'; ext: string; magic: (b: Buffer) => boolean }> = {
  'video/mp4': { kind: 'VIDEO', ext: 'mp4', magic: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  'video/webm': { kind: 'VIDEO', ext: 'webm', magic: (b) => b.readUInt32BE(0) === 0x1a45dfa3 },
  'image/jpeg': { kind: 'IMAGE', ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { kind: 'IMAGE', ext: 'png', magic: (b) => b.readUInt32BE(0) === 0x89504e47 },
};

const VENUE_IMAGE_TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'image/jpeg': MEDIA_TYPES['image/jpeg'],
  'image/png': MEDIA_TYPES['image/png'],
};

function storageError(op: string, message: string): never {
  throw new ApiError(502, 'STORAGE_ERROR', `Supabase Storage gagal (${op}): ${message}`);
}

/**
 * Screenshot PixelCopy (PRD Backend §7.1 #2) ke bucket publik `screenshots`.
 * Path objek: screenshots/<deviceAddress>/<campaignId>/<timestampSec>_<sha256.slice(2,10)>.jpg
 */
export async function storeScreenshot(buf: Buffer, device: string, campaignId: bigint, sha256: string) {
  const bucket = env().SUPABASE_SCREENSHOT_BUCKET;
  const objectPath = `${device}/${campaignId}/${Math.floor(Date.now() / 1000)}_${sha256.slice(2, 10)}.jpg`;
  const { error } = await db().storage.from(bucket).upload(objectPath, buf, { contentType: 'image/jpeg', upsert: true });
  if (error) storageError('upload screenshot', error.message);
  return { storageKey: `${bucket}/${objectPath}`, url: db().storage.from(bucket).getPublicUrl(objectPath).data.publicUrl };
}

/** Validasi isi file media (tipe, ukuran, magic bytes). */
export function inspectMedia(buf: Buffer, mime: string) {
  const type = MEDIA_TYPES[mime];
  if (!type) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Format harus MP4, WebM, JPG, atau PNG.');
  if (buf.length > MAX_MEDIA_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', 'Materi iklan maksimal 20 MB.');
  if (buf.length < 12 || !type.magic(buf)) throw new ApiError(415, 'INVALID_FILE_CONTENT', 'Isi file tidak sesuai tipe MIME.');
  return type;
}

/**
 * Publikasikan materi iklan: Pinata IPFS bila PINATA_JWT diset (PRD Backend §7.1 #1),
 * selain itu bucket publik Supabase `media`. Nama objek = SHA-256 (idempoten).
 */
export async function publishMedia(buf: Buffer, mime: string, filename: string) {
  const type = inspectMedia(buf, mime);
  const mediaHash = sha256Hex(buf);
  const e = env();

  if (e.PINATA_JWT) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename || `media.${type.ext}`);
    form.append('pinataMetadata', JSON.stringify({ name: filename || mediaHash }));
    const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: { Authorization: `Bearer ${e.PINATA_JWT}` },
      body: form,
    });
    if (!res.ok) throw new ApiError(502, 'IPFS_UPLOAD_FAILED', `Pinata menolak upload (HTTP ${res.status}).`);
    const { IpfsHash } = (await res.json()) as { IpfsHash: string };
    const url = `${e.PINATA_GATEWAY_URL}/ipfs/${IpfsHash}`;
    return { cid: IpfsHash, mediaUrl: url, previewUrl: url, mediaHash, mediaType: type.kind, sizeBytes: buf.length };
  }

  const objectPath = `${mediaHash.slice(2)}.${type.ext}`;
  const { error } = await db().storage.from(e.SUPABASE_MEDIA_BUCKET).upload(objectPath, buf, { contentType: mime, upsert: true });
  if (error) storageError('upload media', error.message);
  const url = db().storage.from(e.SUPABASE_MEDIA_BUCKET).getPublicUrl(objectPath).data.publicUrl;
  return { cid: `sb-${mediaHash.slice(2, 48)}`, mediaUrl: url, previewUrl: url, mediaHash, mediaType: type.kind, sizeBytes: buf.length };
}

const STAGING = 'staging';

/** Signed upload URL agar browser mengunggah langsung ke Storage (melewati batas body 4.5 MB Vercel). */
export async function createMediaUploadUrl(wallet: string, mime: string, size: number) {
  const type = MEDIA_TYPES[mime];
  if (!type) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Format harus MP4, WebM, JPG, atau PNG.');
  if (!(size > 0 && size <= MAX_MEDIA_BYTES)) throw new ApiError(413, 'FILE_TOO_LARGE', 'Materi iklan maksimal 20 MB.');
  const path = `${STAGING}/${wallet}/${randomBytes(12).toString('hex')}.${type.ext}`;
  const { data, error } = await db().storage.from(env().SUPABASE_MEDIA_BUCKET).createSignedUploadUrl(path);
  if (error || !data) storageError('signed upload url', error?.message ?? 'no data');
  return { path, signedUrl: data.signedUrl, token: data.token };
}

/** Ambil file staging milik wallet, validasi + hash di server, publikasikan, lalu hapus staging. */
export async function finalizeMediaUpload(wallet: string, path: string, mime: string, filename: string) {
  if (!path.startsWith(`${STAGING}/${wallet}/`) || path.includes('..')) {
    throw new ApiError(403, 'FORBIDDEN_PATH', 'Path upload bukan milik wallet ini.');
  }
  const bucket = db().storage.from(env().SUPABASE_MEDIA_BUCKET);
  const { data, error } = await bucket.download(path);
  if (error || !data) throw new ApiError(404, 'UPLOAD_NOT_FOUND', 'File belum terunggah ke signed URL.');
  const buf = Buffer.from(await data.arrayBuffer());
  try {
    return await publishMedia(buf, mime, filename);
  } finally {
    await bucket.remove([path]);
  }
}

/** Validasi foto tempat usaha (JPG/PNG, maks 4 MB, cek magic bytes). */
export function inspectVenuePhoto(buf: Buffer, mime: string) {
  const type = VENUE_IMAGE_TYPES[mime];
  if (!type) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Foto tempat harus JPG atau PNG.');
  if (buf.length === 0 || buf.length > MAX_VENUE_PHOTO_BYTES) {
    throw new ApiError(413, 'FILE_TOO_LARGE', 'Foto tempat maksimal 4 MB.');
  }
  if (buf.length < 12 || !type.magic(buf)) {
    throw new ApiError(415, 'INVALID_FILE_CONTENT', 'Isi file tidak sesuai tipe gambar.');
  }
  return type;
}

/** Unggah foto tempat usaha ke bucket publik Supabase `media` di bawah `venues/<account>/`. */
export async function storeVenuePhoto(account: string, buf: Buffer, mime: string) {
  const type = inspectVenuePhoto(buf, mime);
  const bucket = env().SUPABASE_MEDIA_BUCKET;
  const objectPath = `venues/${account}/${sha256Hex(buf).slice(2, 26)}.${type.ext}`;
  const { error } = await db().storage.from(bucket).upload(objectPath, buf, { contentType: mime, upsert: true });
  if (error) storageError('upload venue photo', error.message);
  return { url: db().storage.from(bucket).getPublicUrl(objectPath).data.publicUrl, sizeBytes: buf.length };
}

/** Pastikan URL foto tempat berasal dari bucket Supabase Storage milik aplikasi ini. */
export function isOwnVenuePhotoUrl(url: string, supabaseUrl = env().SUPABASE_URL, bucket = env().SUPABASE_MEDIA_BUCKET): boolean {
  const prefix = `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/venues/`;
  return url.startsWith(prefix) && !url.includes('..') && /^[A-Za-z0-9/._-]+$/.test(url.slice(prefix.length)) && url.length <= 500;
}
