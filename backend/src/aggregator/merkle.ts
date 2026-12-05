import { concat, encodeAbiParameters, keccak256, type Address, type Hex } from 'viem';

// Format leaf & tree identik dengan PRD Backend §6.1 / PRD Smart Contracts §5 (OpenZeppelin MerkleProof, sorted-pair).
export interface SettlementLeafInput {
  campaignId: bigint;
  device: Address;
  seq: bigint;
  playedAt: bigint;
  mediaHash: Hex;
  screenshotHash: Hex;
}

export function hashPlayLogLeaf(leaf: SettlementLeafInput): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'address' },
        { type: 'uint64' },
        { type: 'uint64' },
        { type: 'bytes32' },
        { type: 'bytes32' },
      ],
      [leaf.campaignId, leaf.device, leaf.seq, leaf.playedAt, leaf.mediaHash, leaf.screenshotHash],
    ),
  );
}

export function hashPairSorted(a: Hex, b: Hex): Hex {
  return a.toLowerCase() <= b.toLowerCase() ? keccak256(concat([a, b])) : keccak256(concat([b, a]));
}

/** Leaves WAJIB sudah diurutkan `seq ASC` oleh pemanggil. */
export function buildMerkleRoot(leaves: Hex[]): Hex {
  if (leaves.length === 0) {
    throw new Error('Cannot build Merkle root from empty leaves');
  }
  let level = [...leaves];
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) {
        next.push(hashPairSorted(level[i], level[i + 1]));
      } else {
        next.push(level[i]); // promote odd node
      }
    }
    level = next;
  }
  return level[0];
}
