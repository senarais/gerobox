import type { Address, Hex } from 'viem';
import { escrow, publicClient, registry } from '../chain/client.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/db.js';
import { ZERO_BYTES32 } from '../lib/http.js';

const CHUNK = 2_000n; // batas aman range eth_getLogs RPC publik

type Ev = { eventName: string; args: Record<string, unknown>; transactionHash: Hex };

const lc = (a: unknown) => String(a).toLowerCase();
const date = (sec: unknown) => new Date(Number(sec) * 1000);

/** DeviceRegistry events -> tabel devices (PRD Backend §6.3). */
async function handleRegistry(ev: Ev) {
  const a = ev.args;
  if (ev.eventName === 'DeviceRegistered') {
    const address = lc(a.device);
    const data = {
      registeredOnchain: true,
      hostAddress: lc(a.host),
      status: 'ACTIVE' as const,
      registeredAt: date(a.registeredAt),
      pendingHostAddress: null,
    };
    await prisma.device.upsert({ where: { address }, create: { address, ...data }, update: data });
  } else if (ev.eventName === 'DeviceStatusUpdated') {
    await prisma.device.updateMany({
      where: { address: lc(a.device) },
      data: { status: a.active ? 'ACTIVE' : 'PAUSED' },
    });
  }
}

/** CampaignEscrow events -> campaigns & settlements (PRD Backend §6.3). Semua handler idempoten. */
async function handleEscrow(ev: Ev) {
  const a = ev.args;
  switch (ev.eventName) {
    case 'CampaignCreated': {
      const id = a.campaignId as bigint;
      // Placeholder bila POST /campaigns dari FE belum masuk; metadata (media, slot, device) dilengkapi endpoint itu.
      await prisma.campaign.upsert({
        where: { id },
        create: {
          id,
          advertiser: lc(a.advertiser),
          mediaCid: '',
          mediaUrl: '',
          mediaHash: lc(a.mediaHash),
          slotStartHour: 0,
          slotEndHour: 23,
          pricePerPlay: a.pricePerPlay as bigint,
          budget: a.budget as bigint,
          endsAt: date(a.endsAt),
          txHash: ev.transactionHash,
        },
        update: {},
      });
      break;
    }
    case 'CampaignStatusUpdated':
      await prisma.campaign.updateMany({
        where: { id: a.campaignId as bigint, status: { notIn: ['ENDED', 'REJECTED'] } },
        data: { status: a.active ? 'ACTIVE' : 'PAUSED' },
      });
      break;
    case 'Settled': {
      const payoutId = a.payoutId as bigint;
      const hostAmount = a.hostAmount as bigint;
      const feeAmount = a.feeAmount as bigint;
      await prisma.settlement.upsert({
        where: { payoutIdOnchain: payoutId },
        create: {
          payoutIdOnchain: payoutId,
          campaignId: a.campaignId as bigint,
          deviceAddress: lc(a.device),
          hostAddress: lc(a.host),
          plays: Number(a.plays),
          grossAmount: hostAmount + feeAmount,
          hostAmount,
          feeAmount,
          proofRoot: lc(a.proofRoot),
          unlockAt: date(a.unlockAt),
          txHash: ev.transactionHash,
        },
        update: {},
      });
      break;
    }
    case 'Claimed':
      await prisma.settlement.updateMany({
        where: { payoutIdOnchain: a.payoutId as bigint },
        data: { claimed: true, claimedTxHash: ev.transactionHash },
      });
      break;
    case 'DisputeFlagged':
      await prisma.settlement.updateMany({
        where: { payoutIdOnchain: a.payoutId as bigint },
        data: { disputed: true, disputeEvidenceHash: lc(a.evidenceHash ?? ZERO_BYTES32) },
      });
      break;
    case 'DisputeResolved':
      await prisma.settlement.updateMany({
        where: { payoutIdOnchain: a.payoutId as bigint },
        // slashed: final & tidak bisa diklaim (cocok state on-chain); tidak: kembali claimable setelah unlockAt.
        data: a.slashed ? { slashed: true, disputed: true, claimed: true } : { slashed: false, disputed: false },
      });
      break;
    case 'RemainingWithdrawn':
      await prisma.campaign.updateMany({ where: { id: a.campaignId as bigint }, data: { status: 'ENDED' } });
      break;
  }
}

async function cursorOf(name: string): Promise<bigint> {
  const c = await prisma.syncCursor.findUnique({ where: { contractName: name } });
  return c ? c.lastSyncedBlock : env.START_BLOCK > 0n ? env.START_BLOCK - 1n : 0n;
}

async function syncContract(
  name: string,
  target: { address: Address; abi: typeof registry.abi },
  handler: (ev: Ev) => Promise<void>,
  upTo: bigint,
): Promise<bigint> {
  let from = (await cursorOf(name)) + 1n;
  while (from <= upTo) {
    const to = from + CHUNK - 1n < upTo ? from + CHUNK - 1n : upTo;
    const events = (await publicClient.getContractEvents({ ...target, fromBlock: from, toBlock: to })) as unknown as Ev[];
    for (const ev of events) await handler(ev);
    await prisma.syncCursor.upsert({
      where: { contractName: name },
      create: { contractName: name, lastSyncedBlock: to },
      update: { lastSyncedBlock: to },
    });
    from = to + 1n;
  }
  return upTo;
}

/** Satu putaran sinkronisasi; DeviceRegistry lebih dulu agar device sudah ada saat event Settled diproses. */
export async function syncOnce() {
  const latest = await publicClient.getBlockNumber();
  await syncContract('DeviceRegistry', registry, handleRegistry, latest);
  await syncContract('CampaignEscrow', escrow, handleEscrow, latest);
}

/** Worker polling `getContractEvents` dengan kursor `sync_cursors` (tidak overlap antar putaran). */
export function startChainIndexer(intervalMs: number, log: (msg: string) => void) {
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      try {
        await syncOnce();
      } catch (e) {
        log(`indexer error: ${e instanceof Error ? e.message : String(e)}`);
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  };
  void loop();
  return () => {
    stopped = true;
  };
}
