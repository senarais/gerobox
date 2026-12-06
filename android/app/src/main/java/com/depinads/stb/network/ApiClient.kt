package com.depinads.stb.network

import android.util.Log
import com.depinads.stb.core.AppPrefs
import com.depinads.stb.hardware.HardwareState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class ApiClient(
    private val prefs: AppPrefs,
    private val client: OkHttpClient = defaultHttpClient(),
) {
    private fun baseUrl(): String = prefs.backendBaseUrl.trim().trimEnd('/')

    suspend fun getPairingStatus(address: String): PairingStatusResponse? = withContext(Dispatchers.IO) {
        try {
            val url = "${baseUrl()}/devices/$address/pairing-status"
            val req = Request.Builder().url(url).get().build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "getPairingStatus HTTP ${resp.code}")
                    return@withContext null
                }
                val body = resp.body?.string().orEmpty()
                if (body.isBlank()) return@withContext null
                PairingStatusResponse.fromJson(JSONObject(body))
            }
        } catch (e: Exception) {
            Log.w(TAG, "getPairingStatus error: ${e.message}")
            null
        }
    }

    suspend fun submitPairingSignature(
        address: String,
        hostAddress: String,
        signature: String,
        edidHash: String,
        wifiBssidHash: String,
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("device", address)
                put("hostAddress", hostAddress)
                put("signature", signature)
                put("edidHash", edidHash)
                put("wifiBssidHash", wifiBssidHash)
            }
            val req = Request.Builder()
                .url("${baseUrl()}/devices/$address/pairing-signature")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "submitPairingSignature HTTP ${resp.code}")
                }
                resp.isSuccessful
            }
        } catch (e: Exception) {
            Log.w(TAG, "submitPairingSignature error: ${e.message}")
            false
        }
    }

    suspend fun sendHeartbeat(
        address: String,
        hwState: HardwareState,
        appVersion: String,
        cacheBytes: Long,
    ): HeartbeatResponse? = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("device", address)
                put("hdmiConnected", hwState.hdmiConnected)
                put("hpdRaw", hwState.hpdRaw.toString())
                put("edidLabel", hwState.edidLabel)
                put("edidHash", hwState.edidHash)
                put("wifiSsid", hwState.wifiSsid)
                put("wifiBssidHash", hwState.wifiBssidHash)
                put("appVersion", appVersion)
                put("cacheBytes", cacheBytes)
                put("timestampSec", System.currentTimeMillis() / 1000L)
            }
            val req = Request.Builder()
                .url("${baseUrl()}/heartbeat")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "sendHeartbeat HTTP ${resp.code}")
                    return@withContext null
                }
                val body = resp.body?.string().orEmpty()
                if (body.isBlank()) {
                    return@withContext HeartbeatResponse(serverTimestampSec = System.currentTimeMillis() / 1000L)
                }
                HeartbeatResponse.fromJson(JSONObject(body))
            }
        } catch (e: Exception) {
            Log.w(TAG, "sendHeartbeat error: ${e.message}")
            null
        }
    }

    suspend fun fetchPlaylist(address: String): PlaylistResponse? = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url("${baseUrl()}/devices/$address/playlist")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "fetchPlaylist HTTP ${resp.code}")
                    return@withContext null
                }
                val body = resp.body?.string().orEmpty()
                if (body.isBlank()) return@withContext null
                PlaylistResponse.fromJson(JSONObject(body))
            }
        } catch (e: Exception) {
            Log.w(TAG, "fetchPlaylist error: ${e.message}")
            null
        }
    }

    suspend fun uploadLogs(logs: List<SignedPlayLog>): Boolean = withContext(Dispatchers.IO) {
        if (logs.isEmpty()) return@withContext true
        try {
            val arr = JSONArray()
            logs.forEach { arr.put(it.toJson()) }
            val payload = JSONObject().put("logs", arr)
            val req = Request.Builder()
                .url("${baseUrl()}/logs")
                .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "uploadLogs HTTP ${resp.code}")
                }
                resp.isSuccessful
            }
        } catch (e: Exception) {
            Log.w(TAG, "uploadLogs error: ${e.message}")
            false
        }
    }

    suspend fun uploadScreenshot(
        device: String,
        campaignId: Long,
        nonce: String?,
        jpegBytes: ByteArray,
        sha256Hex: String,
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val bodyBuilder = MultipartBody.Builder()
                .setType(MultipartBody.FORM)
                .addFormDataPart("device", device)
                .addFormDataPart("campaignId", campaignId.toString())
                .addFormDataPart("sha256", sha256Hex)
                .addFormDataPart(
                    "file",
                    "capture_${campaignId}.jpg",
                    jpegBytes.toRequestBody(JPEG_MEDIA_TYPE),
                )
            if (!nonce.isNullOrBlank()) {
                bodyBuilder.addFormDataPart("nonce", nonce)
            }
            val req = Request.Builder()
                .url("${baseUrl()}/screenshots")
                .post(bodyBuilder.build())
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    Log.w(TAG, "uploadScreenshot HTTP ${resp.code}")
                }
                resp.isSuccessful
            }
        } catch (e: Exception) {
            Log.w(TAG, "uploadScreenshot error: ${e.message}")
            false
        }
    }

    companion object {
        private const val TAG = "ApiClient"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val JPEG_MEDIA_TYPE = "image/jpeg".toMediaType()

        private fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .build()
    }
}
