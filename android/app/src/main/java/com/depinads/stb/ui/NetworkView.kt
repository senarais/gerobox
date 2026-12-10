package com.depinads.stb.ui

import android.content.Context
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R

/**
 * Page 2: Network Setup.
 * Shown only if STB is unpaired AND offline. 100% TV Remote D-Pad navigable.
 */
class NetworkView(
    context: Context,
    private val onOpenWifiSettings: () -> Unit,
    private val onRetry: () -> Unit,
    private val onOpenDiagnostics: () -> Unit,
) : LinearLayout(context) {

    private val btnWifi: Button

    init {
        orientation = VERTICAL
        setBackgroundColor(TvColors.BG_CANVAS)
        val phone = context.hasTouchscreen()
        if (phone) {
            setPadding(dp(20), dp(8), dp(20), dp(20))
        } else {
            applyTvOverscanPadding()
            val offlineBadge = StatusBadge(context).apply {
                setBadge(
                    text = "OFFLINE",
                    dotColor = TvColors.HIGHLIGHT,
                    fillColor = TvColors.TV_BORDER,
                    textColor = TvColors.TV_TEXT,
                    strokeColor = TvColors.TV_BORDER,
                    radiusDp = 20,
                )
            }
            addView(
                createFloatingTopBar(context, offlineBadge),
                LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(24)
                },
            )
        }

        val centerWrap = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER
        }

        val card = LinearLayout(context).apply {
            orientation = VERTICAL
            background = createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.BORDER,
                radiusDp = 12,
                strokeDp = 1f,
                context = context,
            )
            setPadding(dp(24), dp(24), dp(24), dp(24))
        }

        val topRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        topRow.addView(context.iconTile(R.drawable.ic_wifi, TvColors.BG_ELEVATED, TvColors.ACCENT, 44, 10))
        val warnBadge = StatusBadge(context).apply {
            setBadge(
                text = "Tidak ada koneksi internet",
                dotColor = TvColors.STATUS_WARN,
                fillColor = TvColors.WARN_BG,
                textColor = TvColors.STATUS_WARN,
                strokeColor = TvColors.WARN_BG,
                radiusDp = 6,
            )
        }
        topRow.addView(
            warnBadge,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginStart = dp(12)
            },
        )
        card.addView(topRow)

        val heading = TextView(context).apply {
            text = "Perangkat belum terhubung ke WiFi atau LAN."
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (phone) 24f else 30f)
            typeface = Brand.display
            letterSpacing = -0.02f
            setPadding(0, dp(18), 0, dp(10))
        }
        card.addView(heading)

        val desc = TextView(context).apply {
            text = "Sambungkan jaringan terlebih dahulu agar box dapat didaftarkan ke akun Host."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Brand.body
            setPadding(0, 0, 0, dp(24))
        }
        card.addView(desc)

        val btnRow = LinearLayout(context).apply {
            orientation = if (phone) VERTICAL else HORIZONTAL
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
            LayoutParams(
                if (phone) LayoutParams.MATCH_PARENT else LayoutParams.WRAP_CONTENT,
                LayoutParams.WRAP_CONTENT,
            ).apply {
                if (phone) bottomMargin = dp(10) else marginEnd = dp(12)
            },
        )
        btnRow.addView(
            btnRetry,
            LayoutParams(
                if (phone) LayoutParams.MATCH_PARENT else LayoutParams.WRAP_CONTENT,
                LayoutParams.WRAP_CONTENT,
            ).apply {
                if (!phone) marginEnd = dp(12)
            },
        )

        if (!phone) {
            val btnTech = createTvButton(
                context = context,
                label = "Menu Bantuan",
                primary = false,
                onClick = onOpenDiagnostics,
            )
            btnRow.addView(btnTech, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        }

        card.addView(btnRow)
        centerWrap.addView(
            card,
            LayoutParams(
                if (phone) LayoutParams.MATCH_PARENT else dp(760),
                LayoutParams.WRAP_CONTENT,
            ),
        )

        addView(centerWrap, LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
        post { btnWifi.requestFocus() }
    }
}
