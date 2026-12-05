import type { Device, Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireWallet } from '../auth/middleware.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/db.js';
import { hostDevice, isClaimable, publicDevice } from '../lib/dto.js';
import { ApiError, parse, zAddress, zHour, zMicroUsdc } from '../lib/http.js';
import { availableSummary, hoursView, localDate, usedSlotsByHour } from '../scheduler/slotAvailability.js';

const zCategory = z.enum(['COFFEESHOP', 'WARKOP', 'BARBERSHOP', 'KLINIK', 'OTHER']);
const zTimezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'timezone IANA tidak valid');
const zPrimeHours = z.array(zHour).max(24).transform((a) => [...new Set(a)].sort((x, y) => x - y));

/** Validasi profil venue setelah digabung (PRD Backend §3.3 B4). */
function assertVenueProfile(d: Pick<Device, 'openHour' | 'closeHour' | 'regularPrice' | 'primePrice' | 'maxSlotsPerHour'>) {
  if (!(d.openHour < d.closeHour)) throw new ApiError(400, 'INVALID_HOURS', 'openHour harus lebih kecil dari closeHour.');
  if (d.regularPrice <= 0n) throw new ApiError(400, 'INVALID_PRICE', 'regularPrice harus > 0.');
  if (d.primePrice < d.regularPrice) throw new ApiError(400, 'INVALID_PRICE', 'primePrice harus >= regularPrice.');
  if (d.maxSlotsPerHour < 1 || d.maxSlotsPerHour > 12) {
    throw new ApiError(400, 'INVALID_SLOTS', 'maxSlotsPerHour harus 1..12.');
  }
}

