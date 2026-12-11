import 'server-only';
import { after } from 'next/server';
import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { chain, isDeviceActiveOnchain, readDeviceOnchain } from '../chain/client';
import { db, must, num } from '../db';
import { env } from '../env';
import { ApiError, nowSec, parse, ZERO_ADDRESS, ZERO_BYTES32, zAddress, zBytes32 } from '../http';
import { consumeChallenge, maybeIssueChallenge } from '../scheduler/challenges';
import { activePlaylistLinks } from '../scheduler/slots';
import { hourStartSec } from '../scheduler/time';
import { sha256Hex, storeScreenshot } from '../storage/storage';
import { verifyPairingSignature } from '../verify/pairing';
import { evaluatePlayLog, type PlayLogPayload } from '../verify/playLogVerifier';
import { verifyScreenshotById } from '../vision/verifyScreenshot';

const INT64_MAX = 9_223_372_036_854_775_807n;
const INT32_MAX = 2_147_483_647;
const MAX_SCREENSHOT_BYTES = 200 * 1024;

const zSig = z.string().regex(/^0x[0-9a-fA-F]{130}$/, 'signature harus 65 byte');
const zUint = (max: bigint) =>
  z
    .union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)])
    .transform((v) => BigInt(v))
    .refine((v) => v <= max, 'di luar batas');
const truncate = (max: number) => z.string().transform((s) => s.slice(0, max));

/** Body heartbeat (EXACT ApiClient.kt:80-91). */
const zHeartbeat = z.object({
  device: zAddress.optional(),
  hdmiConnected: z.boolean(),
  hpdRaw: z.union([z.string(), z.number()]).transform((v) => String(v).slice(0, 16)).optional(),
  edidLabel: truncate(120).optional(),
  edidHash: zBytes32.optional(),
  wifiSsid: truncate(64).optional(),
  wifiBssidHash: zBytes32.optional(),
  appVersion: truncate(32).optional(),
  cacheBytes: zUint(BigInt(Number.MAX_SAFE_INTEGER)).optional(),
  timestampSec: z.number().optional(),
});

/** Satu elemen `logs[]` (EXACT ApiClient.kt:137-139 & Models.kt:5-64). */
const zSignedLog = z.object({
  payload: z.object({
    campaignId: zUint(BigInt(Number.MAX_SAFE_INTEGER)),
    device: zAddress,
    mediaHash: zBytes32,
    playedAt: zUint(INT64_MAX),
    durationSec: z.number().int().min(0).max(INT32_MAX),
    seq: zUint(INT64_MAX),
    hdmiConnected: z.boolean(),
    edidHash: zBytes32,
    wifiBssidHash: zBytes32,
    screenshotHash: zBytes32,
  }),
  signature: zSig,
  uploaded: z.boolean().optional(),
});

const address = (raw: string) => parse(zAddress, raw);

const REGISTER_LEASE_SEC = 90; // > waktu konfirmasi tx Base Sepolia; cegah tx registerDevice ganda

/**
 * Operator mendaftarkan device ke DeviceRegistry atas nama host (host tidak punya wallet).
 * Tx dikirim tanpa menunggu receipt; pairing-status membaca hostOf() sampai terdaftar.
 */
async function submitRegistration(device: string, host: string, signature: string) {
  if (!must(await db().rpc('acquire_lease', { p_name: `register:${device}`, p_ttl_sec: REGISTER_LEASE_SEC }))) return;
  try {
    const { publicClient, walletClient, registry } = chain();
    const { request } = await publicClient.simulateContract({
      ...registry,
      account: walletClient.account,
      functionName: 'registerDevice',
      args: [device as Address, host as Address, signature as Hex],
    });
    await walletClient.writeContract(request);
  } catch (e) {
    console.error('registerDevice gagal:', e);
  }
}

