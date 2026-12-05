# PRD Web Dashboard & Design System — Mini-Videotron DePIN (v1.0)

> **Fokus Dokumen**: Spesifikasi lengkap antarmuka web (`web/`), Design System terpadu (seragam dengan aplikasi STB Android TV & *Antislop Compliant*), arsitektur halaman per peran, peta integrasi `wagmi`/`viem` & REST API, struktur folder, serta kriteria penerimaan QA untuk tim frontend dan full-stack.

| Item | Spesifikasi |
|---|---|
| **Modul** | Web Dashboard & Public Portal (`web/`) |
| **Versi Dokumen** | 1.0 (Pre-Build Spec · Sinkron dengan `PRD-v0.2.md` & `PRD-STB-App-v1.0.md`) |
| **Framework & UI** | Next.js 14 (App Router, TypeScript strict) · Tailwind CSS v3.4 |
| **Web3 Stack** | `wagmi` v2 · `viem` v2 · Reown AppKit (WalletConnect v2) · TanStack Query v5 |
| **Jaringan Target** | Base Sepolia (`chainId: 84532`) · Explorer: `https://sepolia.basescan.org` |
| **Token Pembayaran** | `MockUSDC` (ERC-20, 6 desimal) dengan fungsi `faucet()` untuk demo testnet |
| **Identitas Visual** | **Broadcast Signage / Matte Industrial Hardware** (identik dengan `TvUi.kt` di STB) |

---

## 1. Ringkasan, Peta Situs (Sitemap), & Peran Pengguna

### 1.1 Tujuan Modul Web
Aplikasi `web/` adalah pusat kendali operasional untuk seluruh ekosistem Mini-Videotron DePIN:
1. Menjelaskan proposisi nilai nyata (STB bekas Rp150rb menjadi node iklan DOOH terverifikasi) tanpa klaim atau metrik fiktif.
2. Menyediakan alur **pairing 2-langkah anti front-running** dan klaim pendapatan **mobile-first** bagi pemilik tempat usaha (Host).
3. Menyediakan alur **pembuatan kampanye berbasis slot jam (dayparting)**, pratinjau layar TV, pembayaran escrow, dan audit **galeri screenshot bukti tayang (`PixelCopy`)** bagi Pengiklan UMKM.
4. Menyediakan **Panel Admin & Demo Anti-Fraud** untuk moderasi, pemantauan log ditolak real-time (`HDMI_DISCONNECTED`, `OUTSIDE_OPERATING_HOURS`, `OUTSIDE_CAMPAIGN_SLOT`), pemicu settlement demo, serta penanganan *dispute*.

### 1.2 Peta Situs (Sitemap)

```text
/                              -> Landing Page (Publik)
├── /host                      -> Dashboard Host: Daftar Box & Status Live (Mobile-First)
│   ├── /host/pair             -> Wizard Pairing STB 2-Langkah (Scan QR / Kode 6 Karakter)
│   └── /host/earnings         -> Penghasilan: Pending Payout vs Claimable Balance & Claim
├── /advertiser                -> Dashboard Pengiklan: Daftar Kampanye & Withdraw (Desktop-First)
│   ├── /advertiser/new        -> Wizard Buat Kampanye (3 Langkah: Layar & Slot -> Media -> Escrow)
│   └── /advertiser/campaigns/[id] -> Detail Kampanye: Grafik, Tabel Box, Galeri Screenshot, Tx
└── /admin                     -> Panel Admin: Moderasi, Log Ditolak Live, Settle Demo, Dispute
```

### 1.3 Matriks Peran Pengguna & Hak Akses

| Peran | Perangkat Utama | Autentikasi | Rute Utama | Aksi Kunci |
|---|---|---|---|---|
| **Public Visitor** | Mobile & Desktop | Tanpa wallet | `/` | Membaca cara kerja, verifikasi hardware, ekonomi 80/20, melihat counter jaringan real (`/public/stats`), masuk ke alur Host atau Pengiklan. |
| **Host (Pemilik Usaha)** | Mobile-First (HP di lokasi) | Reown AppKit Wallet | `/host`, `/host/pair`, `/host/earnings` | Scan QR pairing STB, isi profil venue & jam buka/tarif, aktif/jeda box (`setActive`), pantau status HDMI/EDID/BSSID, klaim `Claimable Balance` (`claim`). |
| **Pengiklan (UMKM / Brand)** | Desktop-First | Reown AppKit Wallet | `/advertiser`, `/advertiser/new`, `/advertiser/campaigns/[id]` | Filter layar & slot jam (Reguler/Prime Time), upload media maks 20 MB ke IPFS, faucet/approve/createCampaign, pantau grafik & screenshot `PixelCopy`, tarik sisa escrow (`withdrawRemaining`). |
| **Admin / Operator Demo** | Desktop | Wallet dengan `ADMIN_ROLE` + Admin Auth Header | `/admin` | Moderasi kampanye (`setActive`), pantau tabel Log Ditolak real-time, pemicu `Settle Sekarang` (demo), jalankan `flagDispute` & `resolveDispute(slash/unlock)`. |

### 1.4 Navigasi Global & Switcher Jaringan
- **Topbar persisten** (tinggi `64px`, latar `#0C0D0F`, border bawah `1px solid #343942`):
  - Kiri: Wordmark project + **4px Vermilion Signal Bar** (`#E05A2B`).
  - Tengah (desktop) / Bottom nav (mobile pada rute `/host/*`): tautan peran (`Host`, `Pengiklan`, `Admin` — tautan `Admin` selalu tampil saat `NEXT_PUBLIC_DEMO_MODE=true` atau saat wallet memiliki `ADMIN_ROLE`).
  - Kanan: Tombol Connect Wallet (Reown AppKit). Jika wallet tersambung ke jaringan selain Base Sepolia (`84532`), tampilkan banner peringatan persisten di bawah topbar dengan tombol **`Pindah ke Base Sepolia`** (`useSwitchChain`).

---

## 2. Design System Terpadu (Broadcast Signage / Matte Industrial Hardware)

Design System web ini **diambil langsung dari token warna dan motif hardware `android/app/src/main/java/com/depinads/stb/ui/TvUi.kt`** agar tampilan TV STB di coffeeshop dan dashboard web/HP terasa sebagai satu perangkat keras yang sama.

### 2.1 Palet Warna & Verifikasi Kontras (WCAG AA >= 4.5:1)

| Token CSS / Tailwind | Hex | Sumber `TvUi.kt` | Penggunaan | Kontras Terverifikasi |
|---|---|---|---|---|
| `--bg-canvas` / `bg-canvas` | `#0C0D0F` | `BG_CANVAS` | Latar utama halaman (*matte chassis*) | Base |
| `--bg-surface` / `bg-surface` | `#17191D` | `BG_SURFACE` | Kartu, panel tabel, form, navbar drawer | Elevasi lapis 1 |
| `--bg-elevated` / `bg-elevated` | `#22252B` | `BG_ELEVATED` | Hover row, input aktif, modal, dropdown | Elevasi lapis 2 |
| `--border-default` / `border-line` | `#343942` | `BORDER` | Garis panel 1px, pembatas tabel, outline tombol sekunder | Subtle industrial border |
| `--text-primary` / `text-ink` | `#F3F2EE` | `TEXT_PRIMARY` | Judul, teks utama, angka metrik | **17.5:1** di `#0C0D0F` · **15.4:1** di `#17191D` |
| `--text-secondary` / `text-muted` | `#A9B0BC` | `TEXT_SECONDARY` | Label field, keterangan waktu, metadata | **8.9:1** di `#0C0D0F` · **7.9:1** di `#17191D` |
| `--accent` / `accent` | `#E05A2B` | `ACCENT` | Signal bar 4px, tombol primary hover/focus, indikator aktif | **5.5:1** dgn teks `#0C0D0F` |
| `--accent-base` / `accent-base` | `#C24116` | `ACCENT_BASE` | Fill default tombol Primary CTA (teks `#FFFFFF`) | **5.1:1** dgn teks `#FFFFFF` |
| `--status-ok` / `status-ok` | `#34D399` | `STATUS_OK` | Status Online, HDMI Connected, Log Valid, Claimable | **9.8:1** di `#17191D` |
| `--status-warn` / `status-warn` | `#FBBF24` | `STATUS_WARN` | Pending Payout, Prime Time badge, Menunggu Konfirmasi | **11.2:1** di `#17191D` |
| `--status-err` / `status-err` | `#F87171` | `STATUS_ERR` | HDMI Disconnected, Log Ditolak, Disputed, Error | **6.8:1** di `#17191D` |
| `--danger-fill` / `danger-fill` | `#991B1B` | `DANGER_FILL` | Fill tombol destruktif (`Slash`, `Nonaktifkan`) | **7.4:1** dgn teks `#FFFFFF` |
| `--danger-focus` / `danger-focus` | `#DC2626` | `DANGER_FOCUS` | Hover/focus tombol destruktif | **4.8:1** dgn teks `#FFFFFF` |

