'use client';

import { useState } from 'react';
import { api } from './lib/api';
import { errMsg } from './lib/chain';

const MAX_MB = 4;
const ALLOWED = new Set(['image/jpeg', 'image/png']);

/** Upload foto tempat usaha oleh host (maks 4 foto, JPG/PNG <= 4 MB per foto). */
export function VenuePhotoUploader({
  photos,
  onChange,
  max = 4,
  id = 'venue-photos',
}: {
  photos: string[];
  onChange: (next: string[]) => void;
  max?: number;
  id?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setErr('');
    const remain = max - photos.length;
    if (remain <= 0) return setErr(`Maksimal ${max} foto tempat.`);
    const files = Array.from(list).slice(0, remain);
    if (list.length > remain) setErr(`Hanya ${remain} foto pertama yang diunggah (maks ${max} foto).`);

    setBusy(true);
    const next = [...photos];
    try {
      for (const file of files) {
        if (!ALLOWED.has(file.type)) {
          setErr('Format foto harus JPG atau PNG.');
          continue;
        }
        if (file.size > MAX_MB * 1024 * 1024) {
          setErr(`Ukuran ${file.name} melebihi ${MAX_MB} MB.`);
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        const res = await api<{ url: string }>('/devices/photos', { form });
        if (!next.includes(res.url)) next.push(res.url);
      }
      onChange(next);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="field stack">
      <div>
        <label htmlFor={id}>Foto Tempat Usaha (opsional, maks {max} foto)</label>
        <span className="help">Format JPG atau PNG (maks {MAX_MB} MB per foto). Foto pertama tampil di daftar katalog pengiklan.</span>
      </div>

      {photos.length > 0 && (
        <div className="venue-upload-grid">
          {photos.map((url, idx) => (
            <div key={url} className="venue-upload-item">
              <img src={url} alt={`Foto tempat ${idx + 1}`} />
              {idx === 0 && <span className="venue-upload-badge">Utama</span>}
              <button
                type="button"
                className="btn sm white"
                onClick={() => onChange(photos.filter((u) => u !== url))}
              >
                Hapus
              </button>
            </div>
          ))}
        </div>
      )}

      {photos.length < max && (
        <input
          id={id}
          type="file"
          multiple
          accept="image/jpeg,image/png"
          disabled={busy}
          onChange={(e) => {
            const files = e.target.files;
            void onFiles(files).finally(() => {
              e.target.value = '';
            });
          }}
        />
      )}
      {busy && <span className="help">Mengunggah foto tempat...</span>}
      {err && <div className="alert" role="alert">{err}</div>}
    </div>
  );
}
