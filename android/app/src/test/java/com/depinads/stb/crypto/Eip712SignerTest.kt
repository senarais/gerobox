package com.depinads.stb.crypto

import com.depinads.stb.network.PlayLogPayload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigInteger

class Eip712SignerTest {

    @Test
    fun derivesKnownAnvilAccount0AddressAndProducesCanonicalSignature() {
        // Hardhat/Anvil default account #0 private key -> 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
        val privHex = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
        val privKey = BigInteger(privHex, 16)
        assertEquals(
            "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            KeyManager.deriveAddress(privKey)
        )

        val payload = PlayLogPayload(
            campaignId = 1L,
            device = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
            mediaHash = Eip712Signer.keccak256Hex("media-1"),
            playedAt = 1765000000L,
            durationSec = 15,
            seq = 1L,
            hdmiConnected = true,
            edidHash = Eip712Signer.keccak256Hex("SAMSUNG|SAM|29108"),
            wifiBssidHash = Eip712Signer.keccak256Hex("6e:b7:00:00:00:01"),
            screenshotHash = Eip712Signer.ZERO_BYTES32,
        )

        val digest = Eip712Signer.hashPlayLogTypedData(payload)
        assertEquals(32, digest.size)

        val sig = KeyManager.signHashWithPrivateKey(privKey, digest)
        assertEquals(65, sig.size)
        val v = sig[64].toInt() and 0xFF
        assertTrue("v must be 27 or 28, got $v", v == 27 || v == 28)

        val pairingDigest = Eip712Signer.hashPairingMessage(
            hostAddress = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
            chainId = 84532L,
            registryAddress = Eip712Signer.DEFAULT_REGISTRY_ADDRESS,
        )
        assertEquals(32, pairingDigest.size)
    }
}
