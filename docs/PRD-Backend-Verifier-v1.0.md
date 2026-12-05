# PRD Backend & Verifier — Mini-Videotron DePIN (v1.0)

> **Fokus Dokumen**: Spesifikasi teknis menyeluruh untuk layanan `backend/` (STB Gateway, Verifier EIP-712, Dayparting Scheduler, Storage Proxy, dan Aggregator/Relayer on-chain) yang menjadi jembatan tunggal antara **STB Android TV (`com.depinads.stb`)**, **Web Dashboard (Next.js 14)**, dan **Smart Contract (Base Sepolia)**.

| Item | Spesifikasi |
|---|---|
| **Nama Modul** | Backend & Verifier Service (`backend/`) |
| **Versi Dokumen** | 1.0 (Production-Ready Hackathon Spec) |
| **Runtime & Framework** | Node.js 20 LTS · TypeScript 5.x · Fastify 5.x · Zod |
| **Web3 & Kriptografi** | `viem` 2.x (`verifyTypedData`, `verifyMessage`, `walletClient`, `publicClient`) |
| **Database & ORM** | PostgreSQL (Supabase) · Prisma ORM |
| **Storage** | Pinata IPFS (materi iklan ≤ 20 MB) · Supabase Storage / Cloudflare R2 (screenshot `PixelCopy` ~30 KB) |
| **Blockchain Target** | Base Sepolia (`chainId: 84532`) · `DeviceRegistry`, `CampaignEscrow`, `MockUSDC` |
| **Referensi Ground Truth** | `android/.../network/ApiClient.kt`, `Models.kt`, `HeartbeatManager.kt`, `crypto/Eip712Signer.kt`, `hardware/ScreenCapturer.kt`, `playback/AdOverlayService.kt` |

---

## 1. Ringkasan, Tanggung Jawab Backend, & Arsitektur Modul

### 1.1 Empat Peran Utama Backend

1. **STB Gateway (Device Plane)**:
   - Melayani polling status pairing 2-langkah, penerimaan tanda tangan pairing STB, heartbeat telemetri (`hpd_state`, EDID, WiFi BSSID), distribusi playlist terfilter per jam, upload screenshot `PixelCopy`, dan penerimaan batch `PlayLog`.
   - Menjadi sumber kebenaran waktu (`serverTimestampSec`) untuk mengatasi reset RTC/CMOS pada STB bekas B860H setelah listrik padam.
   - Membangkitkan **Random Challenge Screenshot** (`captureNonce` + `targetCampaignId`) secara berkala lewat respons heartbeat.
2. **Proof-of-Play Verifier (Trust Plane)**:
   - Memverifikasi setiap `PlayLog` yang masuk menggunakan `viem.verifyTypedData()` terhadap domain & struct EIP-712 yang 100% identik dengan `Eip712Signer.kt`.
   - Menjalankan **7 lapis aturan verifikasi berurutan** (signature, status device, HDMI fisik, jam operasional toko, slot jam kampanye, integritas `mediaHash`, urutan `seq` anti-replay & rate limit, serta deteksi anomali BSSID/EDID).
   - Menyimpan baik log `VALID` maupun `REJECTED` (lengkap dengan `reject_reason`) untuk transparansi audit dan demo anti-fraud real-time.
3. **Storage Proxy & Marketplace API (Application Plane)**:
   - Menerima upload materi iklan dari Web Dashboard (≤ 20 MB), menghitung `SHA-256` (`mediaHash`), mengunggah ke Pinata IPFS, dan mengembalikan `cid`, `mediaUrl`, `previewUrl`, serta `mediaHash`.
   - Menerima upload screenshot JPEG (~30 KB) dari STB, memverifikasi integritas `SHA-256`, menyimpannya ke Supabase Storage / R2, dan menautkannya dengan `play_logs`.
   - Menyediakan API katalog layar, kalkulator kuota slot per jam (*dayparting*), analitik kampanye, statistik publik Landing Page, dan panel Admin.
4. **Aggregator, Relayer, & On-Chain Indexer (Settlement Plane)**:
   - Mengelompokkan `play_logs` berstatus `VALID` yang belum di-settle per `(campaign_id, device_address)`.
   - Membangun Merkle Tree terurut (*sorted-pair*) untuk menghasilkan `proofRoot` (`bytes32`).
   - Memanggil `CampaignEscrow.settle(campaignId, device, plays, proofRoot)` menggunakan signer `AGGREGATOR_ROLE`.
   - Menyinkronkan event on-chain (`DeviceRegistered`, `CampaignCreated`, `Settled`, `Claimed`, `DisputeFlagged`, `DisputeResolved`, `RemainingWithdrawn`) ke PostgreSQL secara idempoten.

### 1.2 Arsitektur & Struktur Direktori `backend/`

```text
backend/
├── package.json
├── tsconfig.json
├── .env.example
├── prisma/
│   ├── schema.prisma               # Skema PostgreSQL + relasi + index
│   ├── migrations/                 # Migrasi Prisma
│   └── seed.ts                     # Seed venue & kampanye contoh untuk demo
└── src/
    ├── server.ts                   # Entrypoint Fastify, CORS, multipart, error handler
    ├── config/
    │   └── env.ts                  # Validasi Zod untuk seluruh environment variables
    ├── auth/
    │   ├── siwe.ts                 # Nonce generator, verifikasi SIWE, sign/verify JWT
    │   └── middleware.ts           # Guard auth Wallet (JWT / DEMO_MODE) & Admin API Key
    ├── routes/
    │   ├── stb.routes.ts           # Endpoint STB (pairing-status, pairing-signature, heartbeat, playlist, logs, screenshots)
    │   ├── auth.routes.ts          # POST /auth/nonce, POST /auth/verify
    │   ├── public.routes.ts        # GET /public/stats
    │   ├── devices.routes.ts       # GET /devices, GET /devices/:address/slots, pairing-init, PATCH, GET /hosts/:address/devices
    │   ├── campaigns.routes.ts     # POST /media, POST /campaigns, GET /campaigns, GET /campaigns/:id/stats
    │   └── admin.routes.ts         # POST /admin/settle, GET /admin/rejected-logs, moderasi & dispute
    ├── verify/
    │   ├── eip712.ts               # Konstanta domain/types PlayLog & verifikasi viem.verifyTypedData
    │   ├── pairing.ts              # Verifikasi EIP-191 pairing signature (cocok Eip712Signer.hashPairingMessage)
    │   └── playLogVerifier.ts      # Pipeline 7 aturan verifikasi + enum RejectReason
    ├── scheduler/
    │   ├── slotAvailability.ts     # Kalkulator kuota 12 slot/jam, dayparting REGULAR vs PRIME, timezone
    │   └── challengeManager.ts     # Random challenge screenshot (nonce + TTL + first-play detection)
    ├── aggregator/
    │   ├── merkle.ts               # Leaf hash keccak256(abi.encode(...)) + Sorted-Pair Merkle Root & Proof
    │   ├── settler.ts              # Batching valid logs + pemanggilan CampaignEscrow.settle() via viem
    │   └── chainIndexer.ts         # Polling getContractEvents + sync_cursors (DeviceRegistry & CampaignEscrow)
    ├── storage/
    │   ├── pinata.ts               # Upload media iklan ke Pinata IPFS + SHA-256 mediaHash
    │   └── screenshotStore.ts      # Upload JPEG ~30 KB ke Supabase Storage / Cloudflare R2
    └── chain/
        ├── client.ts               # viem publicClient & walletClient (Base Sepolia)
        └── abis/                   # ABI DeviceRegistry.json, CampaignEscrow.json, MockUSDC.json
```

### 1.3 Alur Data End-to-End

```mermaid
flowchart LR
    STB["STB Android TV<br/>(com.depinads.stb)"] -->|"POST /heartbeat<br/>GET /playlist<br/>POST /logs<br/>POST /screenshots"| API["Fastify Gateway<br/>(routes/stb.routes.ts)"]
    WEB["Web Dashboard<br/>(Next.js 14)"] -->|"REST API + JWT/SIWE"| API
    API --> VER["Verifier EIP-712<br/>(verify/)"]
    API --> SCH["Dayparting & Challenge<br/>(scheduler/)"]
    API --> STO["Storage Proxy<br/>(Pinata IPFS + R2/Supabase)"]
    VER --> DB[("PostgreSQL<br/>(Supabase + Prisma)")]
    SCH --> DB
    DB --> AGG["Aggregator & Merkle<br/>(aggregator/settler.ts)"]
    AGG -->|"viem walletClient<br/>settle(proofRoot)"| CHAIN["Base Sepolia<br/>(DeviceRegistry &<br/>CampaignEscrow)"]
    CHAIN -->|"Events Indexer<br/>(chainIndexer.ts)"| DB
```

---

## 2. Skema Database PostgreSQL (Prisma)

