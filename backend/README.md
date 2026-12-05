# Backend & Verifier — Mini-Videotron DePIN

Implementasi `docs/PRD-Backend-Verifier-v1.0.md`: STB Gateway, Verifier EIP-712 (7 aturan), Dayparting Scheduler,
Storage Proxy, Aggregator/Relayer `CampaignEscrow.settle()`, dan Chain Indexer. Terintegrasi dengan kontrak di
`../contracts` (`docs/PRD-Smart-Contracts-v1.0.md`) dan prototype web di `../web`.

Stack: Node 20+ · TypeScript · Fastify 5 · Zod · viem 2 · Prisma + PostgreSQL.

## Jalankan lokal (Anvil + Postgres)

```bash
# 1. Kontrak (sekali)
cd contracts
git clone --depth 1 -b v5.1.0 https://github.com/OpenZeppelin/openzeppelin-contracts lib/openzeppelin-contracts
git clone --depth 1 -b v1.9.4 https://github.com/foundry-rs/forge-std lib/forge-std
forge test
cd ../backend && npm run abis && cd ../contracts   # sinkron ABI ke backend/web bila kontrak berubah
anvil --chain-id 84532 --block-time 2          # terminal terpisah; chainId = konstanta APK
DEPLOYER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
ADMIN_ADDRESS=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 \
AGGREGATOR_ADDRESS=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 \
forge script script/Deploy.s.sol:DeployScript --rpc-url http://127.0.0.1:8545 --broadcast
# -> contracts/deployments.json (dibaca backend & web)

# 2. Backend
cd ../backend
npm install && npm run abis
docker compose up -d                            # Postgres 127.0.0.1:5433
cp .env.example .env                            # isi JWT_SECRET, ADMIN_API_KEY, RPC_URL=http://127.0.0.1:8545,
                                                # AGGREGATOR_PRIVATE_KEY = kunci akun AGGREGATOR_ADDRESS di atas
npx prisma migrate deploy
npm run dev                                     # http://localhost:4000

# 3. Web
cd ../web && npm install && npm run dev         # http://localhost:5173
```

`--block-time 2` penting: tanpa itu `block.timestamp` Anvil hanya maju saat ada tx, sehingga `claim()` /
`withdrawRemaining()` bisa revert `PayoutStillLocked` walau countdown sudah habis.

Kunci di atas adalah kunci uji publik Anvil. Jangan pernah dipakai di jaringan publik.

Base Sepolia: deploy dengan `--rpc-url $BASE_SEPOLIA_RPC_URL`, set `RPC_URL=https://sepolia.base.org`,
`DATABASE_URL`/`DIRECT_URL` Supabase, `PINATA_JWT`, `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`.
Tanpa Pinata/Supabase, media & screenshot disimpan di `uploads/` dan disajikan di `/files/*` (mode prototype).

## Demo tanpa hardware

```bash
npm run stb-sim     # virtual STB: QR payload di terminal -> pairing lewat web /host/pair
                    # lalu heartbeat, playlist, screenshot challenge, PlayLog EIP-712 tiap 5 detik
                    # tombol: h = toggle HDMI (log jadi ditolak), t = kirim log 03:00, q = keluar
```

Web: tombol **Dev Wallet** menerima private key (mis. akun Anvil #4 host, #5 pengiklan, #0 admin).
Admin panel butuh `ADMIN_API_KEY` dari `.env` dan wallet ber-`ADMIN_ROLE` untuk aksi on-chain.

## Tes

| Perintah | Isi |
|---|---|
| `forge test` (contracts) | Test Foundry milik repo kontrak |
| `npm test` (backend) | Vektor dari kode Kotlin asli `Eip712Signer.kt` -> viem (DoD #1), 7 aturan verifier, Merkle |
| `npx tsx --env-file=.env scripts/e2e.ts` | 45 cek E2E DoD #2-#6 terhadap stack yang sedang jalan (~2.5 menit) |

## Endpoint

STB (path & key JSON identik `ApiClient.kt`/`Models.kt`): `GET /devices/:a/pairing-status`,
`POST /devices/:a/pairing-signature`, `POST /heartbeat` (+ alias `/devices/:a/heartbeat`),
`GET /devices/:a/playlist`, `POST /logs`, `POST /screenshots`.
Auth: `POST /auth/nonce`, `POST /auth/verify` (SIWE -> JWT 24 jam; `DEMO_MODE` menerima `x-wallet-address`).
Publik: `GET /public/stats`, `GET /devices`, `GET /devices/:a/slots`, `GET /campaigns`, `GET /campaigns/:id/stats`, `GET /hosts/:a/devices`.
Host/Pengiklan: `POST /devices/:a/pairing-init`, `PATCH /devices/:a`, `POST /media`, `POST /campaigns`.
Admin (`x-admin-api-key` atau JWT wallet di `ADMIN_WALLETS`): `GET /admin/settlement-queue`, `POST /admin/settle`,
`GET /admin/rejected-logs` (publik saat `DEMO_MODE`), `PATCH /admin/campaigns/:id/moderate`,
`POST /admin/disputes/:payoutId/flag|resolve`.

## Keputusan di luar teks PRD

- **verifyingContract PlayLog**: default `DEVICE_REGISTRY_ADDRESS` (sesuai PRD). APK saat ini memanggil
  `signPlayLog(payload)` tanpa registry (`PlayerView.kt:750`, `DiagnosticsDialog.kt:439`) sehingga domain memakai
  `0x000...000`. Sampai APK diperbaiki, set `PLAYLOG_VERIFYING_CONTRACT=0x0000000000000000000000000000000000000000`.
- `slotEndHour` harus `< closeHour` (jam `closeHour` sendiri sudah tutup).
- `POST /campaigns` menolak `pricePerPlay` di bawah tarif tier device (`PRICE_BELOW_DEVICE_RATE`).
- `POST /screenshots` mewajibkan kampanye terhubung ke device (`CAMPAIGN_NOT_LINKED`).
- Log dengan device/kampanye yang tidak ada di DB tetap dibalas `REJECTED` tapi tidak disimpan (FK `play_logs`).
- Status dispute di DB disinkronkan dari state on-chain `payouts(id)`, bukan dari body request.
- Settler memulihkan diri bila tx `settle()` sukses tapi update DB gagal (cek `usedRoots(proofRoot)`).
- Challenge screenshot disimpan in-memory (1 instance); restart = nonce lama tidak valid.
