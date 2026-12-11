'use client';

import { useEffect, useState } from 'react';
import { isAddress } from 'viem';
import { StbPairingScene } from '../Illustrations';
import { PlacePicker, type SelectedPlace } from '../PlacePicker';
import { SchedulePicker } from '../SchedulePicker';
import { VenuePhotoUploader } from '../VenuePhotoUploader';
import { api } from '../lib/api';
import { errMsg } from '../lib/chain';
import { CATEGORY_LABEL, countdown, fmtTime, formatHourRanges, hh, idr, toIdr } from '../lib/format';
import { ActionButton, Async, Badge, Hash, NeedUser, Tx, useAsync, useNow, Steps } from '../ui';

interface HostDevice {
  address: string;
  name: string;
  category: string;
  locationLabel: string;
  timezone: string;
  openHour: number;
  closeHour: number;
  primeHours: number[];
  regularPrice: string;
  primePrice: string;
  maxSlotsPerHour: number;
  status: string;
  hdmiConnected: boolean;
  online: boolean;
  lastHeartbeatAt: string | null;
  edidLabel: string | null;
  edidHash: string | null;
  wifiSsid: string | null;
  wifiBssidHash: string | null;
  anomalyFlag: boolean;
  registeredOnchain: boolean;
  lastSeq: string;
  pendingHostAddress: string | null;
  googlePlaceId: string | null;
  formattedAddress: string | null;
  googleMapsUri: string | null;
  placeRating: number | null;
  placeUserRatingsTotal: number | null;
  placePhotoUrls: string[];
  placeOpeningHours: string[];
}
interface Payout {
  id: string;
  payoutIdOnchain: string;
  campaignId: string;
  deviceAddress: string;
  venueName: string;
  plays: number;
  amountIdr: string;
  proofRoot: string;
  unlockAt: string;
  disputed: boolean;
  slashed: boolean;
  unlocked: boolean;
  txHash: string;
}
interface Withdrawal {
  id: string;
  amountIdr: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  status: 'REQUESTED' | 'PAID' | 'REJECTED';
  note: string | null;
  createdAt: string;
  processedAt: string | null;
}
interface HostData {
  devices: HostDevice[];
  summary: { totalEarnedIdr: string; pendingIdr: string; withdrawnIdr: string; availableIdr: string };
  payouts: Payout[];
  withdrawals: Withdrawal[];
}

const loadHost = () => api<HostData>('/hosts/me/devices');

// ---------------- /host ----------------
export function HostList() {
  return <NeedUser>{() => <HostListInner />}</NeedUser>;
}

function HostListInner() {
  const s = useAsync(loadHost, [], 3000);
  return (
    <div className="stack">
      <div className="row between">
        <h1>STB Saya</h1>
        <a className="btn" href="/host/pair">+ Tambah STB</a>
      </div>
      <Async
        state={s}
        isEmpty={(d) => d.devices.length === 0}
        empty={<><StbPairingScene /><p>Belum ada STB terdaftar di akun ini.</p><a className="btn" href="/host/pair">Scan QR & Daftarkan STB Pertama</a></>}
      >
        {(d) => (
          <>
            <div className="card y row between">
              <span><b>{d.devices.filter((x) => x.online).length}</b> STB online</span>
              <a href="/host/earnings">Saldo bisa ditarik: <b className="num">{idr(d.summary.availableIdr)}</b></a>
            </div>
            <div className="grid">
              {d.devices.map((dev) => <DeviceCard key={dev.address} d={dev} reload={s.reload} />)}
            </div>
          </>
        )}
      </Async>
    </div>
  );
}

