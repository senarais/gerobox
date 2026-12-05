package com.depinads.stb.network

import com.depinads.stb.core.AppPrefs
import com.depinads.stb.hardware.HardwareState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class HeartbeatManager(
    private val apiClient: ApiClient,
    private val prefs: AppPrefs,
    private val deviceAddressProvider: () -> String,
    private val hwStateProvider: () -> HardwareState,
    private val cacheBytesProvider: () -> Long,
    private val appVersion: String = "1.0.0",
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var heartbeatJob: Job? = null

    private val _pendingCaptureChallenge = MutableStateFlow<Pair<String, Long?>?>(null)
    val pendingCaptureChallenge: StateFlow<Pair<String, Long?>?> = _pendingCaptureChallenge.asStateFlow()

    private val _lastSuccessMs = MutableStateFlow(0L)
    val lastSuccessMs: StateFlow<Long> = _lastSuccessMs.asStateFlow()

    fun start() {
        if (heartbeatJob?.isActive == true) return
        heartbeatJob = scope.launch {
            while (isActive) {
                forceHeartbeat()
                val intervalMs = if (prefs.demoMode) DEMO_INTERVAL_MS else NORMAL_INTERVAL_MS
                delay(intervalMs)
            }
        }
    }

    fun stop() {
        heartbeatJob?.cancel()
        heartbeatJob = null
    }

    suspend fun forceHeartbeat(): HeartbeatResponse? {
        val address = deviceAddressProvider()
        if (address.isBlank()) return null
        val resp = apiClient.sendHeartbeat(
            address = address,
            hwState = hwStateProvider(),
            appVersion = appVersion,
            cacheBytes = cacheBytesProvider(),
        ) ?: return null

        applyHeartbeatResponse(resp)
        return resp
    }

    suspend fun sendEmergencyHdmiAlert(hwState: HardwareState): Boolean {
        val address = deviceAddressProvider()
        if (address.isBlank()) return false
        val resp = apiClient.sendHeartbeat(
            address = address,
            hwState = hwState,
            appVersion = appVersion,
            cacheBytes = cacheBytesProvider(),
        ) ?: return false

        applyHeartbeatResponse(resp)
        return true
    }

    @Synchronized
    fun consumeChallenge(): Pair<String, Long?>? {
        val current = _pendingCaptureChallenge.value
        _pendingCaptureChallenge.value = null
        return current
    }

    private fun applyHeartbeatResponse(resp: HeartbeatResponse) {
        val nowMs = System.currentTimeMillis()
        if (resp.serverTimestampSec > 0L) {
            val serverMs = resp.serverTimestampSec * 1000L
            prefs.serverTimeOffsetMs = serverMs - nowMs
        }
        if (!resp.captureNonce.isNullOrBlank()) {
            _pendingCaptureChallenge.value = resp.captureNonce to resp.targetCampaignId
        }
        _lastSuccessMs.value = nowMs
    }

    companion object {
        private const val NORMAL_INTERVAL_MS = 60_000L
        private const val DEMO_INTERVAL_MS = 5_000L
    }
}
