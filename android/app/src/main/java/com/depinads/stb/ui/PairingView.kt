package com.depinads.stb.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R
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
 * TV: Floating navbar + Dark STB Hardware QR Chassis + Warung Hangat step cards (100% D-Pad navigable).
 * Phone: Dark STB Hardware QR Hero + status card + 3 step cards.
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

    private val statusText = TextView(context)
    private val hwInfoText = TextView(context)
    private var ledBar: StbLedBar? = null
    private var topNetBadge: StatusBadge? = null

    private var pollJob: Job? = null
    private var hwJob: Job? = null
    private var signedForHost: String? = null
    private var pairedNotified = false

    init {
        if (context.hasTouchscreen()) buildPhone() else buildTv()
    }

    private fun buildTv() {
        orientation = VERTICAL
        setBackgroundColor(TvColors.BG_CANVAS)
        applyTvOverscanPadding()

        val badge = StatusBadge(context).apply {
            setBadge(
                text = "Memeriksa jaringan...",
                dotColor = TvColors.HIGHLIGHT,
                fillColor = TvColors.TV_BORDER,
                textColor = TvColors.TV_TEXT,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 20,
            )
        }
        topNetBadge = badge
        addView(
            createFloatingTopBar(context, badge),
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(20)
            },
        )

        val split = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        // Left Column: Dark STB Hardware QR Chassis
        val leftCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 24,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(22), dp(18), dp(22), dp(20))
        }

        val bar = createStbHardwareBar(context, "PAIRING", TvColors.HIGHLIGHT)
        ledBar = bar
        leftCol.addView(bar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val qrSizePx = dp(210)
        val qrFrame = LinearLayout(context).apply {
            gravity = Gravity.CENTER
            background = createPanelBg(
                fillColor = Color.WHITE,
                strokeColor = Color.WHITE,
                radiusDp = 14,
                strokeDp = 0f,
                context = context,
            )
            setPadding(dp(12), dp(12), dp(12), dp(12))
        }
        val qrImage = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setImageBitmap(generateQrBitmap(qrPayload(), qrSizePx))
            contentDescription = "QR pendaftaran box"
        }
        qrFrame.addView(qrImage, LayoutParams(qrSizePx, qrSizePx))
        leftCol.addView(
            qrFrame,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(16)
            },
        )

        val codeLabel = TextView(context).apply {
            text = "KODE PAIRING"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Brand.semibold
            letterSpacing = 0.08f
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, dp(6))
        }
        leftCol.addView(codeLabel)

        val codePill = TextView(context).apply {
            text = pairingCode
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            letterSpacing = 0.18f
            gravity = Gravity.CENTER
            background = rounded(TvColors.HIGHLIGHT, 10)
            setPadding(dp(18), dp(4), dp(14), dp(4))
        }
        leftCol.addView(codePill, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))

        val addrText = TextView(context).apply {
            text = "ID Box ${shortAddress(deviceAddress)}"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.MONOSPACE
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, 0)
        }
        leftCol.addView(addrText)

        split.addView(
            leftCol,
            LayoutParams(0, LayoutParams.MATCH_PARENT, 0.42f).apply { marginEnd = dp(24) },
        )

        // Right Column: Warung Hangat Onboarding Panel
        val rightCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val eyebrow = TextView(context).apply {
            text = "PASANG STB"
            setTextColor(TvColors.ACCENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.bold
            letterSpacing = 0.06f
        }
        rightCol.addView(eyebrow)

        val title = TextView(context).apply {
            text = "Daftarkan layar ke akun Host"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            typeface = Brand.display
            letterSpacing = -0.02f
            setPadding(0, dp(4), 0, dp(12))
        }
        rightCol.addView(title)

        listOf(
            "Buka Dashboard Host" to "Masuk dengan akun Google di HP pemilik usaha.",
            "Pilih Pasang Box & Scan QR" to "Scan QR di samping, lalu isi lokasi dan jam buka.",
            "Biarkan box menyala" to "Pendaftaran selesai otomatis dalam beberapa detik.",
        ).forEachIndexed { idx, (stepTitle, stepDetail) ->
            rightCol.addView(
                createStepCard(idx + 1, stepTitle, stepDetail, badgeSizeDp = 32),
                tvRowParams(topMarginPx = if (idx == 0) 0 else dp(8)),
            )
        }

        val statusCard = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 12,
                strokeDp = 1f,
                context = context,
            )
        }
        val accentStrip = View(context).apply {
            background = GradientDrawable().apply {
                setColor(TvColors.ACCENT)
                val r = dp(12).toFloat()
                cornerRadii = floatArrayOf(r, r, 0f, 0f, 0f, 0f, r, r)
            }
        }
        statusCard.addView(accentStrip, LayoutParams(dp(4), LayoutParams.MATCH_PARENT))

        val statusBody = LinearLayout(context).apply {
            orientation = VERTICAL
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        statusText.apply {
            text = "Menunggu scan dari Host..."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.bold
        }
        hwInfoText.apply {
            text = "HDMI: Memeriksa...  |  WiFi: Memeriksa..."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.body
            setPadding(0, dp(2), 0, 0)
        }
        statusBody.addView(statusText)
        statusBody.addView(hwInfoText)
        statusCard.addView(statusBody, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        rightCol.addView(statusCard, tvRowParams(topMarginPx = dp(12)))

        val btnRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.START
        }
        val btnDemoSkip = createTvButton(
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
            label = "Menu Bantuan",
            primary = false,
            onClick = onOpenDiagnostics,
        )
        btnRow.addView(
            btnDemoSkip,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(12)
            },
        )
        btnRow.addView(btnTech, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        rightCol.addView(btnRow, tvRowParams(topMarginPx = dp(14)))

        split.addView(rightCol, LayoutParams(0, LayoutParams.MATCH_PARENT, 0.58f))
        addView(split, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))

        post { btnDemoSkip.requestFocus() }
    }

    /** Phone: Dark STB Hardware QR Hero, live status card, then three numbered step cards. */
    private fun buildPhone() {
        orientation = VERTICAL
        setBackgroundColor(TvColors.BG_CANVAS)
        setPadding(dp(16), 0, dp(16), dp(16))
        fun row(top: Int) = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top) }
        fun wrap(top: Int) = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top) }

        val hero = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 24,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(20), dp(18), dp(20), dp(18))
        }
        val bar = createStbHardwareBar(context, "PAIRING", TvColors.HIGHLIGHT)
        ledBar = bar
        hero.addView(bar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        hero.addView(
            context.text("Scan untuk daftar", 22f, TvColors.TV_TEXT, Brand.display).apply {
                gravity = Gravity.CENTER
                letterSpacing = -0.02f
            },
            wrap(14),
        )

        val qrSizePx = dp(196)
        val qr = ImageView(context).apply {
            setImageBitmap(generateQrBitmap(qrPayload(), qrSizePx))
            background = rounded(Color.WHITE, 14)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            contentDescription = "QR pendaftaran box"
        }
        hero.addView(qr, LayoutParams(dp(220), dp(220)).apply { topMargin = dp(12) })

        hero.addView(
            TextView(context).apply {
                text = pairingCode
                setTextColor(TvColors.TEXT_PRIMARY)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                letterSpacing = 0.2f
                background = rounded(TvColors.HIGHLIGHT, 10)
                setPadding(dp(18), dp(4), dp(14), dp(4))
            },
            wrap(14),
        )
        hero.addView(
            TextView(context).apply {
                text = "ID Box ${shortAddress(deviceAddress)}"
                setTextColor(TvColors.TV_TEXT_MUTED)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                typeface = Typeface.MONOSPACE
            },
            wrap(8),
        )
        addView(hero, row(0))

        val statusCard = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 12,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        val clock = context.iconTile(R.drawable.ic_clock, TvColors.BG_ELEVATED, TvColors.ACCENT, 40, 10)
        ObjectAnimator.ofFloat(clock, View.ROTATION, -10f, 10f).apply {
            duration = 900L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            start()
        }
        statusCard.addView(clock)
        val statusCol = LinearLayout(context).apply { orientation = VERTICAL }
        statusText.apply {
            text = "Menunggu scan dari Host..."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.bold
        }
        hwInfoText.apply {
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Brand.body
        }
        statusCol.addView(statusText)
        statusCol.addView(hwInfoText)
        statusCard.addView(statusCol, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) })
        addView(statusCard, row(12))

        addView(
            context.text("Cara daftar", 18f, TvColors.TEXT_PRIMARY, Brand.display).apply {
                letterSpacing = -0.02f
            },
            row(18),
        )
        listOf(
            "Buka Dashboard Host" to "Masuk dengan akun Google di HP pemilik.",
            "Pilih Pasang Box" to "Scan QR di atas, isi lokasi dan jam buka.",
            "Tunggu sebentar" to "Biarkan box menyala, selesai otomatis.",
        ).forEachIndexed { i, (title, detail) ->
            addView(
                createStepCard(i + 1, title, detail, badgeSizeDp = 34),
                row(10),
            )
        }
        animateIn()
    }

    private fun createStepCard(
        stepNumber: Int,
        title: String,
        detail: String,
        badgeSizeDp: Int,
    ): LinearLayout {
        val card = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 12,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(12), dp(10), dp(14), dp(10))
        }
        val numBadge = TextView(context).apply {
            text = stepNumber.toString()
            setTextColor(TvColors.ON_ACCENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.bold
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(TvColors.ACCENT)
            }
        }
        card.addView(numBadge, LayoutParams(dp(badgeSizeDp), dp(badgeSizeDp)))

        val col = LinearLayout(context).apply { orientation = VERTICAL }
        col.addView(context.text(title, 15f, TvColors.TEXT_PRIMARY, Brand.bold))
        col.addView(context.text(detail, 13f, TvColors.TEXT_SECONDARY, Brand.body))
        card.addView(col, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) })
        return card
    }

    private fun qrPayload(): String = JSONObject().apply {
        put("device", deviceAddress)
        put("code", pairingCode)
    }.toString()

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
            ledBar?.setLed("TERDAFTAR", TvColors.STATUS_OK)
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
                statusText.text = "Mendaftarkan box, mohon tunggu..."
                return
            }
            statusText.text = "Host terhubung. Mengirim identitas box..."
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
                statusText.text = "Mendaftarkan box, mohon tunggu..."
            } else {
                statusText.text = "Gagal menghubungi server. Mencoba ulang..."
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
        // Phones have no HDMI port, so only the connection matters to the person reading this
        hwInfoText.text = if (context.hasTouchscreen()) "Internet: $wifiStr" else "HDMI: $hdmiStr  |  WiFi: $wifiStr"
        topNetBadge?.setBadge(
            text = if (hw.isOnline) "Online" else "Offline",
            dotColor = if (hw.isOnline) TvColors.STATUS_OK else TvColors.HIGHLIGHT,
            fillColor = TvColors.TV_BORDER,
            textColor = TvColors.TV_TEXT,
            strokeColor = TvColors.TV_BORDER,
            radiusDp = 20,
        )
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
