package com.flixfy.admin

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat

private const val LIVE_ADMIN_ORIGIN = "https://fixfly.in"
private const val LIVE_ADMIN_URL = "$LIVE_ADMIN_ORIGIN/admin"

private val FixflyNavy = Color(0xFF10243E)
private val FixflyBlue = Color(0xFF0879D1)
private val FixflyCanvas = Color(0xFFF4F7FB)
private val FixflySlateMuted = Color(0xFF64748B)

/**
 * Fixfly Admin App — Dedicated Standalone Admin Mobile Application (`com.flixfy.admin`).
 *
 * Loads the live Fixfly Admin Portal directly from `https://fixfly.in/admin` so Web and APK
 * stay permanently in sync with zero cross-origin/CORS errors and instant server updates.
 * Manual refresh only — zero background auto-polling to keep Firebase Firestore read quota clean.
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
  var canGoBack by remember { mutableStateOf(false) }
  var loadProgress by remember { mutableIntStateOf(0) }
  var loadError by remember { mutableStateOf<String?>(null) }
  var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
  var lastLoadedTarget by remember { mutableStateOf("") }

  val singlePhotoPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickVisualMedia()
  ) { uri: Uri? ->
    pendingFileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    pendingFileCallback = null
  }

  val multiPhotoPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickMultipleVisualMedia(2)
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.take(2).toTypedArray() else null)
    pendingFileCallback = null
  }

  val fallbackDocPicker = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.OpenMultipleDocuments()
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.take(2).toTypedArray() else null)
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
    }
  }

  Box(modifier = modifier.fillMaxSize()) {
    AndroidView(
      modifier = Modifier
        .fillMaxSize()
        .testTag("admin_live_webview"),
      factory = { context ->
        WebView(context).apply {
          layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )
          setBackgroundColor(AndroidColor.parseColor("#F4F7FB"))

          val webView = this
          try {
            clearCache(true)
          } catch (_: Exception) {}

          val cookieManager = CookieManager.getInstance()
          cookieManager.setAcceptCookie(true)
          cookieManager.setAcceptThirdPartyCookies(webView, true)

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
          }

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
              val host = uri.host?.lowercase().orEmpty()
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
                (scheme == "https" || scheme == "http") && (host == "fixfly.in" || host == "www.fixfly.in") -> {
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
                  try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) {}
                  true
                }
                else -> {
                  try { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) {}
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
                val desc = error?.description?.toString()?.takeIf { it.isNotBlank() }
                loadError = desc ?: "Unable to connect to Fixfly Admin server. Check internet connection and tap Retry."
              }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
              super.onPageFinished(view, url)
              canGoBack = view?.canGoBack() == true
              loadProgress = 100
              cookieManager.flush()
            }
          }

          lastLoadedTarget = targetUrl
          loadUrl(appendCacheBuster(targetUrl))
          webViewInstance = this
        }
      },
      update = { wv ->
        canGoBack = wv.canGoBack()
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
