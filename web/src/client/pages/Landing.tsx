'use client';

import { api } from '../lib/api';
import { fmtTime, idr } from '../lib/format';
import { Hash, Tx, useAsync } from '../ui';

interface Stats {
  activeDevices: number;
  onlineDevices: number;
  verifiedPlaysTotal: number;
  rejectedPlaysTotal: number;
  totalEscrowUsdc: string;
  settledPayoutUsdc: string;
  activeCampaigns: number;
  recentProofs: { logId: string; campaignId: string; venueName: string; playedAt: number; screenshotUrl: string | null; proofRoot: string | null; txHash: string | null }[];
}

/** Counter jaringan: data real only; disembunyikan bila semua 0 atau API gagal (R-17/R-18). */
function LiveCounter() {
  const s = useAsync(() => api<Stats>('/public/stats'), [], 10_000);
  const d = s.data;
  if (!d || s.error) return null;
  if (!d.activeDevices && !d.verifiedPlaysTotal && d.settledPayoutUsdc === '0') return null;
  return (
    <section className="stack">
      <h2>Jaringan Live</h2>
      <div className="grid">
        <div className="card y"><div className="muted">Layar Aktif</div><div className="big mono">{d.activeDevices}</div><div className="muted">{d.onlineDevices} online</div></div>
        <div className="card g"><div className="muted">Tayangan Terverifikasi</div><div className="big mono">{d.verifiedPlaysTotal}</div><div className="muted">{d.rejectedPlaysTotal} ditolak verifier</div></div>
        <div className="card b"><div className="muted">Total Pendapatan Host</div><div className="big mono">{idr(d.settledPayoutUsdc)}</div><div className="muted">anggaran aktif {idr(d.totalEscrowUsdc)}</div></div>
      </div>
      {d.recentProofs.length > 0 && (
        <div className="card scroll">
          <h3>Bukti Tayang Terbaru</h3>
          <table>
            <thead><tr><th>Waktu</th><th>Venue</th><th>Kampanye</th><th>Screenshot</th><th>Kode Bukti</th><th>Catatan Permanen</th></tr></thead>
            <tbody>
              {d.recentProofs.map((p) => (
                <tr key={p.logId}>
                  <td>{fmtTime(p.playedAt)}</td><td>{p.venueName}</td><td className="mono">#{p.campaignId}</td>
                  <td>{p.screenshotUrl ? <a href={p.screenshotUrl} target="_blank" rel="noreferrer">lihat</a> : '-'}</td>
                  <td><Hash v={p.proofRoot} /></td><td><Tx hash={p.txHash} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function Landing() {
  return (
    <div className="stack">
      <section className="card p">
        <div className="mono muted">MINI-VIDEOTRON · BUKTI TAYANG TERVERIFIKASI</div>
        <h1>Ubah STB Bekas Rp150rb Jadi Layar Iklan UMKM Terverifikasi.</h1>
        <p>
          Pasang di TV hiburan coffeeshop, warkop, barbershop, atau klinik. Setiap tayangan 15 detik diverifikasi langsung
          oleh hardware HDMI. Bayar pakai QRIS / VA / e-wallet, cukup login Google.
        </p>
        <div className="row">
          <a className="btn black" href="/advertiser/new">Pasang Iklan Sekarang</a>
          <a className="btn white" href="/host/pair">Daftarkan TV Usaha</a>
        </div>
      </section>

      <section className="grid">
        {[
          ['01 · Pasang STB', 'Host login Google, colokkan STB ke TV & WiFi, masukkan kode pairing, lalu atur jam buka serta tarif slot.', 'y'],
          ['02 · Buat Kampanye', 'Pengiklan memilih lokasi & slot jam (Reguler / Prime), unggah materi, lalu bayar anggaran lewat Midtrans.', 'b'],
          ['03 · Proof-of-Play', 'STB cek HDMI, EDID, BSSID, ambil screenshot, lalu menandatangani setiap log tayang dengan identitas perangkatnya.', 'g'],
          ['04 · Saldo & Tarik', 'Tayangan valid ditagih dan dicatat permanen sebagai bukti. Setelah masa verifikasi, 80% masuk saldo Host dan bisa ditarik ke rekening.', 'o'],
        ].map(([t, d, c]) => (
          <div key={t} className={`card ${c}`}><h3>{t}</h3><p>{d}</p></div>
        ))}
      </section>

      <section className="grid">
        <div className="card">
          <h3>Verifikasi Hardware Berlapis</h3>
          <p>HDMI hpd_state · EDID TV · Kunci WiFi BSSID · Screenshot PixelCopy · Filter jam operasional & slot kampanye.</p>
          <p className="muted">Keterbatasan: TV yang dimatikan lewat remote masih terbaca menyala. Mitigasi: jam operasional toko, HDMI-CEC, dan masa verifikasi untuk sengketa.</p>
        </div>
        <div className="card">
          <h3>Ekonomi 80 / 20</h3>
          <p>80% untuk Host, 20% Platform. Anggaran pengiklan hanya terpotong untuk tayangan yang lolos verifikasi.</p>
          <p className="muted">Tanpa deposit untuk Host. Pendapatan masuk saldo setelah masa verifikasi singkat (demo 30 detik), lalu bisa ditarik ke rekening.</p>
        </div>
      </section>

      <LiveCounter />
    </div>
  );
}
