# PRD Smart Contracts v1.0 (Mini-Videotron DePIN)

| Item | Detail |
|---|---|
| **Versi Dokumen** | 1.0 |
| **Direktori Kerja** | `contracts/` |
| **Bahasa & Toolchain** | Solidity `0.8.24`, Foundry (`forge`, `cast`), OpenZeppelin Contracts `v5.x` |
| **Target Jaringan** | Base Sepolia Testnet (`chainId: 84532`) |
| **Referensi Utama** | `PRD-v0.2.md`, `android/app/src/main/java/com/depinads/stb/crypto/Eip712Signer.kt`, `KeyManager.kt` |
| **Konsumen Integrasi** | Backend (`viem` Aggregator & Verifier), Web Dashboard (`wagmi`/`viem`), STB Android App (`Eip712Signer.kt`) |

---

## 1. Ringkasan, Target Jaringan, & Arsitektur Contract

Lapisan smart contract bertanggung jawab atas tiga fungsi inti tanpa perlu kepercayaan penuh ke server pusat:
1. **Identitas Hardware On-Chain (`DeviceRegistry`)**: Mendaftarkan pasangan kunci `secp256k1` milik STB ke wallet pemilik tempat usaha (`host`) dengan bukti tanda tangan kriptografis bebas front-running.
2. **Escrow & Optimistic Delayed Payout (`CampaignEscrow`)**: Mengunci anggaran iklan pengiklan (`MockUSDC`), mencatat audit trail `proofRoot`, membagi pendapatan **80% Host / 20% Platform**, menahan payout selama `CHALLENGE_WINDOW`, serta menyediakan mekanisme `claim`, `flagDispute`/`resolveDispute`, dan `withdrawRemaining`.
3. **Token Pembayaran Demo (`MockUSDC`)**: Token ERC-20 (6 desimal) dilengkapi `faucet()` untuk kebutuhan demo dan pengujian Base Sepolia.

### 1.1 Parameter Jaringan & Compiler

| Parameter | Nilai |
|---|---|
| Network | Base Sepolia (`https://sepolia.base.org`) |
| Chain ID | `84532` |
| Solidity Version | `0.8.24` (`evm_version = "cancun"`, `optimizer = true`, `optimizer_runs = 200`) |
| Library Utama | `@openzeppelin/contracts` v5.x (`ERC20`, `SafeERC20`, `AccessControl`, `ReentrancyGuard`, `ECDSA`, `MessageHashUtils`) |

### 1.2 Arsitektur 3 Contract & Alur Dana

```mermaid
flowchart LR
    STB["STB Android (secp256k1)"] -->|"1. signPairing() EIP-191"| Host["Host Wallet"]
    Host -->|"2. registerDevice(device, sig)"| DR["DeviceRegistry"]
    Adv["Advertiser Wallet"] -->|"3. approve() + createCampaign()"| CE["CampaignEscrow"]
    Adv -.->|"faucet() (demo)"| USDC["MockUSDC (6 dec)"]
    USDC <-->|"SafeERC20 transfer"| CE
    Agg["Backend Aggregator (AGGREGATOR_ROLE)"] -->|"4. settle(campaignId, device, plays, proofRoot)"| CE
    CE -->|"cek isDeviceActive() & hostOf()"| DR
    Admin["Admin (ADMIN_ROLE)"] -->|"opsional: flagDispute() / resolveDispute()"| CE
    Host -->|"5. claim(payoutIds) setelah unlockAt"| CE
    Adv -->|"6. withdrawRemaining() setelah endsAt + grace"| CE
    Treasury["Default Admin"] -->|"withdrawPlatformFee()"| CE
```

### 1.3 Matriks Hak Akses (Role-Based Access Control)

| Role | Contract | Pemegang (MVP) | Wewenang |
|---|---|---|---|
| `DEFAULT_ADMIN_ROLE` | `DeviceRegistry`, `CampaignEscrow` | Deployer / Multisig | Grant/revoke role lain; memanggil `withdrawPlatformFee(to)` di `CampaignEscrow`. |
| `ADMIN_ROLE` | `DeviceRegistry`, `CampaignEscrow` | Wallet Admin Operasional | Memanggil `DeviceRegistry.setActive()`, `CampaignEscrow.setActive()`, `flagDispute()`, dan `resolveDispute()`. |
| `AGGREGATOR_ROLE` | `CampaignEscrow` | Hot Wallet Backend Aggregator | Hanya boleh memanggil `settle()`. Tidak bisa menarik dana escrow maupun mengubah status dispute. |

---

## 2. Spesifikasi Detail: `MockUSDC.sol`

Token ERC-20 6 desimal untuk simulasi pembayaran iklan di Base Sepolia.

