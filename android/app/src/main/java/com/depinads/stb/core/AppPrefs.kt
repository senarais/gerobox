package com.depinads.stb.core

import android.content.Context
import android.content.SharedPreferences

class AppPrefs(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var isRegistered: Boolean
        get() = prefs.getBoolean(KEY_IS_REGISTERED, false)
        set(value) = prefs.edit().putBoolean(KEY_IS_REGISTERED, value).apply()

    var hostAddress: String
        get() = prefs.getString(KEY_HOST_ADDRESS, "") ?: ""
        set(value) = prefs.edit().putString(KEY_HOST_ADDRESS, value).apply()

    var registryAddress: String
        get() = prefs.getString(KEY_REGISTRY_ADDRESS, DEFAULT_REGISTRY_ADDRESS)
            ?.takeIf { it.isNotBlank() } ?: DEFAULT_REGISTRY_ADDRESS
        set(value) = prefs.edit().putString(KEY_REGISTRY_ADDRESS, value.trim()).apply()

    var backendBaseUrl: String
        get() = prefs.getString(KEY_BACKEND_BASE_URL, DEFAULT_BACKEND_URL) ?: DEFAULT_BACKEND_URL
        set(value) = prefs.edit().putString(KEY_BACKEND_BASE_URL, value.trimEnd('/')).apply()

    var demoMode: Boolean
        get() = prefs.getBoolean(KEY_DEMO_MODE, true)
        set(value) = prefs.edit().putBoolean(KEY_DEMO_MODE, value).apply()

    var bypassHdmiCheck: Boolean
        get() = prefs.getBoolean(KEY_BYPASS_HDMI_CHECK, false)
        set(value) = prefs.edit().putBoolean(KEY_BYPASS_HDMI_CHECK, value).apply()

    var operationMode: String
        get() = prefs.getString(KEY_OPERATION_MODE, MODE_DEDICATED) ?: MODE_DEDICATED
        set(value) = prefs.edit().putString(KEY_OPERATION_MODE, value).apply()

    var openHour: Int
        get() = prefs.getInt(KEY_OPEN_HOUR, 9)
        set(value) = prefs.edit().putInt(KEY_OPEN_HOUR, value).apply()

    var closeHour: Int
        get() = prefs.getInt(KEY_CLOSE_HOUR, 22)
        set(value) = prefs.edit().putInt(KEY_CLOSE_HOUR, value).apply()

    var venueName: String
        get() = prefs.getString(KEY_VENUE_NAME, "Venue Demo") ?: "Venue Demo"
        set(value) = prefs.edit().putString(KEY_VENUE_NAME, value).apply()

    var lastSeq: Long
        get() = prefs.getLong(KEY_LAST_SEQ, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_SEQ, value).commit().let { }

    @Synchronized
    fun nextSeq(): Long {
        val next = prefs.getLong(KEY_LAST_SEQ, 0L) + 1L
        prefs.edit().putLong(KEY_LAST_SEQ, next).commit()
        return next
    }

    var serverTimeOffsetMs: Long
        get() = prefs.getLong(KEY_SERVER_TIME_OFFSET_MS, 0L)
        set(value) = prefs.edit().putLong(KEY_SERVER_TIME_OFFSET_MS, value).apply()

    fun correctedNowMs(): Long = System.currentTimeMillis() + serverTimeOffsetMs

    @Synchronized
    fun resetPairing() {
        prefs.edit()
            .putBoolean(KEY_IS_REGISTERED, false)
            .putString(KEY_HOST_ADDRESS, "")
            .putString(KEY_REGISTRY_ADDRESS, DEFAULT_REGISTRY_ADDRESS)
            .putLong(KEY_LAST_SEQ, 0L)
            .commit()
    }

    companion object {
        private const val PREFS_NAME = "depinads_stb_prefs"
        private const val DEFAULT_BACKEND_URL = "https://gerobox-web.vercel.app/api"
        private const val DEFAULT_REGISTRY_ADDRESS = "0x0000000000000000000000000000000000000000"

        const val MODE_DEDICATED = "DEDICATED"
        const val MODE_OVERLAY = "OVERLAY"

        private const val KEY_IS_REGISTERED = "is_registered"
        private const val KEY_HOST_ADDRESS = "host_address"
        private const val KEY_REGISTRY_ADDRESS = "registry_address"
        private const val KEY_BACKEND_BASE_URL = "backend_base_url"
        private const val KEY_DEMO_MODE = "demo_mode"
        private const val KEY_BYPASS_HDMI_CHECK = "bypass_hdmi_check"
        private const val KEY_OPERATION_MODE = "operation_mode"
        private const val KEY_OPEN_HOUR = "open_hour"
        private const val KEY_CLOSE_HOUR = "close_hour"
        private const val KEY_VENUE_NAME = "venue_name"
        private const val KEY_LAST_SEQ = "last_seq"
        private const val KEY_SERVER_TIME_OFFSET_MS = "server_time_offset_ms"
    }
}