> **Konvensi Wajib**:
> 1. Semua alamat Ethereum (`address`, `host_address`, `advertiser`, `device_address`) **WAJIB dinormalisasi ke lowercase (`0x...`)** sebelum disimpan atau di-query di PostgreSQL agar 100% cocok dengan `KeyManager.deriveAddress()` di Android.
> 2. Semua nilai moneter USDC (`regular_price`, `prime_price`, `price_per_play`, `budget`, `amount`) disimpan sebagai **`BigInt` micro-USDC (6 desimal)** — contoh `50000n` = `0.05 USDC`, `1000000n` = `1.00 USDC`. Di JSON API diserialisasi sebagai string integer (`"50000"`) agar bebas *floating-point drift*.
> 3. Semua hash 32-byte (`edid_hash`, `wifi_bssid_hash`, `media_hash`, `screenshot_hash`, `proof_root`) disimpan sebagai `0x` + 64 hex lowercase.

### 2.1 `prisma/schema.prisma`

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")
  directUrl = env("DIRECT_URL")
}

enum DeviceStatus {
  UNPAIRED
  ACTIVE
  PAUSED
  SUSPENDED
}

enum VenueCategory {
  COFFEESHOP
  WARKOP
  BARBERSHOP
  KLINIK
  OTHER
}

enum SlotTier {
  REGULAR
  PRIME
}

enum MediaType {
  VIDEO
  IMAGE
}

enum AdFormat {
  FULLSCREEN
  LBAR
}

enum CampaignStatus {
  ACTIVE
  PAUSED
  ENDED
  REJECTED
}

enum PlayLogStatus {
  VALID
  REJECTED
}

enum RejectReason {
  INVALID_SIGNATURE
  DEVICE_INACTIVE
  HDMI_DISCONNECTED
  OUTSIDE_OPERATING_HOURS
  OUTSIDE_CAMPAIGN_SLOT
  MEDIA_HASH_MISMATCH
  INVALID_SEQ_REPLAY
  RATE_LIMIT_EXCEEDED
  ANOMALY_BSSID_EDID
}

model Device {
  address             String        @id @db.VarChar(42) // lowercase 0x...
  hostAddress         String?       @map("host_address") @db.VarChar(42)
  name                String        @default("Unnamed Venue") @db.VarChar(120)
  category            VenueCategory @default(COFFEESHOP)
  locationLabel       String        @default("") @map("location_label") @db.VarChar(200)
  timezone            String        @default("Asia/Jakarta") @db.VarChar(64)

  // Jam Operasional & Dayparting Pricing (micro-USDC, 6 desimal)
  openHour            Int           @default(9) @map("open_hour")      // 0..23
  closeHour           Int           @default(22) @map("close_hour")    // 1..24 (eksklusif atau inklusif, lihat Sec 5)
  primeHours          Int[]         @default([11, 12, 13, 17, 18, 19, 20]) @map("prime_hours")
  regularPrice        BigInt        @default(50000) @map("regular_price")  // 0.05 USDC / tayang
  primePrice          BigInt        @default(100000) @map("prime_price")   // 0.10 USDC / tayang
  maxSlotsPerHour     Int           @default(12) @map("max_slots_per_hour") // maks 12 slot/jam (3 menit)

  // Hardware Fingerprint & Telemetry
  edidHash            String?       @map("edid_hash") @db.VarChar(66)
  edidLabel           String?       @map("edid_label") @db.VarChar(120)
  wifiBssidHash       String?       @map("wifi_bssid_hash") @db.VarChar(66)
  wifiSsid            String?       @map("wifi_ssid") @db.VarChar(64)
  lastHdmiState       Boolean       @default(false) @map("last_hdmi_state")
  lastHpdRaw          String?       @map("last_hpd_raw") @db.VarChar(16)
  appVersion          String?       @map("app_version") @db.VarChar(32)
  cacheBytes          BigInt        @default(0) @map("cache_bytes")
  lastSeq             BigInt        @default(0) @map("last_seq")
  lastPlayedAt        BigInt        @default(0) @map("last_played_at")
  lastHeartbeatAt     DateTime?     @map("last_heartbeat_at")

  // Alur Pairing 2-Langkah (Anti Front-Running)
  pairingCode         String?       @map("pairing_code") @db.VarChar(12)
  pendingHostAddress  String?       @map("pending_host_address") @db.VarChar(42)
  pairingSignature    String?       @map("pairing_signature") @db.VarChar(132)
  pairingInitiatedAt  DateTime?     @map("pairing_initiated_at")

  // Status On-Chain & Operasional
  registeredOnchain   Boolean       @default(false) @map("registered_onchain")
  registeredAt        DateTime?     @map("registered_at")
  status              DeviceStatus  @default(UNPAIRED)
  anomalyFlag         Boolean       @default(false) @map("anomaly_flag")
  createdAt           DateTime      @default(now()) @map("created_at")
  updatedAt           DateTime      @updatedAt @map("updated_at")

  campaignDevices     CampaignDevice[]
  playLogs            PlayLog[]
  screenshots         Screenshot[]
  settlements         Settlement[]

  @@index([hostAddress])
  @@index([status, category])
  @@index([lastHeartbeatAt])
  @@map("devices")
}

model Campaign {
  id                  BigInt         @id // Sama dengan campaignId on-chain dari CampaignEscrow
  advertiser          String         @db.VarChar(42) // lowercase 0x...
  title               String         @default("Untitled Campaign") @db.VarChar(120)
  mediaCid            String         @map("media_cid") @db.VarChar(128)
  mediaUrl            String         @map("media_url") @db.Text
  mediaHash           String         @map("media_hash") @db.VarChar(66) // 0x + SHA-256 hex
  mediaType           MediaType      @default(VIDEO) @map("media_type")
  format              AdFormat       @default(FULLSCREEN)
  durationSec         Int            @default(15) @map("duration_sec")

  // Dayparting & Anggaran (micro-USDC)
  slotTier            SlotTier       @default(REGULAR) @map("slot_tier")
  slotStartHour       Int            @map("slot_start_hour") // 0..23
  slotEndHour         Int            @map("slot_end_hour")   // 0..23 (inklusif jam akhir; lihat Sec 5)
  slotsPerHour        Int            @default(1) @map("slots_per_hour") // 1..12
  pricePerPlay        BigInt         @map("price_per_play")
  budget              BigInt         // Total deposit escrow awal
  spentAmount         BigInt         @default(0) @map("spent_amount")
  endsAt              DateTime       @map("ends_at")

  status              CampaignStatus @default(ACTIVE)
  txHash              String?        @map("tx_hash") @db.VarChar(66)
  moderationReason    String?        @map("moderation_reason") @db.Text
  createdAt           DateTime       @default(now()) @map("created_at")
  updatedAt           DateTime       @updatedAt @map("updated_at")

  campaignDevices     CampaignDevice[]
  playLogs            PlayLog[]
  screenshots         Screenshot[]
  settlements         Settlement[]

  @@index([advertiser, status])
  @@index([status, endsAt])
  @@map("campaigns")
}

model CampaignDevice {
  campaignId          BigInt   @map("campaign_id")
  deviceAddress       String   @map("device_address") @db.VarChar(42)
  firstPlayCaptured   Boolean  @default(false) @map("first_play_captured")
  createdAt           DateTime @default(now()) @map("created_at")

  campaign            Campaign @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  device              Device   @relation(fields: [deviceAddress], references: [address], onDelete: Cascade)

  @@id([campaignId, deviceAddress])
  @@index([deviceAddress])
  @@map("campaign_devices")
}

model PlayLog {
  id                  BigInt        @id @default(autoincrement())
  deviceAddress       String        @map("device_address") @db.VarChar(42)
  campaignId          BigInt        @map("campaign_id")
  seq                 BigInt
  playedAt            BigInt        @map("played_at") // Unix timestamp detik (uint64)
  durationSec         Int           @map("duration_sec")
  hdmiConnected       Boolean       @map("hdmi_connected")
  mediaHash           String        @map("media_hash") @db.VarChar(66)
  edidHash            String        @map("edid_hash") @db.VarChar(66)
  wifiBssidHash       String        @map("wifi_bssid_hash") @db.VarChar(66)
  screenshotHash      String        @map("screenshot_hash") @db.VarChar(66)
  screenshotUrl       String?       @map("screenshot_url") @db.Text
  signature           String        @db.VarChar(132)

  status              PlayLogStatus
  rejectReason        RejectReason? @map("reject_reason")
  settlementId        BigInt?       @map("settlement_id")
  createdAt           DateTime      @default(now()) @map("created_at")

  device              Device        @relation(fields: [deviceAddress], references: [address])
  campaign            Campaign      @relation(fields: [campaignId], references: [id])
  settlement          Settlement?   @relation(fields: [settlementId], references: [id])

  // Anti-replay unik untuk log valid per device; log ditolak tetap tersimpan untuk audit
  @@index([deviceAddress, seq])
  @@index([campaignId, deviceAddress, status, settlementId])
  @@index([status, createdAt(sort: Desc)])
  @@index([playedAt])
  @@map("play_logs")
}

