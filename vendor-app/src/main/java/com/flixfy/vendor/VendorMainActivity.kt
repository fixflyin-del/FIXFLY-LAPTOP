package com.flixfy.vendor

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import java.io.File
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.flixfy.vendor.alert.VendorAlertMonitorService
import com.flixfy.vendor.alert.VendorPollReceiver
import com.flixfy.vendor.alert.VendorRingManager
import com.flixfy.vendor.data.VendorAlertSignal
import com.flixfy.vendor.data.VendorApiClient
import com.flixfy.vendor.data.VendorSessionStore
import com.flixfy.vendor.ui.splash.VendorSplashScreen
import com.flixfy.vendor.ui.theme.FixflyBrand
import com.flixfy.vendor.ui.theme.FixflyVendorTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

private data class LaunchNotificationAction(
  val seq: Long,
  val silenceRing: Boolean,
  val taskId: String?,
  val openNewTasks: Boolean,
  val deepLinkUrl: String? = null
)

/**
 * Fixfly Vendor — Live WebView Android App (`com.flixfy.vendor`).
 *
 * Loads the live Fixfly Vendor portal directly from `https://fixfly.in/vendor` so any
 * UI, billing, or workflow change deployed to the server reflects immediately in every
 * installed engineer app without needing a new APK release.
 *
 * Bridges engineer authentication to native Android `VendorAlertMonitorService` +
 * `VendorRingManager` so the engineer's phone rings automatically in the background
 * whenever Fixfly Admin assigns a new task.
 */
class VendorMainActivity : ComponentActivity() {
  private val _pendingAction = MutableStateFlow<LaunchNotificationAction?>(null)
  private val pendingAction = _pendingAction.asStateFlow()

  private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null
  private var pendingCameraOutputUri: Uri? = null