### 2.1 Interface & Konstanta

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockUSDC is ERC20 {
    uint256 public constant MAX_FAUCET_AMOUNT = 100_000 * 1e6; // 100.000 USDC per panggilan

    event FaucetMinted(address indexed to, uint256 amount);

    error ZeroAddress();
    error InvalidAmount();
    error FaucetCapExceeded(uint256 requested, uint256 maxAllowed);

    constructor() ERC20("Mock USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function faucet(address to, uint256 amount) external {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert InvalidAmount();
        if (amount > MAX_FAUCET_AMOUNT) {
            revert FaucetCapExceeded(amount, MAX_FAUCET_AMOUNT);
        }
        _mint(to, amount);
        emit FaucetMinted(to, amount);
    }
}
```

### 2.2 Aturan Bisnis `MockUSDC`
- `decimals()` wajib mengembalikan `6` agar seluruh kalkulasi `budget` dan `pricePerPlay` di Backend dan Frontend konsisten dengan standar USDC (`1 USDC = 1_000_000` unit terkecil).
- `faucet(address to, uint256 amount)` bersifat permissionless di testnet agar juri dan penguji dapat mencetak saldo uji dari Dashboard Web tanpa campur tangan admin.

---

## 3. Spesifikasi Detail: `DeviceRegistry.sol`

Mencatat kepemilikan STB (`device -> host`) dan status aktif perangkat. Alamat contract ini juga digunakan sebagai `verifyingContract` pada domain EIP-712 `PlayLog` di aplikasi Android dan Backend Verifier.

### 3.1 State, Struct, Events, & Custom Errors

```solidity
bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

struct Device {
    address host;
    bool active;
    uint64 registeredAt;
}

mapping(address => Device) public devices;

event DeviceRegistered(address indexed device, address indexed host, uint64 registeredAt);
event DeviceStatusUpdated(address indexed device, bool active);

error ZeroAddress();
error DeviceAlreadyRegistered(address device);
error DeviceNotRegistered(address device);
error InvalidSignature(address expectedDevice, address recoveredSigner);
error UnauthorizedCaller(address caller);
```

### 3.2 Constructor

```solidity
constructor(address admin) {
    if (admin == address(0)) revert ZeroAddress();
    _grantRole(DEFAULT_ADMIN_ROLE, admin);
    _grantRole(ADMIN_ROLE, admin);
}
```

### 3.3 Verifikasi Signature Pairing (100% Identik dengan `Eip712Signer.kt`)

> **PENTING (Wajib Diperhatikan Tim)**: Di aplikasi Android (`Eip712Signer.kt` baris 19-26 & 86-99), `signPairing()` menggunakan **EIP-191 (`personal_sign` atas 32-byte packed hash)**, **BUKAN** EIP-712! Sedangkan EIP-712 hanya dipakai untuk `signPlayLog()` yang diverifikasi off-chain oleh Backend.

Referensi aktual dari `Eip712Signer.kt`:
```kotlin
fun hashPairingMessage(
    hostAddress: String,
    chainId: Long = 84532L,
    registryAddress: String,
): ByteArray {
    val packed = ByteArrayOutputStream(20 + 32 + 20)
    packed.write(decodeAddress20(hostAddress))     // 20 byte
    packed.write(encodeUint256(chainId))           // 32 byte big-endian
    packed.write(decodeAddress20(registryAddress)) // 20 byte
    val innerHash = keccak256(packed.toByteArray())

    val prefix = "\u0019Ethereum Signed Message:\n32".toByteArray(Charsets.UTF_8)
    return keccak256(prefix + innerHash)
}
```
Format output `KeyManager.signHashWithPrivateKey()`: 65 byte (`r[32] || s[32] || v[1]`) dengan `s` sudah dinormalisasi low-s (`s <= secp256k1n / 2`) dan `v = 27 + recId` (27 atau 28).

Implementasi **wajib** di `DeviceRegistry.registerDevice()`:

```solidity
function registerDevice(address device, bytes calldata sig) external {
    if (device == address(0)) revert ZeroAddress();
    if (devices[device].host != address(0)) revert DeviceAlreadyRegistered(device);

    // 72 byte: address(20) || uint256(32) || address(20)
    bytes32 innerHash = keccak256(
        abi.encodePacked(msg.sender, block.chainid, address(this))
    );
    // "\x19Ethereum Signed Message:\n32" || innerHash (OpenZeppelin v5)
    bytes32 ethSignedHash = MessageHashUtils.toEthSignedMessageHash(innerHash);

    address recovered = ECDSA.recover(ethSignedHash, sig);
    if (recovered != device) revert InvalidSignature(device, recovered);

    uint64 nowTs = uint64(block.timestamp);
    devices[device] = Device({
        host: msg.sender,
        active: true,
        registeredAt: nowTs
    });

    emit DeviceRegistered(device, msg.sender, nowTs);
}
```

### 3.4 Fungsi Lain pada `DeviceRegistry`

| Fungsi | Akses | Perilaku |
|---|---|---|
| `setActive(address device, bool active)` | `devices[device].host` atau `ADMIN_ROLE` | Revert `DeviceNotRegistered` jika `host == address(0)`. Revert `UnauthorizedCaller` jika bukan host pemilik dan bukan `ADMIN_ROLE`. Mengubah `devices[device].active = active` dan emit `DeviceStatusUpdated`. |
| `hostOf(address device)` | `external view` | Mengembalikan `devices[device].host` (`address(0)` jika belum terdaftar). |
| `isDeviceActive(address device)` | `external view` | Mengembalikan `devices[device].host != address(0) && devices[device].active`. |

---

## 4. Spesifikasi Detail: `CampaignEscrow.sol`

Mengelola dana iklan dalam `MockUSDC`, settlement berbasis `proofRoot`, distribusi **80% Host / 20% Platform**, *Optimistic Delayed Payout*, dispute/slash, dan pengembalian sisa dana ke pengiklan.

### 4.1 Konstanta, Immutables, & State Variables

```solidity
bytes32 public constant AGGREGATOR_ROLE = keccak256("AGGREGATOR_ROLE");
bytes32 public constant ADMIN_ROLE      = keccak256("ADMIN_ROLE");

