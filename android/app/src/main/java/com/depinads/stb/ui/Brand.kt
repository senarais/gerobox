package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Same fonts and tokens as the web ("Warung Hangat"): Allo (Regular/SemiBold/Bold/ExtraBold) + Monospace.
 */
internal object Brand {
    var display: Typeface = Typeface.DEFAULT_BOLD
        private set
    var bold: Typeface = Typeface.DEFAULT_BOLD
        private set
    var semibold: Typeface = Typeface.DEFAULT_BOLD
        private set
    var body: Typeface = Typeface.DEFAULT
        private set
    val mono: Typeface = Typeface.MONOSPACE

    @Volatile
    private var loaded = false

    val HIGHLIGHT = TvColors.HIGHLIGHT
    val SOFT_ACCENT = TvColors.BG_ELEVATED
    val SOFT_YELLOW = TvColors.WARN_BG
    val SOFT_OK = TvColors.BG_ELEVATED
    val SOFT_SAND = TvColors.BG_ELEVATED

    fun load(context: Context) {
        val assets = context.assets
        try {
            display = Typeface.createFromAsset(assets, "fonts/allo_extrabold.ttf")
            bold = Typeface.createFromAsset(assets, "fonts/allo_bold.ttf")
            semibold = Typeface.createFromAsset(assets, "fonts/allo_semibold.ttf")
            body = Typeface.createFromAsset(assets, "fonts/allo_regular.ttf")
            loaded = true
        } catch (_: Exception) {
            display = Typeface.DEFAULT_BOLD
            bold = Typeface.DEFAULT_BOLD
            semibold = Typeface.DEFAULT_BOLD
            body = Typeface.DEFAULT
        }
    }

    fun loadIfNeeded(context: Context) {
        if (!loaded) load(context)
    }
}

/**
 * Swaps system fonts in a view tree for Allo weights while preserving explicit Brand weights and Monospace.
 */
internal fun View.applyBrandFonts() {
    if (this is TextView) {
        val tf = typeface
        val keep = tf === Brand.display ||
            tf === Brand.bold ||
            tf === Brand.semibold ||
            tf === Brand.body ||
            tf === Brand.mono ||
            tf === Typeface.MONOSPACE
        if (!keep) {
            typeface = if (tf?.isBold == true) Brand.bold else Brand.body
        }
    }
    if (this is ViewGroup) {
        for (i in 0 until childCount) getChildAt(i).applyBrandFonts()
    }
}

internal fun View.rounded(fill: Int, radiusDp: Int = 12, stroke: Int? = null) = GradientDrawable().apply {
    setColor(fill)
    cornerRadius = dp(radiusDp).toFloat()
    if (stroke != null) setStroke(dp(1), stroke)
}

internal fun Context.text(
    value: String,
    sp: Float,
    color: Int = TvColors.TEXT_PRIMARY,
    font: Typeface = Brand.body,
) = TextView(this).apply {
    text = value
    setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
    setTextColor(color)
    typeface = font
}

/** Icon centered in a rounded tile (matches web `.verify-ic`). */
internal fun Context.iconTile(
    icon: Int,
    fill: Int = TvColors.BG_ELEVATED,
    tint: Int = TvColors.ACCENT,
    sizeDp: Int = 44,
    radiusDp: Int = 10,
) = ImageView(this).apply {
    setImageResource(icon)
    imageTintList = ColorStateList.valueOf(tint)
    background = rounded(fill, radiusDp)
    val pad = dp(sizeDp / 4)
    setPadding(pad, pad, pad, pad)
    layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
}

/**
 * Compact dark-navbar pill chip showing current screen name (`TV_BORDER` pill + `HIGHLIGHT` dot).
 */
internal class ScreenTitle(context: Context) : LinearLayout(context) {
    private val dot = View(context)
    private val label = context.text("", 13f, TvColors.TV_TEXT, Brand.semibold)

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = rounded(TvColors.TV_BORDER, 20)
        setPadding(dp(10), dp(6), dp(12), dp(6))
        dot.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(TvColors.HIGHLIGHT)
        }
        addView(dot, LayoutParams(dp(8), dp(8)))
        addView(label, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(6)
        })
    }

    fun set(a: String, b: String) {
        val next = "$a $b".trim()
        if (label.text.toString() == next) return
        label.text = next
        alpha = 0.6f
        animate().alpha(1f).setDuration(200L).start()
    }
}

/** Cards slide up one after another when a screen opens. */
internal fun ViewGroup.animateIn() {
    for (i in 0 until childCount) {
        val child = getChildAt(i)
        child.alpha = 0f
        child.translationY = dp(20).toFloat()
        child.animate().alpha(1f).translationY(0f)
            .setStartDelay(i * 50L)
            .setInterpolator(DecelerateInterpolator())
            .setDuration(320L)
    }
}
