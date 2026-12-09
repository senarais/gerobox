'use client';

import { faCamera, faClock, faPlug, faTv, faWifi, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { useCallback, useRef, type CSSProperties } from 'react';
import { FaIcon } from './FaIcon';
import { useFit, useOnScroll } from './Hero';

// Lima pengecekan otomatis tiap tayangan iklan.
const CHECKS: { title: string; desc: string; icon: IconDefinition }[] = [
  { title: 'HDMI Aktif', desc: 'Pastikan kabel TV benar-benar terhubung.', icon: faPlug },
  { title: 'TV Terdaftar', desc: 'Cocokkan identitas layar tempat usaha.', icon: faTv },
  { title: 'WiFi Lokasi', desc: 'Pastikan STB tetap di lokasi terdaftar.', icon: faWifi },
  { title: 'Foto Layar', desc: 'Bukti screenshot diambil saat iklan tayang.', icon: faCamera },
  { title: 'Sesuai Jadwal', desc: 'Hanya dihitung di jam buka & slot aktif.', icon: faClock },
];

/** Layar membuka dari hitam (TV menyala), panel bergeser ke 80/20, lalu 5 kartu verifikasi muncul tenang. */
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
        <h2>80% Pendapatan untuk Pemilik TV.</h2>
        <p>Pengiklan hanya membayar tayangan yang benar-benar tampil.</p>
        <div className="split">
          <div className="split-host">
            <h3>Pemilik TV</h3>
            <strong>80%</strong>
            <p>Tanpa setor modal. Saldo masuk setelah verifikasi dan bisa ditarik ke rekening.</p>
          </div>
          <div className="split-platform">
            <h3>gerobox</h3>
            <strong>20%</strong>
          </div>
        </div>
        <ul className="verify-cards" aria-label="Lima pengecekan otomatis">
          {CHECKS.map((c, i) => (
            <li key={c.title} style={{ '--i': i } as CSSProperties}>
              <span className="verify-ic" aria-hidden="true">
                <FaIcon icon={c.icon} />
              </span>
              <div>
                <strong>{c.title}</strong>
                <span>{c.desc}</span>
              </div>
            </li>
          ))}
        </ul>
        <p className="econ-note muted">Setiap tayangan dicek berlapis sesuai jam buka dan jadwal, dan dapat diajukan keberatan bila tidak sesuai.</p>
      </div>
      <div className="tv-open" aria-hidden="true">
        <span className="tv-open-beam" />
      </div>
    </section>
  );
}