> **Aturan Status Semantik**: Warna status (`#34D399`, `#FBBF24`, `#F87171`) **wajib selalu berpasangan dengan label teks eksplisit** (contoh: titik `#34D399` + teks `HDMI Terhubung`, tidak pernah hanya ikon/titik warna tanpa teks).

### 2.2 Tipografi & Skala Ukuran
- **Heading & UI Sans**: `Plus Jakarta Sans` (atau `Space Grotesk` untuk display hero) — tegas, bersih, terbaca tajam di layar gelap.
- **Data Teknis & Monospace**: `JetBrains Mono` dengan `font-variant-numeric: tabular-nums` — **wajib** untuk alamat Ethereum (`0x1234...abcd`), tx hash, `proofRoot`, `screenshotHash`, nominal USDC, jam operasional (`09:00 - 22:00 WIB`), kuota slot (`8/12`), dan timer countdown `unlockAt`.
- **Skala Minimum**: Body teks minimal `14px` (`0.875rem`), label tabel/badge minimal `12px` (`0.75rem`) uppercase dengan `tracking-wider`.

### 2.3 Motif Identitas & Bentuk (Geometry)
- **Broadcast Signal Rule**: Garis horizontal solid `#E05A2B` setinggi `4px` dan lebar `56px` (replikasi langsung `createSignalRule()` dari `TvUi.kt`) diletakkan di atas judul seksi utama sebagai penanda visual khas hardware.
- **Border Radius Konsisten (4px - 6px)**:
  - Tombol, input, badge, tag: `4px` (`rounded`).
  - Kartu, panel, modal, tabel container: `6px` (`rounded-md`).
  - **Dilarang** memakai `rounded-full` secara serampangan untuk tombol, kartu, atau badge (pengecualian tunggal: titik indikator status 8px).
- **Elevasi Tanpa Blur/Shadow Berlebihan**: Pemisahan hierarki menggunakan kontras permukaan (`#0C0D0F` -> `#17191D` -> `#22252B`) dan garis `1px solid #343942`, bukan `backdrop-blur` atau `box-shadow` besar.

### 2.4 Aturan Ketat Anti-Slop (Wajib Dipatuhi Saat Implementasi & Review PR)

| Kode | Aturan | Penerapan Konkret di `web/` |
|---|---|---|
| **R-02** | **0 Em Dash (`—`) di UI Copy** | Dilarang keras menaruh karakter `—` pada seluruh teks antarmuka (headline, tombol, subjudul, deskripsi, tooltip, pesan error). Gunakan titik tengah (`·`), tanda hubung (`-`), titik dua (`:`), atau pisahkan jadi dua kalimat. |
| **R-17 / R-18** | **0 Angka & Testimoni Fiktif** | Dilarang menaruh testimoni karangan, logo partner palsu, atau angka statistik hardcoded (seperti *"10.000+ layar aktif"*). Counter di Landing Page wajib berasal dari `GET /public/stats`; jika seluruh metrik bernilai `0` atau API gagal, **sembunyikan seluruh blok counter**. |
| **Anti-Slop Visual** | **0 Gradient Biru-Ungu / Glow / Glassmorphism** | Dilarang menggunakan gradient biru-ungu/cyan-magenta, radial glow orb di latar, grid blueprint dekoratif, atau `backdrop-blur` berlapis. Gunakan satu aksen tunggal Vermilion (`#E05A2B` / `#C24116`). |
| **C-2** | **Fungsionalitas Penuh** | Setiap tombol, filter, dan tautan yang dirender wajib bekerja nyata. Tidak boleh ada tombol dummy atau fitur "Coming Soon" yang bisa diklik tapi tidak melakukan apa-apa. |
| **C-4 (A11y)** | **Keyboard Accessible & Focus Ring Jelas** | Semua elemen interaktif dapat diakses via `Tab`/`Enter`/`Space`/`Esc` dengan focus ring `2px solid #F3F2EE` (`ring-offset-2 ring-offset-[#0C0D0F]`), tap target mobile minimal `44x44px`, dan setiap input memiliki `<label htmlFor>` eksplisit. |
| **C-4 (Resilience)** | **Wajib 3 State di Setiap Halaman/Widget Data** | Setiap tampilan yang memuat data API/RPC wajib menyediakan: (1) **Loading State** (skeleton terukur sesuai tinggi konten atau indikator status jelas), (2) **Empty State** (penjelasan singkat + 1 CTA aksi utama), dan (3) **Error State** (pesan penyebab manusiawi + tombol `Coba Lagi`). |

---

## 3. Spesifikasi Halaman 1: Landing Page (`/`)

Landing Page ditulis dengan **struktur narasi konten produk** (bukan template SaaS generik). Seluruh UI copy bebas em dash (`—`) dan bebas angka/testimoni fiktif.

### 3.1 Seksi 1: Hero (Above the Fold)
- **Layout**: Grid 2 kolom di desktop (`1280px` max-width, 7 kolom teks / 5 kolom visual hardware), tumpuk vertikal di mobile.
- **Konten Kolom Kiri**:
  - Signal Rule `56x4px` `#E05A2B` + label kecil monospace: `MINI-VIDEOTRON DEPIN · BASE SEPOLIA`.
  - **Headline (H1)**: `"Ubah STB Bekas Rp150rb Jadi Layar Iklan UMKM Terverifikasi."`
  - **Subheadline**: `"Pasang di TV hiburan coffeeshop, warkop, barbershop, atau klinik. Setiap tayangan 15 detik diverifikasi langsung oleh hardware HDMI dan dicairkan otomatis on-chain."`
  - **2 CTA Spesifik**:
    1. Primary (`#C24116` -> hover `#E05A2B`): **`Pasang Iklan Sekarang`** -> `/advertiser/new`
    2. Secondary (`#17191D` border `#343942`): **`Daftarkan TV Usaha`** -> `/host/pair`
- **Konten Kolom Kanan (Visual Nyata, Bukan Skeleton Placeholder)**:
  - Ilustrasi/diagram arsitektur nyata atau foto unit ZTE B860H terhubung ke TV menampilkan pratinjau format **Letter-L (L-Bar)** & **Fullscreen 15d**, dilengkapi panel telemetri contoh berlabel jelas `Contoh Format Telemetri Perangkat` (`HDMI hpd_state: 1`, `EDID: SAMSUNG`, `EIP-712 Signed`).

### 3.2 Seksi 2: Cara Kerja Nyata (Alur 4 Tahap)
Grid 4 langkah berurutan dengan nomor monospace (`01` - `04`), garis penghubung horizontal `1px solid #343942`:
1. **`01 · Pasang STB`**: Host mencolokkan STB bekas ke TV usaha & WiFi, scan QR di HP, lalu atur jam buka serta tarif slot.
2. **`02 · Buat Kampanye`**: Pengiklan UMKM memilih lokasi dan slot jam (Reguler atau Prime Time), mengunggah materi iklan ke IPFS, lalu mengunci anggaran di escrow.
3. **`03 · Proof-of-Play`**: Iklan tayang 15 detik di sela hiburan TV. STB memverifikasi kabel HDMI, EDID, BSSID, mengambil screenshot `PixelCopy`, dan menandatangani log EIP-712.
4. **`04 · Cair Otomatis`**: Log valid di-settle dengan Merkle `proofRoot`. Setelah masa tunggu (*challenge window*) lewat tanpa dispute, Host langsung klaim 80% pendapatan ke wallet.