uint256 public constant BPS_DENOMINATOR = 10_000;
uint256 public constant HOST_BPS        = 8_000;  // 80% untuk Host
uint256 public constant FEE_BPS         = 2_000;  // 20% untuk Platform

IERC20 public immutable token;                    // Alamat MockUSDC
IDeviceRegistry public immutable deviceRegistry;  // Alamat DeviceRegistry
uint64 public immutable CHALLENGE_WINDOW;         // Produksi: 3 days (259200); Demo: 30 detik
uint64 public immutable SETTLE_GRACE_PERIOD;      // Produksi: 1 days (86400); Demo: 60 detik

uint256 public nextCampaignId = 1;                // 1-based ID
uint256 public nextPayoutId   = 1;                // 1-based ID
uint256 public accumulatedPlatformFee;

mapping(uint256 => Campaign) public campaigns;
mapping(uint256 => PendingPayout) public payouts;
mapping(bytes32 => bool) public usedRoots;        // Anti-replay proofRoot
```

### 4.2 Structs

```solidity
struct Campaign {
    address advertiser;
    bytes32 mediaHash;
    uint128 budget;        // Sisa saldo escrow aktif (6 desimal)
    uint64  pricePerPlay;  // Tarif per 1 tayangan 15 detik valid (6 desimal)
    uint64  endsAt;        // Unix timestamp berakhirnya kampanye
    bool    active;
}

