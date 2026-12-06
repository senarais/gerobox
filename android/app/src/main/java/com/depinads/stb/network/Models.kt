package com.depinads.stb.network

import org.json.JSONObject

data class PlayLogPayload(
    val campaignId: Long,
    val device: String,
    val mediaHash: String,
    val playedAt: Long,
    val durationSec: Int,
    val seq: Long,
    val hdmiConnected: Boolean,
    val edidHash: String,
    val wifiBssidHash: String,
    val screenshotHash: String,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("campaignId", campaignId)
        put("device", device)
        put("mediaHash", mediaHash)
        put("playedAt", playedAt)
        put("durationSec", durationSec)
        put("seq", seq)
        put("hdmiConnected", hdmiConnected)
        put("edidHash", edidHash)
        put("wifiBssidHash", wifiBssidHash)
        put("screenshotHash", screenshotHash)
    }

    companion object {
        fun fromJson(obj: JSONObject): PlayLogPayload = PlayLogPayload(
            campaignId = obj.getLong("campaignId"),
            device = obj.getString("device"),
            mediaHash = obj.getString("mediaHash"),
            playedAt = obj.getLong("playedAt"),
            durationSec = obj.getInt("durationSec"),
            seq = obj.getLong("seq"),
            hdmiConnected = obj.getBoolean("hdmiConnected"),
            edidHash = obj.getString("edidHash"),
            wifiBssidHash = obj.getString("wifiBssidHash"),
            screenshotHash = obj.getString("screenshotHash"),
        )
    }
}

data class SignedPlayLog(
    val payload: PlayLogPayload,
    val signature: String,
    val uploaded: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("payload", payload.toJson())
        put("signature", signature)
        put("uploaded", uploaded)
    }

    companion object {
        fun fromJson(obj: JSONObject): SignedPlayLog = SignedPlayLog(
            payload = PlayLogPayload.fromJson(obj.getJSONObject("payload")),
            signature = obj.getString("signature"),
            uploaded = obj.optBoolean("uploaded", false),
        )
    }
}

data class CampaignItem(
    val id: Long,
    val mediaUrl: String,
    val mediaHash: String,
    val mediaType: String,
    val durationSec: Int,
    val slotStartHour: Int,
    val slotEndHour: Int,
    val format: String = "FULLSCREEN",
) {
    companion object {
        fun fromJson(obj: JSONObject): CampaignItem = CampaignItem(
            id = obj.getLong("id"),
            mediaUrl = obj.getString("mediaUrl"),
            mediaHash = obj.optNonNullString("mediaHash") ?: "",
            mediaType = obj.optNonNullString("mediaType") ?: "IMAGE",
            durationSec = obj.optInt("durationSec", 15),
            slotStartHour = obj.optInt("slotStartHour", 0),
            slotEndHour = obj.optInt("slotEndHour", 23),
            format = (obj.optNonNullString("format") ?: "FULLSCREEN").uppercase(),
        )
    }
}

data class PlaylistResponse(
    val openHour: Int,
    val closeHour: Int,
    val venueName: String,
    val campaigns: List<CampaignItem>,
) {
    companion object {
        fun fromJson(obj: JSONObject): PlaylistResponse {
            val arr = obj.optJSONArray("campaigns")
            val list = buildList {
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        add(CampaignItem.fromJson(arr.getJSONObject(i)))
                    }
                }
            }
            return PlaylistResponse(
                openHour = obj.optInt("openHour", 9),
                closeHour = obj.optInt("closeHour", 22),
                venueName = obj.optNonNullString("venueName") ?: "DePIN Venue",
                campaigns = list,
            )
        }
    }
}

data class HeartbeatResponse(
    val serverTimestampSec: Long,
    val captureNonce: String? = null,
    val targetCampaignId: Long? = null,
) {
    companion object {
        fun fromJson(obj: JSONObject): HeartbeatResponse {
            val ts = when {
                obj.has("serverTimestampSec") -> obj.getLong("serverTimestampSec")
                obj.has("serverTimestamp") -> obj.getLong("serverTimestamp")
                else -> System.currentTimeMillis() / 1000L
            }
            val nonce = obj.optNonNullString("captureNonce")
            val targetId = if (obj.has("targetCampaignId") && !obj.isNull("targetCampaignId")) {
                obj.getLong("targetCampaignId")
            } else {
                null
            }
            return HeartbeatResponse(
                serverTimestampSec = ts,
                captureNonce = nonce,
                targetCampaignId = targetId,
            )
        }
    }
}

data class PairingStatusResponse(
    val registered: Boolean,
    val hostAddress: String? = null,
    val registryAddress: String? = null,
) {
    companion object {
        fun fromJson(obj: JSONObject): PairingStatusResponse = PairingStatusResponse(
            registered = obj.optBoolean("registered", false),
            hostAddress = obj.optNonNullString("hostAddress"),
            registryAddress = obj.optNonNullString("registryAddress"),
        )
    }
}

private fun JSONObject.optNonNullString(key: String): String? =
    if (has(key) && !isNull(key)) optString(key, "").takeIf { it.isNotBlank() } else null
