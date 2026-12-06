package com.depinads.stb.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.core.AppPrefs
import com.depinads.stb.crypto.Eip712Signer
import com.depinads.stb.hardware.HardwareMonitor
import com.depinads.stb.hardware.HardwareState
import com.depinads.stb.network.ApiClient
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.security.SecureRandom

/**
 * Page 3: Device Pairing (2-Step Anti Front-Running QR Flow).
 * 1920x1080 2-column broadcast layout with 5% TV overscan safe area.
 */
class PairingView(
    context: Context,
    private val deviceAddress: String,
    private val prefs: AppPrefs,
    private val signer: Eip712Signer,
    private val apiClient: ApiClient,
    private val hardwareMonitor: HardwareMonitor,
    private val onPaired: () -> Unit,
    private val onDemoSkip: () -> Unit,
    private val onOpenDiagnostics: () -> Unit,
) : LinearLayout(context) {

    private val pairingCode: String = generatePairingCode()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val statusText: TextView
    private val hwInfoText: TextView
    private val btnDemoSkip: Button

    private var pollJob: Job? = null
    private var hwJob: Job? = null
    private var signedForHost: String? = null
    private var pairedNotified = false

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setBackgroundColor(TvColors.BG_CANVAS)
        applyTvOverscanPadding()

        // Left Column: QR block + 6-char code + device address
        val leftCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 6,
                context = context,
            )
            setPadding(dp(28), dp(28), dp(28), dp(28))
        }

        val qrSizePx = dp(236)
        val qrPayload = JSONObject().apply {
            put("device", deviceAddress)
            put("code", pairingCode)
        }.toString()

        val qrFrame = LinearLayout(context).apply {
            gravity = Gravity.CENTER
            background = createPanelBg(
                fillColor = Color.WHITE,
                strokeColor = Color.WHITE,
                radiusDp = 4,
                strokeDp = 0f,
                context = context,
            )
            setPadding(dp(12), dp(12), dp(12), dp(12))
        }
        val qrImage = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setImageBitmap(generateQrBitmap(qrPayload, qrSizePx))
        }
        qrFrame.addView(qrImage, LayoutParams(qrSizePx, qrSizePx))
        leftCol.addView(qrFrame, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))

        val codeLabel = TextView(context).apply {
            text = "Kode pairing"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, dp(2))
        }
        leftCol.addView(codeLabel)

        val codeValue = TextView(context).apply {
            text = pairingCode
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 36f)
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            letterSpacing = 0.14f
            gravity = Gravity.CENTER
        }
        leftCol.addView(codeValue)

        val addrText = TextView(context).apply {
            text = "Device ${shortAddress(deviceAddress)}"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.MONOSPACE
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, 0)
        }
        leftCol.addView(addrText)

        addView(
            leftCol,
            LayoutParams(0, LayoutParams.MATCH_PARENT, 0.42f).apply {
                marginEnd = dp(32)
            },
        )

        // Right Column: Instructions + Live Status + Hardware line + Actions
        val rightCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }

        rightCol.addView(createSignalRule(context, widthDp = 48))

        val title = TextView(context).apply {
            text = "Daftarkan layar ke wallet host"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(14), 0, dp(18))
        }
        rightCol.addView(title)

        val steps = listOf(
            "1. Buka Dashboard Host di HP dan hubungkan wallet.",
            "2. Scan QR di samping, lalu isi lokasi dan jam buka usaha.",
            "3. Konfirmasi pendaftaran di wallet HP.",
        )
        steps.forEach { step ->
            val tv = TextView(context).apply {
                text = step
                setTextColor(TvColors.TEXT_PRIMARY)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
                setPadding(0, dp(5), 0, dp(5))
            }
            rightCol.addView(tv)
        }

        val statusCard = LinearLayout(context).apply {
            orientation = VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 6,
                context = context,
            )
            setPadding(dp(18), dp(14), dp(18), dp(14))
        }
        val statusHeader = TextView(context).apply {
            text = "Status registrasi"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        }
        statusText = TextView(context).apply {
            text = "Menunggu scan dari Host..."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(4), 0, 0)
        }
        statusCard.addView(statusHeader)
        statusCard.addView(statusText)
        rightCol.addView(statusCard, tvRowParams(topMarginPx = dp(20)))

        hwInfoText = TextView(context).apply {
            text = "HDMI: Memeriksa...  |  WiFi: Memeriksa..."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(14), 0, dp(22))
        }
        rightCol.addView(hwInfoText)

        val btnRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.START
        }
        btnDemoSkip = createTvButton(
            context = context,
            label = "Masuk Mode Demo",
            primary = true,
            onClick = {
                prefs.demoMode = true
                onDemoSkip()
            },
        )
        val btnTech = createTvButton(
            context = context,
            label = "Menu Teknisi",
            primary = false,
            onClick = onOpenDiagnostics,
        )
        btnRow.addView(
            btnDemoSkip,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(16)
            },
        )
        btnRow.addView(btnTech, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        rightCol.addView(btnRow)

        addView(rightCol, LayoutParams(0, LayoutParams.MATCH_PARENT, 0.58f))

        post { btnDemoSkip.requestFocus() }
    }

    fun start() {
        if (hwJob?.isActive != true) {
            hwJob = scope.launch {
                hardwareMonitor.state.collectLatest { hw ->
                    renderHardwareLine(hw)
                }
            }
        }
        if (pollJob?.isActive != true) {
            pollJob = scope.launch {
                while (isActive) {
                    try {
                        pollPairingOnce()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                    }
                    delay(POLL_INTERVAL_MS)
                }
            }
        }
    }

    fun stop() {
        pollJob?.cancel()
        pollJob = null
        hwJob?.cancel()
        hwJob = null
    }

    fun release() {
        stop()
        scope.cancel()
    }

    private suspend fun pollPairingOnce() {
        val status = withContext(Dispatchers.IO) {
            apiClient.getPairingStatus(deviceAddress)
        }
        if (status == null) {
            statusText.text = "Menunggu scan dari Host (menghubungi server)..."
            return
        }
        if (!status.registryAddress.isNullOrBlank()) {
            prefs.registryAddress = status.registryAddress
        }
        if (status.registered) {
            if (pairedNotified) return
            pairedNotified = true
            prefs.isRegistered = true
            status.hostAddress?.let { prefs.hostAddress = it }
            statusText.text = "Box terdaftar. Memulai layar utama..."
            statusText.setTextColor(TvColors.STATUS_OK)
            hwJob?.cancel()
            delay(800L)
            onPaired()
            return
        }

        val host = status.hostAddress
        if (!host.isNullOrBlank()) {
            if (signedForHost.equals(host, ignoreCase = true)) {
                statusText.text = "Menunggu konfirmasi transaksi on-chain..."
                return
            }
            statusText.text = "Host terhubung (${shortAddress(host)}). Menandatangani identitas box..."
            val registry = status.registryAddress?.takeIf { it.isNotBlank() } ?: prefs.registryAddress
            val submitted = withContext(Dispatchers.IO) {
                val sig = signer.signPairing(
                    hostAddress = host,
                    chainId = Eip712Signer.DEFAULT_CHAIN_ID,
                    registryAddress = registry,
                )
                val hw = hardwareMonitor.state.value
                apiClient.submitPairingSignature(
                    address = deviceAddress,
                    hostAddress = host,
                    signature = sig,
                    edidHash = hw.edidHash,
                    wifiBssidHash = hw.wifiBssidHash,
                )
            }
            if (submitted) {
                signedForHost = host
                statusText.text = "Menunggu konfirmasi transaksi on-chain..."
            } else {
                statusText.text = "Gagal kirim signature pairing. Mencoba ulang..."
            }
        } else {
            statusText.text = "Menunggu scan dari Host..."
        }
    }

    private fun renderHardwareLine(hw: HardwareState) {
        val hdmiStr = if (hw.hdmiConnected) {
            "Terhubung (${hw.edidLabel})"
        } else {
            "Terputus (hpd=${hw.hpdRaw})"
        }
        val wifiStr = if (hw.isOnline) {
            hw.wifiSsid.ifBlank { "Online" }
        } else {
            "Offline"
        }
        hwInfoText.text = "HDMI: $hdmiStr  |  WiFi: $wifiStr"
    }

    private fun generateQrBitmap(content: String, sizePx: Int): Bitmap {
        val hints = mapOf(
            EncodeHintType.MARGIN to 1,
            EncodeHintType.CHARACTER_SET to "UTF-8",
        )
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
        val pixels = IntArray(sizePx * sizePx)
        for (y in 0 until sizePx) {
            val offset = y * sizePx
            for (x in 0 until sizePx) {
                pixels[offset + x] = if (matrix.get(x, y)) Color.BLACK else Color.WHITE
            }
        }
        return Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888).apply {
            setPixels(pixels, 0, sizePx, 0, 0, sizePx, sizePx)
        }
    }

    companion object {
        private const val POLL_INTERVAL_MS = 3_000L
        private const val CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

        private fun generatePairingCode(): String {
            val rng = SecureRandom()
            return buildString(6) {
                repeat(6) { append(CODE_ALPHABET[rng.nextInt(CODE_ALPHABET.length)]) }
            }
        }

        internal fun shortAddress(addr: String): String {
            if (addr.length <= 12) return addr
            return "${addr.take(6)}...${addr.takeLast(4)}"
        }
    }
}