struct PendingPayout {
    address host;
    uint256 campaignId;
    uint128 amount;        // Bagian host (80% dari gross settlement)
    uint64  unlockAt;      // Timestamp cair otomatis jika tidak ada dispute
    bool    disputed;      // true jika sedang di-dispute atau sudah di-slash
    bool    claimed;       // true jika sudah diklaim host atau sudah di-slash (final)
}
```

> **Konvensi Status `PendingPayout` (Tanpa Field Tambahan)**:
> - `disputed == false && claimed == false`: Pending (atau Claimable jika `block.timestamp >= unlockAt`).
> - `disputed == true && claimed == false`: Dibekukan (Disputed), menunggu `resolveDispute()`.
> - `disputed == false && claimed == true`: Sudah diklaim oleh Host (`claim()`).
> - `disputed == true && claimed == true`: Di-slash oleh Admin (`resolveDispute(id, true)`), dana sudah dikembalikan ke `campaign.budget`.

### 4.3 Constructor

```solidity
constructor(
    address token_,
    address deviceRegistry_,
    address admin_,
    address aggregator_,
    uint64 challengeWindow_,
    uint64 settleGracePeriod_
) {
    if (
        token_ == address(0) ||
        deviceRegistry_ == address(0) ||
        admin_ == address(0) ||
        aggregator_ == address(0)
    ) revert ZeroAddress();
    if (challengeWindow_ == 0 || settleGracePeriod_ == 0) revert InvalidDuration();

    token = IERC20(token_);
    deviceRegistry = IDeviceRegistry(deviceRegistry_);
    CHALLENGE_WINDOW = challengeWindow_;
    SETTLE_GRACE_PERIOD = settleGracePeriod_;

    _grantRole(DEFAULT_ADMIN_ROLE, admin_);
    _grantRole(ADMIN_ROLE, admin_);
    _grantRole(AGGREGATOR_ROLE, aggregator_);
}
```

### 4.4 Spesifikasi Fungsi

#### 1. `createCampaign`
```solidity
function createCampaign(
    bytes32 mediaHash,
    uint128 budget,
    uint64 pricePerPlay,
    uint64 endsAt
) external nonReentrant returns (uint256 id)
```
- **Validasi**:
  - `mediaHash != bytes32(0)` -> `InvalidMediaHash()`
  - `budget > 0 && pricePerPlay > 0 && budget >= pricePerPlay` -> `InvalidBudgetOrPrice()`
  - `endsAt > block.timestamp` -> `InvalidEndsAt()`
- **Efek**:
  - `id = nextCampaignId++;`
  - Simpan `campaigns[id]` dengan `advertiser = msg.sender`, `active = true`.
  - Tarik dana via `token.safeTransferFrom(msg.sender, address(this), budget)`.
  - Emit `CampaignCreated(id, msg.sender, mediaHash, budget, pricePerPlay, endsAt)`.

#### 2. `settle`
```solidity
function settle(
    uint256 campaignId,
    address device,
    uint32 plays,
    bytes32 proofRoot
) external onlyRole(AGGREGATOR_ROLE) returns (uint256 payoutId)
```
- **Validasi**:
  - `plays > 0` -> `ZeroPlays()`
  - `proofRoot != bytes32(0)` -> `InvalidProofRoot()`
  - `!usedRoots[proofRoot]` -> `ProofRootAlreadyUsed(proofRoot)`
  - `Campaign storage c = campaigns[campaignId];` -> `c.advertiser != address(0)` (`CampaignNotFound(campaignId)`)
  - `block.timestamp < uint256(c.endsAt) + uint256(SETTLE_GRACE_PERIOD)` -> `SettlementGracePeriodExpired(campaignId)`
  - `c.budget > 0` -> `InsufficientCampaignBudget(campaignId)`
  - `deviceRegistry.isDeviceActive(device)` -> `DeviceNotActive(device)`
  - `address host = deviceRegistry.hostOf(device);` -> `host != address(0)` (`DeviceNotActive(device)`)
- **Kalkulasi & Cap Anggaran**:
  - `uint256 gross = uint256(plays) * uint256(c.pricePerPlay);`
  - Jika `gross > c.budget`, lakukan cap: `gross = c.budget;` (agar batch penutup tidak revert ketika sisa saldo lebih kecil dari total klaim).
  - `uint256 hostAmount = (gross * HOST_BPS) / BPS_DENOMINATOR;`
  - `uint256 feeAmount = gross - hostAmount;` (menghindari pembulatan hilang 1 wei).
- **Efek**:
  - `usedRoots[proofRoot] = true;`
  - `c.budget -= uint128(gross);`
  - `accumulatedPlatformFee += feeAmount;`
  - `payoutId = nextPayoutId++;`
  - `uint64 unlockAt = uint64(block.timestamp) + CHALLENGE_WINDOW;`
  - Simpan `payouts[payoutId] = PendingPayout({ host: host, campaignId: campaignId, amount: uint128(hostAmount), unlockAt: unlockAt, disputed: false, claimed: false });`
  - Emit `Settled(payoutId, campaignId, device, host, plays, uint128(hostAmount), uint128(feeAmount), proofRoot, unlockAt)`.

#### 3. `claim` (Pull Pattern, Batch)
```solidity
function claim(uint256[] calldata payoutIds) external nonReentrant
```
- **Validasi & Efek**:
  - `payoutIds.length > 0` -> `EmptyPayoutList()`
  - Iterasi setiap `payoutId` dalam `payoutIds`:
    - `PendingPayout storage p = payouts[payoutId];`
    - `if (p.host == address(0)) revert PayoutNotFound(payoutId);`
    - `if (p.host != msg.sender) revert NotPayoutHost(payoutId, msg.sender);`
    - `if (p.claimed) revert PayoutAlreadyFinalized(payoutId);`
    - `if (p.disputed) revert PayoutIsDisputed(payoutId);`
    - `if (block.timestamp < p.unlockAt) revert PayoutStillLocked(payoutId, p.unlockAt);`
    - Set `p.claimed = true;` (CEI pattern; mencegah duplikat `payoutId` di dalam array yang sama).
    - `totalAmount += p.amount;`
    - Emit `Claimed(payoutId, msg.sender, p.amount)`.
  - Transfer 1 kali di akhir loop: `token.safeTransfer(msg.sender, totalAmount)`.

#### 4. `flagDispute`
```solidity
function flagDispute(uint256 payoutId, bytes32 evidenceHash) external onlyRole(ADMIN_ROLE)
```
- **Validasi**:
  - `p.host != address(0)` -> `PayoutNotFound(payoutId)`
  - `!p.claimed` -> `PayoutAlreadyFinalized(payoutId)`
  - `!p.disputed` -> `PayoutIsDisputed(payoutId)`
  - `block.timestamp < p.unlockAt` -> `ChallengeWindowExpired(payoutId)` (dispute tidak boleh dilakukan setelah masa tunggu berakhir).
  - `evidenceHash != bytes32(0)` -> `InvalidEvidenceHash()`
- **Efek**:
  - `p.disputed = true;`
  - Emit `DisputeFlagged(payoutId, evidenceHash)`.

#### 5. `resolveDispute`
```solidity
function resolveDispute(uint256 payoutId, bool slash) external onlyRole(ADMIN_ROLE)
```
- **Validasi**:
  - `p.host != address(0)` -> `PayoutNotFound(payoutId)`
  - `p.disputed && !p.claimed` -> `PayoutNotDisputed(payoutId)`
- **Efek**:
  - Jika `slash == true`:
    - `p.claimed = true;` (menutup payout secara permanen; `p.disputed` tetap `true` sebagai penanda status slashed).
    - `campaigns[p.campaignId].budget += p.amount;` (refund bagian host kembali ke escrow pengiklan).
    - Emit `DisputeResolved(payoutId, true, p.amount)`.
  - Jika `slash == false` (dispute ditolak / host dinyatakan valid):
    - `p.disputed = false;` (host dapat memanggil `claim()` begitu `block.timestamp >= p.unlockAt`).
    - Emit `DisputeResolved(payoutId, false, 0)`.

#### 6. `withdrawRemaining`
```solidity
function withdrawRemaining(uint256 campaignId) external nonReentrant
```
- **Validasi**:
  - `c.advertiser != address(0)` -> `CampaignNotFound(campaignId)`
  - `c.advertiser == msg.sender` -> `NotCampaignAdvertiser(campaignId, msg.sender)`
  - `block.timestamp >= uint256(c.endsAt) + uint256(SETTLE_GRACE_PERIOD)` -> `GracePeriodNotElapsed(campaignId, uint64(c.endsAt + SETTLE_GRACE_PERIOD))`
  - `uint128 remaining = c.budget;` -> `remaining > 0` (`NothingToWithdraw(campaignId)`)
- **Efek**:
  - `c.budget = 0;`
  - `c.active = false;`
  - `token.safeTransfer(msg.sender, remaining);`
  - Emit `RemainingWithdrawn(campaignId, msg.sender, remaining)`.

#### 7. `withdrawPlatformFee`
```solidity
function withdrawPlatformFee(address to) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant
```
- **Validasi**: `to != address(0)` (`ZeroAddress()`), `accumulatedPlatformFee > 0` (`NothingToWithdraw(0)`).
- **Efek**: Reset `accumulatedPlatformFee = 0`, transfer via `token.safeTransfer(to, amount)`, emit `PlatformFeeWithdrawn(to, amount)`.

#### 8. `setActive`
```solidity
function setActive(uint256 campaignId, bool active) external
```
- **Validasi**: `c.advertiser != address(0)` (`CampaignNotFound(campaignId)`), caller adalah `c.advertiser` atau `hasRole(ADMIN_ROLE, msg.sender)` (`UnauthorizedCaller(msg.sender)`).
- **Efek**: `c.active = active;` dan emit `CampaignStatusUpdated(campaignId, active)`.

### 4.5 Daftar Lengkap Events & Custom Errors `CampaignEscrow`

```solidity
// Events
event CampaignCreated(
    uint256 indexed campaignId,
    address indexed advertiser,
    bytes32 mediaHash,
    uint128 budget,
    uint64 pricePerPlay,
    uint64 endsAt
);
event CampaignStatusUpdated(uint256 indexed campaignId, bool active);
event Settled(
    uint256 indexed payoutId,
    uint256 indexed campaignId,
    address indexed device,
    address host,
    uint32 plays,
    uint128 hostAmount,
    uint128 feeAmount,
    bytes32 proofRoot,
    uint64 unlockAt
);
event Claimed(uint256 indexed payoutId, address indexed host, uint128 amount);
event DisputeFlagged(uint256 indexed payoutId, bytes32 evidenceHash);
event DisputeResolved(uint256 indexed payoutId, bool slashed, uint128 amount);
event RemainingWithdrawn(uint256 indexed campaignId, address indexed advertiser, uint128 amount);
event PlatformFeeWithdrawn(address indexed to, uint256 amount);

