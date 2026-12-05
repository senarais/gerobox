package com.depinads.stb.boot

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import com.depinads.stb.MainActivity
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import kotlin.system.exitProcess

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == ACTION_QUICKBOOT_POWERON) {
            Log.i(TAG, "Boot received ($action), launching MainActivity")
            val launch = Intent(context, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            try {
                context.startActivity(launch)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to start MainActivity on boot", t)
            }
        }
    }

    companion object {
        private const val TAG = "BootReceiver"
        private const val ACTION_QUICKBOOT_POWERON = "android.intent.action.QUICKBOOT_POWERON"
        private const val CRASH_LOG_FILE = "last_crash.log"
        private const val RESTART_DELAY_MS = 3_000L

        fun installCrashWatchdog(context: Context) {
            val appContext = context.applicationContext
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                try {
                    val sw = StringWriter()
                    throwable.printStackTrace(PrintWriter(sw))
                    val logText = "ts=${System.currentTimeMillis()} thread=${thread.name}\n$sw"
                    File(appContext.filesDir, CRASH_LOG_FILE).writeText(logText.take(8192))
                    Log.e(TAG, "Uncaught exception; scheduling restart in ${RESTART_DELAY_MS}ms", throwable)

                    val restartIntent = Intent(appContext, MainActivity::class.java).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                    }
                    val pi = PendingIntent.getActivity(
                        appContext,
                        1001,
                        restartIntent,
                        PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                    )
                    val am = appContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                    am?.set(
                        AlarmManager.ELAPSED_REALTIME_WAKEUP,
                        SystemClock.elapsedRealtime() + RESTART_DELAY_MS,
                        pi
                    )
                } catch (t: Throwable) {
                    Log.e(TAG, "Crash watchdog failed", t)
                } finally {
                    previous?.uncaughtException(thread, throwable)
                    exitProcess(2)
                }
            }
        }
    }
}
