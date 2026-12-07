'use client';

import { useCallback, useRef, type CSSProperties } from 'react';
import { useFit, useOnScroll } from './Hero';

// Gambar garis tebal per pemeriksaan (viewBox 48x48). `fill` = bagian berwarna, `line` = garis.
const CHECKS = [
  { label: 'Kabel TV Tersambung', fill: 'M10 18h28v8l-6 6H16l-6-6z', line: 'M10 18h28v8l-6 6H16l-6-6zM17 23h14M24 32v12M18 18v-6M30 18v-6' },
  { label: 'TV-nya Dikenali', fill: 'M10 15h14v14H10z', line: 'M5 9h38v28H5zM17 43h14M24 37v6M10 15h14v14H10zM29 18h9M29 26h9' },
  { label: 'WiFi Tempat Usaha Cocok', fill: 'M28 31h15v12H28z', line: 'M5 17a28 28 0 0 1 36 0M11 25a19 19 0 0 1 22-1M17 32a9 9 0 0 1 7-2M28 31h15v12H28zM31 31v-3a4.500 4.500 0 0 1 9 0v3M20 40h.100' },
  { label: 'Gambar Layar Diambil', fill: 'M14 16h20v16H14z', line: 'M5 15V8h8M35 8h8v7M43 33v7h-8M13 40H5v-7M14 16h20v16H14zM18 28l5-5 4 4 3-3 4 4' },
  { label: 'Sesuai Jam Buka & Jadwal', fill: 'M24 8a16 16 0 1 0 .100 0z', line: 'M24 8a16 16 0 1 0 .100 0zM24 15v9l7 5' },
];

/** Panel bagi hasil mulai dua sisi sama besar lalu bergeser ke 80/20, kemudian kartu verifikasi jatuh dari bawahnya. */
export function Economy() {
  const ref = useRef<HTMLElement>(null);
  const update = useCallback(() => {
    const el = ref.current;
    const pin = el?.firstElementChild as HTMLElement | undefined;
    if (!el || !pin) return;
    const passed = parseFloat(getComputedStyle(pin).top) - el.getBoundingClientRect().top;
    el.style.setProperty('--q', Math.min(1, Math.max(0, passed / (el.offsetHeight - pin.offsetHeight))).toFixed(4));
  }, []);
  useOnScroll(update);
  useFit(ref);

  return (
    <section className="econ" ref={ref}>
      <div className="econ-pin">
        <h2>Pendapatannya diutamakan buat kamu!</h2>
        <p>Pengiklan hanya membayar iklan yang benar-benar tampil.</p>
        <div className="split">
          <div className="split-host">
            <h3>Pemilik TV</h3>
            <strong>80%</strong>
            <p>Tidak perlu setor uang. Penghasilan masuk saldo setelah dicek, lalu bisa ditarik ke rekening bank.</p>
          </div>
          <div className="split-platform">
            <h3>gerobox</h3>
            <strong>20%</strong>
          </div>
        </div>
        <ul className="drop">
          {CHECKS.map((c, i) => (
            <li key={c.label} style={{ '--i': i, '--r': `${i % 2 ? 7 : -7}deg` } as CSSProperties}>
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <path className="art-fill" d={c.fill} />
                <path className="art-line" d={c.line} />
              </svg>
              {c.label}
            </li>
          ))}
        </ul>
        <p className="econ-note muted">Catatan: setiap iklan dicek berlapis. TV yang dimatikan pakai remote bisa masih terbaca menyala, karena itu jam buka toko ikut dicek dan tayangan bisa diajukan keberatan.</p>
      </div>
    </section>
  );
}
