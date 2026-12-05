# PRD Aplikasi STB Android TV — Mini-Videotron DePIN (v1.0)

> **Fokus Dokumen**: Spesifikasi produk, alur layar (*screen flow*), arsitektur modul, protokol kriptografi, dan penanganan kasus tepi (*edge cases*) untuk aplikasi native Android TV pada perangkat **ZTE ZXV10 B860H V5.0** sebelum tahap implementasi APK.

| Item | Spesifikasi |
|---|---|
| **Nama Modul** | STB Node Player (`com.depinads.stb`) |
| **Versi Dokumen** | 1.0 (Pre-Build Spec) |
| **Target Perangkat (Teruji)** | ZTE ZXV10 B860H V5.0 · Android 12 (API 31) · Chipset Amlogic `g12a` · RAM 2 GB · Magisk Rooted · SELinux Permissive · WiFi 5 GHz |
| **Min / Target SDK** | `minSdk 24` (Android 7) / `targetSdk 31` (Android 12) |
| **Bahasa & UI** | Kotlin · Jetpack Compose for TV / View XML ringan · 100% navigasi **D-Pad Remote** |
| **Resolusi Target** | 1920×1080 (16:9) dengan *TV overscan safe area* 5% di setiap sisi |

---

## 1. Tujuan & Prinsip Desain Aplikasi STB

Aplikasi STB berfungsi sebagai **node lapangan otonom** yang mengubah TV hiburan di coffeeshop, warkop, barbershop, atau klinik menjadi layar iklan mini-videotron terverifikasi.

**5 Prinsip Wajib:**
1. **Zero-Touch Operational**: Setelah pairing pertama kali, pemilik tempat cukup menyalakan listrik — app otomatis berjalan sebagai *HOME Launcher*, memutar hiburan + iklan, dan pulih sendiri jika listrik mati atau WiFi putus.
2. **Non-Intrusive Entertainment (Dual Mode)**:
   - **Mode 1 — Background Overlay Agent (Utama)**: Host bebas membuka **YouTube, Spotify, Vidio, atau IPTV** seperti biasa. App berjalan di background (`ForegroundService` + `WindowManager.TYPE_APPLICATION_OVERLAY`) dan otomatis menampilkan iklan **Letter-L (L-Bar)** atau **Fullscreen Ad Break (15 detik)** di atas aplikasi hiburan sesuai slot jadwal.
   - **Mode 2 — Dedicated Player**: Jika host tidak ingin membuka YouTube tiap hari, app memutar playlist hiburan/ambient bawaan + selingan iklan.
3. **100% Remote D-Pad Friendly**: Tidak mengandalkan sentuhan layar (*touchscreen*). Seluruh pengaturan & menu diagnostik bisa diakses penuh dengan tombol arah + OK + Back pada remote bawaan.
4. **Hardware-Truth First**: Tidak pernah memalsukan atau membuat `PlayLog` valid jika `hpd_state == 0` (HDMI tercabut), di luar jam buka toko, di luar slot kampanye, atau video gagal putar.
5. **Hemat RAM & Storage (2 GB / 8 GB)**: Batas cache media ketat (LRU maks **500 MB**), screenshot terkompresi (~30 KB), dan pelepasan resource ExoPlayer yang rapi agar stabil berjalan 24/7.

---

## 2. Peta Halaman & Alur Navigasi (App State Machine)

Aplikasi terdiri dari **5 layar utama** (4 layar operasional otomatis + 1 overlay diagnostik tersembunyi):

```
[STB Nyala / Boot]
        │
        ▼
 (1) Splash & Self-Check (2–3 detik)
        │
        ├── WiFi belum terhubung ──────────────────────► (2) Network Setup Screen
        │                                                       │ (WiFi terhubung)
        ├── WiFi OK, belum terdaftar on-chain ─────────► (3) Pairing Screen (QR 2-Langkah)
        │                                                       │ (registerDevice sukses)
        └── Sudah terdaftar (online / offline cache) ──► (4) Main Player Screen (99% waktu)
                                                                │
                                                        [Remote: OK 5x cepat]
                                                                ▼
                                                         (5) Hidden Diagnostics Overlay
```

