'use client';

import { useEffect, useState } from 'react';
import { isAddress, type Address, type Hex } from 'viem';
import { api } from '../lib/api';
import { contracts, errMsg, write, type Wallet } from '../lib/chain';
import { CATEGORY_LABEL, countdown, fmtTime, hh, short, toMicro, usdc } from '../lib/format';
import { ActionButton, Async, Badge, Hash, NeedWallet, Tx, useAsync, useNow } from '../ui';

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
  amountUsdc: string;
  proofRoot: string;
  unlockAt: string;
  disputed: boolean;
  slashed: boolean;
  claimed: boolean;
  txHash: string;
  claimedTxHash: string | null;
}
interface HostData {
  devices: HostDevice[];
  summary: { pendingBalanceUsdc: string; claimableBalanceUsdc: string; totalEarnedUsdc: string };
  pendingPayouts: Payout[];
}

const loadHost = (w: Wallet) => api<HostData>(`/hosts/${w.address}/devices`);

// ---------------- /host ----------------
export function HostList() {
  return <NeedWallet>{(w) => <HostListInner w={w} />}</NeedWallet>;
}

function HostListInner({ w }: { w: Wallet }) {
  const s = useAsync(() => loadHost(w), [w.address], 3000);
  return (
    <div className="stack">
      <div className="row between">
        <h1>Box Saya</h1>
        <a className="btn" href="/host/pair">+ Tambah Box</a>
      </div>
      <Async
        state={s}
        isEmpty={(d) => d.devices.length === 0}
        empty={<><p>Belum ada STB terdaftar di wallet ini.</p><a className="btn" href="/host/pair">Scan QR & Daftarkan Box Pertama</a></>}
      >
        {(d) => (
          <>
            <div className="card y row between">
              <span><b>{d.devices.filter((x) => x.online).length}</b> box online</span>
              <a href="/host/earnings">Claimable: <b className="mono">{usdc(d.summary.claimableBalanceUsdc)} USDC</b></a>
            </div>
            <div className="grid">
              {d.devices.map((dev) => <DeviceCard key={dev.address} w={w} d={dev} reload={s.reload} />)}
            </div>
          </>
        )}
      </Async>
    </div>
  );
}

