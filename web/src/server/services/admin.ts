import 'server-only';
import type { Hex } from 'viem';
import { z } from 'zod';
import { syncIfStale } from '../aggregator/indexer';
import { runSettlementBatch } from '../aggregator/settler';
import { isAdminRequest, requireAdmin } from '../auth/guards';
import { chain, readPayout } from '../chain/client';
import { db, must, num } from '../db';
import { env } from '../env';
import { ApiError, iso, parse, readJson, ZERO_ADDRESS, zAddress, zBytes32, zId, zTxHash } from '../http';
import { campaignDto, payoutDto } from './dto';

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

/** GET /admin/settlement-queue — antrean log valid belum settle + payout aktif/disputed. */
export async function settlementQueue(req: Request) {
  await requireAdmin(req);
  await syncIfStale();
  const [groups, payouts] = await Promise.all([
    db().rpc('unsettled_groups', {}).then(must),
    db()
      .from('settlements')
      .select('*')
      .eq('claimed', false)
      .or(`unlock_at.gt.${new Date().toISOString()},disputed.eq.true`)
      .order('created_at', { ascending: false })
      .then(must),
  ]);
  return {
    unsettled: groups.map((g) => ({
      campaignId: g.campaign_id,
      deviceAddress: g.device_address,
      venueName: g.venue_name,
      unsettledPlays: g.unsettled_plays,
      estimatedGrossUsdc: (BigInt(g.price_per_play) * BigInt(g.unsettled_plays)).toString(),
    })),
    pendingPayouts: payouts.map(payoutDto),
  };
}

/** POST /admin/settle — jalankan settlement batch langsung (demo). */
export async function settleNow(req: Request) {
  await requireAdmin(req);
  // Body opsional: kosong = settle semua batch.
  const raw = await req.text();
  let body: unknown = {};
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Body harus JSON valid.');
    }
  }
  const f = parse(z.object({ campaignId: zId.optional(), deviceAddress: zAddress.optional() }), body);
  return runSettlementBatch({ campaignId: f.campaignId, deviceAddress: f.deviceAddress });
}

/** GET /admin/rejected-logs — admin; publik read-only saat DEMO_MODE (demo anti-fraud live). */
export async function rejectedLogs(req: Request) {
  if (!env().DEMO_MODE && !(await isAdminRequest(req))) {
    throw new ApiError(403, 'FORBIDDEN', 'Endpoint admin butuh x-admin-api-key atau JWT wallet admin.');
  }
  const q = parse(
    z.object({
      device: zAddress.optional(),
      campaignId: zId.optional(),
      reason: z.enum(REJECT_REASONS).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    Object.fromEntries(new URL(req.url).searchParams),
  );
  let query = db().from('play_logs').select('*, devices(name)').eq('status', 'REJECTED').order('created_at', { ascending: false }).limit(q.limit);
  if (q.device) query = query.eq('device_address', q.device);
  if (q.campaignId !== undefined) query = query.eq('campaign_id', num(q.campaignId));
  if (q.reason) query = query.eq('reject_reason', q.reason);
  return {
    logs: must(await query).map((l) => ({
      id: String(l.id),
      deviceAddress: l.device_address,
      venueName: (l.devices as { name: string } | null)?.name ?? null,
      campaignId: String(l.campaign_id),
      seq: String(l.seq),
      playedAt: l.played_at,
      hdmiConnected: l.hdmi_connected,
      edidHash: l.edid_hash,
      wifiBssidHash: l.wifi_bssid_hash,
      rejectReason: l.reject_reason,
      createdAt: iso(l.created_at),
    })),
  };
}

/** PATCH /admin/campaigns/:id/moderate */
export async function moderateCampaign(req: Request, rawId: string) {
  await requireAdmin(req);
  const id = num(parse(zId, rawId));
  const b = parse(z.object({ status: z.enum(['ACTIVE', 'PAUSED', 'REJECTED']), reason: z.string().max(2000).optional() }), await readJson(req));
  const c = must(await db().from('campaigns').select('status').eq('id', id).maybeSingle());
  if (!c) throw new ApiError(404, 'CAMPAIGN_NOT_FOUND', 'Kampanye tidak ditemukan.');
  if (c.status === 'ENDED') throw new ApiError(409, 'CAMPAIGN_ENDED', 'Kampanye sudah berakhir (sisa dana ditarik).');
  const updated = must(
    await db().from('campaigns').update({ status: b.status, moderation_reason: b.reason ?? null }).eq('id', id).select('*, campaign_devices(device_address)').single(),
  );
  return campaignDto(updated, updated.campaign_devices.map((cd) => cd.device_address));
}

/** Tunggu tx admin (bila dikirim), lalu flag settlement disinkronkan dari state on-chain `payouts(id)`. */
async function syncPayoutFromChain(payoutId: bigint, txHash?: string) {
  if (txHash) await chain().publicClient.waitForTransactionReceipt({ hash: txHash as Hex, timeout: 30_000 }).catch(() => null);
  const p = await readPayout(payoutId);
  if (p.host === ZERO_ADDRESS) throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Payout tidak ada di CampaignEscrow.');
  return { disputed: p.disputed, claimed: p.claimed, slashed: p.disputed && p.claimed };
}

async function settlementOr404(payoutId: bigint) {
  const s = must(await db().from('settlements').select('id').eq('payout_id_onchain', num(payoutId)).maybeSingle());
  if (!s) throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Settlement belum tercatat di database.');
}

/** POST /admin/disputes/:payoutId/flag — metadata pelengkap CampaignEscrow.flagDispute(). */
export async function flagDispute(req: Request, rawPayoutId: string) {
  await requireAdmin(req);
  const payoutId = parse(zId, rawPayoutId);
  const b = parse(z.object({ evidenceHash: zBytes32, reason: z.string().max(2000).default(''), txHash: zTxHash.optional() }), await readJson(req));
  await settlementOr404(payoutId);
  const state = await syncPayoutFromChain(payoutId, b.txHash);
  return payoutDto(
    must(
      await db()
        .from('settlements')
        .update({ ...state, dispute_evidence_hash: b.evidenceHash, dispute_reason: b.reason || null })
        .eq('payout_id_onchain', num(payoutId))
        .select('*')
        .single(),
    ),
  );
}

/** POST /admin/disputes/:payoutId/resolve — metadata pelengkap CampaignEscrow.resolveDispute(). */
export async function resolveDispute(req: Request, rawPayoutId: string) {
  await requireAdmin(req);
  const payoutId = parse(zId, rawPayoutId);
  const b = parse(z.object({ slash: z.boolean(), txHash: zTxHash.optional() }), await readJson(req));
  await settlementOr404(payoutId);
  const state = await syncPayoutFromChain(payoutId, b.txHash);
  return payoutDto(must(await db().from('settlements').update(state).eq('payout_id_onchain', num(payoutId)).select('*').single()));
}