---

## 3. Spesifikasi Detail Setiap Halaman (Pages & UI)

### Page 1 — Splash & Self-Check (`SplashView`)
- **Tujuan**: Inisialisasi komponen kritis secara berurutan sebelum masuk layar operasional.
- **Tampilan**: Latar gelap (`#0F172A`), logo project di tengah, indikator status kecil di bawah (contoh: *"Memuat kunci perangkat..."*, *"Memeriksa HDMI & WiFi..."*).
- **Urutan Self-Check**:
  1. Muat / buat keypair `secp256k1` via `KeyManager` (enkripsi Android Keystore).
  2. Muat `last_seq` dan konfigurasi lokal (`isRegistered`, `backendBaseUrl`, `demoMode`).
  3. Baca status awal `HardwareMonitor` (`hpd_state`, `DeviceProductInfo`, `WiFi BSSID`).
  4. Sinkronisasi waktu server (`serverTimeOffset`) bila online (karena B860H tidak memiliki baterai RTC/CMOS).
- **Durasi**: Maksimal 3 detik → langsung berpindah ke Page 2, 3, atau 4.

### Page 2 — Network Setup (`NetworkView`)
- **Tujuan**: Muncul hanya jika STB belum pernah terdaftar **dan** belum tersambung WiFi/LAN.
- **Tampilan**:
  - Ikon WiFi terputus + pesan jelas: *"Perangkat belum terhubung ke internet."*
  - 2 tombol fokus D-Pad:
    - **`Buka Pengaturan WiFi`** → memanggil `Intent(Settings.ACTION_WIFI_SETTINGS)`.
    - **`Coba Lagi`** → mengecek ulang koneksi.
  - Tombol pojok kecil: **`Menu Teknisi`** (untuk ganti URL backend bila perlu).
- **Catatan**: Jika STB *sudah* pernah terdaftar lalu WiFi putus di tengah jalan, app **TIDAK** pindah ke Page 2, melainkan tetap di Page 4 (*Offline Cache Mode*).

### Page 3 — Device Pairing (`PairingView`)
- **Tujuan**: Mendaftarkan box ke wallet Host secara aman (alur 2-langkah anti front-running).
- **Tampilan (1920×1080, Safe Area 5%, Split 2 Kolom)**:
  - **Kolom Kiri**:
    - QR Code kontras tinggi (ukuran ~40% tinggi layar) berisi payload JSON/URL: `{"device":"0x...","code":"A7K9P2"}`.
    - Kode pairing 6 karakter berukuran besar di bawah QR (fallback jika kamera HP gagal scan).
    - Alamat Ethereum box disingkat (`0x1234...abcd`).
  - **Kolom Kanan**:
    - 3 langkah singkat untuk pemilik usaha:
      1. *Buka Dashboard Host di HP & hubungkan wallet.*
      2. *Scan QR di samping, lalu isi lokasi & jam buka usaha.*
      3. *Konfirmasi pendaftaran di wallet HP.*
    - **Status Bar Live** (berubah otomatis tiap polling 3 detik):
      - `Menunggu scan dari Host...`
      - `Host terhubung (0x9a...1f) — Menandatangani identitas box...` *(otomatis sign `keccak256(host, chainId, registry)`)*
      - `Menunggu konfirmasi transaksi on-chain...`
      - `Box terdaftar! Memulai layar utama...`
    - Info hardware ringkas di bawah: status HDMI (`Terhubung — SAMSUNG`), WiFi (`Joel_5G`).

### Page 4 — Main Player (`PlayerView` — Layar Utama)
Fullscreen total (tanpa status bar, tanpa navigation bar, `FLAG_KEEP_SCREEN_ON`). Memiliki **4 state tampilan**:

#### State 4A — Mode Hiburan (Default / Antar-Slot Iklan)
- Memutar video hiburan/ambient (playlist hiburan dari backend atau video bawaan lokal *fallback* agar layar tidak pernah kosong).
- Pojok kanan bawah (sangat halus, 40% opacity): jam lokal + nama tempat usaha (opsional).