function DeviceCard({ w, d, reload }: { w: Wallet; d: HostDevice; reload: () => void }) {
  const [edit, setEdit] = useState(false);
  const prime = d.primeHours.map(hh).join(', ') || '-';
  return (
    <div className="card stack">
      <div className="row between">
        <h3>{d.name}</h3>
        <Badge kind={d.status === 'ACTIVE' ? 'ok' : 'warn'}>{d.status}</Badge>
      </div>
      <div className="muted">{CATEGORY_LABEL[d.category]} · {d.locationLabel || '-'}</div>
      <Hash v={d.address} />
      <div className="row">
        <Badge kind={d.online ? 'ok' : 'err'}>{d.online ? 'Online' : 'Offline'}</Badge>
        <Badge kind={d.hdmiConnected ? 'ok' : 'err'}>{d.hdmiConnected ? 'HDMI Terhubung' : 'HDMI Terputus'}</Badge>
        <Badge kind={d.anomalyFlag ? 'err' : 'ok'}>{d.anomalyFlag ? 'BSSID/EDID Anomali' : 'Lokasi Sesuai'}</Badge>
        {!d.registeredOnchain && <Badge kind="warn">Belum On-Chain</Badge>}
      </div>
      <div className="muted">
        TV: {d.edidLabel ?? '-'} · WiFi: {d.wifiSsid ?? '-'} · Heartbeat: {fmtTime(d.lastHeartbeatAt)} · seq {d.lastSeq}
      </div>
      <div>Jam buka <b className="mono">{hh(d.openHour)} - {hh(d.closeHour % 24)}</b> · Prime <span className="mono">{prime}</span></div>
      <div className="mono">Reguler ${usdc(d.regularPrice)} · Prime ${usdc(d.primePrice)} · Maks {d.maxSlotsPerHour} slot/jam</div>
      <div className="row">
        {d.registeredOnchain && (
          <ActionButton
            className={d.status === 'ACTIVE' ? 'red sm' : 'green sm'}
            label={d.status === 'ACTIVE' ? 'Jeda Box' : 'Aktifkan Box'}
            run={(sent) => write(w, contracts.registry, 'setActive', [d.address, d.status !== 'ACTIVE'], sent)}
            onDone={reload}
          />
        )}
        <button className="btn sm white" onClick={() => setEdit(!edit)}>Edit Jadwal & Tarif</button>
      </div>
      {edit && <EditDevice w={w} d={d} onDone={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function EditDevice({ w, d, onDone }: { w: Wallet; d: HostDevice; onDone: () => void }) {
  const [f, setF] = useState({
    openHour: d.openHour,
    closeHour: d.closeHour,
    primeHours: d.primeHours.join(','),
    regular: usdc(d.regularPrice),
    prime: usdc(d.primePrice),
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
        <div className="field"><label htmlFor="er">Tarif Reguler (USDC)</label><input id="er" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} /></div>
        <div className="field"><label htmlFor="epr">Tarif Prime (USDC)</label><input id="epr" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} /></div>
      </div>
      <ActionButton
        label="Simpan"
        run={() =>
          api(`/devices/${d.address}`, {
            method: 'PATCH',
            wallet: w,
            body: {
              openHour: f.openHour,
              closeHour: f.closeHour,
              maxSlotsPerHour: f.maxSlotsPerHour,
              primeHours: f.primeHours.split(',').map((x) => x.trim()).filter(Boolean).map(Number),
              regularPrice: toMicro(f.regular),
              primePrice: toMicro(f.prime),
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
  return <NeedWallet>{(w) => <PairWizard w={w} />}</NeedWallet>;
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

function PairWizard({ w }: { w: Wallet }) {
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
    regular: '0.05',
    prime: '0.10',
    maxSlotsPerHour: 12,
  });
  const [err, setErr] = useState('');
  const [status, setStatus] = useState<PairStatus | null>(null);
  const [pollStart, setPollStart] = useState(0);
  const [txHash, setTxHash] = useState<string | null>(null);
  const now = useNow(1000);

  // Langkah 3: polling pairing-status tiap 2 detik, timeout 120 detik.
  const polling = step === 3 && !status?.signature && !status?.registered && now - pollStart < 120_000;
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
        {['1. Scan QR STB', '2. Profil Tempat Usaha', '3. Konfirmasi On-Chain'].map((t, i) => (
          <span key={t} className={step === i + 1 ? 'on' : ''}>{t}</span>
        ))}
      </div>

      {step === 1 && (
        <div className="card">
          <p className="muted">Scan kamera belum tersedia di prototype; tempel isi QR atau isi manual.</p>
          <div className="field">
            <label htmlFor="qr">Isi QR (JSON / URL)</label>
            <input id="qr" className="mono" value={qr} placeholder='{"device":"0x...","code":"A7K9P2"}' onChange={(e) => {
              setQr(e.target.value);
              const p = parseQr(e.target.value);
              if (p) { setDevice(p.device); setCode(p.code.toUpperCase()); }
            }} />
          </div>
          <div className="field"><label htmlFor="code">Kode Pairing (6 Karakter)</label><input id="code" className="mono" value={code} maxLength={6} onChange={(e) => setCode(e.target.value.toUpperCase())} /></div>
          <div className="field"><label htmlFor="dev">Alamat Perangkat (0x...)</label><input id="dev" className="mono" value={device} onChange={(e) => setDevice(e.target.value.trim())} /></div>
          {!devOk && device && <div className="alert">Alamat perangkat tidak valid.</div>}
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
            <div className="field"><label htmlFor="rp">Tarif Reguler / tayang (USDC)</label><input id="rp" value={f.regular} onChange={(e) => setF({ ...f, regular: e.target.value })} /></div>
            <div className="field"><label htmlFor="pp">Tarif Prime / tayang (USDC)</label><input id="pp" value={f.prime} onChange={(e) => setF({ ...f, prime: e.target.value })} /></div>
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
                    wallet: w,
                    body: {
                      hostAddress: w.address,
                      pairingCode: code,
                      name: f.name.trim(),
                      category: f.category,
                      locationLabel: f.locationLabel.trim(),
                      openHour: f.openHour,
                      closeHour: f.closeHour,
                      primeHours: f.primeHours.filter((h) => h >= f.openHour && h < f.closeHour),
                      regularPrice: toMicro(f.regular),
                      primePrice: toMicro(f.prime),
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
          {status?.registered || txHash ? (
            <div className="ok-msg">
              Box Berhasil Terdaftar. <Tx hash={txHash} /> <a className="btn sm white" href="/host">Lihat Daftar Box</a>
            </div>
          ) : !status?.signature ? (
            <>
              <p><b>Menunggu STB menandatangani identitas perangkat...</b> (STB membaca hostAddress lalu menandatangani keccak256(host, chainId, registry))</p>
              {!polling && <button className="btn" onClick={() => setPollStart(Date.now())}>Coba Polling Ulang</button>}
            </>
          ) : (
            <>
              <table><tbody>
                <tr><th>Device</th><td className="mono">{device}</td></tr>
                <tr><th>TV EDID</th><td><Hash v={status.edidHash} /></td></tr>
                <tr><th>WiFi BSSID</th><td><Hash v={status.wifiBssidHash} /></td></tr>
                <tr><th>Jam Buka</th><td className="mono">{hh(f.openHour)} - {hh(f.closeHour % 24)}</td></tr>
                <tr><th>Host</th><td className="mono">{short(status.hostAddress)}</td></tr>
              </tbody></table>
              <ActionButton
                className="black"
                label="Konfirmasi Pendaftaran di Wallet"
                run={(sent) => write(w, contracts.registry, 'registerDevice', [device as Address, status.signature as Hex], sent)}
                onDone={(r) => setTxHash((r as { hash: string }).hash)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------- /host/earnings ----------------
export function HostEarnings() {
  return <NeedWallet>{(w) => <Earnings w={w} />}</NeedWallet>;
}

function Earnings({ w }: { w: Wallet }) {
  const s = useAsync(() => loadHost(w), [w.address], 3000);
  const now = useNow(1000);
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  return (
    <div className="stack">
      <h1>Penghasilan</h1>
      <Async state={s} isEmpty={(d) => d.pendingPayouts.length === 0} empty={<p>Belum ada payout. Payout muncul setelah settlement log valid.</p>}>
        {(d) => {
          // Status dihitung client-side agar Pending otomatis pindah ke Claimable saat countdown habis.
          const isClaimable = (p: Payout) => !p.claimed && !p.disputed && !p.slashed && now >= Date.parse(p.unlockAt);
          const pending = d.pendingPayouts.filter((p) => !p.claimed && !isClaimable(p));
          const claimable = d.pendingPayouts.filter(isClaimable);
          const history = d.pendingPayouts.filter((p) => p.claimed);
          const sum = (xs: Payout[]) => xs.reduce((t, p) => t + BigInt(p.amountUsdc), 0n);
          const selected = claimable.filter((p) => !unchecked.has(p.payoutIdOnchain));
          return (
            <>
              <div className="grid">
                <div className="card y">
                  <div className="muted">Pending Payout</div>
                  <div className="big mono">{usdc(sum(pending))} USDC</div>
                  <p className="muted">Otomatis menjadi Claimable saat waktu tunggu selesai tanpa dispute.</p>
                </div>
                <div className="card g">
                  <div className="muted">Claimable Balance</div>
                  <div className="big mono">{usdc(sum(claimable))} USDC</div>
                  <ActionButton
                    className="black"
                    label={`Claim Semua (${usdc(sum(claimable))} USDC)`}
                    disabled={claimable.length === 0}
                    run={(sent) => write(w, contracts.escrow, 'claim', [claimable.map((p) => BigInt(p.payoutIdOnchain))], sent)}
                    onDone={s.reload}
                  />
                </div>
              </div>

              <h2>Menunggu Pencairan</h2>
              {pending.length === 0 ? <div className="state">Tidak ada payout pending.</div> : (
                <div className="scroll"><table>
                  <thead><tr><th>Payout</th><th>Kampanye</th><th>Box</th><th>Tayang</th><th>USDC (80%)</th><th>Countdown</th><th>Status</th><th>Tx</th></tr></thead>
                  <tbody>{pending.map((p) => (
                    <tr key={p.payoutIdOnchain}>
                      <td className="mono">#{p.payoutIdOnchain}</td><td className="mono">#{p.campaignId}</td><td>{p.venueName}</td><td className="mono">{p.plays}</td>
                      <td className="mono">{usdc(p.amountUsdc)}</td><td className="mono">{p.disputed ? '-' : countdown(Date.parse(p.unlockAt) - now)}</td>
                      <td>{p.disputed ? <Badge kind="err">Dalam Dispute</Badge> : <Badge kind="warn">Menunggu Window</Badge>}</td><td><Tx hash={p.txHash} /></td>
                    </tr>))}</tbody>
                </table></div>
              )}

              <h2>Siap Diklaim</h2>
              {claimable.length === 0 ? <div className="state">Belum ada yang bisa diklaim.</div> : (
                <div className="stack">
                  <table>
                    <thead><tr><th>Pilih</th><th>Payout</th><th>Box</th><th>USDC</th></tr></thead>
                    <tbody>{claimable.map((p) => (
                      <tr key={p.payoutIdOnchain}>
                        <td><input type="checkbox" aria-label={`pilih payout ${p.payoutIdOnchain}`} checked={!unchecked.has(p.payoutIdOnchain)}
                          onChange={() => { const n = new Set(unchecked); n.has(p.payoutIdOnchain) ? n.delete(p.payoutIdOnchain) : n.add(p.payoutIdOnchain); setUnchecked(n); }} /></td>
                        <td className="mono">#{p.payoutIdOnchain}</td><td>{p.venueName}</td><td className="mono">{usdc(p.amountUsdc)}</td>
                      </tr>))}</tbody>
                  </table>
                  <ActionButton label="Claim Terpilih" disabled={selected.length === 0}
                    run={(sent) => write(w, contracts.escrow, 'claim', [selected.map((p) => BigInt(p.payoutIdOnchain))], sent)} onDone={s.reload} />
                </div>
              )}

              <h2>Riwayat Cair</h2>
              {history.length === 0 ? <div className="state">Belum ada riwayat.</div> : (
                <div className="scroll"><table>
                  <thead><tr><th>Payout</th><th>Box</th><th>USDC</th><th>Status</th><th>Tx</th></tr></thead>
                  <tbody>{history.map((p) => (
                    <tr key={p.payoutIdOnchain}>
                      <td className="mono">#{p.payoutIdOnchain}</td><td>{p.venueName}</td><td className="mono">{usdc(p.amountUsdc)}</td>
                      <td>{p.slashed ? <Badge kind="err">Slashed</Badge> : <Badge kind="ok">Claimed</Badge>}</td>
                      <td><Tx hash={p.claimedTxHash ?? p.txHash} /></td>
                    </tr>))}</tbody>
                </table></div>
              )}
            </>
          );
        }}
      </Async>
    </div>
  );
}
