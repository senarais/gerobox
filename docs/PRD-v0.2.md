# [Nama Project] — PRD v0.2 (Mini-Videotron DePIN)

> **Tagline**: Jaringan iklan mini-videotron untuk UMKM & tempat usaha dari STB bekas IndiHome, dengan *Proof-of-Play* terverifikasi dan pembayaran otomatis on-chain.

| Item | Detail |
|---|---|
| **Versi** | 0.2 (Refactored — Mini-Videotron DePIN + Hasil Uji Hardware) |
| **Kategori** | DePIN · DOOH (Digital Out-of-Home) · UMKM |
| **Perangkat Utama (Teruji)** | ZTE ZXV10 B860H V5.0 (Unlocked, Android 12 / API 31, Chipset Amlogic `g12a`, Magisk Rooted, SELinux Permissive, WiFi 5 GHz) |
| **Blockchain** | Base Sepolia (EVM L2 Testnet, `chainId: 84532`) — mudah dipindah ke chain sponsor |
| **Token Pembayaran** | MockUSDC (ERC-20, 6 desimal) dengan fungsi `faucet()` |

---

## 1. Ringkasan Eksekutif

**[Nama Project]** mengubah STB bekas IndiHome (harga Rp100–200 ribu, biasanya jadi sampah elektronik) menjadi jaringan layar iklan **mini-videotron (DOOH)** di coffeeshop, warkop, barbershop, dan klinik.

Berbeda dari videotron jalan raya yang butuh modal ratusan juta, platform ini memungkinkan pemilik usaha memonetisasi **TV hiburan customer** yang sudah menyala tiap hari tanpa mengganggu pelanggan (iklan tersisip di sela konten hiburan atau mode layar iklan). Pengiklan UMKM bebas menayangkan materi apa pun (branding, promo, atau QR milik sendiri) di lokasi & jam buka yang spesifik, dan hanya membayar untuk tayangan yang lolos verifikasi.

Setiap tayangan diverifikasi secara berlapis: tanda tangan kriptografis box (**EIP-712**), status fisik kabel **HDMI (`hpd_state`)**, fingerprint **EDID TV**, konsistensi **WiFi BSSID**, **jam operasional toko**, serta **Random Challenge Screenshot** (*Proof-of-Render*). Dana pengiklan dikunci di smart contract escrow dan dibagikan otomatis **80% Host / 20% Platform** dengan mekanisme **Optimistic Delayed Payout** (tanpa deposit awal dari host).

---

## 2. Problem Statement & Kenapa Blockchain

### 2.1 Masalah Pengiklan (UMKM & Brand Lokal)
- **Iklan offline tidak terukur**: Spanduk, brosur, dan titip promosi tidak memberi bukti tayang atau transparansi durasi.
- **DOOH konvensional terlalu mahal**: Videotron jalan raya dan layar mal butuh kontrak besar yang tidak terjangkau UMKM.
- **Iklan sosmed tidak hyperlocal**: Bersaing dengan brand besar dan sering tidak menjangkau orang yang sedang nongkrong di sekitar toko.

### 2.2 Masalah Pemilik Tempat Usaha (Host)
- TV hiburan di coffeeshop/warkop/barbershop menyala 10–14 jam sehari tapi tidak menghasilkan pendapatan.
- Tidak ada sistem plug-and-play yang otomatis membayar tanpa negosiasi manual dan tanpa risiko gagal bayar.
- Host **tidak mau ribet**: tidak mau deposit modal di awal, tidak mau tugas manual (seperti foto TV tiap hari), dan tidak mau TV hiburannya rusak jadi 100% iklan membosankan.

