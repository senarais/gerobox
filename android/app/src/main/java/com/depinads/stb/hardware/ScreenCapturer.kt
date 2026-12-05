package com.depinads.stb.hardware

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Handler
import android.os.HandlerThread
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.View
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlin.coroutines.resume

data class CaptureResult(
    val jpegBytes: ByteArray,
    val sha256Hex: String,
    val width: Int,
    val height: Int,
)

class ScreenCapturer {
    private val copyThread = HandlerThread("PixelCopyThread").apply { start() }
    private val copyHandler = Handler(copyThread.looper)

    suspend fun captureSurface(surfaceView: SurfaceView): CaptureResult? {
        val surface = surfaceView.holder?.surface ?: return null
        val srcWidth = surfaceView.width
        val srcHeight = surfaceView.height
        if (!surface.isValid || srcWidth <= 0 || srcHeight <= 0) return null

        val rawBitmap = Bitmap.createBitmap(TARGET_WIDTH, TARGET_HEIGHT, Bitmap.Config.ARGB_8888)
        val copyResult = suspendCancellableCoroutine<Int> { cont ->
            try {
                PixelCopy.request(
                    surfaceView,
                    rawBitmap,
                    { code ->
                        if (cont.isActive) cont.resume(code)
                    },
                    copyHandler
                )
            } catch (_: IllegalArgumentException) {
                if (cont.isActive) cont.resume(PixelCopy.ERROR_UNKNOWN)
            }
        }

        if (copyResult != PixelCopy.SUCCESS) {
            rawBitmap.recycle()
            return null
        }

        return withContext(Dispatchers.Default) {
            encodeAndHash(rawBitmap)
        }
    }

    suspend fun captureView(view: View): CaptureResult? {
        val w = view.width
        val h = view.height
        if (w <= 0 || h <= 0) return null

        val rawBitmap = withContext(Dispatchers.Main) {
            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            view.draw(canvas)
            bmp
        }

        return withContext(Dispatchers.Default) {
            encodeAndHash(rawBitmap)
        }
    }

    fun release() {
        copyThread.quitSafely()
    }

    private fun encodeAndHash(rawBitmap: Bitmap): CaptureResult {
        val scaled = if (rawBitmap.width != TARGET_WIDTH || rawBitmap.height != TARGET_HEIGHT) {
            Bitmap.createScaledBitmap(rawBitmap, TARGET_WIDTH, TARGET_HEIGHT, true)
        } else {
            rawBitmap
        }

        val jpegBytes = try {
            val out = ByteArrayOutputStream(32 * 1024)
            scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
            out.toByteArray()
        } finally {
            if (scaled !== rawBitmap) scaled.recycle()
            rawBitmap.recycle()
        }

        val digest = MessageDigest.getInstance("SHA-256").digest(jpegBytes)
        val sha256Hex = "0x" + digest.joinToString("") { "%02x".format(it) }
        return CaptureResult(
            jpegBytes = jpegBytes,
            sha256Hex = sha256Hex,
            width = TARGET_WIDTH,
            height = TARGET_HEIGHT,
        )
    }

    companion object {
        private const val TARGET_WIDTH = 640
        private const val TARGET_HEIGHT = 360
        private const val JPEG_QUALITY = 60
    }
}