// Custom Errors
error ZeroAddress();
error InvalidDuration();
error InvalidMediaHash();
error InvalidBudgetOrPrice();
error InvalidEndsAt();
error ZeroPlays();
error InvalidProofRoot();
error ProofRootAlreadyUsed(bytes32 proofRoot);
error CampaignNotFound(uint256 campaignId);
error SettlementGracePeriodExpired(uint256 campaignId);
error InsufficientCampaignBudget(uint256 campaignId);
error DeviceNotActive(address device);
error EmptyPayoutList();
error PayoutNotFound(uint256 payoutId);
error NotPayoutHost(uint256 payoutId, address caller);
error PayoutAlreadyFinalized(uint256 payoutId);
error PayoutIsDisputed(uint256 payoutId);
error PayoutNotDisputed(uint256 payoutId);
error PayoutStillLocked(uint256 payoutId, uint64 unlockAt);
error ChallengeWindowExpired(uint256 payoutId);
error InvalidEvidenceHash();
error NotCampaignAdvertiser(uint256 campaignId, address caller);
error GracePeriodNotElapsed(uint256 campaignId, uint64 withdrawableAt);
error NothingToWithdraw(uint256 campaignId);
error UnauthorizedCaller(address caller);
```

---

## 5. Spesifikasi `proofRoot` (Merkle Root Leaf Format)

`proofRoot` yang dicatat di `CampaignEscrow.settle()` adalah Merkle Root dari kumpulan `PlayLog` valid untuk satu pasangan `(campaignId, device)` dalam satu batch settlement. Format ini 100% kompatibel dengan OpenZeppelin `MerkleProof.verify` (sorted-pair hashing).

### 5.1 Struktur Leaf (100% Sinkron dengan Backend Aggregator)

Setiap leaf merepresentasikan 1 `PlayLog` yang lolos verifikasi Backend (6 field ter-ABI-encode = 192 byte, berbeda panjang dari 64-byte internal node sehingga aman dari tabrakan node internal):

```solidity
bytes32 leaf = keccak256(
    abi.encode(
        uint256(campaignId),
        address(device),
        uint64(seq),
        uint64(playedAt),
        bytes32(mediaHash),
        bytes32(screenshotHash) // bytes32(0) jika tidak ada challenge screenshot
    )
);
```

Implementasi setara di Backend TypeScript (`viem`):
```ts
import { encodeAbiParameters, keccak256, parseAbiParameters } from 'viem';