### 2.3 Peran Nyata Blockchain (Bukan Tempelan)
| Kebutuhan | Peran Blockchain |
|---|---|
| **Trustless Escrow & Optimistic Payout** | Dana iklan dikunci di contract. Penghasilan host otomatis cair setelah *challenge window* lewat tanpa perlu persetujuan manual platform; sisa dana iklan pasti bisa ditarik pengiklan. |
| **Identitas Hardware DePIN** | Setiap STB punya pasangan kunci `secp256k1` sendiri yang terdaftar on-chain (`DeviceRegistry`). Log tayang ditandatangani langsung oleh perangkat. |
| **Audit Trail Terbuka (`proofRoot`)** | Merkle root dari log tayang & hash screenshot dicatat on-chain. Pengiklan/agensi bisa mengaudit ulang tanpa harus percaya database server. |
| **Micro-Settlement Murah** | Pembayaran receh per tayang ke banyak host di L2 (< Rp20/tx), jauh lebih murah dibanding biaya transfer antar-bank. |

> **Catatan Adopsi & Regulasi RI**: Di MVP menggunakan testnet (`MockUSDC`). Untuk produksi di Indonesia, pembayaran *user-facing* menggunakan Rupiah/QRIS melalui payment gateway + *embedded wallet*, sementara blockchain bekerja di belakang layar sebagai lapisan pencatatan bukti dan settlement.

---

## 3. Konsep Produk: TV Hiburan + Ad Injection & Slot Jam (Dayparting)

Terinspirasi dari model **Atmosphere TV** (versi DePIN untuk UMKM):
- **Bukan layar menu**: TV tetap berfungsi sebagai layar hiburan di tempat usaha (memutar playlist video hiburan/ambient/musik).
- **Selingan Iklan (Ad Injection)**: Setiap interval tertentu, player otomatis menyisipkan iklan berbayar (15 detik), lalu kembali ke hiburan. (Atau mode *dedicated mini-videotron* jika host memang menyediakan layar khusus iklan).
- **Kebebasan Materi Pengiklan**: Platform tidak memaksa voucher atau QR sistem. Pengiklan bebas upload video/gambar apa pun—jika ingin menaruh QR atau kode promo di dalam desain videonya sendiri, sepenuhnya hak pengiklan.
- **Sistem Slot Jam (Dayparting — Reguler vs Prime Time)**:
  - Setiap device memiliki kapasitas slot iklan terbatas per jam (misal maks **12 slot tayang/jam** = 3 menit iklan dari 60 menit hiburan) agar tidak mengganggu pelanggan.
  - Jam operasional dibagi menjadi **2 tier tarif**: **Reguler (Off-Peak)** dengan harga lebih terjangkau dan **Prime Time** (misal jam makan siang `11:00–14:00` atau nongkrong sore/malam `17:00–21:00`) dengan tarif lebih tinggi.
  - Pengiklan bebas membeli sebagian slot maupun memborong seluruh slot dalam satu jam (*full share-of-voice*), selama kuota slot jam tersebut masih tersedia (siapa cepat dia dapat).
- **Skema Pembayaran (Escrow + Pay-Per-Play)**:
  - Pengiklan menyetor total anggaran di awal ke smart contract escrow (uang terkunci, belum berkurang).
  - Saldo escrow **hanya berkurang per tayangan 15 detik yang selesai diputar dan lolos verifikasi** sebesar `jumlah_tayang_valid × pricePerPlay` (mengikuti tarif tier jam yang dipilih).
  - Jika terjadi gangguan (WiFi putus, mati lampu, atau HDMI tercabut), pengiklan tidak dirugikan karena tayangan yang tidak terjadi tidak dipotong; sisa saldo tetap aman untuk hari berikutnya atau dapat ditarik (`withdrawRemaining`) setelah kampanye selesai.

---

## 4. Mekanisme Proof-of-Play & Verifikasi Berlapis

Platform tidak mengklaim "menghitung bola mata penonton" (sama seperti videotron jalan raya). Yang dijamin dan dijual adalah **Verified Screen Uptime & Proof-of-Play** di lokasi asli selama jam operasional.

### 4.1 Sinyal Hardware (Teruji Langsung di ZTE B860H V5.0 · Android 12)
Hasil pengujian langsung via ADB pada unit `B860H V5.0` (Magisk rooted, SELinux Permissive):
1. **HDMI Physical Hotplug (`/sys/class/amhdmitx/amhdmitx0/hpd_state` & `ready`)**:
   - Terbukti berubah instan dari **`1`** (tercolok) ke **`0`** (kabel HDMI dicabut).
   - Permission file `-rw-rw-r--` (bisa dibaca langsung dari app tanpa `su`).
   - *Catatan*: `DisplayManager.STATE_ON` **tidak dipakai** karena Android TV tetap meng-cache state `ON` saat HDMI dicabut.