#### State 4B — Mode Iklan Berbayar (Ad Injection — 15 Detik · Fullscreen & Letter-L)
Mendukung **2 format tampilan iklan** (berjalan baik di dalam Dedicated Player maupun sebagai System Overlay di atas YouTube/Spotify/IPTV):
- **Format Fullscreen (Non-L)**: Video/gambar iklan 15 detik tampil penuh di atas layar hiburan + meminta `AudioFocus` agar suara YouTube sementara mengecil/jeda, lalu menghilang otomatis setelah selesai.
- **Format Letter-L (L-Bar Overlay)**: Strip bawah + strip sisi kanan/kiri tampil di atas tontonan menggunakan `FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE` sehingga hiburan tetap jalan dan fokus remote tidak terganggu.
- **Proses di balik layar selama iklan tayang**:
  1. Cek `hpd_state == 1` di detik 0, detik 7, dan detik 15 (kecuali `Bypass HDMI` aktif saat dev/WFC). Jika `0` di tengah jalan → **segera batalkan tayangan** (`ABORTED_HDMI_DISCONNECTED`).
  2. Jika tayangan pertama kampanye **atau** ada `captureNonce` dari backend → jalankan `PixelCopy` pada window/surface iklan di **detik ke-5** → kompres 640×360 JPEG (~30 KB) → hitung `SHA-256` (`screenshotHash`) → antrekan upload. *(Catatan DRM: konten Netflix/Widevine memproteksi area video sistem, namun view overlay iklan milik app kita tetap dapat di-capture).*
  3. Setelah iklan selesai 100% durasi → increment `seq` atomik → buat & tanda tangani `PlayLog` (EIP-712) → simpan ke antrean upload lokal.

#### State 4C — Di Luar Jam Operasional (`Outside Operating Hours`)
- Saat waktu lokal di luar `openHour–closeHour` (misal lewat jam 22:00 WIB):
  - Iklan berbayar **dijeda 100%** (tidak memutar iklan & tidak membuat `PlayLog`).
  - Layar menampilkan mode *Ambient / Standby Clock* redup dengan teks halus: *"Di Luar Jam Operasional (09:00–22:00) · Iklan Dijeda"* (atau tetap memutar hiburan tanpa iklan sesuai konfigurasi venue).

#### State 4D — HDMI Terputus (`HDMI Disconnected Guard`)
- Begitu `HardwareMonitor` mendeteksi `hpd_state == 0`:
  - Player langsung menghentikan iklan berbayar.
  - Mengirim heartbeat darurat (`hdmiConnected: false`) ke backend agar dashboard Host/Admin/Demo **langsung menampilkan status `HDMI DISCONNECTED` dalam < 3 detik**.
  - Saat kabel HDMI dicolok kembali (`hpd_state == 1`) → otomatis melanjutkan jadwal normal.

#### Indikator Mikro (Pojok Kanan Atas)
- Hanya muncul jika ada anomali jaringan: ikon kecil transparan **`Offline (Cache)`** saat WiFi putus. Dalam kondisi normal, pojok kanan atas bersih total.

