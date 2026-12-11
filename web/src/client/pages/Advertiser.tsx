'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { Hex } from 'viem';
import { WarungTvScene } from '../Illustrations';
import { api } from '../lib/api';
import { DEMO_MODE, errMsg } from '../lib/chain';
import { CATEGORY_LABEL, fmtTime, hh, idr, short, toIdr } from '../lib/format';
import { ActionButton, Async, Badge, Hash, NeedUser, Tx, useAsync, useUser, type User, Steps } from '../ui';
import { Logo } from '../Logo';
import { VenueProfileModal, type CatalogDeviceProfile } from '../VenueProfileModal';

interface Campaign {
  id: string;
  advertiser: string;
  title: string;
  mediaUrl: string;
  mediaHash: string;
  mediaType: 'VIDEO' | 'IMAGE';
  format: 'FULLSCREEN' | 'LBAR';
  slotTier: 'REGULAR' | 'PRIME';
  slotStartHour: number;
  slotEndHour: number;
  slotsPerHour: number;
  pricePerPlay: string;
  budget: string;
  spentAmount: string;
  endsAt: string;
  status: string;
  txHash: string | null;
  deviceAddresses?: string[];
  validPlays?: number;
}
interface Payment {
  orderId: string;
  status: string;
  midtransStatus: string | null;
  grossIdr: string;
  title: string;
  campaignId: string | null;
  txHash: string | null;
  error: string | null;
  createdAt: string;
}

const statusBadge = (s: string) =>
  s === 'ACTIVE' ? <Badge kind="ok">Aktif</Badge> : s === 'PAUSED' ? <Badge kind="warn">Dijeda</Badge> : s === 'REJECTED' ? <Badge kind="err">Ditolak</Badge> : <Badge kind="">Selesai</Badge>;

export const PAY_STATUS: Record<string, [string, 'ok' | 'warn' | 'err' | 'info' | '']> = {
  PENDING: ['Menunggu pembayaran', 'warn'],
  PAID: ['Lunas, mengaktifkan...', 'info'],
  SUBMITTING: ['Lunas, mengaktifkan...', 'info'],
  ACTIVE: ['Aktif', 'ok'],
  FAILED_ONCHAIN: ['Lunas, aktivasi tertunda', 'err'],
  NEEDS_REFUND: ['Slot penuh, menunggu refund', 'err'],
  EXPIRED: ['Kedaluwarsa / dibatalkan', ''],
};

const remaining = (c: Campaign) => BigInt(c.budget) - BigInt(c.spentAmount ?? '0');

// ---------------- /advertiser ----------------
export function AdvertiserList() {
  return <NeedUser>{(u) => <ListInner u={u} />}</NeedUser>;
}

