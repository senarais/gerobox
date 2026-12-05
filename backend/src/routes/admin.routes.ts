import type { Settlement } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { Hex } from 'viem';
import { z } from 'zod';
import { runSettlementBatch } from '../aggregator/settler.js';
import { detectAdmin, requireAdmin } from '../auth/middleware.js';
import { publicClient, readPayout } from '../chain/client.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/db.js';
import { campaignDto } from '../lib/dto.js';
import { ApiError, parse, zAddress, zBytes32 } from '../lib/http.js';

const zId = z.union([z.string().regex(/^\d{1,18}$/), z.number().int().positive()]).transform((v) => BigInt(v));
const zTxHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional();
const REJECT_REASONS = [
  'INVALID_SIGNATURE',
  'DEVICE_INACTIVE',
  'HDMI_DISCONNECTED',
  'OUTSIDE_OPERATING_HOURS',
  'OUTSIDE_CAMPAIGN_SLOT',
  'MEDIA_HASH_MISMATCH',
  'INVALID_SEQ_REPLAY',
  'RATE_LIMIT_EXCEEDED',
  'ANOMALY_BSSID_EDID',
] as const;

const payoutDto = (s: Settlement) => ({
  payoutIdOnchain: s.payoutIdOnchain.toString(),
  campaignId: s.campaignId.toString(),
  deviceAddress: s.deviceAddress,
  hostAddress: s.hostAddress,
  plays: s.plays,
  hostAmountUsdc: s.hostAmount.toString(),
  feeAmountUsdc: s.feeAmount.toString(),
  proofRoot: s.proofRoot,
  unlockAt: s.unlockAt.toISOString(),
  disputed: s.disputed,
  disputeEvidenceHash: s.disputeEvidenceHash,
  disputeReason: s.disputeReason,
  slashed: s.slashed,
  claimed: s.claimed,
  txHash: s.txHash,
});

/** Tunggu tx dari wallet admin (bila dikirim), lalu sinkronkan flag settlement dari state on-chain `payouts(id)`. */
async function syncPayoutFromChain(payoutId: bigint, txHash?: string) {
  if (txHash) await publicClient.waitForTransactionReceipt({ hash: txHash as Hex, timeout: 30_000 }).catch(() => null);
  const p = await readPayout(payoutId);
  if (p.host === '0x0000000000000000000000000000000000000000') {
    throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Payout tidak ada di CampaignEscrow.');
  }
  return { disputed: p.disputed, claimed: p.claimed, slashed: p.disputed && p.claimed };
}

