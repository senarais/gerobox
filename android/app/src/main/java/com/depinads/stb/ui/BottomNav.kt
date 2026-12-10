package com.depinads.stb.ui

import android.content.Context
import android.content.res.ColorStateList
import android.util.TypedValue
import android.view.Gravity
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R

/**
 * Phone-only floating dark pill navbar, styled to match web `.top` / `.nav` (`#17191D` + `#F3F2EE` active pill).
 */
class BottomNav(
    context: Context,
    onDemo: () -> Unit,
    onQr: () -> Unit,
    onHelp: () -> Unit,
) : LinearLayout(context) {

    enum class Tab { DEMO, QR, HELP }

    private val items = mutableListOf<LinearLayout>()
    private val icons = mutableListOf<ImageView>()
    private val labels = mutableListOf<TextView>()
    private var active = Tab.QR

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = createPanelBg(
            fillColor = TvColors.TV_SURFACE,
            strokeColor = TvColors.TV_BORDER,
            radiusDp = 32,
            strokeDp = 1f,
            context = context,
        )
        setPadding(dp(6), dp(6), dp(6), dp(6))

        addItem(R.drawable.ic_nav_demo, "Demo", onDemo)
        addItem(R.drawable.ic_nav_qr, "Scan QR", onQr)
        addItem(R.drawable.ic_nav_help, "Bantuan", onHelp)
        paintItems(animate = false)
    }

    fun setActive(tab: Tab) {
        if (tab == active) return
        active = tab
        paintItems(animate = true)
    }

    private fun paintItems(animate: Boolean) {
        items.forEachIndexed { i, item ->
            val on = i == active.ordinal
            item.background = if (on) rounded(TvColors.TV_TEXT, 24) else null
            icons[i].imageTintList = ColorStateList.valueOf(
                if (on) TvColors.TV_BG else TvColors.TV_TEXT_MUTED,
            )
            labels[i].setTextColor(if (on) TvColors.TV_BG else TvColors.TV_TEXT_MUTED)
            labels[i].typeface = if (on) Brand.bold else Brand.semibold
            if (animate) {
                item.scaleX = if (on) 0.94f else 1f
                item.scaleY = if (on) 0.94f else 1f
                item.alpha = if (on) 0.85f else 0.95f
                item.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .alpha(1f)
                    .setDuration(180L)
                    .start()
            }
        }
    }

    private fun addItem(icon: Int, name: String, onClick: () -> Unit) {
        val image = ImageView(context).apply {
            setImageResource(icon)
        }
        val text = TextView(context).apply {
            this.text = name
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Brand.semibold
            maxLines = 1
        }
        val item = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER
            contentDescription = name
            isFocusable = true
            setPadding(dp(10), dp(10), dp(10), dp(10))
            setOnClickListener { onClick() }
            addView(image, LayoutParams(dp(18), dp(18)))
            addView(text, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginStart = dp(6)
            })
        }
        addView(item, LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
        items += item
        icons += image
        labels += text
    }
}
