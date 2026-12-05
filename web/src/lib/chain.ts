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
import CampaignEscrowAbi from '../../../backend/src/chain/abis/CampaignEscrow.json';
import DeviceRegistryAbi from '../../../backend/src/chain/abis/DeviceRegistry.json';
import MockUSDCAbi from '../../../backend/src/chain/abis/MockUSDC.json';
// deployments.json = output lokal `forge script Deploy.s.sol` (tidak di-commit); opsional bila VITE_* diisi.
const depFiles = import.meta.glob<{ chainId?: number; contracts: Record<string, string> }>('../../../contracts/deployments.json', {
  eager: true,
  import: 'default',
});
const dep = Object.values(depFiles)[0] ?? { chainId: undefined, contracts: {} as Record<string, string> };

const e = import.meta.env;
export const CHAIN_ID = Number(e.VITE_CHAIN_ID ?? dep.chainId ?? 84532);
export const RPC_URL: string = e.VITE_RPC_URL ?? 'http://127.0.0.1:8545';
export const EXPLORER: string = e.VITE_EXPLORER_URL ?? '';
export const DEMO_MODE = (e.VITE_DEMO_MODE ?? 'true') === 'true';

export const contracts = {
  usdc: { address: (e.VITE_MOCK_USDC_ADDRESS ?? dep.contracts.MockUSDC) as Address, abi: MockUSDCAbi as Abi },
  registry: { address: (e.VITE_DEVICE_REGISTRY_ADDRESS ?? dep.contracts.DeviceRegistry) as Address, abi: DeviceRegistryAbi as Abi },
  escrow: { address: (e.VITE_CAMPAIGN_ESCROW_ADDRESS ?? dep.contracts.CampaignEscrow) as Address, abi: CampaignEscrowAbi as Abi },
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