model Screenshot {
  id                  BigInt    @id @default(autoincrement())
  deviceAddress       String    @map("device_address") @db.VarChar(42)
  campaignId          BigInt    @map("campaign_id")
  sha256              String    @db.VarChar(66) // 0x + 64 hex
  nonce               String?   @db.VarChar(64) // null jika First-Play Capture
  storageKey          String    @map("storage_key") @db.Text
  url                 String    @db.Text
  sizeBytes           Int       @map("size_bytes")
  capturedAt          DateTime  @default(now()) @map("captured_at")

  device              Device    @relation(fields: [deviceAddress], references: [address])
  campaign            Campaign  @relation(fields: [campaignId], references: [id])

  @@index([campaignId, capturedAt(sort: Desc)])
  @@index([deviceAddress, sha256])
  @@map("screenshots")
}

model Settlement {
  id                  BigInt    @id @default(autoincrement())
  payoutIdOnchain     BigInt    @unique @map("payout_id_onchain")
  campaignId          BigInt    @map("campaign_id")
  deviceAddress       String    @map("device_address") @db.VarChar(42)
  hostAddress         String    @map("host_address") @db.VarChar(42)
  plays               Int
  grossAmount         BigInt    @map("gross_amount") // plays * pricePerPlay
  hostAmount          BigInt    @map("host_amount")  // 80%
  feeAmount           BigInt    @map("fee_amount")   // 20%
  proofRoot           String    @map("proof_root") @db.VarChar(66)
  unlockAt            DateTime  @map("unlock_at")
  disputed            Boolean   @default(false)
  disputeEvidenceHash String?   @map("dispute_evidence_hash") @db.VarChar(66)
  disputeReason       String?   @map("dispute_reason") @db.Text
  slashed             Boolean   @default(false)
  claimed             Boolean   @default(false)
  claimedTxHash       String?   @map("claimed_tx_hash") @db.VarChar(66)
  txHash              String    @map("tx_hash") @db.VarChar(66)
  createdAt           DateTime  @default(now()) @map("created_at")
  updatedAt           DateTime  @updatedAt @map("updated_at")

  campaign            Campaign  @relation(fields: [campaignId], references: [id])
  device              Device    @relation(fields: [deviceAddress], references: [address])
  playLogs            PlayLog[]

  @@index([hostAddress, claimed, disputed])
  @@index([campaignId, createdAt(sort: Desc)])
  @@map("settlements")
}

model AuthNonce {
  nonce               String   @id @db.VarChar(64)
  address             String?  @db.VarChar(42)
  expiresAt           DateTime @map("expires_at")
  used                Boolean  @default(false)
  createdAt           DateTime @default(now()) @map("created_at")

  @@index([expiresAt])
  @@map("auth_nonces")
}

