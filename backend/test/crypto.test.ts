// DoD #1 (PRD Backend §7.4): vektor ditandatangani oleh kode Kotlin asli
// (android/.../crypto/Eip712Signer.kt + KeyManager.signHashWithPrivateKey, dikompilasi apa adanya)
// wajib lolos viem.verifyTypedData / verifyMessage; ubah 1 field -> wajib false.
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { verifyPlayLogSignature, type RawPlayLogPayload } from '../src/verify/eip712.js';
import { verifyPairingSignature } from '../src/verify/pairing.js';
import v from './fixtures/kotlin-vectors.json' with { type: 'json' };

const payload = v.payload as RawPlayLogPayload;
const registry = v.registry as Address;
const ZERO_ADDR = '0x0000000000000000000000000000000000000000';

describe('Kotlin Eip712Signer -> viem (PlayLog EIP-712)', () => {
  it('signature Kotlin (verifyingContract = DeviceRegistry) valid', async () => {
    expect(await verifyPlayLogSignature(payload, v.playLogSigRegistry as Hex, 84532, registry)).toBe(true);
  });

  it('signature Kotlin default APK (verifyingContract = 0x0) valid hanya untuk domain 0x0', async () => {
    expect(await verifyPlayLogSignature(payload, v.playLogSigZeroRegistry as Hex, 84532, ZERO_ADDR)).toBe(true);
    expect(await verifyPlayLogSignature(payload, v.playLogSigZeroRegistry as Hex, 84532, registry)).toBe(false);
  });

  it('ubah 1 field -> false (INVALID_SIGNATURE)', async () => {
    const sig = v.playLogSigRegistry as Hex;
    expect(await verifyPlayLogSignature({ ...payload, seq: Number(payload.seq) + 1 }, sig, 84532, registry)).toBe(false);
    expect(await verifyPlayLogSignature({ ...payload, hdmiConnected: false }, sig, 84532, registry)).toBe(false);
    expect(await verifyPlayLogSignature(payload, sig, 1, registry)).toBe(false);
  });

  it('signature rusak -> false, tidak throw', async () => {
    expect(await verifyPlayLogSignature(payload, '0x1234' as Hex, 84532, registry)).toBe(false);
  });
});

describe('Kotlin signPairing -> viem (EIP-191)', () => {
  const base = { device: v.device as Address, chainId: 84532, registryAddress: registry, signature: v.pairingSig as Hex };

  it('valid untuk host, chainId, registry yang sama', async () => {
    expect(await verifyPairingSignature({ ...base, hostAddress: v.host as Address })).toBe(true);
  });

  it('host lain / chainId lain -> false (anti front-running & replay)', async () => {
    expect(await verifyPairingSignature({ ...base, hostAddress: '0x000000000000000000000000000000000000dEaD' })).toBe(false);
    expect(await verifyPairingSignature({ ...base, hostAddress: v.host as Address, chainId: 1 })).toBe(false);
  });
});
