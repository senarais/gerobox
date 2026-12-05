/**
 * Simulator STB Android TV: memanggil endpoint STB persis seperti ApiClient.kt dan menandatangani
 * PlayLog/pairing persis seperti Eip712Signer.kt. Dipakai untuk demo tanpa hardware & oleh scripts/e2e.ts.
 *
 *   npm run stb-sim                 # pairing via Web Host, lalu loop heartbeat + playlist + tayang iklan
 *   Tombol: h = toggle HDMI, t = kirim log simulasi jam 03:00, q = keluar
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { encodePacked, keccak256, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { PLAY_LOG_DOMAIN, PLAY_LOG_TYPES } from '../src/verify/eip712.js';

export const ZERO_BYTES32 = `0x${'0'.repeat(64)}` as Hex;

export interface SimPayload {
  campaignId: number;
  device: Address;
  mediaHash: Hex;
  playedAt: number;
  durationSec: number;
  seq: number;
  hdmiConnected: boolean;
  edidHash: Hex;
  wifiBssidHash: Hex;
  screenshotHash: Hex;
}

export class SimStb {
  readonly account: PrivateKeyAccount;
  readonly address: Address;
  readonly pairingCode = randomBytes(3).toString('hex').toUpperCase();
  edidHash = keccak256(toHex('SAMSUNG|SAM|29108')); // canonical name|pnpId|productId (HardwareMonitor.kt)
  wifiBssidHash = keccak256(toHex('6e:b7:00:11:22:33'));
  hdmiConnected = true;
  seq = 0;
  registry: Address | null = null;

  constructor(
    readonly api: string,
    readonly chainId: number,
    privateKey: Hex = generatePrivateKey(),
    /** verifyingContract PlayLog; default = registry dari pairing-status (PRD). */
    readonly playLogVerifyingContract?: Address,
  ) {
    this.account = privateKeyToAccount(privateKey);
    this.address = this.account.address.toLowerCase() as Address;
  }

  private async req(method: string, path: string, body?: unknown) {
    const res = await fetch(`${this.api}${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json; charset=utf-8' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  async pairingStatus() {
    const r = await this.req('GET', `/devices/${this.address}/pairing-status`);
    if (r.json?.registryAddress) this.registry = r.json.registryAddress;
    return r.json as { registered: boolean; hostAddress: string | null; registryAddress: Address };
  }

  /** Eip712Signer.signPairing: EIP-191 atas keccak256(host || uint256(chainId) || registry). */
  async signPairing(host: Address, registry: Address) {
    const inner = keccak256(encodePacked(['address', 'uint256', 'address'], [host, BigInt(this.chainId), registry]));
    return this.account.signMessage({ message: { raw: inner } });
  }

  async submitPairing(host: Address) {
    const registry = this.registry ?? (await this.pairingStatus()).registryAddress;
    const signature = await this.signPairing(host, registry);
    return this.req('POST', `/devices/${this.address}/pairing-signature`, {
      device: this.address,
      hostAddress: host,
      signature,
      edidHash: this.edidHash,
      wifiBssidHash: this.wifiBssidHash,
    });
  }

  heartbeat() {
    return this.req('POST', '/heartbeat', {
      device: this.address,
      hdmiConnected: this.hdmiConnected,
      hpdRaw: this.hdmiConnected ? '1' : '0',
      edidLabel: 'SAMSUNG · SAM · 29108',
      edidHash: this.edidHash,
      wifiSsid: 'Sim_5G',
      wifiBssidHash: this.wifiBssidHash,
      appVersion: '1.0.0-sim',
      cacheBytes: 42100480,
      timestampSec: Math.floor(Date.now() / 1000),
    });
  }

  playlist() {
    return this.req('GET', `/devices/${this.address}/playlist`);
  }

  async signLog(p: Omit<SimPayload, 'device' | 'seq' | 'edidHash' | 'wifiBssidHash'> & Partial<SimPayload>) {
    const payload: SimPayload = {
      device: this.address,
      seq: ++this.seq,
      edidHash: this.edidHash,
      wifiBssidHash: this.wifiBssidHash,
      ...p,
    };
    const verifyingContract = this.playLogVerifyingContract ?? this.registry ?? (await this.pairingStatus()).registryAddress;
    const signature = await this.account.signTypedData({
      domain: PLAY_LOG_DOMAIN(this.chainId, verifyingContract),
      types: PLAY_LOG_TYPES,
      primaryType: 'PlayLog',
      message: { ...payload, campaignId: BigInt(payload.campaignId), playedAt: BigInt(payload.playedAt), seq: BigInt(payload.seq) },
    });
    return { payload, signature, uploaded: false };
  }

  postLogs(logs: unknown[]) {
    return this.req('POST', '/logs', { logs });
  }

  /** JPEG palsu kecil (magic FF D8 FF ... FF D9) + SHA-256, seperti ScreenCapturer.kt. */
  static fakeJpeg() {
    const buf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2048), Buffer.from([0xff, 0xd9])]);
    return { buf, sha256: `0x${createHash('sha256').update(buf).digest('hex')}` as Hex };
  }

  async uploadScreenshot(campaignId: number, jpeg: { buf: Buffer; sha256: Hex }, nonce?: string | null) {
    const form = new FormData();
    form.append('device', this.address);
    form.append('campaignId', String(campaignId));
    form.append('sha256', jpeg.sha256);
    form.append('file', new Blob([new Uint8Array(jpeg.buf)], { type: 'image/jpeg' }), `capture_${campaignId}.jpg`);
    if (nonce) form.append('nonce', nonce);
    const res = await fetch(`${this.api}/screenshots`, { method: 'POST', body: form });
    return { status: res.status, json: await res.json().catch(() => null) };
  }
}

// ---------------- CLI demo loop ----------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const api = process.env.STB_API ?? `http://localhost:${process.env.PORT ?? 4000}`;
  const chainId = Number(process.env.CHAIN_ID ?? 84532);
  const keyFile = '.stb-sim-key.json';
  // Kunci & seq persisten (seperti KeyManager + AppPrefs.last_seq di APK).
  const saved = existsSync(keyFile) ? JSON.parse(readFileSync(keyFile, 'utf8')) : {};
  const pk: Hex = saved.privateKey ?? generatePrivateKey();
  const stb = new SimStb(api, chainId, pk, (process.env.PLAYLOG_VERIFYING_CONTRACT || undefined) as Address | undefined);
  stb.seq = saved.seq ?? 0;
  const persist = () => writeFileSync(keyFile, JSON.stringify({ privateKey: pk, seq: stb.seq }));
  persist();

  console.log(`STB SIM  device=${stb.address}  code=${stb.pairingCode}`);
  console.log(`QR payload: {"device":"${stb.address}","code":"${stb.pairingCode}"}`);

  let signedFor: string | null = null;
  for (;;) {
    const s = await stb.pairingStatus().catch(() => null);
    if (s?.registered) break;
    if (s?.hostAddress && s.hostAddress !== signedFor) {
      const r = await stb.submitPairing(s.hostAddress as Address);
      console.log(`pairing-signature -> HTTP ${r.status}`);
      if (r.status === 200) signedFor = s.hostAddress;
    }
    await sleep(3000);
  }
  console.log('Box terdaftar on-chain. Mulai layar utama. [h]=toggle HDMI [t]=log 03:00 [q]=keluar');

  let challenge: { nonce: string; campaignId: number | null } | null = null;
  const firstPlayDone = new Set<number>();
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.on('data', async (k) => {
      const c = k.toString();
      if (c === 'q' || c === '\u0003') process.exit(0);
      if (c === 'h') {
        stb.hdmiConnected = !stb.hdmiConnected;
        console.log(`HDMI ${stb.hdmiConnected ? 'TERHUBUNG' : 'TERPUTUS'}`);
        await stb.heartbeat(); // heartbeat darurat
      }
      if (c === 't') {
        const d = new Date(Date.now() + 7 * 3600_000); // WIB
        const at0300 = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3 - 7) / 1000);
        const log = await stb.signLog({ campaignId: 1, mediaHash: keccak256(toHex('sim-0300-media')), playedAt: at0300, durationSec: 15, hdmiConnected: stb.hdmiConnected, screenshotHash: ZERO_BYTES32 });
        persist();
        console.log('log 03:00 ->', JSON.stringify((await stb.postLogs([log])).json?.results));
      }
    });
  }

  for (;;) {
    const hb = await stb.heartbeat();
    if (hb.json?.captureNonce) challenge = { nonce: hb.json.captureNonce, campaignId: hb.json.targetCampaignId };
    const pl = (await stb.playlist()).json as { campaigns: { id: number; mediaHash: Hex; durationSec: number; slotStartHour: number; slotEndHour: number }[]; openHour: number; closeHour: number } | null;
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    const open = pl && hour >= pl.openHour && hour < pl.closeHour;
    const due = open ? pl!.campaigns.filter((c) => hour >= c.slotStartHour && hour <= c.slotEndHour) : [];
    for (const c of due) {
      if (!stb.hdmiConnected) {
        console.log(`campaign #${c.id}: ABORTED_HDMI_DISCONNECTED (tidak ada PlayLog)`);
        continue;
      }
      let screenshotHash = ZERO_BYTES32;
      const matches = challenge && (challenge.campaignId === null || challenge.campaignId === c.id);
      if (!firstPlayDone.has(c.id) || matches) {
        const jpeg = SimStb.fakeJpeg();
        const up = await stb.uploadScreenshot(c.id, jpeg, matches ? challenge!.nonce : null);
        if (matches) challenge = null;
        if (up.status === 201) {
          screenshotHash = jpeg.sha256;
          firstPlayDone.add(c.id);
        }
        console.log(`screenshot campaign #${c.id} -> HTTP ${up.status}`);
      }
      await sleep(Math.min(c.durationSec, 5) * 1000); // tayang (dipersingkat untuk demo)
      const log = await stb.signLog({ campaignId: c.id, mediaHash: c.mediaHash, playedAt: Math.floor(Date.now() / 1000), durationSec: c.durationSec, hdmiConnected: stb.hdmiConnected, screenshotHash });
      persist();
      const r = await stb.postLogs([log]);
      console.log(`log seq=${log.payload.seq} campaign #${c.id} -> ${JSON.stringify(r.json?.results?.[0])}`);
    }
    await sleep(5000);
  }
}

if (process.argv[1]?.endsWith('stb-sim.ts')) void main();
