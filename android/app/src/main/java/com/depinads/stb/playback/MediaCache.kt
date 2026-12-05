package com.depinads.stb.playback

import android.content.Context
import android.util.Log
import com.depinads.stb.network.CampaignItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

class MediaCache(
    context: Context,
    private val client: OkHttpClient = defaultHttpClient(),
) {
    private val cacheDir: File = File(context.filesDir, "media_cache").apply {
        if (!exists()) mkdirs()
    }

    fun getLocalFile(mediaHash: String): File? {
        val cleanHash = normalizeHash(mediaHash)
        if (cleanHash.isEmpty()) return null
        val match = cacheDir.listFiles()?.firstOrNull { file ->
            file.isFile && !file.name.endsWith(".tmp") && file.nameWithoutExtension == cleanHash && file.length() > 0L
        }
        if (match != null) {
            match.setLastModified(System.currentTimeMillis())
        }
        return match
    }

    fun cacheSizeBytes(): Long {
        return cacheDir.listFiles()
            ?.filter { it.isFile && !it.name.endsWith(".tmp") }
            ?.sumOf { it.length() } ?: 0L
    }

    fun deleteCorrupt(mediaHash: String) {
        val cleanHash = normalizeHash(mediaHash)
        if (cleanHash.isEmpty()) return
        cacheDir.listFiles()
            ?.filter { it.isFile && it.nameWithoutExtension == cleanHash }
            ?.forEach { it.delete() }
    }

    suspend fun ensureCached(campaign: CampaignItem): File? = withContext(Dispatchers.IO) {
        val cleanHash = normalizeHash(campaign.mediaHash)
        val cacheKey = cleanHash.ifEmpty { "campaign_${campaign.id}" }

        getLocalFile(cacheKey)?.let { return@withContext it }

        val urls = buildCandidateUrls(campaign.mediaUrl)
        if (urls.isEmpty()) return@withContext null

        val ext = guessExtension(campaign.mediaUrl, campaign.mediaType)
        val targetFile = File(cacheDir, "$cacheKey.$ext")
        val tmpFile = File(cacheDir, "$cacheKey.$ext.tmp")
        val shouldVerify = shouldVerifyHash(cleanHash)

        for (url in urls) {
            val ok = downloadAndVerify(url, tmpFile, if (shouldVerify) cleanHash else null)
            if (ok) {
                if (targetFile.exists()) targetFile.delete()
                if (tmpFile.renameTo(targetFile)) {
                    targetFile.setLastModified(System.currentTimeMillis())
                    return@withContext targetFile
                } else {
                    tmpFile.delete()
                }
            } else {
                tmpFile.delete()
            }
        }
        null
    }

    suspend fun syncPlaylist(campaigns: List<CampaignItem>): Int = withContext(Dispatchers.IO) {
        var readyCount = 0
        val activeKeys = HashSet<String>()
        for (c in campaigns) {
            val key = normalizeHash(c.mediaHash).ifEmpty { "campaign_${c.id}" }
            activeKeys.add(key)
            if (ensureCached(c) != null) {
                readyCount++
            }
        }
        evictLru(activeKeys)
        readyCount
    }

    fun evictLru(activeHashes: Set<String> = emptySet()) {
        val normalizedActive = activeHashes.map { normalizeHash(it) }.toSet()
        // Clean leftover .tmp files older than 10 minutes
        val now = System.currentTimeMillis()
        cacheDir.listFiles()?.forEach { f ->
            if (f.name.endsWith(".tmp") && now - f.lastModified() > 600_000L) {
                f.delete()
            }
        }

        var total = cacheSizeBytes()
        if (total <= MAX_CACHE_BYTES) return

        val files = cacheDir.listFiles()
            ?.filter { it.isFile && !it.name.endsWith(".tmp") }
            ?.sortedBy { it.lastModified() }
            ?: return

        // First evict inactive files (LRU), then active files only if still over cap
        val ordered = files.filter { it.nameWithoutExtension !in normalizedActive } +
            files.filter { it.nameWithoutExtension in normalizedActive }

        for (file in ordered) {
            if (total <= MAX_CACHE_BYTES) break
            val size = file.length()
            if (file.delete()) {
                total -= size
            }
        }
    }

    fun clearAll() {
        cacheDir.listFiles()?.forEach { it.delete() }
    }

    private fun downloadAndVerify(url: String, tmpFile: File, expectedSha256: String?): Boolean {
        return try {
            val request = Request.Builder().url(url).get().build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    Log.w(TAG, "Download HTTP ${response.code} for $url")
                    return false
                }
                val body = response.body ?: return false
                val digest = MessageDigest.getInstance("SHA-256")
                val buffer = ByteArray(16 * 1024)
                body.byteStream().use { input ->
                    FileOutputStream(tmpFile).use { output ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            digest.update(buffer, 0, read)
                            output.write(buffer, 0, read)
                        }
                        output.flush()
                    }
                }
                if (expectedSha256 != null) {
                    val actual = digest.digest().joinToString("") { "%02x".format(it) }
                    if (actual != expectedSha256) {
                        Log.e(TAG, "SHA-256 mismatch for $url: expected=$expectedSha256 actual=$actual")
                        return false
                    }
                }
                tmpFile.length() > 0L
            }
        } catch (e: Exception) {
            Log.w(TAG, "Download failed for $url: ${e.message}")
            false
        }
    }

    private fun buildCandidateUrls(rawUrl: String): List<String> {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return emptyList()
        if (trimmed.startsWith("ipfs://")) {
            val cidPath = trimmed.removePrefix("ipfs://")
            return listOf(
                "https://gateway.pinata.cloud/ipfs/$cidPath",
                "https://ipfs.io/ipfs/$cidPath",
                "https://dweb.link/ipfs/$cidPath",
            )
        }
        val list = mutableListOf(trimmed)
        val ipfsIdx = trimmed.indexOf("/ipfs/")
        if (ipfsIdx != -1) {
            val cidPath = trimmed.substring(ipfsIdx + "/ipfs/".length)
            val fallback1 = "https://ipfs.io/ipfs/$cidPath"
            val fallback2 = "https://dweb.link/ipfs/$cidPath"
            if (fallback1 != trimmed) list.add(fallback1)
            if (fallback2 != trimmed) list.add(fallback2)
        }
        return list
    }

    private fun guessExtension(url: String, mediaType: String): String {
        val cleanPath = url.substringBefore("?").substringBefore("#").lowercase()
        val ext = cleanPath.substringAfterLast(".", "")
        if (ext in setOf("mp4", "webm", "mkv", "jpg", "jpeg", "png", "webp")) {
            return ext
        }
        return if (mediaType.equals("VIDEO", ignoreCase = true)) "mp4" else "jpg"
    }

    private fun normalizeHash(hash: String): String =
        hash.trim().removePrefix("0x").removePrefix("0X").lowercase()

    private fun shouldVerifyHash(cleanHash: String): Boolean {
        if (cleanHash.length != 64) return false
        if (cleanHash.startsWith("demo") || cleanHash.all { it == '0' }) return false
        return cleanHash.all { it in '0'..'9' || it in 'a'..'f' }
    }

    companion object {
        private const val TAG = "MediaCache"
        const val MAX_CACHE_BYTES: Long = 500L * 1024L * 1024L

        private fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }
}
