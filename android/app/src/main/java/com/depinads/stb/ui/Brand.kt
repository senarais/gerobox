package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Same fonts and soft tints as the web ("Warung Hangat"): Lilita One for titles, DM Sans for text. */
internal object Brand {
    var display: Typeface = Typeface.DEFAULT_BOLD
        private set
    var body: Typeface = Typeface.DEFAULT
        private set
    var bold: Typeface = Typeface.DEFAULT_BOLD
        private set

    val HIGHLIGHT = Color.parseColor("#F2B632") // --highlight: marker behind text, never the text itself
    val SOFT_ACCENT = Color.parseColor("#F9E0D4")
    val SOFT_YELLOW = Color.parseColor("#FCEBC0") // --warn-bg
    val SOFT_OK = Color.parseColor("#E0EFE4")
    val SOFT_SAND = Color.parseColor("#F1E6D0") // --bg-sunken

    fun load(context: Context) {
        val assets = context.assets
        display = Typeface.createFromAsset(assets, "fonts/lilita_one.ttf")
        body = Typeface.createFromAsset(assets, "fonts/dm_sans.ttf")
        bold = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Typeface.Builder(assets, "fonts/dm_sans.ttf").setFontVariationSettings("'wght' 700").setWeight(700).build()
        } else {
            Typeface.create(body, Typeface.BOLD)
        }
    }
}

/** Swaps every system font in a view tree for the brand fonts; views already using a brand font stay. */
internal fun View.applyBrandFonts() {
    if (this is TextView && typeface !== Brand.display && typeface !== Brand.bold) {
        typeface = if (typeface?.isBold == true) Brand.bold else Brand.body
    }
    if (this is ViewGroup) for (i in 0 until childCount) getChildAt(i).applyBrandFonts()
}

internal fun View.rounded(fill: Int, radiusDp: Int = 24, stroke: Int? = null) = GradientDrawable().apply {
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

/** Icon centered in a rounded tile. */
internal fun Context.iconTile(icon: Int, fill: Int, tint: Int, sizeDp: Int = 44) = ImageView(this).apply {
    setImageResource(icon)
    imageTintList = ColorStateList.valueOf(tint)
    background = rounded(fill, 14)
    val pad = dp(sizeDp / 4)
    setPadding(pad, pad, pad, pad)
    layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
}

/** Screen name: first word plain, second word on a tilted marker. */
internal class ScreenTitle(context: Context) : LinearLayout(context) {
    private val first = context.text("", 22f, font = Brand.display)
    private val second = context.text("", 22f, font = Brand.display)

    init {
        gravity = Gravity.CENTER_VERTICAL
        second.background = rounded(Brand.HIGHLIGHT, 8)
        second.setPadding(dp(8), dp(1), dp(8), dp(3))
        second.rotation = -3f
        addView(first)
        addView(second, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply { marginStart = dp(5) })
    }

    fun set(a: String, b: String) {
        if (first.text.toString() == a && second.text.toString() == b) return
        first.text = a
        second.text = b
        second.scaleX = 0.6f
        second.scaleY = 0.6f
        second.animate().scaleX(1f).scaleY(1f).setDuration(300L)
    }
}

/** Cards slide up one after another when a screen opens. */
internal fun ViewGroup.animateIn() {
    for (i in 0 until childCount) {
        val child = getChildAt(i)
        child.alpha = 0f
        child.translationY = dp(24).toFloat()
        child.animate().alpha(1f).translationY(0f)
            .setStartDelay(i * 60L)
            .setInterpolator(DecelerateInterpolator())
            .setDuration(350L)
    }
}
