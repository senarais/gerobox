# Gerobox Web — Next.js (frontend + backend) di atas Supabase

Satu aplikasi Next.js 16 (App Router) untuk Vercel:
- **Backend** = route handlers `src/app/api/*` (tipis) → services `src/server/*` (logika PRD Backend & Verifier).
- **Frontend** = halaman neobrutalist `src/app/*` + komponen `src/client/*` (Host, Pengiklan, Admin).
- **Database & Storage** = Supabase (supabase-js, tanpa ORM lain). Skema di `supabase/migrations/*.sql`, diterapkan via Supabase MCP.
- **Auth** = Supabase Auth, login Google. User tidak punya wallet; tiap akun dapat id berformat address
  (`0x` + 20 byte terakhir `keccak256(user.id)`, tanpa private key) yang dipakai sebagai host/advertiser.
- **Pembayaran** = Midtrans Snap (sandbox). Uang dalam Rupiah; saldo host di ledger Supabase, penarikan diproses manual admin.
- **Chain** = `../contracts` (Foundry) di Base Sepolia, via viem. **Hanya backend** yang mengirim tx (kunci operator
  `AGGREGATOR_PRIVATE_KEY`): identitas device STB (`DeviceRegistry`), log kampanye & settlement (merkle proofRoot), dispute.
  Kontrak tidak memegang dana.

```
src/
├── app/
│   ├── api/                 # 29 endpoint (path sama dengan PRD; STB memakai base URL https://<app>/api)
│   └── (pages)              # /, /host, /host/pair, /host/earnings, /advertiser, /advertiser/new, /advertiser/campaigns/[id], /admin
├── server/                  # server-only
│   ├── env.ts db.ts http.ts database.types.ts
│   ├── auth/                # sesi Supabase (Google) -> id akun, guard user/admin/cron
│   ├── chain/               # viem client + ABI kontrak
│   ├── verify/              # EIP-712 PlayLog, EIP-191 pairing, 7 aturan verifier
│   ├── scheduler/           # dayparting (time.ts murni, slots.ts DB), challenge screenshot
│   ├── aggregator/          # merkle proofRoot, settler (lease DB), indexer event on-chain
│   ├── storage/             # Supabase Storage (screenshots, media) + Pinata opsional
│   └── services/            # stb, devices, campaigns, payments (Midtrans), admin, dto
└── client/                  # UI (login Google, api client, halaman)
supabase/migrations/         # 0001..0006 (sumber kebenaran skema)
scripts/                     # stb-sim.ts (STB virtual), e2e.ts (cek DoD end-to-end)
test/                        # vitest: vektor Kotlin Eip712Signer, verifier, merkle
```

## Kenapa ada RPC Postgres (bukan cuma query biasa)

Vercel serverless tidak punya proses yang hidup terus, memori bersama, atau transaksi lintas query lewat supabase-js.
Logika yang harus atomik dipindah ke fungsi Postgres (`supabase/migrations/0003`, `0004`):

| RPC | Fungsi |
|---|---|
| `record_play_log` | Simpan PlayLog + cek ulang aturan #6 (seq/rate limit) di bawah row lock device |
| `register_campaign` | Kuota 12 slot/jam anti-oversell di bawah row lock device |
| `record_settlement` | Settlement + tautkan log + `spent_amount` atomik, idempoten per payoutId |
| `acquire_lease`/`release_lease` | Cegah dua instance men-settle log yang sama dengan proofRoot berbeda |
| `advance_sync_cursor` | Kursor indexer hanya maju |
| `host_balance` / `request_withdrawal` | Saldo host (payout lewat challenge window − penarikan) & request tarik atomik |
| `public_stats`, `unsettled_groups`, `campaign_play_counts`, `campaign_hourly` | Agregat (SUM/GROUP BY) |

Semua tabel RLS aktif tanpa policy dan RPC hanya bisa dipanggil `service_role`: anon/publishable key tidak bisa baca/tulis apa pun.

Pengganti worker: indexer berjalan *lazy* di endpoint baca (maks tiap 3s demo / 10s prod) + Vercel Cron
(`vercel.json`); challenge screenshot disimpan di tabel `capture_challenges`; upload media > 4.5 MB (batas body Vercel)
lewat signed upload URL langsung ke Supabase Storage (`/api/media/upload-url` → PUT → `/api/media/finalize`).

