'use client';

import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { Economy } from '../Economy';
import { Hero } from '../Hero';
import { HowItWorks } from '../HowItWorks';
import { Logo } from '../Logo';
import { useAsync } from '../ui';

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
    <section className="proof">
      <div className="proof-copy">
        <h2>Setiap Iklan Ada Buktinya.</h2>
        <p>
          Angka di layar ini datang langsung dari STB yang sudah terpasang. Iklan baru dihitung setelah lolos
          pengecekan, jadi uang pengiklan hanya terpakai untuk iklan yang benar-benar tampil.
        </p>
        <a className="btn white" href="/advertiser/new">Pasang Iklan</a>
      </div>
      <div className="laptop">
        <div className="lap-screen">
          <h3>Sedang Berjalan</h3>
          <dl className="lap-stats">
            <div><dt>TV Aktif</dt><dd>{d.activeDevices}</dd></div>
            <div><dt>Iklan Sudah Tampil</dt><dd>{d.verifiedPlaysTotal}</dd></div>
          </dl>
          {d.recentProofs.length > 0 && (
            <>
              <h4>Iklan Terakhir Tampil</h4>
              <table>
                <thead><tr><th>Waktu</th><th>Tempat</th><th>Iklan</th></tr></thead>
                <tbody>
                  {d.recentProofs.slice(0, 5).map((p) => (
                    <tr key={p.logId}><td>{fmtTime(p.playedAt)}</td><td>{p.venueName}</td><td>#{p.campaignId}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
        <div className="lap-base" aria-hidden="true" />
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <div>
        <Logo variant="gelap" />
        <p>Iklan untuk usaha kecil, tampil di TV tempat usaha lewat STB bekas.</p>
      </div>
      <nav aria-label="Untuk Pemilik TV">
        <h3>Pemilik TV</h3>
        <a href="/host">Halaman Saya</a>
        <a href="/host/pair">Pasang STB</a>
        <a href="/host/earnings">Penghasilan</a>
      </nav>
      <nav aria-label="Untuk Pengiklan">
        <h3>Pengiklan</h3>
        <a href="/advertiser">Halaman Saya</a>
        <a href="/advertiser/new">Buat Iklan</a>
      </nav>
      <div>
        <h3>Mulai Sekarang</h3>
        <p>Punya TV di tempat usaha? Tampilkan iklan di situ dan dapatkan 80% dari setiap iklan yang tampil.</p>
        <a className="btn white" href="/host/pair">Daftarkan TV Saya</a>
      </div>
      <small>© 2026 gerobox</small>
    </footer>
  );
}

export default function Landing() {
  return (
    <div>
      <Hero />

      <HowItWorks />

      {/* Lembaran krem yang naik menimpa "Cara kerja". */}
      <div className="sheet">
        <Economy />

        <LiveCounter />

        <Footer />
      </div>
    </div>
  );
}
