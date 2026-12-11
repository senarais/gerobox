'use client';

import { formatHourRanges, hh } from './lib/format';

export interface ScheduleValue {
  openHour: number;
  closeHour: number;
  primeHours: number[];
  maxSlotsPerHour: number;
}

const PRESETS: { label: string; hours: number[] }[] = [
  { label: 'Siang & Sore', hours: [11, 12, 13, 17, 18, 19, 20] },
  { label: 'Makan Siang', hours: [11, 12, 13] },
  { label: 'Sore-Malam', hours: [17, 18, 19, 20, 21] },
  { label: 'Reset', hours: [] },
];

const clampPrime = (hours: number[], open: number, close: number) =>
  [...new Set(hours)].filter((h) => h >= open && h < close).sort((a, b) => a - b);

/** Pengaturan jam operasional STB, kuota slot/jam, dan jam Prime Time berbasis pilihan terformat. */
export function SchedulePicker({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: ScheduleValue;
  onChange: (next: ScheduleValue) => void;
}) {
  const { openHour, closeHour, maxSlotsPerHour } = value;
  const primeHours = clampPrime(value.primeHours, openHour, closeHour);
  const openList = Array.from({ length: Math.max(1, closeHour - openHour) }, (_, i) => openHour + i);
  const openCount = openList.length;
  const primeCount = primeHours.length;

  const setOpen = (nextOpen: number) => {
    const nextClose = nextOpen >= closeHour ? Math.min(24, nextOpen + 1) : closeHour;
    onChange({
      ...value,
      openHour: nextOpen,
      closeHour: nextClose,
      primeHours: clampPrime(primeHours, nextOpen, nextClose),
    });
  };

  const setClose = (nextClose: number) => {
    onChange({
      ...value,
      closeHour: nextClose,
      primeHours: clampPrime(primeHours, openHour, nextClose),
    });
  };

  const toggleHour = (h: number) => {
    const next = primeHours.includes(h) ? primeHours.filter((x) => x !== h) : [...primeHours, h].sort((a, b) => a - b);
    onChange({ ...value, primeHours: next });
  };

  return (
    <div className="stack">
      <div className="form-row">
        <div className="field">
          <label htmlFor={`${idPrefix}-open`}>Jam Buka</label>
          <select id={`${idPrefix}-open`} className="num" value={openHour} onChange={(e) => setOpen(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>{hh(h)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-close`}>Jam Tutup</label>
          <select id={`${idPrefix}-close`} className="num" value={closeHour} onChange={(e) => setClose(Number(e.target.value))}>
            {Array.from({ length: 24 - openHour }, (_, i) => openHour + 1 + i).map((h) => (
              <option key={h} value={h}>{hh(h)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-slots`}>Maks Slot / Jam</label>
          <select
            id={`${idPrefix}-slots`}
            className="num"
            value={maxSlotsPerHour}
            onChange={(e) => onChange({ ...value, maxSlotsPerHour: Number(e.target.value) })}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n} slot/jam</option>
            ))}
          </select>
        </div>
      </div>

      <div className="schedule-summary num">
        Durasi buka: <b>{openCount} jam/hari</b> (<span className="nowrap">{hh(openHour)} - {hh(closeHour)}</span>) ·{' '}
        <b>{primeCount}</b> jam Prime · <b>{openCount - primeCount}</b> jam Reguler
      </div>

      <div className="stack">
        <div>
          <label>Jam Prime Time</label>
          <span className="help">Klik jam ramai untuk menerapkan tarif Prime. Jam lainnya memakai tarif Reguler.</span>
        </div>

        <div className="btn-group" role="group" aria-label="Preset jam prime">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="btn sm white"
              onClick={() => onChange({ ...value, primeHours: clampPrime(p.hours, openHour, closeHour) })}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="hour-legend" aria-hidden="true">
          <span><span className="swatch" /> Reguler</span>
          <span><span className="swatch prime" /> ★ Prime Time</span>
        </div>

        <div className="hours">
          {openList.map((h) => {
            const on = primeHours.includes(h);
            return (
              <button
                key={h}
                type="button"
                className={`hour ${on ? 'prime' : ''}`}
                aria-pressed={on}
                aria-label={`${hh(h)} sampai ${hh(h + 1)}, ${on ? 'Prime Time' : 'Reguler'}`}
                onClick={() => toggleHour(h)}
              >
                <b>{hh(h)}</b>
                <span>{on ? '★ Prime' : 'Reguler'}</span>
              </button>
            );
          })}
        </div>

        <span className="help num">
          {primeCount > 0 ? `Jam Prime aktif: ${formatHourRanges(primeHours)}` : 'Belum ada jam Prime dipilih.'}
        </span>
      </div>
    </div>
  );
}
