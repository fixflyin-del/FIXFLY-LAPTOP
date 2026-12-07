package com.flixfy.vendor.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first

private val Context.vendorDataStore by preferencesDataStore(name = "fixfly_vendor_session")

/**
 * Dual-backed persistent session store (DataStore + synchronous SharedPreferences mirror)
 * so engineers NEVER get logged out automatically even if Android clears WebView storage.
 */
class VendorSessionStore(private val context: Context) {
  companion object {
    private val KEY_TOKEN = stringPreferencesKey("auth_token")
    private val KEY_LOGIN_ID = stringPreferencesKey("last_login_id")
    private val KEY_ENGINEER_NAME = stringPreferencesKey("engineer_name")
    private val KEY_LAST_SIGNAL_VERSION = longPreferencesKey("last_ack_signal_version")

    private const val SYNC_PREFS_NAME = "fixfly_vendor_session_sync"
    private const val SYNC_KEY_TOKEN = "auth_token"
    private const val SYNC_KEY_LOGIN_ID = "last_login_id"
    private const val SYNC_KEY_ENGINEER_NAME = "engineer_name"
  }

  private val syncPrefs by lazy {
    context.applicationContext.getSharedPreferences(SYNC_PREFS_NAME, Context.MODE_PRIVATE)
  }

  fun getTokenSync(): String {
    return syncPrefs.getString(SYNC_KEY_TOKEN, "")?.trim().orEmpty()
  }

  fun getLastLoginIdSync(): String {
    return syncPrefs.getString(SYNC_KEY_LOGIN_ID, "")?.trim().orEmpty()
  }

  fun saveSessionSyncMirror(token: String, loginId: String, engineerName: String) {
    syncPrefs.edit()
      .putString(SYNC_KEY_TOKEN, token.trim())
      .putString(SYNC_KEY_LOGIN_ID, loginId.trim())
      .putString(SYNC_KEY_ENGINEER_NAME, engineerName.trim())
      .apply()
  }

  fun clearSessionSyncMirror() {
    syncPrefs.edit()
      .remove(SYNC_KEY_TOKEN)
      .remove(SYNC_KEY_ENGINEER_NAME)
      .apply()
  }

  suspend fun getToken(): String? {
    val prefs = context.vendorDataStore.data.first()
    val dsToken = prefs[KEY_TOKEN]?.takeIf { it.isNotBlank() }
    if (dsToken != null) {
      if (getTokenSync().isBlank()) {
        saveSessionSyncMirror(dsToken, prefs[KEY_LOGIN_ID].orEmpty(), prefs[KEY_ENGINEER_NAME].orEmpty())
      }
      return dsToken
    }
    return getTokenSync().takeIf { it.isNotBlank() }
  }

  suspend fun getLastLoginId(): String {
    val prefs = context.vendorDataStore.data.first()
    return prefs[KEY_LOGIN_ID]?.takeIf { it.isNotBlank() } ?: getLastLoginIdSync()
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
    saveSessionSyncMirror(token, loginId, engineerName)
    context.vendorDataStore.edit { prefs ->
      prefs[KEY_TOKEN] = token
      prefs[KEY_LOGIN_ID] = loginId
      prefs[KEY_ENGINEER_NAME] = engineerName
    }
  }

  suspend fun clearSession() {
    clearSessionSyncMirror()
    context.vendorDataStore.edit { prefs ->
      prefs.remove(KEY_TOKEN)
      prefs.remove(KEY_ENGINEER_NAME)
      prefs.remove(KEY_LAST_SIGNAL_VERSION)
    }
  }
}