2. **TV EDID Fingerprint (`Display.getDeviceProductInfo()`)**:
   - Membaca identitas fisik TV (contoh hasil uji: `SAMSUNG / pnpId=SAM / productId=29108 / year=2021`).
   - Dicatat saat onboarding untuk mendeteksi jika STB dipindah ke dummy plug HDMI atau monitor lain.
3. **WiFi BSSID Lock (`WifiManager`)**:
   - Membaca hash MAC address router WiFi tempat usaha (`BSSID`, izin `ACCESS_FINE_LOCATION` diberikan sekali via ADB saat setup).
   - Mendeteksi jika STB dibawa pulang / dipindah dari lokasi usaha.
4. **Random Challenge Screenshot (`PixelCopy` API)**:
   - Mengambil frame iklan dari `SurfaceView` ExoPlayer (resize **640×360 JPEG ~30 KB**), tanpa butuh pop-up izin `MediaProjection`.
   - Dipicu oleh 2 event:
     - **First-Play Capture**: 1 screenshot otomatis pada tayangan pertama kampanye di tiap box (tampil di dashboard pengiklan sebagai bukti tayang).
     - **Random Server Challenge**: Backend mengirim `captureNonce` acak (misal 1–2x/jam via heartbeat) → STB tangkap screenshot, hitung `screenshotHash`, masukkan ke `PlayLog` EIP-712, lalu upload.

### 4.2 Aturan Verifikasi Backend
Setiap `PlayLog` yang masuk wajib lolos seluruh cek berikut (jika gagal, disimpan ke tabel `rejected_logs` beserta alasannya):
1. **Signature valid**: `ecrecover` EIP-712 cocok dengan `device` terdaftar & aktif di `DeviceRegistry`.
2. **HDMI aktif**: `hdmiConnected == true` (`hpd_state == 1`).
3. **Jam operasional & slot kampanye**: `playedAt` (dikonversi ke timezone lokal venue) **wajib berada dalam rentang jam buka toko (`openHour`–`closeHour`) sekaligus rentang slot jam yang dibeli kampanye (`slotStartHour`–`slotEndHour`)**. Di luar rentang tersebut → ditolak (`OUTSIDE_OPERATING_HOURS` / `OUTSIDE_CAMPAIGN_SLOT`).
4. **Konsistensi lokasi & TV**: `wifiBssidHash` dan `edidHash` cocok dengan profil onboarding (perubahan memicu flag anomali).
5. **Integritas urutan & konten**: `mediaHash` cocok dengan kampanye aktif, `seq > last_seq` (anti-replay), `playedAt` tidak tumpang tindih dengan log sebelumnya, dan masih dalam batas rate limit wajar.

### 4.3 Lapis Ekonomi: Optimistic Delayed Payout (Nol Deposit Host)
Host **tidak perlu deposit/stake kripto di awal**:
1. Saat aggregator memanggil `settle()`, pembayaran masuk ke `pendingPayout` dengan batas waktu `unlockAt = now + CHALLENGE_WINDOW` (produksi: 3–7 hari; demo: 30 detik).
2. **Default = Otomatis Cair**: Jika sampai `block.timestamp >= unlockAt` tidak ada dispute, host langsung bisa memanggil `claim()` tanpa butuh approval admin.
3. **Dispute & Slash**: Jika selama masa pending ditemukan anomali (pola farm emulator, perubahan BSSID/EDID mencurigakan, screenshot layar hitam, atau laporan bukti dari pengiklan), `flagDispute()` membekukan payout tersebut. Jika terbukti curang → `resolveDispute(slash = true)` mengembalikan dana ke saldo escrow pengiklan.

