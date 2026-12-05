# Gerobox Web — Next.js (frontend + backend) di atas Supabase

Satu aplikasi Next.js 16 (App Router) untuk Vercel:
- **Backend** = route handlers `src/app/api/*` (tipis) → services `src/server/*` (logika PRD Backend & Verifier).
- **Frontend** = halaman neobrutalist `src/app/*` + komponen `src/client/*` (Host, Pengiklan, Admin).
- **Database & Storage** = Supabase (supabase-js, tanpa ORM lain). Skema di `supabase/migrations/*.sql`, diterapkan via Supabase MCP.
- **Chain** = `../contracts` (Foundry) di Base Sepolia, via viem.

```
src/
├── app/
│   ├── api/                 # 29 endpoint (path sama dengan PRD; STB memakai base URL https://<app>/api)
│   └── (pages)              # /, /host, /host/pair, /host/earnings, /advertiser, /advertiser/new, /advertiser/campaigns/[id], /admin
├── server/                  # server-only
│   ├── env.ts db.ts http.ts database.types.ts
│   ├── auth/                # SIWE + JWT, guard wallet/admin/cron
│   ├── chain/               # viem client + ABI kontrak
│   ├── verify/              # EIP-712 PlayLog, EIP-191 pairing, 7 aturan verifier
│   ├── scheduler/           # dayparting (time.ts murni, slots.ts DB), challenge screenshot
│   ├── aggregator/          # merkle proofRoot, settler (lease DB), indexer event on-chain
│   ├── storage/             # Supabase Storage (screenshots, media) + Pinata opsional
│   └── services/            # stb, devices, campaigns, admin, dto
└── client/                  # UI (wallet, api client, halaman)
supabase/migrations/         # 0001..0004 (sumber kebenaran skema)
scripts/                     # stb-sim.ts (STB virtual), e2e.ts (47 cek DoD)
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
| `public_stats`, `unsettled_groups`, `campaign_play_counts`, `campaign_hourly` | Agregat (SUM/GROUP BY) |

Semua tabel RLS aktif tanpa policy dan RPC hanya bisa dipanggil `service_role`: anon/publishable key tidak bisa baca/tulis apa pun.

Pengganti worker: indexer berjalan *lazy* di endpoint baca (maks tiap 3s demo / 10s prod) + Vercel Cron
(`vercel.json`); challenge screenshot disimpan di tabel `capture_challenges`; upload media > 4.5 MB (batas body Vercel)
lewat signed upload URL langsung ke Supabase Storage (`/api/media/upload-url` → PUT → `/api/media/finalize`).

## Jalankan lokal

```bash
# Kontrak lokal (chainId 84532 = konstanta APK). --block-time 2 meniru Base Sepolia (block.timestamp maju).
anvil --chain-id 84532 --block-time 2
cd ../contracts && DEPLOYER_PRIVATE_KEY=<anvil#0> ADMIN_ADDRESS=<addr#0> AGGREGATOR_ADDRESS=<addr#1> \
  forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast

cd ../web
cp .env.example .env.local     # isi Supabase, secret, alamat kontrak, AGGREGATOR_PRIVATE_KEY (#1)
npm install
npm run dev                    # http://localhost:3001  (API: http://localhost:3001/api)
npm run stb-sim                # STB virtual: pairing lewat /host/pair, lalu tayang iklan otomatis
```

Catatan Anvil + Supabase: Anvil di-restart = chain baru dari block 0, tapi data di Supabase tetap.
Kosongkan tabel (terutama `sync_cursors`, `campaigns`) sebelum memakai chain lokal baru.

## Tes

| Perintah | Isi |
|---|---|
| `npm test` | 23 unit test (vektor dari kode Kotlin asli → viem, 7 aturan verifier, Merkle) |
| `npm run e2e` | 47 cek E2E DoD PRD §7.4 #2–#6 terhadap dev server + Supabase + Anvil (~2.5 menit) |
| `npm run build` | Build produksi (sama dengan Vercel) |

## Deploy Vercel

1. Root directory: `web`. Framework: Next.js.
2. Isi semua variabel di `.env.example` (DEMO_MODE=false untuk produksi).
3. Cron di `vercel.json` dijadwalkan harian (batas Hobby). PRD meminta settlement tiap 1 jam: ubah ke `0 * * * *` di plan Pro.
4. APK STB: set Backend URL (menu teknisi) ke `https://<domain>/api`.

## Migration

Skema diubah hanya lewat file baru di `supabase/migrations/` lalu diterapkan dengan Supabase MCP `apply_migration`,
kemudian `src/server/database.types.ts` di-generate ulang (`generate_typescript_types`).
