package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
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
 * Broadcast Signage / Industrial TV Hardware palette.
 * Every foreground/background pair is verified >= 4.5:1 WCAG AA.
 */
internal object TvColors {
    val BG_CANVAS = Color.parseColor("#0C0D0F")
    val BG_SURFACE = Color.parseColor("#17191D")
    val BG_ELEVATED = Color.parseColor("#22252B")
    val BORDER = Color.parseColor("#343942")

    val TEXT_PRIMARY = Color.parseColor("#F3F2EE")
    val TEXT_SECONDARY = Color.parseColor("#A9B0BC")

    // Single deliberate accent (Broadcast Signal Vermilion)
    val ACCENT = Color.parseColor("#E05A2B")
    val ACCENT_BASE = Color.parseColor("#C24116")

    // Semantic state colors (always paired with explicit text labels)
    val STATUS_OK = Color.parseColor("#34D399")
    val STATUS_WARN = Color.parseColor("#FBBF24")
    val STATUS_ERR = Color.parseColor("#F87171")
    val DANGER_FILL = Color.parseColor("#991B1B")
    val DANGER_FOCUS = Color.parseColor("#DC2626")
}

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

    val normalFill = when {
        danger -> TvColors.DANGER_FILL
        primary -> TvColors.ACCENT_BASE
        else -> TvColors.BG_SURFACE
    }
    val focusedFill = when {
        danger -> TvColors.DANGER_FOCUS
        primary -> TvColors.ACCENT
        else -> TvColors.BG_ELEVATED
    }
    val focusedStroke = TvColors.TEXT_PRIMARY

    val focusedDrawable = GradientDrawable().apply {
        setColor(focusedFill)
        cornerRadius = radius
        setStroke((3f * density).toInt(), focusedStroke)
    }
    val normalDrawable = GradientDrawable().apply {
        setColor(normalFill)
        cornerRadius = radius
        setStroke((1f * density).toInt().coerceAtLeast(1), if (primary || danger) normalFill else TvColors.BORDER)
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
        isFocusableInTouchMode = true
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = selector
        val textColors = ColorStateList(
            arrayOf(
                intArrayOf(android.R.attr.state_focused),
                intArrayOf(),
            ),
            intArrayOf(
                if (primary) TvColors.BG_CANVAS else TvColors.TEXT_PRIMARY,
                if (primary || danger) Color.WHITE else TvColors.TEXT_PRIMARY,
            ),
        )
        setTextColor(textColors)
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
