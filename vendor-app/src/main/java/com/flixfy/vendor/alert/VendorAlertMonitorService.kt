package com.flixfy.vendor.alert

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.flixfy.vendor.R
import com.flixfy.vendor.VendorMainActivity
import com.flixfy.vendor.data.VendorAlertSignal
import com.flixfy.vendor.data.VendorApiClient
import com.flixfy.vendor.data.VendorApiException
import com.flixfy.vendor.data.VendorSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.Calendar

/**
 * Foreground ring-alert service for Fixfly Vendor.
 *
 * IMPORTANT: Does NOT show a permanent idle "Fixfly Vendor Active / running in background"
 * notification in the notification bar. Silent background checks are driven by
 * `VendorPollReceiver` via AlarmManager, and `VendorAlertMonitorService` promotes to
 * a Foreground Service ONLY when an unaccepted task (`ringPending == true`) is actively
 * ringing, then removes itself as soon as the engineer taps Accept Task.
 */
class VendorAlertMonitorService : Service() {
  private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var monitorJob: Job? = null

  private lateinit var sessionStore: VendorSessionStore
  private lateinit var apiClient: VendorApiClient

  override fun onCreate() {
    super.onCreate()
    sessionStore = VendorSessionStore(applicationContext)
    apiClient = VendorApiClient.getInstance(applicationContext)
    ensureNotificationChannels()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START_RING -> {
        val signal = VendorAlertSignal(
          latestTaskId = intent.getStringExtra(EXTRA_TASK_ID).orEmpty(),
          latestBookingCode = intent.getStringExtra(EXTRA_BOOKING_CODE).orEmpty(),
          customerName = intent.getStringExtra(EXTRA_CUSTOMER_NAME).orEmpty().ifBlank { "Customer" },
          deviceSummary = intent.getStringExtra(EXTRA_DEVICE_SUMMARY).orEmpty(),
          issueSummary = intent.getStringExtra(EXTRA_ISSUE_SUMMARY).orEmpty(),
          reason = intent.getStringExtra(EXTRA_REASON).orEmpty().ifBlank { "assigned" },
          signalVersion = intent.getLongExtra(EXTRA_SIGNAL_VERSION, 0L),
          ringPending = true,
          pendingAcceptCount = intent.getIntExtra(EXTRA_PENDING_COUNT, 1).coerceAtLeast(1)
        )
        startForegroundForRingAlert(signal)
        VendorRingManager.startRinging(
          context = applicationContext,
          signal = signal,
          durationMs = VendorRingManager.MAX_RING_DURATION_MS,
          persistentUntilAccepted = false,
          onAutoStop = { finishRingKeepNotificationSilent(signal) }
        )
        _isRunning.value = true
        return START_NOT_STICKY
      }
      ACTION_ACCEPT_TASK -> {
        val acceptTaskId = intent.getStringExtra(EXTRA_ACCEPT_TASK_ID).orEmpty().trim()
        if (acceptTaskId.isNotBlank()) {
          serviceScope.launch {
            try {
              val tok = sessionStore.getToken()
              if (!tok.isNullOrBlank()) {
                apiClient.acceptTask(tok, acceptTaskId)
                val updated = apiClient.fetchAlertPing(tok)
                if (updated != null && updated.ringPending && updated.latestTaskId.isNotBlank() && VendorRingManager.claimSignalVersion(updated.signalVersion)) {
                  startForegroundForRingAlert(updated)
                  VendorRingManager.startRinging(
                    context = applicationContext,
                    signal = updated,
                    durationMs = VendorRingManager.MAX_RING_DURATION_MS,
                    persistentUntilAccepted = false,
                    onAutoStop = { finishRingKeepNotificationSilent(updated) }
                  )
                } else {
                  stopRingForegroundAndResumeSilentPoll()
                }
              } else {
                stopRingForegroundAndResumeSilentPoll()
              }
            } catch (_: Exception) {
            }
          }
        }
        return START_STICKY
      }
      ACTION_SILENCE_RING -> {
        val curAlert = VendorRingManager.activeAlert.value
        if (curAlert == null || curAlert.reason == "test" || !curAlert.ringPending) {
          stopRingForegroundAndResumeSilentPoll()
        }
        return START_NOT_STICKY
      }
      ACTION_STOP_RING -> {
        stopRingForegroundAndResumeSilentPoll()
        return START_NOT_STICKY
      }
      ACTION_STOP -> {
        VendorPollReceiver.cancel(applicationContext)
        VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
        cancelLegacyIdleNotification(applicationContext)
        monitorJob?.cancel()
        monitorJob = null
        _isRunning.value = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    // Legacy fallback if ACTION_START was ever invoked directly: do NOT keep idle ongoing notification.
    cancelLegacyIdleNotification(applicationContext)
    VendorPollReceiver.scheduleImmediate(applicationContext)
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
    return START_NOT_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    monitorJob?.cancel()
    monitorJob = null
    _isRunning.value = false
    serviceScope.cancel()
    super.onDestroy()
  }

  private fun finishRingKeepNotificationSilent(signal: VendorAlertSignal) {
    monitorJob?.cancel()
    monitorJob = null
    _isRunning.value = false
    try {
      stopForeground(STOP_FOREGROUND_DETACH)
      postHighPriorityTaskNotification(applicationContext, signal, ongoing = false)
    } catch (_: Exception) {
    }
    VendorPollReceiver.scheduleNext(applicationContext)
    stopSelf()
  }

  private fun stopRingForegroundAndResumeSilentPoll() {
    VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
    cancelLegacyIdleNotification(applicationContext)
    monitorJob?.cancel()
    monitorJob = null
    _isRunning.value = false
    stopForeground(STOP_FOREGROUND_REMOVE)
    VendorPollReceiver.scheduleNext(applicationContext)
    stopSelf()
  }

  private fun startForegroundForRingAlert(signal: VendorAlertSignal) {
    ensureNotificationChannels()
    val alertNotification = buildHighPriorityTaskNotification(applicationContext, signal)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        VendorRingManager.ALERT_NOTIFICATION_ID,
        alertNotification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      )
    } else {
      startForeground(VendorRingManager.ALERT_NOTIFICATION_ID, alertNotification)
    }
  }

  private fun ensureMonitorLoopRunning() {
    if (monitorJob?.isActive == true) return
    monitorJob = serviceScope.launch {
      delay(1_500L)
      var consecutiveFailures = 0

      while (isActive) {
        val token = sessionStore.getToken()
        if (token.isNullOrBlank()) {
          VendorPollReceiver.cancel(applicationContext)
          stopRingForegroundAndResumeSilentPoll()
          break
        }

        var quotaBackoffMs = 0L
        try {
          val signal = apiClient.fetchAlertPing(token)
          consecutiveFailures = 0

          val lastAck = sessionStore.getLastSignalVersion()
          val currentVer = signal?.signalVersion ?: 0L

          if (lastAck < 0L) {
            sessionStore.setLastSignalVersion(currentVer)
            if (signal != null && signal.ringPending && signal.latestTaskId.isNotBlank()) {
              VendorRingManager.claimSignalVersion(currentVer)
              onNewTaskAssigned(signal)
            } else {
              stopRingForegroundAndResumeSilentPoll()
              break
            }
          } else if (signal != null && currentVer > lastAck) {
            sessionStore.setLastSignalVersion(currentVer)
            if (signal.ringPending) {
              if (VendorRingManager.claimSignalVersion(currentVer)) {
                onNewTaskAssigned(signal)
              }
            } else {
              stopRingForegroundAndResumeSilentPoll()
              break
            }
          } else if (signal != null && !signal.ringPending && VendorRingManager.activeAlert.value?.reason != "test") {
            stopRingForegroundAndResumeSilentPoll()
            break
          }
        } catch (apiErr: VendorApiException) {
          if (apiErr.statusCode == 401) {
            VendorPollReceiver.cancel(applicationContext)
            stopRingForegroundAndResumeSilentPoll()
            break
          }
          if (apiErr.statusCode == 429) {
            quotaBackoffMs = QUOTA_BACKOFF_MS
          }
          consecutiveFailures = (consecutiveFailures + 1).coerceAtMost(5)
        } catch (_: Exception) {
          consecutiveFailures = (consecutiveFailures + 1).coerceAtMost(5)
        }

        val baseIntervalMs = resolveAdaptivePollIntervalMs()
        val backoffExtraMs = if (consecutiveFailures >= 3) 10_000L else 0L
        delay(if (quotaBackoffMs > 0L) quotaBackoffMs else (baseIntervalMs + backoffExtraMs))
      }
    }
  }

  private fun resolveAdaptivePollIntervalMs(): Long {
    val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    return if (hour >= 22 || hour < 8) NIGHT_POLL_INTERVAL_MS else POLL_INTERVAL_MS
  }

  private fun onNewTaskAssigned(signal: VendorAlertSignal) {
    startForegroundForRingAlert(signal)
    VendorRingManager.startRinging(
      context = applicationContext,
      signal = signal,
      durationMs = VendorRingManager.MAX_RING_DURATION_MS,
      persistentUntilAccepted = false,
      onAutoStop = { finishRingKeepNotificationSilent(signal) }
    )
  }

  private fun ensureNotificationChannels() {
    ensureAlertChannelOnly(applicationContext)
  }

  companion object {
    const val CHANNEL_MONITOR_ID = "fixfly_vendor_monitor_bg"
    const val CHANNEL_ALERT_ID = "fixfly_vendor_task_ring"
    const val MONITOR_NOTIFICATION_ID = 4201

    const val ACTION_START = "com.flixfy.vendor.action.START_MONITOR"
    const val ACTION_START_RING = "com.flixfy.vendor.action.START_RING_ALERT"
    const val ACTION_STOP_RING = "com.flixfy.vendor.action.STOP_RING_ALERT"
    const val ACTION_STOP = "com.flixfy.vendor.action.STOP_MONITOR"
    const val ACTION_SILENCE_RING = "com.flixfy.vendor.action.SILENCE_RING"
    const val ACTION_ACCEPT_TASK = "com.flixfy.vendor.action.ACCEPT_TASK"

    const val EXTRA_SILENCE_RING = "extra_silence_ring"
    const val EXTRA_OPEN_TASK_ID = "extra_open_task_id"
    const val EXTRA_OPEN_NEW_TASKS = "extra_open_new_tasks"
    const val EXTRA_ACCEPT_TASK_ID = "extra_accept_task_id"
    const val EXTRA_TASK_ID = "extra_signal_task_id"
    const val EXTRA_BOOKING_CODE = "extra_signal_booking_code"
    const val EXTRA_CUSTOMER_NAME = "extra_signal_customer_name"
    const val EXTRA_DEVICE_SUMMARY = "extra_signal_device_summary"
    const val EXTRA_ISSUE_SUMMARY = "extra_signal_issue_summary"
    const val EXTRA_REASON = "extra_signal_reason"
    const val EXTRA_SIGNAL_VERSION = "extra_signal_version"
    const val EXTRA_PENDING_COUNT = "extra_signal_pending_count"

    private const val POLL_INTERVAL_MS = 300_000L
    private const val NIGHT_POLL_INTERVAL_MS = 900_000L
    private const val QUOTA_BACKOFF_MS = 900_000L

    private val _isRunning = MutableStateFlow(false)
    val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()

    fun cancelLegacyIdleNotification(context: Context) {
      try {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(MONITOR_NOTIFICATION_ID)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          nm?.deleteNotificationChannel(CHANNEL_MONITOR_ID)
        }
      } catch (_: Exception) {
      }
    }

    private fun ensureAlertChannelOnly(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (nm.getNotificationChannel(CHANNEL_ALERT_ID) == null) {
        val alertChannel = NotificationChannel(
          CHANNEL_ALERT_ID,
          "New Task Assignment Ring",
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          description = "Loud incoming alert when Fixfly Admin assigns a new service task to you."
          enableVibration(true)
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(alertChannel)
      }
    }

    fun triggerImmediateAlert(context: Context, signal: VendorAlertSignal) {
      val appCtx = context.applicationContext
      if (!VendorRingManager.claimSignalVersion(signal.signalVersion)) return
      if (signal.ringPending && signal.reason != "test" && signal.latestTaskId.isNotBlank()) {
        startAlertRing(appCtx, signal)
      } else {
        VendorRingManager.startRinging(
          context = appCtx,
          signal = signal,
          durationMs = VendorRingManager.MAX_RING_DURATION_MS,
          persistentUntilAccepted = false
        )
        postHighPriorityTaskNotification(appCtx, signal, ongoing = false)
      }
    }

    fun startAlertRing(context: Context, signal: VendorAlertSignal) {
      val appCtx = context.applicationContext
      cancelLegacyIdleNotification(appCtx)
      val intent = Intent(appCtx, VendorAlertMonitorService::class.java).apply {
        action = ACTION_START_RING
        putExtra(EXTRA_TASK_ID, signal.latestTaskId)
        putExtra(EXTRA_BOOKING_CODE, signal.latestBookingCode)
        putExtra(EXTRA_CUSTOMER_NAME, signal.customerName)
        putExtra(EXTRA_DEVICE_SUMMARY, signal.deviceSummary)
        putExtra(EXTRA_ISSUE_SUMMARY, signal.issueSummary)
        putExtra(EXTRA_REASON, signal.reason)
        putExtra(EXTRA_SIGNAL_VERSION, signal.signalVersion)
        putExtra(EXTRA_PENDING_COUNT, signal.pendingAcceptCount.coerceAtLeast(1))
      }
      try {
        ContextCompat.startForegroundService(appCtx, intent)
      } catch (_: Exception) {
        VendorRingManager.startRinging(
          context = appCtx,
          signal = signal,
          durationMs = VendorRingManager.MAX_RING_DURATION_MS,
          persistentUntilAccepted = false
        )
        postHighPriorityTaskNotification(appCtx, signal, ongoing = false)
      }
    }

    fun stopActiveRingService(context: Context) {
      val appCtx = context.applicationContext
      VendorRingManager.stopRinging(appCtx, clearAlertBanner = true)
      if (_isRunning.value) {
        val intent = Intent(appCtx, VendorAlertMonitorService::class.java).apply {
          action = ACTION_STOP_RING
        }
        try {
          appCtx.startService(intent)
        } catch (_: Exception) {
        }
      }
    }

    private fun buildHighPriorityTaskNotification(
      context: Context,
      signal: VendorAlertSignal,
      ongoing: Boolean = true
    ): Notification {
      ensureAlertChannelOnly(context)

      val isRealPending = signal.ringPending && signal.reason != "test" && signal.latestTaskId.isNotBlank()

      val openTaskIntent = Intent(context, VendorMainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra(EXTRA_SILENCE_RING, !isRealPending)
        putExtra(EXTRA_OPEN_TASK_ID, signal.latestTaskId)
        putExtra(EXTRA_OPEN_NEW_TASKS, true)
      }
      val openTaskPi = PendingIntent.getActivity(
        context,
        2001,
        openTaskIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )

      val title = if (signal.latestBookingCode.isNotBlank()) {
        "New Task Assigned: ${signal.latestBookingCode}"
      } else {
        "New Fixfly Task Assigned!"
      }
      val body = buildString {
        append(signal.customerName.ifBlank { "Customer" })
        if (signal.deviceSummary.isNotBlank()) append(" • ${signal.deviceSummary}")
        if (signal.issueSummary.isNotBlank()) append(" — ${signal.issueSummary}")
      }

      val builder = NotificationCompat.Builder(context, CHANNEL_ALERT_ID)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setPriority(if (ongoing) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
        .setCategory(if (ongoing) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_EVENT)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setAutoCancel(!ongoing || !isRealPending)
        .setOngoing(ongoing)
        .setSilent(!ongoing)
        .setContentIntent(openTaskPi)

      if (isRealPending) {
        val acceptIntent = Intent(context, VendorPollReceiver::class.java).apply {
          action = ACTION_ACCEPT_TASK
          putExtra(EXTRA_ACCEPT_TASK_ID, signal.latestTaskId)
        }
        val acceptPi = PendingIntent.getBroadcast(
          context,
          2003,
          acceptIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        builder.addAction(0, "✓ Accept Task", acceptPi)
        builder.addAction(0, "View Task", openTaskPi)
      } else {
        val silenceIntent = Intent(context, VendorPollReceiver::class.java).apply {
          action = ACTION_SILENCE_RING
        }
        val silencePi = PendingIntent.getBroadcast(
          context,
          2002,
          silenceIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        builder.addAction(0, "View Task", openTaskPi)
        builder.addAction(0, "Silence Ring", silencePi)
      }

      return builder.build()
    }

    private fun postHighPriorityTaskNotification(context: Context, signal: VendorAlertSignal, ongoing: Boolean = true) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      try {
        nm.notify(VendorRingManager.ALERT_NOTIFICATION_ID, buildHighPriorityTaskNotification(context, signal, ongoing))
      } catch (_: Exception) {
      }
    }

    /**
     * Arms silent background task polling WITHOUT posting a permanent idle notification
     * in the notification bar. The ring alert notification appears ONLY when a new task arrives.
     */
    fun start(context: Context) {
      val appCtx = context.applicationContext
      cancelLegacyIdleNotification(appCtx)
      VendorPollReceiver.scheduleImmediate(appCtx)
    }

    fun stop(context: Context) {
      val appCtx = context.applicationContext
      VendorPollReceiver.cancel(appCtx)
      cancelLegacyIdleNotification(appCtx)
      VendorRingManager.stopRinging(appCtx, clearAlertBanner = true)
      if (_isRunning.value) {
        val intent = Intent(appCtx, VendorAlertMonitorService::class.java).apply {
          action = ACTION_STOP
        }
        try {
          appCtx.startService(intent)
        } catch (_: Exception) {
          try {
            appCtx.stopService(intent)
          } catch (_: Exception) {
          }
        }
      }
    }

    fun silence(context: Context) {
      stopActiveRingService(context.applicationContext)
    }
  }
}