### 3.3 Seksi 3: Transparansi Verifikasi Hardware
Panel terstruktur 5 lapis bukti fisik + 1 kotak keterbukaan keterbatasan (membangun kepercayaan lewat kejujuran teknis):
- **Status Kabel HDMI (`hpd_state`)**: Membaca langsung `/sys/class/amhdmitx/amhdmitx0/hpd_state`. Kabel dicabut langsung membatalkan tayangan dan menolak log.
- **Identitas Fisik TV (EDID)**: Membaca `Display.getDeviceProductInfo()` saat pairing untuk mendeteksi pemindahan ke monitor lain atau dummy plug.
- **Kunci Lokasi WiFi (BSSID)**: Mencocokkan hash MAC address router tempat usaha agar STB tidak dibawa pulang.
- **Bukti Layar (`PixelCopy` Screenshot)**: Tangkap frame iklan 640x360 JPEG pada tayangan pertama dan tantangan acak server, lalu hash dimasukkan ke tanda tangan EIP-712.
- **Filter Jam Operasional & Slot**: Tayangan di luar jam buka toko (`openHour - closeHour`) atau di luar slot jam yang dibeli otomatis ditolak verifier.
- **Kotak Keterbukaan (*Transparansi Keterbatasan*)**: Menjelaskan jujur bahwa mematikan TV via remote menjaga `hpd_state = 1`, dan bagaimana sistem memitigasinya lewat jam operasional toko, HDMI-CEC, karakter TV hiburan pelanggan, serta *Optimistic Challenge Window*.

### 3.4 Seksi 4: Ekonomi 80/20 + Optimistic Payout (Nol Deposit Host)
Layout 2 kolom perbandingan langsung:
- **Kolom Kiri — Skema Bagi Hasil & Escrow**:
  - **80% untuk Host** (pemilik tempat usaha), **20% untuk Platform**.
  - Saldo pengiklan hanya terpotong untuk tayangan 15 detik yang selesai penuh dan lolos seluruh cek verifikasi. Sisa dana bisa ditarik (`withdrawRemaining`) setelah kampanye berakhir.
- **Kolom Kanan — Optimistic Delayed Payout (Nol Deposit Awal)**:
  - Host tidak perlu staking atau deposit kripto di awal.
  - Pendapatan masuk `Pending Payout` selama *challenge window* (produksi: 3 hari; testnet demo: 30 detik). Jika tidak ada dispute, dana otomatis menjadi `Claimable` tanpa menunggu persetujuan admin.

### 3.5 Seksi 5: Live Network Counter (Data Real Only — R-17/R-18)
- Memanggil `GET /public/stats` (Server Component dengan `revalidate: 30` atau client fetch via TanStack Query).
- Menampilkan 3 metrik dalam angka monospace:
  1. `Layar Aktif` (`activeDevices`)
  2. `Tayangan Terverifikasi` (`verifiedPlaysTotal`)
  3. `Total Payout On-Chain` (`settledPayoutUsdc`, diformat dari string integer micro-USDC 6 desimal ke `USDC`)
- **Aturan Wajib**:
  - Saat loading: tidak merender angka `0` palsu; tampilkan skeleton tipis.
  - **Jika semua nilai `0` atau endpoint error/timeout**: **sembunyikan seluruh Seksi 5** (return `null`) agar tidak menampilkan metrik kosong atau angka fiktif.

---

## 4. Spesifikasi Halaman 2: Dashboard Host (`/host`) — *Mobile-First*

Dirancang untuk pemilik coffeeshop/warkop/barbershop yang mengakses lewat HP (`360px - 430px` sebagai target utama, tetap rapi di desktop). Navigasi bawah persisten di mobile berisi 3 tab: **`Box Saya`** (`/host`), **`Pasang Box`** (`/host/pair`), dan **`Penghasilan`** (`/host/earnings`).

### 4.1 Daftar Box (`/host`)
- **Header Ringkas**: Ringkasan cepat (jumlah box online + total `Claimable Balance` dengan tautan langsung ke `/host/earnings`) + tombol primary **`+ Tambah Box`** (`/host/pair`).
- **Daftar Kartu STB** (1 kolom di mobile, 2 kolom di desktop; sumber: `GET /hosts/:address/devices` + read on-chain `DeviceRegistry.devices(device)`):
  - Setiap kartu menampilkan:
    - **Nama Venue & Lokasi** + kategori (`Coffeeshop`, `Warkop`, `Barbershop`, `Klinik`).
    - **Alamat Box** (monospace disingkat + tombol salin) & **Badge Status Koneksi**:
      - `Online` (`#34D399`, field `online == true` dari backend: heartbeat `< 180 detik` prod / `< 20 detik` demo) atau `Offline` (`#F87171`).
      - `HDMI Terhubung` (`#34D399`, `lastHdmiState == true`) atau `HDMI Terputus` (`#F87171`).
    - **Info Hardware & Jadwal**:
      - TV EDID (label/hash singkat dari onboarding) & status WiFi BSSID (`Sesuai` / `Anomali`).
      - Jam Buka: misal `09:00 - 22:00 WIB` + Jam Prime Time (`11:00-14:00, 17:00-21:00`).
      - Tarif: `Reguler $0.05/tayang · Prime $0.10/tayang · Maks 12 slot/jam`.
    - **Aksi Kartu**:
      - Toggle / Tombol **`Jeda Box`** atau **`Aktifkan Box`** -> memanggil `DeviceRegistry.setActive(deviceAddress, !active)` via `wagmi`. Saat transaksi pending, tombol menampilkan status `Menunggu Konfirmasi Wallet...` / `Memproses di Base Sepolia...`.
      - Tombol sekunder **`Edit Jadwal & Tarif`** -> membuka drawer/modal edit jam buka, jam Prime Time, tarif Reguler/Prime, dan kuota slot -> kirim `PATCH /devices/:address` (disertai signature wallet host untuk otorisasi).
- **3 State Wajib**:
  - *Loading*: 2 kartu skeleton setinggi 210px.
  - *Empty*: Pesan `"Belum ada STB terdaftar di wallet ini."` + tombol **`Scan QR & Daftarkan Box Pertama`** (`/host/pair`).
  - *Error*: Pesan gagal memuat daftar perangkat + tombol **`Coba Lagi`**.

### 4.2 Pairing 2-Langkah (`/host/pair`)
Mengimplementasikan alur aman anti front-running sesuai `PRD-v0.2.md` §6.1 dan `PRD-STB-App-v1.0.md` Page 3.

**Step Indicator** di bagian atas (3 langkah linear): `1. Scan QR STB` -> `2. Profil Tempat Usaha` -> `3. Konfirmasi On-Chain`.

#### Langkah 1: Scan QR Kamera HP atau Input Manual
- **Scanner Kamera** (`html5-qrcode` / `@yudiel/react-qr-scanner`) untuk membaca QR dari layar TV STB yang berisi JSON `{"device":"0x...","code":"A7K9P2"}` (atau URL pairing dengan query `?device=0x...&code=A7K9P2`).
- **Fallback Input Manual** (selalu tersedia di bawah scanner, untuk HP tanpa izin kamera atau tes desktop):
  - Input `Kode Pairing (6 Karakter)` (huruf kapital & angka, contoh `A7K9P2`).
  - Input `Alamat Perangkat (0x...)` (validasi format `isAddress` viem).
- Jika izin kamera ditolak browser, tampilkan pesan jelas (Error State scanner) dan fokuskan langsung ke input manual.

