package com.flixfy.vendor.alert

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.flixfy.vendor.data.VendorSessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Restarts Fixfly Vendor's background task-assignment listener automatically after
 * device reboot or app update whenever an engineer session is signed in.
 */
class VendorBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    val pendingResult = goAsync()
    val appContext = context.applicationContext
    CoroutineScope(Dispatchers.IO).launch {
      try {
        val token = VendorSessionStore(appContext).getToken()
        if (!token.isNullOrBlank()) {
          VendorAlertMonitorService.start(appContext)
        }
      } catch (_: Exception) {
      } finally {
        pendingResult.finish()
      }
    }
  }
}
