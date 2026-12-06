package com.example

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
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
import android.webkit.WebResourceResponse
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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.ui.theme.MyApplicationTheme

class MainActivity : ComponentActivity() {

  private lateinit var firebaseRepository: FixflyFirebaseRepository
  private val launchTargetUrl = mutableStateOf(
    if (BuildConfig.DEBUG) "$LOCAL_APP_ORIGIN/admin.html" else "$LOCAL_APP_ORIGIN/"
  )

  private fun resolveLaunchUrl(intent: Intent?): String {
    val compName = intent?.component?.className.orEmpty()
    if (compName.endsWith("AdminLauncherActivity")) {
      return "$LOCAL_APP_ORIGIN/admin.html"
    }
    val dataUri = intent?.data
    if (dataUri != null && (dataUri.host.equals("fixfly.in", ignoreCase = true) || dataUri.host.equals("www.fixfly.in", ignoreCase = true))) {
      val path = dataUri.encodedPath.orEmpty()
      val query = dataUri.encodedQuery?.let { "?$it" }.orEmpty()
      return when {
        path.startsWith("/admin", ignoreCase = true) -> "$LOCAL_APP_ORIGIN/admin.html$query"
        path.startsWith("/t/", ignoreCase = true) -> {
          val trackCode = path.removePrefix("/t/").removePrefix("/T/").trim('/')
          if (trackCode.isNotBlank()) {
            "$LOCAL_APP_ORIGIN/my-bookings?track=$trackCode#my-bookings"
          } else {
            "$LOCAL_APP_ORIGIN/my-bookings#my-bookings"
          }
        }
        path.isNotBlank() -> "$LOCAL_APP_ORIGIN$path$query"
        else -> "$LOCAL_APP_ORIGIN/"
      }
    }
    return if (BuildConfig.DEBUG) "$LOCAL_APP_ORIGIN/admin.html" else "$LOCAL_APP_ORIGIN/"
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    firebaseRepository = FixflyFirebaseRepository(applicationContext)
    firebaseRepository.isInitialized
    launchTargetUrl.value = resolveLaunchUrl(intent)
    enableEdgeToEdge()
    setContent {
      MyApplicationTheme {
        Surface(
          modifier = Modifier.fillMaxSize(),
          color = MaterialTheme.colorScheme.background
        ) {
          Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
            FixflyWebViewContainer(targetUrl = launchTargetUrl.value)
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

private fun guessMimeType(path: String): String {
  val lower = path.lowercase()
  return when {
    lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
    lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
    lower.endsWith(".css") -> "text/css"
    lower.endsWith(".json") -> "application/json"
    lower.endsWith(".png") -> "image/png"
    lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
    lower.endsWith(".webp") -> "image/webp"
    lower.endsWith(".svg") -> "image/svg+xml"
    lower.endsWith(".ico") -> "image/x-icon"
    lower.endsWith(".woff2") -> "font/woff2"
    lower.endsWith(".xml") -> "application/xml"
    lower.endsWith(".txt") -> "text/plain"
    else -> "application/octet-stream"
  }
}

private fun openLocalAssetResponse(context: Context, assetPath: String): WebResourceResponse? {
  return try {
    val stream = context.assets.open(assetPath)
    val mime = guessMimeType(assetPath)
    val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "application/xml") "UTF-8" else null
    val headers = mapOf(
      "Cache-Control" to "no-cache, no-store, must-revalidate",
      "Pragma" to "no-cache",
      "Expires" to "0"
    )
    WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
  } catch (e: Exception) {
    null
  }
}

// Serves the freshly bundled local web assets (index.html, admin.html, fixfly-app.js, fixfly-admin.js,
// data JSON files, logos, etc.) directly under the https://fixfly.in origin so Live Preview & Android APK
// ALWAYS reflect the latest local code changes immediately while keeping /api requests on live HTTPS origin.
private const val LOCAL_APP_ORIGIN = "https://appassets.androidplatform.net"

private fun interceptFixflyLocalAsset(context: Context, request: WebResourceRequest?): WebResourceResponse? {
  val uri = request?.url ?: return null
  val host = uri.host?.lowercase() ?: return null
  if (host != "appassets.androidplatform.net" && host != "fixfly.in" && host != "www.fixfly.in") return null

  val rawPath = uri.path ?: "/"
  // Let all dynamic backend API calls pass straight through to the server
  if (rawPath.startsWith("/api/")) return null

  val cleanPath = rawPath.trimStart('/').trimEnd('/')

  // Route /admin and /admin-portal directly to bundled admin.html
  if (cleanPath == "admin" || cleanPath == "admin.html" || cleanPath == "admin-portal" || cleanPath.startsWith("admin/") || cleanPath.startsWith("admin-portal/")) {
    return openLocalAssetResponse(context, "admin.html")
  }

  // Root route -> bundled index.html
  if (cleanPath.isEmpty() || cleanPath == "index.html") {
    return openLocalAssetResponse(context, "index.html")
  }

  // Try direct asset path (e.g., fixfly-app.js, fixfly-admin.js, fixfly-logo.png, data/services.json)
  openLocalAssetResponse(context, cleanPath)?.let { return it }

  // Map /assets/* -> public/assets/*
  if (cleanPath.startsWith("assets/")) {
    openLocalAssetResponse(context, "public/$cleanPath")?.let { return it }
  }

  // Client-side SPA routes without file extension (e.g., /my-bookings, /services, /products, /support)
  if (!cleanPath.contains(".")) {
    return openLocalAssetResponse(context, "index.html")
  }

  return null
}

private fun enqueueAuthenticatedDownload(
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
      val request = DownloadManager.Request(uri).apply {
        setMimeType(resolvedMime)
        setTitle(fileName)
        setDescription("Downloading from Fixfly")
        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
        val cookies = CookieManager.getInstance().getCookie(safeUrl)
        if (!cookies.isNullOrBlank()) {
          addRequestHeader("Cookie", cookies)
        }
        if (!userAgent.isNullOrBlank()) {
          addRequestHeader("User-Agent", userAgent)
        }
      }
      dm.enqueue(request)
      Toast.makeText(context, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
      return
    }
  } catch (e: Exception) {
    e.printStackTrace()
  }

  // Fallback to external browser/PDF viewer (works seamlessly via short-lived signed `dl` token)
  try {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl))
    context.startActivity(intent)
  } catch (e: Exception) {
    e.printStackTrace()
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun FixflyWebViewContainer(
  targetUrl: String = "$LOCAL_APP_ORIGIN/",
  modifier: Modifier = Modifier
) {
  var webViewInstance by remember { mutableStateOf<WebView?>(null) }
  var canGoBack by remember { mutableStateOf(false) }
  var activePreviewMode by remember(targetUrl) {
    mutableStateOf(if (targetUrl.contains("/admin")) "admin" else "customer")
  }
  var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

  // Zero-permission Android Photo Picker: single image & multi-image (up to 2 images for warranty claims & reschedules)
  val singlePhotoPickerLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickVisualMedia()
  ) { uri: Uri? ->
    pendingFileCallback?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    pendingFileCallback = null
  }

  val multiPhotoPickerLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.PickMultipleVisualMedia(2)
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(
      if (uris.isNotEmpty()) uris.take(2).toTypedArray() else null
    )
    pendingFileCallback = null
  }

  val fallbackDocPickerLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.OpenMultipleDocuments()
  ) { uris: List<Uri> ->
    pendingFileCallback?.onReceiveValue(
      if (uris.isNotEmpty()) uris.take(2).toTypedArray() else null
    )
    pendingFileCallback = null
  }

