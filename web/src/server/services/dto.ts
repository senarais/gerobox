import 'server-only';
import type { Tables } from '../database.types';
import { tuning } from '../env';
import { iso } from '../http';
import { placePhotoProxyUrl } from './places';

type Device = Tables<'devices'>;
type Campaign = Tables<'campaigns'>;
type Settlement = Tables<'settlements'>;

export const isOnline = (d: Pick<Device, 'last_heartbeat_at'>) =>
  !!d.last_heartbeat_at && Date.parse(d.last_heartbeat_at) >= Date.now() - tuning().onlineTimeoutSec * 1000;

/** Device publik (katalog GET /devices). `pairing_code` tidak pernah diekspos. */
export function publicDevice(d: Device) {
  return {
    address: d.address,
    hostAddress: d.host_address,
    name: d.name,
    category: d.category,
    locationLabel: d.location_label,
    timezone: d.timezone,
    openHour: d.open_hour,
    closeHour: d.close_hour,
    primeHours: d.prime_hours ?? [],
    regularPrice: String(d.regular_price),
    primePrice: String(d.prime_price),
    maxSlotsPerHour: d.max_slots_per_hour,
    status: d.status,
    hdmiConnected: d.last_hdmi_state,
    online: isOnline(d),
    lastHeartbeatAt: iso(d.last_heartbeat_at),
    googlePlaceId: d.google_place_id ?? null,
    formattedAddress: d.formatted_address ?? null,
    lat: d.lat ?? null,
    lng: d.lng ?? null,
    googleMapsUri: d.google_maps_uri ?? null,
    placeRating: d.place_rating !== null && d.place_rating !== undefined ? Number(d.place_rating) : null,
    placeUserRatingsTotal: d.place_user_ratings_total ?? null,
    // shortcut: reuses devices.place_photo_names for both manual Supabase venue URLs (https://...) and Google photo resource names; split into a dedicated column if both sources ever need independent sync.
    placePhotoUrls: (d.place_photo_names ?? []).map((n) => (n.startsWith('https://') ? n : placePhotoProxyUrl(n, 600))),
    placeOpeningHours: d.place_opening_hours ?? [],
  };
}

/** Device untuk pemilik (Host dashboard / PATCH): + telemetri hardware & anomali. */
export function hostDevice(d: Device) {
  return {
    ...publicDevice(d),
    edidLabel: d.edid_label,
    edidHash: d.edid_hash,
    wifiSsid: d.wifi_ssid,
    wifiBssidHash: d.wifi_bssid_hash,
    lastHpdRaw: d.last_hpd_raw,
    appVersion: d.app_version,
    cacheBytes: String(d.cache_bytes),
    lastSeq: String(d.last_seq),
    lastPlayedAt: d.last_played_at,
    anomalyFlag: d.anomaly_flag,
    registeredOnchain: d.registered_onchain,
    registeredAt: iso(d.registered_at),
    pendingHostAddress: d.pending_host_address,
  };
}

export function campaignDto(c: Campaign, deviceAddresses?: string[]) {
  return {
    id: String(c.id),
    advertiser: c.advertiser,
    title: c.title,
    mediaCid: c.media_cid,
    mediaUrl: c.media_url,
    mediaHash: c.media_hash,
    mediaType: c.media_type,
    format: c.format,
    durationSec: c.duration_sec,
    slotTier: c.slot_tier,
    slotStartHour: c.slot_start_hour,
    slotEndHour: c.slot_end_hour,
    slotsPerHour: c.slots_per_hour,
    pricePerPlay: String(c.price_per_play),
    budget: String(c.budget),
    spentAmount: String(c.spent_amount),
    endsAt: iso(c.ends_at),
    status: c.status,
    txHash: c.tx_hash,
    moderationReason: c.moderation_reason,
    createdAt: iso(c.created_at),
    // Kampanye hasil indexer yang metadata-nya belum dikirim lewat POST /campaigns.
    metadataPending: c.media_cid === '',
    ...(deviceAddresses ? { deviceAddresses } : {}),
  };
}

/** Payout masuk saldo yang bisa ditarik: lewat challenge window, tidak disputed/slashed. */
export const isUnlocked = (s: Settlement, now = Date.now()) => !s.disputed && !s.slashed && now >= Date.parse(s.unlock_at);

export function payoutDto(s: Settlement) {
  return {
    payoutIdOnchain: String(s.payout_id_onchain),
    campaignId: String(s.campaign_id),
    deviceAddress: s.device_address,
    hostAddress: s.host_address,
    plays: s.plays,
    hostAmountIdr: String(s.host_amount),
    feeAmountIdr: String(s.fee_amount),
    proofRoot: s.proof_root,
    unlockAt: iso(s.unlock_at),
    disputed: s.disputed,
    disputeEvidenceHash: s.dispute_evidence_hash,
    disputeReason: s.dispute_reason,
    slashed: s.slashed,
    txHash: s.tx_hash,
  };
}