#### Langkah 2: Form Profil Venue & Tarif Slot
Seluruh field memiliki `<label>` eksplisit dan validasi real-time (Zod):
1. **Nama Tempat Usaha** (teks, 3-60 karakter, contoh: `Kopi Kenangan Ruko Selatan`).
2. **Kategori Tempat** (select dengan enum API uppercase: `COFFEESHOP`, `WARKOP`, `BARBERSHOP`, `KLINIK`, `OTHER` — label UI: `Coffeeshop`, `Warkop`, `Barbershop`, `Klinik`, `Lainnya`).
3. **Lokasi / Kecamatan & Kota** (teks, contoh: `Tebet, Jakarta Selatan`).
4. **Timezone** (select: `Asia/Jakarta` WIB, `Asia/Makassar` WITA, `Asia/Jayapura` WIT — default `Asia/Jakarta`).
5. **Jam Operasional** (`openHour` dan `closeHour`, format 0-23, syarat `closeHour > openHour`, contoh `09:00` - `22:00`).
6. **Jam Prime Time** (multi-select chip jam dalam rentang jam buka, contoh `11:00-14:00` dan `17:00-21:00`).
7. **Tarif per Tayang 15 Detik (USDC)**:
   - `Tarif Reguler` (input desimal maks 6 digit, misal `0.05` USDC -> dikirim sebagai string integer micro-USDC `"50000"`).
   - `Tarif Prime Time` (harus `>= Tarif Reguler`, misal `0.10` USDC -> `"100000"`).
8. **Kuota Maks Slot Iklan per Jam** (angka 1-12, default `12` slot/jam = 3 menit iklan per jam; dapat disesuaikan setelah pairing lewat `PATCH /devices/:address`).
- Tombol **`Lanjut & Hubungkan STB`**: memanggil `POST /devices/:address/pairing-init` dengan `hostAddress`, `pairingCode`, dan seluruh profil venue (mengembalikan `{ status: "WAITING_DEVICE_SIGNATURE", deviceAddress, registryAddress }`).

#### Langkah 3: Tunggu Signature STB & Registrasi On-Chain
1. Setelah `pairing-init` sukses, UI otomatis melakukan polling ke `GET /devices/:address/pairing-status` setiap **2 detik** (timeout 120 detik dengan tombol `Coba Polling Ulang`).
2. Status live tampil jelas:
   - `Menunggu STB menandatangani identitas perangkat...` (STB membaca `hostAddress` lalu menandatangani `keccak256(abi.encodePacked(host, chainId, deviceRegistry))`).
   - Setelah `signature != null` diterima dari backend: tampilkan ringkasan (`Device Address`, `TV EDID`, `WiFi BSSID Hash`, `Jam Buka`) + aktifkan tombol primary **`Konfirmasi Pendaftaran di Wallet`**.
3. Klik tombol -> panggil `DeviceRegistry.registerDevice(deviceAddress, signature)` via `useWriteContract` + `useWaitForTransactionReceipt`. Tangani custom error kontrak (`DeviceAlreadyRegistered`, `InvalidSignature`) dengan pesan error ramah pengguna.
4. Setelah tx confirmed: tampilkan status `Box Berhasil Terdaftar`, link BaseScan (`txHash`), dan tombol **`Lihat Daftar Box`** (`/host`).

### 4.3 Penghasilan & Klaim (`/host/earnings`)
Halaman ini **memisahkan secara tegas** dana yang masih dalam masa *challenge window* dengan dana yang sudah bisa ditarik agar model **Optimistic Delayed Payout** langsung dipahami host maupun juri.

- **2 Kartu Ringkasan Atas** (2 kolom di desktop, tumpuk di mobile):
  1. **Kartu `Pending Payout`** (aksen border kiri `#FBBF24`):
     - Total nominal `USDC` yang masih terkunci di `PendingPayout` (`now < unlockAt` atau `disputed == true`).
     - Keterangan singkat: `"Otomatis menjadi Claimable saat waktu tunggu selesai tanpa dispute."`
  2. **Kartu `Claimable Balance`** (aksen border kiri `#34D399`):
     - Total nominal `USDC` siap klaim (`now >= unlockAt && !disputed && !claimed`).
     - Tombol primary **`Claim Semua (<nominal> USDC)`** -> memanggil `CampaignEscrow.claim(claimablePayoutIds)`. Disabled jika `claimablePayoutIds.length === 0`.
- **Tab / Seksi Daftar Payout**:
  - **Seksi 1: Menunggu Pencairan (`Pending Payout`)**:
    - Daftar kartu/baris per `payoutId`: ID Kampanye, nama Box, jumlah tayang valid, nominal `USDC` (bagian 80% host), **Countdown Timer Real-Time** (`00:24` pada demo 30 detik atau `2h 14j` pada produksi — dihitung dari `unlockAt - currentTimestamp`), badge status (`Menunggu Window` `#FBBF24` / `Dalam Dispute` `#F87171`), dan tautan tx `Settled` di BaseScan.
    - **Auto-Transition**: Begitu countdown mencapai `00:00` (dan tidak disputed), item otomatis berpindah ke daftar `Claimable` tanpa perlu refresh manual halaman!
  - **Seksi 2: Siap Diklaim (`Claimable`)**:
    - Checkbox per `payoutId` (semua tercentang default) + tombol **`Claim Terpilih`**.
  - **Seksi 3: Riwayat Cair (`Claimed` & `Slashed`)**:
    - Daftar riwayat payout yang sudah selesai: status `Claimed` (`disputed == false && claimed == true`, dengan link tx `Claimed` di BaseScan) atau `Slashed` (`disputed == true && claimed == true`, dana dikembalikan ke escrow pengiklan akibat dispute terbukti).

---

## 5. Spesifikasi Halaman 3: Dashboard Pengiklan (`/advertiser`) — *Desktop-First*

Dirancang untuk UMKM, pemilik brand lokal, atau agensi yang mengatur kampanye dan memverifikasi bukti tayang dari laptop/desktop (`1280px+`, tetap responsif ke tablet/mobile).

### 5.1 Daftar Kampanye (`/advertiser`)
- **Header**: Judul `Kampanye Saya`, saldo `MockUSDC` wallet saat ini (dari `MockUSDC.balanceOf`), tombol sekunder **`Faucet MockUSDC (Demo)`** (tampil saat testnet), dan tombol primary **`+ Buat Kampanye`** (`/advertiser/new`).
- **Ringkasan Metrik (3 Kartu)**: Kampanye Aktif, Total Tayang Valid, Total Sisa Escrow (`USDC`).
- **Tabel Kampanye** (sumber: `GET /campaigns?advertiser=<address>` digabung dengan state on-chain `CampaignEscrow.campaigns(id)`):
  - Kolom:
    1. `ID & Materi` (thumbnail kecil + nama/ID kampanye + badge format `Fullscreen 15d` atau `Letter-L`).
    2. `Target & Slot` (jumlah layar, tier `Reguler` / `Prime Time`, jam slot misal `11:00 - 14:00`).
    3. `Tayang Valid` (angka monospace).
    4. `Sisa Escrow / Total Budget` (bar progres tipis + nominal `USDC`).
    5. `Status` (`Aktif` `#34D399` · `Dijeda` `#FBBF24` · `Selesai` `#A9B0BC`).
    6. `Aksi`:
       - Tautan **`Detail & Bukti`** -> `/advertiser/campaigns/[id]`.
       - Tombol **`Withdraw Remaining`** -> memanggil `CampaignEscrow.withdrawRemaining(campaignId)`.
         - **Aturan Aktivasi Tombol**: Hanya aktif (`enabled`) apabila `block.timestamp >= endsAt + SETTLE_GRACE_PERIOD` **dan** sisa budget `> 0`. Jika belum melewati grace period, tombol dalam state disabled dengan keterangan waktu buka (`Tersedia dalam <countdown>`).
- **3 State Wajib**: Skeleton tabel (Loading), Empty state dengan CTA `Buat Kampanye Pertama`, Error state dengan tombol `Coba Lagi`.

### 5.2 Wizard Buat Kampanye (`/advertiser/new`) — 3 Langkah

