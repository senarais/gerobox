import { verifyTypedData, type Address, type Hex } from 'viem';

// WAJIB identik byte-per-byte dengan android/.../crypto/Eip712Signer.kt (PRD Backend §4.1).
export const PLAY_LOG_DOMAIN = (chainId: number, verifyingContract: Address) =>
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
