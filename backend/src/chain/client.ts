import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { env } from '../config/env.js';
import CampaignEscrowJson from './abis/CampaignEscrow.json' with { type: 'json' };
import DeviceRegistryJson from './abis/DeviceRegistry.json' with { type: 'json' };
import MockUSDCJson from './abis/MockUSDC.json' with { type: 'json' };

export const DeviceRegistryAbi = DeviceRegistryJson as Abi;
export const CampaignEscrowAbi = CampaignEscrowJson as Abi;
export const MockUSDCAbi = MockUSDCJson as Abi;

const chain =
  env.CHAIN_ID === baseSepolia.id
    ? baseSepolia
    : defineChain({
        id: env.CHAIN_ID,
        name: `chain-${env.CHAIN_ID}`,
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: { default: { http: [env.RPC_URL] } },
      });

const transport = http(env.RPC_URL);
export const publicClient = createPublicClient({ chain, transport });
export const aggregatorAccount = privateKeyToAccount(env.AGGREGATOR_PRIVATE_KEY);
export const walletClient = createWalletClient({ chain, transport, account: aggregatorAccount });

export const registry = { address: env.DEVICE_REGISTRY_ADDRESS, abi: DeviceRegistryAbi } as const;
export const escrow = { address: env.CAMPAIGN_ESCROW_ADDRESS, abi: CampaignEscrowAbi } as const;

/** Tuple `CampaignEscrow.campaigns(id)`. */
export interface OnchainCampaign {
  advertiser: Address;
  mediaHash: Hex;
  budget: bigint;
  pricePerPlay: bigint;
  endsAt: bigint;
  active: boolean;
}

export async function readCampaign(id: bigint): Promise<OnchainCampaign> {
  const [advertiser, mediaHash, budget, pricePerPlay, endsAt, active] = (await publicClient.readContract({
    ...escrow,
    functionName: 'campaigns',
    args: [id],
  })) as [Address, Hex, bigint, bigint, bigint, boolean];
  return { advertiser, mediaHash, budget, pricePerPlay, endsAt, active };
}

/** Tuple `CampaignEscrow.payouts(id)`. */
export async function readPayout(id: bigint) {
  const [host, campaignId, amount, unlockAt, disputed, claimed] = (await publicClient.readContract({
    ...escrow,
    functionName: 'payouts',
    args: [id],
  })) as [Address, bigint, bigint, bigint, boolean, boolean];
  return { host, campaignId, amount, unlockAt, disputed, claimed };
}

export async function isDeviceActiveOnchain(device: Address): Promise<boolean> {
  return (await publicClient.readContract({ ...registry, functionName: 'isDeviceActive', args: [device] })) as boolean;
}

export async function readDeviceOnchain(device: Address) {
  const [host, active, registeredAt] = (await publicClient.readContract({
    ...registry,
    functionName: 'devices',
    args: [device],
  })) as [Address, boolean, bigint];
  return { host, active, registeredAt };
}
