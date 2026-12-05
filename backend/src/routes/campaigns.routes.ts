import type { FastifyInstance } from 'fastify';
import type { Hex } from 'viem';
import { z } from 'zod';
import { requireWallet } from '../auth/middleware.js';
import { publicClient, readCampaign } from '../chain/client.js';
import { prisma } from '../lib/db.js';
import { campaignDto, isOnline } from '../lib/dto.js';
import { ApiError, parse, zAddress, zBytes32, zHour, zMicroUsdc } from '../lib/http.js';
import { localHour, priceOf, tierOf, usedSlotsByHour } from '../scheduler/slotAvailability.js';
import { uploadMedia } from '../storage/pinata.js';

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

/** MIME yang diterima POST /media + pengecekan magic bytes agar tipe tidak bisa dipalsukan. */
const MEDIA_TYPES: Record<string, { kind: 'VIDEO' | 'IMAGE'; ext: string; magic: (b: Buffer) => boolean }> = {
  'video/mp4': { kind: 'VIDEO', ext: 'mp4', magic: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  'video/webm': { kind: 'VIDEO', ext: 'webm', magic: (b) => b.readUInt32BE(0) === 0x1a45dfa3 },
  'image/jpeg': { kind: 'IMAGE', ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { kind: 'IMAGE', ext: 'png', magic: (b) => b.readUInt32BE(0) === 0x89504e47 },
};

const zId = z.union([z.string().regex(/^\d{1,18}$/), z.number().int().positive()]).transform((v) => BigInt(v));

export default async function campaignsRoutes(app: FastifyInstance) {
  // POST /media — upload materi iklan (maks 20 MB) -> IPFS, kembalikan cid + mediaHash SHA-256.
  app.post('/media', { preHandler: requireWallet }, async (req, reply) => {
    let file;
    try {
      file = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } });
    } catch (e) {
      if ((e as { code?: string }).code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
        throw new ApiError(415, 'MULTIPART_REQUIRED', 'Gunakan multipart/form-data dengan part "file".');
      }
      throw e;
    }
    if (!file) throw new ApiError(400, 'FILE_REQUIRED', 'Part "file" wajib ada.');
    const type = MEDIA_TYPES[file.mimetype];
    if (!type) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Format harus MP4, WebM, JPG, atau PNG.');
    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch (e) {
      if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new ApiError(413, 'FILE_TOO_LARGE', 'Materi iklan maksimal 20 MB.');
      throw e;
    }
    if (buf.length < 12 || !type.magic(buf)) throw new ApiError(415, 'INVALID_FILE_CONTENT', 'Isi file tidak sesuai tipe MIME.');

    const up = await uploadMedia(buf, file.filename || `media.${type.ext}`, file.mimetype, type.ext);
    return reply.code(201).send({
      cid: up.cid,
      mediaUrl: up.mediaUrl,
      previewUrl: up.mediaUrl,
      mediaHash: up.mediaHash,
      mediaType: type.kind,
      sizeBytes: buf.length,
    });
  });

  // POST /campaigns — sinkron metadata setelah CampaignEscrow.createCampaign() terkonfirmasi.
  app.post('/campaigns', { preHandler: requireWallet }, async (req, reply) => {
    const b = parse(
      z
        .object({
          onchainId: zId,
          advertiser: zAddress,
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
          pricePerPlay: zMicroUsdc,
          budget: zMicroUsdc,
          endsAt: z.string().datetime(),
          deviceAddresses: z.array(zAddress).min(1).max(50).transform((a) => [...new Set(a)]),
          txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((v) => v.toLowerCase()),
        })
        .refine((v) => v.slotStartHour <= v.slotEndHour, { message: 'slotStartHour harus <= slotEndHour', path: ['slotEndHour'] }),
      req.body,
    );
    if (b.advertiser !== req.wallet) throw new ApiError(403, 'ADVERTISER_MISMATCH', 'advertiser harus sama dengan wallet yang login.');

    const existing = await prisma.campaign.findUnique({ where: { id: b.onchainId }, include: { campaignDevices: true } });
    if (existing && (existing.mediaCid !== '' || existing.campaignDevices.length > 0)) {
      throw new ApiError(409, 'CAMPAIGN_ALREADY_REGISTERED', 'Metadata kampanye ini sudah tersimpan.');
    }

    // Verifikasi on-chain: tunggu tx terkonfirmasi lalu cocokkan CampaignEscrow.campaigns(onchainId).
    await publicClient.waitForTransactionReceipt({ hash: b.txHash as Hex, timeout: 30_000 }).catch(() => null);
    const oc = await readCampaign(b.onchainId);
    if (oc.advertiser === '0x0000000000000000000000000000000000000000') {
      throw new ApiError(400, 'CAMPAIGN_NOT_FOUND_ONCHAIN', 'Kampanye belum ada di CampaignEscrow.');
    }
    const mismatch: Record<string, { body: string; onchain: string }> = {};
    if (oc.advertiser.toLowerCase() !== b.advertiser) mismatch.advertiser = { body: b.advertiser, onchain: oc.advertiser };
    if (oc.mediaHash.toLowerCase() !== b.mediaHash) mismatch.mediaHash = { body: b.mediaHash, onchain: oc.mediaHash };
    if (oc.pricePerPlay !== b.pricePerPlay) mismatch.pricePerPlay = { body: `${b.pricePerPlay}`, onchain: `${oc.pricePerPlay}` };
    if (oc.budget !== b.budget) mismatch.budget = { body: `${b.budget}`, onchain: `${oc.budget}` };
    if (Object.keys(mismatch).length) throw new ApiError(400, 'ONCHAIN_MISMATCH', 'Data tidak cocok dengan CampaignEscrow.', mismatch);
    const endsAt = new Date(Number(oc.endsAt) * 1000);

    const campaign = await prisma.$transaction(async (tx) => {
      // Row lock anti-oversell: dua pengiklan bersamaan tidak bisa melewati 12 slot/jam (PRD Backend §5.2 #3).
      await tx.$queryRaw`SELECT address FROM devices WHERE address = ANY(${b.deviceAddresses}::varchar[]) FOR UPDATE`;
      const devices = await tx.device.findMany({ where: { address: { in: b.deviceAddresses } } });
      for (const addr of b.deviceAddresses) {
        const d = devices.find((x) => x.address === addr);
        if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', `Device ${addr} tidak ditemukan.`);
        if (d.status !== 'ACTIVE' || !d.registeredOnchain) throw new ApiError(409, 'DEVICE_NOT_ACTIVE', `Device ${addr} tidak aktif.`);
        if (b.slotStartHour < d.openHour || b.slotEndHour >= d.closeHour) {
          throw new ApiError(400, 'SLOT_OUTSIDE_OPERATING_HOURS', `Slot jam di luar jam buka ${d.name}.`, {
            deviceAddress: addr,
            openHour: d.openHour,
            closeHour: d.closeHour,
          });
        }
        const used = await usedSlotsByHour(addr, new Date(), tx);
        for (let h = b.slotStartHour; h <= b.slotEndHour; h++) {
          // Tarif tidak boleh di bawah tarif tier device pada jam tersebut (melindungi pendapatan host).
          if (b.pricePerPlay < priceOf(d, h)) {
            throw new ApiError(400, 'PRICE_BELOW_DEVICE_RATE', `pricePerPlay di bawah tarif ${tierOf(d, h)} ${d.name} jam ${h}:00.`, {
              deviceAddress: addr,
              hour: h,
              minPricePerPlay: priceOf(d, h).toString(),
            });
          }
          const available = Math.max(0, d.maxSlotsPerHour - used[h]);
          if (b.slotsPerHour > available) {
            throw new ApiError(
              409,
              'SLOT_CAPACITY_EXCEEDED',
              `Sisa kuota slot jam ${String(h).padStart(2, '0')}:00 hanya ${available} dari ${d.maxSlotsPerHour} slot.`,
              { deviceAddress: addr, hour: h, availableSlots: available, requestedSlots: b.slotsPerHour },
            );
          }
        }
      }

      const data = {
        advertiser: b.advertiser,
        title: b.title,
        mediaCid: b.mediaCid,
        mediaUrl: b.mediaUrl,
        mediaHash: b.mediaHash,
        mediaType: b.mediaType,
        format: b.format,
        durationSec: b.durationSec,
        slotTier: b.slotTier,
        slotStartHour: b.slotStartHour,
        slotEndHour: b.slotEndHour,
        slotsPerHour: b.slotsPerHour,
        pricePerPlay: b.pricePerPlay,
        budget: b.budget,
        endsAt,
        status: oc.active ? ('ACTIVE' as const) : ('PAUSED' as const),
        txHash: b.txHash,
      };
      await tx.campaign.upsert({ where: { id: b.onchainId }, create: { id: b.onchainId, ...data }, update: data });
      await tx.campaignDevice.createMany({
        data: b.deviceAddresses.map((deviceAddress) => ({ campaignId: b.onchainId, deviceAddress })),
      });
      return tx.campaign.findUniqueOrThrow({ where: { id: b.onchainId }, include: { campaignDevices: true } });
    });
    return reply.code(201).send(campaignDto(campaign));
  });

  // GET /campaigns?advertiser=&status=
  app.get('/campaigns', async (req) => {
    const q = parse(
      z.object({ advertiser: zAddress.optional(), status: z.enum(['ACTIVE', 'PAUSED', 'ENDED', 'REJECTED']).optional() }),
      req.query,
    );
    const campaigns = await prisma.campaign.findMany({
      where: { advertiser: q.advertiser, status: q.status },
      orderBy: { id: 'desc' },
      include: { campaignDevices: true },
      take: 500,
    });
    const counts = await prisma.playLog.groupBy({
      by: ['campaignId', 'status'],
      where: { campaignId: { in: campaigns.map((c) => c.id) } },
      _count: { _all: true },
    });
    const count = (id: bigint, status: 'VALID' | 'REJECTED') =>
      counts.find((x) => x.campaignId === id && x.status === status)?._count._all ?? 0;
    return {
      campaigns: campaigns.map((c) => ({
        ...campaignDto(c),
        validPlays: count(c.id, 'VALID'),
        rejectedPlays: count(c.id, 'REJECTED'),
      })),
    };
  });

  // GET /campaigns/:id/stats — analitik, galeri screenshot, settlement.
  app.get('/campaigns/:id/stats', async (req) => {
    const { id } = parse(z.object({ id: zId }), req.params);
    const c = await prisma.campaign.findUnique({
      where: { id },
      include: { campaignDevices: { include: { device: true } } },
    });
    if (!c) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Kampanye tidak ditemukan.');

    const [logs, screenshots, settlements] = await Promise.all([
      prisma.playLog.findMany({
        where: { campaignId: id },
        select: { deviceAddress: true, playedAt: true, status: true, device: { select: { timezone: true } } },
      }),
      prisma.screenshot.findMany({
        where: { campaignId: id },
        orderBy: { capturedAt: 'desc' },
        take: 60,
        include: { device: { select: { name: true } } },
      }),
      prisma.settlement.findMany({ where: { campaignId: id }, orderBy: { createdAt: 'desc' } }),
    ]);

    const hourly = new Map<number, { hour: number; validPlays: number; rejectedPlays: number }>();
    const perDevice = new Map<string, { valid: number; rejected: number; lastPlayedAt: number }>();
    for (const l of logs) {
      const h = localHour(Number(l.playedAt), l.device.timezone);
      const hb = hourly.get(h) ?? { hour: h, validPlays: 0, rejectedPlays: 0 };
      const pd = perDevice.get(l.deviceAddress) ?? { valid: 0, rejected: 0, lastPlayedAt: 0 };
      if (l.status === 'VALID') {
        hb.validPlays++;
        pd.valid++;
        pd.lastPlayedAt = Math.max(pd.lastPlayedAt, Number(l.playedAt));
      } else {
        hb.rejectedPlays++;
        pd.rejected++;
      }
      hourly.set(h, hb);
      perDevice.set(l.deviceAddress, pd);
    }
    const validPlays = logs.filter((l) => l.status === 'VALID').length;

    return {
      campaign: campaignDto({ ...c, campaignDevices: c.campaignDevices }),
      totals: {
        validPlays,
        rejectedPlays: logs.length - validPlays,
        spentUsdc: c.spentAmount.toString(),
        remainingBudgetUsdc: (c.budget - c.spentAmount).toString(),
      },
      hourlyPlays: [...hourly.values()].sort((a, b) => a.hour - b.hour),
      byDevice: c.campaignDevices.map(({ device: d }) => {
        const pd = perDevice.get(d.address) ?? { valid: 0, rejected: 0, lastPlayedAt: 0 };
        const spent = settlements.filter((s) => s.deviceAddress === d.address).reduce((t, s) => t + s.grossAmount, 0n);
        return {
          deviceAddress: d.address,
          venueName: d.name,
          locationLabel: d.locationLabel,
          validPlays: pd.valid,
          rejectedPlays: pd.rejected,
          hdmiConnected: d.lastHdmiState,
          online: isOnline(d),
          spentUsdc: spent.toString(),
          lastPlayedAt: pd.lastPlayedAt || null,
        };
      }),
      screenshots: screenshots.map((s) => ({
        id: s.id.toString(),
        deviceAddress: s.deviceAddress,
        venueName: s.device.name,
        url: s.url,
        sha256: s.sha256,
        nonce: s.nonce,
        capturedAt: s.capturedAt.toISOString(),
      })),
      settlements: settlements.map((s) => ({
        payoutIdOnchain: s.payoutIdOnchain.toString(),
        deviceAddress: s.deviceAddress,
        plays: s.plays,
        amountUsdc: s.hostAmount.toString(),
        proofRoot: s.proofRoot,
        unlockAt: s.unlockAt.toISOString(),
        disputed: s.disputed,
        slashed: s.slashed,
        claimed: s.claimed,
        txHash: s.txHash,
      })),
    };
  });
}
