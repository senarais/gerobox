<div align="center">
  <img src="web/public/brand/gerobox-tv-gerobak-terang.png" alt="Gerobox Logo" width="320" />

  <h3>Jaringan Iklan Mini-Videotron DePIN dari STB Bekas dengan Proof-of-Display On-Chain</h3>

  <p>
    <a href="https://gerobox-web.vercel.app"><strong>Live Web App</strong></a> ·
    <a href="#arsitektur-sistem">Arsitektur</a> ·
    <a href="#alur-end-to-end">Alur Sistem</a> ·
    <a href="#proof-of-display--7-aturan-anti-fraud">Proof-of-Display</a> ·
    <a href="#smart-contracts-base-sepolia">Smart Contracts</a> ·
    <a href="#panduan-menjalankan-lokal">Setup Lokal</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Hardware-ZTE%20B860H%20V5.0%20(Android%2012)-C24116?style=flat-square" alt="Hardware ZTE B860H V5.0" />
    <img src="https://img.shields.io/badge/Android-Kotlin%20%2B%20Media3%20ExoPlayer-2E7D4F?style=flat-square" alt="Android Kotlin" />
    <img src="https://img.shields.io/badge/Web%20%26%20API-Next.js%2016%20%2B%20TypeScript-17191D?style=flat-square" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/Database-Supabase%20Postgres%20%2B%20RPC-3ECF8E?style=flat-square" alt="Supabase" />
    <img src="https://img.shields.io/badge/Payment-Midtrans%20Snap%20(IDR)-005596?style=flat-square" alt="Midtrans" />
    <img src="https://img.shields.io/badge/Proof%20Ledger-Base%20Sepolia%20(84532)-0052FF?style=flat-square" alt="Base Sepolia" />
  </p>
</div>

---

## Daftar Isi

