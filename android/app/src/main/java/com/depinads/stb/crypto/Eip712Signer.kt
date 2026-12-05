package com.depinads.stb.crypto

import com.depinads.stb.network.PlayLogPayload
import org.bouncycastle.jcajce.provider.digest.Keccak
import java.io.ByteArrayOutputStream
import java.math.BigInteger

class Eip712Signer(private val keyManager: KeyManager) {

    fun signPlayLog(
        payload: PlayLogPayload,
        chainId: Long = DEFAULT_CHAIN_ID,
        verifyingContract: String = DEFAULT_REGISTRY_ADDRESS,
    ): String {
        val digest = hashPlayLogTypedData(payload, chainId, verifyingContract)
        return "0x" + bytesToHex(keyManager.signHash(digest))
    }

    fun signPairing(
        hostAddress: String,
        chainId: Long = DEFAULT_CHAIN_ID,
        registryAddress: String = DEFAULT_REGISTRY_ADDRESS,
    ): String {
        val digest = hashPairingMessage(hostAddress, chainId, registryAddress)
        return "0x" + bytesToHex(keyManager.signHash(digest))
    }

    companion object {
        const val DEFAULT_CHAIN_ID: Long = 84532L
        const val DEFAULT_REGISTRY_ADDRESS: String = "0x0000000000000000000000000000000000000000"
        const val ZERO_BYTES32: String =
            "0x0000000000000000000000000000000000000000000000000000000000000000"

        private const val DOMAIN_TYPE =
            "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
        private const val PLAY_LOG_TYPE =
            "PlayLog(uint256 campaignId,address device,bytes32 mediaHash,uint64 playedAt,uint32 durationSec,uint64 seq,bool hdmiConnected,bytes32 edidHash,bytes32 wifiBssidHash,bytes32 screenshotHash)"

        private val DOMAIN_TYPEHASH: ByteArray = keccak256(DOMAIN_TYPE.toByteArray(Charsets.UTF_8))
        private val PLAY_LOG_TYPEHASH: ByteArray = keccak256(PLAY_LOG_TYPE.toByteArray(Charsets.UTF_8))
        private val NAME_HASH: ByteArray = keccak256("PlayLog".toByteArray(Charsets.UTF_8))
        private val VERSION_HASH: ByteArray = keccak256("1".toByteArray(Charsets.UTF_8))

        fun domainSeparator(
            chainId: Long = DEFAULT_CHAIN_ID,
            verifyingContract: String = DEFAULT_REGISTRY_ADDRESS,
        ): ByteArray {
            val out = ByteArrayOutputStream(32 * 5)
            out.write(DOMAIN_TYPEHASH)
            out.write(NAME_HASH)
            out.write(VERSION_HASH)
            out.write(encodeUint256(chainId))
            out.write(encodeAddress32(verifyingContract))
            return keccak256(out.toByteArray())
        }

        fun hashPlayLogStruct(payload: PlayLogPayload): ByteArray {
            val out = ByteArrayOutputStream(32 * 11)
            out.write(PLAY_LOG_TYPEHASH)
            out.write(encodeUint256(payload.campaignId))
            out.write(encodeAddress32(payload.device))
            out.write(encodeBytes32(payload.mediaHash))
            out.write(encodeUint256(payload.playedAt))
            out.write(encodeUint256(payload.durationSec.toLong()))
            out.write(encodeUint256(payload.seq))
            out.write(encodeBool(payload.hdmiConnected))
            out.write(encodeBytes32(payload.edidHash))
            out.write(encodeBytes32(payload.wifiBssidHash))
            out.write(encodeBytes32(payload.screenshotHash))
            return keccak256(out.toByteArray())
        }

        fun hashPlayLogTypedData(
            payload: PlayLogPayload,
            chainId: Long = DEFAULT_CHAIN_ID,
            verifyingContract: String = DEFAULT_REGISTRY_ADDRESS,
        ): ByteArray {
            val out = ByteArrayOutputStream(2 + 32 + 32)
            out.write(0x19)
            out.write(0x01)
            out.write(domainSeparator(chainId, verifyingContract))
            out.write(hashPlayLogStruct(payload))
            return keccak256(out.toByteArray())
        }

        fun hashPairingMessage(
            hostAddress: String,
            chainId: Long = DEFAULT_CHAIN_ID,
            registryAddress: String = DEFAULT_REGISTRY_ADDRESS,
        ): ByteArray {
            val packed = ByteArrayOutputStream(20 + 32 + 20)
            packed.write(decodeAddress20(hostAddress))
            packed.write(encodeUint256(chainId))
            packed.write(decodeAddress20(registryAddress))
            val innerHash = keccak256(packed.toByteArray())

            val prefix = "\u0019Ethereum Signed Message:\n32".toByteArray(Charsets.UTF_8)
            return keccak256(prefix + innerHash)
        }

        fun keccak256(data: ByteArray): ByteArray = Keccak.Digest256().digest(data)

        fun keccak256Hex(input: String): String =
            "0x" + bytesToHex(keccak256(input.toByteArray(Charsets.UTF_8)))

        fun bytesToHex(bytes: ByteArray): String =
            bytes.joinToString("") { "%02x".format(it) }

        fun hexToBytes(hex: String): ByteArray {
            val clean = hex.removePrefix("0x").removePrefix("0X")
            require(clean.length % 2 == 0) { "Invalid hex length: ${clean.length}" }
            return ByteArray(clean.length / 2) { i ->
                clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        }

        private fun encodeUint256(value: Long): ByteArray {
            require(value >= 0L) { "uint value must be non-negative: $value" }
            val bi = BigInteger.valueOf(value).toByteArray()
            val out = ByteArray(32)
            val srcPos = if (bi.size > 1 && bi[0] == 0.toByte()) 1 else 0
            val len = bi.size - srcPos
            System.arraycopy(bi, srcPos, out, 32 - len, len)
            return out
        }

        private fun encodeBool(value: Boolean): ByteArray {
            val out = ByteArray(32)
            out[31] = if (value) 1 else 0
            return out
        }

        private fun decodeAddress20(address: String): ByteArray {
            val bytes = hexToBytes(address.trim())
            require(bytes.size == 20) { "Address must be 20 bytes, got ${bytes.size}: $address" }
            return bytes
        }

        private fun encodeAddress32(address: String): ByteArray {
            val addr20 = decodeAddress20(address)
            val out = ByteArray(32)
            System.arraycopy(addr20, 0, out, 12, 20)
            return out
        }

        private fun encodeBytes32(hex: String): ByteArray {
            val trimmed = hex.trim()
            if (trimmed.isEmpty()) return ByteArray(32)
            val bytes = hexToBytes(trimmed)
            require(bytes.size == 32) { "bytes32 must be 32 bytes, got ${bytes.size}: $hex" }
            return bytes
        }
    }
}
