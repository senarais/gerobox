package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/** One tile of the phone help grid: icon, title, short explanation, and an ON/OFF pill for toggles. */
internal class HelpCard(
    context: Context,
    icon: Int,
    title: String,
    description: String,
    tint: Int,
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

        val top = LinearLayout(context)
        top.addView(
            context.iconTile(icon, if (danger) Color.WHITE else tint, if (danger) TvColors.STATUS_ERR else TvColors.TEXT_PRIMARY),
        )
        pill = if (toggle) {
            context.text("", 12f, font = Brand.bold).apply { setPadding(dp(10), dp(4), dp(10), dp(4)) }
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
        addView(context.text(description, 12.5f, TvColors.TEXT_SECONDARY))
        paint(false)
    }

    fun setOn(on: Boolean) {
        pill?.text = if (on) "● NYALA" else "○ MATI"
        pill?.setTextColor(if (on) Color.WHITE else TvColors.TEXT_SECONDARY)
        pill?.background = rounded(if (on) TvColors.STATUS_OK else Brand.SOFT_SAND, 20)
        paint(on)
    }

    private fun paint(on: Boolean) {
        val fill = when {
            danger -> TvColors.ERR_BG
            on -> Brand.SOFT_OK
            else -> TvColors.BG_SURFACE
        }
        val shape = rounded(fill, 22, if (on) TvColors.STATUS_OK else TvColors.BORDER)
        background = RippleDrawable(ColorStateList.valueOf(TvColors.BORDER), shape, null)
    }
}
