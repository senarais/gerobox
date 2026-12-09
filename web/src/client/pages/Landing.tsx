'use client';

import { useEffect } from 'react';
import { Economy } from '../Economy';
import { Hero } from '../Hero';
import { HowItWorks } from '../HowItWorks';
import { Logo } from '../Logo';

function LiveCounter() {
  return (
    <section className="proof-wrap">
      <div className="stb-cta-shell">
        <div className="stb-cta">
          <div className="stb-cta-bar">
            <div className="stb-cta-pins" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="stb-cta-led">LIVE</span>
          </div>

          <div className="stb-cta-body">
            <div className="stb-cta-copy">
              <h2>Setiap Iklan Ada Buktinya.</h2>
              <p>Data langsung dari STB aktif. Hanya tayangan terverifikasi yang masuk hitungan.</p>
              <a className="btn white" href="/advertiser/new">Pasang Iklan</a>
            </div>
            <div className="stb-cta-media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/watching-tv.jpg" alt="Pengunjung menonton tayangan iklan di TV tempat usaha" />
            </div>
          </div>
        </div>
        <div className="stb-cta-feet" aria-hidden="true">
          <span />
          <span />
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="foot">
      <div>
        <Logo variant="gelap" />
        <p>Jaringan iklan TV tempat usaha berbasis STB bekas.</p>
      </div>
      <nav aria-label="Untuk Pemilik TV">
        <h3>Pemilik TV</h3>
        <a href="/host">STB Saya</a>
        <a href="/host/pair">Pasang STB</a>
        <a href="/host/earnings">Penghasilan</a>
      </nav>
      <nav aria-label="Untuk Pengiklan">
        <h3>Pengiklan</h3>
        <a href="/advertiser">Kampanye Saya</a>
        <a href="/advertiser/new">Buat Iklan</a>
      </nav>
      <div>
        <h3>Mulai Sekarang</h3>
        <p>Punya TV di tempat usaha? Hubungkan STB dan mulai terima iklan.</p>
        <a className="btn white" href="/host/pair">Daftarkan TV Saya</a>
      </div>
      <small>© 2026 gerobox</small>
    </footer>
  );
}

export default function Landing() {
  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
    return () => {
      if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
    };
  }, []);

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