model SyncCursor {
  contractName        String   @id @map("contract_name") @db.VarChar(64)
  lastSyncedBlock     BigInt   @default(0) @map("last_synced_block")
  updatedAt           DateTime @updatedAt @map("updated_at")

  @@map("sync_cursors")
}
```

---

## 3. Kontrak REST API Lengkap

Semua response JSON menggunakan `Content-Type: application/json; charset=utf-8`. Format error seragam di seluruh endpoint:

```json
{
  "error": {
    "code": "SLOT_CAPACITY_EXCEEDED",
    "message": "Sisa kuota slot jam 12:00 hanya 4 dari 12 slot.",
    "details": { "hour": 12, "availableSlots": 4, "requestedSlots": 6 }
  }
}
```

### 3.1 Autentikasi & Otorisasi

| Kategori Endpoint | Mekanisme Auth | Catatan Implementasi |
|---|---|---|
| **STB Endpoints** (`/heartbeat`, `/logs`, `/screenshots`, `/devices/:address/pairing-*`, `/devices/:address/playlist`) | **Kriptografi Perangkat** (`secp256k1` EIP-712 / EIP-191) | Tanpa JWT. Identitas dijamin oleh signature kriptografis pada `pairing-signature` & `POST /logs`. Rate limit per IP + `deviceAddress`. |
| **Public Endpoints** (`GET /public/stats`, `GET /devices`, `GET /devices/:address/slots`, `GET /campaigns/:id/stats`) | **Tanpa Auth** | Read-only. Data sensitif host (misal `pairingCode`) tidak pernah diekspos. |
| **Host & Advertiser Mutations** (`POST /devices/:address/pairing-init`, `PATCH /devices/:address`, `POST /media`, `POST /campaigns`, `GET /hosts/:address/devices`) | **`Authorization: Bearer <jwt>`** (SIWE) | JWT diterbitkan lewat `POST /auth/nonce` → `POST /auth/verify` (TTL 24 jam). Saat `DEMO_MODE=true`, backend menerima fallback header `x-wallet-address: 0x...` agar demo hackathon lancar tanpa gesekan. |
| **Admin Endpoints** (`/admin/*`) | **`x-admin-api-key: <ADMIN_API_KEY>`** ATAU JWT dengan `address ∈ ADMIN_WALLETS` | Wajib validasi ketat walaupun `DEMO_MODE=true`. |

#### Auth Endpoints (SIWE Ringan)
- **`POST /auth/nonce`**
  - Response `200 OK`: `{ "nonce": "a1b2c3d4e5f6...", "expiresAt": "2026-12-05T07:00:00.000Z" }`
- **`POST /auth/verify`**
  - Request: `{ "address": "0x...", "message": "Sign in to DePIN Ads\nNonce: a1b2c3d4...", "signature": "0x..." }`
  - Validasi: cek nonce ada, belum dipakai, belum kedaluwarsa; panggil `viem.verifyMessage({ address, message, signature })`; tandai `used = true`.
  - Response `200 OK`: `{ "token": "<jwt>", "address": "0x...", "role": "USER" | "ADMIN" }`

---

### 3.2 Endpoint STB Android TV (100% Cocok `android/ApiClient.kt` & `Models.kt`)

> **Peringatan Sinkronisasi**: Path dan nama key JSON di bawah ini diekstrak langsung dari kode Android yang sudah dibangun (`ApiClient.kt`, `Models.kt`, `PairingView.kt`). **DILARANG mengubah nama key atau path** tanpa memperbarui APK.

#### 1. `GET /devices/:address/pairing-status`
Dipoll oleh STB (`PairingView.kt` setiap 3 detik) DAN oleh Web Dashboard Host saat menunggu signature STB.

- **Path Param**: `address` (`0x...`, case-insensitive; dinormalisasi lowercase).
- **Perilaku**:
  - Jika device belum ada di tabel `devices`, kembalikan `200 OK` dengan `registered: false, hostAddress: null`.
  - Jika Host sudah memanggil `pairing-init`, kembalikan `hostAddress = pendingHostAddress` dan `registryAddress = DEVICE_REGISTRY_ADDRESS`.
  - Jika STB sudah mengirim `pairing-signature`, sertakan `signature`, `edidHash`, `wifiBssidHash` (STB mengabaikan field ekstra ini di `PairingStatusResponse.fromJson`, sementara Web Dashboard menggunakannya untuk memanggil `DeviceRegistry.registerDevice(device, signature)`).
  - Setelah event on-chain `DeviceRegistered` terindeks (atau fallback verifikasi `DeviceRegistry.hostOf(device) != 0x0`), kembalikan `registered: true`.
- **Response `200 OK`**:
```json
{
  "registered": false,
  "hostAddress": "0x9a12...1f04",
  "registryAddress": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  "signature": "0x84c9...1b",
  "edidHash": "0x7f3a...90",
  "wifiBssidHash": "0x2b1c...44"
}
```

#### 2. `POST /devices/:address/pairing-signature`
Dipanggil oleh STB (`ApiClient.kt:42-71`) setelah melihat `hostAddress != null` pada `pairing-status`.

- **Request Body (EXACT `ApiClient.kt:50-56`)**:
```json
{
  "device": "0x1234...abcd",
  "hostAddress": "0x9a12...1f04",
  "signature": "0x84c9...1b",
  "edidHash": "0x7f3a...90",
  "wifiBssidHash": "0x2b1c...44"
}
```
- **Validasi Backend**:
  1. `device.toLowerCase() === params.address.toLowerCase()`.
  2. Device memiliki `pendingHostAddress` yang cocok dengan `hostAddress` (lowercase).
  3. Verifikasi kriptografis signature EIP-191 (`verify/pairing.ts`) cocok dengan `device` (lihat Bagian 4.2).
  4. Simpan `pairingSignature`, `edidHash`, `wifiBssidHash` ke tabel `devices`.
- **Response `200 OK`**:
```json
{ "ok": true, "device": "0x1234...abcd", "status": "SIGNATURE_STORED" }
```

#### 3. `POST /heartbeat`
Dipanggil oleh STB (`ApiClient.kt:93`, `HeartbeatManager.kt`) setiap 60 detik (5 detik saat `DEMO_MODE`) dan seketika saat HDMI dicabut (`sendEmergencyHdmiAlert`).
*(Catatan: Sediakan juga alias `POST /devices/:address/heartbeat` yang meneruskan ke handler yang sama untuk kompatibilitas dokumentasi).*

- **Request Body (EXACT `ApiClient.kt:80-91`)**:
```json
{
  "device": "0x1234...abcd",
  "hdmiConnected": true,
  "hpdRaw": "1",
  "edidLabel": "SAMSUNG · SAM · 29108",
  "edidHash": "0x7f3a...90",
  "wifiSsid": "Joel_5G",
  "wifiBssidHash": "0x2b1c...44",
  "appVersion": "1.0.0",
  "cacheBytes": 42100480,
  "timestampSec": 1764916800
}
```
- **Logika Backend**:
  1. Upsert/update `lastHdmiState`, `lastHpdRaw`, `edidLabel`, `wifiSsid`, `appVersion`, `cacheBytes`, `lastHeartbeatAt = NOW()`.
  2. Jika `registeredOnchain == true` dan `edidHash` atau `wifiBssidHash` berubah dari nilai saat onboarding (dan bukan `ZERO_BYTES32`), set `anomalyFlag = true` (tetap simpan heartbeat agar dashboard bisa menampilkan peringatan).
  3. Cek `challengeManager.maybeIssueChallenge(deviceAddress)`:
     - Prioritas 1: Ada kampanye aktif di device ini yang `firstPlayCaptured == false` → keluarkan `captureNonce` + `targetCampaignId`.
     - Prioritas 2: Random challenge (probabilitas ~1–2x/jam pada mode normal, atau 1x per 30 detik pada `DEMO_MODE=true`) bila device sedang online & HDMI tersambung.
- **Response `200 OK` (EXACT `Models.kt:116-140`)**:
```json
{
  "serverTimestampSec": 1764916801,
  "captureNonce": "chg_9f8a7b6c5d4e",
  "targetCampaignId": 1
}
```
*(Jika tidak ada challenge, `captureNonce: null` dan `targetCampaignId: null`.)*

#### 4. `GET /devices/:address/playlist`
Dipanggil oleh STB (`ApiClient.kt:113-132`) setiap 60 detik (5 detik saat `DEMO_MODE`).

- **Logika Backend**:
  - Ambil device dari DB (`openHour`, `closeHour`, `name` → `venueName`).
  - Query semua `Campaign` yang terhubung via `campaign_devices` dengan `status = 'ACTIVE'`, `endsAt > NOW()`, dan sisa anggaran `budget - spentAmount >= pricePerPlay`.
- **Response `200 OK` (EXACT `Models.kt:66-114`)**:
```json
{
  "openHour": 9,
  "closeHour": 22,
  "venueName": "Kopi Kenangan Kemang",
  "campaigns": [
    {
      "id": 1,
      "mediaUrl": "https://gateway.pinata.cloud/ipfs/QmXoypiz...",
      "mediaHash": "0x4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
      "mediaType": "VIDEO",
      "durationSec": 15,
      "slotStartHour": 11,
      "slotEndHour": 14,
      "format": "FULLSCREEN"
    }
  ]
}
```
> **Penting**: Nilai `format` WAJIB `"FULLSCREEN"` atau `"LBAR"` (tanpa garis bawah), cocok dengan `AdOverlayService.FORMAT_LBAR = "LBAR"`.

#### 5. `POST /logs`
Dipanggil oleh STB (`ApiClient.kt:134-154`, `LogQueue.kt`) dalam bentuk batch array.

- **Request Body (EXACT `ApiClient.kt:137-139` & `Models.kt:5-64`)**:
```json
{
  "logs": [
    {
      "payload": {
        "campaignId": 1,
        "device": "0x1234...abcd",
        "mediaHash": "0x4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
        "playedAt": 1764917120,
        "durationSec": 15,
        "seq": 42,
        "hdmiConnected": true,
        "edidHash": "0x7f3a...90",
        "wifiBssidHash": "0x2b1c...44",
        "screenshotHash": "0x0000000000000000000000000000000000000000000000000000000000000000"
      },
      "signature": "0x9b12...1c",
      "uploaded": false
    }
  ]
}
```
- **Perilaku Batch**:
  - Proses setiap elemen secara berurutan (urutkan naik berdasarkan `payload.seq` sebelum verifikasi agar urutan batch konsisten).
  - Jalankan 7 aturan verifikasi (`verify/playLogVerifier.ts`).
  - Simpan hasil (`VALID` atau `REJECTED` + `rejectReason`) ke tabel `play_logs`.
  - Jika `screenshotHash !== ZERO_BYTES32`, cocokkan dengan tabel `screenshots` untuk mengisi `screenshotUrl` pada `play_logs` dan set `campaign_devices.firstPlayCaptured = true`.
  - **Tetap kembalikan `200 OK`** meskipun sebagian/seluruh log berstatus `REJECTED`, supaya `LogQueue` STB tidak terus mengulang kirim log yang memang ditolak (anti-infinite-retry). Kembalikan `4xx/5xx` hanya jika JSON malformed atau DB error.
- **Response `200 OK`**:
```json
{
  "processed": 1,
  "valid": 1,
  "rejected": 0,
  "results": [
    { "seq": 42, "status": "VALID", "rejectReason": null }
  ]
}
```

#### 6. `POST /screenshots`
Dipanggil oleh STB (`ApiClient.kt:156-191`, `ScreenCapturer.kt`) saat First-Play Capture atau Random Challenge Screenshot.

- **Content-Type**: `multipart/form-data`
- **Form Parts (EXACT `ApiClient.kt:164-176`)**:
  - `device` (text): alamat STB `0x...`
  - `campaignId` (text): integer string, misal `"1"`
  - `sha256` (text): `"0x"` + 64 hex SHA-256 JPEG dari `ScreenCapturer.kt:98`
  - `file` (binary): JPEG 640×360 (`image/jpeg`, maks **200 KB**)
  - `nonce` (text, opsional): `captureNonce` dari heartbeat terakhir
- **Validasi Backend**:
  1. Ukuran `file` ≤ 200 KB dan MIME/magic bytes JPEG valid (`FF D8 FF`).
  2. Hitung `SHA-256` byte `file` di server → wajib 100% cocok dengan form part `sha256`. Jika tidak cocok → `400 HASH_MISMATCH`.
  3. Jika `nonce` ada, validasi terhadap challenge aktif di `challengeManager` (belum expired).
  4. Upload ke Supabase Storage / R2 → simpan row di tabel `screenshots` → jika sudah ada `play_logs` dengan `screenshot_hash` yang cocok, backfill `screenshot_url`.
- **Response `201 Created`**:
```json
{
  "id": "105",
  "url": "https://<project>.supabase.co/storage/v1/object/public/screenshots/0x1234/1/1764917120.jpg",
  "sha256": "0x8a1f...e2",
  "sizeBytes": 31420
}
```

---

### 3.3 Endpoint Web Dashboard (Public, Host, Pengiklan, Admin)

#### A. Public / Landing Page & Marketplace

1. **`GET /public/stats`** (Tanpa Auth)
   - Response `200 OK`:
   ```json
   {
     "activeDevices": 12,
     "onlineDevices": 10,
     "verifiedPlaysTotal": 14820,
     "rejectedPlaysTotal": 43,
     "totalEscrowUsdc": "2500000000",
     "settledPayoutUsdc": "1185600000",
     "activeCampaigns": 7,
     "recentProofs": [
       {
         "logId": "9021",
         "campaignId": "1",
         "deviceAddress": "0x1234...abcd",
         "venueName": "Kopi Kenangan Kemang",
         "playedAt": 1764917120,
         "screenshotUrl": "https://.../capture.jpg",
         "proofRoot": "0xabc...def",
         "txHash": "0x771...9a0"
       }
     ]
   }
   ```

2. **`GET /devices`** (Tanpa Auth — Katalog Layar untuk Pengiklan)
   - Query Params: `category` (`COFFEESHOP|WARKOP|BARBERSHOP|KLINIK|OTHER`), `location` (substring `ILIKE`), `search` (nama/lokasi), `openAt` (jam `0..23`), `tier` (`REGULAR|PRIME`), `status` (default `ACTIVE`).
   - Response `200 OK`:
   ```json
   {
     "devices": [
       {
         "address": "0x1234...abcd",
         "hostAddress": "0x9a12...1f04",
         "name": "Kopi Kenangan Kemang",
         "category": "COFFEESHOP",
         "locationLabel": "Kemang, Jakarta Selatan",
         "timezone": "Asia/Jakarta",
         "openHour": 9,
         "closeHour": 22,
         "primeHours": [11, 12, 13, 17, 18, 19, 20],
         "regularPrice": "50000",
         "primePrice": "100000",
         "maxSlotsPerHour": 12,
         "status": "ACTIVE",
         "hdmiConnected": true,
         "online": true,
         "lastHeartbeatAt": "2026-12-05T06:40:00.000Z",
         "availableSlotsSummary": { "regularAvailable": 64, "primeAvailable": 72 }
       }
     ]
   }
   ```
   *(Definisi `online`: `lastHeartbeatAt >= NOW() - 180 detik`, atau `20 detik` saat `DEMO_MODE=true`.)*

3. **`GET /devices/:address/slots`** (Tanpa Auth — Ketersediaan Slot 24 Jam)
   - Query Params: `date` (opsional, format `YYYY-MM-DD`, default hari ini di timezone venue).
   - Response `200 OK`:
   ```json
   {
     "deviceAddress": "0x1234...abcd",
     "timezone": "Asia/Jakarta",
     "openHour": 9,
     "closeHour": 22,
     "maxSlotsPerHour": 12,
     "hours": [
       { "hour": 9, "isOpen": true, "tier": "REGULAR", "pricePerPlay": "50000", "usedSlots": 4, "maxSlots": 12, "availableSlots": 8 },
       { "hour": 11, "isOpen": true, "tier": "PRIME", "pricePerPlay": "100000", "usedSlots": 12, "maxSlots": 12, "availableSlots": 0 }
     ]
   }
   ```

#### B. Host Dashboard

4. **`POST /devices/:address/pairing-init`** (Auth: Host Wallet)
   - Dipanggil Web Host setelah scan QR STB dan mengisi formulir profil venue.
   - Request Body:
   ```json
   {
     "hostAddress": "0x9a12...1f04",
     "pairingCode": "A7K9P2",
     "name": "Kopi Kenangan Kemang",
     "category": "COFFEESHOP",
     "locationLabel": "Kemang, Jakarta Selatan",
     "openHour": 9,
     "closeHour": 22,
     "primeHours": [11, 12, 13, 17, 18, 19, 20],
     "regularPrice": "50000",
     "primePrice": "100000",
     "timezone": "Asia/Jakarta"
   }
   ```
   - Validasi: device belum `registeredOnchain == true`; `openHour < closeHour`; `regularPrice > 0`; `primePrice >= regularPrice`.
   - Aksi: Upsert `devices` dengan `pendingHostAddress = hostAddress`, `pairingCode`, profil venue, dan reset `pairingSignature = null`.
   - Response `200 OK`:
   ```json
   {
     "status": "WAITING_DEVICE_SIGNATURE",
     "deviceAddress": "0x1234...abcd",
     "registryAddress": "0x5FbDB2315678afecb367f032d93F642f64180aa3"
   }
   ```

5. **`GET /hosts/:address/devices`** (Auth: Host Wallet atau Public Read-Only milik Host)
   - Response `200 OK`:
   ```json
   {
     "devices": [ /* array Device dengan status HDMI, online, anomalyFlag, lastSeq */ ],
     "summary": {
       "pendingBalanceUsdc": "3200000",
       "claimableBalanceUsdc": "1600000",
       "totalEarnedUsdc": "4800000"
     },
     "pendingPayouts": [
       {
         "id": "12",
         "payoutIdOnchain": "5",
         "campaignId": "1",
         "deviceAddress": "0x1234...abcd",
         "plays": 40,
         "amountUsdc": "1600000",
         "proofRoot": "0xabc...def",
         "unlockAt": "2026-12-05T06:45:00.000Z",
         "disputed": false,
         "slashed": false,
         "claimed": false,
         "claimable": true,
         "txHash": "0x771...9a0"
       }
     ]
   }
   ```
   *(Catatan: `claimable = !claimed && !disputed && !slashed && NOW() >= unlockAt`.)*

6. **`PATCH /devices/:address`** (Auth: Host pemilik device atau Admin)
   - Request Body (partial): `{ "name"?, "category"?, "locationLabel"?, "openHour"?, "closeHour"?, "primeHours"?, "regularPrice"?, "primePrice"?, "maxSlotsPerHour"?, "status"?: "ACTIVE"|"PAUSED" }`
   - Response `200 OK`: objek `Device` terbaru.

#### C. Pengiklan (Advertiser) Dashboard

7. **`POST /media`** (Auth: Advertiser Wallet)
   - Content-Type: `multipart/form-data`, part `file` (MP4/WebM/JPG/PNG, maks **20 MB**).
   - Validasi MIME: `video/mp4`, `video/webm`, `image/jpeg`, `image/png`.
   - Aksi: Hitung `SHA-256` buffer (`0x` + 64 hex) → upload ke Pinata IPFS → kembalikan CID & URL.
   - Response `201 Created`:
   ```json
   {
     "cid": "QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
     "mediaUrl": "https://gateway.pinata.cloud/ipfs/QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
     "previewUrl": "https://gateway.pinata.cloud/ipfs/QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco",
     "mediaHash": "0x4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
     "mediaType": "VIDEO",
     "sizeBytes": 4821903
   }
   ```

8. **`POST /campaigns`** (Auth: Advertiser Wallet)
   - Dipanggil Web Pengiklan segera setelah transaksi on-chain `CampaignEscrow.createCampaign(...)` terkonfirmasi (mengirim `onchainId` + `txHash`).
   - Request Body:
   ```json
   {
     "onchainId": "1",
     "advertiser": "0x8b01...3c9e",
     "title": "Promo Kopi Susu Gula Aren 15K",
     "mediaCid": "QmXoypiz...",
     "mediaUrl": "https://gateway.pinata.cloud/ipfs/QmXoypiz...",
     "mediaHash": "0x4e07...9fce",
     "mediaType": "VIDEO",
     "format": "FULLSCREEN",
     "durationSec": 15,
     "slotTier": "PRIME",
     "slotStartHour": 11,
     "slotEndHour": 14,
     "slotsPerHour": 4,
     "pricePerPlay": "100000",
     "budget": "50000000",
     "endsAt": "2026-12-12T23:59:59.000Z",
     "deviceAddresses": ["0x1234...abcd"],
     "txHash": "0x91ab...c4d2"
   }
   ```
   - Validasi Atomik (`prisma.$transaction`):
     1. Pastikan seluruh `deviceAddresses` berstatus `ACTIVE` dan jam `[slotStartHour, slotEndHour]` berada di dalam `[openHour, closeHour]` device.
     2. Validasi kapasitas kuota slot per jam (`usedSlots + slotsPerHour <= maxSlotsPerHour`) di setiap device (lihat Bagian 5). Jika penuh → `409 SLOT_CAPACITY_EXCEEDED`.
     3. Verifikasi `CampaignEscrow.campaigns(onchainId)` on-chain (opsional skip jika `DEMO_MODE=true` dan tx baru 1 blok) cocok dengan `advertiser`, `mediaHash`, `pricePerPlay`, `budget`.
   - Response `201 Created`: objek `Campaign` + `deviceAddresses`.

9. **`GET /campaigns`**
   - Query Params: `advertiser` (`0x...`), `status` (`ACTIVE|PAUSED|ENDED|REJECTED`).
   - Response `200 OK`: `{ "campaigns": [ ... ] }`.

10. **`GET /campaigns/:id/stats`** (Public / Advertiser)
    - Response `200 OK`:
    ```json
    {
      "campaign": { /* detail Campaign */ },
      "totals": {
        "validPlays": 124,
        "rejectedPlays": 3,
        "spentUsdc": "12400000",
        "remainingBudgetUsdc": "37600000"
      },
      "hourlyPlays": [
        { "hour": 11, "validPlays": 40, "rejectedPlays": 1 },
        { "hour": 12, "validPlays": 84, "rejectedPlays": 2 }
      ],
      "byDevice": [
        {
          "deviceAddress": "0x1234...abcd",
          "venueName": "Kopi Kenangan Kemang",
          "validPlays": 124,
          "rejectedPlays": 3,
          "hdmiConnected": true,
          "lastPlayedAt": 1764917120
        }
      ],
      "screenshots": [
        {
          "id": "105",
          "deviceAddress": "0x1234...abcd",
          "venueName": "Kopi Kenangan Kemang",
          "url": "https://.../capture.jpg",
          "sha256": "0x8a1f...e2",
          "nonce": "chg_9f8a7b6c5d4e",
          "capturedAt": "2026-12-05T06:35:10.000Z"
        }
      ],
      "settlements": [
        {
          "payoutIdOnchain": "5",
          "deviceAddress": "0x1234...abcd",
          "plays": 40,
          "amountUsdc": "3200000",
          "proofRoot": "0xabc...def",
          "unlockAt": "2026-12-05T06:45:00.000Z",
          "disputed": false,
          "claimed": false,
          "txHash": "0x771...9a0"
        }
      ]
    }
    ```

#### D. Admin & Demo Control Panel

11. **`GET /admin/settlement-queue`** (Auth: Admin)
    - Dipakai Admin Panel Tab 2 (*Settle Queue*) & Tab 3 (*Dispute List*) untuk menampilkan daftar `play_logs` valid yang belum di-settle per `(campaignId, deviceAddress)` beserta seluruh `PendingPayout` aktif/disputed.
    - Response `200 OK`:
    ```json
    {
      "unsettled": [
        {
          "campaignId": "1",
          "deviceAddress": "0x1234...abcd",
          "venueName": "Kopi Kenangan Kemang",
          "unsettledPlays": 12,
          "estimatedGrossUsdc": "1200000"
        }
      ],
      "pendingPayouts": [
        {
          "payoutIdOnchain": "5",
          "campaignId": "1",
          "deviceAddress": "0x1234...abcd",
          "hostAddress": "0x9a12...1f04",
          "plays": 40,
          "hostAmountUsdc": "3200000",
          "proofRoot": "0xabc...def",
          "unlockAt": "2026-12-05T06:45:00.000Z",
          "disputed": false,
          "slashed": false,
          "claimed": false,
          "txHash": "0x771...9a0"
        }
      ]
    }
    ```

12. **`POST /admin/settle`** (Auth: Admin)
    - Request Body (opsional filter): `{ "campaignId"?: "1", "deviceAddress"?: "0x1234...abcd" }`
    - Aksi: Menjalankan `settler.runSettlementBatch(filter)` secara langsung (untuk demo panggung tanpa menunggu cron).
    - Response `200 OK`:
    ```json
    {
      "settledCount": 1,
      "settlements": [
        {
          "payoutIdOnchain": "5",
          "campaignId": "1",
          "deviceAddress": "0x1234...abcd",
          "plays": 10,
          "hostAmountUsdc": "800000",
          "feeAmountUsdc": "200000",
          "proofRoot": "0xabc...def",
          "unlockAt": "2026-12-05T06:45:30.000Z",
          "txHash": "0x771...9a0"
        }
      ]
    }
    ```

13. **`GET /admin/rejected-logs`** (Auth: Admin; atau public read-only saat `DEMO_MODE=true` untuk live demo anti-fraud)
    - Query Params: `device`, `campaignId`, `reason` (`RejectReason`), `limit` (default `50`, maks `200`).
    - Response `200 OK`:
    ```json
    {
      "logs": [
        {
          "id": "401",
          "deviceAddress": "0x1234...abcd",
          "venueName": "Kopi Kenangan Kemang",
          "campaignId": "1",
          "seq": "43",
          "playedAt": 1764878400,
          "hdmiConnected": false,
          "edidHash": "0x7f3a...90",
          "wifiBssidHash": "0x2b1c...44",
          "rejectReason": "HDMI_DISCONNECTED",
          "createdAt": "2026-12-05T06:41:02.000Z"
        }
      ]
    }
    ```

14. **`PATCH /admin/campaigns/:id/moderate`** (Auth: Admin)
    - Request Body: `{ "status": "ACTIVE" | "PAUSED" | "REJECTED", "reason"?: string }`
    - Response `200 OK`: objek `Campaign` terupdate.

15. **`POST /admin/disputes/:payoutId/flag`** & **`POST /admin/disputes/:payoutId/resolve`** (Auth: Admin)
    - Mencatat metadata dispute (`evidenceHash`, `reason`, `txHash` / `slash: boolean`) ke tabel `settlements` untuk melengkapi transaksi on-chain `CampaignEscrow.flagDispute()` dan `resolveDispute()`.

---

## 4. Spesifikasi Verifier EIP-712 (`viem.verifyTypedData`)

### 4.1 Exact Domain & Types TypeScript (`src/verify/eip712.ts`)

Konstanta di bawah ini **WAJIB 100% identik byte-per-byte** dengan `android/app/src/main/java/com/depinads/stb/crypto/Eip712Signer.kt` (baris 29–84):

```ts
import { verifyTypedData, type Address, type Hex } from 'viem';