/** GET /devices/:address/pairing-status — dipoll STB (3 detik) & Web Host (2 detik). */
export async function pairingStatus(rawAddress: string) {
  const addr = address(rawAddress);
  const registryAddress = env().DEVICE_REGISTRY_ADDRESS;
  const d = must(await db().from('devices').select('*').eq('address', addr).maybeSingle());
  if (!d) return { registered: false, hostAddress: null, registryAddress, signature: null, edidHash: null, wifiBssidHash: null };

  let registered = d.registered_onchain;
  let hostAddress = registered ? d.host_address : d.pending_host_address;
  // Fallback bila indexer belum mengejar: DeviceRegistry.hostOf(device) != 0x0.
  if (!registered && d.pairing_signature) {
    const onchain = await readDeviceOnchain(addr as Address).catch(() => null);
    if (onchain && onchain.host !== ZERO_ADDRESS) {
      registered = true;
      hostAddress = onchain.host.toLowerCase();
      must(
        await db()
          .from('devices')
          .update({
            registered_onchain: true,
            host_address: hostAddress,
            status: onchain.active ? 'ACTIVE' : 'PAUSED',
            registered_at: new Date(Number(onchain.registeredAt) * 1000).toISOString(),
            pending_host_address: null,
          })
          .eq('address', addr),
      );
    }
  }
  // Retry otomatis bila tx sebelumnya gagal/hilang (lease mencegah kirim ganda).
  if (!registered && d.pairing_signature && d.pending_host_address) await submitRegistration(addr, d.pending_host_address, d.pairing_signature);
  return { registered, hostAddress, registryAddress, signature: d.pairing_signature, edidHash: d.edid_hash, wifiBssidHash: d.wifi_bssid_hash };
}

/** POST /devices/:address/pairing-signature — STB kirim signature EIP-191 pairing. */
export async function pairingSignature(rawAddress: string, body: unknown) {
  const addr = address(rawAddress);
  const b = parse(z.object({ device: zAddress, hostAddress: zAddress, signature: zSig, edidHash: zBytes32, wifiBssidHash: zBytes32 }), body);
  if (b.device !== addr) throw new ApiError(400, 'DEVICE_MISMATCH', 'Field device tidak sama dengan path address.');

  const d = must(await db().from('devices').select('*').eq('address', addr).maybeSingle());
  if (!d || !d.pending_host_address) throw new ApiError(409, 'NO_PENDING_PAIRING', 'Host belum memanggil pairing-init.');
  if (d.registered_onchain) throw new ApiError(409, 'ALREADY_REGISTERED', 'Device sudah terdaftar on-chain.');
  if (d.pending_host_address !== b.hostAddress) throw new ApiError(409, 'HOST_MISMATCH', 'hostAddress tidak cocok dengan pairing-init terakhir.');

  const ok = await verifyPairingSignature({
    device: addr as Address,
    hostAddress: b.hostAddress as Address,
    chainId: env().CHAIN_ID,
    registryAddress: env().DEVICE_REGISTRY_ADDRESS,
    signature: b.signature as Hex,
  });
  if (!ok) throw new ApiError(400, 'INVALID_SIGNATURE', 'Signature pairing tidak valid untuk device ini.');

  must(
    await db()
      .from('devices')
      .update({ pairing_signature: b.signature.toLowerCase(), edid_hash: b.edidHash, wifi_bssid_hash: b.wifiBssidHash })
      .eq('address', addr),
  );
  await submitRegistration(addr, b.hostAddress, b.signature.toLowerCase());
  return { ok: true, device: addr, status: 'SIGNATURE_STORED' };
}

/** POST /heartbeat (+ alias /devices/:address/heartbeat). */
export async function heartbeat(body: unknown, rawPathAddress?: string) {
  const b = parse(zHeartbeat, body);
  const fromPath = rawPathAddress ? address(rawPathAddress) : undefined;
  if (fromPath && b.device && fromPath !== b.device) throw new ApiError(400, 'DEVICE_MISMATCH', 'Field device tidak sama dengan path address.');
  const addr = fromPath ?? b.device;
  if (!addr) throw new ApiError(400, 'VALIDATION_ERROR', 'Field device wajib diisi.');

  const telemetry = {
    last_hdmi_state: b.hdmiConnected,
    last_hpd_raw: b.hpdRaw,
    edid_label: b.edidLabel,
    wifi_ssid: b.wifiSsid,
    app_version: b.appVersion,
    cache_bytes: b.cacheBytes !== undefined ? num(b.cacheBytes) : undefined,
    last_heartbeat_at: new Date().toISOString(),
  };
  const existing = must(await db().from('devices').select('registered_onchain, edid_hash, wifi_bssid_hash').eq('address', addr).maybeSingle());
  // Anomali: hash berubah dari profil onboarding (keduanya bukan ZERO_BYTES32).
  const changed = (incoming?: string, onboarding?: string | null) =>
    !!incoming && incoming !== ZERO_BYTES32 && !!onboarding && onboarding !== ZERO_BYTES32 && incoming !== onboarding;
  const anomaly = !!existing?.registered_onchain && (changed(b.edidHash, existing.edid_hash) || changed(b.wifiBssidHash, existing.wifi_bssid_hash));

  if (existing) {
    must(await db().from('devices').update({ ...telemetry, ...(anomaly ? { anomaly_flag: true } : {}) }).eq('address', addr));
  } else {
    must(await db().from('devices').upsert({ address: addr, ...telemetry }, { onConflict: 'address' }));
  }
  const challenge = await maybeIssueChallenge(addr, b.hdmiConnected);
  return { serverTimestampSec: nowSec(), ...challenge };
}

