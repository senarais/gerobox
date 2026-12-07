import { BRAND_LOGO, BRAND_LOGO_EXT, BRAND_LOGO_RATIO } from '@/config/brand';

/** Logo gerobox. "terang" untuk latar krem/kertas, "gelap" untuk mode TV. Jangan diregangkan atau diberi efek. */
export function Logo({ variant = 'terang', height = 40 }: { variant?: 'terang' | 'gelap'; height?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={`/brand/gerobox-${BRAND_LOGO}-${variant}.${BRAND_LOGO_EXT}`}
      alt="gerobox"
      height={height}
      width={Math.round(height * BRAND_LOGO_RATIO)}
    />
  );
}