## Alur uang & bukti

1. Pengiklan login Google → buat kampanye → `POST /api/campaigns` membuat order Midtrans Snap → redirect ke halaman bayar.
2. Midtrans memanggil `POST /api/payments/midtrans-webhook` (signature SHA-512 diverifikasi, status dicek ulang ke API Midtrans).
   Lunas → operator memanggil `CampaignEscrow.createCampaign(advertiser, mediaHash, budgetIdr, price, endsAt, keccak(orderId))`.
   Lokal tanpa webhook publik: halaman `/advertiser?order=...` memanggil `GET /api/payments/:id` yang mengecek status ke Midtrans.
3. Host login Google → pairing → STB menandatangani `keccak(accountId, chainId, registry)` → server memanggil `registerDevice`.
4. Log tayang valid di-settle on-chain (80% host / 20% platform, Rupiah). Lewat challenge window → masuk saldo host.
5. Host ajukan penarikan → admin transfer manual → tandai `PAID` di tab Penarikan.

Setup sekali:
- Supabase → Authentication → Providers → **Google** (client id/secret dari Google Cloud OAuth; redirect `https://<ref>.supabase.co/auth/v1/callback`).
  Tambahkan URL app (mis. `http://localhost:3001`, domain Vercel) di Authentication → URL Configuration → Redirect URLs.
- Midtrans Dashboard **Sandbox** → Settings → Access Keys → `MIDTRANS_SERVER_KEY`;
  Settings → Payment → Notification URL = `https://<domain>/api/payments/midtrans-webhook`.
- Kontrak versi ini tidak kompatibel dengan deploy lama: deploy ulang lalu kosongkan data turunan chain di Supabase
  (`campaigns`, `campaign_devices`, `settlements`, `play_logs`, `screenshots`, `capture_challenges`, `sync_cursors`, `payments`; `devices` set `registered_onchain=false`).

## Jalankan lokal

```bash
# Kontrak lokal (chainId 84532 = konstanta APK). --block-time 2 meniru Base Sepolia (block.timestamp maju).
anvil --chain-id 84532 --block-time 2
cd ../contracts && DEPLOYER_PRIVATE_KEY=<anvil#0> ADMIN_ADDRESS=<addr#0> AGGREGATOR_ADDRESS=<addr#1> \
  forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast

cd ../web
cp .env.example .env.local     # isi Supabase (+anon key), Midtrans, ADMIN_EMAILS, alamat kontrak, AGGREGATOR_PRIVATE_KEY (#1)
npm install
npm run dev                    # http://localhost:3001  (API: http://localhost:3001/api)
npm run stb-sim                # STB virtual: pairing lewat /host/pair, lalu tayang iklan otomatis
```

Catatan Anvil + Supabase: Anvil di-restart = chain baru dari block 0, tapi data di Supabase tetap.
Kosongkan tabel (terutama `sync_cursors`, `campaigns`) sebelum memakai chain lokal baru.

## Tes

| Perintah | Isi |
|---|---|
| `npm test` | 28 unit test (retry settlement, vektor Kotlin → viem, 7 aturan verifier, Merkle, signature Midtrans, id akun) |
| `npm run e2e` | Cek E2E terhadap dev server + Supabase + chain (user uji email/password, pembayaran disimulasikan) |
| `npm run build` | Build produksi (sama dengan Vercel) |

## Deploy Vercel

1. Root directory: `web`. Framework: Next.js.
2. Isi semua variabel di `.env.example` (DEMO_MODE=false untuk produksi).
3. Cron di `vercel.json` dijadwalkan harian (batas Hobby). PRD meminta settlement tiap 1 jam: ubah ke `0 * * * *` di plan Pro.
4. APK STB: set Backend URL (menu teknisi) ke `https://<domain>/api`.

## Migration

Skema diubah hanya lewat file baru di `supabase/migrations/` lalu diterapkan dengan Supabase MCP `apply_migration`,
kemudian `src/server/database.types.ts` di-generate ulang (`generate_typescript_types`).
