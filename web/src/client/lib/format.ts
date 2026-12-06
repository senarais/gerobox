const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
/** Rupiah (string integer / bigint / number) -> "Rp 12.500". */
export const idr = (v: string | bigint | number | null | undefined) => (v == null ? '-' : rupiah.format(Number(v)));
/** "12.500" / "12500" -> 12500n; input tidak valid -> 0n. */
export const toIdr = (v: string) => {
  const digits = v.replace(/[^0-9]/g, '');
  return digits ? BigInt(digits) : 0n;
};

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, 2 + n)}...${a.slice(-n)}` : '-');
export const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

const wib = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
/** ISO string atau Unix detik -> "05 Des 14.05.22 WIB". */
export const fmtTime = (v: string | number | null | undefined) =>
  v == null ? '-' : `${wib.format(typeof v === 'number' ? new Date(v * 1000) : new Date(v))} WIB`;

export function countdown(ms: number) {
  if (ms <= 0) return '00:00';
  const s = Math.ceil(ms / 1000);
  if (s < 3600) return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const h = Math.floor(s / 3600);
  return h >= 24 ? `${Math.floor(h / 24)}h ${h % 24}j` : `${h}j ${Math.floor((s % 3600) / 60)}m`;
}

export const CATEGORY_LABEL: Record<string, string> = {
  COFFEESHOP: 'Coffeeshop',
  WARKOP: 'Warkop',
  BARBERSHOP: 'Barbershop',
  KLINIK: 'Klinik',
  OTHER: 'Lainnya',
};