### Page 5 — Hidden Diagnostics & Operator Overlay (`DiagnosticsDialog`)
- **Cara akses**: Tekan tombol **`OK / Enter` 5 kali cepat** (dalam 2 detik) pada remote TV saat berada di layar mana pun.
- **Navigasi**: 100% D-Pad (atas/bawah pilih item, OK eksekusi, Back tutup).
- **Isi Panel**:
  1. **Kartu Telemetri Real-Time**:
     - `Device Address` (`0x...`), `Status` (`Registered / Unpaired`), `Chain ID` (`84532`)
     - `HDMI`: `hpd_state = 1 (CONNECTED)` / `0 (DISCONNECTED)` + `ready`
     - `TV EDID`: `SAMSUNG · SAM · 29108` + `edidHash`
     - `WiFi`: SSID, BSSID (`6e:b7:...`), `wifiBssidHash`, IP lokal
     - `Jadwal`: `openHour–closeHour`, slot aktif sekarang, `serverTimeOffset`
     - `Log & Cache`: `last_seq`, jumlah log antre di disk, pemakaian cache (`xx MB / 500 MB`)
  2. **Kontrol Demo & Debugging**:
     - **Toggle `DEMO_MODE`** (polling 3 detik, jeda antar-iklan 5 detik), **Toggle `Bypass HDMI Check`** (khusus dev/WFC via `scrcpy` tanpa TV), serta pilih mode **Overlay vs Dedicated** & uji **L-Bar vs Fullscreen**.
     - **`Force Sync Playlist`** & **`Force Heartbeat`**.
     - **`Test Screenshot (PixelCopy)`**: Ambil 1 screenshot langsung dan tampilkan thumbnail preview + ukuran KB + hash di dalam dialog.
     - **`Simulasi Log Jam 03:00`**: Kirim 1 `PlayLog` bertanda tangan dengan timestamp pukul 03:00 pagi ke backend untuk mendemonstrasikan penolakan `OUTSIDE_OPERATING_HOURS`.
     - **`Ubah Backend URL`**: Input URL API (memudahkan ganti alamat server/ngrok saat demo tanpa rebuild APK).
     - **`Buka Android Settings`**: Akses cepat ke pengaturan WiFi & Date/Time sistem.
     - **`Reset Pairing / Hapus Data App`**: Butuh konfirmasi 2 langkah (untuk mendaftarkan ulang box ke host baru).

---

## 4. Arsitektur Internal & Modul Teknis

```
android/app/src/main/java/com/depinads/stb/
├── MainActivity.kt              # HOME Launcher, state router, D-Pad secret trigger
├── ui/
│   ├── SplashView.kt            # Page 1: Inisialisasi & self-check
│   ├── NetworkView.kt           # Page 2: Prompt WiFi
│   ├── PairingView.kt           # Page 3: QR 2-langkah & status registrasi
│   ├── PlayerView.kt            # Page 4: ExoPlayer + ImageView + Ad badge + Idle/Offline
│   └── DiagnosticsDialog.kt     # Page 5: Menu tersembunyi + kontrol demo
├── crypto/
│   ├── KeyManager.kt            # Generate & simpan secp256k1 terenkripsi AES-GCM Keystore
│   └── Eip712Signer.kt          # Hashing & signing EIP-712 (PlayLog & Pairing)
├── hardware/
│   ├── HardwareMonitor.kt       # Polling hpd_state (2 detik), EDID, WiFi BSSID -> StateFlow
│   └── ScreenCapturer.kt        # PixelCopy SurfaceView -> 640x360 JPEG + SHA-256
├── playback/
│   ├── AdScheduler.kt           # Mesin jadwal: Operating Hours + Dayparting Slot
│   └── MediaCache.kt            # Download IPFS (+ fallback gateway), cek SHA-256, LRU 500MB
├── network/
│   ├── ApiClient.kt             # OkHttp + Retrofit (Base URL dinamis)
│   ├── HeartbeatManager.kt      # Heartbeat berkala, terima captureChallenge, sync jam server
│   └── LogQueue.kt              # Penyimpanan seq atomik + antrean disk + batch uploader
└── boot/
    └── BootReceiver.kt          # Receiver BOOT_COMPLETED + crash watchdog
```

### Detail Modul Kritis

#### 4.1 `KeyManager` & `Eip712Signer`
- **Pembuatan Kunci**: Saat pertama kali dijalankan, generate 32-byte private key `secp256k1` menggunakan `SecureRandom`.
- **Penyimpanan Aman**: Kunci privat dienkripsi dengan AES-256-GCM menggunakan master key yang disimpan di **Android Keystore** (`KeyGenParameterSpec`), lalu ciphertext + IV disimpan di file privat internal aplikasi.
- **Format EIP-712**:
  - Domain: `{ name: "PlayLog", version: "1", chainId: 84532, verifyingContract: DeviceRegistry }`
  - Struct `PlayLog`: `(uint256 campaignId, address device, bytes32 mediaHash, uint64 playedAt, uint32 durationSec, uint64 seq, bool hdmiConnected, bytes32 edidHash, bytes32 wifiBssidHash, bytes32 screenshotHash)`
  - **Wajib Uji Silang**: Tanda tangan yang dihasilkan Kotlin wajib diverifikasi menggunakan `viem.verifyTypedData()` di Node.js sebelum lanjut ke fitur player.

