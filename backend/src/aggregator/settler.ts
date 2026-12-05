import { BaseError, ContractFunctionRevertedError, parseEventLogs, type Address, type Hex } from 'viem';
import {
  CampaignEscrowAbi,
  escrow,
  isDeviceActiveOnchain,
  publicClient,
  readCampaign,
  walletClient,
} from '../chain/client.js';
import { prisma } from '../lib/db.js';
import { ApiError } from '../lib/http.js';
import { buildMerkleRoot, hashPlayLogLeaf } from './merkle.js';

const MAX_PLAYS_PER_SETTLE = 4_294_967_295; // uint32

export interface SettleFilter {
  campaignId?: bigint;
  deviceAddress?: string;
}

export interface SettlementResult {
  payoutIdOnchain: string;
  campaignId: string;
  deviceAddress: string;
  plays: number;
  hostAmountUsdc: string;
  feeAmountUsdc: string;
  proofRoot: Hex;
  unlockAt: string;
  txHash: Hex;
}

let running = false;

/**
 * Batch settlement (PRD Backend §6.2): log VALID yang belum di-settle dikelompokkan per (campaignId, device),
 * diurutkan seq ASC, dibuat proofRoot Merkle, lalu `CampaignEscrow.settle()` dipanggil oleh AGGREGATOR_ROLE.
 */
export async function runSettlementBatch(filter: SettleFilter = {}) {
  if (running) throw new ApiError(409, 'SETTLEMENT_IN_PROGRESS', 'Batch settlement lain sedang berjalan.');
  running = true;
  try {
    const groups = await prisma.playLog.groupBy({
      by: ['campaignId', 'deviceAddress'],
      where: { status: 'VALID', settlementId: null, ...filter },
      orderBy: [{ campaignId: 'asc' }, { deviceAddress: 'asc' }],
    });
    const settlements: SettlementResult[] = [];
    const skipped: { campaignId: string; deviceAddress: string; reason: string }[] = [];
    for (const g of groups) {
      try {
        const r = await settleGroup(g.campaignId, g.deviceAddress);
        if ('reason' in r) skipped.push({ campaignId: g.campaignId.toString(), deviceAddress: g.deviceAddress, reason: r.reason });
        else settlements.push(r);
      } catch (err) {
        skipped.push({ campaignId: g.campaignId.toString(), deviceAddress: g.deviceAddress, reason: describeError(err) });
      }
    }
    return { settledCount: settlements.length, settlements, skipped };
  } finally {
    running = false;
  }
}