Stepper linear persisten di atas halaman: `1. Pilih Layar & Slot Jam` -> `2. Upload Media & Format` -> `3. Anggaran & Escrow`.

#### Langkah 1: Pilih Layar & Slot Jam (Dayparting)
- **Filter Bar**:
  - Pencarian lokasi/nama tempat (`location`), filter kategori (`Semua`, `Coffeeshop`, `Warkop`, `Barbershop`, `Klinik`), filter jam operasional (misal `Buka di Jam...`), dan toggle `Hanya Layar Online & HDMI Aktif`.
- **Daftar Layar Tersedia** (`GET /devices?status=ACTIVE&...`):
  - Setiap baris/kartu menampilkan: checkbox pilih layar, nama venue, lokasi, kategori, status live (`Online` + `HDMI Terhubung`), jam buka (`09:00 - 22:00 WIB`), serta tarif `Reguler` dan `Prime Time`.
- **Pemilih Slot Jam & Tier (Kapasitas 12 Slot/Jam)**:
  - Setelah >= 1 layar dipilih, panggil `GET /devices/:address/slots?date=YYYY-MM-DD` untuk memuat ketersediaan 24 jam per layar (`hour`, `isOpen`, `tier`, `pricePerPlay`, `usedSlots`, `maxSlots`, `availableSlots`), lalu tampilkan grid jam operasional berdasarkan irisan jam buka layar terpilih.
  - Pengiklan memilih **Tier**:
    - **`Reguler (Off-Peak)`**: menandai jam reguler dengan tarif reguler.
    - **`Prime Time`**: menandai jam sibuk (misal `11:00-14:00`, `17:00-21:00`) dengan tarif prime.
  - Setiap blok jam menampilkan **sisa kuota slot real** (contoh: `Tersisa 7/12 slot` atau `Penuh 0/12`).
  - Pengiklan memilih rentang jam (`slotStartHour` - `slotEndHour`) dan **jumlah slot per jam yang dibeli** (`1` sampai `sisa kuota`):
    - Shortcut tombol **`Borong Penuh (Full Share-of-Voice)`** untuk langsung memilih seluruh sisa slot pada jam tersebut (atau 12/12 jika masih kosong).
  - Tarif `pricePerPlay` dikunci otomatis dari tier yang dipilih (jika multi-device berbeda tarif, validasi agar layar dalam 1 kampanye memiliki `pricePerPlay` seragam atau tampilkan peringatan jelas untuk pisah kampanye).

#### Langkah 2: Upload Materi Iklan & Format Layar TV
- **Upload Area** (`drag & drop` atau klik pilih file):
  - Format diterima: Video (`MP4`, `WebM`) atau Gambar (`JPG`, `PNG`) — sesuai MIME backend (`video/mp4`, `video/webm`, `image/jpeg`, `image/png`).
  - Batas ukuran ketat di sisi klien & server: **Maksimal 20 MB**. Validasi sebelum upload; jika melebihi 20 MB, tampilkan pesan error spesifik tanpa mengirim request.
  - Saat file dipilih -> otomatis unggah ke `POST /media` (multipart/form-data -> Pinata IPFS) dengan progress bar persentase -> terima `cid`, `mediaUrl`, `previewUrl`, `mediaHash` (`bytes32` SHA-256), `mediaType` (`"VIDEO" | "IMAGE"`), dan `sizeBytes`.
- **Pilihan Format Tampilan STB** (`format` — exact match `AdOverlayService.kt` & `Models.kt`):
  - **`Fullscreen 15d`** (`"FULLSCREEN"`): Iklan tampil layar penuh selama 15 detik di sela hiburan.
  - **`Letter-L (L-Bar)`** (`"LBAR"`): Iklan tampil di strip bawah & sisi kanan layar sementara video hiburan tetap berjalan di kotak utama.
- **Live Preview Layar TV (16:9)**:
  - Menampilkan pratinjau langsung materi yang diunggah di dalam bingkai rasio `16:9` berlatar gelap, lengkap dengan:
    - Garis putus-putus opsional **5% TV Overscan Safe Area** (selaras dengan `applyTvOverscanPadding()` di `TvUi.kt`).
    - Toggle simulasi antara mode `Fullscreen 15d` dan `Letter-L (L-Bar)` (di mode Letter-L, area hiburan ditampilkan sebagai simulasi layar TV tempat usaha sehingga pengiklan melihat komposisi nyata).

#### Langkah 3: Ringkasan Biaya, Faucet (Demo), Approve, & Create Campaign
- **Form Parameter Anggaran**:
  - Input **Total Anggaran (`budget` dalam USDC)** atau slider jumlah target tayangan.
  - Input **Tanggal & Jam Berakhir (`endsAt`)** (wajib di masa depan; preset cepat di `DEMO_MODE`: `+10 Menit`, `+1 Jam`, `+1 Hari`).
- **Ringkasan Biaya Otomatis (Panel Kanan Sticky)**:
  - Layar terpilih (`N` box), Tier & Rentang Jam (`Prime Time · 17:00 - 21:00`), Format (`Fullscreen 15d` / `Letter-L`), `pricePerPlay` (USDC), Total Budget (USDC), **Estimasi Maksimal Tayang** (`floor(budget / pricePerPlay)` tayangan valid), serta catatan transparan: *"Dana terkunci di smart contract escrow dan hanya berkurang saat iklan selesai tayang dan lolos verifikasi."*
- **Urutan Transaksi On-Chain (Explicit Multi-Step Buttons)**:
  1. *(Khusus Testnet / Demo)* **Cek Saldo MockUSDC**: Jika `balance < budget`, tampilkan tombol **`Ambil 100 MockUSDC (Faucet)`** -> memanggil `MockUSDC.faucet(connectedAddress, 100_000_000n)` (maks `100_000 * 1e6` per tx tanpa cooldown).
  2. **Langkah A — `Approve MockUSDC`**: Memanggil `MockUSDC.approve(campaignEscrowAddress, budgetUnits)`. Otomatis dilewati (ditandai selesai) jika `allowance >= budgetUnits`.
  3. **Langkah B — `Buat Kampanye & Kunci Escrow`**: Memanggil `CampaignEscrow.createCampaign(mediaHash, budgetUnits, pricePerPlayUnits, endsAtUnix)`.
  4. **Sinkronisasi Off-Chain**: Setelah receipt confirmed dan event `CampaignCreated` terbaca (`onchainId`), frontend otomatis mengirim `POST /campaigns` berisi `{ onchainId, advertiser, title, mediaCid, mediaUrl, mediaHash, mediaType, format, durationSec, slotTier, slotStartHour, slotEndHour, slotsPerHour, pricePerPlay, budget, endsAt, deviceAddresses, txHash }` (seluruh nilai uang dalam string integer micro-USDC) -> redirect ke `/advertiser/campaigns/[id]`.
  - *Resilience*: Jika tx on-chain sukses namun `POST /campaigns` gagal jaringan, simpan payload di `sessionStorage` dan tampilkan tombol **`Ulangi Sinkronisasi Metadata Kampanye`** (tanpa membuat tx on-chain ganda).

### 5.3 Detail Kampanye (`/advertiser/campaigns/[id]`)
Sumber data: `GET /campaigns/:id/stats` + on-chain `CampaignEscrow.campaigns(id)`.
- **Header Kampanye**: ID Kampanye, status badge, tombol **`Withdraw Remaining`** (bila memenuhi syarat `endsAt + SETTLE_GRACE_PERIOD`), tautan materi IPFS, dan ringkasan 4 kartu metrik:
  1. `Tayang Valid` (angka monospace)
  2. `Log Ditolak` (angka monospace, warna `#F87171` bila > 0)
  3. `Escrow Terpakai` vs `Sisa Escrow` (`USDC`)
  4. `Bukti Screenshot` (jumlah screenshot terverifikasi)
- **Grafik Tayang Valid per Jam**:
  - Bar chart sederhana dan tajam (Recharts / SVG responsif) dengan bar solid `#E05A2B` (tanpa gradient/glow), sumbu X jam lokal (`09:00` - `22:00`), sumbu Y jumlah tayangan valid, tooltip monospace saat hover/fokus.
