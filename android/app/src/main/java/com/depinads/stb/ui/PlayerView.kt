package com.depinads.stb.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.SurfaceView
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import com.depinads.stb.R
import com.depinads.stb.core.AppPrefs
import com.depinads.stb.crypto.Eip712Signer
import com.depinads.stb.hardware.CaptureResult
import com.depinads.stb.hardware.HardwareMonitor
import com.depinads.stb.hardware.HardwareState
import com.depinads.stb.hardware.ScreenCapturer
import com.depinads.stb.network.ApiClient
import com.depinads.stb.network.CampaignItem
import com.depinads.stb.network.HeartbeatManager
import com.depinads.stb.network.LogQueue
import com.depinads.stb.network.PlayLogPayload
import com.depinads.stb.network.SignedPlayLog
import com.depinads.stb.playback.AdOverlayService
import com.depinads.stb.playback.AdScheduler
import com.depinads.stb.playback.MediaCache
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
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Page 4: Main Player Screen (Warung Hangat + Dark TV Hardware Chassis).
 * Supports 4 automatic states:
 *   4A: Entertainment / Ambient mode (floating top bar + clock/venue + dark STB status card)
 *   4B: Paid Ad Injection 15s (Fullscreen or 16:9 Squeeze-Back L-Bar in Dedicated Mode;
 *       HDMI check at 0/7/15s, PixelCopy at sec 5, EIP-712 PlayLog signing on 100% completion)
 *   4C: Outside Operating Hours (dark Mode TV standby clock, ads paused)
 *   4D: HDMI Disconnected Guard (immediate ad abort + emergency heartbeat alert)
 * Plus top-right "Offline (mode cache)" tag shown ONLY when !hwState.isOnline.
 */