async function settleGroup(campaignId: bigint, deviceAddress: string): Promise<SettlementResult | { reason: string }> {
  let logs = await prisma.playLog.findMany({
    where: { campaignId, deviceAddress, status: 'VALID', settlementId: null },
    orderBy: { seq: 'asc' },
  });
  if (logs.length === 0) return { reason: 'NO_UNSETTLED_LOGS' };

  const c = await readCampaign(campaignId);
  if (c.advertiser === '0x0000000000000000000000000000000000000000') return { reason: 'CAMPAIGN_NOT_FOUND_ONCHAIN' };
  const block = await publicClient.getBlock();
  const grace = (await publicClient.readContract({ ...escrow, functionName: 'SETTLE_GRACE_PERIOD' })) as bigint;
  if (block.timestamp >= c.endsAt + grace) return { reason: 'SETTLEMENT_GRACE_PERIOD_EXPIRED' };

  // Cap ke jumlah tayang yang masih terbayar sisa escrow on-chain.
  const maxAffordable = c.budget / c.pricePerPlay;
  if (maxAffordable === 0n) return { reason: 'INSUFFICIENT_CAMPAIGN_BUDGET' };
  const cap = Number(maxAffordable < BigInt(MAX_PLAYS_PER_SETTLE) ? maxAffordable : BigInt(MAX_PLAYS_PER_SETTLE));
  logs = logs.slice(0, cap);

  const device = deviceAddress as Address;
  if (!(await isDeviceActiveOnchain(device))) return { reason: 'DEVICE_NOT_ACTIVE_ONCHAIN' };

  const proofRoot = buildMerkleRoot(
    logs.map((l) =>
      hashPlayLogLeaf({
        campaignId,
        device,
        seq: l.seq,
        playedAt: l.playedAt,
        mediaHash: l.mediaHash as Hex,
        screenshotHash: l.screenshotHash as Hex,
      }),
    ),
  );
  const logIds = logs.map((l) => l.id);

  // Pemulihan: tx sebelumnya sukses on-chain tapi DB gagal update -> tautkan ulang ke settlement yang terindeks.
  const used = (await publicClient.readContract({ ...escrow, functionName: 'usedRoots', args: [proofRoot] })) as boolean;
  if (used) {
    const existing = await prisma.settlement.findFirst({ where: { proofRoot } });
    if (!existing) return { reason: 'PROOF_ROOT_USED_WAITING_INDEXER' };
    await linkLogs(existing.id, logIds, campaignId, existing.grossAmount);
    return toResult(existing);
  }

  const { request } = await publicClient.simulateContract({
    ...escrow,
    account: walletClient.account,
    functionName: 'settle',
    args: [campaignId, device, logs.length, proofRoot],
  });
  const txHash = await walletClient.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') throw new Error(`settle tx reverted: ${txHash}`);

  const [ev] = parseEventLogs({ abi: CampaignEscrowAbi, logs: receipt.logs, eventName: 'Settled' }) as unknown as {
    args: { payoutId: bigint; host: Address; plays: number; hostAmount: bigint; feeAmount: bigint; unlockAt: bigint };
  }[];
  if (!ev) throw new Error(`Event Settled tidak ditemukan di tx ${txHash}`);
  const a = ev.args;
  const gross = a.hostAmount + a.feeAmount;

  const settlement = await prisma.$transaction(async (tx) => {
    const s = await tx.settlement.upsert({
      where: { payoutIdOnchain: a.payoutId },
      create: {
        payoutIdOnchain: a.payoutId,
        campaignId,
        deviceAddress,
        hostAddress: a.host.toLowerCase(),
        plays: Number(a.plays),
        grossAmount: gross,
        hostAmount: a.hostAmount,
        feeAmount: a.feeAmount,
        proofRoot,
        unlockAt: new Date(Number(a.unlockAt) * 1000),
        txHash,
      },
      update: {},
    });
    await tx.playLog.updateMany({ where: { id: { in: logIds } }, data: { settlementId: s.id } });
    await tx.campaign.update({ where: { id: campaignId }, data: { spentAmount: { increment: gross } } });
    return s;
  });
  return toResult(settlement);
}

async function linkLogs(settlementId: bigint, logIds: bigint[], campaignId: bigint, gross: bigint) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.playLog.updateMany({
      where: { id: { in: logIds }, settlementId: null },
      data: { settlementId },
    });
    if (count > 0) await tx.campaign.update({ where: { id: campaignId }, data: { spentAmount: { increment: gross } } });
  });
}

function toResult(s: {
  payoutIdOnchain: bigint;
  campaignId: bigint;
  deviceAddress: string;
  plays: number;
  hostAmount: bigint;
  feeAmount: bigint;
  proofRoot: string;
  unlockAt: Date;
  txHash: string;
}): SettlementResult {
  return {
    payoutIdOnchain: s.payoutIdOnchain.toString(),
    campaignId: s.campaignId.toString(),
    deviceAddress: s.deviceAddress,
    plays: s.plays,
    hostAmountUsdc: s.hostAmount.toString(),
    feeAmountUsdc: s.feeAmount.toString(),
    proofRoot: s.proofRoot as Hex,
    unlockAt: s.unlockAt.toISOString(),
    txHash: s.txHash as Hex,
  };
}

export function describeError(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) return `${revert.data.errorName}(${(revert.data.args ?? []).join(', ')})`;
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Cron settlement berkala (produksi 1 jam). */
export function startSettlementCron(intervalMs: number, log: (msg: string) => void) {
  return setInterval(() => {
    runSettlementBatch()
      .then((r) => r.settledCount > 0 && log(`settlement cron: ${r.settledCount} batch di-settle`))
      .catch((e) => log(`settlement cron gagal: ${describeError(e)}`));
  }, intervalMs);
}
