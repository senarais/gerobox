'use client';

import { useEffect, useState } from 'react';
import { isAddress } from 'viem';
import { api } from '../lib/api';
import { errMsg } from '../lib/chain';
import { CATEGORY_LABEL, countdown, fmtTime, hh, idr, toIdr } from '../lib/format';
import { ActionButton, Async, Badge, Hash, NeedUser, Tx, useAsync, useNow } from '../ui';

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
        <h1>Box Saya</h1>
        <a className="btn" href="/host/pair">+ Tambah Box</a>
      </div>
      <Async
        state={s}
        isEmpty={(d) => d.devices.length === 0}
        empty={<><p>Belum ada STB terdaftar di akun ini.</p><a className="btn" href="/host/pair">Scan QR & Daftarkan Box Pertama</a></>}
      >
        {(d) => (
          <>
            <div className="card y row between">
              <span><b>{d.devices.filter((x) => x.online).length}</b> box online</span>
              <a href="/host/earnings">Saldo bisa ditarik: <b className="mono">{idr(d.summary.availableIdr)}</b></a>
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
  const prime = d.primeHours.map(hh).join(', ') || '-';
  return (
    <div className="card stack">
      <div className="row between">
        <h3>{d.name}</h3>
        <Badge kind={d.status === 'ACTIVE' ? 'ok' : 'warn'}>{d.status}</Badge>
      </div>
      <div className="muted">{CATEGORY_LABEL[d.category]} · {d.locationLabel || '-'}</div>
      <div className="muted">ID Box <Hash v={d.address} /></div>
      <div className="row">
        <Badge kind={d.online ? 'ok' : 'err'}>{d.online ? 'Online' : 'Offline'}</Badge>
        <Badge kind={d.hdmiConnected ? 'ok' : 'err'}>{d.hdmiConnected ? 'HDMI Terhubung' : 'HDMI Terputus'}</Badge>
        <Badge kind={d.anomalyFlag ? 'err' : 'ok'}>{d.anomalyFlag ? 'TV/WiFi Berubah' : 'Lokasi Sesuai'}</Badge>
        {!d.registeredOnchain && <Badge kind="warn">Menunggu Pendaftaran</Badge>}
      </div>
      <div className="muted">
        TV: {d.edidLabel ?? '-'} · WiFi: {d.wifiSsid ?? '-'} · Heartbeat: {fmtTime(d.lastHeartbeatAt)} · seq {d.lastSeq}
      </div>
      <div>Jam buka <b className="mono">{hh(d.openHour)} - {hh(d.closeHour % 24)}</b> · Prime <span className="mono">{prime}</span></div>
      <div className="mono">Reguler {idr(d.regularPrice)} · Prime {idr(d.primePrice)} · Maks {d.maxSlotsPerHour} slot/jam</div>
      <div className="row">
        {d.registeredOnchain && (
          <ActionButton
            className={d.status === 'ACTIVE' ? 'red sm' : 'green sm'}
            label={d.status === 'ACTIVE' ? 'Jeda Box' : 'Aktifkan Box'}
            run={() => api(`/devices/${d.address}`, { method: 'PATCH', body: { status: d.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' } })}
            onDone={reload}
          />
        )}
        <button className="btn sm white" onClick={() => setEdit(!edit)}>Edit Jadwal & Tarif</button>
      </div>
      {edit && <EditDevice d={d} onDone={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function EditDevice({ d, onDone }: { d: HostDevice; onDone: () => void }) {
  const [f, setF] = useState({
    openHour: d.openHour,
    closeHour: d.closeHour,
    primeHours: d.primeHours.join(','),
    regular: d.regularPrice,
    prime: d.primePrice,
    maxSlotsPerHour: d.maxSlotsPerHour,
  });
  return (
    <div className="card b">
      <div className="row">
        <div className="field"><label htmlFor="eo">Buka</label><input id="eo" type="number" min={0} max={23} value={f.openHour} onChange={(e) => setF({ ...f, openHour: +e.target.value })} /></div>
        <div className="field"><label htmlFor="ec">Tutup</label><input id="ec" type="number" min={1} max={24} value={f.closeHour} onChange={(e) => setF({ ...f, closeHour: +e.target.value })} /></div>
        <div className="field"><label htmlFor="em">Maks slot/jam</label><input id="em" type="number" min={1} max={12} value={f.maxSlotsPerHour} onChange={(e) => setF({ ...f, maxSlotsPerHour: +e.target.value })} /></div>
      </div>
      <div className="field"><label htmlFor="ep">Jam Prime (koma)</label><input id="ep" value={f.primeHours} onChange={(e) => setF({ ...f, primeHours: e.target.value })} /></div>
      <div className="row">
        <div className="field"><label htmlFor="er">Tarif Reguler (Rp)</label><input id="er" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} /></div>
        <div className="field"><label htmlFor="epr">Tarif Prime (Rp)</label><input id="epr" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} /></div>
      </div>
      <ActionButton
        label="Simpan"
        run={() =>
          api(`/devices/${d.address}`, {
            method: 'PATCH',
            body: {
              openHour: f.openHour,
              closeHour: f.closeHour,
              maxSlotsPerHour: f.maxSlotsPerHour,
              primeHours: f.primeHours.split(',').map((x) => x.trim()).filter(Boolean).map(Number),
              regularPrice: toIdr(f.regular).toString(),
              primePrice: toIdr(f.prime).toString(),
            },
          })
        }
        onDone={onDone}
      />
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

  return (
    <div className="stack">
      <h1>Pasang Box</h1>
      <div className="steps">
        {['1. Scan QR STB', '2. Profil Tempat Usaha', '3. Hubungkan STB'].map((t, i) => (
          <span key={t} className={step === i + 1 ? 'on' : ''}>{t}</span>
        ))}
      </div>

      {step === 1 && (
        <div className="card">
          <p className="muted">Scan QR di layar TV dengan kamera HP, lalu tempel hasilnya di sini (atau isi kode & ID box manual).</p>
          <div className="field">
            <label htmlFor="qr">Isi QR (JSON / URL)</label>
            <input id="qr" className="mono" value={qr} placeholder='{"device":"0x...","code":"A7K9P2"}' onChange={(e) => {
              setQr(e.target.value);
              const p = parseQr(e.target.value);
              if (p) { setDevice(p.device); setCode(p.code.toUpperCase()); }
            }} />
          </div>
          <div className="field"><label htmlFor="code">Kode Pairing (6 Karakter)</label><input id="code" className="mono" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} /></div>
          <div className="field"><label htmlFor="dev">ID Box (tertera di layar TV)</label><input id="dev" className="mono" value={device} onChange={(e) => setDevice(e.target.value.trim())} /></div>
          {!devOk && device && <div className="alert">ID box tidak valid.</div>}
          <button className="btn" disabled={!devOk || !codeOk} onClick={() => setStep(2)}>Lanjut</button>
        </div>
      )}

      {step === 2 && (
        <div className="card">
          <div className="field"><label htmlFor="n">Nama Tempat Usaha</label><input id="n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}><label htmlFor="cat">Kategori</label>
              <select id="cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="field" style={{ flex: 1 }}><label htmlFor="tz">Timezone</label>
              <select id="tz" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
                <option value="Asia/Jakarta">WIB · Asia/Jakarta</option>
                <option value="Asia/Makassar">WITA · Asia/Makassar</option>
                <option value="Asia/Jayapura">WIT · Asia/Jayapura</option>
              </select>
            </div>
          </div>
          <div className="field"><label htmlFor="loc">Lokasi / Kecamatan & Kota</label><input id="loc" value={f.locationLabel} onChange={(e) => setF({ ...f, locationLabel: e.target.value })} /></div>
          <div className="row">
            <div className="field"><label htmlFor="oh">Jam Buka</label><input id="oh" type="number" min={0} max={23} value={f.openHour} onChange={(e) => setF({ ...f, openHour: +e.target.value })} /></div>
            <div className="field"><label htmlFor="ch">Jam Tutup</label><input id="ch" type="number" min={1} max={24} value={f.closeHour} onChange={(e) => setF({ ...f, closeHour: +e.target.value })} /></div>
            <div className="field"><label htmlFor="ms">Maks Slot/Jam</label><input id="ms" type="number" min={1} max={12} value={f.maxSlotsPerHour} onChange={(e) => setF({ ...f, maxSlotsPerHour: +e.target.value })} /></div>
          </div>
          <label>Jam Prime Time</label>
          <div className="hours" style={{ marginBottom: 14 }}>
            {Array.from({ length: 24 }, (_, h) => h)
              .filter((h) => h >= f.openHour && h < f.closeHour)
              .map((h) => {
                const on = f.primeHours.includes(h);
                return (
                  <button key={h} type="button" className={`hour ${on ? 'sel' : ''}`} aria-pressed={on}
                    onClick={() => setF({ ...f, primeHours: on ? f.primeHours.filter((x) => x !== h) : [...f.primeHours, h].sort((a, b) => a - b) })}>
                    <b>{hh(h)}</b>{on ? 'PRIME' : 'reguler'}
                  </button>
                );
              })}
          </div>
          <div className="row">
            <div className="field"><label htmlFor="rp">Tarif Reguler / tayang (Rp)</label><input id="rp" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} /></div>
            <div className="field"><label htmlFor="pp">Tarif Prime / tayang (Rp)</label><input id="pp" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} /></div>
          </div>
          {err && <div className="alert">{err}</div>}
          <div className="row">
            <button className="btn white" onClick={() => setStep(1)}>Kembali</button>
            <button
              className="btn"
              disabled={f.name.trim().length < 3 || f.closeHour <= f.openHour}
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
                      regularPrice: toIdr(f.regular).toString(),
                      primePrice: toIdr(f.prime).toString(),
                      timezone: f.timezone,
                      maxSlotsPerHour: f.maxSlotsPerHour,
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
              Box berhasil terdaftar. <a className="btn sm white" href="/host">Lihat Daftar Box</a>
            </div>
          ) : (
            <>
              <p>
                <b>{status?.signature ? 'STB terhubung. Mendaftarkan box...' : 'Menunggu STB terhubung...'}</b> Biarkan STB menyala dan tersambung internet;
                identitas box dicatat otomatis, tidak perlu konfirmasi apa pun.
              </p>
              {status?.signature && (
                <table><tbody>
                  <tr><th>Box</th><td className="mono">{device}</td></tr>
                  <tr><th>Identitas TV</th><td><Hash v={status.edidHash} /></td></tr>
                  <tr><th>Identitas WiFi</th><td><Hash v={status.wifiBssidHash} /></td></tr>
                  <tr><th>Jam Buka</th><td className="mono">{hh(f.openHour)} - {hh(f.closeHour % 24)}</td></tr>
                </tbody></table>
              )}
              {!polling && <button className="btn" onClick={() => setPollStart(Date.now())}>Cek Lagi</button>}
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
              <div className="card g">
                <div className="muted">Saldo Bisa Ditarik</div>
                <div className="big mono">{idr(d.summary.availableIdr)}</div>
              </div>
              <div className="card y">
                <div className="muted">Masa Tunggu</div>
                <div className="big mono">{idr(d.summary.pendingIdr)}</div>
                <p className="muted">Pendapatan masuk saldo setelah masa verifikasi selesai tanpa sengketa.</p>
              </div>
              <div className="card b">
                <div className="muted">Total Pendapatan · Sudah Ditarik</div>
                <div className="big mono">{idr(d.summary.totalEarnedIdr)}</div>
                <span className="mono">{idr(d.summary.withdrawnIdr)}</span>
              </div>
            </div>

            <WithdrawForm available={BigInt(d.summary.availableIdr)} onDone={s.reload} />

            {d.withdrawals.length > 0 && (
              <div className="card scroll">
                <h3>Riwayat Penarikan</h3>
                <table>
                  <thead><tr><th>Tanggal</th><th>Nominal</th><th>Rekening</th><th>Status</th></tr></thead>
                  <tbody>{d.withdrawals.map((w) => (
                    <tr key={w.id}>
                      <td>{fmtTime(w.createdAt)}</td><td className="mono">{idr(w.amountIdr)}</td>
                      <td>{w.bankName} · <span className="mono">{w.accountNumber}</span> · {w.accountHolder}</td>
                      <td><Badge kind={W_STATUS[w.status][1]}>{W_STATUS[w.status][0]}</Badge>{w.note && <div className="muted">{w.note}</div>}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}

            <h2>Rincian Pendapatan</h2>
            {d.payouts.length === 0 ? <div className="state">Belum ada pendapatan. Muncul setelah tayangan iklan diverifikasi.</div> : (
              <div className="scroll"><table>
                <thead><tr><th>Kampanye</th><th>Box</th><th>Tayang</th><th>Bagian Anda (80%)</th><th>Status</th><th>Catatan Permanen</th></tr></thead>
                <tbody>{d.payouts.map((p) => {
                  const unlocked = !p.disputed && !p.slashed && now >= Date.parse(p.unlockAt);
                  return (
                    <tr key={p.payoutIdOnchain}>
                      <td className="mono">#{p.campaignId}</td><td>{p.venueName}</td><td className="mono">{p.plays}</td><td className="mono">{idr(p.amountIdr)}</td>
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
  const ok = amount >= 10_000n && amount <= available && f.bankName.trim() && /^[0-9]{5,20}$/.test(f.accountNumber) && f.accountHolder.trim();
  return (
    <div className="card stack">
      <h3>Tarik Saldo ke Rekening</h3>
      <div className="row">
        <div className="field"><label htmlFor="wa">Nominal (Rp, min 10.000)</label><input id="wa" className="mono" inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
        <button className="btn sm white" disabled={available < 10_000n} onClick={() => setF({ ...f, amount: available.toString() })}>Semua</button>
      </div>
      <div className="row">
        <div className="field"><label htmlFor="wb">Bank / E-wallet</label><input id="wb" value={f.bankName} placeholder="BCA" onChange={(e) => setF({ ...f, bankName: e.target.value })} /></div>
        <div className="field"><label htmlFor="wn">Nomor Rekening</label><input id="wn" className="mono" inputMode="numeric" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value.trim() })} /></div>
        <div className="field"><label htmlFor="wh">Nama Pemilik</label><input id="wh" value={f.accountHolder} onChange={(e) => setF({ ...f, accountHolder: e.target.value })} /></div>
      </div>
      <ActionButton
        className="black"
        label={`Ajukan Penarikan ${amount > 0n ? idr(amount) : ''}`}
        disabled={!ok}
        run={() => api('/withdrawals', { body: { amountIdr: amount.toString(), bankName: f.bankName.trim(), accountNumber: f.accountNumber, accountHolder: f.accountHolder.trim() } })}
        onDone={() => { setF({ ...f, amount: '' }); onDone(); }}
      />
      <span className="muted">Penarikan diproses manual oleh admin, biasanya 1x24 jam kerja.</span>
    </div>
  );
}
