package com.depinads.stb.playback

import com.depinads.stb.core.AppPrefs
import com.depinads.stb.crypto.Eip712Signer
import com.depinads.stb.network.ApiClient
import com.depinads.stb.network.CampaignItem
import com.depinads.stb.network.PlaylistResponse
import java.util.Calendar
import java.util.TimeZone

class AdScheduler(
    private val apiClient: ApiClient,
    private val mediaCache: MediaCache,
    private val prefs: AppPrefs,
    private val timeZoneId: String = "Asia/Jakarta",
) {
    @Volatile
    private var playlist: PlaylistResponse? = null

    private var roundRobinIndex: Int = 0

    suspend fun syncPlaylist(deviceAddress: String): PlaylistResponse {
        val fetched = apiClient.fetchPlaylist(deviceAddress)
        if (fetched != null) {
            prefs.openHour = fetched.openHour
            prefs.closeHour = fetched.closeHour
            if (fetched.venueName.isNotBlank()) {
                prefs.venueName = fetched.venueName
            }
            playlist = fetched
            mediaCache.syncPlaylist(fetched.campaigns)
            return fetched
        }
        val existing = playlist
        if (existing != null) return existing
        val fallback = if (prefs.demoMode) demoFallbackPlaylist() else emptyPlaylist()
        playlist = fallback
        return fallback
    }

    fun getPlaylist(): PlaylistResponse {
        return playlist ?: if (prefs.demoMode) demoFallbackPlaylist() else emptyPlaylist()
    }

    fun isClockValid(): Boolean {
        if (prefs.demoMode) return true
        val cal = calendarNow()
        return cal.get(Calendar.YEAR) >= MIN_VALID_YEAR
    }

    fun currentLocalHour(): Int = calendarNow().get(Calendar.HOUR_OF_DAY)

    fun isWithinOperatingHours(): Boolean {
        val hour = currentLocalHour()
        val open = playlist?.openHour ?: prefs.openHour
        val close = playlist?.closeHour ?: prefs.closeHour
        return isHourInRange(hour, open, close)
    }

    fun activeSlotCampaigns(): List<CampaignItem> {
        val current = getPlaylist()
        val hour = currentLocalHour()
        return current.campaigns.filter { c ->
            val inSlot = isHourInRange(hour, c.slotStartHour, c.slotEndHour)
            if (!inSlot) return@filter false
            val isDemoItem = prefs.demoMode && c.mediaUrl.isBlank()
            isDemoItem || mediaCache.getLocalFile(c.mediaHash) != null
        }
    }

    @Synchronized
    fun nextCampaign(): CampaignItem? {
        if (!isClockValid() || !isWithinOperatingHours()) return null
        val eligible = activeSlotCampaigns()
        if (eligible.isEmpty()) return null
        val idx = roundRobinIndex % eligible.size
        roundRobinIndex = (idx + 1) % eligible.size
        return eligible[idx]
    }

    private fun calendarNow(): Calendar =
        Calendar.getInstance(TimeZone.getTimeZone(timeZoneId)).apply {
            timeInMillis = prefs.correctedNowMs()
        }

    private fun isHourInRange(hour: Int, startHour: Int, endHour: Int): Boolean {
        return if (startHour <= endHour) {
            hour in startHour..endHour
        } else {
            hour >= startHour || hour <= endHour
        }
    }

    private fun emptyPlaylist(): PlaylistResponse = PlaylistResponse(
        openHour = prefs.openHour,
        closeHour = prefs.closeHour,
        venueName = prefs.venueName,
        campaigns = emptyList(),
    )

    private fun demoFallbackPlaylist(): PlaylistResponse = PlaylistResponse(
        openHour = 0,
        closeHour = 23,
        venueName = prefs.venueName.ifBlank { "Kopi Demo DePIN" },
        campaigns = listOf(
            CampaignItem(
                id = 9001L,
                mediaUrl = "",
                mediaHash = Eip712Signer.keccak256Hex("demo_kopi_lbar_01"),
                mediaType = "IMAGE",
                durationSec = 10,
                slotStartHour = 0,
                slotEndHour = 23,
                format = AdOverlayService.FORMAT_LBAR,
            ),
            CampaignItem(
                id = 9002L,
                mediaUrl = "",
                mediaHash = Eip712Signer.keccak256Hex("demo_promo_full_02"),
                mediaType = "IMAGE",
                durationSec = 10,
                slotStartHour = 0,
                slotEndHour = 23,
                format = AdOverlayService.FORMAT_FULLSCREEN,
            ),
        ),
    )

    companion object {
        private const val MIN_VALID_YEAR = 2026
    }
}
