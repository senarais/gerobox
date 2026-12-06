/**
 * E2E Definition of Done terhadap stack yang sedang jalan:
 * chain (Anvil chain-id 84532 / Base Sepolia) + kontrak (NEXT_PUBLIC_*) + Supabase + Next.js (npm run dev).
 *
 *   npm run e2e   (butuh: next dev di :3001, kontrak ter-deploy, Supabase dengan provider Email aktif)
 *
 * User = akun Supabase Auth (dibuat via service role, login email+password -> access token, setara login Google).
 * Pembayaran Midtrans disimulasikan: order ditandai PAID langsung di DB, lalu GET /payments/:id mengaktifkan
 * kampanye on-chain (jalur yang sama dengan webhook setelah status Midtrans = settlement).
 */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { createPublicClient, http, keccak256, toHex, type Abi, type Address, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import CampaignEscrowAbi from '../src/server/chain/abis/CampaignEscrow.json';
import { SimStb, ZERO_BYTES32 } from './stb-sim';

const API = process.env.E2E_API ?? 'http://localhost:3001/api';
const ADMIN_KEY = process.env.ADMIN_API_KEY!;
const ESCROW = process.env.NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS as Address;
const chain = { ...baseSepolia, id: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 84532) };
const pub = createPublicClient({ chain, transport: http(process.env.NEXT_PUBLIC_RPC_URL) });
const service = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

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
async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 30_000) {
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

/** Buat user uji (idempoten) lalu login -> header Authorization. */
async function login(email: string) {
  const password = `e2e-${createHash('sha256').update(email + ADMIN_KEY).digest('hex').slice(0, 20)}`;
  await service.auth.admin.createUser({ email, password, email_confirm: true }).catch(() => null);
  const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`login ${email}: ${error.message}`);
  const auth = { authorization: `Bearer ${data.session!.access_token}` };
  const me = await api('GET', '/me', undefined, auth);
  return { auth, account: me.json.account as Address };
}

/** POST /campaigns -> order Midtrans, simulasikan lunas, aktifkan. */
async function createPaidCampaign(auth: Record<string, string>, body: object) {
  const order = await api('POST', '/campaigns', body, auth);
  if (order.status !== 201) return { order, pay: null };
  await service.from('payments').update({ status: 'PAID', midtrans_status: 'settlement' }).eq('order_id', order.json.orderId);
  const pay = await until(
    () => api('GET', `/payments/${order.json.orderId}`, undefined, auth),
    (r) => ['ACTIVE', 'NEEDS_REFUND'].includes(r.json?.status),
    60_000,
  );
  return { order, pay };
}