export const PLAY_LOG_DOMAIN = (
  chainId: number,
  verifyingContract: Address,
) =>
  ({
    name: 'PlayLog',
    version: '1',
    chainId, // 84532 (Base Sepolia)
    verifyingContract, // Alamat DeviceRegistry
  }) as const;

export const PLAY_LOG_TYPES = {
  PlayLog: [
    { name: 'campaignId', type: 'uint256' },
    { name: 'device', type: 'address' },
    { name: 'mediaHash', type: 'bytes32' },
    { name: 'playedAt', type: 'uint64' },
    { name: 'durationSec', type: 'uint32' },
    { name: 'seq', type: 'uint64' },
    { name: 'hdmiConnected', type: 'bool' },
    { name: 'edidHash', type: 'bytes32' },
    { name: 'wifiBssidHash', type: 'bytes32' },
    { name: 'screenshotHash', type: 'bytes32' },
  ],
} as const;

export interface RawPlayLogPayload {
  campaignId: number | string;
  device: Address;
  mediaHash: Hex;
  playedAt: number | string;
  durationSec: number;
  seq: number | string;
  hdmiConnected: boolean;
  edidHash: Hex;
  wifiBssidHash: Hex;
  screenshotHash: Hex;
}

export async function verifyPlayLogSignature(
  payload: RawPlayLogPayload,
  signature: Hex,
  chainId: number,
  verifyingContract: Address,
): Promise<boolean> {
  try {
    return await verifyTypedData({
      address: payload.device,
      domain: PLAY_LOG_DOMAIN(chainId, verifyingContract),
      types: PLAY_LOG_TYPES,
      primaryType: 'PlayLog',
      message: {
        campaignId: BigInt(payload.campaignId),
        device: payload.device,
        mediaHash: payload.mediaHash,
        playedAt: BigInt(payload.playedAt),
        durationSec: Number(payload.durationSec),
        seq: BigInt(payload.seq),
        hdmiConnected: Boolean(payload.hdmiConnected),
        edidHash: payload.edidHash,
        wifiBssidHash: payload.wifiBssidHash,
        screenshotHash: payload.screenshotHash,
      },
      signature,
    });
  } catch {
    return false;
  }
}
```

### 4.2 Verifikasi Pairing Signature EIP-191 (`src/verify/pairing.ts`)

Cocok 100% dengan `Eip712Signer.hashPairingMessage()` (baris 86–99) dan `DeviceRegistry.registerDevice()`:

```ts
import { encodePacked, keccak256, verifyMessage, type Address, type Hex } from 'viem';

