import 'server-only';
import { BaseError, ContractFunctionRevertedError, parseEventLogs, type Address, type Hex } from 'viem';
import { CampaignEscrowAbi, chain, isDeviceActiveOnchain, readCampaign } from '../chain/client';
import { db, must, num } from '../db';
import { ApiError, ZERO_ADDRESS } from '../http';
import { buildMerkleRoot, hashPlayLogLeaf } from './merkle';

const MAX_PLAYS_PER_SETTLE = 4_294_967_295n; // uint32
const LEASE = 'settler';
const LEASE_TTL_SEC = 300; // > maxDuration function, cegah lease yatim terlalu lama

export interface SettlementResult {
  payoutIdOnchain: string;
  campaignId: string;
  deviceAddress: string;
  plays: number;
  hostAmountIdr: string;
  feeAmountIdr: string;
  proofRoot: string;
  unlockAt: string;
  txHash: string;
}

type RecordedSettlement = {
  payout_id_onchain: string;
  campaign_id: string;
  device_address: string;
  plays: number;
  host_amount: string;
  fee_amount: string;
  proof_root: string;
  unlock_at: string;
  tx_hash: string;
};

const toResult = (s: RecordedSettlement): SettlementResult => ({
  payoutIdOnchain: s.payout_id_onchain,
  campaignId: s.campaign_id,
  deviceAddress: s.device_address,
  plays: s.plays,
  hostAmountIdr: s.host_amount,
  feeAmountIdr: s.fee_amount,
  proofRoot: s.proof_root,
  unlockAt: new Date(s.unlock_at).toISOString(),
  txHash: s.tx_hash,
});

/** Catat settlement + tautkan log + spent_amount secara atomik (RPC idempoten per payoutId). */
export async function recordSettlement(s: Record<string, string | number>, logIds: number[]) {
  return must(await db().rpc('record_settlement', { s, p_log_ids: logIds })) as RecordedSettlement;
}

/**
 * Batch settlement (PRD Backend §6.2): log VALID belum di-settle dikelompokkan per (campaignId, device),
 * diurutkan seq ASC, dibuat proofRoot Merkle, lalu `CampaignEscrow.settle()` dipanggil oleh AGGREGATOR_ROLE.
 * Lease DB mencegah dua instance serverless men-settle log yang sama dengan root berbeda.
 */
export async function runSettlementBatch(filter: { campaignId?: bigint; deviceAddress?: string } = {}) {
  if (!must(await db().rpc('acquire_lease', { p_name: LEASE, p_ttl_sec: LEASE_TTL_SEC }))) {
    throw new ApiError(409, 'SETTLEMENT_IN_PROGRESS', 'Batch settlement lain sedang berjalan.');
  }
  try {
    const groups = must(
      await db().rpc('unsettled_groups', {
        ...(filter.campaignId !== undefined ? { p_campaign_id: num(filter.campaignId) } : {}),
        ...(filter.deviceAddress ? { p_device: filter.deviceAddress } : {}),
      }),
    );
    const settlements: SettlementResult[] = [];
    const skipped: { campaignId: string; deviceAddress: string; reason: string }[] = [];
    for (const g of groups) {
      try {
        const r = await settleGroup(BigInt(g.campaign_id), g.device_address as Address);
        if ('reason' in r) skipped.push({ campaignId: g.campaign_id, deviceAddress: g.device_address, reason: r.reason });
        else settlements.push(r);
      } catch (err) {
        skipped.push({ campaignId: g.campaign_id, deviceAddress: g.device_address, reason: describeError(err) });
      }
    }
    return { settledCount: settlements.length, settlements, skipped };
  } finally {
    await db().rpc('release_lease', { p_name: LEASE });
  }
}