  private val cameraCaptureLauncher =
    registerForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
      val outUri = pendingCameraOutputUri
      pendingCameraOutputUri = null
      deliverFileChooserResult(if (saved && outUri != null) arrayOf(outUri) else null)
    }

  private val singlePhotoPickerLauncher =
    registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
      deliverFileChooserResult(if (uri != null) arrayOf(uri) else null)
    }

  private val multiPhotoPickerLauncher =
    registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(5)) { uris ->
      deliverFileChooserResult(if (uris.isNotEmpty()) uris.take(5).toTypedArray() else null)
    }

  private val documentPickerLauncher =
    registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      deliverFileChooserResult(if (uris.isNotEmpty()) uris.take(5).toTypedArray() else null)
    }

  private fun deliverFileChooserResult(uris: Array<Uri>?) {
    pendingFilePathCallback?.onReceiveValue(uris)
    pendingFilePathCallback = null
  }

  private fun createTempProofPhotoUri(): Uri? {
    return try {
      val dir = File(cacheDir, "proof_photos").apply { if (!exists()) mkdirs() }
      val file = File.createTempFile("proof_${System.currentTimeMillis()}_", ".jpg", dir)
      FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
    } catch (_: Exception) {
      null
    }
  }

  internal fun launchFileChooser(
    callback: ValueCallback<Array<Uri>>,
    params: WebChromeClient.FileChooserParams?
  ): Boolean {
    pendingFilePathCallback?.onReceiveValue(null)
    pendingFilePathCallback = callback

    val acceptTypes = params?.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
    val allowMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
    val wantsCapture = params?.isCaptureEnabled == true
    val wantsOnlyImages =
      acceptTypes.isEmpty() || acceptTypes.all { it.startsWith("image/") || it == "*/*" }

    return try {
      if (wantsCapture && wantsOnlyImages) {
        val outputUri = createTempProofPhotoUri()
        if (outputUri != null) {
          pendingCameraOutputUri = outputUri
          try {
            cameraCaptureLauncher.launch(outputUri)
            return true
          } catch (_: Exception) {
            pendingCameraOutputUri = null
          }
        }
      }
      if (wantsOnlyImages) {
        val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
        if (allowMultiple) {
          multiPhotoPickerLauncher.launch(request)
        } else {
          singlePhotoPickerLauncher.launch(request)
        }
      } else {
        val mimes = acceptTypes.ifEmpty { listOf("*/*") }.toTypedArray()
        documentPickerLauncher.launch(mimes)
      }
      true
    } catch (_: Exception) {
      pendingCameraOutputUri = null
      deliverFileChooserResult(null)
      false
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    WindowCompat.getInsetsController(window, window.decorView)?.apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = true
    }
    dispatchIntentExtras(intent)

    setContent {
      FixflyVendorTheme {
        val action by pendingAction.collectAsStateWithLifecycle()
        FixflyVendorLiveWebViewApp(
          activity = this,
          launchAction = action,
          onConsumedLaunchAction = { _pendingAction.value = null }
        )
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    dispatchIntentExtras(intent)
  }

  override fun onDestroy() {
    deliverFileChooserResult(null)
    super.onDestroy()
  }

  private fun dispatchIntentExtras(intent: Intent?) {
    if (intent == null) return
    val silence = intent.getBooleanExtra(VendorAlertMonitorService.EXTRA_SILENCE_RING, false)
    val taskId = intent.getStringExtra(VendorAlertMonitorService.EXTRA_OPEN_TASK_ID)
    val openNew = intent.getBooleanExtra(VendorAlertMonitorService.EXTRA_OPEN_NEW_TASKS, false)
    val dataUri = intent.data
    val validDeepLinkUrl = if (dataUri != null &&
      (dataUri.scheme == "https" || dataUri.scheme == "http") &&
      (dataUri.host.equals("fixfly.in", ignoreCase = true) || dataUri.host.equals("www.fixfly.in", ignoreCase = true)) &&
      ((dataUri.path ?: "").startsWith("/v/") || (dataUri.path ?: "").startsWith("/vendor"))
    ) {
      dataUri.toString()
    } else {
      null
    }

    if (silence || !taskId.isNullOrBlank() || openNew || !validDeepLinkUrl.isNullOrBlank()) {
      _pendingAction.value = LaunchNotificationAction(
        seq = System.nanoTime(),
        silenceRing = silence,
        taskId = taskId,
        openNewTasks = openNew,
        deepLinkUrl = validDeepLinkUrl
      )
      intent.removeExtra(VendorAlertMonitorService.EXTRA_SILENCE_RING)
      intent.removeExtra(VendorAlertMonitorService.EXTRA_OPEN_TASK_ID)
      intent.removeExtra(VendorAlertMonitorService.EXTRA_OPEN_NEW_TASKS)
      if (!validDeepLinkUrl.isNullOrBlank()) {
        intent.data = null
      }
    }
  }
}

/**
 * Native JS bridge exposed to `https://fixfly.in/vendor` as `window.FixflyVendorNative`.
 */
private fun openMapsOrExternalUrl(context: Context, uri: Uri): Boolean {
  val scheme = uri.scheme?.lowercase().orEmpty()
  val host = uri.host?.lowercase().orEmpty()
  val path = uri.path?.lowercase().orEmpty()
  val isMapsUrl = scheme == "geo" ||
    scheme == "google.navigation" ||
    host == "maps.google.com" ||
    host == "maps.app.goo.gl" ||
    (host == "goo.gl" && path.startsWith("/maps")) ||
    ((host == "google.com" || host == "www.google.com") && path.startsWith("/maps"))

  if (isMapsUrl) {
    val destination = uri.getQueryParameter("destination")?.trim().orEmpty()
      .ifEmpty { uri.getQueryParameter("q")?.trim().orEmpty() }
      .ifEmpty { uri.getQueryParameter("query")?.trim().orEmpty() }
    val isDirUrl = scheme == "google.navigation" || path.startsWith("/maps/dir")

    try {
      context.startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
        setPackage("com.google.android.apps.maps")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      })
      return true
    } catch (_: Exception) {
    }

    if (isDirUrl && destination.isNotBlank()) {
      try {
        context.startActivity(
          Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(destination)}&mode=d")).apply {
            setPackage("com.google.android.apps.maps")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        )
        return true
      } catch (_: Exception) {
      }
    }
  }

  return try {
    context.startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    })
    true
  } catch (_: Exception) {
    false
  }
}

