import 'server-only';
import { z } from 'zod';
import { syncIfStale } from '../aggregator/indexer';
import { requireUser } from '../auth/guards';
import { operatorWrite } from '../chain/client';
import { big, db, must, num } from '../db';
import { ApiError, iso, json, parse, readJson, zAddress, zBytes32, zHour, zId, zIdr } from '../http';
import { priceOf, tierOf } from '../scheduler/time';
import { createMediaUploadUrl, finalizeMediaUpload, publishMedia } from '../storage/storage';
import { campaignDto, isOnline } from './dto';
import { createSnapOrder } from './payments';

/** POST /media — multipart (doc PRD); di Vercel efektif <= 4.5 MB, file lebih besar pakai upload-url + finalize. */
export async function uploadMedia(req: Request) {
  await requireUser(req);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new ApiError(415, 'MULTIPART_REQUIRED', 'Gunakan multipart/form-data dengan part "file".');
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw new ApiError(400, 'FILE_REQUIRED', 'Part "file" wajib ada.');
  const out = await publishMedia(Buffer.from(await file.arrayBuffer()), file.type, file.name);
  return json(out, 201);
}

/** POST /media/upload-url — signed upload URL Supabase Storage (maks 20 MB). */
export async function mediaUploadUrl(req: Request) {
  const { account: wallet } = await requireUser(req);
  const b = parse(z.object({ mimeType: z.string(), size: z.number().int() }), await readJson(req));
  return createMediaUploadUrl(wallet, b.mimeType, b.size);
}

/** POST /media/finalize — hash & validasi file yang sudah diunggah ke signed URL, lalu publikasikan. */
export async function mediaFinalize(req: Request) {
  const { account: wallet } = await requireUser(req);
  const b = parse(z.object({ path: z.string().max(300), mimeType: z.string(), filename: z.string().max(200).default('') }), await readJson(req));
  return json(await finalizeMediaUpload(wallet, b.path, b.mimeType, b.filename), 201);
}

const MIN_BUDGET_IDR = 10_000n;

const zCreate = z
  .object({
    title: z.string().trim().min(1).max(120),
    mediaCid: z.string().min(1).max(128),
    mediaUrl: z.string().url(),
    mediaHash: zBytes32,
    mediaType: z.enum(['VIDEO', 'IMAGE']),
    format: z.enum(['FULLSCREEN', 'LBAR']),
    durationSec: z.coerce.number().int().min(1).max(300).default(15),
    slotTier: z.enum(['REGULAR', 'PRIME']),
    slotStartHour: zHour,
    slotEndHour: zHour,
    slotsPerHour: z.coerce.number().int().min(1).max(12),
    pricePerPlay: zIdr,
    budget: zIdr,
    endsAt: z.string().datetime(),
    deviceAddresses: z.array(zAddress).min(1).max(50).transform((a) => [...new Set(a)]),
  })
  .refine((v) => v.slotStartHour <= v.slotEndHour, { message: 'slotStartHour harus <= slotEndHour', path: ['slotEndHour'] })
  .refine((v) => v.budget >= MIN_BUDGET_IDR && v.budget >= v.pricePerPlay, { message: `budget minimal Rp${MIN_BUDGET_IDR} dan >= pricePerPlay`, path: ['budget'] })
  .refine((v) => Date.parse(v.endsAt) > Date.now() + 10 * 60_000, { message: 'endsAt minimal 10 menit dari sekarang', path: ['endsAt'] });

/**
 * POST /campaigns — validasi lalu buat order Midtrans Snap. Kampanye baru tercatat on-chain & aktif
 * setelah pembayaran lunas (webhook / polling -> activateOrder).
 */
