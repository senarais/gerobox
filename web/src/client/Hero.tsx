'use client';

import { useCallback, useEffect, useRef, type CSSProperties, type RefObject } from 'react';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Layar segmen ala dek DVD (14 segmen, sel 11x24). Hanya huruf yang dipakai.
const SEG: Record<string, string> = {
  a: 'M0 0H11', b: 'M11 0V12', c: 'M11 12V24', d: 'M0 24H11', e: 'M0 12V24', f: 'M0 0V12', g: 'M0 12H5.5', G: 'M5.5 12H11',
  h: 'M0 0L5.5 12', i: 'M5.5 0V12', j: 'M11 0L5.5 12', k: 'M0 24L5.5 12', l: 'M5.5 12V24', m: 'M11 24L5.5 12', '.': 'M5.5 23V24', z: 'M0 0H8L11 3V9L8 12H0M8 12L11 15V21L8 24H0V0', // z: B utuh, versi segmen asli terbaca "3"
};
const GLYPH: Record<string, string> = { S: 'afgGcd', T: 'ail', B: 'z', C: 'afed', O: 'abcdef', N: 'febchm', E: 'afged', D: 'abcdil', '!': 'i.', ' ': '' };
const ALL = 'abcdefgGhijklm'.split('').map((s) => SEG[s]).join('');

/** Tulisan di jendela muka STB: segmen mati samar, segmen nyala muncul huruf demi huruf. */
function Display({ text }: { text: string }) {
  return (
    <g>
      <rect className="stb-window" x="270" y="196" width="252" height="40" rx="6" />
      {[...text].map((ch, i) => (
        <g key={i} transform={`translate(${283 + i * 16.5} 204)`}>
          <path className="seg-off" d={ALL} />
          <path className="seg-on" style={{ '--i': i } as CSSProperties} d={[...GLYPH[ch]].map((s) => SEG[s]).join('')} />
        </g>
      ))}
    </g>
  );
}

/** STB agak menunduk: permukaan atas terlihat (menyempit ke belakang), muka depan berisi 3 pin, jendela tulisan, dan lampu. */
function Stb() {
  return (
    <svg viewBox="0 0 600 260" role="img" aria-label="Set top box gerobox, layarnya menulis STB Connected">
      <rect className="stb-foot" x="56" y="238" width="70" height="16" rx="6" />
      <rect className="stb-foot" x="474" y="238" width="70" height="16" rx="6" />
      <path className="stb-face" d="M4 176H596V218Q596 244 568 244H32Q4 244 4 218Z" />
      <path
        className="stb-lip"
        d="M102 8H498Q522 8 530 28L592 162C596 170 596 174 596 176C596 184 588 188 572 188H28C12 188 4 184 4 176C4 174 4 170 8 162L70 28Q78 8 102 8Z"
      />
      {[46, 68, 90].map((x) => (
        <circle key={x} className="stb-pin" cx={x} cy="216" r="6" />
      ))}
      <Display text="STB CONNECTED!" />
      <circle className="stb-led" cx="548" cy="216" r="8" />
      <circle className="stb-spin" cx="548" cy="216" r="18" />
    </svg>
  );
}

/** Panggil `update` saat mount, scroll, dan resize (maks sekali per frame). Diam bila "kurangi gerakan". */
export function useOnScroll(update: () => void) {
  useEffect(() => {
    if (reducedMotion()) return;
    let frame = 0;
    const run = () => {
      frame = 0;
      update();
    };
    const request = () => {
      frame ||= requestAnimationFrame(run);
    };
    run();
    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request);
    return () => {
      window.removeEventListener('scroll', request);
      window.removeEventListener('resize', request);
      cancelAnimationFrame(frame);
    };
  }, [update]);
}

/** Kecilkan panel yang menempel (anak pertama section) bila isinya lebih tinggi dari layar, supaya tidak ada yang terpotong. */
export function useFit(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const pin = ref.current?.firstElementChild as HTMLElement | undefined;
    if (!pin) return;
    const kids = [...pin.children] as HTMLElement[];
    const fit = () => {
      // offset* mengabaikan transform, jadi animasi isi tidak ikut terhitung.
      const height = Math.max(...kids.map((k) => k.offsetTop + k.offsetHeight)) - Math.min(...kids.map((k) => k.offsetTop));
      pin.style.scale = String(Math.min(1, pin.clientHeight / (height + 8)));
    };
    const observer = new ResizeObserver(fit);
    [pin, ...kids].forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [ref]);
}

