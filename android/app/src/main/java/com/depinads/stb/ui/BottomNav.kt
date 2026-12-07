package com.depinads.stb.ui

import android.animation.ValueAnimator
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.depinads.stb.R
import kotlin.math.abs

/** Phone-only bottom bar. A water drop with a matching notch flows to the active tab. */
class BottomNav(
    context: Context,
    onDemo: () -> Unit,
    onQr: () -> Unit,
    onHelp: () -> Unit,
) : FrameLayout(context) {

    enum class Tab { DEMO, QR, HELP }

    private val icons = mutableListOf<ImageView>()
    private val labels = mutableListOf<TextView>()
    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = TvColors.TEXT_PRIMARY }
    private val dropPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = TvColors.ACCENT }
    private val path = Path()

    // Positions in "tab units" (0..2): the head runs ahead and the tail catches up, which stretches the drop
    private var head = Tab.QR.ordinal.toFloat()
    private var tail = head
    private var active = Tab.QR
    private val animators = mutableListOf<ValueAnimator>()

    init {
        setWillNotDraw(false)
        val row = LinearLayout(context)
        addItem(row, R.drawable.ic_nav_demo, "Demo Mode", onDemo)
        addItem(row, R.drawable.ic_nav_qr, "QR Code", onQr)
        addItem(row, R.drawable.ic_nav_help, "Menu Bantuan", onHelp)
        addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        paintItems()
    }

    fun setActive(tab: Tab) {
        if (tab == active) return
        active = tab
        animators.forEach { it.cancel() }
        animators.clear()
        val target = tab.ordinal.toFloat()
        flow(head, target, 380L, 0L) { head = it }
        flow(tail, target, 480L, 90L) { tail = it }
        paintItems()
    }

    private fun flow(from: Float, to: Float, ms: Long, delayMs: Long, apply: (Float) -> Unit) {
        animators += ValueAnimator.ofFloat(from, to).apply {
            duration = ms
            startDelay = delayMs
            interpolator = DecelerateInterpolator(1.6f)
            addUpdateListener {
                apply(it.animatedValue as Float)
                invalidate()
            }
            start()
        }
    }

    private fun paintItems() {
        icons.forEachIndexed { i, icon ->
            val on = i == active.ordinal
            icon.imageTintList = ColorStateList.valueOf(if (on) Color.WHITE else TvColors.BG_CANVAS)
            icon.animate()
                .translationY(if (on) -dp(27).toFloat() else 0f)
                .setStartDelay(if (on) 200L else 0L)
                .setInterpolator(OvershootInterpolator(2.5f))
                .setDuration(320L)
            labels[i].setTextColor(if (on) HIGHLIGHT else TvColors.BG_CANVAS)
        }
    }

    override fun onDraw(canvas: Canvas) {
        val top = dp(34).toFloat()
        val slot = width / 3f
        val headX = slot * (head + 0.5f)
        val tailX = slot * (tail + 0.5f)
        val notchX = (headX + tailX) / 2f

        val corner = dp(18).toFloat()
        path.reset()
        path.addRoundRect(RectF(0f, top, width.toFloat(), height.toFloat()), corner, corner, Path.Direction.CW)
        val notch = Path().apply {
            val w = dp(52).toFloat()
            val depth = dp(35).toFloat()
            moveTo(notchX - w, top - 1)
            cubicTo(notchX - w / 2, top, notchX - w / 1.7f, top + depth, notchX, top + depth)
            cubicTo(notchX + w / 1.7f, top + depth, notchX + w / 2, top, notchX + w, top - 1)
            close()
        }
        path.op(notch, Path.Op.DIFFERENCE)
        canvas.drawPath(path, barPaint)

        // The further head and tail are apart, the thinner the drop gets
        val stretch = (abs(headX - tailX) / slot).coerceIn(0f, 1f)
        val headR = dp(28) * (1f - 0.2f * stretch)
        val tailR = dp(28) * (1f - 0.65f * stretch)
        canvas.drawCircle(headX, top, headR, dropPaint)
        canvas.drawCircle(tailX, top, tailR, dropPaint)
        val midX = (headX + tailX) / 2f
        path.reset()
        path.moveTo(tailX, top - tailR)
        path.quadTo(midX, top - tailR * 0.2f, headX, top - headR)
        path.lineTo(headX, top + headR)
        path.quadTo(midX, top + tailR * 0.2f, tailX, top + tailR)
        path.close()
        canvas.drawPath(path, dropPaint)

        // Small droplet left behind while the drop travels
        if (stretch > 0.05f) {
            val behind = tailX - (headX - tailX) * 0.35f
            canvas.drawCircle(behind, top + dp(4), dp(7) * stretch, dropPaint)
        }
    }

    private fun addItem(row: LinearLayout, icon: Int, name: String, onClick: () -> Unit) {
        val image = ImageView(context).apply { setImageResource(icon) }
        val text = TextView(context).apply {
            this.text = name
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        val item = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, dp(48), 0, 0) // bar starts at 34dp
            clipToPadding = false // the raised icon moves above the padding
            contentDescription = name
            isFocusable = true
            setOnClickListener { onClick() }
            addView(image, LinearLayout.LayoutParams(dp(26), dp(26)))
            addView(text, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
        }
        row.addView(item, LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
        icons += image
        labels += text
    }

    private companion object {
        val HIGHLIGHT = Color.parseColor("#F2B632") // --highlight, 7.5:1 on ink
    }
}