export async function createCampaign(req: Request) {
  const s = await requireUser(req);
  const b = parse(zCreate, await readJson(req));

  // Validasi device (status, jam buka, tarif tier). Kuota slot dicek atomik di RPC register_campaign saat aktivasi.
  const devices = must(await db().from('devices').select('*').in('address', b.deviceAddresses));
  for (const addr of b.deviceAddresses) {
    const d = devices.find((x) => x.address === addr);
    if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', `Device ${addr} tidak ditemukan.`);
    if (d.status !== 'ACTIVE' || !d.registered_onchain) throw new ApiError(409, 'DEVICE_NOT_ACTIVE', `Device ${addr} tidak aktif.`);
    if (b.slotStartHour < d.open_hour || b.slotEndHour >= d.close_hour) {
      throw new ApiError(400, 'SLOT_OUTSIDE_OPERATING_HOURS', `Slot jam di luar jam buka ${d.name}.`, {
        deviceAddress: addr,
        openHour: d.open_hour,
        closeHour: d.close_hour,
      });
    }
    for (let h = b.slotStartHour; h <= b.slotEndHour; h++) {
      // Tarif tidak boleh di bawah tarif tier device pada jam tersebut (melindungi pendapatan host).
      if (b.pricePerPlay < priceOf(d, h)) {
        throw new ApiError(400, 'PRICE_BELOW_DEVICE_RATE', `pricePerPlay di bawah tarif ${tierOf(d, h)} ${d.name} jam ${h}:00.`, {
          deviceAddress: addr,
          hour: h,
          minPricePerPlay: priceOf(d, h).toString(),
        });
      }
    }
  }

  return json(
    await createSnapOrder({
      account: s.account,
      email: s.email,
      grossIdr: b.budget,
      origin: new URL(req.url).origin,
      draft: {
        title: b.title,
        media_cid: b.mediaCid,
        media_url: b.mediaUrl,
        media_hash: b.mediaHash,
        media_type: b.mediaType,
        format: b.format,
        duration_sec: b.durationSec,
        slot_tier: b.slotTier,
        slot_start_hour: b.slotStartHour,
        slot_end_hour: b.slotEndHour,
        slots_per_hour: b.slotsPerHour,
        price_per_play: b.pricePerPlay.toString(),
        budget: b.budget.toString(),
        ends_at: new Date(b.endsAt).toISOString(),
        devices: b.deviceAddresses,
      },
    }),
    201,
  );
}

/** PATCH /campaigns/:id — advertiser pemilik menjeda/melanjutkan kampanye (operator kirim tx). */
export async function setCampaignActive(req: Request, rawId: string) {
  const s = await requireUser(req);
  const id = parse(zId, rawId);
  const b = parse(z.object({ active: z.boolean() }), await readJson(req));
  const c = must(await db().from('campaigns').select('advertiser, status').eq('id', num(id)).maybeSingle());
  if (!c || (c.advertiser !== s.account && !s.isAdmin)) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Kampanye tidak ditemukan.');
  if (c.status === 'ENDED' || c.status === 'REJECTED') throw new ApiError(409, 'CAMPAIGN_CLOSED', `Kampanye sudah ${c.status}.`);
  const { hash } = await operatorWrite('escrow', 'setActive', [id, b.active]);
  const updated = must(
    await db().from('campaigns').update({ status: b.active ? 'ACTIVE' : 'PAUSED' }).eq('id', num(id)).select('*, campaign_devices(device_address)').single(),
  );
  return { ...campaignDto(updated, updated.campaign_devices.map((cd) => cd.device_address)), txHash: hash };
}

/** GET /campaigns?advertiser=&status= */
export async function listCampaigns(url: URL) {
  const q = parse(
    z.object({ advertiser: zAddress.optional(), status: z.enum(['ACTIVE', 'PAUSED', 'ENDED', 'REJECTED']).optional() }),
    Object.fromEntries(url.searchParams),
  );
  await syncIfStale();
  let query = db().from('campaigns').select('*, campaign_devices(device_address)').order('id', { ascending: false }).limit(500);
  if (q.advertiser) query = query.eq('advertiser', q.advertiser);
  if (q.status) query = query.eq('status', q.status);
  const campaigns = must(await query);
  const counts = campaigns.length ? must(await db().rpc('campaign_play_counts', { p_ids: campaigns.map((c) => c.id) })) : [];
  return {
    campaigns: campaigns.map((c) => {
      const n = counts.find((x) => x.campaign_id === String(c.id));
      return {
        ...campaignDto(c, c.campaign_devices.map((cd) => cd.device_address)),
        validPlays: n?.valid_plays ?? 0,
        rejectedPlays: n?.rejected_plays ?? 0,
      };
    }),
  };
}

