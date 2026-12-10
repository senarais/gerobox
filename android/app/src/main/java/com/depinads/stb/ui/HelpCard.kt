package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * One tile of the phone help grid: unified Warung Hangat card (`12dp` radius, `#FFFDF8` surface, `#E2D3B8` border).
 */
internal class HelpCard(
    context: Context,
    icon: Int,
    title: String,
    description: String,
    @Suppress("UNUSED_PARAMETER") tint: Int,
    private val danger: Boolean,
    toggle: Boolean,
    onClick: () -> Unit,
) : LinearLayout(context) {

    private val pill: TextView?

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(14), dp(14), dp(14))
        isFocusable = true
        setOnClickListener { onClick() }

        val top = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
        }
        top.addView(
            context.iconTile(
                icon = icon,
                fill = if (danger) Color.WHITE else TvColors.BG_ELEVATED,
                tint = if (danger) TvColors.STATUS_ERR else TvColors.ACCENT,
                sizeDp = 40,
                radiusDp = 10,
            ),
        )
        pill = if (toggle) {
            context.text("", 11.5f, font = Brand.bold).apply { setPadding(dp(9), dp(3), dp(9), dp(3)) }
        } else {
            null
        }
        if (pill != null) {
            top.addView(View(context), LayoutParams(0, 0, 1f))
            top.addView(pill)
        }
        addView(top, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        addView(
            context.text(title, 15f, if (danger) TvColors.STATUS_ERR else TvColors.TEXT_PRIMARY, Brand.bold)
                .apply { setPadding(0, dp(12), 0, dp(2)) },
        )
        addView(context.text(description, 12.5f, TvColors.TEXT_SECONDARY, Brand.body))
        paint(false)
    }

    fun setOn(on: Boolean) {
        pill?.text = if (on) "● NYALA" else "○ MATI"
        pill?.setTextColor(if (on) TvColors.STATUS_OK else TvColors.TEXT_SECONDARY)
        pill?.background = if (on) {
            createPanelBg(
                fillColor = TvColors.BG_SURFACE,
                strokeColor = TvColors.STATUS_OK,
                radiusDp = 20,
                strokeDp = 1f,
                context = context,
            )
        } else {
            createPanelBg(
                fillColor = TvColors.BG_ELEVATED,
                strokeColor = TvColors.BORDER,
                radiusDp = 20,
                strokeDp = 1f,
                context = context,
            )
        }
        paint(on)
    }

    private fun paint(on: Boolean) {
        val fill = if (danger) TvColors.ERR_BG else TvColors.BG_SURFACE
        val strokeColor = when {
            danger -> TvColors.STATUS_ERR
            on -> TvColors.STATUS_OK
            else -> TvColors.BORDER
        }
        val strokeDp = if (on) 1.5f else 1f
        val shape = GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(12).toFloat()
            setStroke((strokeDp * resources.displayMetrics.density).toInt().coerceAtLeast(1), strokeColor)
        }
        background = RippleDrawable(ColorStateList.valueOf(TvColors.BORDER), shape, null)
    }
}
