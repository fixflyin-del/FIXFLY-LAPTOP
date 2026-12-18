package com.flixfy.vendor.alert

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.flixfy.vendor.data.VendorAlertSignal
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Manages loud continuous phone ringing and vibration when Admin assigns a task
 * to the logged-in Fixfly Vendor engineer (works both in background and foreground).
 */
object VendorRingManager {
  const val ALERT_NOTIFICATION_ID = 4202
  private const val MAX_RING_DURATION_MS = 60_000L

  private val mainHandler = Handler(Looper.getMainLooper())
  private val lock = Any()

  private var mediaPlayer: MediaPlayer? = null
  private var fallbackRingtone: Ringtone? = null
  private var activeVibrator: Vibrator? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var autoStopRunnable: Runnable? = null
  private var lastRungSignalVersion: Long = 0L

  private val _activeAlert = MutableStateFlow<VendorAlertSignal?>(null)
  val activeAlert: StateFlow<VendorAlertSignal?> = _activeAlert.asStateFlow()

  private val _isRinging = MutableStateFlow(false)
  val isRinging: StateFlow<Boolean> = _isRinging.asStateFlow()

  /**
   * Atomically claims a signalVersion so background polling and foreground WebView
   * polling never double-ring for the same task assignment.
   */
  fun claimSignalVersion(version: Long): Boolean {
    if (version <= 0L) return true
    synchronized(lock) {
      if (version <= lastRungSignalVersion) return false
      lastRungSignalVersion = version
      return true
    }
  }

  fun startRinging(
    context: Context,
    signal: VendorAlertSignal,
    durationMs: Long = MAX_RING_DURATION_MS,
    persistentUntilAccepted: Boolean = signal.ringPending && signal.reason != "test"
  ) {
    val appContext = context.applicationContext
    val clampedDuration = durationMs.coerceIn(5_000L, 90_000L)
    val wakeLockDuration = if (persistentUntilAccepted) 30 * 60_000L else (clampedDuration + 5_000L)
    synchronized(lock) {
      stopPlaybackLocked()
      if (signal.signalVersion > lastRungSignalVersion) {
        lastRungSignalVersion = signal.signalVersion
      }
      _activeAlert.value = signal
      _isRinging.value = true

      acquireWakeLockLocked(appContext, wakeLockDuration)
      startRingtoneAudioLocked(appContext)
      startVibrationLocked(appContext)

      // Real assigned tasks ring continuously until engineer accepts! Only test rings auto-stop.
      if (!persistentUntilAccepted) {
        val stopTask = Runnable {
          stopRinging(appContext, clearAlertBanner = false)
        }
        autoStopRunnable = stopTask
        mainHandler.postDelayed(stopTask, clampedDuration)
      }
    }
  }

  fun stopRinging(context: Context, clearAlertBanner: Boolean = false) {
    val appContext = context.applicationContext
    synchronized(lock) {
      stopPlaybackLocked()
      _isRinging.value = false
      if (clearAlertBanner) {
        _activeAlert.value = null
      }
    }
    try {
      val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      nm?.cancel(ALERT_NOTIFICATION_ID)
    } catch (_: Exception) {
    }
  }

  fun dismissBanner(context: Context) {
    stopRinging(context, clearAlertBanner = true)
  }

  private fun stopPlaybackLocked() {
    autoStopRunnable?.let { mainHandler.removeCallbacks(it) }
    autoStopRunnable = null

    try {
      mediaPlayer?.apply {
        if (isPlaying) stop()
        release()
      }
    } catch (_: Exception) {
    }
    mediaPlayer = null

    try {
      fallbackRingtone?.stop()
    } catch (_: Exception) {
    }
    fallbackRingtone = null

    try {
      activeVibrator?.cancel()
    } catch (_: Exception) {
    }
    activeVibrator = null

    try {
      wakeLock?.let { wl ->
        if (wl.isHeld) wl.release()
      }
    } catch (_: Exception) {
    }
    wakeLock = null
  }

  private fun acquireWakeLockLocked(context: Context, timeoutMs: Long) {
    try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FixflyVendor:TaskRingWakeLock")
      wl.setReferenceCounted(false)
      wl.acquire(timeoutMs)
      wakeLock = wl
    } catch (_: Exception) {
    }
  }

  private fun candidateRingtoneUris(): List<Uri> {
    return listOfNotNull(
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    ).distinct()
  }

  private fun startRingtoneAudioLocked(context: Context) {
    val uris = candidateRingtoneUris()
    if (uris.isEmpty()) return

    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

    // Try each candidate URI with MediaPlayer first so OEM broken ringtone URIs fall back seamlessly
    for (uri in uris) {
      var candidate: MediaPlayer? = null
      try {
        candidate = MediaPlayer().apply {
          setAudioAttributes(attrs)
          setDataSource(context, uri)
          isLooping = true
          setVolume(1.0f, 1.0f)
          prepare()
          start()
        }
        mediaPlayer = candidate
        return
      } catch (_: Exception) {
        try {
          candidate?.release()
        } catch (_: Exception) {
        }
      }
    }

    // Fallback to Android Ringtone API if MediaPlayer fails on a specific OEM device
    for (uri in uris) {
      try {
        val rt = RingtoneManager.getRingtone(context, uri)
        if (rt != null) {
          rt.audioAttributes = attrs
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            rt.isLooping = true
          }
          rt.play()
          fallbackRingtone = rt
          return
        }
      } catch (_: Exception) {
      }
    }
  }

  private fun startVibrationLocked(context: Context) {
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return

      if (!vibrator.hasVibrator()) return
      val pattern = longArrayOf(0L, 700L, 350L, 700L, 600L)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0))
      } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(pattern, 0)
      }
      activeVibrator = vibrator
    } catch (_: Exception) {
    }
  }
}