#### 4.2 `HardwareMonitor` (Teruji di B860H V5.0)
- **HDMI**: Membaca `/sys/class/amhdmitx/amhdmitx0/hpd_state` tiap **2 detik**.
  - Nilai `"1"` → `hdmiConnected = true`; nilai `"0"` → `hdmiConnected = false`.
  - Fallback (jika dijalankan di perangkat non-Amlogic/emulator): `display.supportedModes.size > 1`.
- **TV EDID**: Membaca `display.deviceProductInfo` → gabungkan `name|manufacturerPnpId|productId` → `keccak256` menjadi `edidHash`.
- **WiFi BSSID**: Membaca `wifiManager.connectionInfo.bssid` → `keccak256` menjadi `wifiBssidHash`. *(Izin `ACCESS_FINE_LOCATION` diberikan sekali via ADB saat provisioning).*

#### 4.3 `AdScheduler` (Operating Hours & Dayparting)
- Mengelola daftar kampanye aktif dari `/devices/:address/playlist`.
- Alur pemilihan media setiap siklus:
  1. Hitung waktu sekarang dengan koreksi offset server (`now = System.currentTimeMillis() + serverTimeOffset`).
  2. Konversi ke jam lokal venue (`timezone`, misal `Asia/Jakarta`).
  3. Cek apakah `nowHour` berada dalam `openHour..closeHour`. Jika tidak → masuk **State 4C (Idle/Closed)**.
  4. Filter kampanye yang memenuhi `nowHour in campaign.slotStartHour..campaign.slotEndHour` **dan** file medianya sudah siap di `MediaCache`.
  5. Putar iklan sesuai giliran (round-robin berdasarkan jatah slot jam tersebut), diselingi konten hiburan di antara slot iklan.

#### 4.4 `MediaCache` (LRU 500 MB)
- Lokasi: `context.filesDir/media_cache/<mediaHash>.<ext>`.
- Unduh file dari URL IPFS (utama: Pinata Gateway; cadangan: `ipfs.io` / `dweb.link` jika timeout).
- Hitung `SHA-256` file hasil unduhan dan cocokkan dengan `mediaHash`. Jika tidak cocok → hapus file & jangan pernah putar.
- Jika total ukuran folder melebihi **500 MB**, hapus file kampanye yang sudah tidak ada di playlist aktif (paling lama tidak dipakai).

#### 4.5 `ScreenCapturer` (`PixelCopy`)
- Mengambil bitmap dari `SurfaceView` milik ExoPlayer menggunakan `PixelCopy.request(surfaceView, bitmap, callback, handler)`.
- Downscale ke `640×360`, kompres JPEG kualitas `60` (~25–40 KB).
- Hitung `SHA-256` byte JPEG sebagai `screenshotHash` untuk dimasukkan ke `PlayLog`.
- Unggah multipart ke `POST /screenshots` secara asinkron (tidak memblokir pemutaran video).

#### 4.6 `LogQueue` & `HeartbeatManager`
- **Nomor Urut `seq`**: Disimpan secara persisten di disk (`SharedPreferences` commit sinkron / SQLite) sebelum log dimasukkan ke antrean, sehingga tidak pernah mundur atau duplikat saat STB mati listrik mendadak.
- **Antrean Disk**: Setiap `PlayLog` bertanda tangan disimpan sebagai baris JSON di file/tabel lokal (`pending_logs`), dikirim batch tiap 30 detik (**3 detik saat `DEMO_MODE`**) dengan *exponential backoff* (5s → 15s → 30s → 60s) jika gagal.
- **Koreksi Jam (Anti-RTC Reset)**: Setiap respons `/heartbeat` membawa `serverTimestamp`. Jika jam internal STB meleset > 30 detik (umum terjadi di STB bekas setelah mati listrik lama), app menghitung `serverTimeOffset` dan menggunakan waktu terkoreksi untuk `playedAt`.

