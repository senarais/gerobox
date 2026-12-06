package com.depinads.stb.ui

import android.app.AlertDialog
import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.provider.Settings
import android.util.TypedValue
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.depinads.stb.core.AppPrefs
import com.depinads.stb.crypto.Eip712Signer
import com.depinads.stb.hardware.HardwareMonitor
import com.depinads.stb.hardware.ScreenCapturer
import com.depinads.stb.network.HeartbeatManager
import com.depinads.stb.network.LogQueue
import com.depinads.stb.network.PlayLogPayload
import com.depinads.stb.network.SignedPlayLog
import com.depinads.stb.playback.AdOverlayService
import com.depinads.stb.playback.AdScheduler
import com.depinads.stb.playback.MediaCache
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Calendar
import java.util.TimeZone

/**
 * Page 5: Hidden Diagnostics & Operator Console.
 * Opened by pressing OK/Enter 5x within 2 seconds. 100% TV Remote D-Pad navigable.
 */
class DiagnosticsDialog(
    context: Context,
    private val deviceAddress: String,
    private val prefs: AppPrefs,
    private val signer: Eip712Signer,
    private val hardwareMonitor: HardwareMonitor,
    private val screenCapturer: ScreenCapturer,
    private val heartbeatManager: HeartbeatManager,
    private val logQueue: LogQueue,
    private val mediaCache: MediaCache,
    private val adScheduler: AdScheduler,
    private val captureSurfaceProvider: () -> SurfaceView?,
    private val captureFallbackViewProvider: () -> View,
    private val onModeChanged: () -> Unit,
    private val onPairingReset: () -> Unit,
) : Dialog(context) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var refreshJob: Job? = null

    private val telemetryText: TextView
    private val actionFeedbackText: TextView
    private val previewContainer: LinearLayout
    private val previewImage: ImageView
    private val previewMetaText: TextView

    private val btnDemo: Button
    private val btnBypassHdmi: Button
    private val btnOpMode: Button

    init {
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        setCancelable(true)

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#FA0C0D0F"))
            applyTvOverscanPadding()
        }

        val header = TextView(context).apply {
            text = "Menu Diagnostik Operator (D-Pad Atas/Bawah + OK, Back untuk tutup)"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(12))
        }
        root.addView(header)

        val body = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
        }

        // Left Column: Live Telemetry + PixelCopy preview
        val leftCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 6,
                context = context,
            )
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }

        val telTitle = TextView(context).apply {
            text = "Telemetri perangkat"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
        }
        leftCol.addView(telTitle)

        telemetryText = TextView(context).apply {
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.MONOSPACE
            setLineSpacing(dp(4).toFloat(), 1f)
            setPadding(0, dp(8), 0, dp(12))
        }
        leftCol.addView(telemetryText)

        actionFeedbackText = TextView(context).apply {
            text = "Status: Siap."
            setTextColor(TvColors.STATUS_OK)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(4), 0, dp(8))
        }
        leftCol.addView(actionFeedbackText)

        previewContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_CANVAS,
                strokeColor = TvColors.BORDER,
                radiusDp = 4,
                context = context,
            )
            setPadding(dp(10), dp(10), dp(10), dp(10))
            visibility = View.GONE
        }
        previewImage = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
        }
        previewMetaText = TextView(context).apply {
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
            setPadding(0, dp(6), 0, 0)
        }
        previewContainer.addView(
            previewImage,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(130)),
        )
        previewContainer.addView(previewMetaText)
        leftCol.addView(previewContainer)

        body.addView(
            leftCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 0.48f).apply {
                marginEnd = dp(20)
            },
        )

        // Right Column: Scrollable D-Pad Controls
        val scroll = ScrollView(context).apply {
            isVerticalScrollBarEnabled = true
        }
        val controls = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }

        btnDemo = createTvButton(context, "", primary = true) {
            prefs.demoMode = !prefs.demoMode
            updateToggleLabels()
            setFeedback("DEMO_MODE = ${if (prefs.demoMode) "ON" else "OFF"}")
        }
        controls.addView(btnDemo, tvRowParams(0))

        btnBypassHdmi = createTvButton(context, "") {
            prefs.bypassHdmiCheck = !prefs.bypassHdmiCheck
            updateToggleLabels()
            onModeChanged()
            setFeedback("Bypass HDMI Check = ${if (prefs.bypassHdmiCheck) "ON" else "OFF"}")
        }
        controls.addView(btnBypassHdmi, tvRowParams(dp(10)))

        btnOpMode = createTvButton(context, "") {
            prefs.operationMode = if (prefs.operationMode == AppPrefs.MODE_DEDICATED) {
                AppPrefs.MODE_OVERLAY
            } else {
                AppPrefs.MODE_DEDICATED
            }
            if (prefs.operationMode == AppPrefs.MODE_OVERLAY) {
                AdOverlayService.startService(context)
            } else {
                AdOverlayService.hideAdOverlay(context)
                AdOverlayService.stopService(context)
            }
            updateToggleLabels()
            onModeChanged()
            setFeedback("Mode operasi = ${prefs.operationMode}")
        }
        controls.addView(btnOpMode, tvRowParams(dp(10)))

        controls.addView(
            createTvButton(context, "Force Sync Playlist") {
                setFeedback("Menyinkronkan playlist...")
                scope.launch {
                    val res = withContext(Dispatchers.IO) { adScheduler.syncPlaylist(deviceAddress) }
                    setFeedback("Playlist sync OK: ${res.campaigns.size} kampanye (${res.venueName})")
                    renderTelemetry()
                }
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Force Heartbeat") {
                setFeedback("Mengirim heartbeat...")
                scope.launch {
                    val res = withContext(Dispatchers.IO) { heartbeatManager.forceHeartbeat() }
                    setFeedback(
                        if (res != null) "Heartbeat OK (serverTs=${res.serverTimestampSec})"
                        else "Heartbeat gagal (periksa Backend URL atau jaringan)",
                    )
                    renderTelemetry()
                }
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Test L-Bar Overlay") {
                AdOverlayService.showAdOverlay(
                    context = context,
                    format = AdOverlayService.FORMAT_LBAR,
                    title = "Test L-Bar Ad",
                    mediaPath = null,
                    durationSec = 10,
                )
                setFeedback("Menampilkan L-Bar Overlay (10 detik)...")
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Test Fullscreen Overlay") {
                AdOverlayService.showAdOverlay(
                    context = context,
                    format = AdOverlayService.FORMAT_FULLSCREEN,
                    title = "Test Fullscreen Ad",
                    mediaPath = null,
                    durationSec = 10,
                )
                setFeedback("Menampilkan Fullscreen Overlay (10 detik)...")
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Test PixelCopy Screenshot") {
                runPixelCopyTest()
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Simulasi Log Jam 03:00") {
                runSimulate0300Log()
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Edit Backend URL") {
                showEditBackendUrlDialog()
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Buka Android Settings") {
                try {
                    context.startActivity(Intent(Settings.ACTION_SETTINGS))
                } catch (e: Exception) {
                    setFeedback("Gagal buka Settings: ${e.message}")
                }
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Reset Pairing", danger = true) {
                showResetPairingStep1()
            },
            tvRowParams(dp(10)),
        )

        controls.addView(
            createTvButton(context, "Tutup (Back)") {
                dismiss()
            },
            tvRowParams(dp(14)),
        )

        scroll.addView(controls)
        body.addView(scroll, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 0.52f))

        root.addView(body, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        updateToggleLabels()
        renderTelemetry()
        btnDemo.post { btnDemo.requestFocus() }
    }

    override fun onStart() {
        super.onStart()
        refreshJob = scope.launch {
            while (isActive) {
                renderTelemetry()
                delay(1_500L)
            }
        }
    }

    override fun onStop() {
        refreshJob?.cancel()
        refreshJob = null
        scope.cancel()
        super.onStop()
    }

    private fun updateToggleLabels() {
        btnDemo.text = "DEMO_MODE: ${if (prefs.demoMode) "ON (Cepat)" else "OFF (Normal)"}"
        btnBypassHdmi.text = "Bypass HDMI Check (WFC): ${if (prefs.bypassHdmiCheck) "ON" else "OFF"}"
        btnOpMode.text = "Mode Operasi: ${prefs.operationMode} (Ganti)"
    }

    private fun renderTelemetry() {
        val hw = hardwareMonitor.state.value
        val cacheMb = mediaCache.cacheSizeBytes() / (1024.0 * 1024.0)
        val statusLabel = if (prefs.isRegistered) "Registered" else "Unpaired"
        val hdmiStatus = if (hw.hdmiConnected) "CONNECTED" else "DISCONNECTED"
        val bypassTag = if (prefs.bypassHdmiCheck) " [BYPASS ON]" else ""
        val wifiStatus = if (hw.isOnline) "ONLINE" else "OFFLINE"

        telemetryText.text = buildString {
            appendLine("Device  : $deviceAddress")
            appendLine("Status  : $statusLabel | Chain ${Eip712Signer.DEFAULT_CHAIN_ID}")
            appendLine("HDMI    : hpd=${hw.hpdRaw} ($hdmiStatus)$bypassTag")
            appendLine("TV EDID : ${hw.edidLabel}")
            appendLine("EDIDHash: ${shortHash(hw.edidHash)}")
            appendLine("WiFi    : ${hw.wifiSsid.ifBlank { "-" }} ($wifiStatus)")
            appendLine("BSSID   : ${hw.wifiBssid.ifBlank { "-" }} | ${shortHash(hw.wifiBssidHash)}")
            appendLine("Jam Buka: %02d:00-%02d:00 (now %02d:00 | offset %dms)".format(
                prefs.openHour,
                prefs.closeHour,
                adScheduler.currentLocalHour(),
                prefs.serverTimeOffsetMs,
            ))
            appendLine("Log Seq : last_seq=${prefs.lastSeq} | pending=${logQueue.pendingCount()}")
            appendLine("Cache   : %.1f MB / 500 MB".format(cacheMb))
            appendLine("Registry: ${shortHash(prefs.registryAddress)}")
            append("Backend : ${prefs.backendBaseUrl}")
        }
    }

    private fun runPixelCopyTest() {
        setFeedback("Mengambil screenshot PixelCopy...")
        scope.launch {
            val surface = captureSurfaceProvider()
            val result = if (surface != null) {
                screenCapturer.captureSurface(surface)
            } else {
                screenCapturer.captureView(captureFallbackViewProvider())
            }
            if (result == null) {
                setFeedback("PixelCopy gagal (surface/view belum siap).")
                return@launch
            }
            val kb = result.jpegBytes.size / 1024.0
            val bmp = withContext(Dispatchers.IO) {
                BitmapFactory.decodeByteArray(result.jpegBytes, 0, result.jpegBytes.size)
            }
            if (bmp != null) {
                previewImage.setImageBitmap(bmp)
                previewMetaText.text =
                    "${result.width}x${result.height} | %.1f KB | sha256=${result.sha256Hex.take(24)}...".format(kb)
                previewContainer.visibility = View.VISIBLE
            }
            setFeedback("PixelCopy OK: %.1f KB (sha256=${result.sha256Hex.take(16)}...)".format(kb))
        }
    }

    private fun runSimulate0300Log() {
        setFeedback("Menandatangani PlayLog simulasi 03:00 WIB...")
        scope.launch {
            val (seq, flushed) = withContext(Dispatchers.IO) {
                val cal = Calendar.getInstance(TimeZone.getTimeZone("Asia/Jakarta")).apply {
                    timeInMillis = prefs.correctedNowMs()
                    set(Calendar.HOUR_OF_DAY, 3)
                    set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }
                val ts0300Sec = cal.timeInMillis / 1000L
                val hw = hardwareMonitor.state.value
                val nextSeq = prefs.nextSeq()
                val payload = PlayLogPayload(
                    campaignId = 1L,
                    device = deviceAddress,
                    mediaHash = Eip712Signer.keccak256Hex("sim-0300-media"),
                    playedAt = ts0300Sec,
                    durationSec = 15,
                    seq = nextSeq,
                    hdmiConnected = hw.hdmiConnected || prefs.bypassHdmiCheck,
                    edidHash = hw.edidHash,
                    wifiBssidHash = hw.wifiBssidHash,
                    screenshotHash = Eip712Signer.ZERO_BYTES32,
                )
                val sig = signer.signPlayLog(payload, verifyingContract = prefs.registryAddress)
                logQueue.enqueue(SignedPlayLog(payload = payload, signature = sig))
                val ok = logQueue.flushNow()
                nextSeq to ok
            }
            setFeedback(
                "Simulasi 03:00 terkirim (seq=$seq, upload=${if (flushed) "OK" else "Queued"}). Backend akan tolak OUTSIDE_OPERATING_HOURS.",
            )
            renderTelemetry()
        }
    }

    private fun showEditBackendUrlDialog() {
        val input = EditText(context).apply {
            setText(prefs.backendBaseUrl)
            setSingleLine(true)
            setSelection(text.length)
        }
        AlertDialog.Builder(context)
            .setTitle("Ubah Backend URL")
            .setView(input)
            .setPositiveButton("Simpan") { _, _ ->
                val url = input.text.toString().trim()
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    prefs.backendBaseUrl = url
                    setFeedback("Backend URL disimpan: ${prefs.backendBaseUrl}")
                    renderTelemetry()
                } else {
                    setFeedback("URL tidak valid (harus diawali http:// atau https://)")
                }
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun showResetPairingStep1() {
        AlertDialog.Builder(context)
            .setTitle("Reset Pairing (Langkah 1/2)")
            .setMessage("Hapus status registrasi box ini dan kembali ke layar QR Pairing?")
            .setPositiveButton("Lanjut") { _, _ -> showResetPairingStep2() }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun showResetPairingStep2() {
        AlertDialog.Builder(context)
            .setTitle("Konfirmasi Akhir (Langkah 2/2)")
            .setMessage("Antrean log lokal juga akan dibersihkan. Yakin reset pairing?")
            .setPositiveButton("YA, RESET") { _, _ ->
                prefs.resetPairing()
                logQueue.clear()
                dismiss()
                onPairingReset()
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun setFeedback(msg: String) {
        actionFeedbackText.text = msg
    }

    private fun shortHash(hex: String): String {
        if (hex.length <= 16) return hex
        return "${hex.take(10)}...${hex.takeLast(6)}"
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics,
        ).toInt()
}
