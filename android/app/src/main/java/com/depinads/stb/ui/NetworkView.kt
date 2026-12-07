package com.depinads.stb.ui

import android.content.Context
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Page 2: Network Setup.
 * Shown only if STB is unpaired AND offline. 100% TV Remote D-Pad navigable.
 */
class NetworkView(
    context: Context,
    private val onOpenWifiSettings: () -> Unit,
    private val onRetry: () -> Unit,
    private val onOpenDiagnostics: () -> Unit,
) : FrameLayout(context) {

    private val btnWifi: Button

    init {
        setBackgroundColor(TvColors.BG_CANVAS)
        applyTvOverscanPadding()

        val mainCol = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
        }

        val statusLabel = TextView(context).apply {
            text = "Status: Tidak ada koneksi internet"
            setTextColor(TvColors.STATUS_WARN)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(12))
        }
        mainCol.addView(statusLabel)

        val heading = TextView(context).apply {
            text = "Perangkat belum terhubung ke WiFi atau LAN."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (context.hasTouchscreen()) 26f else 34f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(12))
        }
        mainCol.addView(heading)

        val desc = TextView(context).apply {
            text = "Sambungkan jaringan terlebih dahulu agar box dapat didaftarkan ke akun Host."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setPadding(0, 0, 0, dp(32))
        }
        mainCol.addView(desc)

        val btnRow = LinearLayout(context).apply {
            orientation = if (context.hasTouchscreen()) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
            gravity = Gravity.START
        }

        btnWifi = createTvButton(
            context = context,
            label = "Buka Pengaturan WiFi",
            primary = true,
            onClick = onOpenWifiSettings,
        )
        val btnRetry = createTvButton(
            context = context,
            label = "Coba Lagi",
            primary = false,
            onClick = onRetry,
        )

        btnRow.addView(
            btnWifi,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(16)
            },
        )
        btnRow.addView(
            btnRetry,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        mainCol.addView(btnRow)

        addView(
            mainCol,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER_VERTICAL),
        )

        val btnTech = createTvButton(
            context = context,
            label = "Menu Bantuan",
            primary = false,
            onClick = onOpenDiagnostics,
        )
        if (!context.hasTouchscreen()) addView(
            btnTech,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.END),
        )

        post { btnWifi.requestFocus() }
    }
}
