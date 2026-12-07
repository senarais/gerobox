package com.depinads.stb.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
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
 * Page 4: Main Player Screen (Broadcast Signage / Matte Industrial Hardware).
 * Supports 4 automatic states:
 *   4A: Entertainment / Ambient mode (asymmetric broadcast clock + venue)
 *   4B: Paid Ad Injection 15s (Fullscreen or 16:9 Squeeze-Back L-Bar in Dedicated Mode;
 *       HDMI check at 0/7/15s, PixelCopy at sec 5, EIP-712 PlayLog signing on 100% completion)
 *   4C: Outside Operating Hours (low-glare standby clock, ads paused)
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
    private var idleGreeting: TextView? = null
    private var idleNet: TextView? = null
    private var idleHours: TextView? = null
    private var idleReports: TextView? = null
    private val offlineBadge: TextView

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
            setBackgroundColor(TvColors.BG_CANVAS)
            visibility = View.GONE
        }
        contentStage.addView(imageView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 3. State 4A: Asymmetric Broadcast Ambient / Entertainment fallback view
        ambientView = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM or Gravity.START
            setBackgroundColor(TvColors.BG_CANVAS)
            setPadding(safeH, safeV, safeH, safeV)
        }
        if (!context.hasTouchscreen()) ambientView.addView(createSignalRule(context, widthDp = 56))
        ambientClockText = TextView(context).apply {
            text = "--:--"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 84f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(10), 0, dp(2))
        }
        ambientVenueText = TextView(context).apply {
            text = prefs.venueName
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
            typeface = Typeface.DEFAULT_BOLD
        }
        val ambientHint = TextView(context).apply {
            text = if (context.hasTouchscreen()) {
                "Menunggu iklan berikutnya."
            } else {
                "Menunggu iklan berikutnya. Tekan OK 5x cepat pada remote untuk Menu Bantuan."
            }
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(0, dp(14), 0, 0)
        }
        if (context.hasTouchscreen()) {
            buildPhoneIdle()
        } else {
            ambientView.addView(ambientClockText)
            ambientView.addView(ambientVenueText)
            ambientView.addView(ambientHint)
        }
        contentStage.addView(ambientView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 4. Matte Demo Ad Card (when cached file unavailable in offline/demo fallback)
        demoAdCard = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setBackgroundColor(TvColors.BG_SURFACE)
            setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        demoAdCard.addView(createSignalRule(context, widthDp = 72))
        val adSponsorLabel = TextView(context).apply {
            text = "Slot iklan terverifikasi (Mode Demo)"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setPadding(0, dp(18), 0, dp(8))
        }
        demoAdTitle = TextView(context).apply {
            text = "Mini-Videotron DePIN"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 48f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(10))
        }
        demoAdSub = TextView(context).apply {
            text = "Slot Iklan Aktif"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
        }
        demoAdCard.addView(adSponsorLabel)
        demoAdCard.addView(demoAdTitle)
        demoAdCard.addView(demoAdSub)
        contentStage.addView(demoAdCard, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        addView(contentStage, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 5. Dedicated Mode 16:9 Squeeze-Back L-Bar Frame
        lbarContainer = FrameLayout(context).apply {
            setBackgroundColor(Color.TRANSPARENT)
            visibility = View.GONE
        }
        val lbarRight = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setBackgroundColor(TvColors.BG_SURFACE)
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        lbarRight.addView(createSignalRule(context, widthDp = 36))
        val lbarBadge = TextView(context).apply {
            text = "Iklan sponsor"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(0, dp(12), 0, dp(4))
        }
        lbarTitle = TextView(context).apply {
            text = "Campaign"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.DEFAULT_BOLD
        }
        lbarRight.addView(lbarBadge)
        lbarRight.addView(lbarTitle)
        lbarContainer.addView(
            lbarRight,
            LayoutParams(lbarRightWidthPx, LayoutParams.MATCH_PARENT, Gravity.END or Gravity.TOP).apply {
                bottomMargin = lbarBottomHeightPx
            },
        )

        val lbarBottom = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(TvColors.BG_SURFACE)
            setPadding(safeH, dp(12), safeH, dp(12))
        }
        val lbarFooter = TextView(context).apply {
            text = "Mini-Videotron DePIN | Layar iklan terverifikasi"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
        }
        lbarCountdown = TextView(context).apply {
            text = "Iklan 0:15"
            setTextColor(TvColors.BG_CANVAS)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            background = createPanelBg(
                fillColor = TvColors.ACCENT,
                strokeColor = TvColors.ACCENT,
                radiusDp = 4,
                strokeDp = 0f,
                context = context,
            )
            setPadding(dp(14), dp(6), dp(14), dp(6))
        }
        lbarBottom.addView(lbarFooter, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        lbarBottom.addView(lbarCountdown)
        lbarContainer.addView(lbarBottom, LayoutParams(LayoutParams.MATCH_PARENT, lbarBottomHeightPx, Gravity.BOTTOM))
        addView(lbarContainer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 6. Bottom-left Ad Countdown Tag (sharp 4dp hardware corner, high contrast)
        adBadge = TextView(context).apply {
            text = "Iklan 0:15"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.ACCENT,
                radiusDp = 4,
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

        // 7. Bottom-right entertainment HUD (readable contrast on solid dark scrim)
        entertainmentHud = TextView(context).apply {
            text = "--:-- | ${prefs.venueName}"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 4,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(12), dp(6), dp(12), dp(6))
        }
        // The phone idle screen already shows clock and venue
        if (!context.hasTouchscreen()) addView(
            entertainmentHud,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply {
                marginEnd = safeH
                bottomMargin = safeV
            },
        )

        // 8. State 4C: Outside Operating Hours low-glare standby clock
        closedOverlay = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.BOTTOM or Gravity.START
            setBackgroundColor(TvColors.TV_BG)
            setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        closedClockText = TextView(context).apply {
            text = "--:--"
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 76f)
            typeface = Typeface.DEFAULT_BOLD
        }
        closedReasonText = TextView(context).apply {
            text = "Di luar jam operasional (09:00-22:00). Iklan berbayar dijeda."
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setPadding(0, dp(8), 0, 0)
        }
        closedOverlay.addView(closedClockText)
        closedOverlay.addView(closedReasonText)
        if (context.hasTouchscreen()) styleClosedForPhone()
        addView(closedOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 9. State 4D: HDMI Disconnected Guard Banner
        hdmiGuardOverlay = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setBackgroundColor(TvColors.ERR_BG)
            setPadding(safeH, safeV, safeH, safeV)
            visibility = View.GONE
        }
        val hdmiTag = TextView(context).apply {
            text = "TV tidak terdeteksi"
            setTextColor(TvColors.STATUS_ERR)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(10))
        }
        val hdmiHeading = TextView(context).apply {
            text = "Iklan dijeda dulu"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 32f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(12))
        }
        hdmiGuardDetail = TextView(context).apply {
            text = "Sambungkan kabel HDMI dari box ke TV. Iklan akan lanjut otomatis."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
        }
        hdmiGuardOverlay.addView(hdmiTag)
        hdmiGuardOverlay.addView(hdmiHeading)
        hdmiGuardOverlay.addView(hdmiGuardDetail)
        // Phones only: a TV box has a real HDMI port to plug back in
        if (context.hasTouchscreen()) {
            hdmiGuardDetail.append(
                "\n\nSedang mencoba di HP? HP tidak punya HDMI. Buka Menu Bantuan, lalu nyalakan \"Abaikan cek HDMI\".",
            )
        }
        addView(hdmiGuardOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        // 10. Top-right Offline micro-tag (visible ONLY when !hwState.isOnline)
        offlineBadge = TextView(context).apply {
            text = "Offline (mode cache)"
            setTextColor(TvColors.STATUS_WARN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.STATUS_WARN,
                radiusDp = 4,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(12), dp(6), dp(12), dp(6))
            visibility = View.GONE
        }
        addView(
            offlineBadge,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                marginEnd = safeH
                topMargin = safeV
            },
        )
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
        updatePhoneIdle()
        closedReasonText.text =
            "Di luar jam operasional (%02d:00-%02d:00). Iklan berbayar dijeda.".format(prefs.openHour, prefs.closeHour)
    }

    private fun buildPhoneIdle() {
        ambientView.gravity = Gravity.TOP
        ambientView.setPadding(dp(20), 0, dp(20), dp(8))
        fun row(top: Int) = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            .apply { topMargin = dp(top) }

        // Hero card with slowly breathing circles
        val hero = FrameLayout(context).apply {
            background = rounded(TvColors.ACCENT, 28)
            clipToOutline = true
        }
        val circles = listOf(
            Triple(170, Gravity.TOP or Gravity.END, Brand.HIGHLIGHT),
            Triple(110, Gravity.BOTTOM or Gravity.END, Color.WHITE),
        )
        circles.forEachIndexed { i, (size, corner, color) ->
            val circle = View(context).apply {
                background = rounded(color, size)
                alpha = 0.28f
                translationX = dp(40).toFloat()
                translationY = dp(if (i == 0) -50 else 40).toFloat()
            }
            hero.addView(circle, LayoutParams(dp(size), dp(size), corner))
            listOf(View.SCALE_X, View.SCALE_Y).forEach { property ->
                ObjectAnimator.ofFloat(circle, property, 0.85f, 1.15f).apply {
                    duration = 2_200L + i * 700L
                    repeatCount = ValueAnimator.INFINITE
                    repeatMode = ValueAnimator.REVERSE
                    start()
                }
            }
        }
        val heroText = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(20), dp(22), dp(20))
        }
        val greeting = context.text("Halo!", 18f, Color.WHITE, Brand.bold)
        idleGreeting = greeting
        ambientClockText.setTextColor(Color.WHITE)
        ambientClockText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 68f)
        ambientClockText.typeface = Brand.display
        ambientClockText.setPadding(0, 0, 0, 0)
        ambientVenueText.setTextColor(Color.WHITE)
        ambientVenueText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        heroText.addView(greeting)
        heroText.addView(ambientClockText)
        heroText.addView(ambientVenueText)
        hero.addView(heroText)
        ambientView.addView(hero, row(0))

        val waiting = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(Brand.SOFT_YELLOW, 22)
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        waiting.addView(context.iconTile(R.drawable.ic_nav_demo, TvColors.BG_SURFACE, TvColors.ACCENT))
        val waitingText = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        waitingText.addView(context.text("Menunggu iklan berikutnya", 15f, font = Brand.bold))
        waitingText.addView(context.text("Biarkan layar menyala, iklan muncul otomatis.", 13f, TvColors.TEXT_SECONDARY))
        waiting.addView(
            waitingText,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) },
        )
        ambientView.addView(waiting, row(14))

        val tiles = LinearLayout(context)
        fun tile(icon: Int, label: String, fill: Int): TextView {
            val card = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                background = rounded(fill, 22)
                setPadding(dp(12), dp(12), dp(12), dp(12))
            }
            card.addView(context.iconTile(icon, TvColors.BG_SURFACE, TvColors.TEXT_PRIMARY, 40))
            val value = context.text("-", 20f, font = Brand.display).apply { setPadding(0, dp(10), 0, 0) }
            card.addView(value)
            card.addView(context.text(label, 12f, TvColors.TEXT_SECONDARY))
            tiles.addView(
                card,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply {
                    if (tiles.childCount > 0) marginStart = dp(10)
                },
            )
            return value
        }
        idleNet = tile(R.drawable.ic_wifi, "Internet", Brand.SOFT_OK)
        idleHours = tile(R.drawable.ic_clock, "Jam buka", Brand.SOFT_ACCENT)
        idleReports = tile(R.drawable.ic_send, "Antre kirim", Brand.SOFT_SAND)
        ambientView.addView(context.text("Sekilas box", 20f, font = Brand.display), row(18))
        ambientView.addView(tiles, row(8))
        ambientView.animateIn()
    }

    /** Phone: the after-hours message as a night card, in the same card style as the other screens. */
    private fun styleClosedForPhone() {
        closedOverlay.removeAllViews()
        closedOverlay.gravity = Gravity.TOP
        closedOverlay.setBackgroundColor(TvColors.BG_CANVAS)
        closedOverlay.setPadding(dp(20), 0, dp(20), dp(8))
        val night = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = rounded(TvColors.TEXT_PRIMARY, 28)
            setPadding(dp(22), dp(26), dp(22), dp(24))
        }
        val moon = context.iconTile(R.drawable.ic_moon, Brand.HIGHLIGHT, TvColors.TEXT_PRIMARY, 72)
        ObjectAnimator.ofFloat(moon, View.TRANSLATION_Y, 0f, -dp(8).toFloat()).apply {
            duration = 1_600L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            start()
        }
        night.addView(moon)
        closedClockText.typeface = Brand.display
        closedClockText.setTextColor(TvColors.BG_CANVAS)
        closedClockText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 68f)
        closedClockText.gravity = Gravity.CENTER
        closedReasonText.setTextColor(TvColors.BG_CANVAS)
        closedReasonText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        closedReasonText.gravity = Gravity.CENTER
        night.addView(closedClockText)
        night.addView(closedReasonText)
        closedOverlay.addView(night)

        val note = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(Brand.SOFT_YELLOW, 22)
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        note.addView(context.iconTile(R.drawable.ic_check, TvColors.BG_SURFACE, TvColors.STATUS_OK))
        note.addView(
            context.text("Tenang, box tetap aman. Iklan lanjut sendiri saat jam buka.", 14f, font = Brand.bold),
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(12) },
        )
        closedOverlay.addView(
            note,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
                .apply { topMargin = dp(14) },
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
                val entertainmentMs = if (prefs.demoMode) 5_000L else 20_000L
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
        entertainmentHud.visibility = View.VISIBLE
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
