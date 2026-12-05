'use client';

import { useEffect, useState } from 'react';
import { keccak256, toHex, type Hex } from 'viem';
import { api, getAdminKey, setAdminKey } from '../lib/api';
import { contracts, DEMO_MODE, read, write, type Wallet } from '../lib/chain';
import { fmtTime, short, usdc } from '../lib/format';
import { ActionButton, Async, Badge, Hash, Tx, useAsync, useNow, useWallet } from '../ui';

const REASONS = ['HDMI_DISCONNECTED', 'OUTSIDE_OPERATING_HOURS', 'OUTSIDE_CAMPAIGN_SLOT', 'INVALID_SIGNATURE', 'DEVICE_INACTIVE', 'MEDIA_HASH_MISMATCH', 'INVALID_SEQ_REPLAY', 'RATE_LIMIT_EXCEEDED', 'ANOMALY_BSSID_EDID'];
const ADMIN_ROLE = keccak256(toHex('ADMIN_ROLE'));

interface Payout {
  payoutIdOnchain: string;
  campaignId: string;
  deviceAddress: string;
  hostAddress: string;
  plays: number;
  hostAmountUsdc: string;
  proofRoot: string;
  unlockAt: string;
  disputed: boolean;
  slashed: boolean;
  claimed: boolean;
  disputeReason: string | null;
  txHash: string;
}