1. [Ringkasan Eksekutif](#ringkasan-eksekutif)
2. [Masalah yang Diselesaikan & Peran Blockchain](#masalah-yang-diselesaikan--peran-blockchain)
3. [Preview & Screenshot Aktual](#preview--screenshot-aktual)
4. [Arsitektur Sistem](#arsitektur-sistem)
5. [Alur End-to-End](#alur-end-to-end)
6. [Proof-of-Display & 7 Aturan Anti-Fraud](#proof-of-display--7-aturan-anti-fraud)
7. [Model Ekonomi & Dayparting](#model-ekonomi--dayparting)
8. [Smart Contracts (Base Sepolia)](#smart-contracts-base-sepolia)
9. [Tech Stack](#tech-stack)
10. [Struktur Repository](#struktur-repository)
11. [Panduan Menjalankan Lokal](#panduan-menjalankan-lokal)
12. [Alur Demo Juri (±4 Menit)](#alur-demo-juri-4-menit)

---

## Ringkasan Eksekutif

**Gerobox** mengubah **Set-Top Box (STB) bekas** (seperti ZTE B860H V5.0 seharga Rp100–200 ribu yang umumnya berakhir menjadi sampah elektronik) menjadi node jaringan iklan **Mini-Videotron (DOOH — Digital Out-of-Home)** untuk UMKM seperti coffeeshop, warkop, barbershop, dan klinik.

Alih-alih mengganggu pelanggan dengan layar khusus menu atau membutuhkan videotron mahal, Gerobox berjalan di TV hiburan tempat usaha dengan **2 mode operasi**:

- **Overlay Mode (Default)**: Host bebas memutar YouTube, Spotify, atau hiburan lain; layanan latar belakang (`AdOverlayService`) menyisipkan iklan berdurasi 15 detik (*Fullscreen* atau *L-Bar*) secara periodik di atas layar.
- **Dedicated Mode**: Layar ambient jam & informasi tempat usaha dengan *16:9 Squeeze-Back L-Bar* atau video iklan *fullscreen*.

Di sisi pengguna, pengiklan dan pemilik TV memakai pengalaman Web2 yang familiar (**Login Google** + **Pembayaran Rupiah via Midtrans** tanpa perlu pegang crypto wallet), sementara di belakang layar setiap tayangan ditandatangani secara kriptografis oleh perangkat (**EIP-712**), diverifikasi 7 lapis oleh server, lalu dicatat Merkle `proofRoot`-nya ke smart contract di **Base Sepolia** untuk audit publik yang transparan.

---

## Masalah yang Diselesaikan & Peran Blockchain

### Masalah di Lapangan

| Pihak | Masalah Saat Ini | Solusi Gerobox |
|---|---|---|
| **Pengiklan (UMKM & Brand Lokal)** | Videotron jalan raya mahal (puluhan–ratusan juta), iklan sosmed tidak hyperlocal, spanduk/brosur tidak punya bukti tayang nyata. | Targetkan TV usaha lokal per lokasi & tier jam ramai (*dayparting*), bayar pakai **Rupiah (Midtrans)** hanya untuk tayangan yang lolos verifikasi. |
| **Pemilik Tempat Usaha (Host)** | TV menyala 10–14 jam/hari tapi pasif secara pendapatan; pemilik enggan deposit modal atau foto TV manual setiap hari. | Colok STB bekas ke TV & WiFi, scan QR sekali, dapatkan **80% bagi hasil** otomatis tanpa modal awal atau ganggu hiburan pelanggan. |

### Kenapa Blockchain + Identitas Kriptografis? (Bukan Sekadar Database Biasa)

| Kebutuhan | Implementasi Nyata di Gerobox |
|---|---|
| **Identitas Hardware Unik** | Setiap STB membuat keypair `secp256k1` di **Android Keystore (AES-GCM)** dan mendaftarkan alamat hardware-nya di `DeviceRegistry` on-chain (`registerDevice` dengan signature EIP-191). |
| **Bukti Tayang Tak Terbantahkan** | Setiap iklan selesai memicu `PlayLog` bertanda tangan **EIP-712** (berisi status HDMI fisik, hash EDID TV, hash WiFi BSSID, `seq`, dan hash screenshot `PixelCopy`). |
| **Audit Trail Publik (`proofRoot`)** | Aggregator menggabungkan batch log valid menjadi Merkle root (`proofRoot`) dan mencatatnya di `CampaignEscrow.settle(...)` pada **Base Sepolia**, sehingga siapa pun bisa mengaudit integritas tayangan tanpa harus memercayai database server. |
| **Adopsi Tanpa Friksi (Keyless UX)** | User cukup **Login Google** dan bayar **IDR via Midtrans**. Backend bertindak sebagai operator/relayer (`OPERATOR_ROLE` & `AGGREGATOR_ROLE`), dan *Optimistic Challenge Window* + mekanisme `flagDispute` / `resolveDispute` melindungi saldo tanpa mengharuskan warung/UMKM staking kripto. |

---

## Preview & Screenshot Aktual

Semua screenshot di bawah ini diambil langsung dari aplikasi web produksi (`gerobox-web.vercel.app`) dan perangkat keras **STB ZTE B860H V5.0 (Android 12, 1920×1080)**:

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Web Landing Page (Tema Warung Hangat)</strong><br />
      <img src="docs/screenshots/web-landing.png" alt="Gerobox Web Landing Page" />
    </td>
    <td width="50%" align="center">
      <strong>STB Booting & Self-Check (1080p TV)</strong><br />
      <img src="docs/screenshots/stb-splash.png" alt="Gerobox STB SplashView" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>STB Player Idle / Ambient Signage (1080p TV)</strong><br />
      <img src="docs/screenshots/stb-player-idle.png" alt="Gerobox STB Player Idle" />
    </td>
    <td width="50%" align="center">
      <strong>STB Menu Bantuan & Telemetri Hardware (OK 5x)</strong><br />
      <img src="docs/screenshots/stb-diagnostics.png" alt="Gerobox STB Diagnostics Console" />
    </td>
  </tr>
</table>

<p align="center">
  <strong>Android TV Leanback Launcher Banner</strong><br />
  <img src="android/app/src/main/res/drawable-xhdpi/tv_banner.png" alt="Gerobox Android TV Banner" width="360" />
</p>

---

## Arsitektur Sistem

```mermaid
flowchart TB
    subgraph STB["1. Physical STB Node (Kotlin / Android 12 - ZTE B860H V5.0)"]
        HW["HardwareMonitor (hpd_state, EDID, WiFi BSSID)"]
        KEY["KeyManager & Eip712Signer (Keystore secp256k1)"]
        PLAY["PlayerView & AdOverlayService (Media3 ExoPlayer + PixelCopy)"]
        QUEUE["HeartbeatManager & LogQueue (Offline Retry)"]
    end

    subgraph WEB["2. Web Dashboard & Verifier Backend (Next.js 16 on Vercel)"]
        UI["Frontend App Router (Landing, Host, Advertiser, Admin)"]
        AUTH["Supabase Google OAuth -> Keyless Account ID"]
        PAY["Midtrans Snap API & SHA-512 Webhook"]
        VER["PlayLog Verifier (7 Rules Fail-Fast) & Challenge Scheduler"]
        AGG["Merkle Aggregator, Settler & Lazy Event Indexer (viem)"]
    end

    subgraph DATA["3. Database & Storage (Supabase)"]
        PG["PostgreSQL + Atomic RPC (record_play_log, register_campaign, host_balance)"]
        STG["Supabase Storage (Media & Screenshot) / Pinata IPFS"]
    end

    subgraph CHAIN["4. Proof Ledger (Base Sepolia - Chain ID 84532)"]
        REG["DeviceRegistry.sol (Device Identity & Active Status)"]
        ESC["CampaignEscrow.sol (Campaign Record, 80/20 Settlement, proofRoot, Dispute)"]
    end

    UI --> AUTH
    UI --> PAY
    PAY --> PG
    HW --> PLAY
    PLAY --> KEY
    KEY --> QUEUE
    QUEUE -- "Heartbeat, Screenshot & Signed PlayLog (HTTPS)" --> VER
    VER -- "7-Rule Check & Atomic Lock" --> PG
    PLAY -- "Upload PixelCopy JPEG (640x360)" --> STG
    AGG -- "Reads Valid Unsettled Logs" --> PG
    AGG -- "registerDevice / createCampaign / settle / dispute (Operator Tx)" --> REG
    AGG -- "settle(plays, hostAmount, proofRoot)" --> ESC
```

---

## Alur End-to-End

```mermaid
sequenceDiagram
    autonumber
    actor Host as Pemilik TV (Host)
    actor Adv as Pengiklan (UMKM)
    participant STB as STB Android (B860H)
    participant API as Next.js Backend + Supabase
    participant Midtrans as Midtrans Snap (IDR)
    participant Chain as Base Sepolia Contracts

    rect rgb(251, 244, 230)
        Note over Host,Chain: Fase 1 — Pairing 2-Langkah Anti Front-Running
        STB->>STB: Generate secp256k1 keypair & baca EDID + WiFi BSSID
        STB-->>Host: Tampilkan QR (deviceAddress + pairingCode)
        Host->>API: Login Google -> isi profil venue & jam buka -> POST pairing-init
        STB->>API: Poll pairing-status -> terima hostAddress
        STB->>API: Sign keccak256(host, chainId, registry) -> kirim signature
        API->>Chain: DeviceRegistry.registerDevice(device, host, sig)
    end

    rect rgb(251, 244, 230)
        Note over Adv,Chain: Fase 2 — Buat Kampanye & Pembayaran Rupiah
        Adv->>API: Pilih target layar, tier/slot jam, upload video/gambar
        API->>Midtrans: Buat transaksi Snap (IDR)
        Adv->>Midtrans: Bayar via QRIS / VA / E-Wallet (Sandbox)
        Midtrans->>API: Webhook SHA-512 terverifikasi -> status ACTIVE
        API->>Chain: CampaignEscrow.createCampaign(advertiser, mediaHash, budgetIdr, ...)
    end

    rect rgb(251, 244, 230)
        Note over STB,Chain: Fase 3 — Tayang Iklan, Capture & Verifikasi Berlapis
        STB->>API: Heartbeat (hpd_state, BSSID, EDID) -> terima captureNonce acak
        STB->>STB: Putar iklan 15s (Overlay / Dedicated) + cek HDMI 0/7/15s
        STB->>API: Detik ke-5: PixelCopy (640x360 JPEG) -> upload screenshotHash
        STB->>API: Selesai 100% -> sign EIP-712 PlayLog -> POST /api/logs
        API->>API: Jalankan 7 aturan verifier + RPC record_play_log
    end

    rect rgb(251, 244, 230)
        Note over Host,Chain: Fase 4 — Settlement Merkle & Penarikan Saldo
        API->>Chain: CampaignEscrow.settle(campaignId, device, plays, proofRoot)
        Note right of Chain: Split 80% Host / 20% Platform · Challenge Window aktif
        Host->>API: Ajukan penarikan saldo IDR (setelah unlockAt lewat)
    end
```

---

## Proof-of-Display & 7 Aturan Anti-Fraud

Gerobox tidak mengklaim penghitungan bola mata penonton; yang dijamin adalah **Verified Screen Uptime & Proof-of-Display** di perangkat dan lokasi usaha yang terverifikasi.

### 1. Empat Sinyal Hardware (Teruji di ZTE B860H V5.0 · Android 12)

1. **HDMI Physical Hotplug (`/sys/class/amhdmitx/amhdmitx0/hpd_state` & `ready`)**:
   Membaca status fisik kabel HDMI (`1` tercolok, `0` tercabut) pada detik ke-0, ke-7, dan ke-15. Jika kabel dicabut di tengah iklan, playback langsung dibatalkan (*abort*) dan heartbeat darurat dikirim ke backend. *(Tidak mengandalkan `DisplayManager.STATE_ON` karena Android TV men-cache state `ON` saat kabel dicabut).*
2. **TV EDID Fingerprint (`Display.getDeviceProductInfo()`)**:
   Membaca identitas fisik TV (contoh hasil uji nyata di STB: `SAMSUNG · SAM · 29108`) untuk mendeteksi pemindahan box ke dummy HDMI plug atau monitor lain.
3. **WiFi BSSID Lock (`WifiManager`)**:
   Mengunci hash MAC address router tempat usaha agar STB tidak bisa dipindah ke rumah atau *emulator farm*.
4. **Random Challenge Screenshot (`PixelCopy` API)**:
   Mengambil frame langsung dari `SurfaceView` ExoPlayer atau active overlay view (diperkecil menjadi JPEG `640×360`) tanpa pop-up izin `MediaProjection`, dipicu saat **tayangan pertama kampanye** maupun **nonce challenge acak** dari server.

### 2. Tujuh Aturan Verifikasi Fail-Fast ([`playLogVerifier.ts`](web/src/server/verify/playLogVerifier.ts))

Setiap `PlayLog` yang masuk ke `POST /api/logs` melewati 7 pemeriksaan berurutan (jika gagal, disimpan ke `play_logs` dengan status `REJECTED` dan alasan spesifik):

| # | Pemeriksaan | Kode Penolakan (`RejectReason`) |
|---|---|---|
| **1** | Validasi tanda tangan EIP-712 (`PlayLog` v1, `chainId: 84532`) + status `ACTIVE` di DB & on-chain | `INVALID_SIGNATURE` / `DEVICE_INACTIVE` |
| **2** | Status fisik kabel HDMI wajib tersambung (`hdmiConnected == true`) | `HDMI_DISCONNECTED` |
| **3** | Waktu tayang (`playedAt` di timezone venue) berada di dalam jam buka usaha (`open_hour..close_hour`) | `OUTSIDE_OPERATING_HOURS` |
| **4** | Kampanye berstatus `ACTIVE`, terhubung ke device, belum kadaluarsa, & masuk `slot_start_hour..slot_end_hour` | `OUTSIDE_CAMPAIGN_SLOT` |
| **5** | Hash materi iklan (`mediaHash`) cocok dengan kampanye & durasi terpenuhi | `MEDIA_HASH_MISMATCH` |
| **6** | Monotonic sequence (`seq > last_seq`, anti-replay) + rate limit jarak antar tayang & kuota `max_slots_per_hour` (dicek ulang atomik di Postgres RPC `record_play_log` dengan row lock) | `INVALID_SEQ_REPLAY` / `RATE_LIMIT_EXCEEDED` |
| **7** | Konsistensi `edidHash` & `wifiBssidHash` terhadap profil onboarding (ketidakcocokan menandai `anomaly_flag = true`) | `ANOMALY_BSSID_EDID` |

### 3. Keterbatasan Hardware & Mitigasi Berlapis

> **Transparansi Uji Fisik**: Mematikan TV lewat remote (mode standby) menjaga `hpd_state = 1` pada sebagian TV (teruji di TV Samsung).
> **Mitigasi 4 Lapis**: (1) Aturan `OUTSIDE_OPERATING_HOURS` otomatis menolak log saat toko tutup; (2) Aktivasi HDMI-CEC (*Anynet+*) saat instalasi ikut menidurkan STB; (3) TV yang dipakai adalah TV hiburan pelanggan sehingga memang menyala selama jam operasional; (4) *Optimistic Challenge Window* memungkinkan `flagDispute` & `resolveDispute(slash = true)` sebelum saldo dapat ditarik.

---

## Model Ekonomi & Dayparting

- **Pay-Per-Verified-Play**: Anggaran kampanye (`budget`) hanya terpotong untuk tayangan berdurasi penuh yang lolos seluruh 7 aturan verifikasi.
- **Dayparting (Reguler vs Prime Time)**: Kapasitas iklan dibatasi maksimal **12 slot/jam** agar tidak mengganggu kenyamanan pengunjung. Tarif terbagi antara jam **Reguler** dan **Prime Time** (default jam ramai: `11:00–13:00` & `17:00–20:00`).
- **Bagi Hasil 80 / 20**: Setiap settlement membagi bruto tayangan menjadi **80% untuk Pemilik TV (`HOST_BPS = 8000`)** dan **20% fee platform (`FEE_BPS = 2000`)**.
- **Nol Deposit Awal (Optimistic Delayed Payout)**: Host tidak perlu menyetor jaminan kripto. Setiap settlement masuk masa tunggu (`CHALLENGE_WINDOW`: 30 detik untuk demo, 3–7 hari untuk produksi). Jika tidak ada dispute sampai `unlockAt`, saldo otomatis masuk ke saldo siap tarik host (`host_balance`).

---

## Smart Contracts (Base Sepolia)

Seluruh smart contract ditulis dengan **Solidity 0.8.24** + **OpenZeppelin** menggunakan **Foundry** dan telah di-deploy ke **Base Sepolia (`chainId: 84532`)** (lihat [`contracts/deployments.json`](contracts/deployments.json)):

| Contract | Alamat (Base Sepolia) | Fungsi Utama |
|---|---|---|
| **`DeviceRegistry`** | [`0x18B32D450a23c518E2fA19490049B216ee9833B7`](https://sepolia.basescan.org/address/0x18B32D450a23c518E2fA19490049B216ee9833B7) | Registrasi identitas hardware STB (`registerDevice` dengan anti-overwrite & verifikasi ECDSA), manajemen status aktif (`setActive`). |
| **`CampaignEscrow`** | [`0xae60c38BF68f522C65f8a92c5E12017817d79F51`](https://sepolia.basescan.org/address/0xae60c38BF68f522C65f8a92c5E12017817d79F51) | Proof ledger kampanye (`createCampaign` dengan `paymentRef`), settlement batch Merkle (`settle` 80/20 + `usedRoots` anti-replay), dan penyelesaian sengketa (`flagDispute`, `resolveDispute`). |

**Parameter Deployment Aktif:**
- `HOST_BPS`: `8000` (80%) · `FEE_BPS`: `2000` (20%)
- `CHALLENGE_WINDOW`: `30` detik (mode demo) · `SETTLE_GRACE_PERIOD`: `60` detik
- Role Model: `OPERATOR_ROLE` & `AGGREGATOR_ROLE` dijalankan oleh backend relayer agar pengguna akhir tidak perlu mengelola gas fee atau private key.

---

## Tech Stack

| Lapisan | Teknologi | Peran di Sistem |
|---|---|---|
| **STB Android App** | Kotlin, Android SDK 34 (`minSdk 24`, `targetSdk 31`), Media3 ExoPlayer, OkHttp, ZXing, BouncyCastle (`secp256k1`), `PixelCopy` | HOME & Leanback Launcher, Overlay & Dedicated ad player, baca `hpd_state`/EDID/BSSID, EIP-712 signer, offline queue, theme **Warung Hangat** + font **Allo**. |
| **Web & API Backend** | Next.js `16.5` (App Router), React `19`, TypeScript `5.7`, `viem`, `zod`, `jose`, Font Awesome, `allo-font` | Dashboard Landing/Host/Advertiser/Admin, 29+ endpoint API STB & dashboard, 7-rule PlayLog verifier, Merkle root aggregator, lazy on-chain event indexer. |
| **Database & Storage** | Supabase PostgreSQL (RLS + atomic PL/pgSQL RPC), Supabase Storage (`media` & `screenshots`), Pinata IPFS (opsional) | Sumber kebenaran state off-chain, row-locked anti-oversell & anti-replay, penyimpanan materi iklan & bukti screenshot. |
| **Auth & Pembayaran** | Supabase Auth (Google OAuth), Midtrans Snap API + Webhook (IDR) | Login 1-klik tanpa wallet, konversi deterministik `uid -> accountId`, pembayaran kampanye Rupiah. |
| **Smart Contracts** | Solidity `0.8.24`, Foundry (`forge`, `anvil`), OpenZeppelin `AccessControl` & `ECDSA`, Base Sepolia | Registry perangkat terverifikasi, proof ledger kampanye & settlement Merkle, dispute governance. |
| **Hardware Teruji** | ZTE ZXV10 B860H V5.0 (Amlogic `g12a`, Android 12, WiFi 5 GHz) | Pengujian nyata *hardware hotplug* HDMI (`amhdmitx0`), EDID TV Samsung, `PixelCopy` video surface, & kontrol D-Pad remote. |

---

## Struktur Repository

```text
.
├── android/                  # Aplikasi STB & Mobile (Kotlin, Gradle)
│   └── app/src/main/
│       ├── assets/fonts/     # Font statis Allo (Regular, SemiBold, Bold, ExtraBold)
│       └── java/com/depinads/stb/
│           ├── crypto/       # KeyManager (Android Keystore) & Eip712Signer
│           ├── hardware/     # HardwareMonitor (hpd_state, EDID, BSSID) & ScreenCapturer (PixelCopy)
│           ├── network/      # ApiClient, HeartbeatManager, LogQueue (offline-resilient)
│           ├── playback/     # AdOverlayService (Overlay), AdScheduler, MediaCache
│           └── ui/           # SplashView, NetworkView, PairingView, PlayerView, DiagnosticsDialog, TvUi
├── contracts/                # Smart Contracts Foundry (Base Sepolia)
│   ├── src/                  # DeviceRegistry.sol, CampaignEscrow.sol
│   ├── script/               # Deploy.s.sol
│   ├── test/                 # Unit tests Foundry
│   └── deployments.json      # Alamat & parameter kontrak ter-deploy
├── web/                      # Next.js 16 Frontend + Backend API + Supabase
│   ├── src/app/              # Pages (/, /host, /advertiser, /admin) & /api/* routes
│   ├── src/client/           # Komponen UI Warung Hangat, animasi Hero/Economy, pages
│   ├── src/server/           # Verifier, aggregator/merkle, chain (viem), scheduler, services
│   ├── supabase/migrations/  # Skema Postgres, RLS, dan atomic RPC (0001..0006)
│   ├── scripts/              # stb-sim.ts (virtual STB), e2e.ts (E2E suite)
│   └── test/                 # Vitest unit tests (crypto, merkle, verifier, payments, settler)
└── docs/                     # PRD teknis & screenshot aktual aplikasi
```

---

## Panduan Menjalankan Lokal

### 1. Smart Contracts (`contracts/`)

```bash
cd contracts
forge test
```

Untuk simulasi lokal dengan Anvil (`chainId 84532` agar cocok dengan konstanta di APK):

```bash
anvil --chain-id 84532 --block-time 2
DEPLOYER_PRIVATE_KEY=<anvil_key_0> ADMIN_ADDRESS=<addr_0> AGGREGATOR_ADDRESS=<addr_1> \
  forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast
```

### 2. Web & Verifier API (`web/`)

```bash
cd web
cp .env.example .env.local   # Isi kredensial Supabase, Midtrans Sandbox, ADMIN_EMAILS, kontrak, AGGREGATOR_PRIVATE_KEY
npm install
npm run typecheck
npm test                     # Jalankan unit test Vitest (crypto, verifier, merkle, payments, settler)
npm run dev                  # Jalankan di http://localhost:3001
```

Opsional — jalankan **STB Simulator** di terminal lain jika belum menghubungkan STB fisik:

```bash
cd web
npm run stb-sim              # Interaktif: h = cabut/colok HDMI, t = kirim log jam 03:00, q = keluar
```

> Detail setup Supabase Auth, Midtrans webhook, Postgres RPC, dan deploy Vercel tersedia di [`web/README.md`](web/README.md).

### 3. Android STB App (`android/`)

Build APK debug & jalankan unit test (`Eip712SignerTest`):

```powershell
cd android
.\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
```

Deploy ke STB fisik via ADB WiFi/USB:

```powershell
adb connect <IP_STB>:5555
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.depinads.stb/.MainActivity
```

> **Tip Pengujian di STB**: Tekan tombol **OK / Enter 5x cepat** pada remote STB (atau ketuk tab **Bantuan** di HP) untuk membuka `Menu Bantuan` (telemetri real-time, cek `PixelCopy`, toggle Mode Demo, simulasi log 03:00 WIB, dan ubah Backend URL).

---

## Alur Demo Juri (±4 Menit)

1. **Perangkat Fisik (`0:00`)**: Tunjukkan unit **ZTE B860H V5.0** terpasang ke TV. Aplikasi langsung boot dengan chassis **Gerobox**, tampilkan QR pairing atau langsung status **LIVE / MODE DEMO** di atas layar.
2. **Buat Kampanye UMKM (`0:30`)**: Buka [gerobox-web.vercel.app](https://gerobox-web.vercel.app), login Google, pilih target TV usaha & tier jam buka, unggah materi iklan, dan selesaikan pembayaran IDR via **Midtrans Snap Sandbox** (otomatis tercatat ke `CampaignEscrow.createCampaign` di Base Sepolia).
3. **Proof-of-Display Live (`1:15`)**: STB otomatis memutar iklan 15 detik (*Overlay* di atas YouTube/app lain atau *Dedicated L-Bar*), lalu di detik ke-5 mengambil frame layar dengan **`PixelCopy`** dan mengirim `PlayLog` bertanda tangan **EIP-712**. Screenshot langsung muncul di dashboard pengiklan.
4. **Simulasi Anti-Fraud (`2:00`)**:
   - **Cabut kabel HDMI** di tengah tayangan → playback langsung berhenti & log tercatat `HDMI_DISCONNECTED`.
   - **Kirim simulasi log jam 03:00 pagi** dari Menu Bantuan STB (atau tombol `t` di `stb-sim`) → server langsung menolak dengan **`OUTSIDE_OPERATING_HOURS`**.
5. **Settlement On-Chain & Bagi Hasil (`3:00`)**: Admin/cron memicu settlement → Merkle `proofRoot` masuk ke `CampaignEscrow.settle()` di Base Sepolia (`80%` masuk saldo host setelah `CHALLENGE_WINDOW` 30 detik selesai).

---

## Dokumentasi Terkait

- [`web/README.md`](web/README.md) — Arsitektur Next.js + Supabase RPC, setup OAuth/Midtrans, dan panduan deploy Vercel.
- [`docs/PRD-v0.2.md`](docs/PRD-v0.2.md) — Dokumen produk awal & hasil riset hardware ZTE B860H V5.0.
- [`docs/plans/2026-12-06-google-login-midtrans.md`](docs/plans/2026-12-06-google-login-midtrans.md) — Catatan arsitektur transisi menuju Google Login + Midtrans IDR + operator-relayed proof ledger.