### 4.4 Keterbatasan yang Diakui Secara Transparan
- **TV Standby via Remote**: Pengujian langsung di TV Samsung membuktikan bahwa mematikan TV lewat remote (tanpa mencabut kabel HDMI) tetap menjaga `hpd_state = 1`.
- **Mitigasi**: (1) Jam operasional toko otomatis menolak tayang saat toko tutup; (2) Aktifkan HDMI-CEC (*Anynet+*) saat setup agar TV standby otomatis menidurkan STB; (3) TV adalah TV hiburan customer sehingga host butuh TV menyala di jam buka; (4) Optimistic Challenge Window memungkinkan *dispute* jika ditemukan kecurangan.

---

## 5. Ruang Lingkup Fitur (MVP)

| ID | Fitur | Prioritas |
|---|---|---|
| **F-01** | Pairing box 2-langkah (aman dari front-running) + onboarding profil venue (lokasi, kategori, jam buka, BSSID, EDID) | P0 |
| **F-02** | Smart contract `DeviceRegistry` (dengan proteksi anti-overwrite) | P0 |
| **F-03** | Smart contract `CampaignEscrow` (escrow, split **80/20**, `PendingPayout` optimistic window, `claim`, `flagDispute`, `withdrawRemaining` + grace period) | P0 |
| **F-04** | Dashboard Pengiklan: pilih layar (filter lokasi/kategori/jam buka), upload materi ke IPFS, deposit escrow, lihat statistik & **galeri screenshot bukti tayang** | P0 |
| **F-05** | STB App (Kotlin, Android 12): HOME Launcher auto-start, ExoPlayer (hiburan + selingan iklan), pembaca `hpd_state`, `DeviceProductInfo`, `BSSID` | P0 |
| **F-06** | EIP-712 `PlayLog` Signer (Keystore AES-GCM + secp256k1) + `PixelCopy` Screenshot Challenge | P0 |
| **F-07** | Backend Verifier (cek signature, HDMI, Operating Hours, seq, BSSID/EDID) + Aggregator Settlement (`proofRoot`) | P0 |
| **F-08** | Dashboard Host: status box live (Online/HDMI/BSSID), atur jam buka, lihat `pendingBalance` vs `claimableBalance`, tombol `claim()` | P0 |
| **F-09** | Demo Anti-Fraud: tampilkan log ditolak real-time saat kabel HDMI dicabut & saat simulasi log di luar jam buka (`OUTSIDE_OPERATING_HOURS`) | P0 |
| **F-10** | Admin Panel sederhana: moderasi kampanye, trigger `Settle` (demo), `flagDispute` / `resolveDispute` | P0 |
| **F-11** | Mode offline (antrean lokal saat WiFi putus) & Reputation Tiering host | P1 / Roadmap |
| **F-12** | Embedded wallet + pembayaran Rupiah/QRIS (on/off-ramp) | P2 / Roadmap |

---

## 6. Alur Produk Utama

### 6.1 Onboarding Host & Pairing Box (Bebas Front-Running)
1. Host mencolokkan STB ke TV & WiFi coffeeshop. Saat pertama jalan, STB membuat keypair `secp256k1` (disimpan terenkripsi via Android Keystore) dan membaca `edidHash` + `wifiBssidHash`.
2. STB menampilkan layar pairing berisi QR `deviceAddress + pairingCode`.
3. Host membuka dashboard di HP, connect wallet, scan QR, dan mengisi **profil venue** (nama tempat, kategori, alamat/kecamatan, **jam buka–tutup**).
4. Dashboard mengirim `hostAddress` ke backend; STB melakukan polling, menerima `hostAddress`, lalu menandatangani `keccak256(host, chainId, registry)` dan mengirim signature ke backend.
5. Dashboard memanggil `DeviceRegistry.registerDevice(device, sig)`. Setelah sukses on-chain, STB otomatis beralih ke mode player.

### 6.2 Pengiklan Membuat Kampanye
1. Pengiklan connect wallet, pilih target layar berdasarkan lokasi/kategori/jam buka, lalu pilih **tier/rentang slot jam** (`Reguler` atau `Prime Time`, misal `12:00–14:00`) yang kuotanya masih tersedia.
2. Upload video/gambar iklan (maks 20 MB) → backend upload ke IPFS (Pinata) → kembalikan `CID + mediaHash`.
3. Tarif `pricePerPlay` dikunci otomatis sesuai tier jam yang dipilih; isi total `budget` & `endsAt` → `approve(MockUSDC)` + `createCampaign(...)` ke escrow (saldo hanya berkurang per tayang valid).