/** GET /devices/:address/playlist (EXACT Models.kt:66-114). */
export async function playlist(rawAddress: string) {
  const addr = address(rawAddress);
  const d = must(await db().from('devices').select('open_hour, close_hour, name').eq('address', addr).maybeSingle());
  if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device belum terdaftar.');
  const links = await activePlaylistLinks(addr);
  return {
    openHour: d.open_hour,
    closeHour: d.close_hour,
    venueName: d.name,
    campaigns: links.map(({ campaign: c }) => ({
      id: c.id,
      mediaUrl: c.media_url,
      mediaHash: c.media_hash,
      mediaType: c.media_type,
      durationSec: c.duration_sec,
      slotStartHour: c.slot_start_hour,
      slotEndHour: c.slot_end_hour,
      format: c.format, // "FULLSCREEN" | "LBAR"
    })),
  };
}

/** POST /logs — batch PlayLog, 7 aturan verifikasi. Selalu 200 agar LogQueue STB tidak retry log yang ditolak. */
export async function processLogs(body: unknown) {
  const { logs } = parse(z.object({ logs: z.array(z.unknown()).max(500) }), body);
  const e = env();

  type Item = { payload: PlayLogPayload; signature: Hex };
  const results: { seq: number | null; status: 'VALID' | 'REJECTED'; rejectReason: string | null }[] = [];
  const items: Item[] = [];
  for (const raw of logs) {
    const r = zSignedLog.safeParse(raw);
    if (r.success) {
      items.push({ payload: r.data.payload as PlayLogPayload, signature: r.data.signature.toLowerCase() as Hex });
    } else {
      // Bentuk tidak valid -> tidak mungkin punya signature sah; ditolak tanpa disimpan.
      const seq = Number((raw as { payload?: { seq?: unknown } })?.payload?.seq);
      results.push({ seq: Number.isFinite(seq) ? seq : null, status: 'REJECTED', rejectReason: 'INVALID_SIGNATURE' });
    }
  }
  items.sort((a, b) => (a.payload.seq < b.payload.seq ? -1 : a.payload.seq > b.payload.seq ? 1 : 0));

  // Status DeviceRegistry on-chain sekali per device per batch. Gagal RPC -> 5xx agar STB mengirim ulang.
  const onchainActive = new Map<string, boolean>();
  for (const dev of new Set(items.map((i) => i.payload.device))) {
    const row = must(await db().from('devices').select('registered_onchain').eq('address', dev).maybeSingle());
    onchainActive.set(dev, row?.registered_onchain ? await isDeviceActiveOnchain(dev) : false);
  }

  for (const { payload: p, signature } of items) {
    // Same signed log sent again (STB retry / double upload): answer with the stored result instead of
    // recording a REJECTED replay. Identical signature = identical payload, so nothing is counted twice.
    const prior = must(
      await db().from('play_logs').select('status, reject_reason').eq('signature', signature).order('id').limit(1),
    )[0];
    if (prior) {
      results.push({ seq: Number(p.seq), status: prior.status === 'VALID' ? 'VALID' : 'REJECTED', rejectReason: prior.reject_reason ?? null });
      continue;
    }

    const [device, campaign] = await Promise.all([
      db().from('devices').select('*').eq('address', p.device).maybeSingle().then(must),
      num(p.campaignId) > 0 ? db().from('campaigns').select('*').eq('id', num(p.campaignId)).maybeSingle().then(must) : null,
    ]);
    const linked =
      !!device &&
      !!campaign &&
      !!must(
        await db().from('campaign_devices').select('campaign_id').eq('campaign_id', campaign.id).eq('device_address', p.device).maybeSingle(),
      );
    let validInHour = 0;
    if (device) {
      const hs = hourStartSec(Number(p.playedAt));
      const { count, error } = await db()
        .from('play_logs')
        .select('id', { count: 'exact', head: true })
        .eq('device_address', p.device)
        .eq('status', 'VALID')
        .gte('played_at', hs)
        .lt('played_at', hs + 3600);
      if (error) throw new ApiError(500, 'DB_ERROR', error.message);
      validInHour = count ?? 0;
    }

    const v = await evaluatePlayLog(p, signature, {
      chainId: e.CHAIN_ID,
      verifyingContract: e.PLAYLOG_VERIFYING_CONTRACT,
      demoMode: e.DEMO_MODE,
      devMode: e.DEMO_MODE || e.NODE_ENV !== 'production',
      serverNowSec: nowSec(),
      device,
      onchainActive: onchainActive.get(p.device) ?? false,
      campaign,
      linked,
      validInHour,
    });

    // Simpan + cek ulang aturan #6 di bawah row lock (RPC atomik). Nilai besar dikirim sebagai string.
    const finalReason = must(
      await db().rpc('record_play_log', {
        p: {
          device: p.device,
          campaignId: p.campaignId.toString(),
          seq: p.seq.toString(),
          playedAt: p.playedAt.toString(),
          durationSec: p.durationSec,
          hdmiConnected: p.hdmiConnected,
          mediaHash: p.mediaHash,
          edidHash: p.edidHash,
          wifiBssidHash: p.wifiBssidHash,
          screenshotHash: p.screenshotHash,
        },
        p_signature: signature,
        p_reason: v.reason,
        p_demo: e.DEMO_MODE,
        p_server_now: nowSec(),
      }),
    );
    results.push({ seq: Number(p.seq), status: finalReason ? 'REJECTED' : 'VALID', rejectReason: finalReason ?? null });
  }

  const valid = results.filter((r) => r.status === 'VALID').length;
  return { processed: results.length, valid, rejected: results.length - valid, results };
}

