package com.flixfy.vendor.alert

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import com.flixfy.vendor.data.VendorApiClient
import com.flixfy.vendor.data.VendorApiException
import com.flixfy.vendor.data.VendorSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.util.Calendar

/**
 * Silent background poller triggered via AlarmManager.setAndAllowWhileIdle().
 *
 * Checks `/api/vendor?view=ping` silently in the background with ZERO ongoing
 * notification in the notification bar. Only promotes to the loud
 * `VendorAlertMonitorService` foreground ring alert when Admin actually assigns
 * a new unaccepted task (`ringPending == true`).
 */
class VendorPollReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent?) {
    val appCtx = context.applicationContext
    val action = intent?.action
    val pendingResult = goAsync()
    CoroutineScope(Dispatchers.IO).launch {
      try {
        VendorAlertMonitorService.cancelLegacyIdleNotification(appCtx)
        when (action) {
          VendorAlertMonitorService.ACTION_ACCEPT_TASK -> {
            val acceptTaskId = intent.getStringExtra(VendorAlertMonitorService.EXTRA_ACCEPT_TASK_ID).orEmpty().trim()
            val tok = VendorSessionStore(appCtx).getToken()
            if (!tok.isNullOrBlank() && acceptTaskId.isNotBlank()) {
              val api = VendorApiClient.getInstance(appCtx)
              api.acceptTask(tok, acceptTaskId)
              val updated = try { api.fetchAlertPing(tok) } catch (_: Exception) { null }
              if (updated != null && updated.ringPending && updated.latestTaskId.isNotBlank()) {
                VendorRingManager.claimSignalVersion(updated.signalVersion)
                VendorAlertMonitorService.startAlertRing(appCtx, updated)
              } else {
                VendorAlertMonitorService.stopActiveRingService(appCtx)
              }
            } else {
              VendorAlertMonitorService.stopActiveRingService(appCtx)
            }
          }
          VendorAlertMonitorService.ACTION_SILENCE_RING -> {
            val curAlert = VendorRingManager.activeAlert.value
            if (curAlert == null || curAlert.reason == "test" || !curAlert.ringPending) {
              VendorAlertMonitorService.stopActiveRingService(appCtx)
            }
          }
          else -> {
            performSilentPingAndReschedule(appCtx)
          }
        }
      } catch (_: Exception) {
        scheduleNext(appCtx, resolveAdaptivePollIntervalMs())
      } finally {
        try {
          pendingResult.finish()
        } catch (_: Exception) {
        }
      }
    }
  }

  companion object {
    private const val ACTION_SILENT_POLL = "com.flixfy.vendor.action.SILENT_POLL"
    private const val REQUEST_CODE_POLL = 4301

    private const val POLL_INTERVAL_MS = 300_000L
    private const val NIGHT_POLL_INTERVAL_MS = 900_000L
    private const val QUOTA_BACKOFF_MS = 900_000L

    fun resolveAdaptivePollIntervalMs(): Long {
      val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
      return if (hour >= 22 || hour < 8) NIGHT_POLL_INTERVAL_MS else POLL_INTERVAL_MS
    }

    private fun buildAlarmPendingIntent(context: Context, flags: Int): PendingIntent? {
      val intent = Intent(context.applicationContext, VendorPollReceiver::class.java).apply {
        action = ACTION_SILENT_POLL
      }
      return PendingIntent.getBroadcast(
        context.applicationContext,
        REQUEST_CODE_POLL,
        intent,
        flags or PendingIntent.FLAG_IMMUTABLE
      )
    }

    fun isScheduled(context: Context): Boolean {
      return buildAlarmPendingIntent(context, PendingIntent.FLAG_NO_CREATE) != null
    }

    fun cancel(context: Context) {
      val appCtx = context.applicationContext
      val pi = buildAlarmPendingIntent(appCtx, PendingIntent.FLAG_NO_CREATE) ?: return
      try {
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        am?.cancel(pi)
        pi.cancel()
      } catch (_: Exception) {
      }
    }

    fun scheduleNext(context: Context, delayMs: Long = resolveAdaptivePollIntervalMs()) {
      val appCtx = context.applicationContext
      val pi = buildAlarmPendingIntent(appCtx, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
      val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val triggerAt = SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(15_000L)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
        } else {
          am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
        }
      } catch (_: Exception) {
      }
    }

    fun scheduleImmediate(context: Context) {
      val appCtx = context.applicationContext
      // Ensure any old sticky idle foreground notification is cleared
      try {
        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(VendorAlertMonitorService.MONITOR_NOTIFICATION_ID)
      } catch (_: Exception) {
      }

      scheduleNext(appCtx, resolveAdaptivePollIntervalMs())
      CoroutineScope(Dispatchers.IO).launch {
        try {
          performSilentPingAndReschedule(appCtx)
        } catch (_: Exception) {
        }
      }
    }

    suspend fun performSilentPingAndReschedule(appCtx: Context) {
      val sessionStore = VendorSessionStore(appCtx)
      val token = sessionStore.getToken()
      if (token.isNullOrBlank()) {
        cancel(appCtx)
        return
      }

      var nextDelayMs = resolveAdaptivePollIntervalMs()
      try {
        val signal = VendorApiClient.getInstance(appCtx).fetchAlertPing(token)
        val lastAck = sessionStore.getLastSignalVersion()
        val currentVer = signal?.signalVersion ?: 0L

        if (signal != null) {
          val isFresh = currentVer > lastAck
          if (isFresh || lastAck < 0L) {
            sessionStore.setLastSignalVersion(currentVer)
          }

          if (signal.ringPending && signal.latestTaskId.isNotBlank()) {
            // Ring ONCE for a fresh signalVersion (15 seconds max) — never re-ring on subsequent polls!
            if ((isFresh || lastAck < 0L) && VendorRingManager.claimSignalVersion(currentVer)) {
              VendorAlertMonitorService.startAlertRing(appCtx, signal)
            }
          } else if (!signal.ringPending && VendorRingManager.isRinging.value && VendorRingManager.activeAlert.value?.reason != "test") {
            VendorAlertMonitorService.stopActiveRingService(appCtx)
          }
        }
      } catch (apiErr: VendorApiException) {
        if (apiErr.statusCode == 401) {
          cancel(appCtx)
          return
        }
        if (apiErr.statusCode == 429) {
          nextDelayMs = QUOTA_BACKOFF_MS
        }
      } catch (_: Exception) {
      }

      scheduleNext(appCtx, nextDelayMs)
    }
  }
}