### 6.3 Tayang, Screenshot, & Verifikasi
1. STB mengambil playlist & jam operasional tiap 60 detik (**3–5 detik saat `DEMO_MODE=true`**).
2. Jika di luar jam buka → STB tidak memutar iklan berbayar (mode idle/hiburan saja).
3. Saat iklan tayang:
   - STB mengecek `hpd_state == 1`. Jika `0` (HDMI cabut), iklan dihentikan / log ditandai `hdmiConnected = false`.
   - Jika tayangan pertama kampanye atau ada `captureNonce` dari backend → STB ambil screenshot `PixelCopy` (640×360 JPEG) di detik ke-5, hitung `screenshotHash`, dan upload.
   - Setelah iklan selesai penuh → STB membuat & menandatangani `PlayLog` (EIP-712) lalu mengirim ke backend.
4. Backend memverifikasi seluruh aturan (4.2) dan menyimpan log valid/ditolak.

### 6.4 Settlement, Challenge Window, & Claim
1. Aggregator mengelompokkan log valid per `(campaignId, device)`, menghitung Merkle root (`proofRoot`), lalu memanggil `settle(campaignId, device, plays, proofRoot)`.
2. Contract memotong escrow sebesar `plays × pricePerPlay`, mengkreditkan **20% fee platform**, dan memasukkan **80% bagian host** ke `PendingPayout` dengan `unlockAt = now + CHALLENGE_WINDOW`.
3. Setelah `unlockAt` lewat tanpa dispute, host memanggil `claim()` dan menerima MockUSDC langsung ke wallet.

---

## 7. Desain Smart Contract

Tiga contract utama: `MockUSDC`, `DeviceRegistry`, dan `CampaignEscrow`.

### 7.1 `DeviceRegistry.sol`
```solidity
struct Device {
    address host;
    bool active;
    uint64 registeredAt;
}

mapping(address => Device) public devices;

// Guard wajib: require(devices[device].host == address(0), "Already registered");
// sig = tanda tangan device atas keccak256(abi.encodePacked(msg.sender, block.chainid, address(this)))
function registerDevice(address device, bytes calldata sig) external;
function setActive(address device, bool active) external; // host atau ADMIN_ROLE
function hostOf(address device) external view returns (address);
```

### 7.2 `CampaignEscrow.sol`
```solidity
uint256 public constant HOST_BPS = 8000;        // 80% Host
uint256 public constant FEE_BPS  = 2000;        // 20% Platform
uint64  public immutable CHALLENGE_WINDOW;      // Produksi: 3 hari; Demo: 30 detik
uint64  public immutable SETTLE_GRACE_PERIOD;   // Produksi: 1 hari; Demo: 60 detik

struct Campaign {
    address advertiser;
    bytes32 mediaHash;
    uint128 budget;
    uint64  pricePerPlay;
    uint64  endsAt;
    bool    active;
}

struct PendingPayout {
    address host;
    uint256 campaignId;
    uint128 amount;
    uint64  unlockAt;
    bool    disputed;
    bool    claimed;
}

function createCampaign(bytes32 mediaHash, uint128 budget, uint64 pricePerPlay, uint64 endsAt) external returns (uint256 id);
function settle(uint256 campaignId, address device, uint32 plays, bytes32 proofRoot) external onlyRole(AGGREGATOR_ROLE) returns (uint256 payoutId);
function claim(uint256[] calldata payoutIds) external nonReentrant;
function flagDispute(uint256 payoutId, bytes32 evidenceHash) external onlyRole(ADMIN_ROLE);
function resolveDispute(uint256 payoutId, bool slash) external onlyRole(ADMIN_ROLE);
// Hanya boleh dipanggil pengiklan setelah block.timestamp >= endsAt + SETTLE_GRACE_PERIOD
function withdrawRemaining(uint256 campaignId) external nonReentrant;
```