export default async function adminRoutes(app: FastifyInstance) {
  // GET /admin/settlement-queue — antrean log valid belum settle + payout aktif/disputed.
  app.get('/admin/settlement-queue', { preHandler: requireAdmin }, async () => {
    const groups = await prisma.playLog.groupBy({
      by: ['campaignId', 'deviceAddress'],
      where: { status: 'VALID', settlementId: null },
      _count: { _all: true },
    });
    const [campaigns, devices, payouts] = await Promise.all([
      prisma.campaign.findMany({ where: { id: { in: groups.map((g) => g.campaignId) } } }),
      prisma.device.findMany({ where: { address: { in: groups.map((g) => g.deviceAddress) } } }),
      prisma.settlement.findMany({
        where: { claimed: false, OR: [{ unlockAt: { gt: new Date() } }, { disputed: true }] },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      unsettled: groups.map((g) => {
        const c = campaigns.find((x) => x.id === g.campaignId);
        return {
          campaignId: g.campaignId.toString(),
          deviceAddress: g.deviceAddress,
          venueName: devices.find((d) => d.address === g.deviceAddress)?.name ?? null,
          unsettledPlays: g._count._all,
          estimatedGrossUsdc: ((c?.pricePerPlay ?? 0n) * BigInt(g._count._all)).toString(),
        };
      }),
      pendingPayouts: payouts.map(payoutDto),
    };
  });

  // POST /admin/settle — jalankan settler.runSettlementBatch(filter) langsung (demo).
  app.post('/admin/settle', { preHandler: requireAdmin }, async (req) => {
    const f = parse(z.object({ campaignId: zId.optional(), deviceAddress: zAddress.optional() }).default({}), req.body ?? {});
    return runSettlementBatch({ campaignId: f.campaignId, deviceAddress: f.deviceAddress });
  });

  // GET /admin/rejected-logs — admin; publik read-only saat DEMO_MODE (demo anti-fraud live).
  app.get('/admin/rejected-logs', async (req) => {
    if (!env.DEMO_MODE && !(await detectAdmin(req))) {
      throw new ApiError(403, 'FORBIDDEN', 'Endpoint admin butuh x-admin-api-key atau JWT wallet admin.');
    }
    const q = parse(
      z.object({
        device: zAddress.optional(),
        campaignId: zId.optional(),
        reason: z.enum(REJECT_REASONS).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
      req.query,
    );
    const logs = await prisma.playLog.findMany({
      where: { status: 'REJECTED', deviceAddress: q.device, campaignId: q.campaignId, rejectReason: q.reason },
      orderBy: { createdAt: 'desc' },
      take: q.limit,
      include: { device: { select: { name: true } } },
    });
    return {
      logs: logs.map((l) => ({
        id: l.id.toString(),
        deviceAddress: l.deviceAddress,
        venueName: l.device.name,
        campaignId: l.campaignId.toString(),
        seq: l.seq.toString(),
        playedAt: Number(l.playedAt),
        hdmiConnected: l.hdmiConnected,
        edidHash: l.edidHash,
        wifiBssidHash: l.wifiBssidHash,
        rejectReason: l.rejectReason,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  });

  // PATCH /admin/campaigns/:id/moderate
  app.patch('/admin/campaigns/:id/moderate', { preHandler: requireAdmin }, async (req) => {
    const { id } = parse(z.object({ id: zId }), req.params);
    const b = parse(z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'REJECTED']), reason: z.string().max(2000).optional() }), req.body);
    const c = await prisma.campaign.findUnique({ where: { id } });
    if (!c) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Kampanye tidak ditemukan.');
    if (c.status === 'ENDED') throw new ApiError(409, 'CAMPAIGN_ENDED', 'Kampanye sudah berakhir (sisa dana ditarik).');
    const updated = await prisma.campaign.update({
      where: { id },
      data: { status: b.status, moderationReason: b.reason ?? null },
      include: { campaignDevices: true },
    });
    return campaignDto(updated);
  });

  // POST /admin/disputes/:payoutId/flag — metadata pelengkap CampaignEscrow.flagDispute().
  app.post('/admin/disputes/:payoutId/flag', { preHandler: requireAdmin }, async (req) => {
    const { payoutId } = parse(z.object({ payoutId: zId }), req.params);
    const b = parse(z.object({ evidenceHash: zBytes32, reason: z.string().max(2000).default(''), txHash: zTxHash }), req.body);
    const s = await prisma.settlement.findUnique({ where: { payoutIdOnchain: payoutId } });
    if (!s) throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Settlement belum tercatat di database.');
    const chain = await syncPayoutFromChain(payoutId, b.txHash);
    const updated = await prisma.settlement.update({
      where: { payoutIdOnchain: payoutId },
      data: { ...chain, disputeEvidenceHash: b.evidenceHash, disputeReason: b.reason || null },
    });
    return payoutDto(updated);
  });

  // POST /admin/disputes/:payoutId/resolve — metadata pelengkap CampaignEscrow.resolveDispute().
  app.post('/admin/disputes/:payoutId/resolve', { preHandler: requireAdmin }, async (req) => {
    const { payoutId } = parse(z.object({ payoutId: zId }), req.params);
    const b = parse(z.object({ slash: z.boolean(), txHash: zTxHash }), req.body);
    const s = await prisma.settlement.findUnique({ where: { payoutIdOnchain: payoutId } });
    if (!s) throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Settlement belum tercatat di database.');
    const chain = await syncPayoutFromChain(payoutId, b.txHash);
    const updated = await prisma.settlement.update({ where: { payoutIdOnchain: payoutId }, data: chain });
    return payoutDto(updated);
  });
}
