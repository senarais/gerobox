package com.depinads.stb

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.depinads.stb.boot.BootReceiver
import com.depinads.stb.core.AppPrefs
import com.depinads.stb.crypto.Eip712Signer
import com.depinads.stb.crypto.KeyManager
import com.depinads.stb.hardware.HardwareMonitor
import com.depinads.stb.hardware.ScreenCapturer
import com.depinads.stb.network.ApiClient
import com.depinads.stb.network.HeartbeatManager
import com.depinads.stb.network.LogQueue
import com.depinads.stb.playback.AdOverlayService
import com.depinads.stb.playback.AdScheduler
import com.depinads.stb.playback.MediaCache
import com.depinads.stb.ui.BottomNav
import com.depinads.stb.ui.DiagnosticsDialog
import com.depinads.stb.ui.NetworkView
import com.depinads.stb.ui.PairingView
import com.depinads.stb.ui.Brand
import com.depinads.stb.ui.PlayerView
import com.depinads.stb.ui.ScreenTitle
import com.depinads.stb.ui.applyBrandFonts
import com.depinads.stb.ui.SplashView
import com.depinads.stb.ui.TvColors
import com.depinads.stb.ui.createFloatingTopBar
import com.depinads.stb.ui.hasTouchscreen
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * HOME Launcher & App State Machine Router for Mini-Videotron DePIN STB.
 * Routes: SplashView -> NetworkView (unpaired & offline) -> PairingView -> PlayerView.
 * Secret D-Pad Trigger: OK/Enter pressed 5x within 2000ms opens DiagnosticsDialog.
 */
class MainActivity : AppCompatActivity() {

    private enum class Screen { SPLASH, NETWORK, PAIRING, PLAYER }

    private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private lateinit var rootContainer: FrameLayout
    private lateinit var prefs: AppPrefs
    private lateinit var keyManager: KeyManager
    private lateinit var signer: Eip712Signer
    private lateinit var hardwareMonitor: HardwareMonitor
    private lateinit var screenCapturer: ScreenCapturer
    private lateinit var apiClient: ApiClient
    private lateinit var heartbeatManager: HeartbeatManager
    private lateinit var logQueue: LogQueue
    private lateinit var mediaCache: MediaCache
    private lateinit var adScheduler: AdScheduler

    private var currentScreen: Screen = Screen.SPLASH
    private var pairingView: PairingView? = null
    private var playerView: PlayerView? = null
    private var diagnosticsDialog: DiagnosticsDialog? = null
    private var bottomNav: BottomNav? = null
    private var chromeBody: FrameLayout? = null
    private var screenTitle: ScreenTitle? = null
    private var helpPage: DiagnosticsDialog? = null

    private val okPressTimestamps = ArrayDeque<Long>(SECRET_TAP_COUNT + 1)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Crash watchdog for 24/7 unattended recovery
        BootReceiver.installCrashWatchdog(this)
        Brand.load(this)

        // Fullscreen immersive + keep screen on
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        applyImmersiveFullscreen()

        rootContainer = FrameLayout(this)
        setContentView(rootContainer)

        // Instantiate core, hardware, network, and playback modules
        prefs = AppPrefs(this)
        keyManager = KeyManager(this)
        signer = Eip712Signer(keyManager)
        hardwareMonitor = HardwareMonitor(this)
        screenCapturer = ScreenCapturer()
        apiClient = ApiClient(prefs)
        mediaCache = MediaCache(this)
        logQueue = LogQueue(this, apiClient, prefs)
        adScheduler = AdScheduler(apiClient, mediaCache, prefs)
        heartbeatManager = HeartbeatManager(
            apiClient = apiClient,
            prefs = prefs,
            deviceAddressProvider = { keyManager.deviceAddress },
            hwStateProvider = { hardwareMonitor.state.value },
            cacheBytesProvider = { mediaCache.cacheSizeBytes() },
        )

