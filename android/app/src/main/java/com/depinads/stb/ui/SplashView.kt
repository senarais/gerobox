package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/**
 * Page 1: Splash & Self-Check.
 * Asymmetric bottom-left broadcast sign-on screen (matte charcoal, high contrast).
 */
class SplashView(context: Context) : LinearLayout(context) {

    private val statusText: TextView

    init {
        orientation = VERTICAL
        gravity = Gravity.BOTTOM or Gravity.START
        setBackgroundColor(TvColors.BG_CANVAS)
        applyTvOverscanPadding()

        addView(createSignalRule(context, widthDp = 64))

        val title = TextView(context).apply {
            text = "STB Node Player"
            setTextColor(TvColors.TEXT_PRIMARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 44f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(16), 0, dp(6))
        }
        addView(title)

        val subtitle = TextView(context).apply {
            text = "Mini-Videotron DePIN (Base Sepolia)"
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
        }
        addView(subtitle)

        val progressRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(28), 0, 0)
        }

        val spinner = ProgressBar(context).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(TvColors.ACCENT)
        }
        progressRow.addView(
            spinner,
            LayoutParams(dp(24), dp(24)).apply {
                marginEnd = dp(14)
            },
        )

        statusText = TextView(context).apply {
            text = "Memuat kunci perangkat..."
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        }
        progressRow.addView(statusText)

        addView(progressRow)
    }

    fun setStatus(message: String) {
        post { statusText.text = message }
    }
}
