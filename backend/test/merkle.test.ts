import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, keccak256, type Hex } from 'viem';
import { buildMerkleRoot, hashPairSorted, hashPlayLogLeaf } from '../src/aggregator/merkle.js';

const device = '0x1234567890AbcdEF1234567890aBcdef12345678';
const media = '0x4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce';
const ZERO = `0x${'0'.repeat(64)}` as Hex;
const leaves = [0, 1, 2].map((i) =>
  hashPlayLogLeaf({
    campaignId: 1n,
    device,
    seq: 41n + BigInt(i),
    playedAt: 1764917120n + 20n * BigInt(i),
    mediaHash: media,
    screenshotHash: ZERO,
  }),
);

describe('merkle proofRoot', () => {
  it('leaf = keccak256(abi.encode(uint256,address,uint64,uint64,bytes32,bytes32))', () => {
    const manual = keccak256(
      encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'bytes32' }],
        [1n, device, 41n, 1764917120n, media, ZERO],
      ),
    );
    expect(leaves[0]).toBe(manual);
  });

  it('1 leaf -> root = leaf; ganjil -> node terakhir dipromosikan', () => {
    expect(buildMerkleRoot([leaves[0]])).toBe(leaves[0]);
    expect(buildMerkleRoot(leaves)).toBe(hashPairSorted(hashPairSorted(leaves[0], leaves[1]), leaves[2]));
    expect(() => buildMerkleRoot([])).toThrow();
  });

  it('sorted pair simetris', () => {
    expect(hashPairSorted(leaves[0], leaves[1])).toBe(hashPairSorted(leaves[1], leaves[0]));
  });

  // Vektor ini sudah diverifikasi terhadap OpenZeppelin MerkleProof.verify di Foundry;
  // pakai nilai yang sama bila menambah cross-check di contracts/test.
  it('vektor silang Solidity', () => {
    expect(leaves[0]).toBe('0x9eabc8fad9228245733aab66d1de7bfb916ab687add3eab9c7034c2b25519c15');
    expect(buildMerkleRoot(leaves)).toMatchInlineSnapshot(`"0x5e205c59b4ccf0786bef56949583db2c0783201b37f8599d99059c4ffd864297"`);
  });
});