### 7.3 Format `PlayLog` (EIP-712)
```solidity
Domain: { name: "PlayLog", version: "1", chainId: 84532, verifyingContract: DeviceRegistry }

PlayLog: {
    uint256 campaignId;
    address device;
    bytes32 mediaHash;
    uint64  playedAt;
    uint32  durationSec;
    uint64  seq;
    bool    hdmiConnected;
    bytes32 edidHash;
    bytes32 wifiBssidHash;
    bytes32 screenshotHash; // bytes32(0) jika tidak ada challenge screenshot pada tayang ini
}
```

---

## 8. Tech Stack

| Lapisan | Pilihan | Kegunaan |
|---|---|---|
| **Blockchain** | Base Sepolia + Solidity 0.8.24 + Foundry + OpenZeppelin | Escrow, registry device, optimistic payout, unit test cepat |
| **STB App** | Kotlin (minSdk 24, targetSdk 31), Media3 ExoPlayer, `PixelCopy`, Android Keystore + secp256k1, Retrofit/OkHttp | Player hiburan+iklan, HOME launcher, cek `hpd_state`/EDID/BSSID, sign EIP-712, upload screenshot |
| **Backend** | Node.js 20 + TypeScript + Fastify + `viem` + Zod | Verifikasi EIP-712, aturan Operating Hours, trigger challenge screenshot, aggregator `settle()` |
| **Database** | PostgreSQL (Supabase) + Prisma | Data device (jam buka, BSSID, EDID), kampanye, log valid/ditolak, riwayat settlement |
| **Storage** | IPFS (Pinata) + Supabase Storage / R2 | IPFS untuk file iklan (`mediaHash`), Storage/R2 untuk screenshot bukti (~30 KB) |
| **Frontend** | Next.js 14 (App Router) + Tailwind CSS + `wagmi` + `viem` + Reown AppKit | Dashboard pengiklan, host, dan admin |
| **Tools STB** | Android Platform Tools (`adb`) | Install APK, grant izin lokasi (BSSID), set HOME launcher |

---

## 9. Model Data & API Backend

### 9.1 Tabel Utama (PostgreSQL)
- **`devices`**: `address (PK)`, `host_address`, `name`, `category` (coffeeshop/warkop/barbershop/klinik), `location_label`, `open_hour`, `close_hour`, `prime_hours`, `regular_price`, `prime_price`, `max_slots_per_hour`, `timezone`, `edid_hash`, `wifi_bssid_hash`, `status`, `last_seq`, `last_hdmi_state`, `last_heartbeat_at`.
- **`campaigns`**: `id (PK = on-chain)`, `advertiser`, `media_cid`, `media_hash`, `media_type`, `slot_tier (REGULAR/PRIME)`, `slot_start_hour`, `slot_end_hour`, `price_per_play`, `ends_at`, `status`.
- **`campaign_devices`**: `campaign_id`, `device_address`.
- **`play_logs`**: `id`, `device_address`, `campaign_id`, `seq`, `played_at`, `duration_sec`, `hdmi_connected`, `edid_hash`, `wifi_bssid_hash`, `screenshot_url`, `screenshot_hash`, `signature`, `status (valid/rejected)`, `reject_reason`, `settlement_id`.
- **`settlements`**: `id`, `payout_id_onchain`, `campaign_id`, `device_address`, `plays`, `amount`, `proof_root`, `unlock_at`, `disputed`, `tx_hash`, `created_at`.

### 9.2 Endpoint API Inti
| Method | Endpoint | Fungsi |
|---|---|---|
| `POST` | `/devices/:address/pairing-init` | Host kirim `hostAddress` + profil venue; STB poll untuk dapat `hostAddress` & sign |
| `POST` | `/devices/:address/heartbeat` | STB lapor hidup (`hpd_state`, BSSID, EDID); backend balas `captureChallenge` acak bila perlu |
| `GET` | `/devices/:address/playlist` | Daftar kampanye aktif + `openHour`/`closeHour` |
| `POST` | `/screenshots` | STB upload screenshot `PixelCopy` (~30 KB), kembalikan URL + hash |
| `POST` | `/logs` | STB kirim `PlayLog` bertanda tangan EIP-712 untuk diverifikasi |
| `POST` | `/media` | Dashboard upload materi iklan ke IPFS (Pinata) |
| `GET` | `/campaigns/:id/stats` | Jumlah tayang valid, log ditolak, galeri screenshot bukti tayang |
| `GET` | `/hosts/:address/devices` | Daftar box, status HDMI live, `pendingBalance` & `claimableBalance` |
| `POST` | `/admin/settle` | Trigger settlement batch ke contract (demo) |
| `GET` | `/admin/rejected-logs` | Daftar log ditolak beserta alasannya |