async function settleGroup(campaignId: bigint, device: Address): Promise<SettlementResult | { reason: string }> {
  const { publicClient, walletClient, escrow } = chain();
  let logs = must(
    await db()
      .from('play_logs')
      .select('id, seq, played_at, media_hash, screenshot_hash, pinned_root')
      .eq('campaign_id', num(campaignId))
      .eq('device_address', device)
      .eq('status', 'VALID')
      .is('settlement_id', null)
      .order('seq', { ascending: true })
      .limit(5000),
  );
  if (logs.length === 0) return { reason: 'NO_UNSETTLED_LOGS' };
  // Batch yang txnya sudah pernah dikirim diulang persis (root sama), agar kontrak menolak bayar dua kali.
  const pinned = logs[0].pinned_root;
  if (pinned) logs = logs.filter((l) => l.pinned_root === pinned);

  const c = await readCampaign(campaignId);
  if (c.advertiser === ZERO_ADDRESS) return { reason: 'CAMPAIGN_NOT_FOUND_ONCHAIN' };
  // Cap ke jumlah tayang yang masih terbayar sisa escrow on-chain.
  const maxAffordable = c.budget / c.pricePerPlay;
  const cap = maxAffordable < MAX_PLAYS_PER_SETTLE ? maxAffordable : MAX_PLAYS_PER_SETTLE;
  if (!pinned && cap > 0n && BigInt(logs.length) > cap) logs = logs.slice(0, Number(cap));

  const proofRoot = buildMerkleRoot(
    logs.map((l) =>
      hashPlayLogLeaf({
        campaignId,
        device,
        seq: BigInt(l.seq),
        playedAt: BigInt(l.played_at),
        mediaHash: l.media_hash as Hex,
        screenshotHash: l.screenshot_hash as Hex,
      }),
    ),
  );
  const logIds = logs.map((l) => l.id);

  // Pemulihan: tx sebelumnya sukses on-chain tapi DB gagal -> tautkan ulang ke settlement yang terindeks.
  const used = (await publicClient.readContract({ ...escrow, functionName: 'usedRoots', args: [proofRoot] })) as boolean;
  if (used) {
    const existing = must(await db().from('settlements').select('*').eq('proof_root', proofRoot).maybeSingle());
    if (!existing) return { reason: 'PROOF_ROOT_USED_WAITING_INDEXER' };
    return toResult(
      await recordSettlement(
        {
          payout_id_onchain: existing.payout_id_onchain,
          campaign_id: existing.campaign_id,
          device_address: existing.device_address,
          host_address: existing.host_address,
          plays: existing.plays,
          gross_amount: existing.gross_amount,
          host_amount: existing.host_amount,
          fee_amount: existing.fee_amount,
          proof_root: existing.proof_root,
          unlock_at: existing.unlock_at,
          tx_hash: existing.tx_hash,
        },
        logIds,
      ),
    );
  }

  const block = await publicClient.getBlock();
  const grace = (await publicClient.readContract({ ...escrow, functionName: 'SETTLE_GRACE_PERIOD' })) as bigint;
  if (block.timestamp >= c.endsAt + grace) return { reason: 'SETTLEMENT_GRACE_PERIOD_EXPIRED' };

  if (maxAffordable === 0n) return { reason: 'INSUFFICIENT_CAMPAIGN_BUDGET' };
  if (!(await isDeviceActiveOnchain(device))) return { reason: 'DEVICE_NOT_ACTIVE_ONCHAIN' };

  const { request } = await publicClient.simulateContract({
    ...escrow,
    account: walletClient.account,
    functionName: 'settle',
    args: [campaignId, device, logs.length, proofRoot],
  });
  // Ditandai sebelum kirim: DB gagal / timeout setelah ini tidak mengubah isi batch.
  // Semua log VALID baru punya seq lebih besar, jadi `lte(seq)` tepat mengenai batch ini.
  must(
    await db()
      .from('play_logs')
      .update({ pinned_root: proofRoot })
      .eq('campaign_id', num(campaignId))
      .eq('device_address', device)
      .eq('status', 'VALID')
      .is('settlement_id', null)
      .lte('seq', logs[logs.length - 1].seq),
  );
  const txHash = await walletClient.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') throw new Error(`settle tx reverted: ${txHash}`);

  const [ev] = parseEventLogs({ abi: CampaignEscrowAbi, logs: receipt.logs, eventName: 'Settled' }) as unknown as {
    args: { payoutId: bigint; host: Address; plays: number; hostAmount: bigint; feeAmount: bigint; unlockAt: bigint };
  }[];
  if (!ev) throw new Error(`Event Settled tidak ditemukan di tx ${txHash}`);
  const a = ev.args;
  return toResult(
    await recordSettlement(
      {
        payout_id_onchain: a.payoutId.toString(),
        campaign_id: campaignId.toString(),
        device_address: device.toLowerCase(),
        host_address: a.host.toLowerCase(),
        plays: Number(a.plays),
        gross_amount: (a.hostAmount + a.feeAmount).toString(),
        host_amount: a.hostAmount.toString(),
        fee_amount: a.feeAmount.toString(),
        proof_root: proofRoot,
        unlock_at: new Date(Number(a.unlockAt) * 1000).toISOString(),
        tx_hash: txHash,
      },
      logIds,
    ),
  );
}

export function describeError(err: unknown): string {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (revert?.data?.errorName) return `${revert.data.errorName}(${(revert.data.args ?? []).join(', ')})`;
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
}
