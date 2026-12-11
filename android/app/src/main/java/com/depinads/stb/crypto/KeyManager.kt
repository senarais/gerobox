package com.depinads.stb.crypto

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.bouncycastle.asn1.x9.X9ECParameters
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.ec.CustomNamedCurves
import org.bouncycastle.crypto.params.ECDomainParameters
import org.bouncycastle.crypto.params.ECPrivateKeyParameters
import org.bouncycastle.crypto.signers.ECDSASigner
import org.bouncycastle.crypto.signers.HMacDSAKCalculator
import org.bouncycastle.jcajce.provider.digest.Keccak
import org.bouncycastle.math.ec.ECAlgorithms
import org.bouncycastle.math.ec.ECPoint
import org.bouncycastle.math.ec.FixedPointCombMultiplier
import org.bouncycastle.math.ec.custom.sec.SecP256K1Curve
import java.io.File
import java.math.BigInteger
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class KeyManager(context: Context) {
    private val appContext = context.applicationContext
    private val keyFile = File(appContext.filesDir, KEY_FILE_NAME)

    private var cachedPrivateKeyInt: BigInteger? = null
    private var cachedDeviceAddress: String? = null

    val deviceAddress: String
        @Synchronized get() {
            cachedDeviceAddress?.let { return it }
            val addr = deriveAddress(getOrLoadPrivateKeyInt())
            cachedDeviceAddress = addr
            return addr
        }

    @Synchronized
    fun signHash(hash32: ByteArray): ByteArray {
        require(hash32.size == 32) { "hash32 must be 32 bytes, got ${hash32.size}" }
        return signHashWithPrivateKey(getOrLoadPrivateKeyInt(), hash32)
    }

    @Synchronized
    fun resetKey(): String {
        keyFile.delete()
        File(appContext.filesDir, "$KEY_FILE_NAME.tmp").delete()
        cachedPrivateKeyInt = null
        cachedDeviceAddress = null
        return deviceAddress
    }

    @Synchronized
    private fun getOrLoadPrivateKeyInt(): BigInteger {
        cachedPrivateKeyInt?.let { return it }
        val keyInt = BigInteger(1, loadOrCreatePrivateKey())
        cachedPrivateKeyInt = keyInt
        return keyInt
    }

    @Synchronized
    private fun loadOrCreatePrivateKey(): ByteArray {
        if (keyFile.exists()) {
            val raw = keyFile.readBytes()
            if (raw.size > GCM_IV_LENGTH) {
                val iv = raw.copyOfRange(0, GCM_IV_LENGTH)
                val ciphertext = raw.copyOfRange(GCM_IV_LENGTH, raw.size)
                val plain = decrypt(iv, ciphertext)
                if (plain.size == 32) return plain
            }
        }
        val key = generateSecp256k1Key()
        val (iv, ciphertext) = encrypt(key)
        val tmp = File(appContext.filesDir, "$KEY_FILE_NAME.tmp")
        tmp.writeBytes(iv + ciphertext)
        if (!tmp.renameTo(keyFile)) {
            keyFile.writeBytes(iv + ciphertext)
            tmp.delete()
        }
        return key
    }

    private fun generateSecp256k1Key(): ByteArray {
        val random = SecureRandom()
        val candidate = ByteArray(32)
        while (true) {
            random.nextBytes(candidate)
            val d = BigInteger(1, candidate)
            if (d >= BigInteger.ONE && d < CURVE.n) {
                return candidate
            }
        }
    }

    private fun getOrCreateMasterKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getKey(KEYSTORE_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encrypt(plaintext: ByteArray): Pair<ByteArray, ByteArray> {
        val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateMasterKey())
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plaintext)
        return iv to ciphertext
    }

    private fun decrypt(iv: ByteArray, ciphertext: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateMasterKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher.doFinal(ciphertext)
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEYSTORE_ALIAS = "depinads_stb_master_key"
        private const val KEY_FILE_NAME = "device_key.enc"
        private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_LENGTH = 12
        private const val GCM_TAG_BITS = 128

        private val CURVE_PARAMS: X9ECParameters = CustomNamedCurves.getByName("secp256k1")
        private val CURVE: ECDomainParameters = ECDomainParameters(
            CURVE_PARAMS.curve,
            CURVE_PARAMS.g,
            CURVE_PARAMS.n,
            CURVE_PARAMS.h
        )
        private val HALF_CURVE_ORDER: BigInteger = CURVE.n.shiftRight(1)

        internal fun derivePublicKeyPoint(privateKey: BigInteger): ECPoint {
            val d = if (privateKey.bitLength() > CURVE.n.bitLength()) {
                privateKey.mod(CURVE.n)
            } else {
                privateKey
            }
            return FixedPointCombMultiplier().multiply(CURVE.g, d).normalize()
        }

        internal fun deriveAddress(privateKey: BigInteger): String {
            val pubUncompressed = derivePublicKeyPoint(privateKey).getEncoded(false)
            val pubNoPrefix = pubUncompressed.copyOfRange(1, 65)
            val digest = Keccak.Digest256().digest(pubNoPrefix)
            val addrBytes = digest.copyOfRange(12, 32)
            return "0x" + addrBytes.joinToString("") { "%02x".format(it) }
        }

        internal fun signHashWithPrivateKey(privateKey: BigInteger, hash32: ByteArray): ByteArray {
            require(hash32.size == 32) { "hash32 must be 32 bytes" }
            val signer = ECDSASigner(HMacDSAKCalculator(SHA256Digest()))
            signer.init(true, ECPrivateKeyParameters(privateKey, CURVE))
            val sig = signer.generateSignature(hash32)
            val r = sig[0]
            val s = if (sig[1] > HALF_CURVE_ORDER) CURVE.n.subtract(sig[1]) else sig[1]

            val expectedPub = derivePublicKeyPoint(privateKey)
            var recId = -1
            for (i in 0..3) {
                val recovered = recoverPublicKey(i, r, s, hash32)
                if (recovered != null && recovered == expectedPub) {
                    recId = i
                    break
                }
            }
            check(recId != -1) { "Failed to compute ECDSA recovery id" }

            val out = ByteArray(65)
            System.arraycopy(toUnsignedBytes32(r), 0, out, 0, 32)
            System.arraycopy(toUnsignedBytes32(s), 0, out, 32, 32)
            out[64] = (27 + recId).toByte()
            return out
        }

        private fun recoverPublicKey(recId: Int, r: BigInteger, s: BigInteger, messageHash: ByteArray): ECPoint? {
            val n = CURVE.n
            val i = BigInteger.valueOf(recId.toLong() / 2L)
            val x = r.add(i.multiply(n))
            val prime = SecP256K1Curve.q
            if (x >= prime) return null

            val compEnc = ByteArray(33)
            compEnc[0] = if ((recId and 1) == 1) 0x03 else 0x02
            System.arraycopy(toUnsignedBytes32(x), 0, compEnc, 1, 32)
            val rPoint = try {
                CURVE.curve.decodePoint(compEnc)
            } catch (_: IllegalArgumentException) {
                return null
            }
            if (!rPoint.multiply(n).isInfinity) return null

            val e = BigInteger(1, messageHash)
            val eInv = BigInteger.ZERO.subtract(e).mod(n)
            val rInv = r.modInverse(n)
            val srInv = rInv.multiply(s).mod(n)
            val eInvrInv = rInv.multiply(eInv).mod(n)
            val q = ECAlgorithms.sumOfTwoMultiplies(CURVE.g, eInvrInv, rPoint, srInv)
            return q.normalize()
        }

        private fun toUnsignedBytes32(value: BigInteger): ByteArray {
            val bytes = value.toByteArray()
            val out = ByteArray(32)
            when {
                bytes.size == 32 -> System.arraycopy(bytes, 0, out, 0, 32)
                bytes.size == 33 && bytes[0] == 0.toByte() -> System.arraycopy(bytes, 1, out, 0, 32)
                bytes.size < 32 -> System.arraycopy(bytes, 0, out, 32 - bytes.size, bytes.size)
                else -> throw IllegalArgumentException("BigInteger exceeds 32 bytes")
            }
            return out
        }
    }
}
