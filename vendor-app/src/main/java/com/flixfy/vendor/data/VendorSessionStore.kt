package com.flixfy.vendor.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first

private val Context.vendorDataStore by preferencesDataStore(name = "fixfly_vendor_session")

class VendorSessionStore(private val context: Context) {
  companion object {
    private val KEY_TOKEN = stringPreferencesKey("auth_token")
    private val KEY_LOGIN_ID = stringPreferencesKey("last_login_id")
    private val KEY_ENGINEER_NAME = stringPreferencesKey("engineer_name")
    private val KEY_LAST_SIGNAL_VERSION = longPreferencesKey("last_ack_signal_version")
  }

  suspend fun getToken(): String? {
    val prefs = context.vendorDataStore.data.first()
    return prefs[KEY_TOKEN]?.takeIf { it.isNotBlank() }
  }

  suspend fun getLastLoginId(): String {
    val prefs = context.vendorDataStore.data.first()
    return prefs[KEY_LOGIN_ID].orEmpty()
  }

  suspend fun getLastSignalVersion(): Long {
    val prefs = context.vendorDataStore.data.first()
    return prefs[KEY_LAST_SIGNAL_VERSION] ?: -1L
  }

  suspend fun setLastSignalVersion(version: Long) {
    context.vendorDataStore.edit { prefs ->
      prefs[KEY_LAST_SIGNAL_VERSION] = version
    }
  }

  suspend fun saveSession(token: String, loginId: String, engineerName: String) {
    context.vendorDataStore.edit { prefs ->
      prefs[KEY_TOKEN] = token
      prefs[KEY_LOGIN_ID] = loginId
      prefs[KEY_ENGINEER_NAME] = engineerName
    }
  }

  suspend fun clearSession() {
    context.vendorDataStore.edit { prefs ->
      prefs.remove(KEY_TOKEN)
      prefs.remove(KEY_ENGINEER_NAME)
      prefs.remove(KEY_LAST_SIGNAL_VERSION)
    }
  }
}
