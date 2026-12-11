'use client';

import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABEL, hh, idr } from './lib/format';
import { Badge } from './ui';

export interface CatalogDeviceProfile {
  address: string;
  name: string;
  category: string;
  locationLabel: string;
  openHour: number;
  closeHour: number;
  regularPrice: string;
  primePrice: string;
  online: boolean;
  hdmiConnected: boolean;
  availableSlotsSummary: { regularAvailable: number; primeAvailable: number };
  googlePlaceId: string | null;
  formattedAddress: string | null;
  googleMapsUri: string | null;
  placeRating: number | null;
  placeUserRatingsTotal: number | null;
  placePhotoUrls: string[];
  placeOpeningHours: string[];
}

/** Modal detail profil tempat usaha dari Google Maps + info STB untuk pengiklan. */
export function VenueProfileModal({
  device,
  selected,
  onToggleSelect,
  onClose,
}: {
  device: CatalogDeviceProfile | null;
  selected: boolean;
  onToggleSelect: (address: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [photoIdx, setPhotoIdx] = useState(0);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (device) {
      setPhotoIdx(0);
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [device]);

  const photos = device?.placePhotoUrls ?? [];
  const activePhoto = photos[photoIdx] ?? photos[0] ?? null;

  return (
    <dialog
      ref={dialogRef}
      className="venue-dialog"
      aria-labelledby="venue-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      {device && (
        <div className="venue-dialog-inner stack">
          <div className="row between">
            <div>
              <h2 id="venue-modal-title" className="modal-title">
                {device.name}
              </h2>
              <div className="row">
                <span className="muted">{CATEGORY_LABEL[device.category] ?? device.category}</span>
                <Badge kind={device.online ? 'ok' : 'err'}>{device.online ? 'Online' : 'Offline'}</Badge>
                <Badge kind={device.hdmiConnected ? 'ok' : 'err'}>{device.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge>
                {device.placeRating !== null && (
                  <span className="rating-pill">
                    ★ {device.placeRating.toFixed(1)}
                    {device.placeUserRatingsTotal !== null ? ` (${device.placeUserRatingsTotal} ulasan)` : ''}
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="btn sm white" aria-label="Tutup" onClick={onClose}>
              Tutup
            </button>
          </div>

          {activePhoto ? (
            <div className="venue-gallery stack">
              <img className="venue-hero-img" src={activePhoto} alt={`Foto ${device.name}`} />
              {photos.length > 1 && (
                <div className="venue-thumbs">
                  {photos.map((url, idx) => (
                    <button
                      key={url}
                      type="button"
                      className={`venue-thumb-btn ${idx === photoIdx ? 'on' : ''}`}
                      onClick={() => setPhotoIdx(idx)}
                      aria-label={`Foto ${idx + 1}`}
                    >
                      <img src={url} alt={`${device.name} ${idx + 1}`} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="state muted">Belum ada foto tempat usaha.</div>
          )}

          <div className="card y stack">
            <div>
              <b>Alamat:</b> {device.formattedAddress || device.locationLabel || '-'}
            </div>
            {device.googleMapsUri && (
              <div>
                <a className="btn sm white" href={device.googleMapsUri} target="_blank" rel="noreferrer">
                  Buka di Google Maps ↗
                </a>
              </div>
            )}
          </div>

          <div className="kv-grid">
            <div className="kv-item">
              <span className="kv-label">Jam Tayang STB</span>
              <span className="kv-val"><span className="nowrap">{hh(device.openHour)} - {hh(device.closeHour)}</span></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Sisa Slot Hari Ini</span>
              <span className="kv-val">Reg {device.availableSlotsSummary.regularAvailable} · Prime {device.availableSlotsSummary.primeAvailable}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Tarif Reguler</span>
              <span className="kv-val"><span className="nowrap">{idr(device.regularPrice)}</span><span className="cell-sub">/ tayang</span></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Tarif Prime</span>
              <span className="kv-val"><span className="nowrap">{idr(device.primePrice)}</span><span className="cell-sub">/ tayang</span></span>
            </div>
          </div>

          {device.placeOpeningHours.length > 0 && (
            <div className="card stack">
              <h3 className="modal-title">Jam Buka (Google Maps)</h3>
              <ul className="hours-list">
                {device.placeOpeningHours.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="row between">
            <button
              type="button"
              className={`btn ${selected ? 'white' : ''}`}
              onClick={() => {
                onToggleSelect(device.address);
                onClose();
              }}
            >
              {selected ? 'Batal Pilih Layar Ini' : 'Pilih Layar Ini'}
            </button>
            <button type="button" className="btn white" onClick={onClose}>
              Tutup
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
