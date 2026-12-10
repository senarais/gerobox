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
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R

/**
 * "Warung Hangat" + Dark TV Mode brand palette, aligned 1:1 with web/src/app/globals.css.
 */
internal object TvColors {
    // Light "Warung Hangat" tokens
    val BG_CANVAS = Color.parseColor("#FBF4E6")     // --bg-page
    val BG_SURFACE = Color.parseColor("#FFFDF8")    // --bg-card
    val BG_ELEVATED = Color.parseColor("#F1E6D0")   // --bg-sunken
    val BORDER = Color.parseColor("#E2D3B8")        // --line

    val TEXT_PRIMARY = Color.parseColor("#3A2A1F")  // --ink
    val TEXT_SECONDARY = Color.parseColor("#6B574A") // --ink-muted

    val ACCENT = Color.parseColor("#C24116")        // --accent
    val ACCENT_BRIGHT = Color.parseColor("#E05A2B") // --accent-bright (graphics & dark surfaces only)
    val HIGHLIGHT = Color.parseColor("#F2B632")     // --highlight (pins, markers, active highlights)
    val ON_ACCENT = Color.parseColor("#FFFFFF")     // --on-accent

    val STATUS_OK = Color.parseColor("#2E7D4F")     // --ok
    val STATUS_WARN = Color.parseColor("#7A4B00")   // --warn-ink
    val WARN_BG = Color.parseColor("#FCEBC0")       // --warn-bg
    val STATUS_ERR = Color.parseColor("#B3261E")    // --err
    val ERR_BG = Color.parseColor("#FBE3E0")        // --err-bg

    // Dark Mode TV / Hardware Chassis tokens
    val TV_BG = Color.parseColor("#0C0D0F")         // --tv-0
    val TV_SURFACE = Color.parseColor("#17191D")    // --tv-1
    val TV_BORDER = Color.parseColor("#22252B")     // --tv-2
    val TV_TEXT = Color.parseColor("#F3F2EE")       // --tv-text
    val TV_TEXT_MUTED = Color.parseColor("#B8B7B2") // muted text on dark TV surfaces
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
    radiusDp: Int = 12,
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
 * Horizontal vermilion signal bar (4dp tall) used as a restrained accent rule.
 */
internal fun createSignalRule(context: Context, widthDp: Int = 56): View {
    val density = context.resources.displayMetrics.density
    return View(context).apply {
        background = GradientDrawable().apply {
            setColor(TvColors.ACCENT)
            cornerRadius = 2f * density
        }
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
    darkSurface: Boolean = false,
    onClick: () -> Unit,
): Button {
    val density = context.resources.displayMetrics.density
    val radius = 30f * density

    val normalFill = when {
        danger -> TvColors.STATUS_ERR
        primary -> TvColors.ACCENT
        else -> TvColors.BG_SURFACE
    }
    val normalStrokeColor = when {
        danger -> TvColors.STATUS_ERR
        primary -> TvColors.ACCENT
        else -> TvColors.ACCENT
    }
    val normalStrokeWidth = if (primary || danger) 1f else 1.5f

    val focusedFill = when {
        danger -> TvColors.STATUS_ERR
        primary -> TvColors.TEXT_PRIMARY
        else -> TvColors.ACCENT
    }
    val focusedStrokeColor = when {
        darkSurface -> TvColors.TV_TEXT
        primary -> TvColors.HIGHLIGHT
        else -> TvColors.TEXT_PRIMARY
    }
    val focusedStrokeWidth = if (danger) 3f else 2.5f

    val normalDrawable = GradientDrawable().apply {
        setColor(normalFill)
        cornerRadius = radius
        setStroke((normalStrokeWidth * density).toInt().coerceAtLeast(1), normalStrokeColor)
    }
    val focusedDrawable = GradientDrawable().apply {
        setColor(focusedFill)
        cornerRadius = radius
        setStroke((focusedStrokeWidth * density).toInt().coerceAtLeast(1), focusedStrokeColor)
    }
    val selector = StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), focusedDrawable)
        addState(intArrayOf(android.R.attr.state_pressed), focusedDrawable)
        addState(intArrayOf(), normalDrawable)
    }

    val normalTextColor = if (primary || danger) TvColors.ON_ACCENT else TvColors.ACCENT
    val focusedTextColor = TvColors.ON_ACCENT
    val textColors = android.content.res.ColorStateList(
        arrayOf(
            intArrayOf(android.R.attr.state_focused),
            intArrayOf(android.R.attr.state_pressed),
            intArrayOf(),
        ),
        intArrayOf(focusedTextColor, focusedTextColor, normalTextColor),
    )

    return Button(context).apply {
        text = label
        isAllCaps = false
        isFocusable = true
        isFocusableInTouchMode = !context.hasTouchscreen()
        minHeight = (48 * density).toInt()
        minimumHeight = (48 * density).toInt()
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        typeface = Brand.bold
        gravity = Gravity.CENTER
        background = selector
        setTextColor(textColors)
        val padH = (22 * density).toInt()
        val padV = (10 * density).toInt()
        setPadding(padH, padV, padH, padV)
        setOnClickListener { onClick() }
    }
}