- **Tabel Kinerja per Box**:
  - Kolom: Nama Venue & Lokasi, Status Live (`Online/Offline` + `HDMI`), Tayang Valid, Tayang Ditolak, Biaya Terpakai (`USDC`), Screenshot Terakhir.
- **Galeri Screenshot Bukti Tayang (`PixelCopy`)**:
  - Grid responsif (3 kolom desktop, 1-2 kolom mobile) menampilkan gambar `640x360 JPEG` dari Storage/R2.
  - Setiap kartu screenshot menampilkan:
    - Badge pemicu: `Tayangan Pertama` (`nonce == null`) atau `Tantangan Acak` (`nonce != null`).
    - **Timestamp lokal** (`capturedAt`, contoh: `12 Des 2026 · 14:05:22 WIB`) & nama Box (`venueName`).
    - **Hash Screenshot (`sha256`)** (monospace disingkat + tombol salin penuh untuk audit EIP-712 `screenshotHash`).
  - Klik gambar membuka modal lightbox beresolusi penuh dengan metadata lengkap (termasuk `seq`, `edidHash`, `wifiBssidHash`).
- **Riwayat Settlement On-Chain**:
  - Tabel transaksi `Settled` untuk kampanye ini: `payoutId`, Box, jumlah tayang, nominal `USDC`, `proofRoot` (monospace + salin), dan tautan eksternal **`Lihat di BaseScan`** (`https://sepolia.basescan.org/tx/<txHash>`).

---

## 6. Spesifikasi Halaman 4: Panel Admin (`/admin`)

Dirancang untuk operator platform dan **kendali panggung demo live (4 menit)**.

### 6.1 Kontrol Akses (Role Guard)
- Saat halaman dibuka, cek `hasRole(ADMIN_ROLE, connectedAddress)` pada `CampaignEscrow` (dan `DeviceRegistry`).
- Jika wallet belum terhubung atau tidak memiliki `ADMIN_ROLE`: tampilkan layar akses terbatas dengan alamat wallet saat ini dan pesan jelas (tanpa menyembunyikan tabel *read-only* Log Ditolak apabila `NEXT_PUBLIC_DEMO_MODE=true` untuk kemudahan presentasi, namun seluruh tombol mutasi on-chain/backend dikunci).

### 6.2 Tab / Seksi 1: Log Ditolak Real-Time (Demo Anti-Fraud)
- Sumber: `GET /admin/rejected-logs` dengan polling otomatis setiap **3 detik** (bisa dijeda lewat toggle `Auto-Refresh: Aktif`).
- **Filter Cepat (`rejectReason` — exact 9 enum Backend)**: `Semua`, `HDMI_DISCONNECTED`, `OUTSIDE_OPERATING_HOURS`, `OUTSIDE_CAMPAIGN_SLOT`, `INVALID_SIGNATURE`, `DEVICE_INACTIVE`, `MEDIA_HASH_MISMATCH`, `INVALID_SEQ_REPLAY`, `RATE_LIMIT_EXCEEDED`, `ANOMALY_BSSID_EDID`.
- **Tabel Log Ditolak**:
  - Kolom: Waktu (`HH:mm:ss WIB`), Nama Box & Device Address, Campaign ID, **Alasan Penolakan** (badge `#F87171` tebal untuk `HDMI_DISCONNECTED` & `OUTSIDE_OPERATING_HOURS`), `hpd_state` (`0` / `1`), `seq`.
  - Baris baru yang masuk < 5 detik ditandai sorotan border kiri `#F87171` (tanpa animasi berkedip berlebihan) agar momen demo cabut kabel HDMI langsung terlihat juri.

### 6.3 Tab / Seksi 2: Settlement Demo (`Settle Sekarang`)
- Sumber data: `GET /admin/settlement-queue` (field `unsettled`) yang menampilkan antrean log valid belum di-settle per pasangan `(campaignId, deviceAddress)` lengkap dengan `venueName`, `unsettledPlays`, dan `estimatedGrossUsdc`.
- Tombol primary **`Settle Sekarang (Demo)`** per baris atau **`Settle Semua Batch`**:
  - Memanggil `POST /admin/settle` (dengan body `{ campaignId, deviceAddress }` atau kosong untuk batch).
  - Menampilkan state loading hingga backend mengirim transaksi `CampaignEscrow.settle(...)` dan mengembalikan `{ settledCount, settlements: [{ payoutIdOnchain, campaignId, deviceAddress, plays, hostAmountUsdc, feeAmountUsdc, proofRoot, unlockAt, txHash }] }`.
  - Menampilkan toast/panel hasil dengan link langsung ke BaseScan dan tombol pintas ke `/host/earnings` untuk mendemokan countdown 30 detik.

### 6.4 Tab / Seksi 3: Kontrol Dispute (`Flag Dispute` & `Resolve Dispute`)
- Sumber data: `GET /admin/settlement-queue` (field `pendingPayouts`) yang menampilkan daftar `PendingPayout` yang masih aktif dalam *challenge window* (`now < unlockAt`) atau sedang berstatus `disputed == true` (lengkap dengan flag `disputed`, `slashed`, `claimed`).
- **Aksi pada Payout Normal (`!disputed && !claimed`)**:
  - Tombol **`Flag Dispute`** -> membuka modal input alasan/bukti (teks/URL bukti di-hash menjadi `keccak256` -> `bytes32 evidenceHash`, atau input `bytes32` langsung) -> memanggil `CampaignEscrow.flagDispute(payoutId, evidenceHash)` lalu mencatat metadata ke `POST /admin/disputes/:payoutId/flag` (`{ evidenceHash, reason, txHash }`).
- **Aksi pada Payout Disputed (`disputed == true && !claimed`)**:
  - 2 tombol eksplisit dengan dialog konfirmasi wajib:
    1. **`Slash (Kembalikan ke Pengiklan)`** (warna `#991B1B` / `#DC2626`) -> memanggil `CampaignEscrow.resolveDispute(payoutId, true)` lalu sinkron ke `POST /admin/disputes/:payoutId/resolve` (`{ slash: true, txHash }`).
    2. **`Unlock (Bebaskan ke Host)`** (warna `#17191D` border `#34D399`) -> memanggil `CampaignEscrow.resolveDispute(payoutId, false)` lalu sinkron ke `POST /admin/disputes/:payoutId/resolve` (`{ slash: false, txHash }`).

### 6.5 Tab / Seksi 4: Moderasi Kampanye & Perangkat
- Daftar seluruh kampanye (beserta preview materi IPFS) dengan tombol **`Nonaktifkan Kampanye`** / **`Aktifkan Kampanye`** -> memanggil `CampaignEscrow.setActive(campaignId, bool)` dan sinkronisasi status off-chain ke `PATCH /admin/campaigns/:id/moderate` (`{ status: "ACTIVE" | "PAUSED" | "REJECTED", reason? }`).
- Daftar seluruh perangkat terdaftar dengan tombol **`Nonaktifkan Box`** / **`Aktifkan Box`** (`DeviceRegistry.setActive(deviceAddress, bool)`).

---

## 7. Peta Integrasi (Web <-> Backend API <-> Smart Contracts `wagmi`)

> **Catatan Sinkronisasi**: Tabel di bawah adalah kontrak integrasi lintas-modul antara `web/`, `backend/`, dan `contracts/`. Nama fungsi ABI dan path REST API disinkronkan 100% dengan `PRD-Smart-Contracts-v1.0.md` dan `PRD-Backend-Verifier-v1.0.md`.

### 7.1 Pemanggilan Smart Contract (`wagmi` v2 + `viem`)

