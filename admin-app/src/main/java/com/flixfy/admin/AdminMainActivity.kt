package com.flixfy.admin

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color as AndroidColor
import android.net.Uri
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
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import java.io.File
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToInt

private const val LIVE_ADMIN_ORIGIN = "https://fixfly.in"
private const val LIVE_ADMIN_URL = "$LIVE_ADMIN_ORIGIN/admin"

private val FixflyNavy = Color(0xFF10243E)
private val FixflyBlue = Color(0xFF0879D1)
private val FixflySky = Color(0xFF36BDF5)
private val FixflyCanvas = Color(0xFFF4F7FB)
private val FixflySlateMuted = Color(0xFF64748B)

/**
 * Fixfly Admin App — Dedicated Standalone Admin Mobile Application (`com.flixfy.admin`).
 *
 * Loads the live Fixfly Admin Portal directly from `https://fixfly.in/admin` so Web and APK
 * stay permanently in sync with zero cross-origin/CORS errors and instant server updates.
 * Includes native Android Pull-to-Refresh wired directly to live fresh=1 data sync.
 */
class AdminMainActivity : ComponentActivity() {
  private val launchTargetUrl = mutableStateOf(LIVE_ADMIN_URL)

  private fun resolveLaunchUrl(intent: Intent?): String {
    val dataUri = intent?.data
    if (
      dataUri != null &&
      (dataUri.host.equals("fixfly.in", ignoreCase = true) || dataUri.host.equals("www.fixfly.in", ignoreCase = true))
    ) {
      val path = dataUri.encodedPath.orEmpty()
      val query = dataUri.encodedQuery?.let { "?$it" }.orEmpty()
      if (path.startsWith("/admin", ignoreCase = true)) {
        return "$LIVE_ADMIN_ORIGIN$path$query"
      }
    }
    return LIVE_ADMIN_URL
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    launchTargetUrl.value = resolveLaunchUrl(intent)
    enableEdgeToEdge()
    WindowCompat.getInsetsController(window, window.decorView)?.apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = true
    }

