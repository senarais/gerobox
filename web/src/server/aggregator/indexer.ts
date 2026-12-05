import 'server-only';
import type { Abi, Address, Hex } from 'viem';
import { chain } from '../chain/client';
import { big, db, must, num } from '../db';
import { env, tuning } from '../env';
import { ZERO_BYTES32 } from '../http';
import { recordSettlement } from './settler';

const CHUNK = 2_000n; // batas aman range eth_getLogs RPC publik
const MAX_CHUNKS_PER_RUN = 10; // batasi durasi per invocation serverless; sisanya lanjut di panggilan berikut

type Ev = { eventName: string; args: Record<string, unknown>; transactionHash: Hex };
const lc = (a: unknown) => String(a).toLowerCase();
const isoSec = (sec: unknown) => new Date(Number(sec) * 1000).toISOString();

/** DeviceRegistry events -> devices (PRD Backend §6.3). */
async function handleRegistry(ev: Ev) {
  const a = ev.args;
  if (ev.eventName === 'DeviceRegistered') {
    must(
      await db()
        .from('devices')
        .upsert(
          {
            address: lc(a.device),
            registered_onchain: true,
            host_address: lc(a.host),
            status: 'ACTIVE',
            registered_at: isoSec(a.registeredAt),
            pending_host_address: null,
          },
          { onConflict: 'address' },
        ),
    );
  } else if (ev.eventName === 'DeviceStatusUpdated') {
    must(await db().from('devices').update({ status: a.active ? 'ACTIVE' : 'PAUSED' }).eq('address', lc(a.device)));
  }
}

/** CampaignEscrow events -> campaigns & settlements (PRD Backend §6.3). Semua handler idempoten. */
async function handleEscrow(ev: Ev) {
  const a = ev.args;
  switch (ev.eventName) {
    case 'CampaignCreated':
      // Placeholder bila POST /campaigns belum masuk; metadata (media, slot, device) dilengkapi endpoint itu.
      must(
        await db()
          .from('campaigns')
          .upsert(
            {
              id: num(a.campaignId as bigint),
              advertiser: lc(a.advertiser),
              media_cid: '',
              media_url: '',
              media_hash: lc(a.mediaHash),
              slot_start_hour: 0,
              slot_end_hour: 23,
              price_per_play: num(a.pricePerPlay as bigint),
              budget: num(a.budget as bigint),
              ends_at: isoSec(a.endsAt),
              tx_hash: ev.transactionHash,
            },
            { onConflict: 'id', ignoreDuplicates: true },
          ),
      );
      break;
    case 'CampaignStatusUpdated':
      must(
        await db()
          .from('campaigns')
          .update({ status: a.active ? 'ACTIVE' : 'PAUSED' })
          .eq('id', num(a.campaignId as bigint))
          .not('status', 'in', '(ENDED,REJECTED)'),
      );
      break;
    case 'Settled': {
      const host = a.hostAmount as bigint;
      const fee = a.feeAmount as bigint;
      await recordSettlement(
        {
          payout_id_onchain: (a.payoutId as bigint).toString(),
          campaign_id: (a.campaignId as bigint).toString(),
          device_address: lc(a.device),
          host_address: lc(a.host),
          plays: Number(a.plays),
          gross_amount: (host + fee).toString(),
          host_amount: host.toString(),
          fee_amount: fee.toString(),
          proof_root: lc(a.proofRoot),
          unlock_at: isoSec(a.unlockAt),
          tx_hash: ev.transactionHash,
        },
        [],
      );
      break;
    }
    case 'Claimed':
      must(
        await db()
          .from('settlements')
          .update({ claimed: true, claimed_tx_hash: ev.transactionHash })
          .eq('payout_id_onchain', num(a.payoutId as bigint)),
      );
      break;
    case 'DisputeFlagged':
      must(
        await db()
          .from('settlements')
          .update({ disputed: true, dispute_evidence_hash: lc(a.evidenceHash ?? ZERO_BYTES32) })
          .eq('payout_id_onchain', num(a.payoutId as bigint)),
      );
      break;
    case 'DisputeResolved':
      // slashed: final & tidak bisa diklaim (cocok state on-chain); tidak: kembali claimable setelah unlockAt.
      must(
        await db()
          .from('settlements')
          .update(a.slashed ? { slashed: true, disputed: true, claimed: true } : { slashed: false, disputed: false })
          .eq('payout_id_onchain', num(a.payoutId as bigint)),
      );
      break;
    case 'RemainingWithdrawn':
      must(await db().from('campaigns').update({ status: 'ENDED' }).eq('id', num(a.campaignId as bigint)));
      break;
  }
}

async function cursorOf(name: string) {
  const row = must(await db().from('sync_cursors').select('*').eq('contract_name', name).maybeSingle());
  const start = env().START_BLOCK;
  return { block: row ? big(row.last_synced_block) : start > 0n ? start - 1n : -1n, updatedAt: row ? Date.parse(row.updated_at) : 0 };
}

async function syncContract(
  name: string,
  target: { address: Address; abi: Abi },
  handler: (ev: Ev) => Promise<void>,
  upTo: bigint,
): Promise<bigint> {
  let from = (await cursorOf(name)).block + 1n;
  let chunks = 0;
  let reached = from - 1n;
  while (from <= upTo && chunks < MAX_CHUNKS_PER_RUN) {
    const to = from + CHUNK - 1n < upTo ? from + CHUNK - 1n : upTo;
    const events = (await chain().publicClient.getContractEvents({ ...target, fromBlock: from, toBlock: to })) as unknown as Ev[];
    for (const ev of events) await handler(ev);
    must(await db().rpc('advance_sync_cursor', { p_name: name, p_block: num(to) }));
    reached = to;
    from = to + 1n;
    chunks++;
  }
  if (from > upTo && chunks === 0) must(await db().rpc('advance_sync_cursor', { p_name: name, p_block: num(upTo) }));
  return reached;
}

/** Satu putaran sinkronisasi; DeviceRegistry lebih dulu dan CampaignEscrow tidak melewatinya (FK devices). */
export async function syncOnce() {
  const { publicClient, registry, escrow } = chain();
  const latest = await publicClient.getBlockNumber();
  const registryReached = await syncContract('DeviceRegistry', registry, handleRegistry, latest);
  await syncContract('CampaignEscrow', escrow, handleEscrow, registryReached < latest ? registryReached : latest);
}

/**
 * Indexer lazy untuk serverless (pengganti worker polling): dipanggil dari endpoint baca & cron.
 * Dilewati bila kursor baru saja diperbarui. Kegagalan RPC tidak menggagalkan request pemanggil.
 */
export async function syncIfStale() {
  try {
    const [r, e] = await Promise.all([cursorOf('DeviceRegistry'), cursorOf('CampaignEscrow')]);
    if (Date.now() - Math.min(r.updatedAt, e.updatedAt) < tuning().indexerMinIntervalMs) return;
    await syncOnce();
  } catch (err) {
    console.error('indexer sync gagal:', err);
  }
}
