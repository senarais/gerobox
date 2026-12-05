import { encodePacked, keccak256, verifyMessage, type Address, type Hex } from 'viem';

// Cocok 100% dengan Eip712Signer.hashPairingMessage() & DeviceRegistry.registerDevice() (PRD Backend §4.2).
export async function verifyPairingSignature(params: {
  device: Address;
  hostAddress: Address;
  chainId: number;
  registryAddress: Address;
  signature: Hex;
}): Promise<boolean> {
  const innerHash = keccak256(
    encodePacked(['address', 'uint256', 'address'], [params.hostAddress, BigInt(params.chainId), params.registryAddress]),
  );
  try {
    // verifyMessage({ message: { raw } }) otomatis menambahkan prefix "\x19Ethereum Signed Message:\n32"
    return await verifyMessage({ address: params.device, message: { raw: innerHash }, signature: params.signature });
  } catch {
    return false;
  }
}