export default async function devicesRoutes(app: FastifyInstance) {
  // GET /devices — katalog layar publik untuk pengiklan.
  app.get('/devices', async (req) => {
    const q = parse(
      z.object({
        category: zCategory.optional(),
        location: z.string().max(100).optional(),
        search: z.string().max(100).optional(),
        openAt: zHour.optional(),
        tier: z.enum(['REGULAR', 'PRIME']).optional(),
        status: z.enum(['UNPAIRED', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'ALL']).default('ACTIVE'),
      }),
      req.query,
    );
    const where: Prisma.DeviceWhereInput = {};
    if (q.status !== 'ALL') where.status = q.status;
    if (q.category) where.category = q.category;
    if (q.location) where.locationLabel = { contains: q.location, mode: 'insensitive' };
    if (q.search) {
      where.OR = [
        { name: { contains: q.search, mode: 'insensitive' } },
        { locationLabel: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    if (q.openAt !== undefined) {
      where.openHour = { lte: q.openAt };
      where.closeHour = { gt: q.openAt };
    }
    const devices = await prisma.device.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    const out = [];
    for (const d of devices) {
      const summary = availableSummary(d, await usedSlotsByHour(d.address));
      if (q.tier === 'PRIME' && summary.primeAvailable === 0) continue;
      if (q.tier === 'REGULAR' && summary.regularAvailable === 0) continue;
      out.push({ ...publicDevice(d), availableSlotsSummary: summary });
    }
    return { devices: out };
  });

  // GET /devices/:address/slots — ketersediaan 24 jam (dayparting).
  app.get('/devices/:address/slots', async (req) => {
    const { address } = parse(z.object({ address: zAddress }), req.params);
    const { date } = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.query);
    const d = await prisma.device.findUnique({ where: { address } });
    if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device tidak ditemukan.');
    // Kuota berlaku harian; untuk tanggal mendatang, kampanye yang sudah berakhir sebelum tanggal itu tidak dihitung.
    const today = localDate(Date.now(), d.timezone);
    const at = date && date > today ? new Date(`${date}T00:00:00Z`) : new Date();
    const used = await usedSlotsByHour(address, at);
    return {
      deviceAddress: d.address,
      date: date ?? today,
      timezone: d.timezone,
      openHour: d.openHour,
      closeHour: d.closeHour,
      maxSlotsPerHour: d.maxSlotsPerHour,
      hours: hoursView(d, used),
    };
  });

  // POST /devices/:address/pairing-init — Host memulai pairing 2-langkah.
  app.post('/devices/:address/pairing-init', { preHandler: requireWallet }, async (req) => {
    const { address } = parse(z.object({ address: zAddress }), req.params);
    const b = parse(
      z.object({
        hostAddress: zAddress,
        pairingCode: z.string().regex(/^[A-Za-z0-9]{4,12}$/).transform((s) => s.toUpperCase()),
        name: z.string().trim().min(1).max(120),
        category: zCategory,
        locationLabel: z.string().trim().max(200).default(''),
        openHour: zHour,
        closeHour: z.coerce.number().int().min(1).max(24),
        primeHours: zPrimeHours,
        regularPrice: zMicroUsdc,
        primePrice: zMicroUsdc,
        timezone: zTimezone.default('Asia/Jakarta'),
        maxSlotsPerHour: z.coerce.number().int().min(1).max(12).default(12),
      }),
      req.body,
    );
    if (b.hostAddress !== req.wallet) throw new ApiError(403, 'HOST_MISMATCH', 'hostAddress harus sama dengan wallet yang login.');
    assertVenueProfile(b);
    const existing = await prisma.device.findUnique({ where: { address } });
    if (existing?.registeredOnchain) throw new ApiError(409, 'ALREADY_REGISTERED', 'Device sudah terdaftar on-chain.');

    const data = {
      pendingHostAddress: b.hostAddress,
      pairingCode: b.pairingCode,
      pairingSignature: null,
      pairingInitiatedAt: new Date(),
      name: b.name,
      category: b.category,
      locationLabel: b.locationLabel,
      openHour: b.openHour,
      closeHour: b.closeHour,
      primeHours: b.primeHours,
      regularPrice: b.regularPrice,
      primePrice: b.primePrice,
      timezone: b.timezone,
      maxSlotsPerHour: b.maxSlotsPerHour,
    };
    await prisma.device.upsert({ where: { address }, create: { address, ...data }, update: data });
    return { status: 'WAITING_DEVICE_SIGNATURE', deviceAddress: address, registryAddress: env.DEVICE_REGISTRY_ADDRESS };
  });

  // PATCH /devices/:address — Host pemilik atau Admin.
  app.patch('/devices/:address', { preHandler: requireWallet }, async (req) => {
    const { address } = parse(z.object({ address: zAddress }), req.params);
    const b = parse(
      z
        .object({
          name: z.string().trim().min(1).max(120),
          category: zCategory,
          locationLabel: z.string().trim().max(200),
          openHour: zHour,
          closeHour: z.coerce.number().int().min(1).max(24),
          primeHours: zPrimeHours,
          regularPrice: zMicroUsdc,
          primePrice: zMicroUsdc,
          maxSlotsPerHour: z.coerce.number().int().min(1).max(12),
          timezone: zTimezone,
          status: z.enum(['ACTIVE', 'PAUSED']),
        })
        .partial()
        .strict(),
      req.body,
    );
    const d = await prisma.device.findUnique({ where: { address } });
    if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device tidak ditemukan.');
    if (!req.isAdmin && d.hostAddress !== req.wallet) {
      throw new ApiError(403, 'NOT_DEVICE_HOST', 'Hanya host pemilik device atau admin.');
    }
    if (b.status === 'ACTIVE' && !d.registeredOnchain) {
      throw new ApiError(409, 'NOT_REGISTERED', 'Device belum terdaftar on-chain.');
    }
    assertVenueProfile({ ...d, ...b });
    const updated = await prisma.device.update({ where: { address }, data: b });
    return hostDevice(updated);
  });

  // GET /hosts/:address/devices — daftar box + ringkasan saldo payout host.
  app.get('/hosts/:address/devices', async (req) => {
    const { address } = parse(z.object({ address: zAddress }), req.params);
    const [devices, settlements] = await Promise.all([
      prisma.device.findMany({
        where: { OR: [{ hostAddress: address }, { pendingHostAddress: address }] },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.settlement.findMany({
        where: { hostAddress: address },
        orderBy: { createdAt: 'desc' },
        include: { device: { select: { name: true } } },
      }),
    ]);
    const now = Date.now();
    let pending = 0n;
    let claimable = 0n;
    let total = 0n;
    for (const s of settlements) {
      if (s.slashed) continue;
      total += s.hostAmount;
      if (s.claimed) continue;
      if (isClaimable(s, now)) claimable += s.hostAmount;
      else pending += s.hostAmount;
    }
    return {
      devices: devices.map(hostDevice),
      summary: {
        pendingBalanceUsdc: pending.toString(),
        claimableBalanceUsdc: claimable.toString(),
        totalEarnedUsdc: total.toString(),
      },
      pendingPayouts: settlements.map((s) => ({
        id: s.id.toString(),
        payoutIdOnchain: s.payoutIdOnchain.toString(),
        campaignId: s.campaignId.toString(),
        deviceAddress: s.deviceAddress,
        venueName: s.device.name,
        plays: s.plays,
        amountUsdc: s.hostAmount.toString(),
        proofRoot: s.proofRoot,
        unlockAt: s.unlockAt.toISOString(),
        disputed: s.disputed,
        slashed: s.slashed,
        claimed: s.claimed,
        claimable: isClaimable(s, now),
        txHash: s.txHash,
        claimedTxHash: s.claimedTxHash,
      })),
    };
  });
}
