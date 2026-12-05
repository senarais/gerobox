package com.depinads.stb.hardware

import android.content.Context
import android.hardware.display.DisplayManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.view.Display
import com.depinads.stb.crypto.Eip712Signer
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
import kotlinx.coroutines.withContext
import java.io.File

data class HardwareState(
    val hdmiConnected: Boolean = false,
    val hpdRaw: String = "unknown",
    val edidLabel: String = "UNKNOWN",
    val edidHash: String = Eip712Signer.ZERO_BYTES32,
    val wifiSsid: String = "",
    val wifiBssid: String = "",
    val wifiBssidHash: String = Eip712Signer.ZERO_BYTES32,
    val isOnline: Boolean = false,
)

class HardwareMonitor(context: Context) {
    private val appContext = context.applicationContext
    private val displayManager =
        appContext.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
    private val wifiManager =
        appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private val connectivityManager =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var pollingJob: Job? = null

    private val _state = MutableStateFlow(HardwareState())
    val state: StateFlow<HardwareState> = _state.asStateFlow()

    fun start(intervalMs: Long = POLL_INTERVAL_MS) {
        if (pollingJob?.isActive == true) return
        pollingJob = scope.launch {
            while (isActive) {
                _state.value = readHardwareInternal()
                delay(intervalMs)
            }
        }
    }

    fun stop() {
        pollingJob?.cancel()
        pollingJob = null
    }

    suspend fun readNow(): HardwareState = withContext(Dispatchers.IO) {
        val current = readHardwareInternal()
        _state.value = current
        current
    }

    private fun readHardwareInternal(): HardwareState {
        val (hdmiConnected, hpdRaw) = readHdmiState()
        val (edidLabel, edidHash) = readEdidInfo()
        val (ssid, bssid, bssidHash) = readWifiInfo()
        val isOnline = readOnlineState()
        return HardwareState(
            hdmiConnected = hdmiConnected,
            hpdRaw = hpdRaw,
            edidLabel = edidLabel,
            edidHash = edidHash,
            wifiSsid = ssid,
            wifiBssid = bssid,
            wifiBssidHash = bssidHash,
            isOnline = isOnline,
        )
    }

    private fun readHdmiState(): Pair<Boolean, String> {
        try {
            val file = File(AML_HPD_PATH)
            if (file.exists() && file.canRead()) {
                val raw = file.readText().trim()
                return (raw == "1") to raw
            }
        } catch (_: Exception) {
            // Fall back to DisplayManager heuristic on non-Amlogic / restricted devices.
        }
        val display = displayManager?.getDisplay(Display.DEFAULT_DISPLAY)
        val fallbackConnected = (display?.supportedModes?.size ?: 0) > 1
        return fallbackConnected to "fallback(${display?.supportedModes?.size ?: 0})"
    }

    private fun readEdidInfo(): Pair<String, String> {
        val display = displayManager?.getDisplay(Display.DEFAULT_DISPLAY)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && display != null) {
            val info = display.deviceProductInfo
            if (info != null) {
                val name = info.name?.trim().orEmpty()
                val mfg = info.manufacturerPnpId.trim()
                val prodId = info.productId.trim()
                val canonical = "$name|$mfg|$prodId"
                val label = listOf(name, mfg, prodId).filter { it.isNotEmpty() }.joinToString(" · ")
                    .ifEmpty { "UNKNOWN" }
                return label to Eip712Signer.keccak256Hex(canonical)
            }
        }
        return "UNKNOWN" to Eip712Signer.ZERO_BYTES32
    }

    @Suppress("DEPRECATION")
    private fun readWifiInfo(): Triple<String, String, String> {
        return try {
            val info = wifiManager?.connectionInfo
            val rawSsid = info?.ssid?.trim('"').orEmpty()
            val ssid = if (rawSsid == "<unknown ssid>") "" else rawSsid
            val rawBssid = info?.bssid?.lowercase().orEmpty()
            val validBssid = rawBssid.isNotEmpty() && rawBssid != INVALID_BSSID
            val bssid = if (validBssid) rawBssid else ""
            val hash = if (validBssid) Eip712Signer.keccak256Hex(bssid) else Eip712Signer.ZERO_BYTES32
            Triple(ssid, bssid, hash)
        } catch (_: SecurityException) {
            Triple("", "", Eip712Signer.ZERO_BYTES32)
        }
    }

    private fun readOnlineState(): Boolean {
        val cm = connectivityManager ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    companion object {
        private const val AML_HPD_PATH = "/sys/class/amhdmitx/amhdmitx0/hpd_state"
        private const val INVALID_BSSID = "02:00:00:00:00:00"
        private const val POLL_INTERVAL_MS = 2_000L
    }
}
