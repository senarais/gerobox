package com.depinads.stb

import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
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
import com.depinads.stb.playback.AdScheduler
import com.depinads.stb.playback.MediaCache
import com.depinads.stb.ui.DiagnosticsDialog
import com.depinads.stb.ui.NetworkView
import com.depinads.stb.ui.PairingView
import com.depinads.stb.ui.PlayerView
import com.depinads.stb.ui.SplashView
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

    private val okPressTimestamps = ArrayDeque<Long>(SECRET_TAP_COUNT + 1)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Crash watchdog for 24/7 unattended recovery
        BootReceiver.installCrashWatchdog(this)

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
        activityScope.cancel()
        super.onDestroy()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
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
        rootContainer.addView(splash)

        activityScope.launch {
            splash.setStatus("Memuat kunci perangkat (${keyManager.deviceAddress.take(10)}...)...")
            delay(650L)

            splash.setStatus("Memeriksa HDMI & WiFi...")
            val hw = hardwareMonitor.readNow()
            delay(650L)

            if (hw.isOnline) {
                splash.setStatus("Menyinkronkan waktu server...")
                withContext(Dispatchers.IO) {
                    heartbeatManager.forceHeartbeat()
                }
            }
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
        rootContainer.addView(view)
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
        rootContainer.addView(view)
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
        rootContainer.addView(view)
        view.start()
    }

    private fun clearActiveScreen() {
        playerView?.release()
        playerView = null
        pairingView?.release()
        pairingView = null
        rootContainer.removeAllViews()
    }

    private fun openDiagnosticsDialog() {
        if (diagnosticsDialog?.isShowing == true) return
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
                activityScope.launch {
                    val hw = hardwareMonitor.readNow()
                    if (hw.isOnline) showPairingScreen() else showNetworkScreen()
                }
            },
        )
        dialog.setOnDismissListener {
            diagnosticsDialog = null
            applyImmersiveFullscreen()
        }
        diagnosticsDialog = dialog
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
