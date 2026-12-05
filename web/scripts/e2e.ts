/**
 * E2E Definition of Done (PRD Backend §7.4 #2-#6) terhadap stack yang sedang jalan:
 * Anvil (chain-id 84532) + kontrak (alamat NEXT_PUBLIC_*) + Supabase + Next.js (npm run dev).
 *
 *   npm run e2e   (butuh: next dev di :3001, Anvil + kontrak, Supabase)
 *
 * Memakai kunci uji publik Anvil (akun #0 admin, #2 host, #3 advertiser). JANGAN dipakai di jaringan publik.
 */
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseEventLogs,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import CampaignEscrowAbi from '../src/server/chain/abis/CampaignEscrow.json';
import DeviceRegistryAbi from '../src/server/chain/abis/DeviceRegistry.json';
import MockUSDCAbi from '../src/server/chain/abis/MockUSDC.json';
import { SimStb, ZERO_BYTES32 } from './stb-sim';

const API = process.env.E2E_API ?? 'http://localhost:3001/api';
const ADMIN_KEY = process.env.ADMIN_API_KEY!;
const C = {
  MockUSDC: process.env.NEXT_PUBLIC_MOCK_USDC_ADDRESS as Address,
  DeviceRegistry: process.env.NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS as Address,
  CampaignEscrow: process.env.NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS as Address,
};
const chain = { ...baseSepolia, id: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 84532) };
const transport = http(process.env.NEXT_PUBLIC_RPC_URL);
const pub = createPublicClient({ chain, transport });
const wallet = (pk: Hex) => createWalletClient({ chain, transport, account: privateKeyToAccount(pk) });
const admin = wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const host = wallet('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const adv = wallet('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
const hostAddr = host.account.address.toLowerCase() as Address;
const advAddr = adv.account.address.toLowerCase() as Address;

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  -> ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}
async function send(w: ReturnType<typeof wallet>, address: Address, abi: unknown, functionName: string, args: unknown[]) {
  const hash = await w.writeContract({ address, abi: abi as Abi, functionName, args, chain, account: w.account });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${functionName} reverted`);
  return receipt;
}
async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await sleep(1000);
    v = await fn();
  }
  return v;
}
const wibHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function createCampaignOnchain(mediaHash: Hex, budget: bigint, price: bigint, endsAt: bigint) {
  await send(adv, C.MockUSDC, MockUSDCAbi, 'approve', [C.CampaignEscrow, budget]);
  const r = await send(adv, C.CampaignEscrow, CampaignEscrowAbi, 'createCampaign', [mediaHash, budget, price, endsAt]);
  const [ev] = parseEventLogs({ abi: CampaignEscrowAbi as Abi, logs: r.logs, eventName: 'CampaignCreated' }) as any[];
  return { id: ev.args.campaignId as bigint, txHash: r.transactionHash };
}

async function main() {
  const h = wibHour();
  const [openHour, closeHour] = h >= 4 ? [4, 24] : [0, 3];
  console.log(`jam WIB sekarang ${h}:00 -> jam buka device ${openHour}-${closeHour}`);
  const stb = new SimStb(API, chain.id);

  // ---- SIWE host ----
  const { json: n } = await api('POST', '/auth/nonce', { address: hostAddr });
  const message = `Sign in to DePIN Ads\nNonce: ${n.nonce}`;
  const signature = await host.signMessage({ account: host.account, message });
  const { json: auth } = await api('POST', '/auth/verify', { address: hostAddr, message, signature });
  check('SIWE: /auth/verify menerbitkan JWT', typeof auth?.token === 'string' && auth.role === 'USER', auth);
  const replay = await api('POST', '/auth/verify', { address: hostAddr, message, signature });
  check('SIWE: nonce sekali pakai', replay.status === 401, replay.json);
  const hostAuth = { authorization: `Bearer ${auth.token}` };

  // ---- DoD #2: pairing 2-langkah ----
  check('pairing-status device baru: registered=false', (await stb.pairingStatus()).registered === false);
  const init = await api(
    'POST',
    `/devices/${stb.address}/pairing-init`,
    {
      hostAddress: hostAddr,
      pairingCode: stb.pairingCode,
      name: 'Kopi E2E',
      category: 'COFFEESHOP',
      locationLabel: 'Kemang, Jakarta Selatan',
      openHour,
      closeHour,
      primeHours: [h],
      regularPrice: '50000',
      primePrice: '100000',
      timezone: 'Asia/Jakarta',
    },
    hostAuth,
  );
  check('pairing-init -> WAITING_DEVICE_SIGNATURE', init.json?.status === 'WAITING_DEVICE_SIGNATURE', init.json);
  check('STB melihat hostAddress', (await stb.pairingStatus()).hostAddress === hostAddr);
  const sub = await stb.submitPairing(hostAddr);
  check('pairing-signature -> SIGNATURE_STORED', sub.json?.status === 'SIGNATURE_STORED', sub.json);
  const { json: ps } = await api('GET', `/devices/${stb.address}/pairing-status`);
  await send(host, C.DeviceRegistry, DeviceRegistryAbi, 'registerDevice', [stb.address, ps.signature]);
  const reg = await until(() => stb.pairingStatus(), (s) => s.registered);
  check('DeviceRegistry.registerDevice -> pairing-status registered=true', reg.registered === true, reg);
  const hostDevs = await until(
    () => api('GET', `/hosts/${hostAddr}/devices`),
    (r) => r.json?.devices?.find((d: any) => d.address === stb.address)?.status === 'ACTIVE',
  );
  check('indexer: devices.status=ACTIVE & registered_onchain', !!hostDevs.json.devices.find((d: any) => d.address === stb.address && d.registeredOnchain));

  // ---- media + kampanye (dayparting & anti-oversell, DoD #4) ----
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'ad.png');
  const mediaRes = await fetch(`${API}/media`, { method: 'POST', body: form, headers: { 'x-wallet-address': advAddr } });
  const mediaDirect = (await mediaRes.json()) as any;
  check('POST /media (multipart) -> 201 + mediaHash SHA-256', mediaRes.status === 201 && /^0x[0-9a-f]{64}$/.test(mediaDirect.mediaHash), mediaDirect);
  // Alur Vercel (> 4.5 MB): signed upload URL -> PUT langsung ke Supabase Storage -> finalize.
  const upUrl = await api('POST', '/media/upload-url', { mimeType: 'image/png', size: PNG.length }, { 'x-wallet-address': advAddr });
  const put = await fetch(upUrl.json.signedUrl, { method: 'PUT', body: PNG, headers: { 'content-type': 'image/png' } });
  const fin = await api('POST', '/media/finalize', { path: upUrl.json.path, mimeType: 'image/png', filename: 'ad.png' }, { 'x-wallet-address': advAddr });
  const media = fin.json;
  check('signed upload: PUT storage + finalize -> mediaHash sama', put.ok && fin.status === 201 && media.mediaHash === mediaDirect.mediaHash, { put: put.status, fin: fin.json });
  const stolen = await api('POST', '/media/finalize', { path: upUrl.json.path, mimeType: 'image/png' }, { 'x-wallet-address': hostAddr });
  check('finalize path milik wallet lain -> 403', stolen.status === 403, stolen.json);

  await send(adv, C.MockUSDC, MockUSDCAbi, 'faucet', [advAddr, 100_000_000n]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const advH = { 'x-wallet-address': advAddr };
  const body = (id: bigint, txHash: Hex, slotsPerHour: number, budget: bigint, endsAt: bigint) => ({
    onchainId: id.toString(),
    advertiser: advAddr,
    title: `E2E #${id}`,
    mediaCid: media.cid,
    mediaUrl: media.mediaUrl,
    mediaHash: media.mediaHash,
    mediaType: media.mediaType,
    format: 'FULLSCREEN',
    durationSec: 15,
    slotTier: 'PRIME',
    slotStartHour: h,
    slotEndHour: h,
    slotsPerHour,
    pricePerPlay: '100000',
    budget: budget.toString(),
    endsAt: new Date(Number(endsAt) * 1000).toISOString(),
    deviceAddresses: [stb.address],
    txHash,
  });
  const A = await createCampaignOnchain(media.mediaHash, 50_000_000n, 100_000n, now + 3600n);
  const resA = await api('POST', '/campaigns', body(A.id, A.txHash, 8, 50_000_000n, now + 3600n), advH);
  check('kampanye A (8 slot) -> 201', resA.status === 201, resA.json);
  const endsB = now + 45n;
  const B = await createCampaignOnchain(media.mediaHash, 1_000_000n, 100_000n, endsB);
  const resB = await api('POST', '/campaigns', body(B.id, B.txHash, 1, 1_000_000n, endsB), advH);
  check('kampanye B (1 slot) -> 201', resB.status === 201, resB.json);
  const Cc = await createCampaignOnchain(media.mediaHash, 1_000_000n, 100_000n, now + 3600n);
  const resC = await api('POST', '/campaigns', body(Cc.id, Cc.txHash, 8, 1_000_000n, now + 3600n), advH);
  check('kampanye C (8 slot) -> 409 SLOT_CAPACITY_EXCEEDED', resC.status === 409 && resC.json?.error?.code === 'SLOT_CAPACITY_EXCEEDED', resC.json);
  const forged = await api('POST', '/campaigns', { ...body(Cc.id, Cc.txHash, 1, 1_000_000n, now + 3600n), pricePerPlay: '1' }, advH);
  check('POST /campaigns data != on-chain -> 400 ONCHAIN_MISMATCH', forged.json?.error?.code === 'ONCHAIN_MISMATCH', forged.json);
  const slots = await api('GET', `/devices/${stb.address}/slots`);
  const sh = slots.json.hours.find((x: any) => x.hour === h);
  check('slots jam ini: used 9, available 3, PRIME', sh.usedSlots === 9 && sh.availableSlots === 3 && sh.tier === 'PRIME', sh);

  // ---- heartbeat + playlist ----
  const hb = await stb.heartbeat();
  check('heartbeat: serverTimestampSec + challenge First-Play', !!hb.json.serverTimestampSec && typeof hb.json.captureNonce === 'string', hb.json);
  const pl = await stb.playlist();
  const ids = pl.json.campaigns.map((c: any) => c.id);
  check('playlist berisi A & B (format FULLSCREEN, id number)', ids.includes(Number(A.id)) && ids.includes(Number(B.id)) && pl.json.campaigns[0].format === 'FULLSCREEN', pl.json);

  // ---- DoD #5: screenshot ----
  const jpeg = SimStb.fakeJpeg();
  const target = Number(hb.json.targetCampaignId);
  const badShot = await stb.uploadScreenshot(target, { buf: jpeg.buf, sha256: keccak256(toHex('salah')) });
  check('screenshot sha256 salah -> 400 HASH_MISMATCH', badShot.status === 400 && badShot.json?.error?.code === 'HASH_MISMATCH', badShot.json);
  const shot = await stb.uploadScreenshot(target, jpeg, hb.json.captureNonce);
  check('screenshot valid + nonce -> 201', shot.status === 201, shot.json);
  const img = await fetch(shot.json.url);
  check('URL screenshot bisa dibuka', img.status === 200);
  const reuse = await stb.uploadScreenshot(target, jpeg, hb.json.captureNonce);
  check('nonce challenge sekali pakai -> 400', reuse.status === 400, reuse.json);

  // ---- DoD #3: verifier anti-fraud ----
  const t0 = Math.floor(Date.now() / 1000);
  const base = { mediaHash: media.mediaHash as Hex, durationSec: 15, hdmiConnected: true, screenshotHash: ZERO_BYTES32 };
  const l1 = await stb.signLog({ ...base, campaignId: target, playedAt: t0, screenshotHash: jpeg.sha256 });
  const l2 = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 3 });
  const lHdmi = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 4, hdmiConnected: false });
  const d = new Date((t0 + 7 * 3600) * 1000);
  const at0300 = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3) / 1000) - 7 * 3600;
  const l0300 = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: at0300 });
  const lMedia = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 5, mediaHash: keccak256(toHex('lain')) });
  const lForged = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 5 });
  lForged.payload = { ...lForged.payload, seq: lForged.payload.seq + 1000 };
  const savedBssid = stb.wifiBssidHash;
  stb.wifiBssidHash = keccak256(toHex('router-rumah'));
  const lBssid = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 6 });
  stb.wifiBssidHash = savedBssid;
  const l3 = await stb.signLog({ ...base, campaignId: Number(A.id), playedAt: t0 + 6 });
  const otherId = target === Number(A.id) ? Number(B.id) : Number(A.id);
  const l4 = await stb.signLog({ ...base, campaignId: otherId, playedAt: t0 + 9 });

  const r1 = await stb.postLogs([l1, l2, lHdmi, l0300, lMedia, lForged, lBssid, l3, l4]);
  const bySeq = (s: number) => r1.json.results.find((r: any) => r.seq === s);
  check('POST /logs selalu 200', r1.status === 200, r1.json);
  check('log valid -> VALID', [l1, l2, l3, l4].every((l) => bySeq(l.payload.seq)?.status === 'VALID'), r1.json.results);
  check('hdmiConnected=false -> HDMI_DISCONNECTED', bySeq(lHdmi.payload.seq)?.rejectReason === 'HDMI_DISCONNECTED');
  if (h !== 3) check('playedAt 03:00 WIB -> OUTSIDE_OPERATING_HOURS', bySeq(l0300.payload.seq)?.rejectReason === 'OUTSIDE_OPERATING_HOURS', bySeq(l0300.payload.seq));
  check('mediaHash beda -> MEDIA_HASH_MISMATCH', bySeq(lMedia.payload.seq)?.rejectReason === 'MEDIA_HASH_MISMATCH');
  check('payload diubah -> INVALID_SIGNATURE', bySeq(lForged.payload.seq)?.rejectReason === 'INVALID_SIGNATURE');
  check('BSSID berubah -> ANOMALY_BSSID_EDID', bySeq(lBssid.payload.seq)?.rejectReason === 'ANOMALY_BSSID_EDID');
  const r2 = await stb.postLogs([l1]);
  check('kirim ulang seq sama -> INVALID_SEQ_REPLAY', r2.json.results[0]?.rejectReason === 'INVALID_SEQ_REPLAY', r2.json);
  const rej = await api('GET', `/admin/rejected-logs?device=${stb.address}`);
  const reasons = new Set(rej.json.logs.map((l: any) => l.rejectReason));
  check('GET /admin/rejected-logs memuat HDMI_DISCONNECTED & OUTSIDE_OPERATING_HOURS', reasons.has('HDMI_DISCONNECTED') && (h === 3 || reasons.has('OUTSIDE_OPERATING_HOURS')), [...reasons]);
  const statsA = await api('GET', `/campaigns/${target}/stats`);
  check('stats: screenshot di galeri & play_log tertaut', statsA.json.screenshots.length >= 1 && statsA.json.totals.validPlays >= 1, statsA.json.totals);

  // ---- DoD #6: settlement, dispute, claim ----
  const adminH = { 'x-admin-api-key': ADMIN_KEY };
  const q = await api('GET', '/admin/settlement-queue', undefined, adminH);
  check('settlement-queue berisi batch belum settle', q.json.unsettled.length >= 2, q.json);
  const sA = await api('POST', '/admin/settle', { campaignId: A.id.toString() }, adminH);
  const setA = sA.json.settlements?.[0];
  const playsA = [l1, l2, l3, l4].filter((l) => l.payload.campaignId === Number(A.id)).length;
  check(`settle A -> 1 tx, ${playsA} plays, 80/20`, sA.json.settledCount === 1 && setA.plays === playsA && setA.hostAmountUsdc === String(playsA * 80_000) && setA.feeAmountUsdc === String(playsA * 20_000), sA.json);
  const onchainRoot = await pub.readContract({ address: C.CampaignEscrow, abi: CampaignEscrowAbi as Abi, functionName: 'usedRoots', args: [setA.proofRoot] });
  check('proofRoot tercatat on-chain (usedRoots)', onchainRoot === true);
  const again = await api('POST', '/admin/settle', { campaignId: A.id.toString() }, adminH);
  check('settle ulang -> tidak double-settle', again.json.settledCount === 0, again.json);
  const hd = await api('GET', `/hosts/${hostAddr}/devices`);
  check('host: pendingBalanceUsdc = bagian 80%', hd.json.summary.pendingBalanceUsdc === setA.hostAmountUsdc, hd.json.summary);

  const sB = await api('POST', '/admin/settle', { campaignId: B.id.toString() }, adminH);
  const payoutB = sB.json.settlements?.[0]?.payoutIdOnchain;
  check('settle B -> payout', !!payoutB, sB.json);
  const evidence = keccak256(toHex('screenshot layar hitam'));
  const fl = await send(admin, C.CampaignEscrow, CampaignEscrowAbi, 'flagDispute', [BigInt(payoutB), evidence]);
  const flagRes = await api('POST', `/admin/disputes/${payoutB}/flag`, { evidenceHash: evidence, reason: 'layar hitam', txHash: fl.transactionHash }, adminH);
  check('flagDispute + POST flag -> disputed', flagRes.json?.disputed === true && flagRes.json?.disputeReason === 'layar hitam', flagRes.json);
  const rs = await send(admin, C.CampaignEscrow, CampaignEscrowAbi, 'resolveDispute', [BigInt(payoutB), true]);
  const resolveRes = await api('POST', `/admin/disputes/${payoutB}/resolve`, { slash: true, txHash: rs.transactionHash }, adminH);
  check('resolveDispute(slash) -> slashed & final', resolveRes.json?.slashed === true && resolveRes.json?.claimed === true, resolveRes.json);

  console.log('menunggu CHALLENGE_WINDOW (30 detik)...');
  const claimable = await until(
    () => api('GET', `/hosts/${hostAddr}/devices`),
    (r) => r.json.summary.claimableBalanceUsdc === setA.hostAmountUsdc,
    45_000,
  );
  check('pending -> claimable setelah unlockAt', claimable.json.summary.claimableBalanceUsdc === setA.hostAmountUsdc, claimable.json.summary);
  const balBefore = (await pub.readContract({ address: C.MockUSDC, abi: MockUSDCAbi as Abi, functionName: 'balanceOf', args: [hostAddr] })) as bigint;
  await send(host, C.CampaignEscrow, CampaignEscrowAbi, 'claim', [[BigInt(setA.payoutIdOnchain)]]);
  const balAfter = (await pub.readContract({ address: C.MockUSDC, abi: MockUSDCAbi as Abi, functionName: 'balanceOf', args: [hostAddr] })) as bigint;
  check('host claim -> MockUSDC masuk wallet', balAfter - balBefore === BigInt(setA.hostAmountUsdc));
  const claimed = await until(
    () => api('GET', `/hosts/${hostAddr}/devices`),
    (r) => r.json.pendingPayouts.find((p: any) => p.payoutIdOnchain === setA.payoutIdOnchain)?.claimed === true,
  );
  check('indexer: event Claimed -> settlements.claimed', !!claimed.json.pendingPayouts.find((p: any) => p.payoutIdOnchain === setA.payoutIdOnchain)?.claimedTxHash);

  // ---- withdrawRemaining setelah endsAt + SETTLE_GRACE_PERIOD ----
  const waitMs = (Number(endsB) + 61) * 1000 - Date.now();
  if (waitMs > 0) {
    console.log(`menunggu endsAt + grace B (${Math.ceil(waitMs / 1000)} detik)...`);
    await sleep(waitMs);
  }
  await send(adv, C.MockUSDC, MockUSDCAbi, 'faucet', [advAddr, 1n]); // mine 1 blok agar block.timestamp maju
  const wb = (await pub.readContract({ address: C.MockUSDC, abi: MockUSDCAbi as Abi, functionName: 'balanceOf', args: [advAddr] })) as bigint;
  await send(adv, C.CampaignEscrow, CampaignEscrowAbi, 'withdrawRemaining', [B.id]);
  const wa = (await pub.readContract({ address: C.MockUSDC, abi: MockUSDCAbi as Abi, functionName: 'balanceOf', args: [advAddr] })) as bigint;
  check('withdrawRemaining B = budget - gross + refund slash', wa - wb === 1_000_000n - 100_000n + 80_000n, (wa - wb).toString());
  const ended = await until(
    () => api('GET', `/campaigns?advertiser=${advAddr}&status=ENDED`),
    (r) => r.json.campaigns.some((c: any) => c.id === B.id.toString()),
  );
  check('indexer: RemainingWithdrawn -> campaign ENDED', ended.json.campaigns.some((c: any) => c.id === B.id.toString()));

  const stats = await api('GET', '/public/stats');
  check('public stats terisi data real', stats.json.verifiedPlaysTotal >= 4 && stats.json.rejectedPlaysTotal >= 5, stats.json);

  console.log(failures === 0 ? '\nSEMUA CEK E2E LOLOS' : `\n${failures} CEK GAGAL`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
