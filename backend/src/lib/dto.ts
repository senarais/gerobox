import type { Campaign, Device, Settlement } from '@prisma/client';
import { tuning } from '../config/env.js';
import { toIso } from './http.js';

export const isOnline = (d: Pick<Device, 'lastHeartbeatAt'>) =>
  !!d.lastHeartbeatAt && d.lastHeartbeatAt.getTime() >= Date.now() - tuning.onlineTimeoutSec * 1000;

/** Device publik (katalog GET /devices). `pairingCode` tidak pernah diekspos. */
export function publicDevice(d: Device) {
  return {
    address: d.address,
    hostAddress: d.hostAddress,
    name: d.name,
    category: d.category,
    locationLabel: d.locationLabel,
    timezone: d.timezone,
    openHour: d.openHour,
    closeHour: d.closeHour,
    primeHours: d.primeHours,
    regularPrice: d.regularPrice.toString(),
    primePrice: d.primePrice.toString(),
    maxSlotsPerHour: d.maxSlotsPerHour,
    status: d.status,
    hdmiConnected: d.lastHdmiState,
    online: isOnline(d),
    lastHeartbeatAt: toIso(d.lastHeartbeatAt),
  };
}

/** Device untuk pemilik (Host dashboard / PATCH): + telemetri hardware & anomali. */
export function hostDevice(d: Device) {
  return {
    ...publicDevice(d),
    edidLabel: d.edidLabel,
    edidHash: d.edidHash,
    wifiSsid: d.wifiSsid,
    wifiBssidHash: d.wifiBssidHash,
    lastHpdRaw: d.lastHpdRaw,
    appVersion: d.appVersion,
    cacheBytes: d.cacheBytes.toString(),
    lastSeq: d.lastSeq.toString(),
    lastPlayedAt: Number(d.lastPlayedAt),
    anomalyFlag: d.anomalyFlag,
    registeredOnchain: d.registeredOnchain,
    registeredAt: toIso(d.registeredAt),
    pendingHostAddress: d.pendingHostAddress,
  };
}

export function campaignDto(c: Campaign & { campaignDevices?: { deviceAddress: string }[] }) {
  return {
    id: c.id.toString(),
    advertiser: c.advertiser,
    title: c.title,
    mediaCid: c.mediaCid,
    mediaUrl: c.mediaUrl,
    mediaHash: c.mediaHash,
    mediaType: c.mediaType,
    format: c.format,
    durationSec: c.durationSec,
    slotTier: c.slotTier,
    slotStartHour: c.slotStartHour,
    slotEndHour: c.slotEndHour,
    slotsPerHour: c.slotsPerHour,
    pricePerPlay: c.pricePerPlay.toString(),
    budget: c.budget.toString(),
    spentAmount: c.spentAmount.toString(),
    endsAt: c.endsAt.toISOString(),
    status: c.status,
    txHash: c.txHash,
    moderationReason: c.moderationReason,
    createdAt: c.createdAt.toISOString(),
    // Kampanye hasil indexer yang metadata-nya belum dikirim lewat POST /campaigns.
    metadataPending: c.mediaCid === '',
    ...(c.campaignDevices ? { deviceAddresses: c.campaignDevices.map((cd) => cd.deviceAddress) } : {}),
  };
}

export const isClaimable = (s: Settlement, now = Date.now()) =>
  !s.claimed && !s.disputed && !s.slashed && now >= s.unlockAt.getTime();