function ListInner({ u }: { u: User }) {
  const order = useSearchParams().get('order');
  const s = useAsync(() => api<{ campaigns: Campaign[] }>(`/campaigns?advertiser=${u.account}`).then((r) => r.campaigns), [u.account], 5000);
  const pays = useAsync(() => api<{ payments: Payment[] }>('/payments').then((r) => r.payments.filter((p) => p.status !== 'ACTIVE')), [], 10000);

  return (
    <div className="stack">
      <div className="row between">
        <h1>Kampanye Saya</h1>
        <a className="btn" href="/advertiser/new">+ Buat Kampanye</a>
      </div>
      {order && <OrderTracker orderId={order} onActive={s.reload} />}
      {pays.data && pays.data.length > 0 && (
        <div className="card scroll">
          <h3>Pembayaran</h3>
          <table>
            <thead><tr><th>Order</th><th>Kampanye</th><th>Nominal</th><th>Status</th></tr></thead>
            <tbody>{pays.data.map((p) => (
              <tr key={p.orderId}>
                <td className="mono">{p.orderId}<br /><span className="muted">{fmtTime(p.createdAt)}</span></td>
                <td>{p.title}</td>
                <td className="mono">{idr(p.grossIdr)}</td>
                <td><Badge kind={PAY_STATUS[p.status]?.[1] ?? ''}>{PAY_STATUS[p.status]?.[0] ?? p.status}</Badge></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      <Async state={s} isEmpty={(d) => d.length === 0} empty={<><WarungTvScene /><p>Belum ada kampanye.</p><a className="btn" href="/advertiser/new">Buat Kampanye Pertama</a></>}>
        {(rows) => (
          <>
            <div className="grid">
              <div className="card y"><div className="muted">Kampanye Aktif</div><div className="big mono">{rows.filter((c) => c.status === 'ACTIVE').length}</div></div>
              <div className="card g"><div className="muted">Total Tayang Valid</div><div className="big mono">{rows.reduce((t, c) => t + (c.validPlays ?? 0), 0)}</div></div>
              <div className="card b"><div className="muted">Total Sisa Anggaran</div><div className="big mono">{idr(rows.reduce((t, c) => t + remaining(c), 0n))}</div></div>
            </div>
            <div className="scroll"><table>
              <thead><tr><th>ID & Materi</th><th>Target & Slot</th><th>Tayang Valid</th><th>Sisa / Anggaran</th><th>Status</th><th>Aksi</th></tr></thead>
              <tbody>{rows.map((c) => {
                const pct = Number((remaining(c) * 100n) / (BigInt(c.budget) || 1n));
                return (
                  <tr key={c.id}>
                    <td><b>#{c.id}</b> {c.title}<br /><Badge kind="info">{c.format === 'LBAR' ? 'Letter-L' : 'Fullscreen 15d'}</Badge></td>
                    <td>{c.deviceAddresses?.length ?? 0} layar · {c.slotTier === 'PRIME' ? 'Prime Time' : 'Reguler'}<br /><span className="mono">{hh(c.slotStartHour)} - {hh(c.slotEndHour)} · {c.slotsPerHour} slot/jam</span></td>
                    <td className="mono">{c.validPlays ?? 0}</td>
                    <td><div className="progress"><div style={{ width: `${pct}%` }} /></div><span className="mono">{idr(remaining(c))} / {idr(c.budget)}</span></td>
                    <td>{statusBadge(c.status)}</td>
                    <td><a className="btn sm white" href={`/advertiser/campaigns/${c.id}`}>Detail & Bukti</a></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </>
        )}
      </Async>
    </div>
  );
}

/** Setelah kembali dari Midtrans: cek status order sampai kampanye aktif. */
function OrderTracker({ orderId, onActive }: { orderId: string; onActive: () => void }) {
  const st = useAsync(() => api<Payment>(`/payments/${encodeURIComponent(orderId)}`), [orderId], 4000);
  const p = st.data;
  useEffect(() => {
    if (p?.status === 'ACTIVE') onActive();
  }, [p?.status, onActive]);
  if (!p) return <div className="card">{st.error ? `Gagal cek order: ${errMsg(st.error)}` : 'Mengecek pembayaran...'}</div>;
  const [label, kind] = PAY_STATUS[p.status] ?? [p.status, ''];
  return (
    <div className={`card ${kind === 'ok' ? 'g' : kind === 'err' ? 'r' : 'y'} row between`}>
      <span>
        Order <span className="mono">{p.orderId}</span> · {p.title} · {idr(p.grossIdr)}
      </span>
      <span className="row">
        <Badge kind={kind}>{label}</Badge>
        {p.campaignId && <a className="btn sm white" href={`/advertiser/campaigns/${p.campaignId}`}>Lihat Kampanye #{p.campaignId}</a>}
      </span>
    </div>
  );
}

// ---------------- /advertiser/new ----------------
type CatalogDevice = CatalogDeviceProfile;
interface HourSlot { hour: number; isOpen: boolean; tier: 'REGULAR' | 'PRIME'; pricePerPlay: string; availableSlots: number; maxSlots: number }
interface Media { cid: string; mediaUrl: string; previewUrl: string; mediaHash: Hex; mediaType: 'VIDEO' | 'IMAGE'; sizeBytes: number }

export function AdvertiserNew() {
  return <NeedUser>{() => <Wizard />}</NeedUser>;
}

function Wizard() {
  const [step, setStep] = useState(1);
  const [filter, setFilter] = useState({ search: '', category: '', openAt: '', liveOnly: false });
  const [selected, setSelected] = useState<string[]>([]);
  const [profileDev, setProfileDev] = useState<CatalogDevice | null>(null);
  const [tier, setTier] = useState<'REGULAR' | 'PRIME'>('REGULAR');
  const [range, setRange] = useState<[number, number] | null>(null);
  const [slotsPerHour, setSlotsPerHour] = useState(1);
  const [media, setMedia] = useState<Media | null>(null);
  const [format, setFormat] = useState<'FULLSCREEN' | 'LBAR'>('FULLSCREEN');
  const [title, setTitle] = useState('');
  const [budget, setBudget] = useState('50000');
  const [endsAt, setEndsAt] = useState(() => toLocalInput(Date.now() + 3600_000));

  const q = new URLSearchParams({ status: 'ACTIVE' });
  if (filter.search) q.set('search', filter.search);
  if (filter.category) q.set('category', filter.category);
  if (filter.openAt !== '') q.set('openAt', filter.openAt);
  const devices = useAsync(() => api<{ devices: CatalogDevice[] }>(`/devices?${q}`), [q.toString()]);
  const slots = useAsync(
    () => Promise.all(selected.map((a) => api<{ hours: HourSlot[] }>(`/devices/${a}/slots`).then((r) => r.hours))),
    [selected.join(',')],
  );

  // Irisan jam buka seluruh layar terpilih: tier harus sama, sisa kuota = minimum, tarif = maksimum.
  const merged = useMemo(() => {
    if (!slots.data || slots.data.length === 0) return [];
    return Array.from({ length: 24 }, (_, h) => {
      const hs = slots.data!.map((d) => d[h]);
      return {
        hour: h,
        isOpen: hs.every((x) => x.isOpen),
        tier: hs.every((x) => x.tier === 'PRIME') ? 'PRIME' : hs.every((x) => x.tier === 'REGULAR') ? 'REGULAR' : 'MIXED',
        available: Math.min(...hs.map((x) => x.availableSlots)),
        max: Math.min(...hs.map((x) => x.maxSlots)),
        price: hs.reduce((m, x) => (BigInt(x.pricePerPlay) > m ? BigInt(x.pricePerPlay) : m), 0n),
        priceMismatch: new Set(hs.map((x) => x.pricePerPlay)).size > 1,
      };
    });
  }, [slots.data]);
  const inRange = range ? merged.filter((m) => m.hour >= range[0] && m.hour <= range[1]) : [];
  const rangeOk = inRange.length > 0 && inRange.every((m) => m.isOpen && m.tier === tier && m.available > 0);
  const maxBuy = rangeOk ? Math.min(...inRange.map((m) => m.available)) : 0;
  const pricePerPlay = rangeOk ? inRange.reduce((m, x) => (x.price > m ? x.price : m), 0n) : 0n;
  const priceMismatch = inRange.some((m) => m.priceMismatch);

  const pickHour = (h: number) => {
    const m = merged[h];
    if (!m?.isOpen || m.tier !== tier) return;
    if (!range || range[0] !== range[1] || h < range[0]) setRange([h, h]);
    else setRange([range[0], h]);
  };

  const toggleDevice = (address: string, checked?: boolean) => {
    setRange(null);
    setSelected((prev) => {
      const nextOn = checked ?? !prev.includes(address);
      if (nextOn) return prev.includes(address) ? prev : [...prev, address];
      return prev.filter((a) => a !== address);
    });
  };

  const budgetIdr = toIdr(budget);
  const endsAtMs = new Date(endsAt).getTime();
  const step3Ok = rangeOk && media && budgetIdr >= 10_000n && budgetIdr >= pricePerPlay && pricePerPlay > 0n && endsAtMs > Date.now() + 10 * 60_000 && title.trim();

  /** Simpan draft + buat order Midtrans, lalu pindah ke halaman pembayaran Snap (sandbox). */
  async function payAndCreate() {
    const r = await api<{ orderId: string; redirectUrl: string }>('/campaigns', {
      body: {
        title: title.trim(),
        mediaCid: media!.cid,
        mediaUrl: media!.mediaUrl,
        mediaHash: media!.mediaHash,
        mediaType: media!.mediaType,
        format,
        durationSec: 15,
        slotTier: tier,
        slotStartHour: range![0],
        slotEndHour: range![1],
        slotsPerHour,
        pricePerPlay: pricePerPlay.toString(),
        budget: budgetIdr.toString(),
        endsAt: new Date(endsAtMs).toISOString(),
        deviceAddresses: selected,
      },
    });
    window.location.href = r.redirectUrl;
  }

  return (
    <div className="stack">
      <h1>Buat Kampanye</h1>
      <Steps step={step} labels={['Pilih Layar & Slot Jam', 'Upload Media & Format', 'Anggaran & Pembayaran']} />

      {step === 1 && (
        <>
          <div className="card form-row">
            <div className="field" style={{ flex: 2 }}><label htmlFor="s">Cari lokasi / nama</label><input id="s" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} /></div>
            <div className="field"><label htmlFor="c">Kategori</label>
              <select id="c" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}>
                <option value="">Semua</option>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="field"><label htmlFor="o">Buka di jam</label><input id="o" type="number" min={0} max={23} value={filter.openAt} onChange={(e) => setFilter({ ...filter, openAt: e.target.value })} /></div>
            <label className="row" style={{ textTransform: 'none' }}><input type="checkbox" checked={filter.liveOnly} onChange={(e) => setFilter({ ...filter, liveOnly: e.target.checked })} /> Hanya Online & HDMI Aktif</label>
          </div>
          <Async state={devices} isEmpty={(d) => d.devices.length === 0} empty={<p>Tidak ada layar aktif yang cocok dengan filter.</p>}>
            {(d) => (
              <div className="scroll"><table>
                <thead><tr><th>Pilih</th><th>Tempat</th><th>Status</th><th>Jam Buka</th><th>Tarif</th><th>Sisa Slot</th></tr></thead>
                <tbody>{d.devices.filter((x) => !filter.liveOnly || (x.online && x.hdmiConnected)).map((x) => (
                  <tr key={x.address}>
                    <td><input type="checkbox" aria-label={`pilih ${x.name}`} checked={selected.includes(x.address)}
                      onChange={(e) => toggleDevice(x.address, e.target.checked)} /></td>
                    <td>
                      <div className="venue-cell">
                        {x.placePhotoUrls[0] ? (
                          <img className="venue-thumb" src={x.placePhotoUrls[0]} alt={x.name} loading="lazy" />
                        ) : (
                          <div className="venue-thumb-empty" aria-hidden="true">TV</div>
                        )}
                        <div className="venue-info">
                          <div className="row">
                            <b>{x.name}</b>
                            {x.placeRating !== null && (
                              <span className="rating-pill">
                                ★ {x.placeRating.toFixed(1)}
                                {x.placeUserRatingsTotal !== null ? ` (${x.placeUserRatingsTotal})` : ''}
                              </span>
                            )}
                          </div>
                          <div className="muted">{CATEGORY_LABEL[x.category]} · {x.formattedAddress || x.locationLabel || '-'}</div>
                          <div className="row">
                            <button type="button" className="btn sm white" onClick={() => setProfileDev(x)}>Profil Tempat</button>
                            {x.googleMapsUri && (
                              <a className="btn sm white" href={x.googleMapsUri} target="_blank" rel="noreferrer">Google Maps ↗</a>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td><Badge kind={x.online ? 'ok' : 'err'}>{x.online ? 'Online' : 'Offline'}</Badge> <Badge kind={x.hdmiConnected ? 'ok' : 'err'}>{x.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge></td>
                    <td className="mono">{hh(x.openHour)} - {hh(x.closeHour % 24)}</td>
                    <td className="mono">Reg {idr(x.regularPrice)} · Prime {idr(x.primePrice)}</td>
                    <td className="mono">Reg {x.availableSlotsSummary.regularAvailable} · Prime {x.availableSlotsSummary.primeAvailable}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </Async>

          <VenueProfileModal
            device={profileDev}
            selected={!!profileDev && selected.includes(profileDev.address)}
            onToggleSelect={(addr) => toggleDevice(addr)}
            onClose={() => setProfileDev(null)}
          />

          {selected.length > 0 && (
            <div className="card stack">
              <div className="row">
                <b>Tier:</b>
                <button type="button" className={`btn sm ${tier === 'REGULAR' ? 'black' : 'white'}`} onClick={() => { setTier('REGULAR'); setRange(null); }}>Reguler</button>
                <button type="button" className={`btn sm ${tier === 'PRIME' ? 'black' : 'white'}`} onClick={() => { setTier('PRIME'); setRange(null); }}>Prime Time</button>
                <span className="muted">Klik jam awal lalu jam akhir.</span>
              </div>
              <Async state={slots}>
                {() => (
                  <div className="hours">
                    {merged.map((m) => {
                      const usable = m.isOpen && m.tier === tier;
                      const sel = range && m.hour >= range[0] && m.hour <= range[1];
                      return (
                        <button key={m.hour} type="button" disabled={!usable} onClick={() => pickHour(m.hour)}
                          className={`hour ${!m.isOpen ? 'closed' : ''} ${m.tier === 'PRIME' ? 'prime' : ''} ${sel ? 'sel' : ''}`}>
                          <b>{hh(m.hour)}</b>
                          {!m.isOpen ? 'Tutup' : m.tier === 'MIXED' ? 'Tier campur' : m.available === 0 ? `Penuh 0/${m.max}` : `Tersisa ${m.available}/${m.max}`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </Async>
              {range && !rangeOk && <div className="alert">Rentang harus buka di semua layar, tier sama, dan masih ada kuota.</div>}
              {rangeOk && (
                <div className="form-row">
                  <div className="field"><label htmlFor="sp">Slot per jam (1-{maxBuy})</label>
                    <input id="sp" type="number" min={1} max={maxBuy} value={slotsPerHour} onChange={(e) => setSlotsPerHour(Math.max(1, Math.min(maxBuy, +e.target.value)))} /></div>
                  <button type="button" className="btn sm pink" onClick={() => setSlotsPerHour(maxBuy)}>Ambil Semua Slot</button>
                  <span className="mono">Tarif terkunci: {idr(pricePerPlay)} / tayang</span>
                  {priceMismatch && <Badge kind="warn">Tarif layar berbeda, dipakai tarif tertinggi</Badge>}
                </div>
              )}
              <div><button type="button" className="btn" disabled={!rangeOk || slotsPerHour > maxBuy} onClick={() => setStep(2)}>Lanjut</button></div>
            </div>
          )}
        </>
      )}

      {step === 2 && (
        <div className="grid">
          <div className="card stack">
            <div className="field"><label htmlFor="t">Judul Kampanye</label><input id="t" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <MediaUploader onUploaded={setMedia} />
            {media && <div className="muted">Materi terunggah · {(media.sizeBytes / 1024).toFixed(0)} KB</div>}
            <div className="row">
              <b>Format:</b>
              <button type="button" className={`btn sm ${format === 'FULLSCREEN' ? 'black' : 'white'}`} onClick={() => setFormat('FULLSCREEN')}>Fullscreen (15 dtk)</button>
              <button type="button" className={`btn sm ${format === 'LBAR' ? 'black' : 'white'}`} onClick={() => setFormat('LBAR')}>Letter-L</button>
            </div>
            <div className="row">
              <button type="button" className="btn white" onClick={() => setStep(1)}>Kembali</button>
              <button type="button" className="btn" disabled={!media || !title.trim()} onClick={() => setStep(3)}>Lanjut</button>
            </div>
          </div>
          <TvPreview media={media} format={format} />
        </div>
      )}

      {step === 3 && (
        <div className="grid">
          <div className="card stack">
            <div className="field"><label htmlFor="b">Total Anggaran (Rupiah, min Rp10.000)</label><input id="b" className="mono" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
            <div className="field"><label htmlFor="e">Berakhir</label><input id="e" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
            {DEMO_MODE && (
              <div className="row">
                {[['+15 Menit', 900_000], ['+1 Jam', 3600_000], ['+1 Hari', 86_400_000]].map(([l, ms]) => (
                  <button key={l} className="btn sm white" onClick={() => setEndsAt(toLocalInput(Date.now() + (ms as number)))}>{l}</button>
                ))}
              </div>
            )}
            <div className="row">
              <ActionButton className="black" label={`Bayar ${idr(budgetIdr)} via Midtrans`} disabled={!step3Ok} run={payAndCreate} />
              <button type="button" className="btn white" onClick={() => setStep(2)}>Kembali</button>
            </div>
          </div>
          <div className="card y stack">
            <h3>Ringkasan Biaya</h3>
            <div>{selected.length} STB · {tier === 'PRIME' ? 'Prime Time' : 'Reguler'} · <span className="mono">{range ? `${hh(range[0])} - ${hh(range[1])}` : '-'}</span> · {slotsPerHour} slot/jam</div>
            <div>Format: {format === 'LBAR' ? 'Letter-L' : 'Fullscreen (15 dtk)'}</div>
            <div className="mono">Tarif {idr(pricePerPlay)} / tayang · Anggaran {idr(budgetIdr)}</div>
            <div className="mono">Estimasi maks tayang: {pricePerPlay > 0n ? (budgetIdr / pricePerPlay).toString() : '-'}</div>
            <p className="muted">Pembayaran lewat Midtrans (QRIS, VA, e-wallet, kartu). Saldo hanya terpakai untuk tayangan yang lolos verifikasi.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function toLocalInput(ms: number) {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

/** Upload ke POST /media dengan progress (XHR) dan validasi 20 MB di klien. */
function MediaUploader({ onUploaded }: { onUploaded: (m: Media) => void }) {
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState('');
  // Alur 3 langkah: minta signed URL -> unggah langsung ke Supabase Storage (lewati batas body 4.5 MB Vercel)
  // -> server mengunduh, memvalidasi, menghitung SHA-256 mediaHash, dan mempublikasikan.
  const onFile = async (file?: File) => {
    setErr('');
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return setErr('File melebihi 20 MB.');
    if (!['video/mp4', 'video/webm', 'image/jpeg', 'image/png'].includes(file.type)) return setErr('Format harus MP4, WebM, JPG, atau PNG.');
    try {
      setPct(0);
      const up = await api<{ path: string; signedUrl: string }>('/media/upload-url', { body: { mimeType: file.type, size: file.size } });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', up.signedUrl);
        xhr.setRequestHeader('content-type', file.type);
        xhr.setRequestHeader('x-upsert', 'false');
        xhr.upload.onprogress = (e) => e.lengthComputable && setPct(Math.round((e.loaded / e.total) * 95));
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload ke storage gagal (HTTP ${xhr.status}).`)));
        xhr.onerror = () => reject(new Error('Upload gagal (jaringan).'));
        xhr.send(file);
      });
      onUploaded(await api<Media>('/media/finalize', { body: { path: up.path, mimeType: file.type, filename: file.name } }));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setPct(null);
    }
  };
  return (
    <div className="field">
      <label htmlFor="f">Materi Iklan (MP4/WebM/JPG/PNG, maks 20 MB)</label>
      <input id="f" type="file" accept="video/mp4,video/webm,image/jpeg,image/png" onChange={(e) => onFile(e.target.files?.[0])} />
      {pct !== null && <div className="progress"><div style={{ width: `${pct}%` }} /></div>}
      {err && <div className="alert">{err}</div>}
    </div>
  );
}

function TvPreview({ media, format }: { media: Media | null; format: 'FULLSCREEN' | 'LBAR' }) {
  const ad = media ? (media.mediaType === 'VIDEO' ? <video src={media.previewUrl} autoPlay muted loop /> : <img src={media.previewUrl} alt="materi iklan" />) : <span>Belum ada materi</span>;
  return (
    <div className="card stack">
      <h3>Pratinjau TV 16:9</h3>
      <div className={`tv ${format === 'LBAR' ? 'lbar' : ''}`}>
        {format === 'LBAR' && <div className="ent">Hiburan TV Venue</div>}
        <div className="ad">{ad}</div>
        {format === 'LBAR' && <div className="ad side">{ad}</div>}
        {format === 'LBAR' && <div className="corner"><Logo variant="gelap" height={32} /></div>}
        <span className="sample">Contoh</span>
        <div className="safe" />
      </div>
      <span className="muted">Garis putus-putus = area aman tepi layar TV.</span>
    </div>
  );
}

// ---------------- /advertiser/campaigns/:id ----------------
interface Stats {
  campaign: Campaign;
  totals: { validPlays: number; rejectedPlays: number; spentIdr: string; remainingBudgetIdr: string };
  hourlyPlays: { hour: number; validPlays: number; rejectedPlays: number }[];
  byDevice: { deviceAddress: string; venueName: string; locationLabel: string; formattedAddress: string | null; googleMapsUri: string | null; validPlays: number; rejectedPlays: number; hdmiConnected: boolean; online: boolean; spentIdr: string; lastPlayedAt: number | null }[];
  screenshots: { id: string; deviceAddress: string; venueName: string; url: string; sha256: string; nonce: string | null; capturedAt: string }[];
  settlements: { payoutIdOnchain: string; deviceAddress: string; plays: number; amountIdr: string; proofRoot: string; unlockAt: string; disputed: boolean; slashed: boolean; txHash: string }[];
}

export function AdvertiserDetail({ id }: { id: string }) {
  const s = useAsync(() => api<Stats>(`/campaigns/${id}/stats`), [id], 5000);
  const { user } = useUser();
  return (
    <Async state={s}>
      {(d) => {
        const c = d.campaign;
        const maxBar = Math.max(1, ...d.hourlyPlays.map((h) => h.validPlays));
        const hours = d.hourlyPlays;
        // Urut terbaru -> terlama; fromEntries menyimpan entri terakhir = screenshot paling awal per box.
        // shortcut: hanya 60 screenshot terbaru dari API; box dengan >60 screenshot bisa salah label.
        const byNewest = [...d.screenshots].sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt));
        const firstShotIds = new Set(Object.values(Object.fromEntries(byNewest.map((s) => [s.deviceAddress, s.id]))));
        return (
          <div className="stack">
            <div className="row between">
              <h1>#{c.id} · {c.title}</h1>
              <div className="row">
                {statusBadge(c.status)}
                <a className="btn sm white" href={c.mediaUrl} target="_blank" rel="noreferrer">Materi Iklan</a>
                {user && user.account === c.advertiser && (c.status === 'ACTIVE' || c.status === 'PAUSED') && (
                  <ActionButton className="sm white" label={c.status === 'ACTIVE' ? 'Jeda Kampanye' : 'Aktifkan Kampanye'}
                    run={() => api(`/campaigns/${c.id}`, { method: 'PATCH', body: { active: c.status !== 'ACTIVE' } })} onDone={s.reload} />
                )}
              </div>
            </div>
            <div className="grid">
              <div className="card g"><div className="muted">Tayang Valid</div><div className="big mono">{d.totals.validPlays}</div></div>
              <div className={`card ${d.totals.rejectedPlays > 0 ? 'r' : ''}`}><div className="muted">Log Ditolak</div><div className="big mono">{d.totals.rejectedPlays}</div></div>
              <div className="card y">
                <div className="muted">Sisa Anggaran</div>
                <div className="big mono">{idr(d.totals.remainingBudgetIdr)}</div>
                <span className="stat-sub mono">Terpakai: {idr(d.totals.spentIdr)}</span>
              </div>
              <div className="card b"><div className="muted">Bukti Screenshot</div><div className="big mono">{d.screenshots.length}</div></div>
            </div>

            <div className="card">
              <h3>Tayang Valid per Jam</h3>
              {hours.length === 0 ? <div className="state">Belum ada tayangan.</div> : (
                <>
                  <div className="bars">{hours.map((h) => <div key={h.hour} style={{ height: `${(h.validPlays / maxBar) * 100}%` }} title={`${hh(h.hour)}: ${h.validPlays} valid, ${h.rejectedPlays} ditolak`}><span>{h.validPlays}</span></div>)}</div>
                  <div className="bar-labels mono">{hours.map((h) => <span key={h.hour}>{hh(h.hour)}</span>)}</div>
                </>
              )}
            </div>

            <div className="card scroll">
              <h3>Kinerja per Box</h3>
              <table>
                <thead><tr><th>Venue</th><th>Status</th><th>Valid</th><th>Ditolak</th><th>Biaya</th><th>Tayang Terakhir</th></tr></thead>
                <tbody>{d.byDevice.map((b) => (
                  <tr key={b.deviceAddress}>
                    <td>
                      <b>{b.venueName}</b>
                      <br />
                      <span className="muted">{b.formattedAddress || b.locationLabel || '-'}</span>
                      {b.googleMapsUri && (
                        <>
                          {' '}· <a href={b.googleMapsUri} target="_blank" rel="noreferrer">Google Maps ↗</a>
                        </>
                      )}
                    </td>
                    <td><Badge kind={b.online ? 'ok' : 'err'}>{b.online ? 'Online' : 'Offline'}</Badge> <Badge kind={b.hdmiConnected ? 'ok' : 'err'}>{b.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge></td>
                    <td className="mono">{b.validPlays}</td><td className="mono">{b.rejectedPlays}</td><td className="mono">{idr(b.spentIdr)}</td><td>{fmtTime(b.lastPlayedAt)}</td>
                  </tr>))}</tbody>
              </table>
            </div>

            <div className="card">
              <h3>Galeri Screenshot Bukti Tayang</h3>
              {d.screenshots.length === 0 ? <div className="state">Belum ada screenshot. Muncul otomatis saat tayangan pertama di tiap STB.</div> : (
                <div className="gallery">{d.screenshots.map((sh) => (
                  <figure key={sh.id}>
                    <a href={sh.url} target="_blank" rel="noreferrer"><img src={sh.url} alt={`screenshot ${sh.venueName}`} /></a>
                    <figcaption className="stack">
                      {/* Backend juga memberi nonce untuk first-play (prioritas 1), jadi screenshot paling awal per box = tayangan pertama. */}
                      {!sh.nonce || firstShotIds.has(sh.id) ? <Badge kind="info">Tayangan Pertama</Badge> : <Badge kind="warn">Tantangan Acak</Badge>}
                      <div>{fmtTime(sh.capturedAt)} · {sh.venueName}</div>
                      <Hash v={sh.sha256} />
                    </figcaption>
                  </figure>))}</div>
              )}
            </div>

            <div className="card scroll">
              <h3>Riwayat Tagihan</h3>
              {d.settlements.length === 0 ? <div className="state">Belum ada tagihan.</div> : (
                <table>
                  <thead><tr><th>No.</th><th>STB</th><th>Tayang</th><th>Bagian Host</th><th>Kode Bukti</th><th>Status</th><th>Bukti</th></tr></thead>
                  <tbody>{d.settlements.map((x) => (
                    <tr key={x.payoutIdOnchain}>
                      <td className="mono">#{x.payoutIdOnchain}</td><td className="mono">{short(x.deviceAddress)}</td><td className="mono">{x.plays}</td><td className="mono">{idr(x.amountIdr)}</td>
                      <td><Hash v={x.proofRoot} /></td>
                      <td>{x.slashed ? <Badge kind="err">Dibatalkan</Badge> : x.disputed ? <Badge kind="err">Dalam Sengketa</Badge> : <Badge kind="warn">Masa Verifikasi</Badge>}</td>
                      <td><Tx hash={x.txHash} /></td>
                    </tr>))}</tbody>
                </table>
              )}
            </div>
          </div>
        );
      }}
    </Async>
  );
}