        showSplashAndSelfCheck()
    }

    override fun onStart() {
        super.onStart()
        hardwareMonitor.start()
        if (currentScreen == Screen.PLAYER) {
            heartbeatManager.start()
            logQueue.start()
            playerView?.start()
        } else if (currentScreen == Screen.PAIRING) {
            pairingView?.start()
        }
    }

    override fun onResume() {
        super.onResume()
        applyImmersiveFullscreen()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyImmersiveFullscreen()
        }
    }

    override fun onStop() {
        // Overlay mode: keep scheduler/heartbeat alive while host uses YouTube/Spotify (AdOverlayService is foreground)
        if (currentScreen == Screen.PLAYER && prefs.operationMode == AppPrefs.MODE_OVERLAY) {
            super.onStop()
            return
        }
        playerView?.stop()
        pairingView?.stop()
        heartbeatManager.stop()
        logQueue.stop()
        hardwareMonitor.stop()
        super.onStop()
    }

    override fun onDestroy() {
        diagnosticsDialog?.dismiss()
        diagnosticsDialog = null
        playerView?.release()
        playerView = null
        pairingView?.release()
        pairingView = null
        screenCapturer.release()
        // Overlay mode skips these in onStop; without this a recreated activity runs a second upload loop (duplicate logs)
        heartbeatManager.stop()
        logQueue.stop()
        hardwareMonitor.stop()
        activityScope.cancel()
        super.onDestroy()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            if (event.keyCode == KeyEvent.KEYCODE_BACK && helpPage != null) {
                closeHelp()
                return true
            }
            val isOkKey = event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                event.keyCode == KeyEvent.KEYCODE_ENTER ||
                event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
            if (isOkKey && recordSecretOkTap()) {
                openDiagnosticsDialog()
                return true
            }
            // Back on Player never finishes the activity: overlay mode goes to background, dedicated mode ignores it
            if (event.keyCode == KeyEvent.KEYCODE_BACK &&
                currentScreen == Screen.PLAYER &&
                diagnosticsDialog?.isShowing != true
            ) {
                if (prefs.operationMode == AppPrefs.MODE_OVERLAY) moveTaskToBack(true)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun recordSecretOkTap(): Boolean {
        val now = SystemClock.elapsedRealtime()
        okPressTimestamps.addLast(now)
        while (okPressTimestamps.isNotEmpty() && now - okPressTimestamps.first() > SECRET_TAP_WINDOW_MS) {
            okPressTimestamps.removeFirst()
        }
        if (okPressTimestamps.size >= SECRET_TAP_COUNT) {
            okPressTimestamps.clear()
            return true
        }
        return false
    }

    private fun showSplashAndSelfCheck() {
        clearActiveScreen()
        currentScreen = Screen.SPLASH
        val splash = SplashView(this)
        splash.applyBrandFonts()
        rootContainer.addView(splash)

        activityScope.launch {
            splash.setStatus("Menyiapkan gerobak...", 30)
            delay(650L)

            splash.setStatus("Mengecek TV dan internet...", 60)
            val hw = hardwareMonitor.readNow()
            delay(650L)

            if (hw.isOnline) {
                splash.setStatus("Menyamakan jam...", 85)
                withContext(Dispatchers.IO) {
                    heartbeatManager.forceHeartbeat()
                }
            }
            splash.setStatus("Siap! Ayo mulai.", 100)
            delay(700L)

            routeAfterSelfCheck(hw.isOnline)
        }
    }

    private fun routeAfterSelfCheck(isOnline: Boolean) {
        when {
            prefs.isRegistered -> showPlayerScreen()
            !isOnline -> showNetworkScreen()
            else -> showPairingScreen()
        }
    }

    private fun showNetworkScreen() {
        clearActiveScreen()
        currentScreen = Screen.NETWORK
        val view = NetworkView(
            context = this,
            onOpenWifiSettings = {
                try {
                    startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            },
            onRetry = {
                activityScope.launch {
                    val hw = hardwareMonitor.readNow()
                    if (hw.isOnline) {
                        routeAfterSelfCheck(isOnline = true)
                    }
                }
            },
            onOpenDiagnostics = { openDiagnosticsDialog() },
        )
        showWithChrome(view, BottomNav.Tab.QR, scrollable = true)
    }

    private fun showPairingScreen() {
        clearActiveScreen()
        currentScreen = Screen.PAIRING
        val view = PairingView(
            context = this,
            deviceAddress = keyManager.deviceAddress,
            prefs = prefs,
            signer = signer,
            apiClient = apiClient,
            hardwareMonitor = hardwareMonitor,
            onPaired = { showPlayerScreen() },
            onDemoSkip = { showPlayerScreen() },
            onOpenDiagnostics = { openDiagnosticsDialog() },
        )
        pairingView = view
        showWithChrome(view, BottomNav.Tab.QR, scrollable = true)
        view.start()
    }

    private fun showPlayerScreen() {
        clearActiveScreen()
        currentScreen = Screen.PLAYER
        heartbeatManager.start()
        logQueue.start()

        val view = PlayerView(
            context = this,
            deviceAddress = keyManager.deviceAddress,
            prefs = prefs,
            signer = signer,
            hardwareMonitor = hardwareMonitor,
            screenCapturer = screenCapturer,
            apiClient = apiClient,
            heartbeatManager = heartbeatManager,
            logQueue = logQueue,
            mediaCache = mediaCache,
            adScheduler = adScheduler,
        )
        playerView = view
        showWithChrome(view, BottomNav.Tab.DEMO)
        view.start()
    }

    /** Phones get a logo header and bottom navbar; the TV keeps the full screen for ads. */
    private fun showWithChrome(screen: View, tab: BottomNav.Tab, scrollable: Boolean = false) {
        if (!hasTouchscreen()) {
            screen.applyBrandFonts()
            rootContainer.addView(screen)
            return
        }
        fun px(dp: Int) = (dp * resources.displayMetrics.density).toInt()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(TvColors.BG_CANVAS)
        }
        // Floating dark pill top bar (`.top` style): dark-mode logo left, screen chip right
        val title = ScreenTitle(this)
        screenTitle = title
        val header = createFloatingTopBar(this, title)
        column.addView(
            header,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { setMargins(px(16), px(12), px(16), px(12)) },
        )
        val body = if (scrollable) {
            ScrollView(this).apply {
                isFillViewport = true
                addView(screen)
            }
        } else {
            screen
        }
        val frame = FrameLayout(this).apply { addView(body) }
        chromeBody = frame
        column.addView(frame, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        // One navbar instance for the whole activity so the drop can flow between screens
        val nav = bottomNav
            ?: BottomNav(this, onDemo = ::onNavDemo, onQr = ::onNavQr, onHelp = ::openDiagnosticsDialog)
                .also { bottomNav = it }
        (nav.parent as? ViewGroup)?.removeView(nav)
        column.addView(
            nav,
            LinearLayout.LayoutParams(MATCH_PARENT, px(64)).apply { setMargins(px(16), px(8), px(16), px(12)) },
        )
        column.applyBrandFonts()
        rootContainer.addView(column)
        nav.setActive(tab)
        updateTitle()
    }

    private fun updateTitle() {
        val title = screenTitle ?: return
        when {
            helpPage != null -> title.set("Menu", "Bantuan")
            currentScreen == Screen.PAIRING -> title.set("Scan", "QR")
            currentScreen == Screen.NETWORK -> title.set("Cek", "Internet")
            prefs.demoMode -> title.set("Mode", "Demo")
            else -> title.set("Layar", "Iklan")
        }
    }

    private fun screenTab() = if (currentScreen == Screen.PLAYER) BottomNav.Tab.DEMO else BottomNav.Tab.QR

    private fun closeHelp() {
        val page = helpPage ?: return
        helpPage = null
        chromeBody?.removeView(page.content)
        page.release()
        bottomNav?.setActive(screenTab())
        updateTitle()
    }

    private fun onNavDemo() {
        val wasHelpOpen = helpPage != null
        closeHelp()
        if (currentScreen != Screen.PLAYER) {
            prefs.demoMode = true
            showPlayerScreen()
        } else if (!wasHelpOpen) {
            prefs.demoMode = !prefs.demoMode
            updateTitle()
            toast(if (prefs.demoMode) "Mode demo nyala: iklan lebih sering." else "Mode demo mati.")
        }
    }

    private fun onNavQr() {
        closeHelp()
        if (currentScreen == Screen.PAIRING) return
        if (prefs.isRegistered) {
            toast("Box sudah terdaftar, tidak perlu scan QR lagi.")
            return
        }
        heartbeatManager.stop()
        logQueue.stop()
        AdOverlayService.hideAdOverlay(this)
        AdOverlayService.stopService(this)
        showPairingScreen()
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun clearActiveScreen() {
        closeHelp()
        chromeBody = null
        screenTitle = null
        playerView?.release()
        playerView = null
        pairingView?.release()
        pairingView = null
        rootContainer.removeAllViews()
    }

    private fun openDiagnosticsDialog() {
        if (diagnosticsDialog?.isShowing == true || helpPage != null) return
        val dialog = DiagnosticsDialog(
            context = this,
            deviceAddress = keyManager.deviceAddress,
            prefs = prefs,
            signer = signer,
            hardwareMonitor = hardwareMonitor,
            screenCapturer = screenCapturer,
            heartbeatManager = heartbeatManager,
            logQueue = logQueue,
            mediaCache = mediaCache,
            adScheduler = adScheduler,
            captureSurfaceProvider = { playerView?.getActiveCaptureSurface() },
            captureFallbackViewProvider = { rootContainer },
            onModeChanged = {
                // Re-evaluate hardware guard state immediately on bypass/mode toggle
                activityScope.launch { hardwareMonitor.readNow() }
            },
            onPairingReset = {
                heartbeatManager.stop()
                logQueue.stop()
                AdOverlayService.hideAdOverlay(this)
                AdOverlayService.stopService(this)
                keyManager.resetKey()
                activityScope.launch {
                    val hw = hardwareMonitor.readNow()
                    if (hw.isOnline) showPairingScreen() else showNetworkScreen()
                }
            },
        )
        // Phones: a page above the navbar, not a popup (the screen underneath keeps running)
        val frame = chromeBody
        if (frame != null) {
            helpPage = dialog
            dialog.content.isClickable = true // taps must not reach the screen underneath
            frame.addView(dialog.content, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            dialog.content.applyBrandFonts()
            dialog.startRefreshing()
            bottomNav?.setActive(BottomNav.Tab.HELP)
            updateTitle()
            return
        }
        dialog.setOnDismissListener {
            diagnosticsDialog = null
            applyImmersiveFullscreen()
        }
        diagnosticsDialog = dialog
        dialog.content.applyBrandFonts()
        dialog.show()
    }

    private fun applyImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    companion object {
        private const val SECRET_TAP_COUNT = 5
        private const val SECRET_TAP_WINDOW_MS = 2_000L
    }
}
