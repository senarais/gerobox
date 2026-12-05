import type { Device, Prisma, SlotTier } from '@prisma/client';
import { prisma } from '../lib/db.js';

type Tx = Prisma.TransactionClient;

const hourFormatters = new Map<string, Intl.DateTimeFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Jam lokal venue (0..23) untuk Unix timestamp detik (PRD Backend §5.2 #4).
 * `hourCycle: 'h23'` dipakai karena `hour12: false` di beberapa versi ICU mengembalikan "24" untuk tengah malam.
 */
export function localHour(epochSec: number, timeZone: string): number {
  let f = hourFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' });
    hourFormatters.set(timeZone, f);
  }
  return Number(f.format(new Date(epochSec * 1000))) % 24;
}

/** Tanggal lokal `YYYY-MM-DD` di timezone venue. */
export function localDate(epochMs: number, timeZone: string): string {
  let f = dateFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormatters.set(timeZone, f);
  }
  return f.format(new Date(epochMs));
}

/** Awal jam (Unix detik) yang memuat `epochSec`.
 * shortcut: asumsi offset timezone kelipatan 1 jam (WIB/WITA/WIT); upgrade ke offset per-tz bila venue di luar ID. */
export function hourStartSec(epochSec: number): number {
  return epochSec - (epochSec % 3600);
}

export const isOpenHour = (d: Pick<Device, 'openHour' | 'closeHour'>, h: number) => h >= d.openHour && h < d.closeHour;

export function tierOf(d: Pick<Device, 'primeHours'>, h: number): SlotTier {
  return d.primeHours.includes(h) ? 'PRIME' : 'REGULAR';
}

export function priceOf(d: Pick<Device, 'primeHours' | 'primePrice' | 'regularPrice'>, h: number): bigint {
  return tierOf(d, h) === 'PRIME' ? d.primePrice : d.regularPrice;
}

/**
 * usedSlots(D, h) untuk h = 0..23 (PRD Backend §5.2): jumlah `slots_per_hour` kampanye ACTIVE,
 * belum berakhir, sisa anggaran >= price_per_play, dan h dalam [slot_start_hour, slot_end_hour].
 */
export async function usedSlotsByHour(deviceAddress: string, at: Date = new Date(), db: Tx = prisma): Promise<number[]> {
  const links = await db.campaignDevice.findMany({
    where: { deviceAddress, campaign: { status: 'ACTIVE', endsAt: { gt: at } } },
    include: { campaign: true },
  });
  const used = new Array<number>(24).fill(0);
  for (const { campaign: c } of links) {
    if (c.budget - c.spentAmount < c.pricePerPlay) continue;
    for (let h = c.slotStartHour; h <= c.slotEndHour; h++) used[h] += c.slotsPerHour;
  }
  return used;
}

export function hoursView(device: Device, used: number[]) {
  return Array.from({ length: 24 }, (_, hour) => {
    const isOpen = isOpenHour(device, hour);
    const maxSlots = isOpen ? device.maxSlotsPerHour : 0;
    return {
      hour,
      isOpen,
      tier: tierOf(device, hour),
      pricePerPlay: priceOf(device, hour).toString(),
      usedSlots: used[hour],
      maxSlots,
      availableSlots: Math.max(0, maxSlots - used[hour]),
    };
  });
}

export function availableSummary(device: Device, used: number[]) {
  let regularAvailable = 0;
  let primeAvailable = 0;
  for (const h of hoursView(device, used)) {
    if (!h.isOpen) continue;
    if (h.tier === 'PRIME') primeAvailable += h.availableSlots;
    else regularAvailable += h.availableSlots;
  }
  return { regularAvailable, primeAvailable };
}