private class FixflyVendorNativeBridge(
  private val appContext: Context,
  private val sessionStore: VendorSessionStore,
  private val mainHandler: Handler,
  private val onRequestNotificationPermission: () -> Unit,
  private val onRefreshDone: () -> Unit,
  private val onPullBlockedChanged: (Boolean) -> Unit
) {
  private val bridgeScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  @JavascriptInterface
  fun onSessionActive(token: String, loginId: String, engineerName: String) {
    val cleanToken = token.trim()
    if (cleanToken.isBlank()) return
    sessionStore.saveSessionSyncMirror(cleanToken, loginId.trim(), engineerName.trim())
    bridgeScope.launch {
      sessionStore.saveSession(cleanToken, loginId.trim(), engineerName.trim())
      VendorAlertMonitorService.start(appContext)
    }
    onRequestNotificationPermission()
  }

  @JavascriptInterface
  fun onSessionCleared() {
    sessionStore.clearSessionSyncMirror()
    bridgeScope.launch {
      VendorAlertMonitorService.stop(appContext)
      VendorRingManager.dismissBanner(appContext)
      sessionStore.clearSession()
    }
  }

  @JavascriptInterface
  fun getStoredSessionToken(): String {
    return sessionStore.getTokenSync()
  }

  @JavascriptInterface
  fun getStoredLoginId(): String {
    return sessionStore.getLastLoginIdSync()
  }

  @JavascriptInterface
  fun silenceRing() {
    val active = VendorRingManager.activeAlert.value
    if (active == null || !active.ringPending || active.reason == "test") {
      VendorAlertMonitorService.stopActiveRingService(appContext)
    } else {
      VendorRingManager.dismissBanner(appContext)
    }
  }

  @JavascriptInterface
  fun testRing() {
    if (VendorRingManager.isRinging.value) {
      VendorRingManager.dismissBanner(appContext)
    } else {
      VendorRingManager.startRinging(
        context = appContext,
        signal = VendorAlertSignal(
          latestTaskId = "",
          latestBookingCode = "TEST-RING",
          customerName = "Fixfly Ring Test",
          deviceSummary = "Incoming Task Alert Preview",
          issueSummary = "Rings for 15 seconds then stops automatically.",
          reason = "test",
          assignedAt = "",
          signalVersion = 0L
        ),
        durationMs = 15_000L
      )
    }
  }

  @JavascriptInterface
  fun onTaskAccepted(bookingId: String) {
    VendorAlertMonitorService.stopActiveRingService(appContext)
  }

  @JavascriptInterface
  fun isNativePullToRefreshAvailable(): Boolean = true

  @JavascriptInterface
  fun onRefreshComplete() {
    mainHandler.post { onRefreshDone() }
  }

  @JavascriptInterface
  fun setPullBlocked(blocked: Boolean) {
    mainHandler.post { onPullBlockedChanged(blocked) }
  }

  @JavascriptInterface
  fun flushCookies() {
    try {
      CookieManager.getInstance().flush()
    } catch (_: Exception) {
    }
  }

  @JavascriptInterface
  fun openExternalUrl(url: String): Boolean {
    val clean = url.trim()
    if (clean.isEmpty()) return false
    return try {
      val uri = Uri.parse(clean)
      val scheme = uri.scheme?.lowercase().orEmpty()
      if (scheme !in setOf("https", "http", "tel", "mailto", "geo", "google.navigation", "whatsapp")) {
        return false
      }
      openMapsOrExternalUrl(appContext, uri)
    } catch (_: Exception) {
      false
    }
  }

  @JavascriptInterface
  fun triggerTaskRing(signalJson: String) {
    bridgeScope.launch {
      try {
        val obj = JSONObject(signalJson)
        val ver = obj.optLong("signalVersion", 0L)
        val signal = VendorAlertSignal(
          engineerId = obj.optString("engineerId", ""),
          latestTaskId = obj.optString("latestTaskId", ""),
          latestBookingCode = obj.optString("latestBookingCode", ""),
          customerName = obj.optString("customerName", "Customer"),
          deviceSummary = obj.optString("deviceSummary", "Laptop"),
          issueSummary = obj.optString("issueSummary", "New repair task assigned"),
          reason = obj.optString("reason", "assigned"),
          assignedAt = obj.optString("assignedAt", ""),
          signalVersion = ver,
          ringPending = obj.optBoolean("ringPending", true),
          pendingAcceptCount = obj.optInt("pendingAcceptCount", if (obj.optBoolean("ringPending", true)) 1 else 0)
        )
        val lastAck = sessionStore.getLastSignalVersion()
        if (ver > 0L && ver > lastAck) {
          sessionStore.setLastSignalVersion(ver)
        }
        VendorAlertMonitorService.triggerImmediateAlert(appContext, signal)
      } catch (_: Exception) {
      }
    }
  }

  @JavascriptInterface
  fun isBackgroundMonitorActive(): Boolean {
    return VendorAlertMonitorService.isRunning.value || VendorPollReceiver.isScheduled(appContext)
  }
}

