import { beforeEach, describe, expect, it, vi } from 'vitest';

// Chain & DB palsu di memori; meniru usedRoots, cap budget kontrak, dan RPC record_settlement.
type Row = Record<string, any>;
const s = vi.hoisted(() => ({
  logs: [] as Row[],
  settlements: [] as Row[],
  mempool: [] as Row[],
  paidPlays: 0,
  budget: 0n,
  usedRoots: new Set<string>(),
  failRecord: false,
  holdTx: false,
}));

function mine() {
  for (const { plays, root } of s.mempool.splice(0)) {
    if (s.usedRoots.has(root) || s.budget === 0n) continue;
    s.usedRoots.add(root);
    const paid = BigInt(plays) < s.budget ? BigInt(plays) : s.budget;
    s.budget -= paid;
    s.paidPlays += Number(paid);
  }
}

function recordRpc({ s: row, p_log_ids }: Row) {
  let found = s.settlements.find((x) => x.payout_id_onchain === row.payout_id_onchain);
  if (!found) s.settlements.push((found = { ...row, id: s.settlements.length + 1 }));
  const id = found!.id;
  for (const l of s.logs) if (p_log_ids.includes(l.id)) l.settlement_id ??= id;
  return found;
}

function table(rows: Row[]) {
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | undefined;
  let one = false;
  const q: any = {
    select: () => q,
    order: () => q,
    limit: () => q,
    update: (p: Row) => ((patch = p), q),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    is: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    lte: (k: string, v: number) => (filters.push((r) => r[k] <= v), q),
    maybeSingle: () => ((one = true), q),
    then: (ok: (v: unknown) => unknown) => {
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      return ok({ data: one ? (hit[0] ?? null) : hit.map((r) => ({ ...r })), error: null });
    },
  };
  return q;
}

vi.mock('server-only', () => ({}));
vi.mock('viem', async (orig) => ({ ...(await orig<object>()), parseEventLogs: ({ logs }: Row) => logs }));
vi.mock('@/server/db', () => ({
  num: Number,
  must: (r: Row) => {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  },
  db: () => ({
    from: (name: 'play_logs' | 'settlements') => table(name === 'play_logs' ? s.logs : s.settlements),
    rpc: async (name: string, args: Row) => {
      if (name === 'unsettled_groups') return { data: [{ campaign_id: '1', device_address: '0x1111111111111111111111111111111111111111' }] };
      if (name === 'record_settlement') return s.failRecord ? { error: { message: 'db down' } } : { data: recordRpc(args) };
      return { data: true };
    },
  }),
}));
vi.mock('@/server/chain/client', () => ({
  CampaignEscrowAbi: [],
  isDeviceActiveOnchain: async () => true,
  readCampaign: async () => ({ advertiser: '0xad', endsAt: 10_000n, budget: s.budget, pricePerPlay: 1n }),
  chain: () => ({
    escrow: {},
    publicClient: {
      getBlock: async () => ({ timestamp: 1n }),
      readContract: async ({ functionName, args }: Row) => (functionName === 'usedRoots' ? s.usedRoots.has(args[0]) : 60n),
      simulateContract: async ({ args }: Row) => ({ request: { plays: args[2], root: args[3] } }),
      waitForTransactionReceipt: async () => {
        if (s.holdTx) throw new Error('receipt timeout');
        const args = { payoutId: 1n, host: '0xH', plays: s.paidPlays, hostAmount: 1n, feeAmount: 0n, unlockAt: 1n };
        return { status: 'success', logs: [{ args }] };
      },
    },
    walletClient: {
      writeContract: async (request: Row) => {
        s.mempool.push(request);
        if (!s.holdTx) mine();
        return '0xtx';
      },
    },
  }),
}));

const { recordSettlement, runSettlementBatch } = await import('@/server/aggregator/settler');

const addLog = (seq: number) =>
  s.logs.push({
    id: seq,
    seq,
    campaign_id: 1,
    device_address: '0x1111111111111111111111111111111111111111',
    status: 'VALID',
    settlement_id: null,
    pinned_root: null,
    played_at: seq,
    media_hash: `0x${'a'.repeat(64)}`,
    screenshot_hash: `0x${'0'.repeat(64)}`,
  });

// Event Settled yang ditangkap indexer: baris settlement tanpa log tertaut.
const index = () =>
  recordSettlement({ payout_id_onchain: '1', proof_root: [...s.usedRoots][0], plays: s.paidPlays }, []);

describe('settlement retry', () => {
  beforeEach(() => {
    Object.assign(s, { logs: [], settlements: [], mempool: [], paidPlays: 0, budget: 100n, usedRoots: new Set(), failRecord: false, holdTx: false });
    addLog(1);
    addLog(2);
  });
  const run = () => runSettlementBatch();

  it('tidak membayar ulang bila DB gagal setelah tx sukses, walau ada log baru', async () => {
    s.budget = 2n; // batch pertama menghabiskan budget; pemulihan tetap harus jalan
    s.failRecord = true;
    await run();
    expect(s.paidPlays).toBe(2);

    s.failRecord = false;
    await index();
    addLog(3);
    await run();
    expect(s.paidPlays).toBe(2);
    expect(s.logs.map((l) => l.settlement_id)).toEqual([1, 1, null]);
  });

  it('tidak membayar ulang bila tx masih menunggu di mempool', async () => {
    s.holdTx = true;
    await run();
    addLog(3);
    s.holdTx = false;
    await run();
    mine();
    expect(s.paidPlays).toBe(2);
  });
});
