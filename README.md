<div align="center">
  <img src="web/public/brand/gerobox-tv-gerobak-terang.png" alt="Gerobox Logo" width="320" />

  <h3>Ubah STB Bekas Jadi Layar Iklan UMKM dengan Bukti Tayang Terverifikasi</h3>

  <p>
    <a href="https://gerobox-web.vercel.app"><strong>Buka Web App</strong></a> ·
    <a href="#cara-kerja-sistem-arsitektur">Cara Kerja</a> ·
    <a href="#alur-penggunaan-dari-awal-sampai-akhir">Alur Penggunaan</a> ·
    <a href="#cara-memastikan-iklan-benar-benar-tayang-anti-curang">Anti-Curang</a> ·
    <a href="#smart-contract-base-sepolia">Smart Contract</a> ·
    <a href="#cara-menjalankan-di-komputer-lokal">Setup Lokal</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Hardware-ZTE%20B860H%20V5.0%20(Android%2012)-C24116?style=flat-square" alt="Hardware ZTE B860H V5.0" />
    <img src="https://img.shields.io/badge/Android-Kotlin%20%2B%20Media3%20ExoPlayer-2E7D4F?style=flat-square" alt="Android Kotlin" />
    <img src="https://img.shields.io/badge/Web%20%26%20API-Next.js%2016%20%2B%20TypeScript-17191D?style=flat-square" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/Database-Supabase%20Postgres%20%2B%20RPC-3ECF8E?style=flat-square" alt="Supabase" />
    <img src="https://img.shields.io/badge/Pembayaran-Midtrans%20Snap%20(IDR)-005596?style=flat-square" alt="Midtrans" />
    <img src="https://img.shields.io/badge/Blockchain-Base%20Sepolia%20(84532)-0052FF?style=flat-square" alt="Base Sepolia" />
  </p>
</div>

---

## Daftar Isi

