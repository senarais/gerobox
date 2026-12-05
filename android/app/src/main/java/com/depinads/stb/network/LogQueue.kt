package com.depinads.stb.network

import android.content.Context
import android.util.Log
import com.depinads.stb.core.AppPrefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class LogQueue(
    context: Context,
    private val apiClient: ApiClient,
    private val prefs: AppPrefs,
) {
    private val queueFile = File(context.applicationContext.filesDir, QUEUE_FILENAME)
    private val lock = Any()
    private val flushMutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var uploadJob: Job? = null

    private val _pendingCountFlow = MutableStateFlow(pendingCount())
    val pendingCountFlow: StateFlow<Int> = _pendingCountFlow.asStateFlow()

    fun enqueue(log: SignedPlayLog) {
        synchronized(lock) {
            try {
                FileOutputStream(queueFile, true).use { fos ->
                    fos.write((log.toJson().toString() + "\n").toByteArray(Charsets.UTF_8))
                    fos.flush()
                    fos.fd.sync()
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to enqueue play log: ${e.message}")
            }
            _pendingCountFlow.value = readLinesLocked().size
        }
    }

    fun pendingCount(): Int = synchronized(lock) {
        readLinesLocked().size
    }

    suspend fun flushNow(): Boolean = withContext(Dispatchers.IO) {
        if (!flushMutex.tryLock()) return@withContext false
        try {
            val batchLines: List<String>
            val parsedBatch = mutableListOf<SignedPlayLog>()
            synchronized(lock) {
                val allLines = readLinesLocked()
                if (allLines.isEmpty()) {
                    _pendingCountFlow.value = 0
                    return@withContext true
                }
                batchLines = allLines.take(MAX_BATCH_SIZE)
                for (line in batchLines) {
                    try {
                        parsedBatch.add(SignedPlayLog.fromJson(JSONObject(line)))
                    } catch (e: Exception) {
                        Log.w(TAG, "Dropping malformed log line: ${e.message}")
                    }
                }
            }

            if (parsedBatch.isEmpty()) {
                removeHeadLines(batchLines.size)
                return@withContext true
            }

            val ok = apiClient.uploadLogs(parsedBatch)
            if (ok) {
                removeHeadLines(batchLines.size)
            }
            ok
        } finally {
            flushMutex.unlock()
        }
    }

    fun start() {
        if (uploadJob?.isActive == true) return
        uploadJob = scope.launch {
            var backoffIdx = 0
            while (isActive) {
                val hasPending = pendingCount() > 0
                if (hasPending) {
                    val ok = flushNow()
                    if (ok) {
                        backoffIdx = 0
                    } else {
                        val backoffMs = BACKOFF_STEPS_MS[backoffIdx.coerceAtMost(BACKOFF_STEPS_MS.lastIndex)]
                        backoffIdx++
                        delay(if (prefs.demoMode) backoffMs.coerceAtMost(15_000L) else backoffMs)
                        continue
                    }
                }
                delay(if (prefs.demoMode) DEMO_INTERVAL_MS else NORMAL_INTERVAL_MS)
            }
        }
    }

    fun stop() {
        uploadJob?.cancel()
        uploadJob = null
    }

    fun clear() {
        synchronized(lock) {
            if (queueFile.exists()) queueFile.delete()
            _pendingCountFlow.value = 0
        }
    }

    private fun readLinesLocked(): List<String> {
        if (!queueFile.exists()) return emptyList()
        return try {
            queueFile.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun removeHeadLines(count: Int) {
        synchronized(lock) {
            val remaining = readLinesLocked().drop(count)
            val tmp = File(queueFile.parentFile, "$QUEUE_FILENAME.tmp")
            try {
                FileOutputStream(tmp, false).use { fos ->
                    for (line in remaining) {
                        fos.write((line + "\n").toByteArray(Charsets.UTF_8))
                    }
                    fos.flush()
                    fos.fd.sync()
                }
                if (queueFile.exists()) queueFile.delete()
                tmp.renameTo(queueFile)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to compact log queue: ${e.message}")
                tmp.delete()
            }
            _pendingCountFlow.value = remaining.size
        }
    }

    companion object {
        private const val TAG = "LogQueue"
        private const val QUEUE_FILENAME = "pending_logs.jsonl"
        private const val MAX_BATCH_SIZE = 50
        private const val NORMAL_INTERVAL_MS = 30_000L
        private const val DEMO_INTERVAL_MS = 3_000L
        private val BACKOFF_STEPS_MS = longArrayOf(5_000L, 15_000L, 30_000L, 60_000L)
    }
}
