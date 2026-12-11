'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api } from './lib/api';
import { errMsg } from './lib/chain';

export interface SelectedPlace {
  googlePlaceId: string;
  displayName: string;
  formattedAddress: string;
  locationLabel: string;
  googleMapsUri: string | null;
  placeRating: number | null;
  placeUserRatingsTotal: number | null;
  previewPhotoUrl: string | null;
  sessionToken?: string;
}

interface Suggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
  text: string;
}

const newToken = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/** Pencarian tempat usaha via Google Places API (New) (opsional; fallback manual jika belum dikonfigurasi). */
export function PlacePicker({
  value,
  onChange,
  id = 'gmaps-search',
  label = 'Cari Tempat di Google Maps (Opsional)',
}: {
  value: SelectedPlace | null;
  onChange: (place: SelectedPlace | null) => void;
  id?: string;
  label?: string;
}) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState('');
  const tokenRef = useRef<string>(newToken());
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    api<{ configured: boolean }>('/places/autocomplete?q=')
      .then((r) => alive && setConfigured(r.configured))
      .catch(() => alive && setConfigured(false));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (configured !== true) return;
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    const timer = setTimeout(() => {
      setLoading(true);
      setErr('');
      api<{ configured: boolean; suggestions: Suggestion[] }>(
        `/places/autocomplete?q=${encodeURIComponent(q)}&sessionToken=${encodeURIComponent(tokenRef.current)}`,
      )
        .then((r) => {
          setConfigured(r.configured);
          setSuggestions(r.suggestions);
          setActiveIdx(r.suggestions.length > 0 ? 0 : -1);
          setOpen(r.suggestions.length > 0);
        })
        .catch((e) => {
          setErr(errMsg(e));
          setSuggestions([]);
          setOpen(false);
        })
        .finally(() => setLoading(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [query, configured]);

  async function pick(s: Suggestion) {
    const token = tokenRef.current;
    setPicking(true);
    setErr('');
    setOpen(false);
    try {
      const d = await api<SelectedPlace>(`/places/${encodeURIComponent(s.placeId)}?sessionToken=${encodeURIComponent(token)}`);
      onChange({ ...d, sessionToken: token });
      tokenRef.current = newToken();
      setQuery('');
      setSuggestions([]);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setPicking(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIdx >= 0 && suggestions[activeIdx]) {
      e.preventDefault();
      void pick(suggestions[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="field place-picker" ref={wrapRef}>
      <label htmlFor={id}>{label}</label>
      {configured === false ? (
        <span className="help">Pencarian Google Maps belum aktif di server. Anda tetap bisa isi nama &amp; lokasi tempat secara manual di bawah.</span>
      ) : (
        <>
          <input
            id={id}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={open && activeIdx >= 0 ? `${id}-opt-${activeIdx}` : undefined}
            aria-autocomplete="list"
            placeholder="Ketik nama tempat usaha atau alamat (contoh: Kopi Kenangan Sudirman)"
            value={query}
            disabled={picking}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => suggestions.length > 0 && setOpen(true)}
            onKeyDown={onKeyDown}
          />
          {loading && <span className="help">Mencari di Google Maps...</span>}
          {picking && <span className="help">Mengambil detail lokasi &amp; info tempat...</span>}
          {open && suggestions.length > 0 && (
            <ul id={`${id}-list`} role="listbox" className="place-list">
              {suggestions.map((s, idx) => (
                <li id={`${id}-opt-${idx}`} key={s.placeId} role="option" aria-selected={idx === activeIdx}>
                  <button
                    type="button"
                    className={`place-opt ${idx === activeIdx ? 'on' : ''}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => void pick(s)}
                  >
                    <strong>{s.mainText}</strong>
                    {s.secondaryText && <span className="muted">{s.secondaryText}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {err && <div className="alert">{err}</div>}

      {value && (
        <div className="place-preview">
          {value.previewPhotoUrl && <img className="place-thumb" src={value.previewPhotoUrl} alt={value.displayName || 'Foto tempat'} />}
          <div className="place-preview-body">
            <div className="row">
              <strong>{value.displayName || 'Tempat terpilih'}</strong>
              {value.placeRating !== null && (
                <span className="rating-pill">
                  ★ {value.placeRating.toFixed(1)}
                  {value.placeUserRatingsTotal !== null ? ` (${value.placeUserRatingsTotal})` : ''}
                </span>
              )}
            </div>
            {value.formattedAddress && <div className="muted">{value.formattedAddress}</div>}
            <div className="row">
              {value.googleMapsUri && (
                <a className="btn sm white" href={value.googleMapsUri} target="_blank" rel="noreferrer">
                  Buka di Google Maps ↗
                </a>
              )}
              <button type="button" className="btn sm white" onClick={() => onChange(null)}>
                Hapus Pilihan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