export async function verifyPairingSignature(params: {
  device: Address;
  hostAddress: Address;
  chainId: number;
  registryAddress: Address;
  signature: Hex;
}): Promise<boolean> {
  const innerHash = keccak256(
    encodePacked(
      ['address', 'uint256', 'address'],
      [params.hostAddress, BigInt(params.chainId), params.registryAddress],
    ),
  );
  // viem.verifyMessage({ message: { raw } }) otomatis menambahkan prefix "\x19Ethereum Signed Message:\n32"
  return verifyMessage({
    address: params.device,
    message: { raw: innerHash },
    signature: params.signature,
  });
}
```

### 4.3 7 Aturan Verifikasi Berurutan & Enum `reject_reason`

Setiap `PlayLog` yang masuk ke `POST /logs` dievaluasi secara **fail-fast berurutan** dari Aturan #1 ke #7. Begitu satu aturan gagal, log langsung dicatat ke `play_logs` dengan `status = 'REJECTED'` dan `reject_reason` yang sesuai:

| Urutan | Aturan Verifikasi | Kondisi Lolos | Enum `reject_reason` Jika Gagal |
|---|---|---|---|
| **1** | **Signature EIP-712 & Status Device** | (a) `verifyPlayLogSignature(...) === true`.<br/>(b) Device terdaftar (`registeredOnchain == true`) dan `device.status === 'ACTIVE'` (serta `DeviceRegistry.devices[device].active == true`). | `INVALID_SIGNATURE` (jika 1a gagal)<br/>`DEVICE_INACTIVE` (jika 1b gagal) |
| **2** | **HDMI Fisik Aktif** | `payload.hdmiConnected === true` (diambil dari `/sys/class/amhdmitx/amhdmitx0/hpd_state == 1`). | `HDMI_DISCONNECTED` |
| **3** | **Jam Operasional Toko** | Konversi `payload.playedAt` ke zona waktu lokal venue (`device.timezone`, misal `Asia/Jakarta`). Jam lokal `localHour` wajib memenuhi `localHour >= device.openHour && localHour < device.closeHour`. *(Menangkap demo simulasi jam 03:00 pagi).* | `OUTSIDE_OPERATING_HOURS` |
| **4** | **Slot Jam & Status Kampanye** | Kampanye terhubung ke device di `campaign_devices`, berstatus `ACTIVE`, belum melewati `endsAt`, dan `localHour >= campaign.slotStartHour && localHour <= campaign.slotEndHour` (inklusif jam akhir; lihat Bagian 5). | `OUTSIDE_CAMPAIGN_SLOT` |
| **5** | **Integritas Konten Media** | `payload.mediaHash.toLowerCase() === campaign.mediaHash.toLowerCase()` dan `payload.durationSec >= campaign.durationSec - 1`. | `MEDIA_HASH_MISMATCH` |
| **6** | **Urutan Anti-Replay & Rate Limit** | (a) `BigInt(payload.seq) > device.lastSeq` (monoton naik).<br/>(b) `playedAt` tidak di masa depan (`playedAt <= serverNow + 120`), tidak terlalu tua (`playedAt >= serverNow - 86400`), tidak tumpang tindih (`playedAt >= device.lastPlayedAt + minGapSec`, di mana `minGapSec = DEMO_MODE ? 3 : durationSec`), dan total log valid pada jam tersebut ≤ `device.maxSlotsPerHour` (kecuali dilonggarkan di `DEMO_MODE=true`). | `INVALID_SEQ_REPLAY` (jika 6a gagal)<br/>`RATE_LIMIT_EXCEEDED` (jika 6b gagal) |
| **7** | **Konsistensi Lokasi & TV (BSSID / EDID)** | `payload.edidHash === device.edidHash` DAN `payload.wifiBssidHash === device.wifiBssidHash` (dibandingkan terhadap profil saat onboarding; diabaikan hanya jika profil onboarding masih `ZERO_BYTES32` pada mode dev). Jika berubah → tandai `device.anomalyFlag = true` dan tolak log. | `ANOMALY_BSSID_EDID` |

> **Aturan Update State**: `device.lastSeq` dan `device.lastPlayedAt` **HANYA diupdate jika log lolos seluruh 7 aturan (`VALID`)**, sehingga serangan spam dengan `seq` raksasa dan signature palsu tidak dapat mengunci device secara permanen (DoS).

---

## 5. Dayparting Slot Availability & Scheduler Logic

### 5.1 Model Slot Per Jam

- Setiap layar (`Device`) memiliki kapasitas maksimal **`max_slots_per_hour = 12`** (default: 12 × 15 detik = 3 menit iklan per 60 menit hiburan).
- Setiap jam `h ∈ [0..23]` pada suatu device memiliki properti:
  - **`isOpen`**: `h >= device.openHour && h < device.closeHour` (contoh: buka `09:00–22:00` → jam operasional adalah `09, 10, ..., 21`, total 13 jam aktif).
  - **`tier`**: `"PRIME"` jika `h ∈ device.primeHours` (default `[11, 12, 13, 17, 18, 19, 20]`), selain itu `"REGULAR"`.
  - **`pricePerPlay`**: `device.primePrice` jika `"PRIME"`, `device.regularPrice` jika `"REGULAR"`.

### 5.2 Rumus Sisa Kuota & Aturan *First-Come, First-Served*

Untuk setiap jam `h` pada device `D`:
```text
usedSlots(D, h) = SUM(c.slots_per_hour)
                  untuk semua Campaign c yang:
                  - terhubung ke D di campaign_devices
                  - c.status == 'ACTIVE'
                  - c.ends_at > NOW()
                  - (c.budget - c.spent_amount) >= c.price_per_play
                  - h >= c.slot_start_hour AND h <= c.slot_end_hour