function DeviceCard({ d, reload }: { d: HostDevice; reload: () => void }) {
  const [edit, setEdit] = useState(false);
  const prime = formatHourRanges(d.primeHours);
  const primeRanges = prime === '-' ? [] : prime.split(', ');
  const addr = d.formattedAddress || d.locationLabel || '-';
  return (
    <div className={`card device-card ${edit ? 'card-wide' : ''}`}>
      <div className="device-head">
        <h3>{d.name}</h3>
        <Badge kind={d.status === 'ACTIVE' ? 'ok' : 'warn'}>{d.status}</Badge>
      </div>

      <div className="cell-stack">
        <div className="venue-meta">
          <Badge kind="info" plain>{CATEGORY_LABEL[d.category] ?? d.category}</Badge>
          {d.placeRating !== null && (
            <span className="rating-pill">
              ★ {d.placeRating.toFixed(1)}
              {d.placeUserRatingsTotal !== null ? ` (${d.placeUserRatingsTotal})` : ''}
            </span>
          )}
          {d.googleMapsUri && (
            <a href={d.googleMapsUri} target="_blank" rel="noreferrer">Google Maps ↗</a>
          )}
        </div>
        <div className="addr-clamp" title={addr}>{addr}</div>
      </div>

      {d.placePhotoUrls.length > 0 && (
        <div className="host-photos">
          {d.placePhotoUrls.map((url, idx) => (
            <img key={url} src={url} alt={`${d.name} ${idx + 1}`} loading="lazy" />
          ))}
        </div>
      )}

      <div className="row">
        <Badge kind={d.online ? 'ok' : 'err'}>{d.online ? 'Online' : 'Offline'}</Badge>
        <Badge kind={d.hdmiConnected ? 'ok' : 'err'}>{d.hdmiConnected ? 'HDMI Aktif' : 'HDMI Putus'}</Badge>
        {d.anomalyFlag && <Badge kind="err">Lokasi Berubah</Badge>}
        {!d.registeredOnchain && <Badge kind="warn">Menunggu Aktif</Badge>}
      </div>

      <div className="kv-grid">
        <div className="kv-item">
          <span className="kv-label">Jam Buka</span>
          <span className="kv-val"><span className="nowrap">{hh(d.openHour)} - {hh(d.closeHour)}</span></span>
        </div>
        <div className="kv-item">
          <span className="kv-label">Prime Time</span>
          <span className="kv-val">
            {primeRanges.length > 0
              ? primeRanges.map((r, i) => (
                  <span key={r} className="nowrap">{r}{i < primeRanges.length - 1 ? ',' : ''}</span>
                ))
              : '-'}
          </span>
        </div>
        <div className="kv-item">
          <span className="kv-label">Tarif Reguler</span>
          <span className="kv-val"><span className="nowrap">{idr(d.regularPrice)}</span><span className="cell-sub">/ tayang</span></span>
        </div>
        <div className="kv-item">
          <span className="kv-label">Tarif Prime</span>
          <span className="kv-val"><span className="nowrap">{idr(d.primePrice)}</span><span className="cell-sub">/ tayang</span></span>
        </div>
        <div className="kv-item">
          <span className="kv-label">Kuota</span>
          <span className="kv-val">{d.maxSlotsPerHour} slot / jam</span>
        </div>
        <div className="kv-item">
          <span className="kv-label">Terakhir Aktif</span>
          <span className="kv-val">{fmtTime(d.lastHeartbeatAt)}</span>
        </div>
      </div>

      <div className="device-tech">
        <span>ID <Hash v={d.address} /></span>
        <span>TV: {d.edidLabel ?? '-'}</span>
        <span>WiFi: {d.wifiSsid ?? '-'}</span>
      </div>

      <div className="card-actions">
        {d.registeredOnchain && (
          <ActionButton
            className={d.status === 'ACTIVE' ? 'red sm' : 'green sm'}
            label={d.status === 'ACTIVE' ? 'Jeda STB' : 'Aktifkan STB'}
            run={() => api(`/devices/${d.address}`, { method: 'PATCH', body: { status: d.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' } })}
            onDone={reload}
          />
        )}
        <button type="button" className="btn sm white" aria-expanded={edit} onClick={() => setEdit(!edit)}>
          {edit ? 'Tutup Editor' : 'Edit Profil & Tarif'}
        </button>
      </div>
      {edit && <EditDevice d={d} onCancel={() => setEdit(false)} onDone={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function EditDevice({ d, onCancel, onDone }: { d: HostDevice; onCancel: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    name: d.name,
    locationLabel: d.locationLabel,
    openHour: d.openHour,
    closeHour: d.closeHour,
    primeHours: d.primeHours,
    regular: d.regularPrice,
    prime: d.primePrice,
    maxSlotsPerHour: d.maxSlotsPerHour,
  });
  const [place, setPlace] = useState<SelectedPlace | null>(() =>
    d.googlePlaceId
      ? {
          googlePlaceId: d.googlePlaceId,
          displayName: d.name,
          formattedAddress: d.formattedAddress ?? '',
          locationLabel: d.locationLabel,
          googleMapsUri: d.googleMapsUri,
          placeRating: d.placeRating,
          placeUserRatingsTotal: d.placeUserRatingsTotal,
          previewPhotoUrl: d.placePhotoUrls[0] ?? null,
        }
      : null,
  );
  const [photos, setPhotos] = useState<string[]>(() => d.placePhotoUrls.filter((u) => u.startsWith('https://')));
  const [photosDirty, setPhotosDirty] = useState(false);
  const nextPlaceId = place?.googlePlaceId ?? null;
  const placeChanged = nextPlaceId !== (d.googlePlaceId ?? null);

  const regIdr = toIdr(f.regular);
  const primeIdr = toIdr(f.prime);
  const nameErr = f.name.trim().length < 3 ? 'Nama tempat usaha minimal 3 karakter.' : '';
  const priceErr = regIdr <= 0n ? 'Tarif reguler harus lebih dari Rp 0.' : primeIdr < regIdr ? 'Tarif prime harus lebih besar atau sama dengan tarif reguler.' : '';
  const formValid = !nameErr && !priceErr && f.closeHour > f.openHour;

  return (
    <div className="card y stack">
      <PlacePicker
        id={`ep-gmaps-${d.address}`}
        value={place}
        onChange={(p) => {
          setPlace(p);
          if (p) {
            setF((prev) => ({
              ...prev,
              name: prev.name.trim() ? prev.name : p.displayName,
              locationLabel: p.locationLabel || prev.locationLabel,
            }));
          }
        }}
      />
      <VenuePhotoUploader
        id={`ep-photos-${d.address}`}
        photos={photos}
        onChange={(next) => {
          setPhotos(next);
          setPhotosDirty(true);
        }}
      />
      <div className="form-row">
        <div className="field"><label htmlFor={`en-${d.address}`}>Nama Tempat</label><input id={`en-${d.address}`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor={`el-${d.address}`}>Kecamatan & Kota</label><input id={`el-${d.address}`} value={f.locationLabel} onChange={(e) => setF({ ...f, locationLabel: e.target.value })} /></div>
      </div>
      <SchedulePicker
        idPrefix={`edit-${d.address}`}
        value={{ openHour: f.openHour, closeHour: f.closeHour, primeHours: f.primeHours, maxSlotsPerHour: f.maxSlotsPerHour }}
        onChange={(s) => setF({ ...f, ...s })}
      />
      <div className="form-row">
        <div className="field">
          <label htmlFor={`er-${d.address}`}>Tarif reguler / tayang (Rp)</label>
          <input id={`er-${d.address}`} className="num" inputMode="numeric" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} />
          <span className="help num">= {idr(regIdr)} / tayang</span>
        </div>
        <div className="field">
          <label htmlFor={`epr-${d.address}`}>Tarif prime / tayang (Rp)</label>
          <input id={`epr-${d.address}`} className="num" inputMode="numeric" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} />
          <span className="help num">= {idr(primeIdr)} / tayang</span>
        </div>
      </div>
      {(nameErr || priceErr) && <div className="alert" role="alert">{nameErr || priceErr}</div>}
      <div className="row">
        <ActionButton
          label="Simpan Perubahan"
          disabled={!formValid}
          run={() =>
            api(`/devices/${d.address}`, {
              method: 'PATCH',
              body: {
                name: f.name.trim(),
                locationLabel: f.locationLabel.trim(),
                openHour: f.openHour,
                closeHour: f.closeHour,
                maxSlotsPerHour: f.maxSlotsPerHour,
                primeHours: f.primeHours,
                regularPrice: regIdr.toString(),
                primePrice: primeIdr.toString(),
                ...(placeChanged ? { googlePlaceId: nextPlaceId, ...(place?.sessionToken ? { placeSessionToken: place.sessionToken } : {}) } : {}),
                ...(photosDirty ? { venuePhotoUrls: photos } : {}),
              },
            })
          }
          onDone={onDone}
        />
        <button type="button" className="btn white" onClick={onCancel}>Batal</button>
      </div>
    </div>
  );
}

// ---------------- /host/pair ----------------
export function HostPair() {
  return <NeedUser>{() => <PairWizard />}</NeedUser>;
}

interface PairStatus {
  registered: boolean;
  hostAddress: string | null;
  registryAddress: string;
  signature: string | null;
  edidHash: string | null;
  wifiBssidHash: string | null;
}

/** QR STB: JSON {"device","code"} atau URL ?device=&code=. */
function parseQr(text: string) {
  try {
    const j = JSON.parse(text);
    return { device: String(j.device ?? ''), code: String(j.code ?? '') };
  } catch {
    try {
      const u = new URL(text);
      return { device: u.searchParams.get('device') ?? '', code: u.searchParams.get('code') ?? '' };
    } catch {
      return null;
    }
  }
}

function PairWizard() {
  const [step, setStep] = useState(1);
  const [device, setDevice] = useState('');
  const [code, setCode] = useState('');
  const [qr, setQr] = useState('');
  const [f, setF] = useState({
    name: '',
    category: 'COFFEESHOP',
    locationLabel: '',
    timezone: 'Asia/Jakarta',
    openHour: 9,
    closeHour: 22,
    primeHours: [11, 12, 13, 17, 18, 19, 20],
    regular: '500',
    prime: '1000',
    maxSlotsPerHour: 12,
  });
  const [place, setPlace] = useState<SelectedPlace | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState<PairStatus | null>(null);
  const [pollStart, setPollStart] = useState(0);
  const now = useNow(1000);

  // Langkah 3: polling pairing-status tiap 2 detik sampai terdaftar (server mendaftarkan box), timeout 180 detik.
  const polling = step === 3 && !status?.registered && now - pollStart < 180_000;
  useEffect(() => {
    if (step !== 3 || !polling) return;
    const id = setInterval(() => api<PairStatus>(`/devices/${device}/pairing-status`).then(setStatus).catch(() => {}), 2000);
    return () => clearInterval(id);
  }, [step, polling, device]);

  const codeOk = /^[A-Z0-9]{6}$/.test(code);
  const devOk = isAddress(device, { strict: false });
  const regIdr = toIdr(f.regular);
  const primeIdr = toIdr(f.prime);
  const step2Err =
    f.name.trim().length < 3
      ? 'Nama tempat usaha minimal 3 karakter.'
      : regIdr <= 0n
        ? 'Tarif reguler harus lebih dari Rp 0.'
        : primeIdr < regIdr
          ? 'Tarif prime harus lebih besar atau sama dengan tarif reguler.'
          : '';
  const step2Ok = !step2Err && f.closeHour > f.openHour;

  return (
    <div className="stack">
      <h1>Pasang STB</h1>
      <Steps step={status?.registered ? 4 : step} labels={['Scan QR STB', 'Profil Tempat Usaha', 'Hubungkan STB']} />

      {step === 1 && (
        <div className="card stack">
          <div className="pair-hero">
            <StbPairingScene />
            <p className="muted">Scan QR di layar TV lalu tempel hasilnya di sini, atau isi kode dan ID STB secara manual.</p>
          </div>
          <div className="field">
            <label htmlFor="qr">Hasil scan QR</label>
            <input id="qr" className="mono" autoComplete="off" spellCheck={false} value={qr} placeholder="Tempel teks atau tautan QR di sini" onChange={(e) => {
              setQr(e.target.value);
              const p = parseQr(e.target.value);
              if (p) { setDevice(p.device); setCode(p.code.toUpperCase()); }
            }} />
          </div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="code">Kode pairing (6 karakter)</label>
              <input id="code" className="mono" autoComplete="off" spellCheck={false} placeholder="contoh: A1B2C3" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
            </div>
            <div className="field wide">
              <label htmlFor="dev">ID STB (di layar TV)</label>
              <input id="dev" className="mono" autoComplete="off" spellCheck={false} placeholder="contoh: 0x1234...abcd" value={device} onChange={(e) => setDevice(e.target.value.trim())} />
            </div>
          </div>
          {code && !codeOk && <div className="alert" role="alert">Kode pairing harus 6 karakter huruf atau angka.</div>}
          {!devOk && device && <div className="alert" role="alert">ID STB tidak valid.</div>}
          <div><button type="button" className="btn" disabled={!devOk || !codeOk} onClick={() => setStep(2)}>Lanjut</button></div>
        </div>
      )}

      {step === 2 && (
        <div className="card stack">
          <PlacePicker
            value={place}
            onChange={(p) => {
              setPlace(p);
              if (p) {
                setF((prev) => ({
                  ...prev,
                  name: prev.name.trim() ? prev.name : p.displayName,
                  locationLabel: p.locationLabel || prev.locationLabel,
                }));
              }
            }}
          />
          <div className="field">
            <label htmlFor="n">Nama Tempat Usaha</label>
            <input id="n" placeholder="contoh: Kopi Kenangan Tebet" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <VenuePhotoUploader id="pair-photos" photos={photos} onChange={setPhotos} />
          <div className="form-row">
            <div className="field"><label htmlFor="cat">Kategori</label>
              <select id="cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="tz">Zona Waktu</label>
              <select id="tz" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
                <option value="Asia/Jakarta">WIB · Asia/Jakarta</option>
                <option value="Asia/Makassar">WITA · Asia/Makassar</option>
                <option value="Asia/Jayapura">WIT · Asia/Jayapura</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="loc">Lokasi / Kecamatan & Kota</label>
            <input id="loc" placeholder="contoh: Tebet, Jakarta Selatan" value={f.locationLabel} onChange={(e) => setF({ ...f, locationLabel: e.target.value })} />
          </div>
          <SchedulePicker
            idPrefix="pair"
            value={{ openHour: f.openHour, closeHour: f.closeHour, primeHours: f.primeHours, maxSlotsPerHour: f.maxSlotsPerHour }}
            onChange={(s) => setF({ ...f, ...s })}
          />
          <div className="form-row">
            <div className="field">
              <label htmlFor="rp">Tarif reguler / tayang (Rp)</label>
              <input id="rp" className="num" inputMode="numeric" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} />
              <span className="help num">= {idr(regIdr)} / tayang</span>
            </div>
            <div className="field">
              <label htmlFor="pp">Tarif prime / tayang (Rp)</label>
              <input id="pp" className="num" inputMode="numeric" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} />
              <span className="help num">= {idr(primeIdr)} / tayang</span>
            </div>
          </div>
          {step2Err && f.name.length > 0 && <div className="alert" role="alert">{step2Err}</div>}
          {err && <div className="alert" role="alert">{err}</div>}
          <div className="row">
            <button type="button" className="btn white" onClick={() => setStep(1)}>Kembali</button>
            <button
              type="button"
              className="btn"
              disabled={!step2Ok}
              onClick={async () => {
                setErr('');
                try {
                  await api(`/devices/${device.toLowerCase()}/pairing-init`, {
                    body: {
                      pairingCode: code,
                      name: f.name.trim(),
                      category: f.category,
                      locationLabel: f.locationLabel.trim(),
                      openHour: f.openHour,
                      closeHour: f.closeHour,
                      primeHours: f.primeHours.filter((h) => h >= f.openHour && h < f.closeHour),
                      regularPrice: regIdr.toString(),
                      primePrice: primeIdr.toString(),
                      timezone: f.timezone,
                      maxSlotsPerHour: f.maxSlotsPerHour,
                      ...(place ? { googlePlaceId: place.googlePlaceId, ...(place.sessionToken ? { placeSessionToken: place.sessionToken } : {}) } : {}),
                      venuePhotoUrls: photos,
                    },
                  });
                  setDevice(device.toLowerCase());
                  setStatus(null);
                  setPollStart(Date.now());
                  setStep(3);
                } catch (e) {
                  setErr(errMsg(e));
                }
              }}
            >
              Lanjut & Hubungkan STB
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="card stack">
          {status?.registered ? (
            <div className="ok-msg">
              STB berhasil terdaftar. <a className="btn sm white" href="/host">Lihat Daftar STB</a>
            </div>
          ) : (
            <>
              <p>
                <b>{status?.signature ? 'STB terhubung. Mendaftarkan...' : 'Menunggu STB terhubung...'}</b> Biarkan STB menyala dan terhubung ke internet. Pendaftaran berjalan otomatis.
              </p>
              {status?.signature && (
                <div className="scroll"><table><tbody>
                  <tr><th>ID STB</th><td className="mono">{device}</td></tr>
                  <tr><th>Identitas TV</th><td><Hash v={status.edidHash} /></td></tr>
                  <tr><th>Identitas WiFi</th><td><Hash v={status.wifiBssidHash} /></td></tr>
                  <tr><th>Jam Buka</th><td className="num nowrap">{hh(f.openHour)} - {hh(f.closeHour)}</td></tr>
                </tbody></table></div>
              )}
              {!polling && <button type="button" className="btn" onClick={() => setPollStart(Date.now())}>Cek Lagi</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------- /host/earnings ----------------
export function HostEarnings() {
  return <NeedUser>{() => <Earnings />}</NeedUser>;
}

const W_STATUS: Record<Withdrawal['status'], [string, 'ok' | 'warn' | 'err']> = {
  REQUESTED: ['Diproses', 'warn'],
  PAID: ['Sudah Ditransfer', 'ok'],
  REJECTED: ['Ditolak', 'err'],
};

function Earnings() {
  const s = useAsync(loadHost, [], 5000);
  const now = useNow(1000);
  return (
    <div className="stack">
      <h1>Penghasilan</h1>
      <Async state={s}>
        {(d) => (
          <>
            <div className="grid">
              <div className="card">
                <div className="muted">Saldo Bisa Ditarik</div>
                <div className="big">{idr(d.summary.availableIdr)}</div>
              </div>
              <div className="card">
                <div className="muted">Masa Tunggu</div>
                <div className="big">{idr(d.summary.pendingIdr)}</div>
                <span className="stat-sub">Masuk saldo setelah verifikasi selesai.</span>
              </div>
              <div className="card">
                <div className="muted">Total Pendapatan</div>
                <div className="big">{idr(d.summary.totalEarnedIdr)}</div>
                <span className="stat-sub num">Sudah ditarik: {idr(d.summary.withdrawnIdr)}</span>
              </div>
            </div>

            <WithdrawForm available={BigInt(d.summary.availableIdr)} onDone={s.reload} />

            {d.withdrawals.length > 0 && (
              <div className="card stack">
                <h3>Riwayat Penarikan</h3>
                <div className="scroll"><table>
                  <thead><tr><th>Tanggal</th><th>Nominal</th><th>Rekening</th><th>Status</th></tr></thead>
                  <tbody>{d.withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td>{fmtTime(w.createdAt)}</td><td className="num nowrap">{idr(w.amountIdr)}</td>
                      <td>{w.bankName} · <span className="mono">{w.accountNumber}</span> · {w.accountHolder}</td>
                      <td><Badge kind={W_STATUS[w.status][1]}>{W_STATUS[w.status][0]}</Badge>{w.note && <div className="muted">{w.note}</div>}</td>
                    </tr>))}</tbody>
                </table></div>
              </div>
            )}

            <h2>Rincian Pendapatan</h2>
            {d.payouts.length === 0 ? <div className="state">Belum ada pendapatan. Muncul setelah tayangan iklan diverifikasi.</div> : (
              <div className="scroll"><table>
                <thead><tr><th>Kampanye</th><th>STB</th><th>Tayang</th><th>Bagian Anda (80%)</th><th>Status</th><th>Bukti</th></tr></thead>
                <tbody>{d.payouts.map((p) => {
                  const unlocked = !p.disputed && !p.slashed && now >= Date.parse(p.unlockAt);
                  return (
                    <tr key={p.payoutIdOnchain}>
                      <td className="mono">#{p.campaignId}</td><td>{p.venueName}</td><td className="num">{p.plays}</td><td className="num nowrap">{idr(p.amountIdr)}</td>
                      <td>{p.slashed ? <Badge kind="err">Dibatalkan</Badge> : p.disputed ? <Badge kind="err">Dalam Sengketa</Badge> : unlocked ? <Badge kind="ok">Masuk Saldo</Badge> : <Badge kind="warn">Tunggu {countdown(Date.parse(p.unlockAt) - now)}</Badge>}</td>
                      <td><Tx hash={p.txHash} /></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            )}
          </>
        )}
      </Async>
    </div>
  );
}

function WithdrawForm({ available, onDone }: { available: bigint; onDone: () => void }) {
  const [f, setF] = useState({ amount: '', bankName: '', accountNumber: '', accountHolder: '' });
  const amount = toIdr(f.amount);
  const accOk = /^[0-9]{5,20}$/.test(f.accountNumber);
  const ok = amount >= 10_000n && amount <= available && f.bankName.trim().length > 0 && accOk && f.accountHolder.trim().length > 0;
  const amountErr =
    f.amount.trim() === ''
      ? ''
      : amount < 10_000n
        ? 'Nominal penarikan minimal Rp 10.000.'
        : amount > available
          ? `Nominal melebihi saldo tersedia (${idr(available)}).`
          : '';
  const accErr = f.accountNumber && !accOk ? 'Nomor rekening harus 5-20 digit angka.' : '';
  return (
    <div className="card stack">
      <h3>Tarik Saldo ke Rekening</h3>
      <div className="field">
        <label htmlFor="wa">Nominal (Rp, min 10.000)</label>
        <div className="input-action">
          <input id="wa" className="num" inputMode="numeric" placeholder="contoh: 50000" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          <button type="button" className="btn white" disabled={available < 10_000n} onClick={() => setF({ ...f, amount: available.toString() })}>Tarik Semua</button>
        </div>
        <span className="help num">Saldo tersedia: {idr(available)}{amount > 0n ? ` · Diajukan: ${idr(amount)}` : ''}</span>
      </div>
      <div className="form-row">
        <div className="field"><label htmlFor="wb">Bank / E-wallet</label><input id="wb" value={f.bankName} placeholder="contoh: BCA / GoPay" onChange={(e) => setF({ ...f, bankName: e.target.value })} /></div>
        <div className="field"><label htmlFor="wn">Nomor Rekening</label><input id="wn" className="num" inputMode="numeric" placeholder="5-20 digit angka" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value.replace(/[^0-9]/g, '') })} /></div>
        <div className="field"><label htmlFor="wh">Nama Pemilik</label><input id="wh" placeholder="Sesuai buku rekening" value={f.accountHolder} onChange={(e) => setF({ ...f, accountHolder: e.target.value })} /></div>
      </div>
      {(amountErr || accErr) && <div className="alert" role="alert">{amountErr || accErr}</div>}
      <ActionButton
        className="black"
        label={`Ajukan Penarikan ${amount > 0n ? idr(amount) : ''}`}
        disabled={!ok}
        run={() => api('/withdrawals', { body: { amountIdr: amount.toString(), bankName: f.bankName.trim(), accountNumber: f.accountNumber, accountHolder: f.accountHolder.trim() } })}
        onDone={() => { setF({ ...f, amount: '' }); onDone(); }}
      />
      <span className="help">Proses transfer maks. 1x24 jam kerja.</span>
    </div>
  );
}
