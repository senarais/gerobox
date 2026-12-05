import type { Address, Hex } from 'viem';
import type { Enums, Tables } from '../database.types';
import { ZERO_BYTES32 } from '../http';
import { localHour } from '../scheduler/time';
import { verifyPlayLogSignature } from './eip712';

type RejectReason = Enums<'RejectReason'>;

/** Payload PlayLog yang sudah lolos validasi bentuk (hex lowercase, angka dalam batas kolom DB). */
export interface PlayLogPayload {
  campaignId: bigint;
  device: Address;
  mediaHash: Hex;
  playedAt: bigint;
  durationSec: number;
  seq: bigint;
  hdmiConnected: boolean;
  edidHash: Hex;
  wifiBssidHash: Hex;
  screenshotHash: Hex;
}

export interface VerifyContext {
  chainId: number;
  verifyingContract: Address;
  demoMode: boolean;
  /** Mode dev: profil onboarding ZERO_BYTES32 boleh diabaikan pada Aturan #7. */
  devMode: boolean;
  serverNowSec: number;
  device: Tables<'devices'> | null;
  /** Hasil `DeviceRegistry.isDeviceActive(device)` on-chain. */
  onchainActive: boolean;
  campaign: Tables<'campaigns'> | null;
  /** Kampanye terhubung ke device di `campaign_devices`. */
  linked: boolean;
  /** Jumlah log VALID device ini pada jam yang sama dengan `playedAt`. */
  validInHour: number;
}

export interface VerifyResult {
  reason: RejectReason | null;
  /** Aturan #7 gagal: device wajib ditandai `anomaly_flag = true`. */
  anomaly: boolean;
}

const reject = (reason: RejectReason, anomaly = false): VerifyResult => ({ reason, anomaly });

/**
 * 7 aturan verifikasi berurutan & fail-fast (PRD Backend §4.3).
 * Aturan #6 dicek ulang di bawah row lock oleh RPC `record_play_log`; hanya log VALID yang memajukan lastSeq.
 */
export async function evaluatePlayLog(p: PlayLogPayload, signature: Hex, ctx: VerifyContext): Promise<VerifyResult> {
  // #1a Signature EIP-712
  const sigOk = await verifyPlayLogSignature(
    {
      campaignId: p.campaignId.toString(),
      device: p.device,
      mediaHash: p.mediaHash,
      playedAt: p.playedAt.toString(),
      durationSec: p.durationSec,
      seq: p.seq.toString(),
      hdmiConnected: p.hdmiConnected,
      edidHash: p.edidHash,
      wifiBssidHash: p.wifiBssidHash,
      screenshotHash: p.screenshotHash,
    },
    signature,
    ctx.chainId,
    ctx.verifyingContract,
  );
  if (!sigOk) return reject('INVALID_SIGNATURE');

  // #1b Status device (DB + on-chain)
  const d = ctx.device;
  if (!d || !d.registered_onchain || d.status !== 'ACTIVE' || !ctx.onchainActive) return reject('DEVICE_INACTIVE');

  // #2 HDMI fisik aktif
  if (p.hdmiConnected !== true) return reject('HDMI_DISCONNECTED');

  // #3 Jam operasional toko (zona waktu venue)
  const playedAtSec = Number(p.playedAt);
  const hour = localHour(playedAtSec, d.timezone);
  if (!(hour >= d.open_hour && hour < d.close_hour)) return reject('OUTSIDE_OPERATING_HOURS');

  // #4 Slot jam & status kampanye (slot_end_hour inklusif)
  const c = ctx.campaign;
  if (
    !c ||
    !ctx.linked ||
    c.status !== 'ACTIVE' ||
    playedAtSec > Math.floor(Date.parse(c.ends_at) / 1000) ||
    hour < c.slot_start_hour ||
    hour > c.slot_end_hour
  ) {
    return reject('OUTSIDE_CAMPAIGN_SLOT');
  }

  // #5 Integritas konten media
  if (p.mediaHash.toLowerCase() !== c.media_hash.toLowerCase() || p.durationSec < c.duration_sec - 1) {
    return reject('MEDIA_HASH_MISMATCH');
  }

  // #6a Urutan seq monoton naik (anti-replay)
  if (p.seq <= BigInt(d.last_seq)) return reject('INVALID_SEQ_REPLAY');

  // #6b Rate limit waktu
  const minGapSec = ctx.demoMode ? 3 : p.durationSec;
  if (
    playedAtSec > ctx.serverNowSec + 120 ||
    playedAtSec < ctx.serverNowSec - 86400 ||
    p.playedAt < BigInt(d.last_played_at) + BigInt(minGapSec) ||
    (!ctx.demoMode && ctx.validInHour >= d.max_slots_per_hour)
  ) {
    return reject('RATE_LIMIT_EXCEEDED');
  }

  // #7 Konsistensi lokasi & TV terhadap profil onboarding
  const zeroOk = (onboarding: string | null) => ctx.devMode && (!onboarding || onboarding === ZERO_BYTES32);
  const edidOk = zeroOk(d.edid_hash) || p.edidHash === d.edid_hash?.toLowerCase();
  const bssidOk = zeroOk(d.wifi_bssid_hash) || p.wifiBssidHash === d.wifi_bssid_hash?.toLowerCase();
  if (!edidOk || !bssidOk) return reject('ANOMALY_BSSID_EDID', true);

  return { reason: null, anomaly: false };
}