/**
 * Web `.badge` equivalent: 8dp dot + label text, never color alone.
 */
internal class StatusBadge(context: Context) : LinearLayout(context) {
    private val dot = View(context)
    private val label = TextView(context)

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(10), dp(4), dp(10), dp(4))
        addView(dot, LayoutParams(dp(8), dp(8)))
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        label.typeface = Brand.semibold
        addView(label, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(6)
        })
        setBadge("", TvColors.TEXT_SECONDARY)
    }

    fun setBadge(
        text: String,
        dotColor: Int,
        fillColor: Int = TvColors.BG_SURFACE,
        textColor: Int = TvColors.TEXT_SECONDARY,
        strokeColor: Int = TvColors.BORDER,
        radiusDp: Int = 6,
    ) {
        label.text = text
        label.setTextColor(textColor)
        dot.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(dotColor)
        }
        background = createPanelBg(
            fillColor = fillColor,
            strokeColor = strokeColor,
            radiusDp = radiusDp,
            strokeDp = 1f,
            context = context,
        )
    }
}

/**
 * Web `.stb-cta-bar` equivalent: 3 yellow pins on left + status LED + uppercase mono label on right.
 */
internal class StbLedBar(context: Context) : LinearLayout(context) {
    private val ledDot = View(context)
    private val ledLabel = TextView(context)

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL

        val pins = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        repeat(3) { i ->
            val pin = View(context).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(TvColors.HIGHLIGHT)
                }
            }
            pins.addView(pin, LayoutParams(dp(10), dp(10)).apply {
                if (i > 0) marginStart = dp(8)
            })
        }
        addView(pins)
        addView(View(context), LayoutParams(0, 0, 1f))

        val ledGroup = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        ledGroup.addView(ledDot, LayoutParams(dp(10), dp(10)))
        ledLabel.apply {
            setTextColor(TvColors.TV_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
            letterSpacing = 0.08f
        }
        ledGroup.addView(ledLabel, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(8)
        })
        addView(ledGroup)
    }

    fun setLed(text: String, color: Int) {
        ledLabel.text = text.uppercase()
        ledDot.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(color)
        }
    }
}

internal fun createStbHardwareBar(
    context: Context,
    ledText: String,
    ledColor: Int,
): StbLedBar = StbLedBar(context).apply {
    setLed(ledText, ledColor)
}

/**
 * Web `.top` floating navbar pill: `#17191D` surface, `32dp` radius, dark-mode logo left, optional view right.
 */
internal fun createFloatingTopBar(
    context: Context,
    rightView: View? = null,
): LinearLayout {
    val density = context.resources.displayMetrics.density
    fun px(dp: Int) = (dp * density).toInt()
    return LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = createPanelBg(
            fillColor = TvColors.TV_SURFACE,
            strokeColor = TvColors.TV_BORDER,
            radiusDp = 32,
            strokeDp = 1f,
            context = context,
        )
        setPadding(px(16), px(8), px(10), px(8))

        val logo = ImageView(context).apply {
            setImageResource(R.drawable.logo_gerobox_gelap)
            adjustViewBounds = true
            contentDescription = "Gerobox"
        }
        addView(logo, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(34)))
        addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
        if (rightView != null) {
            addView(rightView)
        }
    }
}

internal fun tvRowParams(topMarginPx: Int = 0): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply {
        topMargin = topMarginPx
    }
