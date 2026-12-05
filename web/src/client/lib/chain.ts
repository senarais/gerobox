import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  http,
  type Abi,
  type Address,
  type EIP1193Provider,
  type Hex,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import CampaignEscrowAbi from '@/server/chain/abis/CampaignEscrow.json';
import DeviceRegistryAbi from '@/server/chain/abis/DeviceRegistry.json';
import MockUSDCAbi from '@/server/chain/abis/MockUSDC.json';

// NEXT_PUBLIC_* di-inline saat build (alamat kontrak & RPC publik; bukan rahasia).
export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 84532);
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? 'https://sepolia.base.org';
export const EXPLORER = process.env.NEXT_PUBLIC_EXPLORER_URL ?? '';
export const DEMO_MODE = (process.env.NEXT_PUBLIC_DEMO_MODE ?? 'false') === 'true';

export const contracts = {
  usdc: { address: process.env.NEXT_PUBLIC_MOCK_USDC_ADDRESS as Address, abi: MockUSDCAbi as Abi },
  registry: { address: process.env.NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS as Address, abi: DeviceRegistryAbi as Abi },
  escrow: { address: process.env.NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS as Address, abi: CampaignEscrowAbi as Abi },
};

export const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_ID === 84532 ? 'Base Sepolia' : `Chain ${CHAIN_ID}`,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

export interface Wallet {
  address: Address; // lowercase
  client: WalletClient;
  kind: 'injected' | 'dev';
}

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export async function connectInjected(): Promise<Wallet> {
  if (!window.ethereum) throw new Error('Wallet browser (MetaMask dll) tidak ditemukan. Pakai Dev Wallet untuk lokal.');
  const probe = createWalletClient({ chain, transport: custom(window.ethereum) });
  const [account] = await probe.requestAddresses();
  try {
    await probe.switchChain({ id: CHAIN_ID });
  } catch {
    await probe.addChain({ chain });
    await probe.switchChain({ id: CHAIN_ID });
  }
  return {
    address: account.toLowerCase() as Address,
    client: createWalletClient({ account, chain, transport: custom(window.ethereum) }),
    kind: 'injected',
  };
}

/** Dev wallet: private key lokal (mis. akun Anvil). Hanya untuk testnet/demo. */
export function connectDev(pk: Hex): Wallet {
  const account = privateKeyToAccount(pk);
  return {
    address: account.address.toLowerCase() as Address,
    client: createWalletClient({ account, chain, transport: http(RPC_URL) }),
    kind: 'dev',
  };
}

type Target = { address: Address; abi: Abi };

export async function read<T>(t: Target, functionName: string, args: unknown[] = []): Promise<T> {
  return (await publicClient.readContract({ ...t, functionName, args })) as T;
}

/** simulate -> write -> tunggu receipt. Revert terbaca sebagai nama custom error kontrak. */
export async function write(w: Wallet, t: Target, functionName: string, args: unknown[], onSent?: (hash: Hex) => void) {
  const account = w.client.account!;
  const { request } = await publicClient.simulateContract({ ...t, functionName, args, account });
  const hash = await w.client.writeContract({ ...request, account, chain });
  onSent?.(hash);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaksi gagal: ${hash}`);
  return { hash, receipt };
}

const FRIENDLY: Record<string, string> = {
  DeviceAlreadyRegistered: 'Box ini sudah terdaftar ke host lain.',
  InvalidSignature: 'Signature STB tidak cocok dengan wallet host / chain / registry.',
  PayoutStillLocked: 'Payout masih dalam challenge window.',
  PayoutIsDisputed: 'Payout sedang dalam dispute.',
  PayoutAlreadyFinalized: 'Payout sudah diklaim atau di-slash.',
  GracePeriodNotElapsed: 'Belum lewat endsAt + grace period.',
  NothingToWithdraw: 'Tidak ada sisa dana.',
  ChallengeWindowExpired: 'Challenge window sudah lewat, tidak bisa dispute.',
  UnauthorizedCaller: 'Wallet ini tidak berhak.',
  AccessControlUnauthorizedAccount: 'Wallet ini tidak punya role yang dibutuhkan.',
  ERC20InsufficientBalance: 'Saldo MockUSDC kurang.',
  ERC20InsufficientAllowance: 'Allowance MockUSDC kurang, approve dulu.',
};

export function errMsg(err: unknown): string {
  if (err instanceof BaseError) {
    const rev = err.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = rev?.data?.errorName;
    if (name) return FRIENDLY[name] ? `${FRIENDLY[name]} (${name})` : name;
    return err.shortMessage;
  }
  return err instanceof Error ? err.message : String(err);
}

export const txUrl = (hash?: string | null) => (EXPLORER && hash ? `${EXPLORER}/tx/${hash}` : null);