/** POST /screenshots — multipart dari ScreenCapturer.kt (First-Play Capture / Random Challenge). */
export async function uploadScreenshot(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new ApiError(400, 'MULTIPART_REQUIRED', 'Gunakan multipart/form-data.');
  }
  const file = form.get('file');
  const f = parse(
    z.object({
      device: zAddress,
      campaignId: z.string().regex(/^\d{1,15}$/).transform((v) => BigInt(v)),
      sha256: zBytes32,
      nonce: z.string().max(64).optional(),
    }),
    {
      device: form.get('device') ?? undefined,
      campaignId: form.get('campaignId') ?? undefined,
      sha256: form.get('sha256') ?? undefined,
      nonce: (form.get('nonce') as string | null) || undefined,
    },
  );
  if (!(file instanceof Blob) || file.size === 0) throw new ApiError(400, 'FILE_REQUIRED', 'Part "file" (JPEG) wajib ada.');
  if (file.size > MAX_SCREENSHOT_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', 'Screenshot maksimal 200 KB.');
  const buf = Buffer.from(await file.arrayBuffer());
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new ApiError(400, 'INVALID_JPEG', 'File bukan JPEG (magic bytes FF D8 FF).');
  const actual = sha256Hex(buf);
  if (actual !== f.sha256) throw new ApiError(400, 'HASH_MISMATCH', 'SHA-256 file tidak cocok dengan field sha256.', { expected: f.sha256, actual });

  const link = must(
    await db().from('campaign_devices').select('campaign_id').eq('campaign_id', num(f.campaignId)).eq('device_address', f.device).maybeSingle(),
  );
  if (!link) throw new ApiError(404, 'CAMPAIGN_NOT_LINKED', 'Kampanye tidak terhubung ke device ini.');
  if (f.nonce && !(await consumeChallenge(f.nonce, f.device, f.campaignId))) {
    throw new ApiError(400, 'INVALID_CHALLENGE', 'captureNonce tidak dikenal, sudah dipakai, atau kedaluwarsa.');
  }

  const { storageKey, url } = await storeScreenshot(buf, f.device, f.campaignId, f.sha256);
  const shot = must(
    await db()
      .from('screenshots')
      .insert({
        device_address: f.device,
        campaign_id: num(f.campaignId),
        sha256: f.sha256,
        nonce: f.nonce ?? null,
        storage_key: storageKey,
        url,
        size_bytes: buf.length,
      })
      .select('id')
      .single(),
  );
  // Backfill play_logs yang masuk lebih dulu dengan screenshot_hash yang sama.
  must(
    await db().from('play_logs').update({ screenshot_url: url }).eq('device_address', f.device).eq('screenshot_hash', f.sha256).is('screenshot_url', null),
  );
  // Lapis 3: verifikasi vision berjalan setelah response dikirim (tidak menahan STB).
  if (env().VISION_READY) {
    after(() => verifyScreenshotById(shot.id).catch((e) => console.error('vision verify gagal:', e instanceof Error ? e.message : e)));
  }
  return { id: String(shot.id), url, sha256: f.sha256, sizeBytes: buf.length };
}