| Halaman | Kontrak | Fungsi | Tipe | Parameter & Keterangan |
|---|---|---|---|---|
| `/host` | `DeviceRegistry` | `devices(address)` | Read | Cek `host`, `active`, `registeredAt` on-chain |
| `/host`, `/advertiser/new` | `DeviceRegistry` | `isDeviceActive(address)` | Read | Helper status aktif device on-chain |
| `/host`, `/admin` | `DeviceRegistry` | `setActive(address,bool)` | Write | Host (pemilik) atau `ADMIN_ROLE` jeda/aktifkan box |
| `/host/pair` | `DeviceRegistry` | `registerDevice(address,bytes)` | Write | `device`, `sig` hasil tanda tangan STB (`keccak256(host, chainId, registry)`) |
| `/host/earnings` | `CampaignEscrow` | `payouts(uint256)` | Read | Baca `PendingPayout` (`host`, `campaignId`, `amount`, `unlockAt`, `disputed`, `claimed`) |
| `/host/earnings` | `CampaignEscrow` | `claim(uint256[])` | Write | Klaim batch `payoutIds` milik host yang sudah melewati `unlockAt` & tidak disputed |
| `/advertiser`, `/advertiser/new` | `MockUSDC` | `balanceOf(address)` | Read | Saldo USDC pengiklan (6 desimal) |
| `/advertiser`, `/advertiser/new` | `MockUSDC` | `allowance(address,address)` | Read | Cek allowance ke `CampaignEscrow` |
| `/advertiser`, `/advertiser/new` | `MockUSDC` | `faucet(address,uint256)` | Write | Mint MockUSDC testnet untuk demo (maks `100_000 * 1e6` per tx, tanpa cooldown) |
| `/advertiser/new` | `MockUSDC` | `approve(address,uint256)` | Write | Approve `CampaignEscrow` sebesar `budget` |
| `/advertiser/new` | `CampaignEscrow` | `createCampaign(bytes32,uint128,uint64,uint64)` | Write | `(mediaHash, budget, pricePerPlay, endsAt)` -> baca event `CampaignCreated` untuk `onchainId` |
| `/advertiser`, `/advertiser/campaigns/[id]` | `CampaignEscrow` | `campaigns(uint256)` | Read | Baca state escrow on-chain (`budget` tersisa, `pricePerPlay`, `endsAt`, `active`) |
| `/advertiser`, `/advertiser/campaigns/[id]` | `CampaignEscrow` | `SETTLE_GRACE_PERIOD()` | Read | Hitung waktu minimum buka tombol `Withdraw Remaining` (demo `60`s / prod `86400`s) |
| `/advertiser`, `/advertiser/campaigns/[id]` | `CampaignEscrow` | `withdrawRemaining(uint256)` | Write | Tarik sisa escrow setelah `block.timestamp >= endsAt + SETTLE_GRACE_PERIOD` |
| `/advertiser`, `/admin` | `CampaignEscrow` | `setActive(uint256,bool)` | Write | Pengiklan (pemilik) atau `ADMIN_ROLE` moderasi aktif/nonaktif kampanye |
| `/admin` | `CampaignEscrow` | `hasRole(bytes32,address)` | Read | Verifikasi `ADMIN_ROLE` (`keccak256("ADMIN_ROLE")`) untuk akses Panel Admin |
| `/admin` | `CampaignEscrow` | `flagDispute(uint256,bytes32)` | Write | Bekukan payout (`payoutId`, `evidenceHash`) sebelum `unlockAt` |
| `/admin` | `CampaignEscrow` | `resolveDispute(uint256,bool)` | Write | `slash = true` (kembali ke pengiklan) atau `false` (bebas ke host) |

### 7.2 Autentikasi & Pemanggilan Backend REST API

**Pola Autentikasi Dashboard**:
- **Rute Publik** (`GET /public/stats`, `GET /devices`, `GET /devices/:address/slots`, `GET /campaigns/:id/stats`): tanpa auth.
- **Rute Host & Pengiklan** (mutasi & data privat): SIWE ringan via `POST /auth/nonce` -> tanda tangan wallet -> `POST /auth/verify` -> header `Authorization: Bearer <jwt>`. Saat `DEMO_MODE=true`, backend juga menerima fallback header `x-wallet-address: 0x...` untuk kelancaran demo.
- **Rute Admin (`/admin/*`)**: header `Authorization: Bearer <jwt>` (dari wallet ber-role `ADMIN`) atau `x-admin-api-key: <ADMIN_API_KEY>`.
- **Format Nilai Uang**: Seluruh field moneter (`regularPrice`, `primePrice`, `pricePerPlay`, `budget`, `amountUsdc`, dll.) menggunakan **string integer micro-USDC (6 desimal)** (contoh `"50000"` = `0.05 USDC`) untuk presisi 100% tanpa galat floating-point, diformat di UI lewat `formatUnits(BigInt(val), 6)`.

| Halaman | Method & Endpoint | Request / Query | Response Inti |
|---|---|---|---|
| Global Auth | `POST /auth/nonce` & `POST /auth/verify` | `{ address, message, signature }` | `{ nonce }` -> `{ token, address, role }` |
| `/` | `GET /public/stats` | - | `{ activeDevices, onlineDevices, verifiedPlaysTotal, rejectedPlaysTotal, totalEscrowUsdc, settledPayoutUsdc, activeCampaigns, recentProofs: [...] }` |
| `/host`, `/host/earnings` | `GET /hosts/:address/devices` | Path: `address` | `{ devices: [...], summary: { pendingBalanceUsdc, claimableBalanceUsdc, totalEarnedUsdc }, pendingPayouts: [{ id, payoutIdOnchain, campaignId, deviceAddress, plays, amountUsdc, proofRoot, unlockAt, disputed, slashed, claimed, claimable, txHash }] }` |
| `/host` | `PATCH /devices/:address` | Body (partial): `{ name?, category?, locationLabel?, openHour?, closeHour?, primeHours?, regularPrice?, primePrice?, maxSlotsPerHour?, status? }` | Updated device object |
| `/host/pair` | `POST /devices/:address/pairing-init` | Body: `{ hostAddress, pairingCode, name, category, locationLabel, openHour, closeHour, primeHours, regularPrice, primePrice, timezone }` | `{ status: "WAITING_DEVICE_SIGNATURE", deviceAddress, registryAddress }` |
| `/host/pair` | `GET /devices/:address/pairing-status` | Path: `address` | `{ registered, hostAddress, registryAddress, signature, edidHash, wifiBssidHash }` |
| `/advertiser/new` | `GET /devices` | Query: `category`, `location`, `search`, `openAt`, `tier`, `status=ACTIVE` | `{ devices: [{ address, hostAddress, name, category, locationLabel, openHour, closeHour, primeHours, regularPrice, primePrice, maxSlotsPerHour, timezone, status, hdmiConnected, online, lastHeartbeatAt, availableSlotsSummary }] }` |
| `/advertiser/new` | `GET /devices/:address/slots` | Query: `date=YYYY-MM-DD` | `{ deviceAddress, openHour, closeHour, maxSlotsPerHour, hours: [{ hour, isOpen, tier: "REGULAR"\|"PRIME", pricePerPlay, usedSlots, maxSlots, availableSlots }] }` |
| `/advertiser/new` | `POST /media` | `multipart/form-data` (`file`, maks 20 MB) | `{ cid, mediaUrl, previewUrl, mediaHash, mediaType: "VIDEO"\|"IMAGE", sizeBytes }` |
| `/advertiser/new` | `POST /campaigns` | Body: `{ onchainId, advertiser, title, mediaCid, mediaUrl, mediaHash, mediaType, format: "FULLSCREEN"\|"LBAR", durationSec, slotTier: "REGULAR"\|"PRIME", slotStartHour, slotEndHour, slotsPerHour, pricePerPlay, budget, endsAt, deviceAddresses, txHash }` | Created campaign + `campaignDevices` |
| `/advertiser` | `GET /campaigns` | Query: `advertiser=0x...`, `status` | `{ campaigns: [...] }` |
| `/advertiser/campaigns/[id]` | `GET /campaigns/:id/stats` | Path: `id` | `{ campaign, totals: { validPlays, rejectedPlays, spentUsdc, remainingBudgetUsdc }, hourlyPlays: [{ hour, validPlays, rejectedPlays }], byDevice: [{ deviceAddress, venueName, validPlays, rejectedPlays, hdmiConnected, lastPlayedAt }], screenshots: [{ id, deviceAddress, venueName, url, sha256, nonce, capturedAt }], settlements: [{ payoutIdOnchain, deviceAddress, plays, amountUsdc, proofRoot, unlockAt, disputed, claimed, txHash }] }` |
| `/admin` | `GET /admin/rejected-logs` | Query: `device`, `campaignId`, `reason`, `limit=50` | `{ logs: [{ id, deviceAddress, venueName, campaignId, seq, playedAt, hdmiConnected, edidHash, wifiBssidHash, rejectReason, createdAt }] }` |
| `/admin` | `GET /admin/settlement-queue` | - | `{ unsettled: [{ campaignId, deviceAddress, venueName, unsettledPlays, estimatedGrossUsdc }], pendingPayouts: [{ payoutIdOnchain, campaignId, deviceAddress, hostAddress, plays, hostAmountUsdc, proofRoot, unlockAt, disputed, slashed, claimed, txHash }] }` |
| `/admin` | `POST /admin/settle` | Body: `{ campaignId?, deviceAddress? }` | `{ settledCount, settlements: [{ payoutIdOnchain, campaignId, deviceAddress, plays, hostAmountUsdc, feeAmountUsdc, proofRoot, unlockAt, txHash }] }` |
| `/admin` | `PATCH /admin/campaigns/:id/moderate` | Body: `{ status: "ACTIVE"\|"PAUSED"\|"REJECTED", reason? }` | Updated campaign |
| `/admin` | `POST /admin/disputes/:payoutId/flag` & `.../resolve` | Flag: `{ evidenceHash, reason, txHash? }` · Resolve: `{ slash, txHash? }` | Updated dispute & settlement status |