---

## 5. Penanganan Edge Cases & Ketahanan (Resilience Matrix)

| Kasus / Gangguan | Perilaku Wajib Aplikasi STB |
|---|---|
| **Listrik padam mendadak saat iklan tayang** | Tidak membuat `PlayLog` parsial. Saat listrik menyala kembali, HOME Launcher otomatis menjalankan app; `seq` lanjut dari nilai terakhir di disk. |
| **Kabel HDMI dicabut saat iklan berjalan** | `HardwareMonitor` deteksi `hpd_state == 0` dalam ≤ 2 detik → tayangan dibatalkan (tidak buat log valid) → kirim heartbeat darurat ke backend. |
| **WiFi putus sementara** | Player tetap memutar hiburan & iklan dari cache lokal; ikon mikro `Offline` muncul; `PlayLog` mengantre di disk dan otomatis terkirim saat online kembali. |
| **Jam STB reset ke 1970/2015 setelah mati listrik** | App menggunakan `serverTimeOffset` dari heartbeat; jika offline & tahun < 2026, iklan berbayar ditunda sementara hingga jam sinkron (mencegah log ditolak massal). |
| **File video korup / codec gagal decode** | ExoPlayer `onPlayerError` langsung melewati iklan tersebut, menghapus file cache korup, dan melapor di heartbeat — layar **tidak boleh hang/hitam**. |
| **App crash tidak terduga** | `UncaughtExceptionHandler` mencatat stacktrace ringkas ke disk lalu menjadwalkan restart otomatis dalam 3 detik. |
| **Gateway IPFS lambat / gagal** | Retry otomatis ke gateway IPFS cadangan; iklan baru masuk rotasi player hanya setelah unduhan selesai 100% & hash cocok. |

---

## 6. Perintah Provisioning STB via ADB (Sekali Saat Setup)

```bash
# 1. Sambungkan ke B860H V5 via WiFi
adb connect <IP_STB>:5555

# 2. Install APK
adb install -r app-release.apk

# 3. Grant izin lokasi (BSSID) & izin System Overlay (tampil di atas YouTube/IPTV)
adb shell pm grant com.depinads.stb android.permission.ACCESS_FINE_LOCATION
adb shell appops set com.depinads.stb SYSTEM_ALERT_WINDOW allow

# 4. Matikan screensaver & jaga layar tetap menyala
adb shell settings put global stay_on_while_plugged_in 7
adb shell settings put system screen_off_timeout 2147483647
adb shell settings put secure screensaver_enabled 0

# 5. Jadikan app sebagai HOME Launcher utama (auto-start saat listrik nyala)
adb shell cmd package set-home-activity com.depinads.stb/.MainActivity

# 6. Jalankan app
adb shell am start -n com.depinads.stb/.MainActivity
```

---

## 7. Checklist Verifikasi Sebelum Rilis APK (Definition of Done)

1. **Uji Kriptografi**: Signature `PlayLog` EIP-712 dari STB 100% lolos verifikasi `viem.verifyTypedData()` di backend.
2. **Uji HDMI Cabut-Colok**: Cabut kabel HDMI → dalam ≤ 3 detik `hpd_state = 0` terdeteksi, iklan berhenti, dashboard berubah `HDMI DISCONNECTED`. Colok kembali → lanjut normal.
3. **Uji Screenshot**: `PixelCopy` menghasilkan gambar JPEG 640×360 (~30 KB) yang jernih (bukan layar hitam) dan `screenshotHash` cocok di backend.
4. **Uji Operating Hours & Dayparting**: Log di luar jam buka atau di luar slot kampanye ditolak backend (`OUTSIDE_OPERATING_HOURS` / `OUTSIDE_CAMPAIGN_SLOT`).
5. **Uji Cabut Listrik**: Cabut adaptor STB, colok kembali → dalam < 45 detik app otomatis terbuka sebagai launcher dan langsung memutar playlist tanpa menyentuh remote.
6. **Uji Ketahanan**: Berjalan terus-menerus minimal 2 jam tanpa *memory leak*, crash, atau cache melewati batas 500 MB.