export default function Admin() {
  const { wallet } = useWallet();
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  // Baca key setelah mount (sessionStorage tidak ada saat SSR; hindari hydration mismatch).
  useEffect(() => {
    const k = getAdminKey();
    setKey(k);
    setHasKey(!!k);
  }, []);
  const [tab, setTab] = useState(1);
  const role = useAsync(
    () => (wallet ? read<boolean>(contracts.escrow, 'hasRole', [ADMIN_ROLE, wallet.address]) : Promise.resolve(false)),
    [wallet?.address],
  );
  const isAdmin = !!role.data && !!wallet;

  return (
    <div className="stack">
      <h1>Panel Admin</h1>
      <div className="card row">
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="k">Admin API Key (x-admin-api-key)</label>
          <input id="k" type="password" className="mono" value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <button className="btn" onClick={() => {
          setAdminKey(key);
          setHasKey(!!key);
        }}>Simpan Key</button>
        <Badge kind={isAdmin ? 'ok' : 'err'}>{wallet ? (isAdmin ? 'Wallet punya ADMIN_ROLE' : `${short(wallet.address)} tanpa ADMIN_ROLE`) : 'Wallet belum terhubung'}</Badge>
      </div>
      {!isAdmin && <div className="alert">Aksi on-chain (dispute, moderasi) butuh wallet ber-ADMIN_ROLE. {DEMO_MODE && 'Tabel log ditolak tetap terbuka read-only (DEMO_MODE).'}</div>}
      <div className="steps">
        {['1. Log Ditolak Live', '2. Settle Queue', '3. Dispute', '4. Moderasi'].map((t, i) => (
          <button key={t} className={`btn sm ${tab === i + 1 ? 'black' : 'white'}`} onClick={() => setTab(i + 1)}>{t}</button>
        ))}
      </div>
      {tab === 1 && <RejectedLogs />}
      {tab === 2 && (hasKey ? <SettleQueue /> : <div className="state">Isi Admin API Key dulu.</div>)}
      {tab === 3 && (hasKey ? <Disputes wallet={isAdmin ? wallet : null} /> : <div className="state">Isi Admin API Key dulu.</div>)}
      {tab === 4 && <Moderation wallet={isAdmin ? wallet : null} hasKey={hasKey} />}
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
            <thead><tr><th>Waktu</th><th>Box</th><th>Kampanye</th><th>Alasan</th><th>hpd_state</th><th>seq</th></tr></thead>
            <tbody>{d.logs.map((l) => (
              <tr key={l.id} className={now - Date.parse(l.createdAt) < 5000 ? 'fresh' : ''}>
                <td>{fmtTime(l.createdAt)}<br /><span className="muted">played {fmtTime(l.playedAt)}</span></td>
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
  const s = useAsync(() => api<{ unsettled: { campaignId: string; deviceAddress: string; venueName: string; unsettledPlays: number; estimatedGrossUsdc: string }[] }>('/admin/settlement-queue', { admin: true }), [], 5000);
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
          <table>
            <thead><tr><th>Kampanye</th><th>Box</th><th>Tayang</th><th>Estimasi Gross</th><th>Aksi</th></tr></thead>
            <tbody>{d.unsettled.map((u) => (
              <tr key={`${u.campaignId}-${u.deviceAddress}`}>
                <td className="mono">#{u.campaignId}</td><td>{u.venueName}<br /><span className="mono muted">{short(u.deviceAddress)}</span></td>
                <td className="mono">{u.unsettledPlays}</td><td className="mono">{usdc(u.estimatedGrossUsdc)} USDC</td>
                <td><ActionButton className="sm" label="Settle Sekarang (Demo)" run={() => settle({ campaignId: u.campaignId, deviceAddress: u.deviceAddress })} onDone={done} /></td>
              </tr>))}</tbody>
          </table>
        )}
      </Async>
      {result && (
        <div className="card g stack">
          <b>{result.settledCount} batch di-settle</b>
          {result.settlements.map((x: any) => (
            <div key={x.payoutIdOnchain} className="mono">
              payout #{x.payoutIdOnchain} · {x.plays} tayang · host {usdc(x.hostAmountUsdc)} · fee {usdc(x.feeAmountUsdc)} · unlock {fmtTime(x.unlockAt)} · root <Hash v={x.proofRoot} /> · <Tx hash={x.txHash} />
            </div>
          ))}
          {result.skipped?.map((x: any) => <div key={`${x.campaignId}-${x.deviceAddress}`} className="alert">Dilewati #{x.campaignId} {short(x.deviceAddress)}: {x.reason}</div>)}
          <a className="btn sm white" href="/host/earnings">Lihat countdown di Penghasilan Host</a>
        </div>
      )}
    </div>
  );
}

function Disputes({ wallet }: { wallet: Wallet | null }) {
  const s = useAsync(() => api<{ pendingPayouts: Payout[] }>('/admin/settlement-queue', { admin: true }), [], 4000);
  const now = useNow(1000);
  const flag = async (p: Payout, sent: (h: Hex) => void) => {
    const reason = window.prompt('Alasan / URL bukti dispute (di-hash jadi evidenceHash):');
    if (!reason) throw new Error('Dibatalkan.');
    const evidenceHash = keccak256(toHex(reason));
    const { hash } = await write(wallet!, contracts.escrow, 'flagDispute', [BigInt(p.payoutIdOnchain), evidenceHash], sent);
    return api(`/admin/disputes/${p.payoutIdOnchain}/flag`, { admin: true, body: { evidenceHash, reason, txHash: hash } });
  };
  const resolve = async (p: Payout, slash: boolean, sent: (h: Hex) => void) => {
    const { hash } = await write(wallet!, contracts.escrow, 'resolveDispute', [BigInt(p.payoutIdOnchain), slash], sent);
    return api(`/admin/disputes/${p.payoutIdOnchain}/resolve`, { admin: true, body: { slash, txHash: hash } });
  };
  return (
    <div className="card stack">
      <h3>Payout dalam Challenge Window / Dispute</h3>
      <Async state={s} isEmpty={(d) => d.pendingPayouts.length === 0} empty={<p>Tidak ada payout aktif.</p>}>
        {(d) => (
          <div className="scroll"><table>
            <thead><tr><th>Payout</th><th>Kampanye</th><th>Host</th><th>USDC</th><th>Unlock</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>{d.pendingPayouts.map((p) => {
              const locked = now < Date.parse(p.unlockAt);
              return (
                <tr key={p.payoutIdOnchain}>
                  <td className="mono">#{p.payoutIdOnchain}</td><td className="mono">#{p.campaignId}</td><td className="mono">{short(p.hostAddress)}</td>
                  <td className="mono">{usdc(p.hostAmountUsdc)}</td><td>{fmtTime(p.unlockAt)}</td>
                  <td>{p.disputed ? <Badge kind="err">Disputed</Badge> : <Badge kind="warn">Window</Badge>}{p.disputeReason && <div className="muted">{p.disputeReason}</div>}</td>
                  <td className="stack">
                    {!p.disputed && (
                      <ActionButton className="sm" label="Flag Dispute" disabled={!wallet || !locked} run={(sent) => flag(p, sent)} onDone={s.reload} />
                    )}
                    {p.disputed && (
                      <>
                        <ActionButton className="sm red" label="Slash (Kembalikan ke Pengiklan)" disabled={!wallet} confirm={`Slash payout #${p.payoutIdOnchain}? Dana kembali ke escrow pengiklan.`} run={(sent) => resolve(p, true, sent)} onDone={s.reload} />
                        <ActionButton className="sm green" label="Unlock (Bebaskan ke Host)" disabled={!wallet} confirm={`Bebaskan payout #${p.payoutIdOnchain} ke host?`} run={(sent) => resolve(p, false, sent)} onDone={s.reload} />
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

function Moderation({ wallet, hasKey }: { wallet: Wallet | null; hasKey: boolean }) {
  const camps = useAsync(async () => {
    const { campaigns } = await api<{ campaigns: { id: string; title: string; mediaUrl: string; mediaType: string; status: string; advertiser: string; moderationReason: string | null }[] }>('/campaigns');
    const actives = await Promise.all(campaigns.map((c) => read<readonly [string, string, bigint, bigint, bigint, boolean]>(contracts.escrow, 'campaigns', [BigInt(c.id)])));
    return campaigns.map((c, i) => ({ ...c, onchainActive: actives[i][5] }));
  }, [], 5000);
  const devs = useAsync(() => api<{ devices: { address: string; name: string; status: string; hdmiConnected: boolean; online: boolean }[] }>('/devices?status=ALL'), [], 5000);

  const setCampaign = async (id: string, active: boolean, sent: (h: Hex) => void) => {
    await write(wallet!, contracts.escrow, 'setActive', [BigInt(id), active], sent);
    return api(`/admin/campaigns/${id}/moderate`, { method: 'PATCH', admin: true, body: { status: active ? 'ACTIVE' : 'PAUSED' } });
  };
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
                  <td>{c.title}<br />{c.mediaUrl && (c.mediaType === 'IMAGE' ? <img src={c.mediaUrl} alt="" style={{ height: 48, border: '2px solid #111' }} /> : <a href={c.mediaUrl} target="_blank" rel="noreferrer">video</a>)}</td>
                  <td className="mono">{short(c.advertiser)}</td>
                  <td><Badge kind={c.status === 'ACTIVE' ? 'ok' : c.status === 'PAUSED' ? 'warn' : 'err'}>{c.status}</Badge> <span className="muted">on-chain {c.onchainActive ? 'aktif' : 'nonaktif'}</span>{c.moderationReason && <div className="muted">{c.moderationReason}</div>}</td>
                  <td className="row">
                    <ActionButton className={`sm ${c.onchainActive ? 'red' : 'green'}`} label={c.onchainActive ? 'Nonaktifkan Kampanye' : 'Aktifkan Kampanye'} disabled={!wallet || !hasKey}
                      run={(sent) => setCampaign(c.id, !c.onchainActive, sent)} onDone={camps.reload} />
                    {c.status !== 'REJECTED' && c.status !== 'ENDED' && <ActionButton className="sm white" label="Tolak (Off-Chain)" disabled={!hasKey} run={() => reject(c.id)} onDone={camps.reload} />}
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
                    <ActionButton className={`sm ${x.status === 'ACTIVE' ? 'red' : 'green'}`} label={x.status === 'ACTIVE' ? 'Nonaktifkan Box' : 'Aktifkan Box'} disabled={!wallet}
                      run={(sent) => write(wallet!, contracts.registry, 'setActive', [x.address, x.status !== 'ACTIVE'], sent)} onDone={devs.reload} />
                  )}</td>
                </tr>))}</tbody>
            </table>
          )}
        </Async>
      </div>
    </div>
  );
}
