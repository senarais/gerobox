'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { parseEventLogs, type Address, type Hex } from 'viem';
import { api } from '../lib/api';
import { contracts, DEMO_MODE, errMsg, read, write, type Wallet } from '../lib/chain';
import { CATEGORY_LABEL, countdown, fmtTime, hh, short, toMicro, usdc } from '../lib/format';
import { ActionButton, Async, Badge, Hash, NeedWallet, Tx, useAsync, useNow } from '../ui';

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
  metadataPending: boolean;
  deviceAddresses?: string[];
  validPlays?: number;
}
type OnchainCampaign = readonly [Address, Hex, bigint, bigint, bigint, boolean];

const PENDING_SYNC = 'pending-campaign-sync';
const statusBadge = (s: string) =>
  s === 'ACTIVE' ? <Badge kind="ok">Aktif</Badge> : s === 'PAUSED' ? <Badge kind="warn">Dijeda</Badge> : s === 'REJECTED' ? <Badge kind="err">Ditolak</Badge> : <Badge kind="">Selesai</Badge>;

function useGrace() {
  return useAsync(() => read<bigint>(contracts.escrow, 'SETTLE_GRACE_PERIOD'), []);
}

function WithdrawButton({ w, id, onchain, grace, reload }: { w: Wallet; id: string; onchain?: OnchainCampaign; grace?: bigint; reload: () => void }) {
  const now = useNow(1000);
  if (!onchain || grace === undefined) return null;
  const openAt = Number(onchain[4] + grace) * 1000;
  const remaining = onchain[2];
  if (onchain[0].toLowerCase() !== w.address) return null;
  if (remaining === 0n) return <span className="muted">Escrow kosong</span>;
  if (now < openAt) return <button className="btn sm white" disabled>Tersedia dalam {countdown(openAt - now)}</button>;
  return <ActionButton className="sm green" label="Withdraw Remaining" run={(sent) => write(w, contracts.escrow, 'withdrawRemaining', [BigInt(id)], sent)} onDone={reload} />;
}

// ---------------- /advertiser ----------------
export function AdvertiserList() {
  return <NeedWallet>{(w) => <ListInner w={w} />}</NeedWallet>;
}