class PlayerView(
    context: Context,
    private val deviceAddress: String,
    private val prefs: AppPrefs,
    private val signer: Eip712Signer,
    private val hardwareMonitor: HardwareMonitor,
    private val screenCapturer: ScreenCapturer,
    private val apiClient: ApiClient,
    private val heartbeatManager: HeartbeatManager,
    private val logQueue: LogQueue,
    private val mediaCache: MediaCache,
    private val adScheduler: AdScheduler,
) : FrameLayout(context) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    // Stage holds entertainment/media content and squeezes cleanly to 16:9 top-left during L-Bar
    private val contentStage: FrameLayout
    val videoSurfaceView: SurfaceView
    private val imageView: ImageView
    private val ambientView: LinearLayout
    private val ambientClockText: TextView
    private val ambientVenueText: TextView
    private val demoAdCard: LinearLayout
    private val demoAdTitle: TextView
    private val demoAdSub: TextView
    private val lbarContainer: FrameLayout
    private val lbarTitle: TextView
    private val lbarCountdown: TextView
    private val adBadge: TextView
    private val entertainmentHud: TextView
    private val closedOverlay: LinearLayout
    private val closedClockText: TextView
    private val closedReasonText: TextView
    private val hdmiGuardOverlay: LinearLayout
    private val hdmiGuardDetail: TextView
    private val offlineBadge: TextView

    private var tvLiveBadge: StatusBadge? = null
    private var tvStatusBar: StbLedBar? = null
    private var tvHoursValue: TextView? = null
    private var tvNetValue: TextView? = null
    private var tvModeValue: TextView? = null

    private var phoneLedBar: StbLedBar? = null
    private var idleGreeting: TextView? = null
    private var idleNet: TextView? = null
    private var idleHours: TextView? = null
    private var idleReports: TextView? = null

    private val lbarRightWidthPx: Int
    private val lbarBottomHeightPx: Int

    private var exoPlayer: ExoPlayer? = null
    private var activeVideoCampaign: CampaignItem? = null
    private var videoPlaybackError = false
    private var isPlayingVideo = false

    private var hwJob: Job? = null
    private var clockJob: Job? = null
    private var syncJob: Job? = null
    private var schedulerJob: Job? = null

    @Volatile
    private var adAbortedByHdmi = false
    private var lastHdmiConnected: Boolean? = null
    private val capturedFirstPlayIds = mutableSetOf<Long>()

    private val timeFmt = SimpleDateFormat("HH:mm", Locale.getDefault()).apply {
        timeZone = TimeZone.getTimeZone("Asia/Jakarta")
    }

    init {
        setBackgroundColor(TvColors.BG_CANVAS)
        val dm = resources.displayMetrics
        val safeH = (dm.widthPixels * 0.05f).toInt().coerceAtLeast(dp(36))
        val safeV = (dm.heightPixels * 0.05f).toInt().coerceAtLeast(dp(24))
        val phone = context.hasTouchscreen()

        // Exact 18% squeeze-back proportions preserve 16:9 aspect ratio inside contentStage
        lbarRightWidthPx = (dm.widthPixels * 0.18f).toInt().coerceAtLeast(dp(180))
        lbarBottomHeightPx = (dm.heightPixels * 0.18f).toInt().coerceAtLeast(dp(96))

        // Content stage (full screen normally; shrinks cleanly to top-left 82%x82% on L-Bar)
        contentStage = FrameLayout(context).apply {
            setBackgroundColor(TvColors.BG_CANVAS)
        }

        // 1. Direct SurfaceView for hardware Amlogic decoding + PixelCopy compatibility
        videoSurfaceView = SurfaceView(context).apply {
            visibility = View.GONE
        }
        contentStage.addView(videoSurfaceView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 2. ImageView for static image ads
        imageView = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setBackgroundColor(TvColors.TV_BG)
            visibility = View.GONE
        }
        contentStage.addView(imageView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 3. State 4A: Ambient / Entertainment fallback view
        ambientView = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(TvColors.BG_CANVAS)
        }
        ambientClockText = TextView(context).apply {
            text = "--:--"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 84f)
            typeface = Brand.display
            letterSpacing = -0.03f
        }
        ambientVenueText = TextView(context).apply {
            text = prefs.venueName
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            typeface = Brand.bold
        }
        if (phone) {
            buildPhoneIdle()
        } else {
            buildTvAmbient(safeH, safeV)
        }
        contentStage.addView(ambientView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 4. Dark Mode TV Demo Ad Card (when cached file unavailable in offline/demo fallback)
        demoAdCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setBackgroundColor(TvColors.TV_BG)
            setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        demoAdCard.addView(
            createStbHardwareBar(context, "DEMO AD", TvColors.ACCENT_BRIGHT),
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(24)
            },
        )
        val demoLogo = ImageView(context).apply {
            setImageResource(R.drawable.logo_gerobox_gelap)
            adjustViewBounds = true
            contentDescription = "Gerobox"
        }
        demoAdCard.addView(
            demoLogo,
            LinearLayout.LayoutParams(dp(150), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(18)
            },
        )
        val adSponsorLabel = TextView(context).apply {
            text = "Slot iklan terverifikasi (Mode Demo)"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.semibold
            setPadding(0, 0, 0, dp(8))
        }
        demoAdTitle = TextView(context).apply {
            text = "Gerobox"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 44f)
            typeface = Brand.display
            letterSpacing = -0.02f
            setPadding(0, 0, 0, dp(10))
        }
        demoAdSub = TextView(context).apply {
            text = "Slot Iklan Aktif"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Brand.body
        }
        demoAdCard.addView(adSponsorLabel)
        demoAdCard.addView(demoAdTitle)
        demoAdCard.addView(demoAdSub)
        contentStage.addView(demoAdCard, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        addView(contentStage, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 5. Dedicated Mode 16:9 Squeeze-Back L-Bar Frame (matches `.tv.lbar`)
        lbarContainer = FrameLayout(context).apply {
            setBackgroundColor(Color.TRANSPARENT)
            visibility = View.GONE
        }
        val lbarRightShell = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(TvColors.TV_SURFACE)
        }
        lbarRightShell.addView(
            View(context).apply { setBackgroundColor(TvColors.ACCENT_BRIGHT) },
            LinearLayout.LayoutParams(dp(2), LinearLayout.LayoutParams.MATCH_PARENT),
        )
        val lbarRight = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setPadding(dp(18), dp(24), dp(18), dp(24))
        }
        lbarRight.addView(createSignalRule(context, widthDp = 36))
        val lbarBadge = TextView(context).apply {
            text = "Iklan sponsor"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.semibold
            setPadding(0, dp(12), 0, dp(4))
        }
        lbarTitle = TextView(context).apply {
            text = "Campaign"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Brand.display
        }
        lbarRight.addView(lbarBadge)
        lbarRight.addView(lbarTitle)
        lbarRightShell.addView(lbarRight, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))
        lbarContainer.addView(
            lbarRightShell,
            LayoutParams(lbarRightWidthPx, LayoutParams.MATCH_PARENT, Gravity.END or Gravity.TOP).apply {
                bottomMargin = lbarBottomHeightPx
            },
        )

        val lbarBottomShell = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(TvColors.TV_SURFACE)
        }
        lbarBottomShell.addView(
            View(context).apply { setBackgroundColor(TvColors.ACCENT_BRIGHT) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(2)),
        )
        val lbarBottom = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(safeH, dp(10), safeH, dp(10))
        }
        val lbarLogo = ImageView(context).apply {
            setImageResource(R.drawable.logo_gerobox_gelap)
            adjustViewBounds = true
            contentDescription = "Gerobox"
        }
        val lbarFooter = TextView(context).apply {
            text = "Layar iklan terverifikasi"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Brand.semibold
        }
        lbarCountdown = TextView(context).apply {
            text = "Iklan 0:15"
            setTextColor(TvColors.ON_ACCENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Brand.bold
            background = createPanelBg(
                fillColor = TvColors.ACCENT_BRIGHT,
                strokeColor = TvColors.ACCENT_BRIGHT,
                radiusDp = 20,
                strokeDp = 0f,
                context = context,
            )
            setPadding(dp(14), dp(6), dp(14), dp(6))
        }
        lbarBottom.addView(
            lbarLogo,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(28)).apply {
                marginEnd = dp(14)
            },
        )
        lbarBottom.addView(lbarFooter, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        lbarBottom.addView(lbarCountdown)
        lbarBottomShell.addView(lbarBottom, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        lbarContainer.addView(lbarBottomShell, LayoutParams(LayoutParams.MATCH_PARENT, lbarBottomHeightPx, Gravity.BOTTOM))
        addView(lbarContainer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 6. Bottom-left Ad Countdown Tag (dark Mode TV pill with vermilion border)
        adBadge = TextView(context).apply {
            text = "Iklan 0:15"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Brand.bold
            background = createPanelBg(
                fillColor = TvColors.TV_SURFACE,
                strokeColor = TvColors.ACCENT_BRIGHT,
                radiusDp = 20,
                strokeDp = 1.5f,
                context = context,
            )
            setPadding(dp(14), dp(7), dp(14), dp(7))
            visibility = View.GONE
        }
        addView(
            adBadge,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START).apply {
                marginStart = safeH
                bottomMargin = safeV
            },
        )

        // 7. Sleek dark HUD pill (kept hidden while ambientView displays the full TV idle layout)
        entertainmentHud = TextView(context).apply {
            text = "--:-- | ${prefs.venueName}"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.semibold
            background = createPanelBg(
                fillColor = TvColors.TV_SURFACE,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 20,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(14), dp(6), dp(14), dp(6))
            visibility = View.GONE
        }
        if (!phone) {
            addView(
                entertainmentHud,
                LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
                    marginEnd = safeH
                    bottomMargin = safeV
                },
            )
        }

        // 8. State 4C: Outside Operating Hours low-glare standby clock
        closedOverlay = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(TvColors.TV_BG)
            setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        closedClockText = TextView(context).apply {
            text = "--:--"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 76f)
            typeface = Brand.display
            letterSpacing = -0.03f
        }
        closedReasonText = TextView(context).apply {
            text = "Di luar jam operasional (09:00-22:00). Iklan berbayar dijeda."
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Brand.body
            setPadding(0, dp(8), 0, 0)
        }
        if (phone) {
            styleClosedForPhone()
        } else {
            closedOverlay.addView(
                createStbHardwareBar(context, "STANDBY", TvColors.HIGHLIGHT),
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
            )
            val closedLogo = ImageView(context).apply {
                setImageResource(R.drawable.logo_gerobox_gelap)
                adjustViewBounds = true
                contentDescription = "Gerobox"
            }
            closedOverlay.addView(
                closedLogo,
                LinearLayout.LayoutParams(dp(140), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(18)
                },
            )
            closedOverlay.addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
            closedOverlay.addView(closedClockText)
            closedOverlay.addView(closedReasonText)
        }
        addView(closedOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 9. State 4D: HDMI Disconnected Guard Banner (Warung Hangat cream canvas + centered alert card)
        hdmiGuardOverlay = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(TvColors.BG_CANVAS)
            if (phone) setPadding(dp(20), dp(12), dp(20), dp(12)) else setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        val hdmiCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.ERR_BG,
                strokeColor = TvColors.STATUS_ERR,
                radiusDp = 16,
                strokeDp = 1.5f,
                context = context,
            )
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }
        val hdmiBadge = StatusBadge(context).apply {
            setBadge(
                text = "TV tidak terdeteksi",
                dotColor = TvColors.STATUS_ERR,
                fillColor = TvColors.BG_SURFACE,
                textColor = TvColors.STATUS_ERR,
                strokeColor = TvColors.STATUS_ERR,
                radiusDp = 20,
            )
        }
        hdmiCard.addView(hdmiBadge, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        val hdmiHeading = TextView(context).apply {
            text = "Iklan dijeda dulu"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (phone) 24f else 30f)
            typeface = Brand.display
            letterSpacing = -0.02f
            setPadding(0, dp(16), 0, dp(10))
        }
        hdmiGuardDetail = TextView(context).apply {
            text = "Sambungkan kabel HDMI dari box ke TV. Iklan akan lanjut otomatis."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Brand.body
        }
        // Phones only: a TV box has a real HDMI port to plug back in
        if (phone) {
            hdmiGuardDetail.append(
                "\n\nSedang mencoba di HP? HP tidak punya HDMI. Buka Menu Bantuan, lalu nyalakan \"Abaikan cek HDMI\".",
            )
        }
        hdmiCard.addView(hdmiHeading)
        hdmiCard.addView(hdmiGuardDetail)
        hdmiGuardOverlay.addView(
            hdmiCard,
            LayoutParams(if (phone) LayoutParams.MATCH_PARENT else dp(720), LayoutParams.WRAP_CONTENT),
        )
        addView(hdmiGuardOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 10. Top-right Offline micro-tag (visible ONLY when !hwState.isOnline)
        offlineBadge = TextView(context).apply {
            text = "Offline (mode cache)"
            setTextColor(TvColors.STATUS_WARN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.bold
            background = createPanelBg(
                fillColor = TvColors.WARN_BG,
                strokeColor = TvColors.STATUS_WARN,
                radiusDp = 20,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(12), dp(6), dp(12), dp(6))
            visibility = View.GONE
        }
        addView(
            offlineBadge,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                marginEnd = if (phone) dp(16) else safeH
                topMargin = if (phone) dp(12) else safeV + dp(62)
            },
        )
    }

    private fun buildTvAmbient(safeH: Int, safeV: Int) {
        ambientView.setPadding(safeH, safeV, safeH, safeV)

        val liveBadge = StatusBadge(context).apply {
            setBadge(
                text = "LIVE",
                dotColor = TvColors.STATUS_OK,
                fillColor = TvColors.TV_BORDER,
                textColor = TvColors.TV_TEXT,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 20,
            )
        }
        tvLiveBadge = liveBadge
        ambientView.addView(
            createFloatingTopBar(context, liveBadge),
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )

        ambientView.addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))

        val bottomSplit = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
        }

        val leftCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM or Gravity.START
        }
        ambientClockText.setPadding(0, 0, 0, dp(2))
        val ambientHint = TextView(context).apply {
            text = "Menunggu iklan berikutnya. Tekan OK 5x cepat pada remote untuk Menu Bantuan."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Brand.body
            setPadding(0, dp(12), 0, 0)
        }
        leftCol.addView(ambientClockText)
        leftCol.addView(ambientVenueText)
        leftCol.addView(ambientHint)
        bottomSplit.addView(
            leftCol,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.60f).apply {
                marginEnd = dp(24)
            },
        )

        val statusCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 20,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(18), dp(16), dp(18), dp(16))
        }
        val stbBar = createStbHardwareBar(context, "SIAP TAYANG", TvColors.STATUS_OK)
        tvStatusBar = stbBar
        statusCard.addView(stbBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        statusCard.addView(
            View(context).apply { setBackgroundColor(TvColors.TV_BORDER) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)).apply {
                topMargin = dp(12)
                bottomMargin = dp(10)
            },
        )

        fun statusRow(label: String, topMarginDp: Int = 6): TextView {
            val row = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val lbl = TextView(context).apply {
                text = label
                setTextColor(TvColors.TV_TEXT_MUTED)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Brand.semibold
            }
            val valView = TextView(context).apply {
                text = "-"
                setTextColor(TvColors.TV_TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Brand.bold
            }
            row.addView(lbl, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(valView)
            statusCard.addView(
                row,
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = dp(topMarginDp)
                },
            )
            return valView
        }

        tvHoursValue = statusRow("Jam buka", topMarginDp = 0)
        tvNetValue = statusRow("Internet")
        tvModeValue = statusRow("Mode")

        bottomSplit.addView(
            statusCard,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.40f),
        )
        ambientView.addView(bottomSplit, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    }

    fun start() {
        ensureExoPlayer()

        if (prefs.operationMode == AppPrefs.MODE_OVERLAY) {
            AdOverlayService.startService(context)
        }

        if (hwJob?.isActive != true) {
            hwJob = scope.launch {
                hardwareMonitor.state.collectLatest { hw ->
                    handleHardwareState(hw)
                }
            }
        }

        if (clockJob?.isActive != true) {
            clockJob = scope.launch {
                while (isActive) {
                    updateClocks()
                    delay(1_000L)
                }
            }
        }

        if (syncJob?.isActive != true) {
            syncJob = scope.launch {
                while (isActive) {
                    withContext(Dispatchers.IO) {
                        if (prefs.registryAddress == Eip712Signer.DEFAULT_REGISTRY_ADDRESS) {
                            apiClient.getPairingStatus(deviceAddress)?.registryAddress
                                ?.takeIf { it.isNotBlank() }
                                ?.let { prefs.registryAddress = it }
                        }
                        adScheduler.syncPlaylist(deviceAddress)
                    }
                    delay(if (prefs.demoMode) 15_000L else 60_000L)
                }
            }
        }

        if (schedulerJob?.isActive != true) {
            schedulerJob = scope.launch {
                runPlaybackLoop()
            }
        }
    }

    fun stop() {
        schedulerJob?.cancel()
        schedulerJob = null
        syncJob?.cancel()
        syncJob = null
        clockJob?.cancel()
        clockJob = null
        hwJob?.cancel()
        hwJob = null
        setLbarSqueeze(false)
        stopExoPlayback()
        releaseExoPlayer()
    }

    fun release() {
        stop()
        scope.cancel()
    }

    fun getActiveCaptureSurface(): SurfaceView? =
        if (isPlayingVideo && videoSurfaceView.visibility == View.VISIBLE) videoSurfaceView else null

    /**
     * Squeezes contentStage into the top-left 16:9 viewport (82% x 82%) when Dedicated L-Bar is active,
     * preserving 100% of the entertainment content with zero cropping.
     */
    private fun setLbarSqueeze(enabled: Boolean) {
        val lp = contentStage.layoutParams as LayoutParams
        val targetRight = if (enabled) lbarRightWidthPx else 0
        val targetBottom = if (enabled) lbarBottomHeightPx else 0
        if (lp.rightMargin != targetRight || lp.bottomMargin != targetBottom) {
            lp.rightMargin = targetRight
            lp.bottomMargin = targetBottom
            contentStage.layoutParams = lp
        }
    }

    private fun ensureExoPlayer() {
        if (exoPlayer != null) return
        val player = ExoPlayer.Builder(context).build().apply {
            setVideoSurfaceView(videoSurfaceView)
            addListener(
                object : Player.Listener {
                    override fun onPlayerError(error: PlaybackException) {
                        Log.e(TAG, "ExoPlayer error: ${error.message}")
                        videoPlaybackError = true
                        activeVideoCampaign?.let { failed ->
                            scope.launch(Dispatchers.IO) {
                                mediaCache.deleteCorrupt(failed.mediaHash)
                            }
                        }
                        stopExoPlayback()
                    }
                },
            )
        }
        exoPlayer = player
    }

    private fun stopExoPlayback() {
        isPlayingVideo = false
        try {
            exoPlayer?.stop()
            exoPlayer?.clearMediaItems()
        } catch (_: Exception) {
        }
        videoSurfaceView.visibility = View.GONE
    }

    private fun releaseExoPlayer() {
        try {
            exoPlayer?.clearVideoSurfaceView(videoSurfaceView)
            exoPlayer?.release()
        } catch (_: Exception) {
        }
        exoPlayer = null
    }

    private fun handleHardwareState(hw: HardwareState) {
        offlineBadge.visibility = if (hw.isOnline) View.GONE else View.VISIBLE
        tvLiveBadge?.setBadge(
            text = if (hw.isOnline) "LIVE" else "OFFLINE",
            dotColor = if (hw.isOnline) TvColors.STATUS_OK else TvColors.HIGHLIGHT,
            fillColor = TvColors.TV_BORDER,
            textColor = TvColors.TV_TEXT,
            strokeColor = TvColors.TV_BORDER,
            radiusDp = 20,
        )
        tvNetValue?.text = if (hw.isOnline) hw.wifiSsid.ifBlank { "Online" } else "Offline"

        val effectiveHdmi = hw.hdmiConnected || prefs.bypassHdmiCheck
        if (!effectiveHdmi) {
            adAbortedByHdmi = true
            showHdmiGuard()
            if (lastHdmiConnected != false) {
                lastHdmiConnected = false
                AdOverlayService.hideAdOverlay(context)
                stopExoPlayback()
                scope.launch(Dispatchers.IO) {
                    heartbeatManager.sendEmergencyHdmiAlert(hw)
                }
            }
        } else {
            lastHdmiConnected = true
            if (hdmiGuardOverlay.visibility == View.VISIBLE) {
                hdmiGuardOverlay.visibility = View.GONE
            }
        }
    }

    private fun showHdmiGuard() {
        hdmiGuardOverlay.visibility = View.VISIBLE
        adBadge.visibility = View.GONE
        lbarContainer.visibility = View.GONE
        setLbarSqueeze(false)
        demoAdCard.visibility = View.GONE
        imageView.visibility = View.GONE
    }

    private fun updateClocks() {
        val nowStr = timeFmt.format(Date(prefs.correctedNowMs()))
        ambientClockText.text = nowStr
        ambientVenueText.text = prefs.venueName
        entertainmentHud.text = "$nowStr | ${prefs.venueName}"
        closedClockText.text = nowStr
        tvHoursValue?.text = "%02d:00-%02d:00".format(prefs.openHour, prefs.closeHour)
        tvNetValue?.text = if (hardwareMonitor.state.value.isOnline) {
            hardwareMonitor.state.value.wifiSsid.ifBlank { "Online" }
        } else {
            "Offline"
        }
        tvModeValue?.text = if (prefs.demoMode) "Demo" else "Live"
        tvStatusBar?.setLed(
            text = if (prefs.demoMode) "MODE DEMO" else "SIAP TAYANG",
            color = if (prefs.demoMode) TvColors.HIGHLIGHT else TvColors.STATUS_OK,
        )
        updatePhoneIdle()
        closedReasonText.text =
            "Di luar jam operasional (%02d:00-%02d:00). Iklan berbayar dijeda.".format(prefs.openHour, prefs.closeHour)
    }

    private fun buildPhoneIdle() {
        ambientView.gravity = Gravity.TOP
        ambientView.setPadding(dp(16), 0, dp(16), dp(8))
        fun row(top: Int) = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            .apply { topMargin = dp(top) }

        // Dark STB Hardware Hero Card (matches `.stb-cta`)
        val hero = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 24,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(20), dp(18), dp(20), dp(20))
        }
        val bar = createStbHardwareBar(context, "LIVE", TvColors.STATUS_OK)
        phoneLedBar = bar
        hero.addView(bar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val greeting = context.text("Halo!", 16f, TvColors.HIGHLIGHT, Brand.bold).apply {
            setPadding(0, dp(12), 0, dp(2))
        }
        idleGreeting = greeting
        ambientClockText.setTextColor(TvColors.TV_TEXT)
        ambientClockText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 64f)
        ambientClockText.typeface = Brand.display
        ambientClockText.letterSpacing = -0.03f
        ambientClockText.setPadding(0, 0, 0, 0)
        ambientVenueText.setTextColor(TvColors.TV_TEXT_MUTED)
        ambientVenueText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        ambientVenueText.typeface = Brand.semibold
        hero.addView(greeting)
        hero.addView(ambientClockText)
        hero.addView(ambientVenueText)
        ambientView.addView(hero, row(0))

        // Waiting status card (Warung Hangat surface)
        val waiting = LinearLayout(context).apply {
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
        waiting.addView(context.iconTile(R.drawable.ic_nav_demo, TvColors.BG_ELEVATED, TvColors.ACCENT, 40, 10))
        val waitingText = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        waitingText.addView(context.text("Menunggu iklan berikutnya", 15f, TvColors.TEXT_PRIMARY, Brand.bold))
        waitingText.addView(context.text("Biarkan layar menyala, iklan muncul otomatis.", 13f, TvColors.TEXT_SECONDARY, Brand.body))
        waiting.addView(
            waitingText,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) },
        )
        ambientView.addView(waiting, row(12))

        // Unified `.verify-cards` tiles
        val tiles = LinearLayout(context)
        fun tile(icon: Int, label: String): TextView {
            val card = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                background = createPanelBg(
                    fillColor = TvColors.BG_SURFACE,
                    strokeColor = TvColors.BORDER,
                    radiusDp = 12,
                    strokeDp = 1f,
                    context = context,
                )
                setPadding(dp(12), dp(12), dp(12), dp(12))
            }
            card.addView(context.iconTile(icon, TvColors.BG_ELEVATED, TvColors.ACCENT, 36, 10))
            val value = context.text("-", 18f, TvColors.TEXT_PRIMARY, Brand.bold).apply { setPadding(0, dp(10), 0, 0) }
            card.addView(value)
            card.addView(context.text(label, 12f, TvColors.TEXT_SECONDARY, Brand.body))
            tiles.addView(
                card,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply {
                    if (tiles.childCount > 0) marginStart = dp(10)
                },
            )
            return value
        }
        idleNet = tile(R.drawable.ic_wifi, "Internet")
        idleHours = tile(R.drawable.ic_clock, "Jam buka")
        idleReports = tile(R.drawable.ic_send, "Antre kirim")
        ambientView.addView(
            context.text("Sekilas box", 18f, TvColors.TEXT_PRIMARY, Brand.display).apply {
                letterSpacing = -0.02f
            },
            row(16),
        )
        ambientView.addView(tiles, row(8))
        ambientView.animateIn()
    }

    /** Phone: the after-hours message as a dark STB Hardware night card + Warung Hangat note card. */
    private fun styleClosedForPhone() {
        closedOverlay.removeAllViews()
        closedOverlay.gravity = Gravity.TOP
        closedOverlay.setBackgroundColor(TvColors.BG_CANVAS)
        closedOverlay.setPadding(dp(16), 0, dp(16), dp(8))
        val night = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 24,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(20), dp(18), dp(20), dp(24))
        }
        night.addView(
            createStbHardwareBar(context, "ISTIRAHAT", TvColors.HIGHLIGHT),
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT),
        )
        val moon = context.iconTile(R.drawable.ic_moon, TvColors.TV_SURFACE, TvColors.HIGHLIGHT, 64, 16)
        ObjectAnimator.ofFloat(moon, View.TRANSLATION_Y, 0f, -dp(6).toFloat()).apply {
            duration = 1_600L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            start()
        }
        night.addView(
            moon,
            LayoutParams(dp(64), dp(64)).apply {
                topMargin = dp(18)
                bottomMargin = dp(10)
            },
        )
        closedClockText.typeface = Brand.display
        closedClockText.setTextColor(TvColors.TV_TEXT)
        closedClockText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 64f)
        closedClockText.letterSpacing = -0.03f
        closedClockText.gravity = Gravity.CENTER
        closedReasonText.setTextColor(TvColors.TV_TEXT_MUTED)
        closedReasonText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        closedReasonText.typeface = Brand.body
        closedReasonText.gravity = Gravity.CENTER
        night.addView(closedClockText)
        night.addView(closedReasonText)
        closedOverlay.addView(night)

        val note = LinearLayout(context).apply {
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
        note.addView(context.iconTile(R.drawable.ic_check, TvColors.BG_ELEVATED, TvColors.STATUS_OK, 40, 10))
        note.addView(
            context.text("Tenang, box tetap aman. Iklan lanjut sendiri saat jam buka.", 14f, TvColors.TEXT_PRIMARY, Brand.bold),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) },
        )
        closedOverlay.addView(
            note,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                .apply { topMargin = dp(12) },
        )
    }

    private fun updatePhoneIdle() {
        val greeting = idleGreeting ?: return
        greeting.text = when (adScheduler.currentLocalHour()) {
            in 4..10 -> "Selamat pagi!"
            in 11..14 -> "Selamat siang!"
            in 15..17 -> "Selamat sore!"
            else -> "Selamat malam!"
        }
        phoneLedBar?.setLed(
            text = if (prefs.demoMode) "MODE DEMO" else "LIVE",
            color = if (prefs.demoMode) TvColors.HIGHLIGHT else TvColors.STATUS_OK,
        )
        idleNet?.text = if (hardwareMonitor.state.value.isOnline) "Aman" else "Putus"
        idleHours?.text = "%02d-%02d".format(prefs.openHour, prefs.closeHour)
        idleReports?.text = logQueue.pendingCount().toString()
    }

    private suspend fun runPlaybackLoop() {
        while (scope.isActive) {
            try {
                val hw = hardwareMonitor.state.value
                val effectiveHdmi = hw.hdmiConnected || prefs.bypassHdmiCheck
                if (!effectiveHdmi) {
                    showHdmiGuard()
                    delay(1_000L)
                    continue
                }
                hdmiGuardOverlay.visibility = View.GONE

                if (!adScheduler.isWithinOperatingHours()) {
                    showOutsideOperatingHours()
                    delay(3_000L)
                    continue
                }
                closedOverlay.visibility = View.GONE

                showEntertainmentMode()
                val entertainmentMs = if (prefs.demoMode) 10_000L else 20_000L
                delay(entertainmentMs)

                val hwBeforeAd = hardwareMonitor.state.value
                if (!(hwBeforeAd.hdmiConnected || prefs.bypassHdmiCheck)) continue
                if (!adScheduler.isWithinOperatingHours()) continue
                if (!adScheduler.isClockValid()) {
                    Log.w(TAG, "Clock invalid (<2026) while offline; deferring paid ads")
                    delay(5_000L)
                    continue
                }

                val campaign = adScheduler.nextCampaign()
                if (campaign != null) {
                    playPaidAd(campaign)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Playback loop error: ${e.message}")
                delay(2_000L)
            }
        }
    }

    private fun showEntertainmentMode() {
        stopExoPlayback()
        setLbarSqueeze(false)
        imageView.visibility = View.GONE
        demoAdCard.visibility = View.GONE
        lbarContainer.visibility = View.GONE
        adBadge.visibility = View.GONE
        closedOverlay.visibility = View.GONE
        ambientView.visibility = View.VISIBLE
        entertainmentHud.visibility = View.GONE
    }

    private fun showOutsideOperatingHours() {
        stopExoPlayback()
        setLbarSqueeze(false)
        imageView.visibility = View.GONE
        demoAdCard.visibility = View.GONE
        lbarContainer.visibility = View.GONE
        adBadge.visibility = View.GONE
        ambientView.visibility = View.GONE
        entertainmentHud.visibility = View.GONE
        closedOverlay.visibility = View.VISIBLE
    }

    private suspend fun playPaidAd(campaign: CampaignItem) {
        val durationSec = campaign.durationSec.coerceIn(5, 60)
        val localFile: File? = withContext(Dispatchers.IO) {
            mediaCache.getLocalFile(campaign.mediaHash)
        }

        val hw0 = hardwareMonitor.state.value
        if (!(hw0.hdmiConnected || prefs.bypassHdmiCheck)) {
            Log.w(TAG, "ABORTED_HDMI_DISCONNECTED at sec 0 for campaign=${campaign.id}")
            return
        }

        adAbortedByHdmi = false
        videoPlaybackError = false
        activeVideoCampaign = campaign

        val isOverlayMode = prefs.operationMode == AppPrefs.MODE_OVERLAY
        val isLbar = campaign.format.equals(AdOverlayService.FORMAT_LBAR, ignoreCase = true)

        if (isOverlayMode) {
            AdOverlayService.showAdOverlay(
                context = context,
                format = if (isLbar) AdOverlayService.FORMAT_LBAR else AdOverlayService.FORMAT_FULLSCREEN,
                title = "Campaign #${campaign.id}",
                mediaPath = localFile?.absolutePath,
                durationSec = durationSec,
            )
        } else {
            renderDedicatedAd(campaign, localFile, isLbar, durationSec)
        }

        var screenshotHash = Eip712Signer.ZERO_BYTES32
        var aborted = false

        for (elapsed in 0 until durationSec) {
            val remaining = durationSec - elapsed
            updateAdCountdown(remaining, isLbar)

            val hwNow = hardwareMonitor.state.value
            val hdmiOk = hwNow.hdmiConnected || prefs.bypassHdmiCheck
            if (!hdmiOk || adAbortedByHdmi || ((elapsed == 0 || elapsed == 7) && !hdmiOk)) {
                Log.w(TAG, "ABORTED_HDMI_DISCONNECTED at sec $elapsed for campaign=${campaign.id}")
                aborted = true
                break
            }
            if (videoPlaybackError) {
                Log.w(TAG, "Skipping corrupt video campaign=${campaign.id}")
                aborted = true
                break
            }

            if (elapsed == 5) {
                val challenge = heartbeatManager.pendingCaptureChallenge.value
                val isFirstPlay = !capturedFirstPlayIds.contains(campaign.id)
                val matchesChallenge = challenge != null &&
                    (challenge.second == null || challenge.second == campaign.id)
                if (isFirstPlay || matchesChallenge) {
                    val consumedNonce = if (matchesChallenge) heartbeatManager.consumeChallenge()?.first else null
                    val capture = captureCurrentAdFrame()
                    if (capture != null) {
                        capturedFirstPlayIds.add(campaign.id)
                        screenshotHash = normalizeBytes32(capture.sha256Hex)
                        scope.launch(Dispatchers.IO) {
                            apiClient.uploadScreenshot(
                                device = deviceAddress,
                                campaignId = campaign.id,
                                nonce = consumedNonce,
                                jpegBytes = capture.jpegBytes,
                                sha256Hex = capture.sha256Hex,
                            )
                        }
                    }
                }
            }

            delay(1_000L)
        }

        val hwEnd = hardwareMonitor.state.value
        val endHdmiOk = hwEnd.hdmiConnected || prefs.bypassHdmiCheck
        if (!endHdmiOk || adAbortedByHdmi || videoPlaybackError) {
            aborted = true
        }

        if (isOverlayMode) {
            AdOverlayService.hideAdOverlay(context)
        }
        activeVideoCampaign = null
        showEntertainmentMode()

        if (aborted) return

        withContext(Dispatchers.IO) {
            val seq = prefs.nextSeq()
            val mediaHashBytes32 = normalizeBytes32(campaign.mediaHash)
            val payload = PlayLogPayload(
                campaignId = campaign.id,
                device = deviceAddress,
                mediaHash = mediaHashBytes32,
                playedAt = prefs.correctedNowMs() / 1000L,
                durationSec = durationSec,
                seq = seq,
                hdmiConnected = hwEnd.hdmiConnected || prefs.bypassHdmiCheck,
                edidHash = hwEnd.edidHash,
                wifiBssidHash = hwEnd.wifiBssidHash,
                screenshotHash = screenshotHash,
            )
            val signature = signer.signPlayLog(payload, verifyingContract = prefs.registryAddress)
            logQueue.enqueue(SignedPlayLog(payload = payload, signature = signature))
        }
    }

    private fun renderDedicatedAd(
        campaign: CampaignItem,
        localFile: File?,
        isLbar: Boolean,
        durationSec: Int,
    ) {
        if (isLbar) {
            // 16:9 squeeze-back: entertainment shrinks cleanly into top-left 82%x82%, zero crop
            setLbarSqueeze(true)
            ambientView.visibility = View.VISIBLE
            entertainmentHud.visibility = View.GONE
            demoAdCard.visibility = View.GONE
            imageView.visibility = View.GONE
            stopExoPlayback()
            lbarTitle.text = "Campaign #${campaign.id}"
            lbarCountdown.text = formatCountdown(durationSec)
            lbarContainer.visibility = View.VISIBLE
            adBadge.visibility = View.GONE
            return
        }

        setLbarSqueeze(false)
        lbarContainer.visibility = View.GONE
        entertainmentHud.visibility = View.GONE

        val isVideo = campaign.mediaType.equals("VIDEO", ignoreCase = true) ||
            (localFile != null && localFile.extension.lowercase() in setOf("mp4", "webm", "mkv", "mov"))

        if (localFile != null && localFile.exists() && localFile.length() > 0L) {
            if (isVideo) {
                ensureExoPlayer()
                ambientView.visibility = View.GONE
                demoAdCard.visibility = View.GONE
                imageView.visibility = View.GONE
                videoSurfaceView.visibility = View.VISIBLE
                isPlayingVideo = true
                exoPlayer?.apply {
                    setMediaItem(MediaItem.fromUri(Uri.fromFile(localFile)))
                    repeatMode = Player.REPEAT_MODE_ONE
                    prepare()
                    playWhenReady = true
                }
            } else {
                stopExoPlayback()
                val bmp = BitmapFactory.decodeFile(localFile.absolutePath)
                if (bmp != null) {
                    ambientView.visibility = View.GONE
                    demoAdCard.visibility = View.GONE
                    imageView.setImageBitmap(bmp)
                    imageView.visibility = View.VISIBLE
                } else {
                    showDemoAdCard(campaign)
                }
            }
        } else {
            showDemoAdCard(campaign)
        }

        adBadge.text = formatCountdown(durationSec)
        adBadge.visibility = View.VISIBLE
    }

    private fun showDemoAdCard(campaign: CampaignItem) {
        stopExoPlayback()
        ambientView.visibility = View.GONE
        imageView.visibility = View.GONE
        demoAdTitle.text = "Campaign #${campaign.id}"
        demoAdSub.text = "Format: ${campaign.format} | Slot %02d:00-%02d:00 | Durasi %d detik".format(
            campaign.slotStartHour,
            campaign.slotEndHour,
            campaign.durationSec,
        )
        demoAdCard.visibility = View.VISIBLE
    }

    private fun updateAdCountdown(remainingSec: Int, isLbar: Boolean) {
        val text = formatCountdown(remainingSec)
        if (isLbar) {
            lbarCountdown.text = text
        } else {
            adBadge.text = text
        }
    }

    private fun formatCountdown(sec: Int): String = "Iklan 0:%02d".format(sec.coerceAtLeast(0))

    private suspend fun captureCurrentAdFrame(): CaptureResult? {
        return try {
            if (prefs.operationMode == AppPrefs.MODE_OVERLAY) {
                AdOverlayService.activeVideoSurface?.let { return screenCapturer.captureSurface(it) }
                AdOverlayService.activeOverlayView?.let { return screenCapturer.captureView(it) }
            }
            if (isPlayingVideo && videoSurfaceView.visibility == View.VISIBLE) {
                screenCapturer.captureSurface(videoSurfaceView)
            } else {
                screenCapturer.captureView(this)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Screenshot capture failed: ${e.message}")
            null
        }
    }

    private fun normalizeBytes32(raw: String): String {
        val clean = raw.removePrefix("0x").removePrefix("0X")
        return if (clean.length == 64 && clean.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) {
            "0x$clean"
        } else {
            Eip712Signer.keccak256Hex(raw)
        }
    }

    companion object {
        private const val TAG = "PlayerView"
    }
}