async function main() {
  const h = wibHour();
  const [openHour, closeHour] = h >= 4 ? [4, 24] : [0, 3];
  console.log(`jam WIB sekarang ${h}:00 -> jam buka device ${openHour}-${closeHour}`);
  const stb = new SimStb(API, chain.id);

  // ---- auth Google (Supabase) ----
  const noAuth = await api('GET', '/me');
  check('tanpa login -> 401', noAuth.status === 401, noAuth.json);
  const host = await login('e2e-host@example.com');
  const adv = await login('e2e-advertiser@example.com');
  check('/me: id akun berformat address', /^0x[0-9a-f]{40}$/.test(host.account) && host.account !== adv.account, { host, adv });

  // ---- pairing: host tanpa wallet, server mendaftarkan box ----
  check('pairing-status device baru: registered=false', (await stb.pairingStatus()).registered === false);
  const init = await api(
    'POST',
    `/devices/${stb.address}/pairing-init`,
    {
      pairingCode: stb.pairingCode,
      name: 'Kopi E2E',
      category: 'COFFEESHOP',
      locationLabel: 'Kemang, Jakarta Selatan',
      openHour,
      closeHour,
      primeHours: [h],
      regularPrice: '500',
      primePrice: '1000',
      timezone: 'Asia/Jakarta',
    },
    host.auth,
  );
  check('pairing-init -> WAITING_DEVICE_SIGNATURE', init.json?.status === 'WAITING_DEVICE_SIGNATURE', init.json);
  check('STB melihat id akun host', (await stb.pairingStatus()).hostAddress === host.account);
  const sub = await stb.submitPairing(host.account);
  check('pairing-signature -> SIGNATURE_STORED', sub.json?.status === 'SIGNATURE_STORED', sub.json);
  const reg = await until(() => stb.pairingStatus(), (s) => s.registered, 60_000);
  check('operator registerDevice -> registered=true', reg.registered === true, reg);
  const hostDevs = await until(
    () => api('GET', '/hosts/me/devices', undefined, host.auth),
    (r) => r.json?.devices?.find((d: any) => d.address === stb.address)?.status === 'ACTIVE',
  );
  check('indexer: devices ACTIVE & terdaftar', !!hostDevs.json.devices.find((d: any) => d.address === stb.address && d.registeredOnchain));

  // ---- media ----
  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'ad.png');
  const mediaRes = await fetch(`${API}/media`, { method: 'POST', body: form, headers: adv.auth });
  const mediaDirect = (await mediaRes.json()) as any;
  check('POST /media (multipart) -> 201 + mediaHash SHA-256', mediaRes.status === 201 && /^0x[0-9a-f]{64}$/.test(mediaDirect.mediaHash), mediaDirect);
  const upUrl = await api('POST', '/media/upload-url', { mimeType: 'image/png', size: PNG.length }, adv.auth);
  const put = await fetch(upUrl.json.signedUrl, { method: 'PUT', body: PNG, headers: { 'content-type': 'image/png' } });
  const fin = await api('POST', '/media/finalize', { path: upUrl.json.path, mimeType: 'image/png', filename: 'ad.png' }, adv.auth);
  const media = fin.json;
  check('signed upload: PUT storage + finalize -> mediaHash sama', put.ok && fin.status === 201 && media.mediaHash === mediaDirect.mediaHash, { put: put.status, fin: fin.json });
  const stolen = await api('POST', '/media/finalize', { path: upUrl.json.path, mimeType: 'image/png' }, host.auth);
  check('finalize path milik akun lain -> 403', stolen.status === 403, stolen.json);

  // ---- kampanye via Midtrans (dayparting & anti-oversell) ----
  const body = (title: string, slotsPerHour: number, budget: number, endsInMin: number) => ({
    title,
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
    pricePerPlay: '1000',
    budget: String(budget),
    endsAt: new Date(Date.now() + endsInMin * 60_000).toISOString(),
    deviceAddresses: [stb.address],
  });
  const unauth = await api('POST', '/campaigns', body('x', 1, 50_000, 60));
  check('POST /campaigns tanpa login -> 401', unauth.status === 401, unauth.json);
  const cheap = await api('POST', '/campaigns', { ...body('x', 1, 50_000, 60), pricePerPlay: '1' }, adv.auth);
  check('pricePerPlay < tarif device -> 400 PRICE_BELOW_DEVICE_RATE', cheap.json?.error?.code === 'PRICE_BELOW_DEVICE_RATE', cheap.json);

  const A = await createPaidCampaign(adv.auth, body('E2E A', 8, 50_000, 60));
  check('kampanye A: order + Snap token', A.order.status === 201 && !!A.order.json.redirectUrl, A.order.json);
  check('kampanye A: lunas -> ACTIVE on-chain', A.pay?.json.status === 'ACTIVE' && !!A.pay.json.txHash, A.pay?.json);
  const B = await createPaidCampaign(adv.auth, body('E2E B', 1, 10_000, 15));
  check('kampanye B (1 slot) -> ACTIVE', B.pay?.json.status === 'ACTIVE', B.pay?.json);
  const C = await createPaidCampaign(adv.auth, body('E2E C', 8, 10_000, 60));
  check('kampanye C (8 slot) -> NEEDS_REFUND (slot penuh)', C.pay?.json.status === 'NEEDS_REFUND', C.pay?.json);
  const idA = Number(A.pay!.json.campaignId);
  const idB = Number(B.pay!.json.campaignId);
  const oc = (await pub.readContract({ address: ESCROW, abi: CampaignEscrowAbi as Abi, functionName: 'campaigns', args: [BigInt(idA)] })) as readonly [Address, Hex, bigint];
  check('on-chain: advertiser = id akun, budget = Rupiah', oc[0].toLowerCase() === adv.account && oc[2] === 50_000n, oc);
  const replay = await api('GET', `/payments/${A.order.json.orderId}`, undefined, adv.auth);
  check('cek ulang order -> tidak membuat kampanye ganda', replay.json.campaignId === String(idA), replay.json);
  const peek = await api('GET', `/payments/${A.order.json.orderId}`, undefined, host.auth);
  check('order milik akun lain -> 404', peek.status === 404, peek.json);
  const badHook = await api('POST', '/payments/midtrans-webhook', { order_id: A.order.json.orderId, status_code: '200', gross_amount: '50000.00', signature_key: 'x' });
  check('webhook signature salah -> 401', badHook.status === 401, badHook.json);
  const slots = await api('GET', `/devices/${stb.address}/slots`);
  const sh = slots.json.hours.find((x: any) => x.hour === h);
  check('slots jam ini: used 9, available 3, PRIME', sh.usedSlots === 9 && sh.availableSlots === 3 && sh.tier === 'PRIME', sh);

  // ---- heartbeat + playlist ----
  const hb = await stb.heartbeat();
  check('heartbeat: serverTimestampSec + challenge First-Play', !!hb.json.serverTimestampSec && typeof hb.json.captureNonce === 'string', hb.json);
  const pl = await stb.playlist();
  const ids = pl.json.campaigns.map((c: any) => c.id);
  check('playlist berisi A & B', ids.includes(idA) && ids.includes(idB), pl.json);

  // ---- screenshot ----
  const jpeg = SimStb.fakeJpeg();
  const target = Number(hb.json.targetCampaignId);
  const badShot = await stb.uploadScreenshot(target, { buf: jpeg.buf, sha256: keccak256(toHex('salah')) });
  check('screenshot sha256 salah -> 400 HASH_MISMATCH', badShot.status === 400 && badShot.json?.error?.code === 'HASH_MISMATCH', badShot.json);
  const shot = await stb.uploadScreenshot(target, jpeg, hb.json.captureNonce);
  check('screenshot valid + nonce -> 201', shot.status === 201, shot.json);
  const reuse = await stb.uploadScreenshot(target, jpeg, hb.json.captureNonce);
  check('nonce challenge sekali pakai -> 400', reuse.status === 400, reuse.json);

  // ---- verifier anti-fraud (log ditandatangani identitas STB) ----
  const t0 = Math.floor(Date.now() / 1000);
  const base = { mediaHash: media.mediaHash as Hex, durationSec: 15, hdmiConnected: true, screenshotHash: ZERO_BYTES32 };
  const l1 = await stb.signLog({ ...base, campaignId: target, playedAt: t0, screenshotHash: jpeg.sha256 });
  const l2 = await stb.signLog({ ...base, campaignId: idA, playedAt: t0 + 3 });
  const lHdmi = await stb.signLog({ ...base, campaignId: idA, playedAt: t0 + 4, hdmiConnected: false });
  const lMedia = await stb.signLog({ ...base, campaignId: idA, playedAt: t0 + 5, mediaHash: keccak256(toHex('lain')) });
  const lForged = await stb.signLog({ ...base, campaignId: idA, playedAt: t0 + 5 });
  lForged.payload = { ...lForged.payload, seq: lForged.payload.seq + 1000 };
  const l3 = await stb.signLog({ ...base, campaignId: idA, playedAt: t0 + 6 });
  const otherId = target === idA ? idB : idA;
  const l4 = await stb.signLog({ ...base, campaignId: otherId, playedAt: t0 + 9 });
  const r1 = await stb.postLogs([l1, l2, lHdmi, lMedia, lForged, l3, l4]);
  const bySeq = (s: number) => r1.json.results.find((r: any) => r.seq === s);
  check('log valid -> VALID', [l1, l2, l3, l4].every((l) => bySeq(l.payload.seq)?.status === 'VALID'), r1.json.results);
  check('hdmiConnected=false -> HDMI_DISCONNECTED', bySeq(lHdmi.payload.seq)?.rejectReason === 'HDMI_DISCONNECTED');
  check('mediaHash beda -> MEDIA_HASH_MISMATCH', bySeq(lMedia.payload.seq)?.rejectReason === 'MEDIA_HASH_MISMATCH');
  check('payload diubah -> INVALID_SIGNATURE', bySeq(lForged.payload.seq)?.rejectReason === 'INVALID_SIGNATURE');

  // ---- settlement (Rupiah, 80/20) + dispute oleh server ----
  const adminH = { 'x-admin-api-key': ADMIN_KEY };
  const sA = await api('POST', '/admin/settle', { campaignId: String(idA) }, adminH);
  const setA = sA.json.settlements?.[0];
  const playsA = [l1, l2, l3, l4].filter((l) => l.payload.campaignId === idA).length;
  check(`settle A -> ${playsA} plays, host 80% Rupiah`, sA.json.settledCount === 1 && setA.plays === playsA && setA.hostAmountIdr === String(playsA * 800) && setA.feeAmountIdr === String(playsA * 200), sA.json);
  const onchainRoot = await pub.readContract({ address: ESCROW, abi: CampaignEscrowAbi as Abi, functionName: 'usedRoots', args: [setA.proofRoot] });
  check('proofRoot tercatat on-chain (usedRoots)', onchainRoot === true);
  const again = await api('POST', '/admin/settle', { campaignId: String(idA) }, adminH);
  check('settle ulang -> tidak double-settle', again.json.settledCount === 0, again.json);

  const sB = await api('POST', '/admin/settle', { campaignId: String(idB) }, adminH);
  const payoutB = sB.json.settlements?.[0]?.payoutIdOnchain;
  check('settle B -> payout', !!payoutB, sB.json);
  const flagRes = await api('POST', `/admin/disputes/${payoutB}/flag`, { reason: 'layar hitam' }, adminH);
  check('flag dispute (operator tx) -> disputed', flagRes.json?.disputed === true && flagRes.json?.disputeReason === 'layar hitam', flagRes.json);
  const resolveRes = await api('POST', `/admin/disputes/${payoutB}/resolve`, { slash: true }, adminH);
  check('resolve slash -> slashed', resolveRes.json?.slashed === true, resolveRes.json);

  // ---- saldo host + withdraw manual ----
  const early = await api('POST', '/withdrawals', { amountIdr: '10000', bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Host E2E' }, host.auth);
  check('withdraw > saldo -> 409 INSUFFICIENT_BALANCE', early.status === 409, early.json);
  console.log('menunggu CHALLENGE_WINDOW...');
  const bal = await until(
    () => api('GET', '/hosts/me/devices', undefined, host.auth),
    (r) => r.json.summary.availableIdr === setA.hostAmountIdr,
    60_000,
  );
  check('lewat unlockAt -> saldo tersedia = bagian host A (B di-slash)', bal.json.summary.availableIdr === setA.hostAmountIdr, bal.json.summary);
  // Saldo uji kecil (< Rp10.000 minimum) -> cukup cek penolakan nominal minimum & alur admin lewat insert langsung.
  const small = await api('POST', '/withdrawals', { amountIdr: '5000', bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Host E2E' }, host.auth);
  check('withdraw < Rp10.000 -> 400', small.status === 400, small.json);
  const wl = await api('GET', '/admin/withdrawals', undefined, adminH);
  check('admin bisa membaca antrean penarikan', wl.status === 200 && Array.isArray(wl.json.withdrawals), wl.json);

  const stats = await api('GET', '/public/stats');
  check('public stats terisi data real', stats.json.verifiedPlaysTotal >= 4, stats.json);

  console.log(failures === 0 ? '\nSEMUA CEK E2E LOLOS' : `\n${failures} CEK GAGAL`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
