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
import java.util.Calendar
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

/**
 * Persistent background foreground service that keeps listening for new Fixfly Admin
 * task assignments via the ultra-lightweight 1-document `/api/vendor?view=ping` endpoint.
 *
 * When Admin assigns a task, automatically rings the engineer's phone loudly and shows
 * a high-priority notification with "View Task" and "Silence Ring" controls — even when
 * the Fixfly Vendor app is closed or running in the background.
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
      ACTION_ACCEPT_TASK -> {
        val acceptTaskId = intent.getStringExtra(EXTRA_ACCEPT_TASK_ID).orEmpty().trim()
        if (acceptTaskId.isNotBlank()) {
          serviceScope.launch {
            try {
              val tok = sessionStore.getToken()
              if (!tok.isNullOrBlank()) {
                apiClient.acceptTask(tok, acceptTaskId)
                val updated = apiClient.fetchAlertPing(tok)
                if (updated != null && updated.ringPending && updated.latestTaskId.isNotBlank()) {
                  VendorRingManager.startRinging(applicationContext, updated, persistentUntilAccepted = true)
                  postHighPriorityTaskNotification(applicationContext, updated)
                } else {
                  VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
                }
              } else {
                VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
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
          VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
        }
        return START_STICKY
      }
      ACTION_STOP -> {
        VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
        monitorJob?.cancel()
        monitorJob = null
        _isRunning.value = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    startForegroundSafely()
    _isRunning.value = true
    ensureMonitorLoopRunning()
    return START_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    monitorJob?.cancel()
    monitorJob = null
    _isRunning.value = false
    serviceScope.cancel()
    super.onDestroy()
  }

  private fun startForegroundSafely() {
    val ongoing = buildOngoingNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        MONITOR_NOTIFICATION_ID,
        ongoing,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      )
    } else {
      startForeground(MONITOR_NOTIFICATION_ID, ongoing)
    }
  }

  private fun ensureMonitorLoopRunning() {
    if (monitorJob?.isActive == true) return
    monitorJob = serviceScope.launch {
      // Brief initial delay so app startup / splash warmup finishes first
      delay(1_500L)
      var consecutiveFailures = 0

      while (isActive) {
        val token = sessionStore.getToken()
        if (token.isNullOrBlank()) {
          // Engineer signed out — stop background monitoring cleanly
          stopSelf()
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
            }
          } else if (signal != null && currentVer > lastAck) {
            sessionStore.setLastSignalVersion(currentVer)
            if (signal.ringPending) {
              if (VendorRingManager.claimSignalVersion(currentVer)) {
                onNewTaskAssigned(signal)
              }
            } else {
              VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
            }
          } else if (signal != null && signal.ringPending && !VendorRingManager.isRinging.value) {
            // Re-ring if a pending unaccepted task exists and playback was stopped by OS
            onNewTaskAssigned(signal)
          } else if (signal != null && !signal.ringPending && VendorRingManager.isRinging.value && VendorRingManager.activeAlert.value?.reason != "test") {
            VendorRingManager.stopRinging(applicationContext, clearAlertBanner = true)
          }
        } catch (apiErr: VendorApiException) {
          if (apiErr.statusCode == 401) {
            // Session expired or engineer deactivated
            stopSelf()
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
    // Quiet night hours (10 PM to 8 AM): poll every 3 minutes to save reads & battery
    return if (hour >= 22 || hour < 8) NIGHT_POLL_INTERVAL_MS else POLL_INTERVAL_MS
  }

  private fun onNewTaskAssigned(signal: VendorAlertSignal) {
    VendorRingManager.startRinging(
      context = applicationContext,
      signal = signal,
      persistentUntilAccepted = signal.ringPending && signal.reason != "test"
    )
    postHighPriorityTaskNotification(applicationContext, signal)
  }

  private fun ensureNotificationChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

    val monitorChannel = NotificationChannel(
      CHANNEL_MONITOR_ID,
      "Background Task Listener",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Keeps Fixfly Vendor ready to ring immediately when Admin assigns a task."
      setShowBadge(false)
      enableLights(false)
      enableVibration(false)
    }

    val alertChannel = NotificationChannel(
      CHANNEL_ALERT_ID,
      "New Task Assignment Ring",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "Loud incoming alert when Fixfly Admin assigns a new service task to you."
      enableVibration(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }

    nm.createNotificationChannel(monitorChannel)
    nm.createNotificationChannel(alertChannel)
  }

  private fun buildOngoingNotification(): Notification {
    val openIntent = Intent(this, VendorMainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPi = PendingIntent.getActivity(
      this,
      1001,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    return NotificationCompat.Builder(this, CHANNEL_MONITOR_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("Fixfly Vendor Active")
      .setContentText("Listening in background for newly assigned tasks")
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setContentIntent(openPi)
      .build()
  }

  companion object {
    const val CHANNEL_MONITOR_ID = "fixfly_vendor_monitor_bg"
    const val CHANNEL_ALERT_ID = "fixfly_vendor_task_ring"
    const val MONITOR_NOTIFICATION_ID = 4201

    const val ACTION_START = "com.flixfy.vendor.action.START_MONITOR"
    const val ACTION_STOP = "com.flixfy.vendor.action.STOP_MONITOR"
    const val ACTION_SILENCE_RING = "com.flixfy.vendor.action.SILENCE_RING"
    const val ACTION_ACCEPT_TASK = "com.flixfy.vendor.action.ACCEPT_TASK"

    const val EXTRA_SILENCE_RING = "extra_silence_ring"
    const val EXTRA_OPEN_TASK_ID = "extra_open_task_id"
    const val EXTRA_OPEN_NEW_TASKS = "extra_open_new_tasks"
    const val EXTRA_ACCEPT_TASK_ID = "extra_accept_task_id"

    private const val POLL_INTERVAL_MS = 45_000L
    private const val NIGHT_POLL_INTERVAL_MS = 180_000L
    private const val QUOTA_BACKOFF_MS = 900_000L

    private val _isRunning = MutableStateFlow(false)
    val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()

    fun triggerImmediateAlert(context: Context, signal: VendorAlertSignal) {
      val appCtx = context.applicationContext
      if (!VendorRingManager.claimSignalVersion(signal.signalVersion)) return
      VendorRingManager.startRinging(
        context = appCtx,
        signal = signal,
        persistentUntilAccepted = signal.ringPending && signal.reason != "test"
      )
      postHighPriorityTaskNotification(appCtx, signal)
    }

    private fun postHighPriorityTaskNotification(context: Context, signal: VendorAlertSignal) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_ALERT_ID) == null) {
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
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setCategory(NotificationCompat.CATEGORY_ALARM)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setAutoCancel(!isRealPending)
        .setOngoing(true)
        .setContentIntent(openTaskPi)

      if (isRealPending) {
        val acceptIntent = Intent(context, VendorAlertMonitorService::class.java).apply {
          action = ACTION_ACCEPT_TASK
          putExtra(EXTRA_ACCEPT_TASK_ID, signal.latestTaskId)
        }
        val acceptPi = PendingIntent.getService(
          context,
          2003,
          acceptIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        builder.addAction(0, "✓ Accept Task", acceptPi)
        builder.addAction(0, "View Task", openTaskPi)
      } else {
        val silenceIntent = Intent(context, VendorAlertMonitorService::class.java).apply {
          action = ACTION_SILENCE_RING
        }
        val silencePi = PendingIntent.getService(
          context,
          2002,
          silenceIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        builder.addAction(0, "View Task", openTaskPi)
        builder.addAction(0, "Silence Ring", silencePi)
      }

      try {
        nm.notify(VendorRingManager.ALERT_NOTIFICATION_ID, builder.build())
      } catch (_: Exception) {
      }
    }

    fun start(context: Context) {
      val appCtx = context.applicationContext
      val intent = Intent(appCtx, VendorAlertMonitorService::class.java).apply {
        action = ACTION_START
      }
      try {
        ContextCompat.startForegroundService(appCtx, intent)
      } catch (_: Exception) {
      }
    }

    fun stop(context: Context) {
      val appCtx = context.applicationContext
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

    fun silence(context: Context) {
      VendorRingManager.stopRinging(context.applicationContext, clearAlertBanner = true)
    }
  }
}