availableSlots(D, h) = max(0, D.max_slots_per_hour - usedSlots(D, h))
```

**Aturan Bisnis**:
1. **First-Come, First-Served**: Siapa yang lebih dulu mendaftarkan kampanye & mengunci escrow berhak mendapatkan kuota slot.
2. **Boleh Borong Penuh (*Full Share-of-Voice*)**: Pengiklan boleh memesan `slotsPerHour = 12` (seluruh 12 slot dalam satu jam) selama `availableSlots(D, h) >= 12`.
3. **Anti-Race Condition**: Saat `POST /campaigns` memvalidasi dan menyimpan `Campaign` + `CampaignDevice`, eksekusi dibungkus `prisma.$transaction` dengan row lock (`SELECT address FROM devices WHERE address = ANY($1) FOR UPDATE`) agar dua pengiklan bersamaan tidak bisa *oversell* melebihi 12 slot/jam.
4. **Konversi Timezone**: Seluruh pengecekan `localHour` menggunakan `Intl.DateTimeFormat('en-US', { timeZone: device.timezone, hour: 'numeric', hour12: false })` bawaan Node.js 20 (tanpa perlu library tambahan).

---

## 6. Aggregator, Merkle `proofRoot`, & Sinkronisasi On-Chain

### 6.1 Format Leaf Hash & Merkle Tree (`src/aggregator/merkle.ts`)

Format leaf & tree disepakati bersama tim Smart Contract agar 100% kompatibel dengan `OpenZeppelin MerkleProof.verify()`:

```ts
import { encodeAbiParameters, keccak256, concat, type Address, type Hex } from 'viem';

export interface SettlementLeafInput {
  campaignId: bigint;
  device: Address;
  seq: bigint;
  playedAt: bigint;
  mediaHash: Hex;
  screenshotHash: Hex;
}

export function hashPlayLogLeaf(leaf: SettlementLeafInput): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint64' },
        { type: 'uint64' },
        { type: 'bytes32' },
        { type: 'bytes32' },
      ],
      [
        leaf.campaignId,
        leaf.device,
        leaf.seq,
        leaf.playedAt,
        leaf.mediaHash,
        leaf.screenshotHash,
      ],
    ),
  );
}

export function hashPairSorted(a: Hex, b: Hex): Hex {
  return a.toLowerCase() <= b.toLowerCase()
    ? keccak256(concat([a, b]))
    : keccak256(concat([b, a]));
}

export function buildMerkleRoot(leaves: Hex[]): Hex {
  if (leaves.length === 0) {
    throw new Error('Cannot build Merkle root from empty leaves');
  }
  let level = [...leaves];
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        next.push(hashPairSorted(level[i], level[i + 1]));
      } else {
        next.push(level[i]); // promote odd node
      }
    }
    level = next;
  }
  return level[0];
}
```
- **Urutan Daun**: Sebelum menghitung root, `play_logs` dalam satu batch `(campaignId, deviceAddress)` **WAJIB diurutkan naik berdasarkan `seq ASC`** agar deterministik dan dapat direkonstruksi ulang oleh auditor publik.

### 6.2 Alur Eksekusi `CampaignEscrow.settle()` (`src/aggregator/settler.ts`)

Dijalankan oleh cron berkala (setiap 1 jam di produksi) atau on-demand via `POST /admin/settle` (demo):

1. Ambil semua `play_logs` dengan `status = 'VALID' AND settlement_id IS NULL`, kelompokkan per `(campaignId, deviceAddress)`, urutkan `seq ASC`.
2. Cek sisa escrow on-chain (`CampaignEscrow.campaigns(campaignId)`) untuk memastikan `plays * pricePerPlay <= remainingBudget`. Jika melebihi, potong batch ke jumlah `maxAffordablePlays`.
3. Hitung `proofRoot = buildMerkleRoot(logs.map(hashPlayLogLeaf))`.
4. Kirim transaksi via `viem` `walletClient` (menggunakan `AGGREGATOR_PRIVATE_KEY` yang memiliki `AGGREGATOR_ROLE`):
   ```ts
   const hash = await walletClient.writeContract({
     address: env.CAMPAIGN_ESCROW_ADDRESS,
     abi: CampaignEscrowAbi,
     functionName: 'settle',
     args: [campaignId, deviceAddress, plays, proofRoot],
   });
   const receipt = await publicClient.waitForTransactionReceipt({ hash });
   ```
5. Parse event `Settled` dari `receipt.logs` untuk mendapatkan `payoutId`, `hostAmount`, `feeAmount`, `unlockAt`.
6. Dalam satu transaksi Prisma:
   - Insert row baru ke tabel `settlements`.
   - Update `play_logs` batch tersebut: `SET settlement_id = settlement.id`.
   - Update `campaigns.spent_amount += grossAmount`.

### 6.3 Sinkronisasi Event On-Chain (`src/aggregator/chainIndexer.ts`)

Worker polling berjalan setiap **10 detik** (3 detik saat `DEMO_MODE=true`) menggunakan `publicClient.getContractEvents` dengan kursor di tabel `sync_cursors` (aman saat server restart dan bebas limit WebSocket RPC):

| Contract | Event On-Chain | Aksi Sinkronisasi ke PostgreSQL |
|---|---|---|
| `DeviceRegistry` | `DeviceRegistered(device, host, registeredAt)` | Set `devices.registered_onchain = true`, `host_address = host`, `status = 'ACTIVE'`, `registered_at`, hapus `pending_host_address`. |
| `DeviceRegistry` | `DeviceStatusUpdated(device, active)` | Update `devices.status = active ? 'ACTIVE' : 'PAUSED'`. |
| `CampaignEscrow` | `CampaignCreated(campaignId, advertiser, mediaHash, budget, pricePerPlay, endsAt)` | Upsert `campaigns` (memastikan data on-chain tercatat walau call `POST /campaigns` dari FE sempat gagal jaringan). |
| `CampaignEscrow` | `CampaignStatusUpdated(campaignId, active)` | Update `campaigns.status = active ? 'ACTIVE' : 'PAUSED'` (kecuali sudah `ENDED`/`REJECTED`). |
| `CampaignEscrow` | `Settled(payoutId, campaignId, device, host, plays, hostAmount, feeAmount, proofRoot, unlockAt)` | Upsert `settlements` (idempoten dengan `payout_id_onchain`). |
| `CampaignEscrow` | `Claimed(payoutId, host, amount)` | Update `settlements.claimed = true`, `claimed_tx_hash = txHash`. |
| `CampaignEscrow` | `DisputeFlagged(payoutId, evidenceHash)` | Update `settlements.disputed = true`, `dispute_evidence_hash = evidenceHash`. |
| `CampaignEscrow` | `DisputeResolved(payoutId, slashed, amount)` | Jika `slashed === true`: set `settlements.slashed = true`, `disputed = true`, `claimed = true` (cocok dengan state on-chain `CampaignEscrow.resolveDispute` agar tidak bisa di-claim). Jika `slashed === false`: set `settlements.slashed = false`, `disputed = false` (kembali claimable setelah `unlockAt`). |
| `CampaignEscrow` | `RemainingWithdrawn(campaignId, advertiser, amount)` | Update `campaigns.status = 'ENDED'`. |

---

## 7. Storage, Environment Variables, Mode Demo, & Checklist Verifikasi

### 7.1 Storage Proxy

1. **Pinata IPFS (`src/storage/pinata.ts`)**:
   - Menerima file video/gambar dari `POST /media` (maks 20 MB).
   - Hitung `mediaHash = "0x" + crypto.createHash('sha256').update(buffer).digest('hex')` (cocok dengan verifikasi `SHA-256` di `MediaCache.kt` STB).
   - Upload via Pinata Pinning API (`POST https://api.pinata.cloud/pinning/pinFileToIPFS`) menggunakan `PINATA_JWT`.
   - URL publik: `${PINATA_GATEWAY_URL}/ipfs/${cid}`.
