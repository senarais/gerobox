package com.depinads.stb.playback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.SurfaceView
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.depinads.stb.R
import com.depinads.stb.ui.Brand
import com.depinads.stb.ui.TvColors
import java.io.File

class AdOverlayService : Service() {

    private lateinit var windowManager: WindowManager
    private lateinit var audioManager: AudioManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var overlayView: View? = null
    private var exoPlayer: ExoPlayer? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var hasAudioFocus = false
    private var countdownRunnable: Runnable? = null

    override fun onCreate() {
        super.onCreate()
        Brand.loadIfNeeded(applicationContext)
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        ensureNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification("DePIN STB Overlay Agent aktif"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, buildNotification("DePIN STB Overlay Agent aktif"))
        when (intent?.action) {
            ACTION_SHOW_AD -> {
                val format = intent.getStringExtra(EXTRA_FORMAT) ?: FORMAT_FULLSCREEN
                val title = intent.getStringExtra(EXTRA_TITLE) ?: "Sponsored Ad"
                val mediaPath = intent.getStringExtra(EXTRA_MEDIA_PATH)
                val durationSec = intent.getIntExtra(EXTRA_DURATION_SEC, 15).coerceAtLeast(1)
                mainHandler.post { showOverlayInternal(format, title, mediaPath, durationSec) }
            }
            ACTION_HIDE_AD -> {
                mainHandler.post { hideOverlayInternal() }
            }
            ACTION_START, null -> Unit
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        hideOverlayInternal()
        super.onDestroy()
    }

    private fun showOverlayInternal(
        format: String,
        title: String,
        mediaPath: String?,
        durationSec: Int,
    ) {
        hideOverlayInternal()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            Log.w(TAG, "SYSTEM_ALERT_WINDOW permission not granted; skipping overlay")
            return
        }

        val isLbar = format.equals(FORMAT_LBAR, ignoreCase = true)
        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val windowFlags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            if (!isLbar) WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON else 0

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayType,
            windowFlags,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }

        val countdownPill = createCountdownPill(durationSec)
        val rootView = if (isLbar) {
            buildLBarView(title, mediaPath, countdownPill)
        } else {
            requestTransientAudioFocus()
            buildFullscreenView(title, mediaPath, countdownPill)
        }