/** Pita melengkung organik di latar Hero (opsi hybrid: pita lembut + 1 garis sinyal halus). */
function HeroStripes() {
  return (
    <div className="hero-stripes" aria-hidden="true">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
        <g className="stripes-up">
          <g className="r5">
            <path className="ribbon-corner" d="M-30 145C28 96 86 38 140 -25L-30 -25Z" />
          </g>
          <g className="r1">
            <path
              className="ribbon-soft"
              d="M-40 250C250 245 480 205 760 155C1010 110 1165 55 1270 -20L1385 -20C1255 82 1060 165 785 215C500 266 250 322 -40 335Z"
            />
          </g>
        </g>
        <g className="stripes-down">
          <g className="r2">
            <path
              className="ribbon-warm"
              d="M-40 445C285 432 505 520 755 562C1015 606 1255 695 1500 820L1500 940C1235 805 995 705 735 662C490 622 275 545 -40 572Z"
            />
            <path className="ribbon-track" d="M-40 508C280 492 500 575 745 612C1005 652 1245 752 1500 882" />
            <path className="ribbon-signal" d="M-40 508C280 492 500 575 745 612C1005 652 1245 752 1500 882" />
            <path
              className="ribbon-lock"
              pathLength={100}
              d="M-40 508C280 492 500 575 745 612C1005 652 1245 752 1500 882"
            />
          </g>
          <g className="r3">
            <path
              className="ribbon-soft"
              d="M1480 65C1360 185 1295 315 1300 445C1305 565 1375 655 1480 745L1480 635C1405 565 1375 495 1375 425C1375 320 1410 230 1480 155Z"
            />
          </g>
          <g className="r4">
            <path
              className="ribbon-soft"
              d="M-40 765C120 755 245 785 425 925L270 925C155 845 65 832 -40 845Z"
            />
          </g>
        </g>
      </svg>
    </div>
  );
}

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  // --k = animasi nyala 0..1, --c = "Cara kerja" menutupi hero 0..1, --dy = geser STB ke tengah (px), --z = tambahan skala.
  const update = useCallback(() => {
    const el = ref.current;
    const pin = el?.firstElementChild as HTMLElement | undefined;
    const stb = pin?.querySelector<HTMLElement>('.hero-stb');
    if (!el || !pin || !stb) return;
    const cover = pin.offsetHeight; // layar terakhir hero dipakai "Cara kerja" naik menimpa
    const range = el.offsetHeight - pin.offsetHeight - cover;
    const passed = parseFloat(getComputedStyle(pin).top) - el.getBoundingClientRect().top;
    const k = Math.min(1, Math.max(0, passed / range));
    el.style.setProperty('--k', k.toFixed(4));
    el.style.setProperty('--c', Math.min(1, Math.max(0, (passed - range) / cover)).toFixed(4));
    el.classList.toggle('boot', k > 0.3 && k <= 0.65); // cincin berputar selama menyala
    el.classList.toggle('on', k > 0.65);
    el.style.setProperty('--dy', String(pin.clientHeight / 2 - (stb.offsetTop + stb.offsetHeight / 2)));
    // Akhir zoom: 80% lebar layar (HP 94%, supaya tulisan masih terbaca), dibatasi tinggi layar.
    const target = Math.min(pin.clientWidth * (pin.clientWidth >= 768 ? 0.8 : 0.94), (pin.clientHeight * 0.8 * 600) / 260);
    el.style.setProperty('--z', Math.max(0, target / stb.offsetWidth - 1).toFixed(4));
  }, []);
  useOnScroll(update);
  useFit(ref);

  return (
    <section className="hero" ref={ref}>
      <div className="hero-pin">
        <div className="hero-copy">
          <h1>Ubah STB Nganggur Jadi Penghasilan Dari TV Usaha Anda.</h1>
          <div className="row">
            <a className="btn black" href="/advertiser/new">Pasang Iklan Sekarang</a>
            <a className="btn white" href="/host/pair">Daftarkan TV Saya</a>
          </div>
        </div>
        <div className="hero-stb">
          <Stb />
          <div className="stb-brand" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/gerobox-tv-gerobak-gelap.png" alt="" />
          </div>
        </div>
      </div>
      <HeroStripes />
      <div className="tv-shut" aria-hidden="true">
        <span className="tv-beam" />
        <span className="tv-dot" />
      </div>
    </section>
  );
}
