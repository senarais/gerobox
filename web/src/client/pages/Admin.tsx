'use client';

import { useEffect, useState } from 'react';
import { api, getAdminKey, setAdminKey } from '../lib/api';
import { DEMO_MODE } from '../lib/chain';
import { fmtTime, idr, short } from '../lib/format';
import { ActionButton, Async, Badge, Hash, Tx, useAsync, useNow, useUser } from '../ui';
import { PAY_STATUS } from './Advertiser';

const REASONS = ['HDMI_DISCONNECTED', 'OUTSIDE_OPERATING_HOURS', 'OUTSIDE_CAMPAIGN_SLOT', 'INVALID_SIGNATURE', 'DEVICE_INACTIVE', 'MEDIA_HASH_MISMATCH', 'INVALID_SEQ_REPLAY', 'RATE_LIMIT_EXCEEDED', 'ANOMALY_BSSID_EDID'];

interface Payout {
  payoutIdOnchain: string;
  campaignId: string;
  deviceAddress: string;
  hostAddress: string;
  plays: number;
  hostAmountIdr: string;
  proofRoot: string;
  unlockAt: string;
  disputed: boolean;
  slashed: boolean;
  disputeReason: string | null;
  txHash: string;
}

export default function Admin() {
  const { user } = useUser();
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  // Baca key setelah mount (sessionStorage tidak ada saat SSR; hindari hydration mismatch).
  useEffect(() => {
    const k = getAdminKey();
    setKey(k);
    setHasKey(!!k);
  }, []);
  const [tab, setTab] = useState(1);
  // Semua aksi admin dijalankan server (operator); cukup login Google admin atau API key.
  const allowed = !!user?.isAdmin || hasKey;
  const locked = <div className="state">Masuk dengan akun Google admin atau isi Admin API Key.</div>;

  return (
    <div className="stack">
      <h1>Panel Admin</h1>
      <div className="card form-row">
        <div className="field">
          <label htmlFor="k">Admin API Key (opsional)</label>
          <input id="k" type="password" className="mono" value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <button type="button" className="btn" onClick={() => {
          setAdminKey(key);
          setHasKey(!!key);
        }}>Simpan Key</button>
        <Badge kind={allowed ? 'ok' : 'err'}>{user?.isAdmin ? `Admin: ${user.email}` : hasKey ? 'Akses via API key' : 'Bukan admin'}</Badge>
      </div>
      {!allowed && DEMO_MODE && <div className="alert">Tabel log ditolak tampil read-only di mode demo.</div>}
      <div className="tabs" role="tablist" aria-label="Menu Admin">
        {['Log Ditolak', 'Antrean Settle', 'Sengketa', 'Moderasi', 'Penarikan', 'Pembayaran'].map((t, i) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === i + 1}
            className={`btn sm ${tab === i + 1 ? 'black' : 'white'}`}
            onClick={() => setTab(i + 1)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 1 && <RejectedLogs />}
      {tab === 2 && (allowed ? <SettleQueue /> : locked)}
      {tab === 3 && (allowed ? <Disputes /> : locked)}
      {tab === 4 && (allowed ? <Moderation /> : locked)}
      {tab === 5 && (allowed ? <Withdrawals /> : locked)}
      {tab === 6 && (allowed ? <Payments /> : locked)}
    </div>
  );
}

function RejectedLogs() {
  const [reason, setReason] = useState('');
  const [auto, setAuto] = useState(true);
  const now = useNow(1000);
  const s = useAsync(
    () => api<{ logs: { id: string; deviceAddress: string; venueName: string; campaignId: string; seq: string; playedAt: number; hdmiConnected: boolean; rejectReason: string; createdAt: string }[] }>(
      `/admin/rejected-logs?limit=100${reason ? `&reason=${reason}` : ''}`, { admin: true }),
    [reason],
    auto ? 3000 : undefined,
  );
  return (
    <div className="card stack">
      <div className="row">
        <select aria-label="Filter alasan" value={reason} onChange={(e) => setReason(e.target.value)} style={{ maxWidth: 320 }}>
          <option value="">Semua</option>{REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <button className={`btn sm ${auto ? 'green' : 'white'}`} onClick={() => setAuto(!auto)}>Auto-Refresh: {auto ? 'Aktif' : 'Jeda'}</button>
      </div>
      <Async state={s} isEmpty={(d) => d.logs.length === 0} empty={<p>Belum ada log ditolak.</p>}>
        {(d) => (
          <div className="scroll"><table>
            <thead><tr><th>Waktu</th><th>STB</th><th>Kampanye</th><th>Alasan</th><th>HDMI</th><th>Seq</th></tr></thead>
            <tbody>{d.logs.map((l) => (
              <tr key={l.id} className={now - Date.parse(l.createdAt) < 5000 ? 'fresh' : ''}>
                <td>{fmtTime(l.createdAt)}<br /><span className="muted">Tayang {fmtTime(l.playedAt)}</span></td>
                <td>{l.venueName}<br /><span className="mono muted">{short(l.deviceAddress)}</span></td>
                <td className="mono">#{l.campaignId}</td>
                <td><Badge kind="err">{l.rejectReason}</Badge></td>
                <td className="mono">{l.hdmiConnected ? 1 : 0}</td>
                <td className="mono">{l.seq}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Async>
    </div>
  );
}

function SettleQueue() {
  const s = useAsync(() => api<{ unsettled: { campaignId: string; deviceAddress: string; venueName: string; unsettledPlays: number; estimatedGrossIdr: string }[] }>('/admin/settlement-queue', { admin: true }), [], 5000);
  const [result, setResult] = useState<any>(null);
  const settle = (body: object) => api('/admin/settle', { admin: true, body });
  const done = (r: unknown) => { setResult(r); s.reload(); };
  return (
    <div className="card stack">
      <div className="row between">
        <h3>Antrean Log Valid Belum Settle</h3>
        <ActionButton className="black" label="Settle Semua Batch" run={() => settle({})} onDone={done} />
      </div>
      <Async state={s} isEmpty={(d) => d.unsettled.length === 0} empty={<p>Tidak ada log valid yang menunggu settlement.</p>}>
        {(d) => (
          <div className="scroll"><table>
            <thead><tr><th>Kampanye</th><th>STB</th><th>Tayang</th><th>Estimasi Gross</th><th>Aksi</th></tr></thead>
            <tbody>{d.unsettled.map((u) => (
              <tr key={`${u.campaignId}-${u.deviceAddress}`}>
                <td className="mono">#{u.campaignId}</td><td>{u.venueName}<br /><span className="mono muted">{short(u.deviceAddress)}</span></td>
                <td className="mono">{u.unsettledPlays}</td><td className="mono">{idr(u.estimatedGrossIdr)}</td>
                <td><ActionButton className="sm" label="Settle Sekarang" run={() => settle({ campaignId: u.campaignId, deviceAddress: u.deviceAddress })} onDone={done} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Async>
      {result && (
        <div className="card g stack">
          <b>{result.settledCount} batch di-settle</b>
          {result.settlements.map((x: any) => (
            <div key={x.payoutIdOnchain} className="mono">
              payout #{x.payoutIdOnchain} · {x.plays} tayang · host {idr(x.hostAmountIdr)} · fee {idr(x.feeAmountIdr)} · unlock {fmtTime(x.unlockAt)} · root <Hash v={x.proofRoot} /> · <Tx hash={x.txHash} />
            </div>
          ))}
          {result.skipped?.map((x: any) => <div key={`${x.campaignId}-${x.deviceAddress}`} className="alert">Dilewati #{x.campaignId} {short(x.deviceAddress)}: {x.reason}</div>)}
          <a className="btn sm white" href="/host/earnings">Lihat countdown di Penghasilan Host</a>
        </div>
      )}
    </div>
  );
}

function Disputes() {
  const s = useAsync(() => api<{ pendingPayouts: Payout[] }>('/admin/settlement-queue', { admin: true }), [], 4000);
  const now = useNow(1000);
  const flag = async (p: Payout) => {
    const reason = window.prompt('Alasan / URL bukti dispute (hash-nya dicatat on-chain):');
    if (!reason || reason.trim().length < 3) throw new Error('Dibatalkan.');
    return api(`/admin/disputes/${p.payoutIdOnchain}/flag`, { admin: true, body: { reason } });
  };
  const resolve = (p: Payout, slash: boolean) => api(`/admin/disputes/${p.payoutIdOnchain}/resolve`, { admin: true, body: { slash } });
  return (
    <div className="card stack">
      <h3>Payout dalam Masa Verifikasi & Sengketa</h3>
      <Async state={s} isEmpty={(d) => d.pendingPayouts.length === 0} empty={<p>Tidak ada payout aktif.</p>}>
        {(d) => (
          <div className="scroll"><table>
            <thead><tr><th>Payout</th><th>Kampanye</th><th>Host</th><th>Bagian Host</th><th>Unlock</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>{d.pendingPayouts.map((p) => {
              const locked = now < Date.parse(p.unlockAt);
              return (
                <tr key={p.payoutIdOnchain}>
                  <td className="mono">#{p.payoutIdOnchain}</td><td className="mono">#{p.campaignId}</td><td className="mono">{short(p.hostAddress)}</td>
                  <td className="mono">{idr(p.hostAmountIdr)}</td><td>{fmtTime(p.unlockAt)}</td>
                  <td>{p.disputed ? <Badge kind="err">Sengketa</Badge> : <Badge kind="warn">Verifikasi</Badge>}{p.disputeReason && <div className="muted">{p.disputeReason}</div>}</td>
                  <td className="stack">
                    {!p.disputed && (
                      <ActionButton className="sm" label="Tandai Sengketa" disabled={!locked} run={() => flag(p)} onDone={s.reload} />
                    )}
                    {p.disputed && (
                      <>
                        <ActionButton className="sm red" label="Batalkan & Kembalikan Dana" confirm={`Batalkan payout #${p.payoutIdOnchain}? Dana kembali ke anggaran pengiklan.`} run={() => resolve(p, true)} onDone={s.reload} />
                        <ActionButton className="sm green" label="Bebaskan ke Pemilik TV" confirm={`Bebaskan payout #${p.payoutIdOnchain} ke pemilik TV?`} run={() => resolve(p, false)} onDone={s.reload} />
                      </>
                    )}
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Async>
    </div>
  );
}

function Moderation() {
  const camps = useAsync(
    () => api<{ campaigns: { id: string; title: string; mediaUrl: string; mediaType: string; status: string; advertiser: string; moderationReason: string | null }[] }>('/campaigns').then((r) => r.campaigns),
    [],
    5000,
  );
  const devs = useAsync(() => api<{ devices: { address: string; name: string; status: string; hdmiConnected: boolean; online: boolean }[] }>('/devices?status=ALL'), [], 5000);

  const setCampaign = (id: string, active: boolean) =>
    api(`/admin/campaigns/${id}/moderate`, { method: 'PATCH', admin: true, body: { status: active ? 'ACTIVE' : 'PAUSED' } });
  const reject = async (id: string) => {
    const reason = window.prompt('Alasan penolakan kampanye:');
    if (!reason) throw new Error('Dibatalkan.');
    return api(`/admin/campaigns/${id}/moderate`, { method: 'PATCH', admin: true, body: { status: 'REJECTED', reason } });
  };

  return (
    <div className="stack">
      <div className="card scroll">
        <h3>Kampanye</h3>
        <Async state={camps} isEmpty={(d) => d.length === 0} empty={<p>Belum ada kampanye.</p>}>
          {(d) => (
            <table>
              <thead><tr><th>ID</th><th>Materi</th><th>Pengiklan</th><th>Status</th><th>Aksi</th></tr></thead>
              <tbody>{d.map((c) => (
                <tr key={c.id}>
                  <td className="mono">#{c.id}</td>
                  <td>{c.title}<br />{c.mediaUrl && (c.mediaType === 'IMAGE' ? <img src={c.mediaUrl} alt="" className="thumb" /> : <a href={c.mediaUrl} target="_blank" rel="noreferrer">video</a>)}</td>
                  <td className="mono">{short(c.advertiser)}</td>
                  <td><Badge kind={c.status === 'ACTIVE' ? 'ok' : c.status === 'PAUSED' ? 'warn' : 'err'}>{c.status}</Badge>{c.moderationReason && <div className="muted">{c.moderationReason}</div>}</td>
                  <td className="row">
                    {(c.status === 'ACTIVE' || c.status === 'PAUSED') && (
                      <ActionButton className={`sm ${c.status === 'ACTIVE' ? 'red' : 'green'}`} label={c.status === 'ACTIVE' ? 'Nonaktifkan Kampanye' : 'Aktifkan Kampanye'} confirm={c.status === 'ACTIVE' ? `Nonaktifkan kampanye #${c.id}?` : undefined}
                        run={() => setCampaign(c.id, c.status !== 'ACTIVE')} onDone={camps.reload} />
                    )}
                    {c.status !== 'REJECTED' && c.status !== 'ENDED' && <ActionButton className="sm white" label="Tolak" run={() => reject(c.id)} onDone={camps.reload} />}
                  </td>
                </tr>))}</tbody>
            </table>
          )}
        </Async>
      </div>
      <div className="card scroll">
        <h3>Perangkat</h3>
        <Async state={devs} isEmpty={(d) => d.devices.length === 0} empty={<p>Belum ada perangkat.</p>}>
          {(d) => (
            <table>
              <thead><tr><th>Box</th><th>Status</th><th>Aksi</th></tr></thead>
              <tbody>{d.devices.map((x) => (
                <tr key={x.address}>
                  <td>{x.name}<br /><span className="mono muted">{short(x.address)}</span></td>
                  <td><Badge kind={x.status === 'ACTIVE' ? 'ok' : 'warn'}>{x.status}</Badge> <Badge kind={x.online ? 'ok' : 'err'}>{x.online ? 'Online' : 'Offline'}</Badge> <Badge kind={x.hdmiConnected ? 'ok' : 'err'}>{x.hdmiConnected ? 'HDMI' : 'HDMI Off'}</Badge></td>
                  <td>{(x.status === 'ACTIVE' || x.status === 'PAUSED') && (
                    <ActionButton className={`sm ${x.status === 'ACTIVE' ? 'red' : 'green'}`} label={x.status === 'ACTIVE' ? 'Nonaktifkan Box' : 'Aktifkan Box'} confirm={x.status === 'ACTIVE' ? 'Nonaktifkan box ini?' : undefined}
                      run={() => api(`/devices/${x.address}`, { method: 'PATCH', admin: true, body: { status: x.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' } })} onDone={devs.reload} />
                  )}</td>
                </tr>))}</tbody>
            </table>
          )}
        </Async>
      </div>
    </div>
  );
}

interface WithdrawalRow { id: string; email: string; amountIdr: string; bankName: string; accountNumber: string; accountHolder: string; status: string; note: string | null; createdAt: string }

function Withdrawals() {
  const s = useAsync(() => api<{ withdrawals: WithdrawalRow[] }>('/admin/withdrawals', { admin: true }).then((r) => r.withdrawals), [], 10000);
  const process = (id: string, status: 'PAID' | 'REJECTED') => {
    const note = window.prompt(status === 'PAID' ? 'Catatan transfer (mis. no. referensi bank):' : 'Alasan penolakan:') ?? undefined;
    if (status === 'REJECTED' && !note) throw new Error('Dibatalkan.');
    return api(`/admin/withdrawals/${id}`, { method: 'PATCH', admin: true, body: { status, note } });
  };
  return (
    <div className="card stack scroll">
      <h3>Penarikan Saldo Host</h3>
      <p className="muted">Transfer manual ke rekening pemilik TV, lalu tandai Sudah Ditransfer. Jika ditolak, saldo kembali otomatis.</p>
      <Async state={s} isEmpty={(d) => d.length === 0} empty={<p>Belum ada permintaan penarikan.</p>}>
        {(rows) => (
          <table>
            <thead><tr><th>Tanggal</th><th>Host</th><th>Nominal</th><th>Rekening</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>{rows.map((w) => (
              <tr key={w.id}>
                <td>{fmtTime(w.createdAt)}</td><td>{w.email}</td><td className="mono">{idr(w.amountIdr)}</td>
                <td>{w.bankName} · <span className="mono">{w.accountNumber}</span><br />{w.accountHolder}</td>
                <td><Badge kind={w.status === 'PAID' ? 'ok' : w.status === 'REJECTED' ? 'err' : 'warn'}>{w.status}</Badge>{w.note && <div className="muted">{w.note}</div>}</td>
                <td className="stack">{w.status === 'REQUESTED' && (
                  <>
                    <ActionButton className="sm green" label="Sudah Ditransfer" run={() => process(w.id, 'PAID')} onDone={s.reload} />
                    <ActionButton className="sm red" label="Tolak" confirm="Tolak permintaan penarikan ini?" run={() => process(w.id, 'REJECTED')} onDone={s.reload} />
                  </>
                )}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Async>
    </div>
  );
}

interface PaymentRow { orderId: string; email: string; title: string; grossIdr: string; status: string; midtransStatus: string | null; campaignId: string | null; txHash: string | null; error: string | null; createdAt: string }

function Payments() {
  const s = useAsync(() => api<{ payments: PaymentRow[] }>('/admin/payments', { admin: true }).then((r) => r.payments), [], 10000);
  return (
    <div className="card stack scroll">
      <h3>Pembayaran Midtrans</h3>
      <Async state={s} isEmpty={(d) => d.length === 0} empty={<p>Belum ada order.</p>}>
        {(rows) => (
          <table>
            <thead><tr><th>Order</th><th>Pengiklan</th><th>Nominal</th><th>Status</th><th>Kampanye / Tx</th><th>Aksi</th></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.orderId}>
                <td className="mono">{p.orderId}<br /><span className="muted">{fmtTime(p.createdAt)}</span></td>
                <td>{p.email}<br /><span className="muted">{p.title}</span></td>
                <td className="mono">{idr(p.grossIdr)}</td>
                <td><Badge kind={PAY_STATUS[p.status]?.[1] ?? ''}>{p.status}</Badge> <span className="muted">{p.midtransStatus ?? '-'}</span>{p.error && <div className="alert">{p.error}</div>}</td>
                <td>{p.campaignId ? `#${p.campaignId}` : '-'} <Tx hash={p.txHash} /></td>
                <td>{(p.status === 'FAILED_ONCHAIN' || p.status === 'PAID') && <ActionButton className="sm" label="Ulangi Aktivasi" run={() => api(`/admin/payments/${p.orderId}/retry`, { admin: true, body: {} })} onDone={s.reload} />}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Async>
    </div>
  );
}
