package com.depinads.stb.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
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
 * TV: Floating navbar + dark STB chassis (QR + code) beside a plain numbered step list, status line and actions (D-Pad navigable).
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

        // Left: dark STB chassis holding only what gets scanned or typed (QR + code)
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
            setPadding(dp(24), dp(18), dp(24), dp(24))
        }
        val bar = createStbHardwareBar(context, "PAIRING", TvColors.HIGHLIGHT)
        ledBar = bar
        leftCol.addView(bar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val qrSizePx = dp(168)
        val qrImage = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setImageBitmap(generateQrBitmap(qrPayload(), qrSizePx))
            background = rounded(Color.WHITE, 14)
            setPadding(dp(10), dp(10), dp(10), dp(10))
            contentDescription = "QR pendaftaran box"
        }
        leftCol.addView(
            qrImage,
            LayoutParams(qrSizePx + dp(20), qrSizePx + dp(20)).apply { topMargin = dp(18) },
        )
        leftCol.addView(TextView(context).apply {
            text = "Kode pairing"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.body
            gravity = Gravity.CENTER
            setPadding(0, dp(14), 0, dp(6))
        })
        // Code + copy on one row keeps the chassis short enough for 720p TVs
        val codeRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        codeRow.addView(TextView(context).apply {
            text = pairingCode
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            letterSpacing = 0.16f
            gravity = Gravity.CENTER
            background = rounded(TvColors.HIGHLIGHT, 10)
            setPadding(dp(18), dp(2), dp(14), dp(2))
        }, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(12) })
        codeRow.addView(createTvButton(context, "Salin", darkSurface = true) { copyQrPayload() })
        leftCol.addView(codeRow, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        leftCol.addView(TextView(context).apply {
            text = "ID Box ${shortAddress(deviceAddress)}"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.MONOSPACE
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, 0)
        })

        split.addView(
            leftCol,
            LayoutParams(0, LayoutParams.WRAP_CONTENT, 0.4f).apply { marginEnd = dp(40) },
        )

        // Right: title, plain numbered steps, quiet status line, actions
        val rightCol = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }
        rightCol.addView(TextView(context).apply {
            text = "Daftarkan box ke akun Host"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            typeface = Brand.display
            letterSpacing = -0.02f
        })
        rightCol.addView(TextView(context).apply {
            text = "Butuh kurang dari satu menit."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.body
            setPadding(0, dp(4), 0, 0)
        })

        listOf(
            "Buka Dashboard Host" to "Masuk dengan akun Google pemilik usaha.",
            "Pilih Pasang STB" to "Scan QR, atau tempel data QR dan isi lokasi serta jam buka.",
            "Biarkan box menyala" to "Pendaftaran selesai otomatis dalam beberapa detik.",
        ).forEachIndexed { idx, (stepTitle, stepDetail) ->
            rightCol.addView(
                createStepCard(idx + 1, stepTitle, stepDetail, badgeSizeDp = 28),
                tvRowParams(topMarginPx = if (idx == 0) dp(22) else dp(16)),
            )
        }

        rightCol.addView(
            View(context).apply { setBackgroundColor(TvColors.BORDER) },
            LayoutParams(LayoutParams.MATCH_PARENT, dp(1)).apply { topMargin = dp(22) },
        )
        val statusRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        statusRow.addView(View(context).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(TvColors.HIGHLIGHT)
            }
        }, LayoutParams(dp(10), dp(10)).apply { marginEnd = dp(10) })
        statusText.apply {
            text = "Menunggu scan dari Host..."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.semibold
        }
        statusRow.addView(statusText)
        rightCol.addView(statusRow, tvRowParams(topMarginPx = dp(16)))
        hwInfoText.apply {
            text = "HDMI: Memeriksa...  ·  WiFi: Memeriksa..."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.body
            setPadding(dp(20), dp(4), 0, 0)
        }
        rightCol.addView(hwInfoText)

        val btnRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.START
        }
        val btnDemoSkip = createTvButton(context, "Masuk Mode Demo", primary = true) {
            prefs.demoMode = true
            onDemoSkip()
        }
        val btnParams = { LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(12) } }
        btnRow.addView(btnDemoSkip, btnParams())
        btnRow.addView(createTvButton(context, "Menu Bantuan", onClick = onOpenDiagnostics), btnParams())
        rightCol.addView(btnRow, tvRowParams(topMarginPx = dp(22)))

        split.addView(rightCol, LayoutParams(0, LayoutParams.WRAP_CONTENT, 0.6f))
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
        hero.addView(createTvButton(context, "Salin Data QR", darkSurface = true) { copyQrPayload() }, wrap(12))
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
            gravity = Gravity.TOP
        }
        val numBadge = TextView(context).apply {
            text = stepNumber.toString()
            setTextColor(TvColors.ACCENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Brand.bold
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(TvColors.BG_SURFACE)
                setStroke(dp(2), TvColors.ACCENT)
            }
        }
        card.addView(numBadge, LayoutParams(dp(badgeSizeDp), dp(badgeSizeDp)))

        val col = LinearLayout(context).apply { orientation = VERTICAL }
        col.addView(context.text(title, 15f, TvColors.TEXT_PRIMARY, Brand.bold))
        col.addView(context.text(detail, 13f, TvColors.TEXT_SECONDARY, Brand.body))
        card.addView(col, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) })
        return card
    }

    /** Demo helper: copy the QR JSON so it can be pasted into the web pairing form without a phone (scrcpy syncs clipboard; also logged for adb logcat). */
    private fun copyQrPayload() {
        val payload = qrPayload()
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Data QR Pairing", payload))
        Log.i("PairingView", "QR payload: $payload")
        Toast.makeText(context, "Data QR disalin. Tempel di form Pasang STB.", Toast.LENGTH_SHORT).show()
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
        hwInfoText.text = if (context.hasTouchscreen()) "Internet: $wifiStr" else "HDMI: $hdmiStr  ·  WiFi: $wifiStr"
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