/**
 * Native Android pull-down container wrapping the Vendor WebView so swipe-down from the top
 * refreshes cleanly on every page (New, Rescheduled, Completed, Earnings, Profile, Task Detail, Sign-In).
 */
private class VendorPullToRefreshHostLayout(context: Context) : FrameLayout(context) {
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
  private val density = context.resources.displayMetrics.density
  private val triggerPx = 68f * density
  private val maxPullPx = 128f * density

  var targetWebView: WebView? = null
  var pullBlocked: Boolean = false
  var isRefreshing: Boolean = false
  var onPullUpdate: ((progress: Float, ready: Boolean) -> Unit)? = null
  var onPullCancel: (() -> Unit)? = null
  var onTriggerRefresh: (() -> Unit)? = null

  private var startX = 0f
  private var startY = 0f
  private var tracking = false
  private var dragging = false
  private var currentPullPx = 0f

  private fun canStartPull(): Boolean {
    if (isRefreshing || pullBlocked) return false
    val wv = targetWebView ?: return false
    return wv.scrollY <= 2 && !wv.canScrollVertically(-1)
  }

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        startX = ev.x
        startY = ev.y
        dragging = false
        currentPullPx = 0f
        tracking = canStartPull()
      }
      MotionEvent.ACTION_MOVE -> {
        if (!tracking) return false
        if (!canStartPull()) {
          tracking = false
          return false
        }
        val dy = ev.y - startY
        val dx = abs(ev.x - startX)
        if (dy > touchSlop && dy > dx * 1.2f) {
          dragging = true
          parent?.requestDisallowInterceptTouchEvent(true)
          return true
        } else if (dy < -touchSlop || dx > touchSlop * 1.5f) {
          tracking = false
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        tracking = false
        dragging = false
      }
    }
    return false
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(ev: MotionEvent): Boolean {
    if (!dragging) return super.onTouchEvent(ev)
    when (ev.actionMasked) {
      MotionEvent.ACTION_MOVE -> {
        val dy = (ev.y - startY).coerceAtLeast(0f)
        currentPullPx = (dy * 0.58f).coerceIn(0f, maxPullPx)
        val progress = (currentPullPx / triggerPx).coerceIn(0f, 1.35f)
        onPullUpdate?.invoke(progress, currentPullPx >= triggerPx)
        return true
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        val shouldTrigger = currentPullPx >= triggerPx && !isRefreshing
        dragging = false
        tracking = false
        currentPullPx = 0f
        if (shouldTrigger) {
          onTriggerRefresh?.invoke()
        } else {
          onPullCancel?.invoke()
        }
        return true
      }
    }
    return true
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun FixflyVendorLiveWebViewApp(
  activity: VendorMainActivity,
  launchAction: LaunchNotificationAction?,
  onConsumedLaunchAction: () -> Unit
) {
  val context = LocalContext.current
  val appContext = remember(context) { context.applicationContext }
  val sessionStore = remember(appContext) { VendorSessionStore(appContext) }
  val coroutineScope = rememberCoroutineScope()
  val mainHandler = remember { Handler(Looper.getMainLooper()) }
  val density = LocalDensity.current.density

  val liveVendorUrl = remember { "${BuildConfig.API_BASE_URL.trimEnd('/')}/vendor" }
  var showSplash by remember { mutableStateOf(true) }
  var pageLoaded by remember { mutableStateOf(false) }
  var loadProgress by remember { mutableIntStateOf(0) }
  var loadError by remember { mutableStateOf<String?>(null) }
  var webViewRef by remember { mutableStateOf<WebView?>(null) }
  var hostLayoutRef by remember { mutableStateOf<VendorPullToRefreshHostLayout?>(null) }
  var isRefreshing by remember { mutableStateOf(false) }
  var pullProgress by remember { mutableFloatStateOf(0f) }
  var pullReady by remember { mutableStateOf(false) }
  var requestedNotifPerm by remember { mutableStateOf(false) }

  val isRinging by VendorRingManager.isRinging.collectAsStateWithLifecycle()
  val activeAlert by VendorRingManager.activeAlert.collectAsStateWithLifecycle()

  val notificationPermissionLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.RequestPermission()
  ) { _ ->
    coroutineScope.launch {
      if (!sessionStore.getToken().isNullOrBlank()) {
        VendorAlertMonitorService.start(appContext)
      }
    }
  }

  val ensureNotificationPermission: () -> Unit = remember(appContext) {
    {
      if (!requestedNotifPerm) {
        requestedNotifPerm = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          val granted = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.POST_NOTIFICATIONS
          ) == PackageManager.PERMISSION_GRANTED
          if (!granted) {
            activity.runOnUiThread {
              notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
          }
        }
      }
    }
  }

  // Resume background monitoring immediately if an engineer session is already stored
  LaunchedEffect(Unit) {
    val existingToken = sessionStore.getToken()
    if (!existingToken.isNullOrBlank()) {
      ensureNotificationPermission()
      VendorAlertMonitorService.start(appContext)
    }
  }

  // Push native ringing state into the live web portal whenever it changes
  LaunchedEffect(isRinging, activeAlert, pageLoaded) {
    val wv = webViewRef ?: return@LaunchedEffect
    if (!pageLoaded) return@LaunchedEffect
    val alertJsonArg = if (activeAlert != null) {
      val obj = JSONObject().apply {
        put("latestTaskId", activeAlert?.latestTaskId.orEmpty())
        put("latestBookingCode", activeAlert?.latestBookingCode.orEmpty())
        put("customerName", activeAlert?.customerName.orEmpty())
        put("deviceSummary", activeAlert?.deviceSummary.orEmpty())
        put("issueSummary", activeAlert?.issueSummary.orEmpty())
        put("reason", activeAlert?.reason.orEmpty())
        put("signalVersion", activeAlert?.signalVersion ?: 0L)
        put("ringPending", activeAlert?.ringPending ?: false)
        put("pendingAcceptCount", activeAlert?.pendingAcceptCount ?: 0)
      }
      JSONObject.quote(obj.toString())
    } else {
      "null"
    }
    wv.evaluateJavascript(
      "window.FixflyVendor && window.FixflyVendor.onNativeRingStateChanged(${isRinging}, $alertJsonArg);",
      null
    )
  }

  // Handle tapping "View Task", "Silence Ring", or a WhatsApp /v/ direct booking link
  LaunchedEffect(launchAction?.seq, pageLoaded) {
    val action = launchAction ?: return@LaunchedEffect
    if (action.silenceRing) {
      VendorRingManager.dismissBanner(appContext)
    }
    val wv = webViewRef ?: return@LaunchedEffect
    if (!action.deepLinkUrl.isNullOrBlank()) {
      loadError = null
      wv.loadUrl(action.deepLinkUrl)
      onConsumedLaunchAction()
      return@LaunchedEffect
    }
    if (!pageLoaded) return@LaunchedEffect
    if (!action.taskId.isNullOrBlank() || action.openNewTasks) {
      val taskIdArg = if (!action.taskId.isNullOrBlank()) JSONObject.quote(action.taskId) else "''"
      wv.evaluateJavascript(
        "window.FixflyVendor && window.FixflyVendor.onNativeTaskAlert($taskIdArg, ${action.openNewTasks});",
        null
      )
    }
    onConsumedLaunchAction()
  }

  var lastBackPressAtMs by remember { mutableStateOf(0L) }

  BackHandler(enabled = true) {
    val wv = webViewRef
    if (wv != null) {
      wv.evaluateJavascript("window.FixflyVendor && window.FixflyVendor.handleBack ? window.FixflyVendor.handleBack() : 'root'") { result ->
        val clean = result?.trim('"')
        if (clean == "handled") {
          lastBackPressAtMs = 0L
          return@evaluateJavascript
        }
        val now = System.currentTimeMillis()
        if (now - lastBackPressAtMs < 2_000L) {
          activity.finish()
        } else {
          lastBackPressAtMs = now
          Toast.makeText(activity, "Press back again to exit Fixfly Vendor", Toast.LENGTH_SHORT).show()
        }
      }
    } else {
      val now = System.currentTimeMillis()
      if (now - lastBackPressAtMs < 2_000L) {
        activity.finish()
      } else {
        lastBackPressAtMs = now
        Toast.makeText(activity, "Press back again to exit Fixfly Vendor", Toast.LENGTH_SHORT).show()
      }
    }
  }

  LaunchedEffect(isRefreshing) {
    if (isRefreshing) {
      delay(10_000L)
      isRefreshing = false
      pullProgress = 0f
      pullReady = false
      hostLayoutRef?.isRefreshing = false
    }
  }

  val triggerNativeRefresh: () -> Unit = {
    val wv = webViewRef
    if (wv != null) {
      isRefreshing = true
      pullProgress = 0f
      pullReady = false
      hostLayoutRef?.isRefreshing = true
      if (!pageLoaded || loadError != null) {
        loadError = null
        try {
          wv.clearCache(true)
        } catch (_: Exception) {
        }
        wv.loadUrl("$liveVendorUrl?_v=${System.currentTimeMillis()}")
      } else {
        wv.evaluateJavascript(
          "(function(){ try { if (window.FixflyVendor && typeof window.FixflyVendor.refreshCurrentView === 'function') { window.FixflyVendor.refreshCurrentView(); return 'ok'; } } catch(_){} return 'reload'; })()"
        ) { res ->
          if (res?.trim('"') != "ok") {
            isRefreshing = false
            hostLayoutRef?.isRefreshing = false
            try {
              wv.clearCache(true)
            } catch (_: Exception) {
            }
            wv.reload()
          }
        }
      }
    }
  }

  val nativeBridge = remember(appContext, sessionStore, mainHandler) {
    FixflyVendorNativeBridge(
      appContext = appContext,
      sessionStore = sessionStore,
      mainHandler = mainHandler,
      onRequestNotificationPermission = ensureNotificationPermission,
      onRefreshDone = {
        isRefreshing = false
        pullProgress = 0f
        pullReady = false
        hostLayoutRef?.isRefreshing = false
      },
      onPullBlockedChanged = { blocked ->
        hostLayoutRef?.pullBlocked = blocked
      }
    )
  }

  DisposableEffect(Unit) {
    onDispose {
      webViewRef?.let { wv ->
        wv.removeJavascriptInterface("FixflyVendorNative")
        wv.destroy()
      }
      webViewRef = null
      hostLayoutRef = null
    }
  }

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(FixflyBrand.NavyDeep)
      .systemBarsPadding()
  ) {
    AndroidView(
      modifier = Modifier
        .fillMaxSize()
        .testTag("vendor_live_webview"),
      factory = { ctx ->
        val host = VendorPullToRefreshHostLayout(ctx).apply {
          layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )
        }

        val webView = WebView(ctx).apply {
          layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )
          setBackgroundColor(AndroidColor.parseColor("#F4F7FB"))

          val cookieManager = CookieManager.getInstance()
          cookieManager.setAcceptCookie(true)
          cookieManager.setAcceptThirdPartyCookies(this, true)

          settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            allowFileAccess = false
            allowContentAccess = true
            loadsImagesAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            // Strip '; wv' WebView token so Vercel Edge Security treats WebView as mobile Chrome
            val defaultUa = userAgentString ?: ""
            if (defaultUa.isNotBlank()) {
              userAgentString = defaultUa.replace("; wv", "").replace(Regex("Version/[0-9.]+\\s*"), "")
            }
          }

          addJavascriptInterface(nativeBridge, "FixflyVendorNative")

          webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
              view: WebView?,
              request: WebResourceRequest?
            ): Boolean {
              val uri = request?.url ?: return false
              val scheme = uri.scheme?.lowercase().orEmpty()
              val hostName = uri.host?.lowercase().orEmpty()

              if (scheme == "http" || scheme == "https") {
                val isFixflyHost = hostName == "fixfly.in" || hostName.endsWith(".fixfly.in")
                if (isFixflyHost) return false
                return openMapsOrExternalUrl(ctx, uri)
              }

              openMapsOrExternalUrl(ctx, uri)
              return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
              super.onPageFinished(view, url)
              pageLoaded = true
              loadProgress = 100
              isRefreshing = false
              host.isRefreshing = false
              cookieManager.flush()
            }

            override fun onReceivedError(
              view: WebView?,
              request: WebResourceRequest?,
              error: WebResourceError?
            ) {
              super.onReceivedError(view, request, error)
              if (request?.isForMainFrame == true) {
                isRefreshing = false
                host.isRefreshing = false
                loadError = error?.description?.toString()?.takeIf { it.isNotBlank() }
                  ?: "Unable to connect to Fixfly Vendor server."
              }
            }

            @SuppressLint("NewApi")
            override fun onRenderProcessGone(
              view: WebView?,
              detail: RenderProcessGoneDetail?
            ): Boolean {
              pageLoaded = false
              isRefreshing = false
              host.isRefreshing = false
              loadError = "Browser view reset. Tap Retry to reload."
              return true
            }
          }

          webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
              loadProgress = newProgress
            }

            override fun onShowFileChooser(
              webView: WebView?,
              filePathCallback: ValueCallback<Array<Uri>>,
              fileChooserParams: FileChooserParams?
            ): Boolean {
              return activity.launchFileChooser(filePathCallback, fileChooserParams)
            }
          }

          setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            try {
              val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
              val dmRequest = DownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType)
                addRequestHeader("User-Agent", userAgent)
                val cookies = CookieManager.getInstance().getCookie(url)
                if (!cookies.isNullOrBlank()) {
                  addRequestHeader("Cookie", cookies)
                }
                setTitle(fileName)
                setDescription("Downloading from Fixfly Vendor")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
              }
              val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
              dm?.enqueue(dmRequest)
              Toast.makeText(ctx, "Downloading $fileName", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
              try {
                ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
              } catch (_: Exception) {
              }
            }
          }

          try {
            clearCache(true)
          } catch (_: Exception) {
          }
          val initialUrl = launchAction?.deepLinkUrl?.takeIf { it.isNotBlank() }
            ?: "$liveVendorUrl?_v=${System.currentTimeMillis()}"
          loadUrl(initialUrl)
        }

        host.targetWebView = webView
        host.onPullUpdate = { progress, ready ->
          pullProgress = progress
          pullReady = ready
        }
        host.onPullCancel = {
          pullProgress = 0f
          pullReady = false
        }
        host.onTriggerRefresh = {
          triggerNativeRefresh()
        }
        host.addView(webView)

        webViewRef = webView
        hostLayoutRef = host
        host
      }
    )

    // Subtle top progress bar while live portal loads
    if (loadProgress in 1..99 && loadError == null) {
      LinearProgressIndicator(
        progress = { loadProgress / 100f },
        modifier = Modifier
          .fillMaxWidth()
          .height(3.dp)
          .align(Alignment.TopCenter),
        color = FixflyBrand.Blue,
        trackColor = Color.Transparent
      )
    }

    // Native pull-to-refresh floating indicator across all Vendor pages
    if ((pullProgress > 0.08f || isRefreshing) && loadError == null) {
      val yDp = if (isRefreshing) 54f else (14f + (pullProgress.coerceIn(0f, 1.25f) * 52f))
      val pillAlpha = if (isRefreshing) 1f else pullProgress.coerceIn(0.25f, 1f)
      Surface(
        shape = RoundedCornerShape(999.dp),
        color = FixflyBrand.NavyDeep,
        shadowElevation = 8.dp,
        modifier = Modifier
          .align(Alignment.TopCenter)
          .offset { IntOffset(0, (yDp * density).roundToInt()) }
          .alpha(pillAlpha)
          .testTag("vendor_native_ptr_pill")
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          if (isRefreshing) {
            CircularProgressIndicator(
              modifier = Modifier.size(15.dp),
              color = FixflyBrand.Sky,
              strokeWidth = 2.dp
            )
            Text(
              text = "Refreshing live data...",
              color = Color.White,
              fontSize = 12.sp,
              fontWeight = FontWeight.Bold
            )
          } else {
            Text(
              text = "↓",
              color = FixflyBrand.Sky,
              fontSize = 14.sp,
              fontWeight = FontWeight.ExtraBold,
              modifier = Modifier.rotate(if (pullReady) 180f else 0f)
            )
            Text(
              text = if (pullReady) "Release to refresh" else "Pull down to refresh",
              color = Color.White,
              fontSize = 12.sp,
              fontWeight = FontWeight.Bold
            )
          }
        }
      }
    }

    // Native safety bar if phone rings while WebView is loading or offline
    if (isRinging && !pageLoaded) {
      val alertSnapshot = activeAlert
      val isRealTaskRing = alertSnapshot != null && alertSnapshot.ringPending && alertSnapshot.reason != "test" && alertSnapshot.latestTaskId.isNotBlank()
      Card(
        modifier = Modifier
          .fillMaxWidth()
          .statusBarsPadding()
          .padding(16.dp)
          .align(Alignment.TopCenter),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = FixflyBrand.Rose)
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 12.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = if (isRealTaskRing) "New Task — Accept to Stop Ring" else "New Task Assigned!",
              color = Color.White,
              fontWeight = FontWeight.ExtraBold,
              fontSize = 14.sp
            )
            Text(
              text = alertSnapshot?.latestBookingCode?.ifBlank { "Incoming service task" } ?: "Incoming service task",
              color = Color.White.copy(alpha = 0.9f),
              fontSize = 12.sp
            )
          }
          Button(
            onClick = {
              if (isRealTaskRing && alertSnapshot != null) {
                coroutineScope.launch(Dispatchers.IO) {
                  try {
                    val tok = sessionStore.getToken()
                    if (!tok.isNullOrBlank()) {
                      VendorApiClient.getInstance(appContext).acceptTask(tok, alertSnapshot.latestTaskId)
                      VendorAlertMonitorService.stopActiveRingService(appContext)
                    }
                  } catch (_: Exception) {
                  }
                }
              } else {
                VendorAlertMonitorService.stopActiveRingService(appContext)
              }
            },
            colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = FixflyBrand.Rose),
            modifier = Modifier.testTag("native_silence_ring_button")
          ) {
            Text(if (isRealTaskRing) "Accept" else "Silence", fontWeight = FontWeight.Bold, fontSize = 12.sp)
          }
        }
      }
    }

    // Offline / Connection Error Retry Card
    if (loadError != null) {
      Box(
        modifier = Modifier
          .fillMaxSize()
          .background(FixflyBrand.CanvasBg)
          .padding(24.dp),
        contentAlignment = Alignment.Center
      ) {
        Card(
          shape = RoundedCornerShape(24.dp),
          colors = CardDefaults.cardColors(containerColor = Color.White),
          elevation = CardDefaults.cardElevation(defaultElevation = 4.dp)
        ) {
          Column(
            modifier = Modifier
              .fillMaxWidth()
              .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
          ) {
            Text(
              text = "Connection Issue",
              color = FixflyBrand.NavyDeep,
              fontSize = 18.sp,
              fontWeight = FontWeight.ExtraBold
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
              text = loadError ?: "Please check your internet connection and try again.",
              color = FixflyBrand.SlateMuted,
              fontSize = 13.sp,
              textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(18.dp))
            Button(
              onClick = {
                loadError = null
                pageLoaded = false
                webViewRef?.loadUrl(liveVendorUrl)
              },
              shape = RoundedCornerShape(14.dp),
              colors = ButtonDefaults.buttonColors(containerColor = FixflyBrand.Blue),
              modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .testTag("vendor_retry_button")
            ) {
              Text("Retry Connection", fontWeight = FontWeight.Bold)
            }
          }
        }
      }
    }

    AnimatedVisibility(
      visible = showSplash,
      exit = fadeOut()
    ) {
      VendorSplashScreen(
        isDirectLink = !launchAction?.deepLinkUrl.isNullOrBlank(),
        onFinished = { showSplash = false }
      )
    }
  }
}
