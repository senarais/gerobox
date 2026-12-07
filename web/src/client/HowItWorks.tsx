'use client';

import { useCallback, useRef, useState, type CSSProperties } from 'react';
import { useFit, useOnScroll } from './Hero';

const STEPS = [
  {
    title: 'Pasang STB',
    subs: ['Masuk pakai akun Google', 'Colok ke TV & WiFi', 'Scan QR di layar TV'],
    text: 'Masuk pakai akun Google, colok STB ke TV dan WiFi, lalu scan QR di layar TV pakai HP. Terakhir, atur jam buka dan harga iklan.',
  },
  {
    title: 'Buat Iklan',
    subs: ['Pilih tempat & jam', 'Kirim gambar atau video', 'Bayar online'],
    text: 'Pengiklan memilih tempat dan jam tayang (jam biasa atau jam ramai), mengirim gambar atau video iklan, lalu membayar online.',
  },
  {
    title: 'Cek Tayangan',
    subs: ['Cek TV dan WiFi', 'Ambil gambar layar', 'Catat iklan yang tampil'],
    text: 'STB mengecek sendiri apakah TV tersambung dan berada di tempat yang benar, mengambil gambar layar, lalu mencatat iklannya.',
  },
  {
    title: 'Terima Uang',
    subs: ['Iklan sah dicatat', 'Tunggu pengecekan', 'Tarik ke rekening'],
    text: 'Hanya iklan yang benar-benar tampil yang dibayar. Setelah dicek, 80% uangnya masuk saldo pemilik TV dan bisa ditarik ke rekening bank.',
  },
];
const SUBS = 3;

// Satu gambar per sub-langkah (viewBox 48x48): [bagian berwarna, garis]. Urutannya sama dengan STEPS.
const ART: [string, string][][] = [
  [
    ['M24 9a8 8 0 1 0 .1 0z', 'M24 9a8 8 0 1 0 .1 0zM9 41c1-9 7-13 15-13s14 4 15 13'], // akun
    ['M12 15h24v14H12z', 'M5 9h38v26H5zM16 42h16M24 35v7M16 22a12 12 0 0 1 16 0M21 27a5 5 0 0 1 6 0'], // TV & WiFi
    ['M5 17h11v14H5z', 'M5 17h11v14H5zM18.5 17h11v14h-11zM32 17h11v14H32zM10 24h.1M24 24h.1'], // kode pairing
  ],
  [
    ['M24 6c-8 0-13 6-13 13 0 10 13 23 13 23s13-13 13-23c0-7-5-13-13-13z', 'M24 6c-8 0-13 6-13 13 0 10 13 23 13 23s13-13 13-23c0-7-5-13-13-13zM24 14v6l4 3'], // lokasi & jam
    ['M8 30h32v12H8z', 'M8 30v12h32V30M24 31V8M15 16l9-9 9 9'], // unggah
    ['M5 12h38v8H5z', 'M5 12h38v26H5zM5 20h38M11 31h10'], // bayar
  ],
  [
    ['M8 12h22v9l-5 5H13l-5-5z', 'M8 12h22v9l-5 5H13l-5-5zM19 26v14M28 34l5 5 10-11'], // cek perangkat
    ['M24 18a8 8 0 1 0 .1 0z', 'M5 14h10l4-6h10l4 6h10v26H5zM24 18a8 8 0 1 0 .1 0z'], // screenshot
    ['M30 29l11-13 4 4-11 13-5 1z', 'M34 40H7V7h24v10M13 16h12M13 24h9M30 29l11-13 4 4-11 13-5 1z'], // tanda tangan
  ],
  [
    ['M10 8h28v34H10z', 'M10 8h28v34H10zM16 19l3 3 5-6M28 20h5M16 31l3 3 5-6M28 32h5'], // tercatat
    ['M14 39c0-8 10-9 10-15 0 6 10 7 10 15z', 'M11 7h26M11 41h26M14 7c0 11 10 10 10 17s-10 6-10 17M34 7c0 11-10 10-10 17s10 6 10 17'], // masa tunggu
    ['M6 18L24 7l18 11z', 'M6 18L24 7l18 11zM11 22v14M20 22v14M28 22v14M37 22v14M6 41h36'], // rekening
  ],
];

/** Langkah digerakkan scroll: section tinggi, isinya menempel, tiap potongan scroll = satu sub-langkah. */
export function HowItWorks() {
  const ref = useRef<HTMLElement>(null);
  const [pos, setPos] = useState(0);
  const update = useCallback(() => {
    const el = ref.current;
    const pin = el?.firstElementChild as HTMLElement | undefined;
    if (!el || !pin) return;
    const passed = parseFloat(getComputedStyle(pin).top) - el.getBoundingClientRect().top;
    const k = Math.max(0, passed / (el.offsetHeight - 2 * pin.offsetHeight)); // layar terakhir dipakai lembaran berikutnya menimpa
    setPos(Math.min(STEPS.length * SUBS - 1, Math.floor(k * STEPS.length * SUBS)));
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
            {ART[step].map(([fill, line], j) => (
              <li key={line} className={j <= sub ? 'done' : ''}>
                <svg viewBox="0 0 48 48">
                  <path className="art-fill" d={fill} />
                  <path className="art-line" d={line} />
                </svg>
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