  LaunchedEffect(targetUrl, webViewInstance) {
    val wv = webViewInstance ?: return@LaunchedEffect
    if (wv.url != targetUrl) {
      wv.loadUrl(targetUrl)
    }
  }

  BackHandler(enabled = canGoBack) {
    webViewInstance?.let { wv ->
      if (wv.canGoBack()) {
        wv.goBack()
      }
    }
  }

  Column(modifier = modifier.fillMaxSize()) {
    // In Debug/Preview builds (AI Studio Live Preview), allow 1-tap switching between Customer App and No-Password Admin Panel
    if (BuildConfig.DEBUG) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .background(Color(0xFF0B192C))
          .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
      ) {
        Button(
          onClick = {
            activePreviewMode = "customer"
            webViewInstance?.loadUrl("$LOCAL_APP_ORIGIN/")
          },
          modifier = Modifier
            .weight(1f)
            .height(36.dp)
            .testTag("preview_customer_btn"),
          shape = RoundedCornerShape(10.dp),
          contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
          colors = ButtonDefaults.buttonColors(
            containerColor = if (activePreviewMode == "customer") Color(0xFF0879D1) else Color(0xFF1A2F4B),
            contentColor = Color.White
          )
        ) {
          Text("Customer Website", fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }

        Button(
          onClick = {
            activePreviewMode = "admin"
            webViewInstance?.loadUrl("$LOCAL_APP_ORIGIN/admin.html")
          },
          modifier = Modifier
            .weight(1f)
            .height(36.dp)
            .testTag("preview_admin_btn"),
          shape = RoundedCornerShape(10.dp),
          contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
          colors = ButtonDefaults.buttonColors(
            containerColor = if (activePreviewMode == "admin") Color(0xFF0879D1) else Color(0xFF1A2F4B),
            contentColor = Color.White
          )
        ) {
          Text("Admin Panel", fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
      }
    }

    AndroidView(
      modifier = Modifier.weight(1f).fillMaxWidth(),
      factory = { context ->
        WebView(context).apply {
          layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
          )

          val webView = this
          clearCache(true)
          CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
          }

          settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            allowFileAccessFromFileURLs = true
            allowUniversalAccessFromFileURLs = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            setGeolocationEnabled(true)
            javaScriptCanOpenWindowsAutomatically = true
            // Allow Firebase Google Auth OAuth flow cleanly inside Android WebView
            val defaultUa = userAgentString ?: ""
            if (defaultUa.contains("; wv")) {
              userAgentString = defaultUa.replace("; wv", "").replace(Regex("Version/[0-9.]+\\s*"), "")
            }
          }

          setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (!url.isNullOrBlank()) {
              enqueueAuthenticatedDownload(context, url, userAgent, contentDisposition, mimeType)
            }
          }

          webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
              origin: String?,
              callback: android.webkit.GeolocationPermissions.Callback?
            ) {
              callback?.invoke(origin, true, false)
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
                if (allowMultiple) {
                  multiPhotoPickerLauncher.launch(request)
                } else {
                  singlePhotoPickerLauncher.launch(request)
                }
                true
              } catch (e: Exception) {
                try {
                  fallbackDocPickerLauncher.launch(arrayOf("image/*"))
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
            override fun shouldInterceptRequest(
              view: WebView?,
              request: WebResourceRequest?
            ): WebResourceResponse? {
              interceptFixflyLocalAsset(context, request)?.let { return it }
              return super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(
              view: WebView?,
              request: WebResourceRequest?
            ): Boolean {
              val url = request?.url?.toString() ?: return false

              // Route authenticated PDF invoice links directly to DownloadManager / viewer
              if (url.contains("/api/invoices", ignoreCase = true) && url.contains("format=pdf", ignoreCase = true)) {
                enqueueAuthenticatedDownload(
                  context = context,
                  url = url,
                  userAgent = view?.settings?.userAgentString,
                  contentDisposition = null,
                  mimeType = "application/pdf"
                )
                return true
              }

              // Route phone calls, WhatsApp, mailto, and external web links to Android system intents
              return when {
                url.startsWith("tel:") -> {
                  try {
                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse(url)))
                  } catch (e: Exception) {
                    e.printStackTrace()
                  }
                  true
                }
                url.startsWith("mailto:") -> {
                  try {
                    context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse(url)))
                  } catch (e: Exception) {
                    e.printStackTrace()
                  }
                  true
                }
                url.startsWith("https://wa.me/") || url.startsWith("whatsapp:") -> {
                  try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                  } catch (e: Exception) {
                    e.printStackTrace()
                  }
                  true
                }
                url.startsWith("https://res.cloudinary.com/") ||
                url.startsWith("https://maps.app.goo.gl/") ||
                url.startsWith("https://www.google.com/maps") ||
                url.startsWith("https://www.amazon.in/") ||
                url.startsWith("https://www.facebook.com/") ||
                url.startsWith("https://www.instagram.com/") ||
                url.startsWith("https://x.com/") -> {
                  try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                  } catch (e: Exception) {
                    e.printStackTrace()
                  }
                  true
                }
                url.startsWith(LOCAL_APP_ORIGIN) || url.startsWith("https://fixfly.in") || url.startsWith("https://www.fixfly.in") -> {
                  if (url.contains("/admin")) activePreviewMode = "admin"
                  else activePreviewMode = "customer"
                  false
                }
                url.startsWith("https://accounts.google.com") ||
                url.contains(".firebaseapp.com/__/auth") ||
                url.startsWith("https://apis.google.com") -> false
                url.startsWith("file:///android_asset/") -> false
                else -> false
              }
            }

            override fun onReceivedError(
              view: WebView?,
              request: WebResourceRequest?,
              error: WebResourceError?
            ) {
              super.onReceivedError(view, request, error)
              val failingUrl = request?.url?.toString()
              if (request?.isForMainFrame == true && (failingUrl?.startsWith(LOCAL_APP_ORIGIN) == true || failingUrl?.startsWith("https://fixfly.in") == true)) {
                val fallback = if (failingUrl.contains("/admin")) "file:///android_asset/admin.html" else "file:///android_asset/index.html"
                view?.loadUrl(fallback)
              }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
              super.onPageFinished(view, url)
              canGoBack = view?.canGoBack() == true
              if (url != null) {
                activePreviewMode = if (url.contains("/admin")) "admin" else "customer"
              }
            }
          }

          loadUrl(targetUrl)
          webViewInstance = this
        }
      },
      update = { wv ->
        canGoBack = wv.canGoBack()
      }
    )
  }
}