    setContent {
      MaterialTheme {
        Surface(
          modifier = Modifier.fillMaxSize(),
          color = FixflyNavy
        ) {
          Box(
            modifier = Modifier
              .fillMaxSize()
              .background(FixflyNavy)
              .safeDrawingPadding()
          ) {
            FixflyAdminWebViewContainer(
              targetUrl = launchTargetUrl.value,
              onExitApp = { finish() }
            )
          }
        }
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    launchTargetUrl.value = resolveLaunchUrl(intent)
  }
}

private fun appendCacheBuster(url: String): String {
  val sep = if (url.contains("?")) "&" else "?"
  return "$url${sep}_v=${System.currentTimeMillis()}"
}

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

private class FixflyAdminNativeBridge(
  private val appContext: Context,
  private val mainHandler: Handler,
  private val onRefreshDone: () -> Unit,
  private val onPullBlockedChanged: (Boolean) -> Unit
) {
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
    mainHandler.post {
      try {
        CookieManager.getInstance().flush()
      } catch (_: Exception) {}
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
}

/**
 * Native Android pull-down container wrapping the Admin WebView so swipe-down from the top
 * works reliably on every Android device without WebView touchcancel interference.
 */
private class AdminPullToRefreshHostLayout(context: Context) : FrameLayout(context) {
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

private fun enqueueAdminDownload(
  context: Context,
  url: String,
  userAgent: String?,
  contentDisposition: String?,
  mimeType: String?
) {
  val safeUrl = url.trim()
  if (safeUrl.isEmpty()) return

  try {
    val uri = Uri.parse(safeUrl)
    val resolvedMime = when {
      !mimeType.isNullOrBlank() -> mimeType
      safeUrl.contains("format=pdf", ignoreCase = true) -> "application/pdf"
      else -> "application/octet-stream"
    }
    val fileName = URLUtil.guessFileName(safeUrl, contentDisposition, resolvedMime).let { guessed ->
      if (resolvedMime == "application/pdf" && !guessed.endsWith(".pdf", ignoreCase = true)) {
        "Fixfly-Invoice.pdf"
      } else {
        guessed
      }
    }

    val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
    if (dm != null && (safeUrl.startsWith("https://") || safeUrl.startsWith("http://"))) {
      val req = DownloadManager.Request(uri).apply {
        setMimeType(resolvedMime)
        setTitle(fileName)
        setDescription("Downloading from Fixfly Admin")
        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
        val cookies = CookieManager.getInstance().getCookie(safeUrl)
        if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
        if (safeUrl.contains("fixfly.in", ignoreCase = true)) {
          addRequestHeader("X-Fixfly-Admin", "1")
        }
        if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
      }
      dm.enqueue(req)
      Toast.makeText(context, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
      return
    }
  } catch (e: Exception) {
    e.printStackTrace()
  }

  try {
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl)))
  } catch (e: Exception) {
    e.printStackTrace()
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun FixflyAdminWebViewContainer(
  targetUrl: String = LIVE_ADMIN_URL,
  onExitApp: () -> Unit = {},
  modifier: Modifier = Modifier
) {
  var webViewInstance by remember { mutableStateOf<WebView?>(null) }
  var hostLayoutInstance by remember { mutableStateOf<AdminPullToRefreshHostLayout?>(null) }
  var canGoBack by remember { mutableStateOf(false) }
  var loadProgress by remember { mutableIntStateOf(0) }
  var loadError by remember { mutableStateOf<String?>(null) }
  var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
  var lastLoadedTarget by remember { mutableStateOf("") }

  var pullProgress by remember { mutableFloatStateOf(0f) }
  var pullReady by remember { mutableStateOf(false) }
  var isRefreshing by remember { mutableStateOf(false) }
  val mainHandler = remember { Handler(Looper.getMainLooper()) }

  var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

  val cameraCaptureLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.TakePicture()
  ) { saved: Boolean ->
    val outUri = pendingCameraUri
    pendingCameraUri = null
    pendingFileCallback?.onReceiveValue(if (saved && outUri != null) arrayOf(outUri) else null)
    pendingFileCallback = null
  }

  val singlePhotoPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickVisualMedia()
  ) { uri: Uri? ->
    pendingFileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    pendingFileCallback = null
  }

  val multiPhotoPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickMultipleVisualMedia(5)
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.take(5).toTypedArray() else null)
    pendingFileCallback = null
  }

  val fallbackDocPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.OpenMultipleDocuments()
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.take(5).toTypedArray() else null)
    pendingFileCallback = null
  }

  LaunchedEffect(targetUrl, webViewInstance) {
    val wv = webViewInstance ?: return@LaunchedEffect
    if (targetUrl.isNotBlank() && targetUrl != lastLoadedTarget) {
      lastLoadedTarget = targetUrl
      loadError = null
      wv.loadUrl(appendCacheBuster(targetUrl))
    }
  }

  // Safety timeout so native refresh pill can never stay stuck if network stalls
  LaunchedEffect(isRefreshing) {
    hostLayoutInstance?.isRefreshing = isRefreshing
    if (isRefreshing) {
      delay(10_000L)
      isRefreshing = false
      pullProgress = 0f
      pullReady = false
      hostLayoutInstance?.isRefreshing = false
    }
  }

  BackHandler(enabled = true) {
    val wv = webViewInstance
    if (wv != null && wv.canGoBack()) {
      wv.goBack()
    } else {
      onExitApp()
    }
  }

  DisposableEffect(Unit) {
    onDispose {
      pendingFileCallback?.onReceiveValue(null)
      pendingFileCallback = null
      webViewInstance?.destroy()
      webViewInstance = null
      hostLayoutInstance = null
    }
  }

  fun triggerNativeRefresh() {
    val wv = webViewInstance ?: return
    isRefreshing = true
    pullProgress = 0f
    pullReady = false
    hostLayoutInstance?.isRefreshing = true
    loadError = null

    val script = """
      (function(){
        try {
          if (window.FixflyAdmin && typeof window.FixflyAdmin.refreshCurrentTab === 'function') {
            Promise.resolve(window.FixflyAdmin.refreshCurrentTab({ fresh: true, fromPull: true }))
              .then(function(){ if (window.FixflyAdminNative) window.FixflyAdminNative.onRefreshComplete(); })
              .catch(function(){ if (window.FixflyAdminNative) window.FixflyAdminNative.onRefreshComplete(); });
            return 'js';
          }
        } catch (e) {}
        return 'reload';
      })();
    """.trimIndent()

    wv.evaluateJavascript(script) { result ->
      if (result == null || !result.contains("js")) {
        try { wv.clearCache(true) } catch (_: Exception) {}
        wv.reload()
      }
    }
  }

  Box(modifier = modifier.fillMaxSize()) {
    AndroidView(
      modifier = Modifier
        .fillMaxSize()
        .testTag("admin_live_webview"),
      factory = { context ->
        val host = AdminPullToRefreshHostLayout(context).apply {
          layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )
        }

        val webView = WebView(context).apply {
          layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )
          setBackgroundColor(AndroidColor.parseColor("#F4F7FB"))

          val wvRef = this
          val cookieManager = CookieManager.getInstance()
          cookieManager.setAcceptCookie(true)
          cookieManager.setAcceptThirdPartyCookies(wvRef, true)

          settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            loadsImagesAutomatically = true
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            javaScriptCanOpenWindowsAutomatically = true
            val defaultUa = userAgentString ?: ""
            if (defaultUa.isNotBlank()) {
              userAgentString = defaultUa.replace("; wv", "").replace(Regex("Version/[0-9.]+\\s*"), "")
            }
          }

          val nativeBridge = FixflyAdminNativeBridge(
            appContext = context.applicationContext,
            mainHandler = mainHandler,
            onRefreshDone = {
              isRefreshing = false
              pullProgress = 0f
              pullReady = false
              host.isRefreshing = false
            },
            onPullBlockedChanged = { blocked ->
              host.pullBlocked = blocked
            }
          )
          addJavascriptInterface(nativeBridge, "FixflyAdminNative")

          setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (!url.isNullOrBlank()) {
              enqueueAdminDownload(context, url, userAgent, contentDisposition, mimeType)
            }
          }

          webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
              loadProgress = newProgress
            }

            override fun onShowFileChooser(
              webView: WebView?,
              filePathCallback: ValueCallback<Array<Uri>>?,
              fileChooserParams: FileChooserParams?
            ): Boolean {
              pendingFileCallback?.onReceiveValue(null)
              pendingFileCallback = filePathCallback
              val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
              val wantsCapture = fileChooserParams?.isCaptureEnabled == true
              if (wantsCapture) {
                try {
                  val dir = File(context.cacheDir, "proof_photos").apply { if (!exists()) mkdirs() }
                  val file = File.createTempFile("proof_${System.currentTimeMillis()}_", ".jpg", dir)
                  val outUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                  pendingCameraUri = outUri
                  cameraCaptureLauncher.launch(outUri)
                  return true
                } catch (_: Exception) {
                  pendingCameraUri = null
                }
              }
              return try {
                val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                if (allowMultiple) multiPhotoPicker.launch(request) else singlePhotoPicker.launch(request)
                true
              } catch (e: Exception) {
                try {
                  fallbackDocPicker.launch(arrayOf("image/*"))
                  true
                } catch (e2: Exception) {
                  pendingFileCallback?.onReceiveValue(null)
                  pendingFileCallback = null
                  false
                }
              }
            }
          }

          webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
              view: WebView?,
              request: WebResourceRequest?
            ): Boolean {
              val uri = request?.url ?: return false
              val url = uri.toString()
              val scheme = uri.scheme?.lowercase().orEmpty()
              val hostName = uri.host?.lowercase().orEmpty()
              val path = uri.path?.lowercase().orEmpty()

              if (url.contains("/api/invoices", ignoreCase = true) && url.contains("format=pdf", ignoreCase = true)) {
                enqueueAdminDownload(context, url, view?.settings?.userAgentString, null, "application/pdf")
                return true
              }

              return when {
                scheme == "tel" -> {
                  try { context.startActivity(Intent(Intent.ACTION_DIAL, uri)) } catch (_: Exception) {}
                  true
                }
                scheme == "mailto" -> {
                  try { context.startActivity(Intent(Intent.ACTION_SENDTO, uri)) } catch (_: Exception) {}
                  true
                }
                url.startsWith("https://wa.me/") || scheme == "whatsapp" -> {
                  try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) {}
                  true
                }
                url.startsWith("https://res.cloudinary.com/") -> {
                  try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) {}
                  true
                }
                (scheme == "https" || scheme == "http") && (hostName == "fixfly.in" || hostName == "www.fixfly.in") -> {
                  val isAdminPath = path == "/admin" ||
                    path == "/admin.html" ||
                    path == "/admin-portal" ||
                    path.startsWith("/admin/") ||
                    path.startsWith("/admin-portal/") ||
                    path.startsWith("/api/")
                  if (isAdminPath) {
                    false
                  } else {
                    try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) {}
                    true
                  }
                }
                scheme == "https" || scheme == "http" -> {
                  openMapsOrExternalUrl(context, uri)
                  true
                }
                else -> {
                  openMapsOrExternalUrl(context, uri)
                  true
                }
              }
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
                val desc = error?.description?.toString()?.takeIf { it.isNotBlank() }
                loadError = desc ?: "Unable to connect to Fixfly Admin server. Check internet connection and tap Retry."
              }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
              super.onPageFinished(view, url)
              canGoBack = view?.canGoBack() == true
              loadProgress = 100
              isRefreshing = false
              host.isRefreshing = false
              cookieManager.flush()
            }

            @SuppressLint("NewApi")
            override fun onRenderProcessGone(
              view: WebView?,
              detail: RenderProcessGoneDetail?
            ): Boolean {
              isRefreshing = false
              host.isRefreshing = false
              loadError = "Browser view reset. Tap Retry to reload."
              return true
            }
          }

          lastLoadedTarget = targetUrl
          loadUrl(appendCacheBuster(targetUrl))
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

        webViewInstance = webView
        hostLayoutInstance = host
        host
      },
      update = { host ->
        canGoBack = host.targetWebView?.canGoBack() == true
      }
    )

    if (loadProgress in 1..99 && loadError == null) {
      LinearProgressIndicator(
        progress = { loadProgress / 100f },
        modifier = Modifier
          .fillMaxWidth()
          .height(3.dp)
          .align(Alignment.TopCenter),
        color = FixflyBlue,
        trackColor = Color.Transparent
      )
    }

    if ((pullProgress > 0.08f || isRefreshing) && loadError == null) {
      val yDp = if (isRefreshing) 64f else (18f + (pullProgress.coerceIn(0f, 1.25f) * 56f))
      val pillAlpha = if (isRefreshing) 1f else pullProgress.coerceIn(0.25f, 1f)
      Surface(
        shape = RoundedCornerShape(999.dp),
        color = FixflyNavy,
        shadowElevation = 8.dp,
        modifier = Modifier
          .align(Alignment.TopCenter)
          .offset { IntOffset(0, (yDp * density).roundToInt()) }
          .alpha(pillAlpha)
          .testTag("admin_native_ptr_pill")
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 16.dp, vertical = 9.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          if (isRefreshing) {
            CircularProgressIndicator(
              modifier = Modifier.size(15.dp),
              color = FixflySky,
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
              color = FixflySky,
              fontSize = 14.sp,
              fontWeight = FontWeight.ExtraBold,
              modifier = Modifier.rotate(if (pullReady) 180f else 0f)
            )
            Text(
              text = if (pullReady) "Release to refresh" else "Pull to refresh",
              color = Color.White,
              fontSize = 12.sp,
              fontWeight = FontWeight.Bold
            )
          }
        }
      }
    }

    if (loadError != null) {
      Box(
        modifier = Modifier
          .fillMaxSize()
          .background(FixflyCanvas)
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
              text = "Fixfly Admin Offline",
              color = FixflyNavy,
              fontSize = 18.sp,
              fontWeight = FontWeight.ExtraBold
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
              text = loadError ?: "Please check your internet connection and tap Retry.",
              color = FixflySlateMuted,
              fontSize = 13.sp,
              textAlign = TextAlign.Center
            )
            Spacer(modifier = Modifier.height(18.dp))
            Button(
              onClick = {
                loadError = null
                loadProgress = 10
                webViewInstance?.let { wv ->
                  try { wv.clearCache(true) } catch (_: Exception) {}
                  wv.loadUrl(appendCacheBuster(LIVE_ADMIN_URL))
                }
              },
              shape = RoundedCornerShape(14.dp),
              colors = ButtonDefaults.buttonColors(containerColor = FixflyBlue),
              modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
                .testTag("admin_retry_button")
            ) {
              Text("Retry Connection", fontWeight = FontWeight.Bold)
            }
          }
        }
      }
    }
  }
}
