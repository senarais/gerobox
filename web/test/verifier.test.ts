import type { Tables } from '@/server/database.types';

type Device = Tables<'devices'>;
type Campaign = Tables<'campaigns'>;
import { describe, expect, it } from 'vitest';
import { keccak256, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { localHour } from '@/server/scheduler/time';
import { PLAY_LOG_DOMAIN, PLAY_LOG_TYPES } from '@/server/verify/eip712';
import { evaluatePlayLog, type PlayLogPayload, type VerifyContext } from '@/server/verify/playLogVerifier';

const account = privateKeyToAccount(keccak256(toHex('stb-test-device')));
const device = account.address.toLowerCase() as Address;
const registry = '0xe7f1725e7734ce288f8367e1bb143e90bb3f0512' as Address;
const ZERO = `0x${'0'.repeat(64)}` as Hex;
const EDID = keccak256(toHex('SAMSUNG|SAM|29108'));
const BSSID = keccak256(toHex('6e:b7:00:11:22:33'));
const MEDIA = keccak256(toHex('media'));

// 2026-12-05 12:00:00 WIB (UTC+7) = 05:00:00 UTC
const NOON_WIB = Math.floor(Date.UTC(2026, 11, 5, 5, 0, 0) / 1000);
const THREE_AM_WIB = NOON_WIB - 9 * 3600;

const baseDevice = {
  address: device,
  registered_onchain: true,
  status: 'ACTIVE',
  timezone: 'Asia/Jakarta',
  open_hour: 9,
  close_hour: 22,
  max_slots_per_hour: 12,
  last_seq: 41,
  last_played_at: NOON_WIB - 60,
  edid_hash: EDID,
  wifi_bssid_hash: BSSID,
} as unknown as Device;

const baseCampaign = {
  id: 1n,
  status: 'ACTIVE',
  ends_at: new Date((NOON_WIB + 86400) * 1000).toISOString(),
  slot_start_hour: 11,
  slot_end_hour: 14,
  media_hash: MEDIA,
  duration_sec: 15,
} as unknown as Campaign;

const basePayload: PlayLogPayload = {
  campaignId: 1n,
  device,
  mediaHash: MEDIA,
  playedAt: BigInt(NOON_WIB),
  durationSec: 15,
  seq: 42n,
  hdmiConnected: true,
  edidHash: EDID,
  wifiBssidHash: BSSID,
  screenshotHash: ZERO,
};

const ctx = (over: Partial<VerifyContext> = {}): VerifyContext => ({
  chainId: 84532,
  verifyingContract: registry,
  demoMode: false,
  devMode: false,
  serverNowSec: NOON_WIB + 10,
  device: baseDevice,
  onchainActive: true,
  campaign: baseCampaign,
  linked: true,
  validInHour: 0,
  ...over,
});

const sign = (p: PlayLogPayload) =>
  account.signTypedData({ domain: PLAY_LOG_DOMAIN(84532, registry), types: PLAY_LOG_TYPES, primaryType: 'PlayLog', message: p });

async function run(p: Partial<PlayLogPayload> = {}, c: Partial<VerifyContext> = {}) {
  const payload = { ...basePayload, ...p };
  return evaluatePlayLog(payload, await sign(payload), ctx(c));
}

describe('evaluatePlayLog — 7 aturan fail-fast', () => {
  it('log sah -> VALID', async () => {
    expect(await run()).toEqual({ reason: null, anomaly: false });
  });

  it('#1a signature salah -> INVALID_SIGNATURE (didahulukan dari aturan lain)', async () => {
    const payload = { ...basePayload, hdmiConnected: false };
    const r = await evaluatePlayLog(payload, await sign(basePayload), ctx());
    expect(r.reason).toBe('INVALID_SIGNATURE');
  });

  it('#1b device tidak aktif (DB / on-chain / belum terdaftar) -> DEVICE_INACTIVE', async () => {
    expect((await run({}, { onchainActive: false })).reason).toBe('DEVICE_INACTIVE');
    expect((await run({}, { device: { ...baseDevice, status: 'PAUSED' } })).reason).toBe('DEVICE_INACTIVE');
    expect((await run({}, { device: { ...baseDevice, registered_onchain: false } })).reason).toBe('DEVICE_INACTIVE');
    expect((await run({}, { device: null })).reason).toBe('DEVICE_INACTIVE');
  });

  it('#2 HDMI dicabut -> HDMI_DISCONNECTED (tetap ketat di DEMO_MODE)', async () => {
    expect((await run({ hdmiConnected: false }, { demoMode: true, devMode: true })).reason).toBe('HDMI_DISCONNECTED');
  });

  it('#3 log jam 03:00 WIB -> OUTSIDE_OPERATING_HOURS', async () => {
    expect(localHour(THREE_AM_WIB, 'Asia/Jakarta')).toBe(3);
    const r = await run({ playedAt: BigInt(THREE_AM_WIB) }, { serverNowSec: NOON_WIB, demoMode: true, devMode: true });
    expect(r.reason).toBe('OUTSIDE_OPERATING_HOURS');
  });

  it('#4 di luar slot / kampanye tidak terhubung / berakhir / dijeda -> OUTSIDE_CAMPAIGN_SLOT', async () => {
    const at17 = BigInt(NOON_WIB + 5 * 3600);
    expect((await run({ playedAt: at17 }, { serverNowSec: NOON_WIB + 5 * 3600 })).reason).toBe('OUTSIDE_CAMPAIGN_SLOT');
    expect((await run({}, { linked: false })).reason).toBe('OUTSIDE_CAMPAIGN_SLOT');
    expect((await run({}, { campaign: null })).reason).toBe('OUTSIDE_CAMPAIGN_SLOT');
    expect((await run({}, { campaign: { ...baseCampaign, status: 'PAUSED' } })).reason).toBe('OUTSIDE_CAMPAIGN_SLOT');
    const ended = { ...baseCampaign, ends_at: new Date((NOON_WIB - 1) * 1000).toISOString() };
    expect((await run({}, { campaign: ended })).reason).toBe('OUTSIDE_CAMPAIGN_SLOT');
  });

  it('#4 slotEndHour inklusif (jam 14 lolos)', async () => {
    const at14 = NOON_WIB + 2 * 3600;
    expect((await run({ playedAt: BigInt(at14) }, { serverNowSec: at14 })).reason).toBeNull();
  });

  it('#5 mediaHash beda / durasi kurang -> MEDIA_HASH_MISMATCH', async () => {
    expect((await run({ mediaHash: keccak256(toHex('other')) })).reason).toBe('MEDIA_HASH_MISMATCH');
    expect((await run({ durationSec: 13 })).reason).toBe('MEDIA_HASH_MISMATCH');
    expect((await run({ durationSec: 14 })).reason).toBeNull();
  });

  it('#6a seq <= lastSeq -> INVALID_SEQ_REPLAY', async () => {
    expect((await run({ seq: 41n })).reason).toBe('INVALID_SEQ_REPLAY');
  });

  it('#6b masa depan / terlalu tua / overlap / kuota jam penuh -> RATE_LIMIT_EXCEEDED', async () => {
    expect((await run({}, { serverNowSec: NOON_WIB - 121 })).reason).toBe('RATE_LIMIT_EXCEEDED');
    expect((await run({}, { serverNowSec: NOON_WIB + 86401 })).reason).toBe('RATE_LIMIT_EXCEEDED');
    expect((await run({}, { device: { ...baseDevice, last_played_at: NOON_WIB - 10 } })).reason).toBe(
      'RATE_LIMIT_EXCEEDED',
    );
    expect((await run({}, { validInHour: 12 })).reason).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('#6b DEMO_MODE: minGap 3 detik & kuota jam dilonggarkan', async () => {
    const demo = { demoMode: true, device: { ...baseDevice, last_played_at: NOON_WIB - 3 }, validInHour: 50 };
    expect((await run({}, demo)).reason).toBeNull();
  });

  it('#7 BSSID/EDID berubah -> ANOMALY_BSSID_EDID + anomaly flag', async () => {
    expect(await run({ wifiBssidHash: keccak256(toHex('rumah-host')) })).toEqual({ reason: 'ANOMALY_BSSID_EDID', anomaly: true });
    expect((await run({ edidHash: ZERO })).reason).toBe('ANOMALY_BSSID_EDID');
  });

  it('#7 profil onboarding ZERO_BYTES32 hanya diabaikan di mode dev', async () => {
    const zeroProfile = { ...baseDevice, edid_hash: ZERO, wifi_bssid_hash: ZERO };
    expect((await run({}, { device: zeroProfile, devMode: true })).reason).toBeNull();
    expect((await run({}, { device: zeroProfile, devMode: false })).reason).toBe('ANOMALY_BSSID_EDID');
  });
});
