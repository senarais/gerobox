package com.depinads.stb.ui

import android.app.AlertDialog
import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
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
import com.depinads.stb.R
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
 * TV: shown as a dialog (OK/Enter 5x), floating dark top bar + Warung Hangat cards, 100% D-Pad navigable.
 * Phone: never shown as a dialog; [content] is embedded as a page above the bottom navbar.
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

    private val btnDemo: View
    private val btnBypassHdmi: View
    private val btnOpMode: View

    val content: View

    // Phones show the general condition as tiles; technician details open on tap
    private var showTech = false
    private val tileValues = mutableListOf<TextView>()

    init {
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        setCancelable(true)

        val phone = context.hasTouchscreen()
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(TvColors.BG_CANVAS)
            if (phone) {
                setPadding(dp(16), dp(4), dp(16), 0)
            } else {
                applyTvOverscanPadding()
            }
        }

        if (!phone) {
            val topRight = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val topLabel = TextView(context).apply {
                text = "Menu Bantuan"
                setTextColor(TvColors.TV_TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                typeface = Brand.bold
                setPadding(0, 0, dp(12), 0)
            }
            val btnTopClose = createTvButton(
                context = context,
                label = "Tutup",
                primary = false,
                darkSurface = true,
                onClick = { dismiss() },
            )
            topRight.addView(topLabel)
            topRight.addView(btnTopClose)
            root.addView(
                createFloatingTopBar(context, topRight),
                tvRowParams().apply { bottomMargin = dp(14) },
            )
        }

        // `.ok-msg` style feedback bar (BG_SURFACE + 1dp BORDER + 4dp left STATUS_OK bar)
        val feedbackBar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 10,
                strokeDp = 1f,
                context = context,
            )
        }
        feedbackBar.addView(
            View(context).apply {
                background = GradientDrawable().apply {
                    setColor(TvColors.STATUS_OK)
                    val r = dp(10).toFloat()
                    cornerRadii = floatArrayOf(r, r, 0f, 0f, 0f, 0f, r, r)
                }
            },
            LinearLayout.LayoutParams(dp(4), LinearLayout.LayoutParams.MATCH_PARENT),
        )
        actionFeedbackText = TextView(context).apply {
            text = "Siap. Pilih salah satu tombol."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (phone) 14f else 13.5f)
            typeface = Brand.semibold
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        feedbackBar.addView(actionFeedbackText, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(feedbackBar, tvRowParams().apply { bottomMargin = dp(12) })

        val body = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
        }

        // Left Column: Live Telemetry + PixelCopy preview
        val leftCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 12,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }

        val telTitle = TextView(context).apply {
            text = "Kondisi box"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (phone) 18f else 16f)
            typeface = if (phone) Brand.display else Brand.bold
        }
        leftCol.addView(telTitle)

        telemetryText = TextView(context).apply {
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.MONOSPACE
            setLineSpacing(dp(4).toFloat(), 1f)
            setPadding(0, dp(10), 0, dp(12))
        }
        leftCol.addView(telemetryText)

        previewContainer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_CANVAS,
                strokeColor = TvColors.BORDER,
                radiusDp = 10,
                strokeDp = 1f,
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

        if (phone) {
            // General condition as unified Warung Hangat tiles; technician text stays folded below them
            leftCol.removeView(telemetryText)
            leftCol.removeView(previewContainer)
            leftCol.background = null
            leftCol.setPadding(0, 0, 0, 0)
            telTitle.letterSpacing = -0.02f
            var tileRow: LinearLayout? = null
            fun tile(icon: Int, label: String) {
                val current = tileRow?.takeIf { it.childCount < 2 } ?: LinearLayout(context).also {
                    tileRow = it
                    leftCol.addView(it, tvRowParams(dp(10)))
                }
                val card = LinearLayout(context).apply {
                    gravity = Gravity.CENTER_VERTICAL
                    background = createPanelBg(
                        fillColor = TvColors.BG_SURFACE,
                        strokeColor = TvColors.BORDER,
                        radiusDp = 12,
                        strokeDp = 1f,
                        context = context,
                    )
                    setPadding(dp(10), dp(10), dp(10), dp(10))
                }
                card.addView(context.iconTile(icon, TvColors.BG_ELEVATED, TvColors.ACCENT, 38, 10))
                val col = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
                val value = context.text("-", 14f, TvColors.TEXT_PRIMARY, Brand.bold)
                col.addView(value)
                col.addView(context.text(label, 11.5f, TvColors.TEXT_SECONDARY, Brand.body))
                card.addView(
                    col,
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(8) },
                )
                tileValues += value
                current.addView(
                    card,
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply {
                        if (current.childCount == 0) marginEnd = dp(5) else marginStart = dp(5)
                    },
                )
            }
            // order must match renderTelemetry()
            tile(R.drawable.ic_check, "Pendaftaran")
            tile(R.drawable.ic_wifi, "Internet")
            tile(R.drawable.ic_hdmi, "Kabel HDMI")
            tile(R.drawable.ic_clock, "Jam buka")
            tile(R.drawable.ic_send, "Antre kirim")
            tile(R.drawable.ic_storage, "Iklan tersimpan")

            val techToggle = context.text("Lihat info teknis \u25BE", 14f, TvColors.ACCENT, Brand.bold).apply {
                setPadding(0, dp(14), 0, dp(6))
            }
            techToggle.setOnClickListener {
                showTech = !showTech
                techToggle.text = if (showTech) "Tutup info teknis \u25B4" else "Lihat info teknis \u25BE"
                telemetryText.visibility = if (showTech) View.VISIBLE else View.GONE
                renderTelemetry()
            }
            telemetryText.visibility = View.GONE
            leftCol.addView(techToggle)
            leftCol.addView(telemetryText)
            leftCol.addView(previewContainer)
        }

        // Right Column: Scrollable D-Pad Controls
        val scroll = ScrollView(context).apply {
            isVerticalScrollBarEnabled = true
        }
        val controls = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }

        var row: LinearLayout? = null
        fun section(title: String) {
            row = null
            controls.addView(
                TextView(context).apply {
                    text = if (phone) title else title.uppercase()
                    setTextColor(if (phone) TvColors.TEXT_PRIMARY else TvColors.ACCENT)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, if (phone) 18f else 13f)
                    typeface = if (phone) Brand.display else Brand.bold
                    if (!phone) letterSpacing = 0.06f else letterSpacing = -0.02f
                    setPadding(0, dp(14), 0, dp(2))
                },
            )
        }

        fun action(
            icon: Int,
            label: String,
            description: String,
            tint: Int = TvColors.BG_ELEVATED,
            primary: Boolean = false,
            danger: Boolean = false,
            toggle: Boolean = false,
            onClick: () -> Unit,
        ): View {
            if (!phone) {
                val button = createTvButton(context, label, primary, danger, onClick = onClick)
                controls.addView(button, tvRowParams(dp(8)))
                return button
            }
            val card = HelpCard(context, icon, label, description, tint, danger, toggle, onClick)
            val current = row?.takeIf { it.childCount < 2 } ?: LinearLayout(context).also {
                it.weightSum = 2f // a lone card stays half width
                row = it
                controls.addView(it, tvRowParams(dp(10)))
            }
            current.addView(
                card,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply {
                    if (current.childCount == 0) marginEnd = dp(5) else marginStart = dp(5)
                },
            )
            return card
        }

        section("Pengaturan")
        btnDemo = action(R.drawable.ic_nav_demo, "Mode demo", "Iklan tampil lebih sering", primary = true, toggle = true) {
            prefs.demoMode = !prefs.demoMode
            updateToggleLabels()
            setFeedback("Mode demo ${if (prefs.demoMode) "dinyalakan" else "dimatikan"}.")
        }

        btnBypassHdmi = action(R.drawable.ic_hdmi, "Abaikan cek HDMI", "Untuk coba di HP", toggle = true) {
            prefs.bypassHdmiCheck = !prefs.bypassHdmiCheck
            updateToggleLabels()
            onModeChanged()
            setFeedback(if (prefs.bypassHdmiCheck) "Cek HDMI diabaikan." else "Cek HDMI aktif lagi.")
        }

        btnOpMode = action(R.drawable.ic_layers, "Iklan di atas app lain", "Muncul saat buka YouTube dll", toggle = true) {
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
            setFeedback("Cara tampil iklan sudah diganti.")
        }
        section("Cek dan coba")

        action(R.drawable.ic_refresh, "Ambil iklan terbaru", "Perbarui daftar iklan") {
            setFeedback("Mengambil iklan...")
            scope.launch {
                val res = withContext(Dispatchers.IO) { adScheduler.syncPlaylist(deviceAddress) }
                setFeedback("Selesai: ${res.campaigns.size} iklan untuk ${res.venueName}.")
                renderTelemetry()
            }
        }

        action(R.drawable.ic_wifi, "Cek koneksi ke server", "Pastikan box tersambung") {
            setFeedback("Menghubungi server...")
            scope.launch {
                val res = withContext(Dispatchers.IO) { heartbeatManager.forceHeartbeat() }
                setFeedback(
                    if (res != null) "Server tersambung."
                    else "Gagal tersambung. Cek internet atau alamat server.",
                )
                renderTelemetry()
            }
        }

        action(R.drawable.ic_lbar, "Contoh iklan di pinggir layar", "Tampil 10 detik") {
            AdOverlayService.showAdOverlay(
                context = context,
                format = AdOverlayService.FORMAT_LBAR,
                title = "Test L-Bar Ad",
                mediaPath = null,
                durationSec = 10,
            )
            setFeedback("Menampilkan contoh iklan (10 detik)...")
        }

        action(R.drawable.ic_fullscreen, "Contoh iklan layar penuh", "Tampil 10 detik") {
            AdOverlayService.showAdOverlay(
                context = context,
                format = AdOverlayService.FORMAT_FULLSCREEN,
                title = "Test Fullscreen Ad",
                mediaPath = null,
                durationSec = 10,
            )
            setFeedback("Menampilkan contoh iklan (10 detik)...")
        }

        action(R.drawable.ic_camera, "Ambil foto layar (bukti tayang)", "Cek hasil tangkapan layar") {
            runPixelCopyTest()
        }

        action(R.drawable.ic_moon, "Tes iklan jam 3 pagi (harus ditolak)", "Uji aturan jam buka") {
            runSimulate0300Log()
        }

        section("Lanjutan")
        action(R.drawable.ic_link, "Ubah alamat server", "Khusus teknisi") {
            showEditBackendUrlDialog()
        }

        action(R.drawable.ic_gear, "Pengaturan Android", "WiFi, jam, dan lainnya") {
            try {
                context.startActivity(Intent(Settings.ACTION_SETTINGS))
            } catch (e: Exception) {
                setFeedback("Gagal buka Settings: ${e.message}")
            }
        }

        action(R.drawable.ic_trash, "Hapus pendaftaran box", "Daftar ulang dari awal", danger = true) {
            showResetPairingStep1()
        }

        if (phone) {
            // one scrolling page: box condition first, then the card grid
            val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
            column.addView(leftCol, tvRowParams())
            column.addView(controls, tvRowParams())
            controls.setPadding(0, 0, 0, dp(16))
            scroll.addView(column)
            controls.animateIn()
            body.addView(scroll, tvRowParams())
        } else {
            body.addView(
                leftCol,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 0.46f).apply {
                    marginEnd = dp(20)
                },
            )
            scroll.addView(controls)
            body.addView(scroll, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 0.54f))
        }

        root.addView(body, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        content = root

        updateToggleLabels()
        renderTelemetry()
        btnDemo.post { btnDemo.requestFocus() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(content)
        window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onStart() {
        super.onStart()
        startRefreshing()
    }

    override fun onStop() {
        release()
        super.onStop()
    }

    fun startRefreshing() {
        refreshJob = scope.launch {
            while (isActive) {
                renderTelemetry()
                delay(1_500L)
            }
        }
    }

    fun release() {
        refreshJob?.cancel()
        refreshJob = null
        scope.cancel()
    }

    private fun updateToggleLabels() {
        setToggle(btnDemo, "Mode demo (iklan lebih sering)", prefs.demoMode)
        setToggle(btnBypassHdmi, "Abaikan cek HDMI (untuk coba di HP)", prefs.bypassHdmiCheck)
        setToggle(btnOpMode, "Iklan di atas aplikasi lain", prefs.operationMode == AppPrefs.MODE_OVERLAY)
    }

    private fun setToggle(view: View, label: String, on: Boolean) {
        when (view) {
            is HelpCard -> view.setOn(on)
            is Button -> view.text = "$label: ${if (on) "NYALA" else "MATI"}"
        }
    }

    private fun renderTelemetry() {
        val hw = hardwareMonitor.state.value
        val cacheMb = mediaCache.cacheSizeBytes() / (1024.0 * 1024.0)
        val statusLabel = if (prefs.isRegistered) "Sudah terdaftar" else "Belum terdaftar"
        val hdmiStatus = if (hw.hdmiConnected) "Terhubung" else "Tidak terhubung"
        val bypassTag = if (prefs.bypassHdmiCheck) " (diabaikan)" else ""
        val wifiStatus = if (hw.isOnline) "Tersambung" else "Tidak tersambung"

        if (tileValues.isNotEmpty()) {
            listOf(
                statusLabel,
                wifiStatus,
                if (prefs.bypassHdmiCheck) "Diabaikan" else hdmiStatus,
                "%02d-%02d".format(prefs.openHour, prefs.closeHour),
                "${logQueue.pendingCount()} laporan",
                "%.1f MB".format(cacheMb),
            ).forEachIndexed { i, value -> tileValues[i].text = value }
        }

        telemetryText.text = buildString {
            if (tileValues.isEmpty()) {
                appendLine("Pendaftaran: $statusLabel")
                appendLine("Internet: $wifiStatus ${hw.wifiSsid}")
                appendLine("Kabel HDMI: $hdmiStatus$bypassTag")
                appendLine("Jam buka: %02d:00-%02d:00".format(prefs.openHour, prefs.closeHour))
                appendLine("Laporan tayang belum terkirim: ${logQueue.pendingCount()}")
                appendLine("Penyimpanan iklan: %.1f MB dari 500 MB".format(cacheMb))
                appendLine()
            }
            appendLine("Info teknis (untuk teknisi)")
            appendLine("Device: $deviceAddress")
            appendLine("Chain: ${Eip712Signer.DEFAULT_CHAIN_ID}")
            appendLine("HPD: ${hw.hpdRaw}")
            appendLine("TV EDID: ${hw.edidLabel}")
            appendLine("EDID hash: ${shortHash(hw.edidHash)}")
            appendLine("BSSID: ${hw.wifiBssid.ifBlank { "-" }} | ${shortHash(hw.wifiBssidHash)}")
            appendLine("Jam sekarang: %02d:00 | offset %dms".format(adScheduler.currentLocalHour(), prefs.serverTimeOffsetMs))
            appendLine("Last seq: ${prefs.lastSeq}")
            appendLine("Registry: ${shortHash(prefs.registryAddress)}")
            append("Server: ${prefs.backendBaseUrl}")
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
            .setMessage("Identitas box baru (QR baru) akan dibuat dan antrean log lokal dibersihkan. Yakin reset pairing?")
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
