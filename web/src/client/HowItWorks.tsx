'use client';

import {
  faBuildingColumns,
  faCamera,
  faCircleCheck,
  faCloudArrowUp,
  faCreditCard,
  faFileSignature,
  faHourglassHalf,
  faMapLocationDot,
  faQrcode,
  faTv,
  faUserCheck,
  faWifi,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { useCallback, useRef, useState, type CSSProperties } from 'react';
import { FaIcon } from './FaIcon';
import { useFit, useOnScroll } from './Hero';

const STEPS = [
  {
    title: 'Pasang STB',
    subs: ['Masuk pakai akun Google', 'Colok ke TV & WiFi', 'Scan QR di layar TV'],
    text: 'Satu STB bekas cukup untuk mengubah TV tempat usaha Anda menjadi layar iklan aktif.',
  },
  {
    title: 'Buat Iklan',
    subs: ['Pilih tempat & jam', 'Kirim gambar atau video', 'Bayar online'],
    text: 'Targetkan layar sesuai lokasi dan jam ramai, lalu atur anggaran sesuai kebutuhan.',
  },
  {
    title: 'Cek Tayangan',
    subs: ['Cek TV dan WiFi', 'Ambil gambar layar', 'Catat iklan yang tampil'],
    text: 'Setiap tayangan diverifikasi otomatis sebelum dihitung sebagai biaya iklan.',
  },
  {
    title: 'Terima Uang',
    subs: ['Iklan sah dicatat', 'Tunggu pengecekan', 'Tarik ke rekening'],
    text: 'Sebesar 80% nilai tayangan sah masuk ke saldo pemilik TV dan siap ditarik ke rekening.',
  },
];
const SUBS = 3;

// Satu ikon Font Awesome per sub-langkah. Urutannya sama dengan STEPS.
const ART: IconDefinition[][] = [
  [faUserCheck, faTv, faQrcode],
  [faMapLocationDot, faCloudArrowUp, faCreditCard],
  [faWifi, faCamera, faFileSignature],
  [faCircleCheck, faHourglassHalf, faBuildingColumns],
];

/** Langkah digerakkan scroll: section tinggi, isinya menempel, tiap potongan scroll = satu sub-langkah. */
export function HowItWorks() {
  const ref = useRef<HTMLElement>(null);
  const [pos, setPos] = useState(0);
  const update = useCallback(() => {
    const el = ref.current;
    const pin = el?.firstElementChild as HTMLElement | undefined;
    if (!el || !pin) return;
    const total = el.offsetHeight - pin.offsetHeight;
    const fade = pin.offsetHeight * 0.45;
    const stepRange = Math.max(1, total - fade);
    const passed = parseFloat(getComputedStyle(pin).top) - el.getBoundingClientRect().top;
    const k = Math.max(0, passed / stepRange);
    setPos(Math.min(STEPS.length * SUBS - 1, Math.floor(k * STEPS.length * SUBS)));
    const out = Math.min(1, Math.max(0, (passed - stepRange) / fade));
    el.style.setProperty('--out', out.toFixed(4));
  }, []);
  useOnScroll(update);
  useFit(ref);
  const step = Math.floor(pos / SUBS);
  const sub = pos % SUBS;

  return (
    <section className="how" ref={ref}>
      <div className="how-pin">
        <div>
          <h2>Cara Kerjanya</h2>
          <div className="how-text">
            {STEPS.map((s, i) => <p key={s.title} className={i === step ? 'on' : ''}>{s.text}</p>)}
          </div>
          {/* Hiasan: teks tiap sub-langkah sudah ada di stepper. */}
          <ul className="how-art" key={step} aria-hidden="true">
            {ART[step].map((ic, j) => (
              <li key={ic.iconName} className={j <= sub ? 'done' : ''}>
                <FaIcon icon={ic} />
              </li>
            ))}
          </ul>
        </div>
        <ol className="stepper">
          {STEPS.map((s, i) => (
            <li key={s.title} className={i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined} style={{ '--sub': sub } as CSSProperties}>
              <div className="head">
                <span className="num" aria-hidden="true">{i + 1}</span>
                <h3>{s.title}</h3>
              </div>
              <div className="subs">
                <ul>
                  {s.subs.map((label, j) => <li key={label} className={j <= sub ? 'done' : ''}>{label}</li>)}
                </ul>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