1. [Apa itu Gerobox?](#apa-itu-gerobox)
2. [Masalah di Lapangan & Kenapa Pakai Blockchain](#masalah-di-lapangan--kenapa-pakai-blockchain)
3. [Preview & Screenshot Asli](#preview--screenshot-asli)
4. [Cara Kerja Sistem (Arsitektur)](#cara-kerja-sistem-arsitektur)
5. [Alur Penggunaan dari Awal sampai Akhir](#alur-penggunaan-dari-awal-sampai-akhir)
6. [Cara Memastikan Iklan Benar-Benar Tayang (Anti-Curang)](#cara-memastikan-iklan-benar-benar-tayang-anti-curang)
7. [Bagi Hasil 80/20 & Pengaturan Jam Tayang](#bagi-hasil-8020--pengaturan-jam-tayang)
8. [Smart Contract (Base Sepolia)](#smart-contract-base-sepolia)
9. [Teknologi yang Digunakan](#teknologi-yang-digunakan)
10. [Spesifikasi Perangkat STB (Minimum vs Rekomendasi)](#spesifikasi-perangkat-stb-minimum-vs-rekomendasi)
11. [Struktur Folder](#struktur-folder)
12. [Cara Menjalankan di Komputer Lokal](#cara-menjalankan-di-komputer-lokal)

---

## Apa itu Gerobox?

**Gerobox** mengubah **Set-Top Box (STB) bekas** (seperti bekas IndiHome ZTE B860H V5.0 seharga Rp100 ribu sampai Rp200 ribu yang sering menumpuk jadi sampah elektronik) menjadi jaringan layar iklan mini (**DOOH / Digital Out-of-Home**) untuk tempat usaha seperti warung kopi, coffeeshop, barbershop, dan klinik.

Pemilik usaha tidak perlu membeli TV khusus atau mematikan hiburan pelanggan. Gerobox berjalan di TV yang sudah ada dengan **2 mode tampilan**:

- **Overlay Mode (Default)**: Pemilik TV tetap bebas memutar YouTube, Spotify, atau hiburan lain. Layanan latar belakang (`AdOverlayService`) hanya muncul menyisipkan iklan selama 15 detik (*Fullscreen* atau *L-Bar* di pinggir layar), lalu kembali ke hiburan.
- **Dedicated Mode**: TV menampilkan jam dan informasi tempat usaha, lalu memutar iklan *Fullscreen* atau *16:9 Squeeze-Back L-Bar* secara bergantian.

Pengguna tidak perlu paham kripto sama sekali. Pengiklan dan pemilik TV cukup **login pakai akun Google** dan **bayar pakai Rupiah (Midtrans)**. Di balik layar, setiap tayangan ditandatangani langsung oleh perangkat STB (**EIP-712**), dicek oleh server, dan buktinya dicatat ke blockchain **Base Sepolia** agar transparan dan bisa diaudit siapa saja.

---

## Masalah di Lapangan & Kenapa Pakai Blockchain

### Masalah yang Diselesaikan

| Siapa | Masalah Sebelumnya | Solusi Gerobox |
|---|---|---|
| **Pengiklan (UMKM & Brand Lokal)** | Pasang iklan di videotron jalan raya mahal (puluhan hingga ratusan juta), iklan media sosial kurang tepat sasaran untuk pembeli sekitar lokasi, sedangkan spanduk atau brosur tidak punya bukti tayang. | Pilih TV di lokasi usaha dan jam ramai yang diinginkan, bayar pakai **Rupiah via Midtrans**, dan saldo hanya terpotong untuk tayangan yang benar-benar lolos verifikasi beserta bukti screenshot. |
| **Pemilik Tempat Usaha (Host)** | TV di warung atau coffeeshop menyala 10 sampai 14 jam sehari tanpa menghasilkan pemasukan tambahan. Pemilik usaha juga enggan setor deposit di awal atau foto TV manual setiap hari. | Cukup colok STB bekas ke TV dan WiFi, scan QR satu kali, dan dapatkan **80% bagi hasil** secara otomatis tanpa modal awal dan tanpa mengganggu tontonan pelanggan. |

### Kenapa Memakai Blockchain? (Bukan Sekadar Database Biasa)

| Kebutuhan | Peran Blockchain di Gerobox |
|---|---|
| **Identitas Unik Tiap STB** | Setiap STB membuat kunci rahasia sendiri (`secp256k1`) di Android Keystore dan didaftarkan ke kontrak `DeviceRegistry`. Jadi tidak ada pihak yang bisa memalsukan identitas kotak TV orang lain. |
| **Bukti Tayang yang Sulit Dipalsukan** | Tiap kali iklan selesai tayang, STB menandatangani laporan `PlayLog` (format **EIP-712**) berisi status kabel HDMI, ID layar TV, ID WiFi lokasi, nomor urut tayang, dan hash foto layar. |
| **Catatan Audit Terbuka (`proofRoot`)** | Server merangkum laporan tayang yang sah menjadi satu Merkle root (`proofRoot`) lalu mengirimkannya ke kontrak `CampaignEscrow.settle()` di **Base Sepolia**. Pengiklan bisa memverifikasi bahwa jumlah tayangan yang ditagihkan sesuai dengan bukti yang tercatat publik. |
| **Mudah Dipakai Orang Awam** | Pengguna tetap login lewat **Google** dan bertransaksi dengan **Rupiah**. Server bertindak sebagai operator pengirim transaksi ke blockchain (`OPERATOR_ROLE` & `AGGREGATOR_ROLE`), sehingga pengguna tidak pernah direpotkan urusan wallet atau gas fee. |

---

## Preview & Screenshot Asli

Semua gambar di bawah diambil langsung dari web produksi (`gerobox-web.vercel.app`) dan perangkat keras **STB ZTE B860H V5.0 (Android 12, resolusi 1920x1080)**:

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Halaman Depan Web (Tema Warung Hangat)</strong><br />
      <img src="docs/screenshots/web-landing.png" alt="Gerobox Web Landing Page" />
    </td>
    <td width="50%" align="center">
      <strong>Tampilan Booting & Cek Awal di STB (TV 1080p)</strong><br />
      <img src="docs/screenshots/stb-splash.png" alt="Gerobox STB SplashView" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Layar Utama STB Saat Menunggu Iklan (TV 1080p)</strong><br />
      <img src="docs/screenshots/stb-player-idle.png" alt="Gerobox STB Player Idle" />
    </td>
    <td width="50%" align="center">
      <strong>Menu Bantuan & Cek Hardware STB (Tekan OK 5x)</strong><br />
      <img src="docs/screenshots/stb-diagnostics.png" alt="Gerobox STB Diagnostics Console" />
    </td>
  </tr>
</table>

<p align="center">
  <strong>Banner Aplikasi di Launcher Android TV</strong><br />
  <img src="android/app/src/main/res/drawable-xhdpi/tv_banner.png" alt="Gerobox Android TV Banner" width="360" />
</p>

---

## Cara Kerja Sistem (Arsitektur)

```mermaid
flowchart LR
    USER["Host & Pengiklan (Web / Login Google)"] -->|"Buat Iklan & Bayar IDR"| PAY["Midtrans Snap"]
    USER -->|"Scan QR & Pantau Saldo"| API["Backend Next.js + Supabase"]
    PAY -->|"Notifikasi Lunas"| API
    STB["STB Android 12 (Pemutar Iklan + Cek Hardware)"] -->|"Ambil Iklan & Lapor Status"| API
    STB -->|"Kirim Foto Layar + Laporan EIP-712"| API
    API -->|"Catat Identitas STB & Merkle proofRoot"| CHAIN["Blockchain Base Sepolia"]
```

Secara singkat, sistem terdiri dari 4 bagian utama:
- **Aplikasi STB (`android/`)**: Memutar iklan (*Overlay* atau *Dedicated*), mengecek kondisi fisik (kabel HDMI, tipe TV, dan WiFi lokasi), mengambil foto layar (`PixelCopy`), dan menandatangani laporan tayang.
- **Web & Server Verifikasi (`web/`)**: Menyediakan halaman untuk pengiklan, pemilik TV, dan admin, menerima pembayaran Midtrans, serta menjalankan 7 aturan pengecekan anti-curang.
- **Database & Penyimpanan (Supabase)**: Menyimpan data perangkat, kampanye, saldo bagi hasil, serta file video dan screenshot bukti tayang.
- **Pencatatan Blockchain (`contracts/`)**: Kontrak `DeviceRegistry` dan `CampaignEscrow` di Base Sepolia untuk menyimpan identitas perangkat dan ringkasan bukti tayang (`proofRoot`).

---

## Alur Penggunaan dari Awal sampai Akhir

```mermaid
sequenceDiagram
    autonumber
    participant User as Host / Pengiklan
    participant STB as STB Android (di TV)
    participant Backend as Server + Midtrans + DB
    participant Chain as Base Sepolia

    Note over User,Chain: 1. Sambungkan STB ke Akun Pemilik TV
    STB-->>User: Munculkan QR Code dan kode pairing
    User->>Backend: Login Google, scan QR, isi jam buka toko
    STB->>Backend: Kirim tanda tangan perangkat + info TV & WiFi
    Backend->>Chain: registerDevice()

    Note over User,Chain: 2. Pasang Iklan & Bayar Pakai Rupiah
    User->>Backend: Pilih lokasi TV, jam tayang, upload materi iklan
    User->>Backend: Bayar lewat Midtrans Snap -> kampanye aktif
    Backend->>Chain: createCampaign()

    Note over User,Chain: 3. Putar Iklan & Verifikasi Otomatis
    STB->>Backend: Ambil daftar iklan & kirim heartbeat berkala
    STB->>STB: Putar iklan 15 detik (cek HDMI + foto layar detik ke-5)
    STB->>Backend: Kirim foto layar + laporan PlayLog (EIP-712)
    Backend->>Backend: Cek 7 aturan anti-curang -> VALID atau DITOLAK

    Note over User,Chain: 4. Bagi Hasil 80/20 & Penarikan Saldo
    Backend->>Chain: settle(plays, proofRoot)
    User->>Backend: Ajukan tarik saldo Rupiah setelah masa tunggu selesai
```

1. **Daftarkan STB**: Pemilik TV menyalakan STB, login Google di web/HP, lalu scan QR yang tampil di layar TV sambil mengisi nama tempat dan jam buka.
2. **Buat Kampanye**: Pengiklan memilih layar yang diinginkan, memilih slot jam (*Reguler* atau *Prime Time*), mengunggah gambar/video iklan, lalu membayar dengan Rupiah lewat Midtrans.
3. **Iklan Tayang & Dicek**: STB memutar iklan selama 15 detik sambil mengecek apakah kabel HDMI tercolok, mengambil bukti foto layar di detik ke-5, dan mengirim laporan bertanda tangan digital ke server.
4. **Bagi Hasil Otomatis**: Server mengelompokkan laporan yang lolos cek, mencatat bukti Merkle `proofRoot` ke blockchain, lalu **80%** pendapatan masuk ke saldo pemilik TV setelah masa tunggu (*challenge window*) berakhir.

---

## Cara Memastikan Iklan Benar-Benar Tayang (Anti-Curang)

Gerobox tidak mengklaim menghitung berapa pasang mata yang menatap TV. Yang dijamin adalah **iklan benar-benar diputar penuh di layar TV asli pada lokasi dan jam yang disepakati**.

### 1. Empat Sinyal Fisik dari Perangkat (Teruji di ZTE B860H V5.0)

1. **Deteksi Kabel HDMI Fisik (`/sys/class/amhdmitx/amhdmitx0/hpd_state`)**:
   Membaca langsung pin fisik port HDMI (`1` berarti terpasang, `0` berarti tercabut) pada detik ke-0, ke-7, dan ke-15. Jika kabel dicabut di tengah iklan, tayangan langsung dibatalkan dan tidak dihitung.
2. **Sidik Jari Layar TV (`Display.getDeviceProductInfo()` / EDID)**:
   Membaca identitas TV yang terhubung (contoh hasil uji nyata di perangkat: `SAMSUNG · SAM · 29108`) agar STB tidak bisa diam-diam dipindahkan ke alat palsu (*dummy HDMI plug*).
3. **Kunci Lokasi WiFi (`WifiManager` BSSID)**:
   Mencatat hash alamat MAC router WiFi tempat usaha agar STB tidak bisa dibawa pulang ke rumah untuk menambang iklan sendiri.
4. **Foto Layar Otomatis (`PixelCopy` API)**:
   Mengambil tangkapan layar beresolusi `640x360` langsung dari pemutar video atau overlay iklan di detik ke-5 tanpa memunculkan popup izin perekaman layar. Fitur ini jalan pada tayangan pertama kampanye maupun saat server mengirim permintaan acak (`captureNonce`).

### 2. Tujuh Pemeriksaan Berurutan di Server ([`playLogVerifier.ts`](web/src/server/verify/playLogVerifier.ts))

Setiap laporan tayang yang masuk ke `POST /api/logs` wajib lolos 7 pengecekan berikut. Jika gagal satu saja, laporan langsung ditolak dan dicatat alasannya:

| Urutan | Yang Dicek Server | Kode Penolakan Jika Gagal |
|---|---|---|
| **1** | Keaslian tanda tangan digital EIP-712 dari STB dan status perangkat aktif di database maupun on-chain | `INVALID_SIGNATURE` / `DEVICE_INACTIVE` |
| **2** | Kabel HDMI harus benar-benar tercolok (`hdmiConnected == true`) | `HDMI_DISCONNECTED` |
| **3** | Jam tayang berada di dalam jam buka tempat usaha (`open_hour` sampai `close_hour`) | `OUTSIDE_OPERATING_HOURS` |
| **4** | Kampanye berstatus `ACTIVE`, terhubung ke STB terkait, belum kadaluarsa, dan masuk slot jam yang dibeli | `OUTSIDE_CAMPAIGN_SLOT` |
| **5** | Hash file video/gambar cocok dengan materi kampanye dan durasi tayang terpenuhi | `MEDIA_HASH_MISMATCH` |
| **6** | Nomor urut (`seq`) selalu naik untuk mencegah kirim ulang laporan lama, serta mematuhi batas jarak waktu dan kuota maksimal per jam (dikunci atomik lewat fungsi database `record_play_log`) | `INVALID_SEQ_REPLAY` / `RATE_LIMIT_EXCEEDED` |
| **7** | Hash EDID TV dan WiFi BSSID cocok dengan data saat pendaftaran awal (ketidakcocokan menandai perangkat sebagai anomali) | `ANOMALY_BSSID_EDID` |

### 3. Keterbatasan Teknis yang Diakui & Solusinya

> **Catatan Uji Nyata**: Saat TV dimatikan lewat remote (mode standby), sebagian TV (seperti TV Samsung yang kami uji) tetap mempertahankan sinyal `hpd_state = 1`.
> **Penanganan 4 Lapis**: (1) Di luar jam buka toko, laporan otomatis ditolak (`OUTSIDE_OPERATING_HOURS`); (2) Fitur HDMI-CEC (*Anynet+*) disarankan aktif saat pemasangan agar STB ikut mati saat TV standby; (3) TV yang dipakai adalah TV hiburan pelanggan yang memang dinyalakan selama toko buka; (4) Adanya masa tunggu (*Challenge Window*) memungkinkan admin membatalkan pembayaran (`flagDispute` & `resolveDispute`) jika ditemukan kejanggalan.

---

## Bagi Hasil 80/20 & Pengaturan Jam Tayang

- **Bayar Sesuai Tayangan Sah**: Saldo kampanye pengiklan hanya berkurang untuk tayangan yang lolos penuh seluruh 7 pemeriksaan di atas.
- **Pengaturan Jam Tayang (Dayparting)**: Setiap layar dibatasi maksimal **12 slot iklan per jam** supaya pelanggan tidak terganggu. Harga dibagi menjadi tarif **Reguler** dan **Prime Time** (jam ramai default: `11:00-13:00` dan `17:00-20:00`).
- **Pembagian 80% / 20%**: Dari setiap total tayangan yang diselesaikan, **80%** menjadi hak pemilik TV (`HOST_BPS = 8000`) dan **20%** untuk biaya operasional platform (`FEE_BPS = 2000`).
- **Tanpa Modal Jaminan di Awal**: Pemilik warung atau kafe tidak perlu menyetor uang jaminan. Sebagai gantinya, penghasilan melewati masa tunggu singkat (`CHALLENGE_WINDOW`: 30 detik pada mode demo, 3 sampai 7 hari pada produksi) sebelum bisa dicairkan.

---

## Smart Contract (Base Sepolia)

Smart contract ditulis dengan **Solidity 0.8.24** dan **OpenZeppelin** menggunakan **Foundry**, serta sudah di-deploy ke **Base Sepolia (`chainId: 84532`)** (detail tersimpan di [`contracts/deployments.json`](contracts/deployments.json)):

| Nama Contract | Alamat di Base Sepolia | Tugas Utama |
|---|---|---|
| **`DeviceRegistry`** | [`0x18B32D450a23c518E2fA19490049B216ee9833B7`](https://sepolia.basescan.org/address/0x18B32D450a23c518E2fA19490049B216ee9833B7) | Menyimpan daftar identitas STB resmi (`registerDevice` dengan cek tanda tangan perangkat & proteksi anti-timpa) serta status aktif/nonaktif (`setActive`). |
| **`CampaignEscrow`** | [`0xae60c38BF68f522C65f8a92c5E12017817d79F51`](https://sepolia.basescan.org/address/0xae60c38BF68f522C65f8a92c5E12017817d79F51) | Mencatat kampanye terbayar (`createCampaign`), menyimpan settlement batch beserta Merkle `proofRoot` (`settle` 80/20 dengan proteksi `usedRoots`), dan mengelola sengketa (`flagDispute`, `resolveDispute`). |

**Konfigurasi Deployment Saat Ini:**
- `HOST_BPS`: `8000` (80%) · `FEE_BPS`: `2000` (20%)
- `CHALLENGE_WINDOW`: `30` detik (demo) · `SETTLE_GRACE_PERIOD`: `60` detik
- Hak akses `OPERATOR_ROLE` dan `AGGREGATOR_ROLE` dijalankan oleh backend agar pengguna akhir tidak perlu mengurus gas fee.

---

## Teknologi yang Digunakan

| Bagian | Teknologi | Kegunaan |
|---|---|---|
| **Aplikasi STB Android** | Kotlin, Android SDK 34 (`minSdk 24`, `targetSdk 31`), Media3 ExoPlayer, OkHttp, ZXing, BouncyCastle (`secp256k1`), `PixelCopy` | Launcher Android TV, pemutar iklan Overlay & Dedicated, pembaca sinyal HDMI/EDID/BSSID, pembuat tanda tangan EIP-712, antrean log offline. |
| **Web & Server API** | Next.js `16.5` (App Router), React `19`, TypeScript `5.7`, `viem`, `zod`, `jose`, Font Awesome, `allo-font` | Halaman Landing, Host, Pengiklan, dan Admin, 29+ API endpoint, 7 aturan verifier, pembuat Merkle root, dan sinkronisasi data on-chain. |
| **Database & Storage** | Supabase PostgreSQL (RLS + fungsi RPC atomik), Supabase Storage (`media` & `screenshots`), Pinata IPFS (opsional) | Penyimpanan aman dengan kunci baris database untuk mencegah kuota slot bentrok atau pengiriman log ganda. |
| **Login & Pembayaran** | Supabase Auth (Google OAuth), Midtrans Snap API + Webhook (IDR) | Masuk 1-klik dengan akun Google dan pembayaran Rupiah (QRIS, VA, E-Wallet). |
| **Smart Contract** | Solidity `0.8.24`, Foundry (`forge`, `anvil`), OpenZeppelin, Base Sepolia | Catatan identitas hardware STB, bukti settlement Merkle, dan aturan dispute. |
| **Perangkat Uji Fisik** | ZTE ZXV10 B860H V5.0 (Amlogic `g12a`, Android 12, WiFi 5 GHz) | Uji langsung cabut-pasang kabel HDMI, pembacaan EDID TV Samsung, screenshot `PixelCopy`, dan navigasi remote TV. |

---

## Spesifikasi Perangkat STB (Minimum vs Rekomendasi)

Aplikasi Gerobox dirancang ringan agar dapat berjalan di STB bekas maupun Android TV Box ekonomis:

| Komponen | Spesifikasi Minimum | Spesifikasi Rekomendasi (Sudah Teruji) |
|---|---|---|
| **Sistem Operasi** | Android 7.0 (API 24, batas minimal untuk `PixelCopy` & Android Keystore) | Android 12 / Android TV (API 31 ke atas, mendukung pembacaan EDID TV via `Display.getDeviceProductInfo()`) |
| **Prosesor / Chipset** | Quad-core ARM dengan decoder video H.264 hardware | Amlogic `g12a` / S905X2 atau setara (memiliki path fisik `/sys/class/amhdmitx/amhdmitx0/hpd_state`) |
| **RAM** | 1 GB (cukup untuk *Dedicated Mode*) | 2 GB atau lebih (lancar untuk *Overlay Mode* di atas YouTube / Spotify) |
| **Penyimpanan** | Minimal 1 GB ruang kosong (untuk APK dan cache iklan maks 500 MB) | 8 GB internal (minimal 2 GB ruang kosong) |
| **Output Video** | HDMI 720p (`1280x720`) | HDMI 1080p (`1920x1080`) + dukungan HDMI-CEC (*Anynet+*) |
| **Koneksi Internet** | WiFi 2.4 GHz atau kabel LAN | WiFi 5 GHz di lokasi tetap untuk *WiFi BSSID Lock* yang stabil |
| **Izin Sistem** | `SYSTEM_ALERT_WINDOW` (Overlay) & `ACCESS_FINE_LOCATION` (WiFi BSSID) | STB dalam kondisi *Unlocked* dengan `hpd_state` terbaca & izin `ACCESS_BACKGROUND_LOCATION` aktif |
| **Contoh Perangkat** | STB Android 7 sampai 11 *unlocked* | **ZTE ZXV10 B860H V5.0** (RAM 2 GB / ROM 8 GB, Android 12, sudah diuji langsung) |

> **Catatan Perangkat Minimum**: Pada STB di bawah Android 12 atau selain chipset Amlogic, aplikasi tetap bisa berjalan. Pengecekan HDMI akan otomatis beralih menggunakan `DisplayManager.getDisplay()`, dan nilai `edidHash` dikirim sebagai `0x00...00` (`ZERO_BYTES32`). Untuk menjalankan *Overlay Mode* di atas aplikasi streaming lain, RAM **2 GB** sangat dianjurkan agar layanan iklan tidak ditutup otomatis oleh sistem Android.

---

## Struktur Folder

```text
.
├── android/                  # Aplikasi Android STB & HP (Kotlin, Gradle)
│   └── app/src/main/
│       ├── assets/fonts/     # Font Allo (Regular, SemiBold, Bold, ExtraBold)
│       └── java/com/depinads/stb/
│           ├── crypto/       # KeyManager (Android Keystore) & Eip712Signer
│           ├── hardware/     # HardwareMonitor (HDMI, EDID, BSSID) & ScreenCapturer (PixelCopy)
│           ├── network/      # ApiClient, HeartbeatManager, LogQueue (tahan offline)
│           ├── playback/     # AdOverlayService (Overlay), AdScheduler, MediaCache
│           └── ui/           # SplashView, NetworkView, PairingView, PlayerView, DiagnosticsDialog
├── contracts/                # Smart Contract Foundry (Base Sepolia)
│   ├── src/                  # DeviceRegistry.sol, CampaignEscrow.sol
│   ├── script/               # Deploy.s.sol
│   ├── test/                 # Unit test Foundry
│   └── deployments.json      # Alamat kontrak dan parameter deploy aktif
├── web/                      # Aplikasi Web & Server API Next.js 16 + Supabase
│   ├── src/app/              # Halaman (/, /host, /advertiser, /admin) & route /api/*
│   ├── src/client/           # Komponen UI Warung Hangat dan halaman dashboard
│   ├── src/server/           # Verifier 7 aturan, aggregator Merkle, client blockchain, services
│   ├── supabase/migrations/  # Skema database Postgres, RLS, dan fungsi RPC (0001..0006)
│   ├── scripts/              # stb-sim.ts (simulator STB) & e2e.ts (tes end-to-end)
│   └── test/                 # Unit test Vitest (crypto, merkle, verifier, payments, settler)
└── docs/                     # Dokumen spesifikasi PRD & screenshot aktual aplikasi
```

---

## Cara Menjalankan di Komputer Lokal

### 1. Smart Contract (`contracts/`)

```bash
cd contracts
forge test
```

Jika ingin menjalankan node blockchain lokal menggunakan Anvil (`chainId 84532` agar sama dengan konfigurasi APK):

```bash
anvil --chain-id 84532 --block-time 2
DEPLOYER_PRIVATE_KEY=<anvil_key_0> ADMIN_ADDRESS=<addr_0> AGGREGATOR_ADDRESS=<addr_1> \
  forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast
```

### 2. Web & Server API (`web/`)

```bash
cd web
cp .env.example .env.local   # Isi kredensial Supabase, Midtrans Sandbox, ADMIN_EMAILS, alamat kontrak, & AGGREGATOR_PRIVATE_KEY
npm install
npm run typecheck
npm test                     # Jalankan unit test Vitest
npm run dev                  # Buka di http://localhost:3001
```

Jika belum punya STB fisik, jalankan **STB Simulator** di terminal terpisah:

```bash
cd web
npm run stb-sim              # Kontrol: h = cabut/colok HDMI, t = kirim log jam 03:00, q = keluar
```

> Panduan lengkap setup Google Login di Supabase, webhook Midtrans, dan deploy Vercel bisa dibaca di [`web/README.md`](web/README.md).

### 3. Aplikasi Android STB (`android/`)

Build APK debug dan jalankan unit test:

```powershell
cd android
.\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
```

Install ke STB via ADB (WiFi atau kabel USB):

```powershell
adb connect <IP_STB>:5555
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.depinads.stb/.MainActivity
```

> **Tip Pengujian di STB**: Tekan tombol **OK / Enter 5x cepat** di remote TV (atau ketuk tab **Bantuan** jika dicoba di HP) untuk membuka `Menu Bantuan`. Di dalamnya tersedia status hardware langsung, tes screenshot `PixelCopy`, tombol *Mode Demo*, simulasi log jam 03:00 WIB, dan pengaturan alamat server.

---

## Dokumentasi Terkait

- [`web/README.md`](web/README.md): Penjelasan arsitektur Next.js + Supabase RPC, setup Google OAuth/Midtrans, dan cara deploy Vercel.
- [`docs/PRD-v0.2.md`](docs/PRD-v0.2.md): Dokumen rancangan produk dan hasil pengujian hardware STB ZTE B860H V5.0.
- [`docs/plans/2026-12-06-google-login-midtrans.md`](docs/plans/2026-12-06-google-login-midtrans.md): Catatan desain transisi menuju login Google, pembayaran Midtrans IDR, dan pencatatan bukti on-chain oleh server.
