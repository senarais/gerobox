# Plan: Google login + Midtrans sandbox, blockchain hanya backend

Keputusan (2026-12-06):
- On-chain: **operator-only**. Server = satu-satunya pengirim tx. Tidak ada token/escrow.
- Payout host: **saldo ledger IDR + withdraw manual** (admin tandai sudah ditransfer).
- Admin: **Google + `ADMIN_EMAILS` allowlist**; `x-admin-api-key` tetap untuk script/cron.

## Identitas
- Login: Supabase Auth, provider Google. Client kirim `Authorization: Bearer <supabase access_token>`.
- Server verifikasi token via `db().auth.getUser(token)`.
- `uid → accountId` = `0x` + last20bytes(keccak256(utf8(user.id))). Dipakai sebagai `host_address` / `advertiser` di DB & kontrak.
  Tanpa private key. Pesan pairing STB `keccak(host, chainId, registry)` tidak berubah → **Android tidak diubah**.
- Tabel `profiles(user_id pk → auth.users, account_id unique, email)`.

## Kontrak (redeploy)
- `DeviceRegistry.registerDevice(device, host, sig)` → `onlyRole(OPERATOR)`; verifikasi sig STB atas `host` (bukan msg.sender). `setActive` → operator.
- `CampaignEscrow` → `ProofLedger`: `createCampaign(id, advertiser, mediaHash, budgetIdr, pricePerPlay, endsAt)` (catat saja),
  `settle(campaignId, device, plays, amountIdr, proofRoot)` (AGGREGATOR), `flagDispute/resolveDispute` (ADMIN), event sama namanya.
  Hapus: token, claim, withdrawRemaining, withdrawPlatformFee, MockUSDC.
- Update ABI JSON, Deploy.s.sol, test Foundry.

## Uang (Supabase ledger)
- `payments(order_id, campaign_id, user_id, gross_idr, status, raw)`.
- Campaign status `PENDING_PAYMENT` → `ACTIVE` saat webhook Midtrans `settlement`/`capture`(fraud accept).
- `settlements.host_amount` = IDR; saldo host = sum(settled & unlocked & !disputed) − withdrawals.
- `withdrawals(id, user_id, amount_idr, bank_info, status REQUESTED|PAID|REJECTED)`.

## Midtrans sandbox
- `POST /api/payments/snap` → Snap token (server key, `https://app.sandbox.midtrans.com/snap/v1/transactions`).
- Client load `snap.js` sandbox + `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY`.
- `POST /api/payments/midtrans-webhook`: verifikasi `signature_key = sha512(order_id+status_code+gross_amount+serverKey)`,
  cek ulang status via GET `/v2/{order_id}/status`, idempotent update. Setelah lunas → server panggil `createCampaign` on-chain.

## Web
- Hapus: `client/lib/chain.ts` (wallet bagian), SIWE (`auth/nonce`, `auth/verify`, `siwe.ts`), `viem` di client, faucet/approve/claim UI.
- `Shell.tsx`: tombol "Masuk dengan Google" (`supabase.auth.signInWithOAuth`).
- `guards.ts`: `requireUser` (Supabase JWT → accountId), `requireAdmin` (email ∈ ADMIN_EMAILS atau api key). Hapus fallback `x-wallet-address` DEMO.
- Host pairing: tombol konfirmasi → server `registerDevice(device, accountId, sig)`.
- Host earnings: saldo + form withdraw. Admin: daftar withdraw + tandai PAID, dispute via API server.
- Tx hash tetap ditampilkan kecil sebagai "bukti" (opsional link explorer).

## Env baru
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `ADMIN_EMAILS`, `MIDTRANS_SERVER_KEY`,
`NEXT_PUBLIC_MIDTRANS_CLIENT_KEY`, `OPERATOR_PRIVATE_KEY` (boleh sama dengan AGGREGATOR).

## Manual (user)
- Supabase dashboard: aktifkan Google provider (Google Cloud OAuth client id/secret, redirect URL).
- Midtrans sandbox dashboard: ambil server/client key, set Payment Notification URL ke `/api/payments/midtrans-webhook`.
- Redeploy kontrak ke Base Sepolia (butuh ETH testnet di operator wallet).

## Urutan
1. Kontrak + test Foundry. 2. Migration 0005 (profiles, payments, withdrawals, status campaign).
3. Auth server+client. 4. Midtrans. 5. Refactor halaman Advertiser/Host/Admin. 6. Settler/indexer ke ABI baru.
7. Update stb-sim/e2e + vitest. 8. README/.env.example.
