package com.depinads.stb.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.animation.OvershootInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.depinads.stb.R

/** Page 1: Splash & Self-Check. Centered logo with a loading bar. */
class SplashView(context: Context) : LinearLayout(context) {

    private val statusText: TextView
    private val bar: ProgressBar
    private val logo: ImageView
    private val float: ObjectAnimator

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(TvColors.BG_CANVAS)
        applyTvOverscanPadding()

        logo = ImageView(context).apply {
            setImageResource(R.drawable.logo_gerobox)
            adjustViewBounds = true
            contentDescription = "Gerobox"
            scaleX = 0.6f
            scaleY = 0.6f
            alpha = 0f
        }
        addView(logo, LayoutParams(dp(300), LayoutParams.WRAP_CONTENT))
        logo.animate().alpha(1f).scaleX(1f).scaleY(1f)
            .setInterpolator(OvershootInterpolator(2f)).setDuration(600L)

        float = ObjectAnimator.ofFloat(logo, View.TRANSLATION_Y, 0f, -dp(10).toFloat()).apply {
            duration = 800L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
        }

        bar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 1000
            progressTintList = ColorStateList.valueOf(TvColors.ACCENT)
            progressBackgroundTintList = ColorStateList.valueOf(TvColors.BORDER)
            scaleY = 2.5f
        }
        addView(bar, LayoutParams(dp(260), LayoutParams.WRAP_CONTENT).apply { topMargin = dp(40) })

        statusText = TextView(context).apply {
            setTextColor(TvColors.TEXT_SECONDARY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        addView(statusText, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(18) })
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        float.start()
    }

    override fun onDetachedFromWindow() {
        float.cancel()
        super.onDetachedFromWindow()
    }

    fun setStatus(message: String, percent: Int) {
        statusText.text = message
        ObjectAnimator.ofInt(bar, "progress", percent * 10).setDuration(600L).start()
    }
}