        try {
            windowManager.addView(rootView, params)
            overlayView = rootView
            activeOverlayView = rootView
            startCountdown(countdownPill, durationSec)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to add overlay view: ${e.message}")
            hideOverlayInternal()
        }
    }

    private fun buildLBarView(title: String, mediaPath: String?, countdownPill: TextView): View {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
        }

        // Slim broadcast L-Bar proportions (18% right strip, 13% bottom strip)
        val dm = resources.displayMetrics
        val rightStripWidth = (dm.widthPixels * 0.18f).toInt().coerceAtLeast(dp(180))
        val bottomStripHeight = (dm.heightPixels * 0.13f).toInt().coerceAtLeast(dp(76))

        val rightShell = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#F217191D"))
        }
        rightShell.addView(
            View(this).apply { setBackgroundColor(TvColors.ACCENT_BRIGHT) },
            LinearLayout.LayoutParams(dp(2), LinearLayout.LayoutParams.MATCH_PARENT),
        )

        val rightPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(20), dp(16), dp(16))
            gravity = Gravity.CENTER_HORIZONTAL
        }

        val badge = TextView(this).apply {
            text = "Iklan sponsor"
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.semibold
        }
        rightPanel.addView(badge)

        val mediaFile = mediaPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
        val imgView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            setBackgroundColor(TvColors.TV_BG)
        }
        val imgParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            0,
            1f,
        ).apply {
            topMargin = dp(12)
            bottomMargin = dp(12)
        }
        if (mediaFile != null && !isVideoFile(mediaFile)) {
            BitmapFactory.decodeFile(mediaFile.absolutePath)?.let { bmp ->
                imgView.setImageBitmap(bmp)
            }
        }
        rightPanel.addView(imgView, imgParams)

        val titleView = TextView(this).apply {
            text = title
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Brand.bold
            maxLines = 3
        }
        rightPanel.addView(titleView)
        rightShell.addView(
            rightPanel,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f),
        )

        val rightParams = FrameLayout.LayoutParams(
            rightStripWidth,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.END or Gravity.TOP,
        ).apply {
            bottomMargin = bottomStripHeight
        }
        root.addView(rightShell, rightParams)

        // Bottom horizontal strip with 2dp vermilion top accent (`.tv.lbar`)
        val bottomShell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F517191D"))
        }
        bottomShell.addView(
            View(this).apply { setBackgroundColor(TvColors.ACCENT_BRIGHT) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(2)),
        )
        val bottomPanel = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(28), dp(10), dp(28), dp(10))
            gravity = Gravity.CENTER_VERTICAL
        }

        val lbarLogo = ImageView(this).apply {
            setImageResource(R.drawable.logo_gerobox_gelap)
            adjustViewBounds = true
            contentDescription = "Gerobox"
        }
        bottomPanel.addView(
            lbarLogo,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(26)).apply {
                marginEnd = dp(12)
            },
        )

        val bottomTitle = TextView(this).apply {
            text = title
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Brand.semibold
        }
        bottomPanel.addView(
            bottomTitle,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
        )
        bottomPanel.addView(countdownPill)
        bottomShell.addView(
            bottomPanel,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f),
        )

        val bottomParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            bottomStripHeight,
            Gravity.BOTTOM,
        )
        root.addView(bottomShell, bottomParams)

        return root
    }

    private fun buildFullscreenView(title: String, mediaPath: String?, countdownPill: TextView): View {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#FF0C0D0F"))
        }

        val mediaFile = mediaPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
        when {
            mediaFile != null && isVideoFile(mediaFile) -> {
                val playerView = PlayerView(this).apply {
                    useController = false
                }
                val player = ExoPlayer.Builder(this).build().apply {
                    addListener(object : Player.Listener {
                        override fun onPlayerError(error: PlaybackException) {
                            Log.e(TAG, "Overlay ExoPlayer error: ${error.message}")
                            mainHandler.post { hideOverlayInternal() }
                        }
                    })
                    setMediaItem(MediaItem.fromUri(Uri.fromFile(mediaFile)))
                    repeatMode = Player.REPEAT_MODE_ONE
                    prepare()
                    playWhenReady = true
                }
                exoPlayer = player
                playerView.player = player
                activeVideoSurface = playerView.videoSurfaceView as? SurfaceView
                root.addView(
                    playerView,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
            mediaFile != null -> {
                val imgView = ImageView(this).apply {
                    scaleType = ImageView.ScaleType.FIT_CENTER
                }
                BitmapFactory.decodeFile(mediaFile.absolutePath)?.let { bmp ->
                    imgView.setImageBitmap(bmp)
                }
                root.addView(
                    imgView,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
            else -> {
                val fallbackBox = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_VERTICAL or Gravity.START
                    setPadding(dp(64), dp(48), dp(64), dp(48))
                }
                val pinsRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                repeat(3) { i ->
                    val pin = View(this).apply {
                        background = GradientDrawable().apply {
                            shape = GradientDrawable.OVAL
                            setColor(TvColors.HIGHLIGHT)
                        }
                    }
                    pinsRow.addView(
                        pin,
                        LinearLayout.LayoutParams(dp(10), dp(10)).apply {
                            if (i > 0) marginStart = dp(8)
                        },
                    )
                }
                fallbackBox.addView(pinsRow)
                val fallbackLogo = ImageView(this).apply {
                    setImageResource(R.drawable.logo_gerobox_gelap)
                    adjustViewBounds = true
                    contentDescription = "Gerobox"
                }
                fallbackBox.addView(
                    fallbackLogo,
                    LinearLayout.LayoutParams(dp(150), LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                        topMargin = dp(20)
                        bottomMargin = dp(18)
                    },
                )
                val label = TextView(this).apply {
                    text = "Slot iklan terverifikasi"
                    setTextColor(TvColors.TV_TEXT_MUTED)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    typeface = Brand.semibold
                }
                val headline = TextView(this).apply {
                    text = title
                    setTextColor(TvColors.TV_TEXT)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 42f)
                    typeface = Brand.display
                    letterSpacing = -0.02f
                    setPadding(0, dp(8), 0, 0)
                }
                fallbackBox.addView(label)
                fallbackBox.addView(headline)
                root.addView(
                    fallbackBox,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
        }

        val pillParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END,
        ).apply {
            topMargin = dp(28)
            marginEnd = dp(32)
        }
        root.addView(countdownPill, pillParams)

        return root
    }

    private fun createCountdownPill(durationSec: Int): TextView {
        val bg = GradientDrawable().apply {
            setColor(TvColors.ACCENT_BRIGHT)
            cornerRadius = dp(20).toFloat()
        }
        return TextView(this).apply {
            text = "Iklan 0:%02d".format(durationSec.coerceAtLeast(0))
            setTextColor(TvColors.ON_ACCENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Brand.bold
            background = bg
            setPadding(dp(14), dp(6), dp(14), dp(6))
        }
    }

    private fun startCountdown(pill: TextView, durationSec: Int) {
        var remaining = durationSec
        val runnable = object : Runnable {
            override fun run() {
                if (remaining <= 0) {
                    hideOverlayInternal()
                    return
                }
                pill.text = "Iklan 0:%02d".format(remaining.coerceAtLeast(0))
                remaining--
                mainHandler.postDelayed(this, 1000L)
            }
        }
        countdownRunnable = runnable
        mainHandler.post(runnable)
    }

    private fun hideOverlayInternal() {
        countdownRunnable?.let { mainHandler.removeCallbacks(it) }
        countdownRunnable = null

        try {
            exoPlayer?.release()
            exoPlayer = null

            overlayView?.let { view ->
                try {
                    windowManager.removeViewImmediate(view)
                } catch (_: Exception) {
                    // View may already be detached
                }
            }
            overlayView = null
            activeOverlayView = null
            activeVideoSurface = null
        } finally {
            abandonAudioFocus()
        }
    }

    private fun requestTransientAudioFocus() {
        if (hasAudioFocus) return
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
                .build()
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener { }
                .build()
            audioFocusRequest = req
            audioManager.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(
                null,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
            )
        }
        hasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    }

    private fun abandonAudioFocus() {
        if (!hasAudioFocus && audioFocusRequest == null) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
                audioFocusRequest = null
            } else {
                @Suppress("DEPRECATION")
                audioManager.abandonAudioFocus(null)
            }
        } catch (_: Exception) {
        } finally {
            hasAudioFocus = false
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "DePIN Ad Overlay Service",
                    NotificationManager.IMPORTANCE_LOW,
                )
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Gerobox")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun isVideoFile(file: File): Boolean {
        val ext = file.extension.lowercase()
        return ext in setOf("mp4", "webm", "mkv", "mov")
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()

    companion object {
        private const val TAG = "AdOverlayService"
        private const val CHANNEL_ID = "depinads_overlay_channel"
        private const val NOTIFICATION_ID = 1001

        const val FORMAT_LBAR = "LBAR"
        const val FORMAT_FULLSCREEN = "FULLSCREEN"

        // Read by PlayerView to screenshot the ad actually on screen in overlay mode
        @Volatile var activeOverlayView: View? = null
            private set
        @Volatile var activeVideoSurface: SurfaceView? = null
            private set

        private const val ACTION_START = "com.depinads.stb.action.START_OVERLAY_SERVICE"
        private const val ACTION_SHOW_AD = "com.depinads.stb.action.SHOW_AD_OVERLAY"
        private const val ACTION_HIDE_AD = "com.depinads.stb.action.HIDE_AD_OVERLAY"

        private const val EXTRA_FORMAT = "extra_format"
        private const val EXTRA_TITLE = "extra_title"
        private const val EXTRA_MEDIA_PATH = "extra_media_path"
        private const val EXTRA_DURATION_SEC = "extra_duration_sec"

        fun startService(context: Context) {
            val intent = Intent(context, AdOverlayService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun showAdOverlay(
            context: Context,
            format: String,
            title: String,
            mediaPath: String?,
            durationSec: Int = 15,
        ) {
            val intent = Intent(context, AdOverlayService::class.java).apply {
                action = ACTION_SHOW_AD
                putExtra(EXTRA_FORMAT, format)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_MEDIA_PATH, mediaPath)
                putExtra(EXTRA_DURATION_SEC, durationSec)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun hideAdOverlay(context: Context) {
            val intent = Intent(context, AdOverlayService::class.java).apply {
                action = ACTION_HIDE_AD
            }
            try {
                context.startService(intent)
            } catch (_: IllegalStateException) {
                // Service not running or background start restricted on API 26+
            }
        }

        fun stopService(context: Context) {
            context.stopService(Intent(context, AdOverlayService::class.java))
        }
    }
}