---

## 8. Struktur Folder `web/` & Konfigurasi Lingkungan

```text
web/
├── next.config.mjs                # Konfigurasi image domains (Pinata IPFS, R2/Supabase)
├── tailwind.config.ts             # Token exact dari TvUi.kt (canvas, surface, accent, status)
├── src/
│   ├── app/
│   │   ├── layout.tsx             # Font (Plus Jakarta Sans, JetBrains Mono), Web3Provider, Topbar
│   │   ├── globals.css            # CSS variables, focus-visible ring, tabular-nums
│   │   ├── page.tsx               # Halaman 1: Landing Page (/)
│   │   ├── host/
│   │   │   ├── layout.tsx         # Mobile bottom nav khusus Host
│   │   │   ├── page.tsx           # Daftar Box (/host)
│   │   │   ├── pair/page.tsx      # Pairing 2-Langkah (/host/pair)
│   │   │   └── earnings/page.tsx  # Pending vs Claimable & Claim (/host/earnings)
│   │   ├── advertiser/
│   │   │   ├── page.tsx           # Daftar Kampanye (/advertiser)
│   │   │   ├── new/page.tsx       # Wizard Buat Kampanye 3 Langkah (/advertiser/new)
│   │   │   └── campaigns/[id]/page.tsx # Detail Kampanye & Galeri Screenshot
│   │   └── admin/
│   │       └── page.tsx           # Panel Admin: Moderasi, Log Ditolak, Settle, Dispute
│   ├── components/
│   │   ├── ui/                    # Primitif antislop: Panel, Button, SignalRule, StatusBadge, StateBox (Empty/Loading/Error), Modal
│   │   ├── layout/                # Topbar, WrongNetworkBanner, MobileHostNav
│   │   ├── host/                  # DeviceCard, QrScanner, PairingForm, PayoutCountdownRow
│   │   ├── advertiser/            # SlotPickerGrid, TvFramePreview, MediaUploader, HourlyPlaysChart, ScreenshotGallery
│   │   └── admin/                 # RejectedLogsTable, SettleQueuePanel, DisputeControlModal
│   ├── lib/
│   │   ├── api.ts                 # Typed fetch wrapper + error normalizer ke Backend REST API
│   │   ├── wagmi.ts               # Konfigurasi Reown AppKit + Base Sepolia (chainId 84532)
│   │   ├── contracts.ts           # Alamat kontrak + ABI (MockUSDC, DeviceRegistry, CampaignEscrow)
│   │   └── format.ts              # Format USDC (6 desimal), shortenAddress, formatWib, countdown
│   └── types/
│       └── api.ts                 # Shared TypeScript interfaces untuk response Backend & on-chain
```

### Variabel Lingkungan (`.env.local`)
```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
NEXT_PUBLIC_CHAIN_ID=84532
NEXT_PUBLIC_RPC_URL=https://sepolia.base.org
NEXT_PUBLIC_EXPLORER_URL=https://sepolia.basescan.org
NEXT_PUBLIC_REOWN_PROJECT_ID=<walletconnect_project_id>
NEXT_PUBLIC_MOCK_USDC_ADDRESS=0x...
NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS=0x...
NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS=0x...
NEXT_PUBLIC_DEMO_MODE=true
```

---

## 9. Checklist QA & Acceptance Criteria

### 9.1 Design System & Antislop Gate
- [ ] Seluruh warna latar, kartu, border, teks, aksen `#E05A2B`/`#C24116`, dan warna semantik identik dengan token `TvUi.kt` (rasio kontras >= 4.5:1 WCAG AA).
- [ ] **0 em dash (`—`)** di seluruh teks UI yang dirender ke pengguna (R-02).
- [ ] **0 angka/testimoni fiktif** di Landing Page; blok Live Network Counter otomatis tersembunyi bila seluruh metrik `0` atau API gagal (R-17/R-18).
- [ ] **0 gradient biru-ungu**, 0 glassmorphism berlebihan, radius konsisten `4px` (tombol/input/badge) dan `6px` (panel/kartu).
- [ ] Navigasi penuh keyboard (`Tab`, `Enter`, `Esc`) dengan focus ring terlihat jelas, serta setiap halaman data memiliki **Empty, Loading, dan Error state**.

### 9.2 Fungsionalitas End-to-End (MVP & Demo Panggung)
- [ ] **Host Pairing (`/host/pair`)**: Berhasil scan QR (atau input kode 6 karakter), mengirim `pairing-init`, menerima signature STB via polling, dan mengeksekusi `DeviceRegistry.registerDevice(device, sig)` di Base Sepolia.
- [ ] **Host Monitoring & Klaim (`/host`, `/host/earnings`)**: Status `HDMI Connected` / `HDMI Disconnected` berubah dalam < 5 detik setelah kabel HDMI dicabut; `Pending Payout` menampilkan countdown `unlockAt` dan otomatis berpindah ke `Claimable` saat timer habis; tombol `Claim` berhasil mentransfer `MockUSDC` ke wallet host.
- [ ] **Pengiklan Buat Kampanye (`/advertiser/new`)**: Filter layar & slot jam menampilkan sisa kuota dari 12 slot/jam (`GET /devices/:address/slots`); upload file > 20 MB ditolak di klien; file valid mengembalikan `cid + mediaHash` dan tampil di preview TV 16:9 (`FULLSCREEN` 15d & `LBAR`); alur `faucet(address, amount)` -> `approve()` -> `createCampaign()` -> `POST /campaigns` berjalan mulus.
- [ ] **Bukti Tayang & Withdraw (`/advertiser/campaigns/[id]`, `/advertiser`)**: Grafik tayang per jam, tabel per box, dan Galeri Screenshot `PixelCopy` (lengkap dengan timestamp & `screenshotHash`) tampil akurat; tombol `Withdraw Remaining` terkunci sebelum `endsAt + SETTLE_GRACE_PERIOD` dan berhasil menarik sisa escrow setelahnya.
- [ ] **Panel Admin (`/admin`)**: Tabel Log Ditolak menampilkan `HDMI_DISCONNECTED` dan `OUTSIDE_OPERATING_HOURS` real-time; tombol `Settle Sekarang (Demo)` menghasilkan tx hash BaseScan & `proofRoot`; alur `flagDispute` -> `resolveDispute(slash/unlock)` berjalan sesuai peran `ADMIN_ROLE`.
