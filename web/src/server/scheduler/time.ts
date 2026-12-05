import type { Tables } from '../database.types';

type Device = Tables<'devices'>;
type Tier = 'REGULAR' | 'PRIME';

const hourFormatters = new Map<string, Intl.DateTimeFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Jam lokal venue (0..23) untuk Unix timestamp detik (PRD Backend §5.2 #4).
 * `hourCycle: 'h23'` karena `hour12: false` di beberapa versi ICU mengembalikan "24" untuk tengah malam.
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
export const hourStartSec = (epochSec: number) => epochSec - (epochSec % 3600);

export const isOpenHour = (d: Pick<Device, 'open_hour' | 'close_hour'>, h: number) => h >= d.open_hour && h < d.close_hour;
export const tierOf = (d: Pick<Device, 'prime_hours'>, h: number): Tier => ((d.prime_hours ?? []).includes(h) ? 'PRIME' : 'REGULAR');
export const priceOf = (d: Pick<Device, 'prime_hours' | 'prime_price' | 'regular_price'>, h: number): bigint =>
  BigInt(tierOf(d, h) === 'PRIME' ? d.prime_price : d.regular_price);

export function hoursView(d: Device, used: number[]) {
  return Array.from({ length: 24 }, (_, hour) => {
    const isOpen = isOpenHour(d, hour);
    const maxSlots = isOpen ? d.max_slots_per_hour : 0;
    return {
      hour,
      isOpen,
      tier: tierOf(d, hour),
      pricePerPlay: priceOf(d, hour).toString(),
      usedSlots: used[hour],
      maxSlots,
      availableSlots: Math.max(0, maxSlots - used[hour]),
    };
  });
}

export function availableSummary(d: Device, used: number[]) {
  let regularAvailable = 0;
  let primeAvailable = 0;
  for (const h of hoursView(d, used)) {
    if (!h.isOpen) continue;
    if (h.tier === 'PRIME') primeAvailable += h.availableSlots;
    else regularAvailable += h.availableSlots;
  }
  return { regularAvailable, primeAvailable };
}