function ListInner({ w }: { w: Wallet }) {
  const grace = useGrace();
  const bal = useAsync(() => read<bigint>(contracts.usdc, 'balanceOf', [w.address]), [w.address], 5000);
  const s = useAsync(async () => {
    const { campaigns } = await api<{ campaigns: Campaign[] }>(`/campaigns?advertiser=${w.address}`);
    const onchain = await Promise.all(campaigns.map((c) => read<OnchainCampaign>(contracts.escrow, 'campaigns', [BigInt(c.id)])));
    return campaigns.map((c, i) => ({ c, oc: onchain[i] }));
  }, [w.address], 5000);
  const pendingSync = sessionStorage.getItem(PENDING_SYNC);

  return (
    <div className="stack">
      <div className="row between">
        <h1>Kampanye Saya</h1>
        <div className="row">
          <span className="badge info mono">Saldo {bal.data !== undefined ? usdc(bal.data) : '...'} USDC</span>
          {DEMO_MODE && <ActionButton className="white" label="Faucet MockUSDC (Demo)" run={(sent) => write(w, contracts.usdc, 'faucet', [w.address, 100_000_000n], sent)} onDone={bal.reload} />}
          <a className="btn" href="/advertiser/new">+ Buat Kampanye</a>
        </div>
      </div>
      {pendingSync && <SyncRetry w={w} onDone={s.reload} />}
      <Async state={s} isEmpty={(d) => d.length === 0} empty={<><p>Belum ada kampanye.</p><a className="btn" href="/advertiser/new">Buat Kampanye Pertama</a></>}>
        {(rows) => (
          <>
            <div className="grid">
              <div className="card y"><div className="muted">Kampanye Aktif</div><div className="big mono">{rows.filter((r) => r.c.status === 'ACTIVE').length}</div></div>
              <div className="card g"><div className="muted">Total Tayang Valid</div><div className="big mono">{rows.reduce((t, r) => t + (r.c.validPlays ?? 0), 0)}</div></div>
              <div className="card b"><div className="muted">Total Sisa Escrow</div><div className="big mono">{usdc(rows.reduce((t, r) => t + r.oc[2], 0n))} USDC</div></div>
            </div>
            <div className="scroll"><table>
              <thead><tr><th>ID & Materi</th><th>Target & Slot</th><th>Tayang Valid</th><th>Sisa Escrow / Budget</th><th>Status</th><th>Aksi</th></tr></thead>
              <tbody>{rows.map(({ c, oc }) => {
                const pct = Number((oc[2] * 100n) / (BigInt(c.budget) || 1n));
                return (
                  <tr key={c.id}>
                    <td><b>#{c.id}</b> {c.title}<br /><Badge kind="info">{c.format === 'LBAR' ? 'Letter-L' : 'Fullscreen 15d'}</Badge>{c.metadataPending && <Badge kind="err">metadata belum sinkron</Badge>}</td>
                    <td>{c.deviceAddresses?.length ?? 0} layar · {c.slotTier === 'PRIME' ? 'Prime Time' : 'Reguler'}<br /><span className="mono">{hh(c.slotStartHour)} - {hh(c.slotEndHour)} · {c.slotsPerHour} slot/jam</span></td>
                    <td className="mono">{c.validPlays ?? 0}</td>
                    <td><div className="progress"><div style={{ width: `${pct}%` }} /></div><span className="mono">{usdc(oc[2])} / {usdc(c.budget)}</span></td>
                    <td>{statusBadge(c.status)}</td>
                    <td className="stack"><a className="btn sm white" href={`/advertiser/campaigns/${c.id}`}>Detail & Bukti</a><WithdrawButton w={w} id={c.id} onchain={oc} grace={grace.data} reload={s.reload} /></td>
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

/** Tx on-chain sukses tapi POST /campaigns gagal: ulangi sinkronisasi tanpa tx ganda. */
function SyncRetry({ w, onDone }: { w: Wallet; onDone: () => void }) {
  const payload = JSON.parse(sessionStorage.getItem(PENDING_SYNC)!);
  return (
    <div className="card r row between">
      <span>Kampanye #{payload.onchainId} sudah on-chain tapi metadata belum tersimpan.</span>
      <ActionButton className="white" label="Ulangi Sinkronisasi Metadata Kampanye"
        run={async () => { await api('/campaigns', { wallet: w, body: payload }); sessionStorage.removeItem(PENDING_SYNC); }}
        onDone={onDone} />
    </div>
  );
}

// ---------------- /advertiser/new ----------------
interface CatalogDevice {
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
}
interface HourSlot { hour: number; isOpen: boolean; tier: 'REGULAR' | 'PRIME'; pricePerPlay: string; availableSlots: number; maxSlots: number }
interface Media { cid: string; mediaUrl: string; previewUrl: string; mediaHash: Hex; mediaType: 'VIDEO' | 'IMAGE'; sizeBytes: number }

export function AdvertiserNew() {
  return <NeedWallet>{(w) => <Wizard w={w} />}</NeedWallet>;
}

function Wizard({ w }: { w: Wallet }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [filter, setFilter] = useState({ search: '', category: '', openAt: '', liveOnly: false });
  const [selected, setSelected] = useState<string[]>([]);
  const [tier, setTier] = useState<'REGULAR' | 'PRIME'>('REGULAR');
  const [range, setRange] = useState<[number, number] | null>(null);
  const [slotsPerHour, setSlotsPerHour] = useState(1);
  const [media, setMedia] = useState<Media | null>(null);
  const [format, setFormat] = useState<'FULLSCREEN' | 'LBAR'>('FULLSCREEN');
  const [title, setTitle] = useState('');
  const [budget, setBudget] = useState('10');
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

  const budgetMicro = (() => { try { return BigInt(toMicro(budget)); } catch { return 0n; } })();
  const endsAtSec = Math.floor(new Date(endsAt).getTime() / 1000);
  const balance = useAsync(() => read<bigint>(contracts.usdc, 'balanceOf', [w.address]), [w.address, step], step === 3 ? 4000 : undefined);
  const allowance = useAsync(() => read<bigint>(contracts.usdc, 'allowance', [w.address, contracts.escrow.address]), [w.address, step], step === 3 ? 4000 : undefined);

  const step3Ok = rangeOk && media && budgetMicro >= pricePerPlay && pricePerPlay > 0n && endsAtSec > Date.now() / 1000 && title.trim();

  async function createCampaign(sent: (h: Hex) => void) {
    const { hash, receipt } = await write(w, contracts.escrow, 'createCampaign', [media!.mediaHash, budgetMicro, pricePerPlay, BigInt(endsAtSec)], sent);
    const [ev] = parseEventLogs({ abi: contracts.escrow.abi, logs: receipt.logs, eventName: 'CampaignCreated' }) as unknown as { args: { campaignId: bigint } }[];
    const payload = {
      onchainId: ev.args.campaignId.toString(),
      advertiser: w.address,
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
      budget: budgetMicro.toString(),
      endsAt: new Date(endsAtSec * 1000).toISOString(),
      deviceAddresses: selected,
      txHash: hash,
    };
    try {
      await api('/campaigns', { wallet: w, body: payload });
    } catch (e) {
      sessionStorage.setItem(PENDING_SYNC, JSON.stringify(payload));
      throw new Error(`Kampanye #${payload.onchainId} sudah terkunci on-chain, tapi sinkronisasi metadata gagal: ${errMsg(e)}. Ulangi dari halaman Kampanye Saya.`);
    }
    router.push(`/advertiser/campaigns/${payload.onchainId}`);
  }

  return (
    <div className="stack">
      <h1>Buat Kampanye</h1>
      <div className="steps">
        {['1. Pilih Layar & Slot Jam', '2. Upload Media & Format', '3. Anggaran & Escrow'].map((t, i) => (
          <span key={t} className={step === i + 1 ? 'on' : ''}>{t}</span>
        ))}
      </div>

      {step === 1 && (
        <>
          <div className="card row">
            <div className="field" style={{ flex: 2 }}><label htmlFor="s">Cari lokasi / nama</label><input id="s" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} /></div>
            <div className="field" style={{ flex: 1 }}><label htmlFor="c">Kategori</label>
              <select id="c" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })}>
                <option value="">Semua</option>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div className="field" style={{ flex: 1 }}><label htmlFor="o">Buka di jam</label><input id="o" type="number" min={0} max={23} value={filter.openAt} onChange={(e) => setFilter({ ...filter, openAt: e.target.value })} /></div>
            <label className="row" style={{ textTransform: 'none' }}><input type="checkbox" checked={filter.liveOnly} onChange={(e) => setFilter({ ...filter, liveOnly: e.target.checked })} /> Hanya Online & HDMI Aktif</label>
          </div>
          <Async state={devices} isEmpty={(d) => d.devices.length === 0} empty={<p>Tidak ada layar aktif yang cocok dengan filter.</p>}>
            {(d) => (
              <div className="scroll"><table>
                <thead><tr><th>Pilih</th><th>Venue</th><th>Status</th><th>Jam Buka</th><th>Tarif</th><th>Sisa Slot</th></tr></thead>
                <tbody>{d.devices.filter((x) => !filter.liveOnly || (x.online && x.hdmiConnected)).map((x) => (
                  <tr key={x.address}>
                    <td><input type="checkbox" aria-label={`pilih ${x.name}`} checked={selected.includes(x.address)}
                      onChange={(e) => { setRange(null); setSelected(e.target.checked ? [...selected, x.address] : selected.filter((a) => a !== x.address)); }} /></td>
                    <td><b>{x.name}</b><br /><span className="muted">{CATEGORY_LABEL[x.category]} · {x.locationLabel}</span></td>
                    <td><Badge kind={x.online ? 'ok' : 'err'}>{x.online ? 'Online' : 'Offline'}</Badge> <Badge kind={x.hdmiConnected ? 'ok' : 'err'}>{x.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge></td>
                    <td className="mono">{hh(x.openHour)} - {hh(x.closeHour % 24)}</td>
                    <td className="mono">R ${usdc(x.regularPrice)} · P ${usdc(x.primePrice)}</td>
                    <td className="mono">R {x.availableSlotsSummary.regularAvailable} · P {x.availableSlotsSummary.primeAvailable}</td>
                  </tr>))}</tbody>
              </table></div>
            )}
          </Async>

          {selected.length > 0 && (
            <div className="card stack">
              <div className="row">
                <b>Tier:</b>
                <button className={`btn sm ${tier === 'REGULAR' ? 'black' : 'white'}`} onClick={() => { setTier('REGULAR'); setRange(null); }}>Reguler (Off-Peak)</button>
                <button className={`btn sm ${tier === 'PRIME' ? 'black' : 'white'}`} onClick={() => { setTier('PRIME'); setRange(null); }}>Prime Time</button>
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
                          {!m.isOpen ? 'Tutup' : m.tier === 'MIXED' ? 'tier campur' : m.available === 0 ? `Penuh 0/${m.max}` : `Tersisa ${m.available}/${m.max}`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </Async>
              {range && !rangeOk && <div className="alert">Rentang harus buka di semua layar, tier sama, dan masih ada kuota.</div>}
              {rangeOk && (
                <div className="row">
                  <div className="field"><label htmlFor="sp">Slot per jam (1-{maxBuy})</label>
                    <input id="sp" type="number" min={1} max={maxBuy} value={slotsPerHour} onChange={(e) => setSlotsPerHour(Math.max(1, Math.min(maxBuy, +e.target.value)))} /></div>
                  <button className="btn sm pink" onClick={() => setSlotsPerHour(maxBuy)}>Borong Penuh (Full Share-of-Voice)</button>
                  <span className="mono">Tarif terkunci: ${usdc(pricePerPlay)} / tayang</span>
                  {priceMismatch && <Badge kind="warn">Tarif layar berbeda, dipakai tarif tertinggi</Badge>}
                </div>
              )}
              <button className="btn" disabled={!rangeOk || slotsPerHour > maxBuy} onClick={() => setStep(2)}>Lanjut</button>
            </div>
          )}
        </>
      )}

      {step === 2 && (
        <div className="grid">
          <div className="card stack">
            <div className="field"><label htmlFor="t">Judul Kampanye</label><input id="t" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
            <MediaUploader w={w} onUploaded={setMedia} />
            {media && <div className="mono muted">CID {short(media.cid, 8)} · mediaHash <Hash v={media.mediaHash} /> · {(media.sizeBytes / 1024).toFixed(0)} KB</div>}
            <div className="row">
              <b>Format:</b>
              <button className={`btn sm ${format === 'FULLSCREEN' ? 'black' : 'white'}`} onClick={() => setFormat('FULLSCREEN')}>Fullscreen 15d</button>
              <button className={`btn sm ${format === 'LBAR' ? 'black' : 'white'}`} onClick={() => setFormat('LBAR')}>Letter-L (L-Bar)</button>
            </div>
            <div className="row">
              <button className="btn white" onClick={() => setStep(1)}>Kembali</button>
              <button className="btn" disabled={!media || !title.trim()} onClick={() => setStep(3)}>Lanjut</button>
            </div>
          </div>
          <TvPreview media={media} format={format} />
        </div>
      )}

      {step === 3 && (
        <div className="grid">
          <div className="card stack">
            <div className="field"><label htmlFor="b">Total Anggaran (USDC)</label><input id="b" className="mono" value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
            <div className="field"><label htmlFor="e">Berakhir</label><input id="e" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
            {DEMO_MODE && (
              <div className="row">
                {[['+10 Menit', 600_000], ['+1 Jam', 3600_000], ['+1 Hari', 86_400_000]].map(([l, ms]) => (
                  <button key={l} className="btn sm white" onClick={() => setEndsAt(toLocalInput(Date.now() + (ms as number)))}>{l}</button>
                ))}
              </div>
            )}
            {balance.data !== undefined && balance.data < budgetMicro && (
              <ActionButton className="white" label="Ambil 100 MockUSDC (Faucet)" run={(sent) => write(w, contracts.usdc, 'faucet', [w.address, 100_000_000n], sent)} onDone={balance.reload} />
            )}
            <ActionButton
              label={allowance.data !== undefined && allowance.data >= budgetMicro ? 'A. Approve MockUSDC (selesai)' : 'A. Approve MockUSDC'}
              disabled={!step3Ok || (allowance.data !== undefined && allowance.data >= budgetMicro)}
              run={(sent) => write(w, contracts.usdc, 'approve', [contracts.escrow.address, budgetMicro], sent)}
              onDone={allowance.reload}
            />
            <ActionButton
              className="black"
              label="B. Buat Kampanye & Kunci Escrow"
              disabled={!step3Ok || allowance.data === undefined || allowance.data < budgetMicro || (balance.data ?? 0n) < budgetMicro}
              run={createCampaign}
            />
            <button className="btn white" onClick={() => setStep(2)}>Kembali</button>
          </div>
          <div className="card y stack">
            <h3>Ringkasan Biaya</h3>
            <div>{selected.length} box · {tier === 'PRIME' ? 'Prime Time' : 'Reguler'} · <span className="mono">{range ? `${hh(range[0])} - ${hh(range[1])}` : '-'}</span> · {slotsPerHour} slot/jam</div>
            <div>Format: {format === 'LBAR' ? 'Letter-L' : 'Fullscreen 15d'}</div>
            <div className="mono">pricePerPlay ${usdc(pricePerPlay)} · Budget ${usdc(budgetMicro)}</div>
            <div className="mono">Estimasi maks tayang: {pricePerPlay > 0n ? (budgetMicro / pricePerPlay).toString() : '-'}</div>
            <div className="mono">Saldo: {balance.data !== undefined ? usdc(balance.data) : '...'} USDC · Allowance: {allowance.data !== undefined ? usdc(allowance.data) : '...'}</div>
            <p className="muted">Dana terkunci di smart contract escrow dan hanya berkurang saat iklan selesai tayang dan lolos verifikasi.</p>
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
function MediaUploader({ w, onUploaded }: { w: Wallet; onUploaded: (m: Media) => void }) {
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
      const up = await api<{ path: string; signedUrl: string }>('/media/upload-url', { wallet: w, body: { mimeType: file.type, size: file.size } });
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
      onUploaded(await api<Media>('/media/finalize', { wallet: w, body: { path: up.path, mimeType: file.type, filename: file.name } }));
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
  const ad = media ? (media.mediaType === 'VIDEO' ? <video src={media.previewUrl} autoPlay muted loop /> : <img src={media.previewUrl} alt="materi iklan" />) : <span style={{ color: '#fff' }}>Belum ada materi</span>;
  return (
    <div className="card stack">
      <h3>Pratinjau TV 16:9</h3>
      <div className={`tv ${format === 'LBAR' ? 'lbar' : ''}`}>
        {format === 'LBAR' && <div className="ent">Hiburan TV Venue</div>}
        <div className="ad">{ad}</div>
        {format === 'LBAR' && <div className="ad side">{ad}</div>}
        <div className="safe" />
      </div>
      <span className="muted">Garis putus-putus = 5% TV overscan safe area.</span>
    </div>
  );
}

// ---------------- /advertiser/campaigns/:id ----------------
interface Stats {
  campaign: Campaign;
  totals: { validPlays: number; rejectedPlays: number; spentUsdc: string; remainingBudgetUsdc: string };
  hourlyPlays: { hour: number; validPlays: number; rejectedPlays: number }[];
  byDevice: { deviceAddress: string; venueName: string; locationLabel: string; validPlays: number; rejectedPlays: number; hdmiConnected: boolean; online: boolean; spentUsdc: string; lastPlayedAt: number | null }[];
  screenshots: { id: string; deviceAddress: string; venueName: string; url: string; sha256: string; nonce: string | null; capturedAt: string }[];
  settlements: { payoutIdOnchain: string; deviceAddress: string; plays: number; amountUsdc: string; proofRoot: string; unlockAt: string; disputed: boolean; slashed: boolean; claimed: boolean; txHash: string }[];
}

export function AdvertiserDetail({ id }: { id: string }) {
  const s = useAsync(() => api<Stats>(`/campaigns/${id}/stats`), [id], 5000);
  const oc = useAsync(() => read<OnchainCampaign>(contracts.escrow, 'campaigns', [BigInt(id)]), [id], 5000);
  const grace = useGrace();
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
                <a className="btn sm white" href={c.mediaUrl} target="_blank" rel="noreferrer">Materi IPFS</a>
                <NeedWallet>{(w) => (
                  <>
                    {oc.data && oc.data[0].toLowerCase() === w.address && (
                      <ActionButton className="sm white" label={oc.data[5] ? 'Jeda Kampanye' : 'Aktifkan Kampanye'}
                        run={(sent) => write(w, contracts.escrow, 'setActive', [BigInt(c.id), !oc.data![5]], sent)} onDone={oc.reload} />
                    )}
                    <WithdrawButton w={w} id={c.id} onchain={oc.data} grace={grace.data} reload={oc.reload} />
                  </>
                )}</NeedWallet>
              </div>
            </div>
            <div className="grid">
              <div className="card g"><div className="muted">Tayang Valid</div><div className="big mono">{d.totals.validPlays}</div></div>
              <div className={`card ${d.totals.rejectedPlays > 0 ? 'r' : ''}`}><div className="muted">Log Ditolak</div><div className="big mono">{d.totals.rejectedPlays}</div></div>
              <div className="card y"><div className="muted">Escrow Terpakai / Sisa</div><div className="big mono">{usdc(d.totals.spentUsdc)} / {oc.data ? usdc(oc.data[2]) : usdc(d.totals.remainingBudgetUsdc)}</div></div>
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
                <thead><tr><th>Venue</th><th>Status</th><th>Valid</th><th>Ditolak</th><th>Biaya (USDC)</th><th>Tayang Terakhir</th></tr></thead>
                <tbody>{d.byDevice.map((b) => (
                  <tr key={b.deviceAddress}>
                    <td><b>{b.venueName}</b><br /><span className="muted">{b.locationLabel}</span></td>
                    <td><Badge kind={b.online ? 'ok' : 'err'}>{b.online ? 'Online' : 'Offline'}</Badge> <Badge kind={b.hdmiConnected ? 'ok' : 'err'}>{b.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge></td>
                    <td className="mono">{b.validPlays}</td><td className="mono">{b.rejectedPlays}</td><td className="mono">{usdc(b.spentUsdc)}</td><td>{fmtTime(b.lastPlayedAt)}</td>
                  </tr>))}</tbody>
              </table>
            </div>

            <div className="card">
              <h3>Galeri Screenshot Bukti Tayang (PixelCopy)</h3>
              {d.screenshots.length === 0 ? <div className="state">Belum ada screenshot. Screenshot pertama muncul di tayangan pertama tiap box.</div> : (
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
              <h3>Riwayat Settlement On-Chain</h3>
              {d.settlements.length === 0 ? <div className="state">Belum ada settlement.</div> : (
                <table>
                  <thead><tr><th>Payout</th><th>Box</th><th>Tayang</th><th>USDC Host</th><th>proofRoot</th><th>Status</th><th>Tx</th></tr></thead>
                  <tbody>{d.settlements.map((x) => (
                    <tr key={x.payoutIdOnchain}>
                      <td className="mono">#{x.payoutIdOnchain}</td><td className="mono">{short(x.deviceAddress)}</td><td className="mono">{x.plays}</td><td className="mono">{usdc(x.amountUsdc)}</td>
                      <td><Hash v={x.proofRoot} /></td>
                      <td>{x.slashed ? <Badge kind="err">Slashed</Badge> : x.claimed ? <Badge kind="ok">Claimed</Badge> : x.disputed ? <Badge kind="err">Dispute</Badge> : <Badge kind="warn">Pending</Badge>}</td>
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