/** GET /campaigns/:id/stats — analitik, galeri screenshot, settlement. */
export async function campaignStats(rawId: string) {
  const id = num(parse(zId, rawId));
  await syncIfStale();
  const c = must(await db().from('campaigns').select('*, campaign_devices(devices(*))').eq('id', id).maybeSingle());
  if (!c) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Kampanye tidak ditemukan.');

  const [hourlyRows, screenshots, settlements] = await Promise.all([
    db().rpc('campaign_hourly', { p_id: id }).then(must),
    db().from('screenshots').select('*, devices(name)').eq('campaign_id', id).order('captured_at', { ascending: false }).limit(60).then(must),
    db().from('settlements').select('*').eq('campaign_id', id).order('created_at', { ascending: false }).then(must),
  ]);

  const hourly = new Map<number, { hour: number; validPlays: number; rejectedPlays: number }>();
  const perDevice = new Map<string, { valid: number; rejected: number; lastPlayedAt: number }>();
  for (const r of hourlyRows) {
    const hb = hourly.get(r.hour) ?? { hour: r.hour, validPlays: 0, rejectedPlays: 0 };
    hb.validPlays += r.valid_plays;
    hb.rejectedPlays += r.rejected_plays;
    hourly.set(r.hour, hb);
    const pd = perDevice.get(r.device_address) ?? { valid: 0, rejected: 0, lastPlayedAt: 0 };
    pd.valid += r.valid_plays;
    pd.rejected += r.rejected_plays;
    pd.lastPlayedAt = Math.max(pd.lastPlayedAt, r.last_played_at ?? 0);
    perDevice.set(r.device_address, pd);
  }
  const validPlays = [...perDevice.values()].reduce((t, p) => t + p.valid, 0);
  const rejectedPlays = [...perDevice.values()].reduce((t, p) => t + p.rejected, 0);
  const linked = c.campaign_devices.map((cd) => cd.devices).filter((d): d is NonNullable<typeof d> => !!d);

  return {
    campaign: campaignDto(c, linked.map((d) => d.address)),
    totals: {
      validPlays,
      rejectedPlays,
      spentIdr: String(c.spent_amount),
      remainingBudgetIdr: (big(c.budget) - big(c.spent_amount)).toString(),
    },
    hourlyPlays: [...hourly.values()].sort((a, b) => a.hour - b.hour),
    byDevice: linked.map((d) => {
      const pd = perDevice.get(d.address) ?? { valid: 0, rejected: 0, lastPlayedAt: 0 };
      const spent = settlements.filter((s) => s.device_address === d.address).reduce((t, s) => t + big(s.gross_amount), 0n);
      return {
        deviceAddress: d.address,
        venueName: d.name,
        locationLabel: d.location_label,
        formattedAddress: d.formatted_address ?? null,
        googleMapsUri: d.google_maps_uri ?? null,
        validPlays: pd.valid,
        rejectedPlays: pd.rejected,
        hdmiConnected: d.last_hdmi_state,
        online: isOnline(d),
        spentIdr: spent.toString(),
        lastPlayedAt: pd.lastPlayedAt || null,
      };
    }),
    screenshots: screenshots.map((s) => ({
      id: String(s.id),
      deviceAddress: s.device_address,
      venueName: (s.devices as { name: string } | null)?.name ?? null,
      url: s.url,
      sha256: s.sha256,
      nonce: s.nonce,
      capturedAt: iso(s.captured_at),
    })),
    settlements: settlements.map((s) => ({
      payoutIdOnchain: String(s.payout_id_onchain),
      deviceAddress: s.device_address,
      plays: s.plays,
      amountIdr: String(s.host_amount),
      proofRoot: s.proof_root,
      unlockAt: iso(s.unlock_at),
      disputed: s.disputed,
      slashed: s.slashed,
      txHash: s.tx_hash,
    })),
  };
}
