package com.depinads.stb.ui

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout

/**
 * "Warung Hangat" brand palette, same tokens as web/src/app/globals.css.
 */
internal object TvColors {
    val BG_CANVAS = Color.parseColor("#FBF4E6") // --bg-page
    val BG_SURFACE = Color.parseColor("#FFFDF8") // --bg-card
    val BG_ELEVATED = Color.parseColor("#F1E6D0") // --bg-sunken
    val BORDER = Color.parseColor("#E2D3B8") // --line

    val TEXT_PRIMARY = Color.parseColor("#3A2A1F") // --ink
    val TEXT_SECONDARY = Color.parseColor("#6B574A") // --ink-muted

    val ACCENT = Color.parseColor("#C24116") // --accent

    val STATUS_OK = Color.parseColor("#2E7D4F") // --ok
    val STATUS_WARN = Color.parseColor("#7A4B00") // --warn-ink
    val STATUS_ERR = Color.parseColor("#B3261E") // --err
    val ERR_BG = Color.parseColor("#FBE3E0") // --err-bg

    // Dark TV tokens, only for the after-hours standby screen
    val TV_BG = Color.parseColor("#0C0D0F") // --tv-0
    val TV_TEXT = Color.parseColor("#F3F2EE") // --tv-text
}

internal fun Context.hasTouchscreen(): Boolean =
    packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)

internal fun View.dp(value: Int): Int =
    TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value.toFloat(),
        resources.displayMetrics,
    ).toInt()

/**
 * 5% TV overscan safe-area padding on all edges (1920x1080 -> ~96px H, ~54px V).
 */
internal fun View.applyTvOverscanPadding() {
    val dm = resources.displayMetrics
    val padH = (dm.widthPixels * 0.05f).toInt().coerceAtLeast(dp(36))
    val padV = (dm.heightPixels * 0.05f).toInt().coerceAtLeast(dp(24))
    setPadding(padH, padV, padH, padV)
}

internal fun createPanelBg(
    fillColor: Int = TvColors.BG_SURFACE,
    strokeColor: Int = TvColors.BORDER,
    radiusDp: Int = 6,
    strokeDp: Float = 1f,
    context: Context,
): GradientDrawable {
    val density = context.resources.displayMetrics.density
    return GradientDrawable().apply {
        setColor(fillColor)
        cornerRadius = radiusDp * density
        if (strokeDp > 0f) {
            setStroke((strokeDp * density).toInt().coerceAtLeast(1), strokeColor)
        }
    }
}

/**
 * Horizontal vermilion signal bar (4dp tall) used as the product's restrained hardware identity motif.
 */
internal fun createSignalRule(context: Context, widthDp: Int = 56): View {
    val density = context.resources.displayMetrics.density
    return View(context).apply {
        setBackgroundColor(TvColors.ACCENT)
        layoutParams = LinearLayout.LayoutParams(
            (widthDp * density).toInt(),
            (4 * density).toInt(),
        )
    }
}

internal fun createTvButton(
    context: Context,
    label: String,
    primary: Boolean = false,
    danger: Boolean = false,
    onClick: () -> Unit,
): Button {
    val density = context.resources.displayMetrics.density
    val radius = 4f * density

    val filled = primary || danger
    val normalFill = when {
        danger -> TvColors.STATUS_ERR
        primary -> TvColors.ACCENT
        else -> TvColors.BG_SURFACE
    }
    val focusedFill = if (filled) normalFill else TvColors.BG_ELEVATED
    val focusedStroke = TvColors.TEXT_PRIMARY

    val focusedDrawable = GradientDrawable().apply {
        setColor(focusedFill)
        cornerRadius = radius
        setStroke((3f * density).toInt(), focusedStroke)
    }
    val normalDrawable = GradientDrawable().apply {
        setColor(normalFill)
        cornerRadius = radius
        setStroke((1f * density).toInt().coerceAtLeast(1), if (filled) normalFill else TvColors.BORDER)
    }
    val selector = StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), focusedDrawable)
        addState(intArrayOf(android.R.attr.state_pressed), focusedDrawable)
        addState(intArrayOf(), normalDrawable)
    }

    return Button(context).apply {
        text = label
        isAllCaps = false
        isFocusable = true
        isFocusableInTouchMode = !context.hasTouchscreen()
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = selector
        setTextColor(if (filled) Color.WHITE else TvColors.TEXT_PRIMARY)
        val padH = (22 * density).toInt()
        val padV = (12 * density).toInt()
        setPadding(padH, padV, padH, padV)
        setOnClickListener { onClick() }
    }
}

internal fun tvRowParams(topMarginPx: Int = 0): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply {
        topMargin = topMarginPx
    }