const LEAF_ABI = parseAbiParameters(
  'uint256 campaignId, address device, uint64 seq, uint64 playedAt, bytes32 mediaHash, bytes32 screenshotHash'
);

export function computePlayLogLeaf(log: {
  campaignId: bigint;
  device: `0x${string}`;
  seq: bigint;
  playedAt: bigint;
  mediaHash: `0x${string}`;
  screenshotHash: `0x${string}`;
}): `0x${string}` {
  return keccak256(
    encodeAbiParameters(LEAF_ABI, [
      log.campaignId,
      log.device,
      log.seq,
      log.playedAt,
      log.mediaHash,
      log.screenshotHash,
    ])
  );
}
```

### 5.2 Aturan Pengurutan & Pembangunan Tree
1. **Urutan Leaf**: Sebelum membangun tree, Backend wajib mengurutkan semua log dalam batch secara ascending berdasarkan `seq` (`uint64`).
2. **Sorted Pair Hashing**: Setiap parent node dihitung dari pasangan `(a, b)` yang diurutkan secara leksikografis byte:
   - Jika `a <= b`: `keccak256(concat(a, b))`
   - Jika `a > b`: `keccak256(concat(b, a))`
3. **Jumlah Leaf Ganjil / Tunggal**:
   - Jika `plays == 1`: `proofRoot = leaves[0]`.
   - Jika jumlah node di suatu level ganjil: node terakhir dipromosikan langsung naik ke level berikutnya tanpa duplikasi.
4. **Anti-Replay**: Karena `seq` bersifat monoton naik per `device` dan `campaignId` ikut di-hash, setiap batch settlement menghasilkan `proofRoot` yang unik. Contract menolak `proofRoot` yang pernah dipakai lewat `usedRoots[proofRoot]`.

---

## 6. Keamanan & Edge Cases

| Ancaman / Edge Case | Mitigasi di Smart Contract |
|---|---|
| **Reentrancy saat transfer ERC-20** | Modifier `nonReentrant` (`ReentrancyGuard`) pada `createCampaign`, `claim`, `withdrawRemaining`, `withdrawPlatformFee`, ditambah pola Checks-Effects-Interactions (state diubah sebelum `safeTransfer`). |
| **Non-standard ERC-20 return value** | Semua transfer menggunakan `SafeERC20` (`safeTransfer` & `safeTransferFrom`). |
| **Pembulatan Integer / Dust Loss** | `hostAmount = (gross * 8000) / 10000`, lalu `feeAmount = gross - hostAmount`. Total `hostAmount + feeAmount == gross` selalu eksak tanpa sisa wei yang terkunci. |
| **Zero-Address Attacks** | Pengecekan `!= address(0)` wajib di semua constructor, `faucet()`, `registerDevice()`, dan `withdrawPlatformFee()`. |
| **Re-Registration / Hijack STB** | Guard `if (devices[device].host != address(0)) revert DeviceAlreadyRegistered(device)`. Signature pairing juga mengikat `msg.sender`, `block.chainid`, dan `address(this)` sehingga tidak bisa di-replay oleh pihak lain atau di chain lain. |
| **Front-Running `withdrawRemaining` atas Settlement Akhir** | `withdrawRemaining()` baru bisa dipanggil setelah `block.timestamp >= endsAt + SETTLE_GRACE_PERIOD`, memberi jendela aman bagi Aggregator untuk menyelesaikan batch log terakhir sebelum pengiklan menarik sisa anggaran. |
| **Duplikat `payoutId` di `claim(payoutIds)`** | `p.claimed = true` diset pada iterasi pertama di dalam loop; jika `payoutId` yang sama muncul lagi di array, iterasi berikutnya langsung revert `PayoutAlreadyFinalized`. |
| **Budget Tersisa < `plays * pricePerPlay`** | `settle()` melakukan cap otomatis `gross = c.budget` agar sisa dana terakhir tetap dapat diselesaikan tanpa revert. |
| **Dispute Setelah `unlockAt`** | `flagDispute()` memaksa `block.timestamp < p.unlockAt`. Setelah `unlockAt` terlewati, hak klaim host bersifat final secara optimistik. |
| **Catatan Fee pada Kasus Slash (MVP)** | Pada `resolveDispute(id, true)`, `p.amount` (80%) dikembalikan ke `c.budget`. Porsi fee 20% tetap berada di `accumulatedPlatformFee` pada MVP untuk menjaga struktur 6-field `PendingPayout` tetap ringkas; di versi produksi dapat ditambahkan tracking `feeAmount` per payout agar 100% gross kembali ke pengiklan. |

---

## 7. Deployment Script, Output Konfigurasi, & Checklist Unit Test

### 7.1 Struktur Direktori `contracts/`

```text
contracts/
├── foundry.toml
├── src/
│   ├── MockUSDC.sol
│   ├── DeviceRegistry.sol
│   └── CampaignEscrow.sol
├── script/
│   └── Deploy.s.sol
├── test/
│   ├── MockUSDC.t.sol
│   ├── DeviceRegistry.t.sol
│   └── CampaignEscrow.t.sol
└── deployments.json
```

### 7.2 Environment Variables & `script/Deploy.s.sol`

Environment variables wajib di `contracts/.env`:
```env
BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
DEPLOYER_PRIVATE_KEY=0x...
ADMIN_ADDRESS=0x...
AGGREGATOR_ADDRESS=0x...
CHALLENGE_WINDOW=30
SETTLE_GRACE_PERIOD=60
BASESCAN_API_KEY=...
```

Urutan eksekusi `script/Deploy.s.sol`:
1. Baca env (`ADMIN_ADDRESS`, `AGGREGATOR_ADDRESS`, `CHALLENGE_WINDOW` default `30`, `SETTLE_GRACE_PERIOD` default `60`).
2. `vm.startBroadcast(deployerPrivateKey)`:
   - Deploy `MockUSDC`.
   - Deploy `DeviceRegistry(adminAddress)`.
   - Deploy `CampaignEscrow(address(usdc), address(registry), adminAddress, aggregatorAddress, challengeWindow, settleGracePeriod)`.
3. `vm.stopBroadcast()`.
4. Serialisasi alamat & parameter ke `contracts/deployments.json` menggunakan `vm.writeJson` (wajib tambahkan `fs_permissions = [{ access = "read-write", path = "./deployments.json" }]` di `foundry.toml`).

Perintah deploy & verifikasi:
```bash
forge script script/Deploy.s.sol:DeployScript \
  --rpc-url $BASE_SEPOLIA_RPC_URL \
  --broadcast \
  --verify \
  --etherscan-api-key $BASESCAN_API_KEY
