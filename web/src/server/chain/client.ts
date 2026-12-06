import 'server-only';
import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { env } from '../env';
import CampaignEscrowJson from './abis/CampaignEscrow.json';
import DeviceRegistryJson from './abis/DeviceRegistry.json';

export const DeviceRegistryAbi = DeviceRegistryJson as Abi;
export const CampaignEscrowAbi = CampaignEscrowJson as Abi;

function build() {
  const e = env();
  const chainDef =
    e.CHAIN_ID === baseSepolia.id
      ? baseSepolia
      : defineChain({
          id: e.CHAIN_ID,
          name: `chain-${e.CHAIN_ID}`,
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          rpcUrls: { default: { http: [e.RPC_URL] } },
        });
  const transport = http(e.RPC_URL);
  const account = privateKeyToAccount(e.AGGREGATOR_PRIVATE_KEY);
  return {
    publicClient: createPublicClient({ chain: chainDef, transport }),
    walletClient: createWalletClient({ chain: chainDef, transport, account }),
    registry: { address: e.DEVICE_REGISTRY_ADDRESS, abi: DeviceRegistryAbi } as const,
    escrow: { address: e.CAMPAIGN_ESCROW_ADDRESS, abi: CampaignEscrowAbi } as const,
  };
}

let cached: ReturnType<typeof build> | undefined;
export function chain() {
  cached ??= build();
  return cached;
}

export interface OnchainCampaign {
  advertiser: Address;
  mediaHash: Hex;
  budget: bigint;
  pricePerPlay: bigint;
  endsAt: bigint;
  active: boolean;
}

/** Tuple `CampaignEscrow.campaigns(id)`. */
export async function readCampaign(id: bigint): Promise<OnchainCampaign> {
  const { publicClient, escrow } = chain();
  const [advertiser, mediaHash, budget, pricePerPlay, endsAt, active] = (await publicClient.readContract({
    ...escrow,
    functionName: 'campaigns',
    args: [id],
  })) as [Address, Hex, bigint, bigint, bigint, boolean];
  return { advertiser, mediaHash, budget, pricePerPlay, endsAt, active };
}

/** Tuple `CampaignEscrow.payouts(id)`. */
export async function readPayout(id: bigint) {
  const { publicClient, escrow } = chain();
  const [host, campaignId, amount, unlockAt, disputed, slashed] = (await publicClient.readContract({
    ...escrow,
    functionName: 'payouts',
    args: [id],
  })) as [Address, bigint, bigint, bigint, boolean, boolean];
  return { host, campaignId, amount, unlockAt, disputed, slashed };
}

/**
 * Operator (AGGREGATOR key) mengirim tx atas nama user: simulate -> write -> tunggu receipt.
 * User tidak pernah memegang wallet; semua write on-chain lewat fungsi ini.
 */
export async function operatorWrite(target: 'registry' | 'escrow', functionName: string, args: unknown[], onSent?: (hash: Hex) => Promise<void>) {
  const c = chain();
  const { request } = await c.publicClient.simulateContract({ ...c[target], account: c.walletClient.account, functionName, args });
  const hash = await c.walletClient.writeContract(request);
  await onSent?.(hash);
  const receipt = await c.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`tx ${functionName} revert: ${hash}`);
  return { hash, receipt };
}

export async function isDeviceActiveOnchain(device: Address): Promise<boolean> {
  const { publicClient, registry } = chain();
  return (await publicClient.readContract({ ...registry, functionName: 'isDeviceActive', args: [device] })) as boolean;
}

/** Tuple `DeviceRegistry.devices(device)`. */
export async function readDeviceOnchain(device: Address) {
  const { publicClient, registry } = chain();
  const [host, active, registeredAt] = (await publicClient.readContract({
    ...registry,
    functionName: 'devices',
    args: [device],
  })) as [Address, boolean, bigint];
  return { host, active, registeredAt };
}