---

## 10. Naskah Demo Panggung (±4 Menit)

1. **0:00 — Hook Fisik**: Angkat STB B860H bekas di tangan. *"Videotron jalan raya butuh Rp500 juta. Ini STB bekas IndiHome Rp150 ribu yang kita ubah jadi node Mini-Videotron DePIN untuk TV hiburan coffeeshop & UMKM."*
2. **0:30 — Buat Kampanye**: Pengiklan pilih lokasi coffeeshop (jam buka `09:00–22:00`), upload video iklan, deposit MockUSDC ke escrow. Transaksi tampil di block explorer.
3. **1:10 — Tayang & Bukti Visual**: Dalam hitungan detik (`DEMO_MODE`), iklan tersisip di layar TV hiburan. Screenshot otomatis (`PixelCopy`) langsung muncul di dashboard pengiklan sebagai *Proof-of-Render*.
4. **1:50 — Demo Anti-Fraud Live (Killer Moment)**:
   - **Cabut kabel HDMI langsung dari STB di depan juri** → dashboard langsung tampilkan **`HDMI DISCONNECTED · LOG DITOLAK`**. Colok lagi → lanjut normal.
   - Tunjukkan 1 simulasi log palsu dikirim di jam 03:00 pagi → ditolak otomatis (**`OUTSIDE_OPERATING_HOURS`**).
5. **2:40 — Optimistic Settlement & Claim**: Klik `Settle` → `proofRoot` tercatat on-chain, 80% masuk `pendingBalance` dengan countdown 30 detik (simulasi challenge window 3 hari) → timer habis → Host klik `Claim` → MockUSDC masuk wallet otomatis tanpa approval admin.
6. **3:30 — Penutup**: Model bisnis 80/20, roadmap fiat/QRIS untuk UMKM lokal, dan potensi repurpose jutaan STB bekas di Indonesia.

---

## 11. Persiapan Q&A Juri

| Pertanyaan Juri | Jawaban Singkat & Tajam |
|---|---|
| **Gimana tahu ada orang yang nonton iklannya?** | Sama seperti videotron jalan raya, produk ini menjual *verified screen uptime* di lokasi terverifikasi pada jam operasional, bukan *eye-tracking*. |
| **Kalau TV dimatikan pakai remote, STB kan tetap nyala?** | Betul — kami sudah uji langsung di TV Samsung bahwa standby tetap jaga `HPD=1`. Mitigasi berlapis: validasi jam buka toko (`openHour–closeHour`), aktivasi HDMI-CEC (*Anynet+*), sifat TV hiburan yang memang dinyalakan di jam buka, dan *Optimistic Challenge Window* untuk dispute. |
| **Kalau STB dibawa pulang ke rumah host?** | Terdeteksi lewat **WiFi BSSID Lock** (MAC router berubah) + **TV EDID Fingerprint** (`DeviceProductInfo` berubah) + status **HDMI Hotplug (`hpd_state`)**. |
| **Kenapa tidak pakai staking buat cegah curang?** | Suruh pemilik warung/coffeeshop deposit kripto di awal akan membunuh adopsi. Kami ganti dengan **Optimistic Delayed Payout** (pendapatan tertahan 3–7 hari sebelum cair) — tetap ada penalti ekonomi, tapi nol modal awal. |
| **Kenapa harus pakai blockchain?** | 4 alasan: (1) *Time-locked optimistic escrow* yang cair otomatis tanpa percaya platform; (2) identitas hardware kriptografis per STB; (3) audit trail `proofRoot` publik; (4) micro-settlement murah di L2. |
