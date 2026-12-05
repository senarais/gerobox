import type { FastifyInstance } from 'fastify';
import { tuning } from '../config/env.js';
import { prisma } from '../lib/db.js';

export default async function publicRoutes(app: FastifyInstance) {
  app.get('/health', async () => ({ ok: true }));

  // GET /public/stats — counter Landing Page, data real only (PRD Backend §3.3 A1).
  app.get('/public/stats', async () => {
    const now = new Date();
    const onlineSince = new Date(now.getTime() - tuning.onlineTimeoutSec * 1000);
    const [activeDevices, onlineDevices, verifiedPlaysTotal, rejectedPlaysTotal, escrow, payout, activeCampaigns, recent] =
      await Promise.all([
        prisma.device.count({ where: { status: 'ACTIVE', registeredOnchain: true } }),
        prisma.device.count({ where: { status: 'ACTIVE', registeredOnchain: true, lastHeartbeatAt: { gte: onlineSince } } }),
        prisma.playLog.count({ where: { status: 'VALID' } }),
        prisma.playLog.count({ where: { status: 'REJECTED' } }),
        prisma.campaign.aggregate({ where: { status: { not: 'ENDED' } }, _sum: { budget: true, spentAmount: true } }),
        prisma.settlement.aggregate({ where: { slashed: false }, _sum: { hostAmount: true } }),
        prisma.campaign.count({ where: { status: 'ACTIVE', endsAt: { gt: now }, mediaCid: { not: '' } } }),
        prisma.playLog.findMany({
          where: { status: 'VALID' },
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: { device: { select: { name: true } }, settlement: { select: { proofRoot: true, txHash: true } } },
        }),
      ]);
    return {
      activeDevices,
      onlineDevices,
      verifiedPlaysTotal,
      rejectedPlaysTotal,
      // Escrow yang masih terkunci = total deposit - terpakai (kampanye belum ENDED).
      totalEscrowUsdc: ((escrow._sum.budget ?? 0n) - (escrow._sum.spentAmount ?? 0n)).toString(),
      settledPayoutUsdc: (payout._sum.hostAmount ?? 0n).toString(),
      activeCampaigns,
      recentProofs: recent.map((l) => ({
        logId: l.id.toString(),
        campaignId: l.campaignId.toString(),
        deviceAddress: l.deviceAddress,
        venueName: l.device.name,
        playedAt: Number(l.playedAt),
        screenshotUrl: l.screenshotUrl,
        proofRoot: l.settlement?.proofRoot ?? null,
        txHash: l.settlement?.txHash ?? null,
      })),
    };
  });
}