```

### 7.3 Format Output `contracts/deployments.json`

File ini dibaca langsung oleh Backend dan Web Dashboard sebagai sumber tunggal alamat contract:

```json
{
  "chainId": 84532,
  "network": "base-sepolia",
  "deployedAt": "2026-04-01T00:00:00Z",
  "params": {
    "challengeWindowSec": 30,
    "settleGracePeriodSec": 60,
    "hostBps": 8000,
    "feeBps": 2000
  },
  "contracts": {
    "MockUSDC": "0x0000000000000000000000000000000000000000",
    "DeviceRegistry": "0x0000000000000000000000000000000000000000",
    "CampaignEscrow": "0x0000000000000000000000000000000000000000"
  },
  "roles": {
    "admin": "0x0000000000000000000000000000000000000000",
    "aggregator": "0x0000000000000000000000000000000000000000"
  }
}
```

### 7.4 Checklist Unit Test Foundry (Minimal 15 Test Case Wajib)

Seluruh test dijalankan via `forge test -vvv` dan wajib lulus 100% sebelum deployment testnet:

| No | File Test | Nama Test Case | Skenario yang Diverifikasi |
|---|---|---|---|
| 1 | `MockUSDC.t.sol` | `test_FaucetMintsSixDecimals` | `decimals() == 6`, `faucet()` mencetak saldo tepat dan emit `FaucetMinted`. |
| 2 | `MockUSDC.t.sol` | `test_RevertWhen_FaucetExceedsCapOrZero` | Revert `ZeroAddress`, `InvalidAmount`, dan `FaucetCapExceeded`. |
| 3 | `DeviceRegistry.t.sol` | `test_RegisterDevice_MatchesAndroidEip191` | Signature EIP-191 dari `keccak256(abi.encodePacked(host, block.chainid, address(registry)))` sukses mendaftarkan device, `hostOf` & `isDeviceActive` valid. |
| 4 | `DeviceRegistry.t.sol` | `test_RevertWhen_RegisterAlreadyRegistered` | Registrasi ulang device yang sama oleh host lain revert `DeviceAlreadyRegistered` (anti-overwrite). |
| 5 | `DeviceRegistry.t.sol` | `test_RevertWhen_RegisterWrongHostOrChainId` | Signature yang dibuat untuk host lain atau chainId salah revert `InvalidSignature` (anti front-running & replay). |
| 6 | `DeviceRegistry.t.sol` | `test_SetActive_HostAndAdminOnly` | Host pemilik & `ADMIN_ROLE` dapat menonaktifkan/mengaktifkan device; caller acak revert `UnauthorizedCaller`. |
| 7 | `CampaignEscrow.t.sol` | `test_CreateCampaign_LocksEscrow` | Transfer USDC dari advertiser ke escrow berhasil, ID increment, event `CampaignCreated` cocok. |
| 8 | `CampaignEscrow.t.sol` | `test_Settle_Splits80_20_AndCreatesPendingPayout` | `AGGREGATOR_ROLE` memanggil `settle()`, budget berkurang, 80% masuk `PendingPayout` dengan `unlockAt = now + CHALLENGE_WINDOW`, 20% masuk `accumulatedPlatformFee`. |
| 9 | `CampaignEscrow.t.sol` | `test_RevertWhen_SettleReplayProofRoot` | Pemanggilan `settle()` kedua dengan `proofRoot` sama revert `ProofRootAlreadyUsed`. |
| 10 | `CampaignEscrow.t.sol` | `test_Settle_CapsToRemainingBudget` | Jika `plays * pricePerPlay > budget`, `gross` di-cap ke sisa `budget` tanpa revert dan `budget` menjadi `0`. |
| 11 | `CampaignEscrow.t.sol` | `test_RevertWhen_SettleNonAggregatorOrInactiveDevice` | Non-aggregator revert `AccessControlUnauthorizedAccount`; device tidak aktif revert `DeviceNotActive`. |
| 12 | `CampaignEscrow.t.sol` | `test_Claim_BatchAfterUnlockAt` | `claim([id1, id2])` sebelum `unlockAt` revert `PayoutStillLocked`; setelah `vm.warp(unlockAt)` sukses transfer gabungan 1x dan revert jika diklaim ulang atau ada duplikat ID di array. |
| 13 | `CampaignEscrow.t.sol` | `test_Dispute_SlashRefundsCampaignBudget` | `flagDispute()` membekukan payout (`claim()` revert `PayoutIsDisputed`); `resolveDispute(id, true)` mengembalikan `amount` ke `campaign.budget` dan menutup payout permanen. |
| 14 | `CampaignEscrow.t.sol` | `test_Dispute_RejectUnlocksPayout` | `resolveDispute(id, false)` membuka kembali payout sehingga host bisa `claim()` setelah `unlockAt`. |
| 15 | `CampaignEscrow.t.sol` | `test_WithdrawRemaining_EnforcesGracePeriod` | `withdrawRemaining()` sebelum `endsAt + SETTLE_GRACE_PERIOD` revert `GracePeriodNotElapsed`; setelah grace period sukses mengembalikan sisa budget ke advertiser. |
| 16 | `CampaignEscrow.t.sol` | `test_WithdrawPlatformFee_DefaultAdminOnly` | `DEFAULT_ADMIN_ROLE` dapat menarik `accumulatedPlatformFee`; caller lain revert. |