2. **Screenshot Store (`src/storage/screenshotStore.ts`)**:
   - Menerima JPEG ~30 KB (maks 200 KB) dari `POST /screenshots`.
   - Path objek: `screenshots/<deviceAddress>/<campaignId>/<timestampSec>_<sha256.slice(2,10)>.jpg`.
   - Disimpan ke bucket publik **Supabase Storage** (`screenshots`) atau **Cloudflare R2** (S3-compatible).

### 7.2 Environment Variables (`.env.example`)

```env
# Server
NODE_ENV=development
PORT=4000
HOST=0.0.0.0
CORS_ORIGIN=http://localhost:3000
DEMO_MODE=true

# Database (Supabase PostgreSQL)
DATABASE_URL="postgresql://postgres:password@db.<ref>.supabase.co:6543/postgres?pgbouncer=true"
DIRECT_URL="postgresql://postgres:password@db.<ref>.supabase.co:5432/postgres"

# Auth & Security
JWT_SECRET="replace-with-32-byte-random-hex"
ADMIN_API_KEY="replace-with-strong-admin-key"
ADMIN_WALLETS="0xAdminWallet1,0xAdminWallet2"

# Blockchain (Base Sepolia)
CHAIN_ID=84532
RPC_URL="https://sepolia.base.org"
DEVICE_REGISTRY_ADDRESS="0x0000000000000000000000000000000000000000"
CAMPAIGN_ESCROW_ADDRESS="0x0000000000000000000000000000000000000000"
MOCK_USDC_ADDRESS="0x0000000000000000000000000000000000000000"
AGGREGATOR_PRIVATE_KEY="0x0000000000000000000000000000000000000000000000000000000000000001"
START_BLOCK=0

# Pinata IPFS (Media Iklan)
PINATA_JWT="eyJhbGciOi..."
PINATA_GATEWAY_URL="https://gateway.pinata.cloud"

# Screenshot Storage (Supabase Storage)
SUPABASE_URL="https://<ref>.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="eyJhbGciOi..."
SUPABASE_SCREENSHOT_BUCKET="screenshots"
```

### 7.3 Perilaku `DEMO_MODE=true` (Hackathon Stage)

Saat `DEMO_MODE=true`, backend mengaktifkan penyesuaian berikut **tanpa mengubah keamanan kriptografi EIP-712**:
- **Timeout online device**: `20 detik` (produksi: `180 detik`).
- **Rate limit minimum antar-log (`minGapSec`)**: `3 detik` dan batas `maxSlotsPerHour` pada verifier dilonggarkan agar STB dapat mengirim beberapa log valid dalam 1 menit saat demo panggung.
- **Frekuensi Random Screenshot Challenge**: 1x setiap `30 detik` (produksi: 1–2x/jam) sehingga galeri screenshot langsung terisi di depan juri.
- **Indexer polling interval**: `3 detik` (produksi: `10 detik`).
- **Auth fallback**: Menerima header `x-wallet-address` pada endpoint Host/Advertiser selain JWT SIWE (Admin tetap wajib `x-admin-api-key` atau wallet admin).
- **Aturan yang TETAP KETAT di `DEMO_MODE=true`**: Verifikasi EIP-712 (`INVALID_SIGNATURE`), cek `hdmiConnected == true` (`HDMI_DISCONNECTED`), dan cek jam operasional (`OUTSIDE_OPERATING_HOURS`) **TIDAK BOLEH dimatikan** karena menjadi inti demo anti-fraud.

### 7.4 Checklist Verifikasi Integrasi (Definition of Done)

1. **Uji Silang Kriptografi (WAJIB #1 — STB Kotlin → Backend Node.js)**:
   - Jalankan test vektor bersama: tanda tangani 1 `PlayLog` dan 1 `PairingMessage` menggunakan `Eip712Signer.kt` (Kotlin/BouncyCastle), lalu verifikasi hasilnya menggunakan `verifyPlayLogSignature()` (`viem.verifyTypedData`) dan `verifyPairingSignature()` (`viem.verifyMessage`) di unit test `vitest` Backend → **wajib 100% `true`**.
   - Ubah 1 field (misal `seq + 1` atau `hdmiConnected = false`) → **wajib `false`** (`INVALID_SIGNATURE`).
2. **Uji Pairing 2-Langkah End-to-End**:
   - `POST /devices/:address/pairing-init` → STB poll `GET /devices/:address/pairing-status` → STB kirim `POST /devices/:address/pairing-signature` → Web baca `signature` dari `pairing-status` → panggil `DeviceRegistry.registerDevice` → indexer otomatis set `registered_onchain = true` & `status = 'ACTIVE'`.
3. **Uji Anti-Fraud Live (HDMI & Jam 03:00)**:
   - Kirim `POST /logs` dengan `hdmiConnected: false` → tersimpan di `play_logs` dengan `status = 'REJECTED'`, `reject_reason = 'HDMI_DISCONNECTED'`, muncul di `GET /admin/rejected-logs`.
   - Kirim `POST /logs` dengan `playedAt` pukul `03:00 WIB` → ditolak `OUTSIDE_OPERATING_HOURS`.
   - Kirim ulang `seq` yang sama → ditolak `INVALID_SEQ_REPLAY`.
4. **Uji Dayparting & Anti-Oversell**:
   - Buat 2 kampanye di jam `12:00` masing-masing 8 slot pada device `max_slots_per_hour = 12` → kampanye ke-1 sukses `201`, kampanye ke-2 ditolak `409 SLOT_CAPACITY_EXCEEDED`.
5. **Uji Screenshot & Integritas Hash**:
   - `POST /screenshots` dengan JPEG valid + `sha256` cocok → `201` + URL bisa dibuka di browser; `sha256` salah → `400 HASH_MISMATCH`.
6. **Uji Aggregator Settlement & Merkle `proofRoot`**:
   - Panggil `POST /admin/settle` → tx `CampaignEscrow.settle()` sukses di Base Sepolia, `proofRoot` tercatat on-chain, `play_logs.settlement_id` terisi (tidak double-settle jika dipanggil ulang), dan `GET /hosts/:address/devices` menampilkan `pendingBalanceUsdc` lalu berpindah ke `claimableBalanceUsdc` setelah `CHALLENGE_WINDOW` (30 detik) lewat.
