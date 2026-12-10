package com.depinads.stb.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R

/**
 * Page 1: Splash & Self-Check.
 * Centered dark STB Hardware Chassis card (`.stb-cta`) with yellow pins, LED bar, dark-mode logo, and progress pill.
 */
class SplashView(context: Context) : LinearLayout(context) {

    private val ledBar: StbLedBar
    private val statusText: TextView
    private val progressTrack: FrameLayout
    private val progressFill: View
    private val progressDrawable: GradientDrawable
    private var progressFraction = 0f
    private var progressAnim: ValueAnimator? = null

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(TvColors.BG_CANVAS)
        if (context.hasTouchscreen()) {
            setPadding(dp(20), dp(24), dp(20), dp(24))
        } else {
            applyTvOverscanPadding()
        }

        val shell = LinearLayout(context).apply {
            orientation = VERTICAL
        }

        val chassis = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = createPanelBg(
                fillColor = TvColors.TV_BG,
                strokeColor = TvColors.TV_BORDER,
                radiusDp = 24,
                strokeDp = 2f,
                context = context,
            )
            setPadding(dp(24), dp(20), dp(24), dp(28))
        }

        ledBar = createStbHardwareBar(context, "BOOTING", TvColors.HIGHLIGHT)
        chassis.addView(ledBar, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val logo = ImageView(context).apply {
            setImageResource(R.drawable.logo_gerobox_gelap)
            adjustViewBounds = true
            contentDescription = "Gerobox"
            scaleX = 0.92f
            scaleY = 0.92f
            alpha = 0f
        }
        chassis.addView(
            logo,
            LayoutParams(dp(220), LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(28)
                bottomMargin = dp(24)
            },
        )
        logo.animate()
            .alpha(1f)
            .scaleX(1f)
            .scaleY(1f)
            .setInterpolator(DecelerateInterpolator())
            .setDuration(420L)
            .start()

        progressTrack = FrameLayout(context).apply {
            background = GradientDrawable().apply {
                setColor(TvColors.TV_BORDER)
                cornerRadius = dp(4).toFloat()
            }
        }
        progressDrawable = GradientDrawable().apply {
            setColor(TvColors.ACCENT_BRIGHT)
            cornerRadius = dp(4).toFloat()
        }
        progressFill = View(context).apply {
            background = progressDrawable
        }
        progressTrack.addView(progressFill, FrameLayout.LayoutParams(0, FrameLayout.LayoutParams.MATCH_PARENT))
        progressTrack.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            applyFillWidth(progressFraction)
        }
        chassis.addView(
            progressTrack,
            LayoutParams(LayoutParams.MATCH_PARENT, dp(8)).apply {
                marginStart = dp(12)
                marginEnd = dp(12)
            },
        )

        statusText = TextView(context).apply {
            setTextColor(TvColors.TV_TEXT_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Brand.semibold
            gravity = Gravity.CENTER
        }
        chassis.addView(
            statusText,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(14)
            },
        )

        shell.addView(chassis, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        // STB feet beneath the chassis (matches `.stb-cta-feet`)
        val feetRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            setPadding(dp(32), 0, dp(32), 0)
        }
        fun foot() = View(context).apply {
            val r = dp(8).toFloat()
            background = GradientDrawable().apply {
                setColor(TvColors.TV_BG)
                cornerRadii = floatArrayOf(0f, 0f, 0f, 0f, r, r, r, r)
            }
        }
        feetRow.addView(foot(), LayoutParams(dp(56), dp(10)))
        feetRow.addView(View(context), LayoutParams(0, 0, 1f))
        feetRow.addView(foot(), LayoutParams(dp(56), dp(10)))
        shell.addView(feetRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))

        val shellWidth = if (context.hasTouchscreen()) LayoutParams.MATCH_PARENT else dp(520)
        addView(shell, LayoutParams(shellWidth, LayoutParams.WRAP_CONTENT))
    }

    override fun onDetachedFromWindow() {
        progressAnim?.cancel()
        progressAnim = null
        super.onDetachedFromWindow()
    }

    fun setStatus(message: String, percent: Int) {
        statusText.text = message
        val clamped = percent.coerceIn(0, 100)
        if (clamped >= 100) {
            ledBar.setLed("READY", TvColors.STATUS_OK)
            progressDrawable.setColor(TvColors.STATUS_OK)
        } else {
            ledBar.setLed("BOOTING", TvColors.HIGHLIGHT)
            progressDrawable.setColor(TvColors.ACCENT_BRIGHT)
        }

        val target = clamped / 100f
        progressAnim?.cancel()
        progressAnim = ValueAnimator.ofFloat(progressFraction, target).apply {
            duration = 480L
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                progressFraction = it.animatedValue as Float
                applyFillWidth(progressFraction)
            }
            start()
        }
    }

    private fun applyFillWidth(fraction: Float) {
        val total = progressTrack.width
        if (total <= 0) return
        val lp = progressFill.layoutParams
        lp.width = if (fraction <= 0f) 0 else (total * fraction).toInt().coerceAtLeast(dp(8))
        progressFill.layoutParams = lp
    }
}
