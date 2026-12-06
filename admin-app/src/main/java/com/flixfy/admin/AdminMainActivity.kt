package com.flixfy.admin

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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

/**
 * Fixfly Admin App — Dedicated Standalone Admin Mobile Application (completely separate from Fixfly User App).
 * Manual refresh only — zero background auto-polling to keep Firebase Firestore read quota clean.
 */
class AdminMainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent {
      MaterialTheme {
        Surface(
          modifier = Modifier.fillMaxSize(),
          color = MaterialTheme.colorScheme.background
        ) {
          Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
            FixflyAdminWebViewContainer()
          }
        }
      }
    }
  }
}

private const val LOCAL_ADMIN_ORIGIN = "https://appassets.androidplatform.net"

private fun guessAdminMimeType(path: String): String {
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
    else -> "application/octet-stream"
  }
}

private fun openLocalAdminAsset(context: Context, assetPath: String): WebResourceResponse? {
  return try {
    val stream = context.assets.open(assetPath)
    val mime = guessAdminMimeType(assetPath)
    val encoding = if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json") "UTF-8" else null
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

private fun interceptAdminAsset(context: Context, request: WebResourceRequest?): WebResourceResponse? {
  val uri = request?.url ?: return null
  val host = uri.host?.lowercase() ?: return null
  if (host != "appassets.androidplatform.net" && host != "fixfly.in" && host != "www.fixfly.in") return null

  val rawPath = uri.path ?: "/admin.html"
  if (rawPath.startsWith("/api/")) return null

  val cleanPath = rawPath.trimStart('/').trimEnd('/')
  if (cleanPath.isEmpty() || cleanPath == "admin" || cleanPath == "admin.html" || cleanPath == "admin-portal" || cleanPath.startsWith("admin/")) {
    return openLocalAdminAsset(context, "admin.html")
  }

  openLocalAdminAsset(context, cleanPath)?.let { return it }
  return null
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
fun FixflyAdminWebViewContainer(modifier: Modifier = Modifier) {
  var webViewInstance by remember { mutableStateOf<WebView?>(null) }
  var canGoBack by remember { mutableStateOf(false) }
  var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }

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

  BackHandler(enabled = canGoBack) {
    webViewInstance?.let { wv ->
      if (wv.canGoBack()) wv.goBack()
    }
  }

  AndroidView(
    modifier = modifier.fillMaxSize(),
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
          mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
          javaScriptCanOpenWindowsAutomatically = true
        }

        setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
          if (!url.isNullOrBlank()) {
            enqueueAdminDownload(context, url, userAgent, contentDisposition, mimeType)
          }
        }

        webChromeClient = object : WebChromeClient() {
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
          override fun shouldInterceptRequest(
            view: WebView?,
            request: WebResourceRequest?
          ): WebResourceResponse? {
            interceptAdminAsset(context, request)?.let { return it }
            return super.shouldInterceptRequest(view, request)
          }

          override fun shouldOverrideUrlLoading(
            view: WebView?,
            request: WebResourceRequest?
          ): Boolean {
            val url = request?.url?.toString() ?: return false

            if (url.contains("/api/invoices", ignoreCase = true) && url.contains("format=pdf", ignoreCase = true)) {
              enqueueAdminDownload(context, url, view?.settings?.userAgentString, null, "application/pdf")
              return true
            }

            return when {
              url.startsWith("tel:") -> {
                try { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse(url))) } catch (_: Exception) {}
                true
              }
              url.startsWith("mailto:") -> {
                try { context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse(url))) } catch (_: Exception) {}
                true
              }
              url.startsWith("https://wa.me/") || url.startsWith("whatsapp:") -> {
                try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
                true
              }
              url == "$LOCAL_ADMIN_ORIGIN/" || url == "https://fixfly.in/" || url == "https://www.fixfly.in/" -> {
                try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://fixfly.in/"))) } catch (_: Exception) {}
                true
              }
              url.startsWith("https://res.cloudinary.com/") -> {
                try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
                true
              }
              else -> false
            }
          }

          override fun onReceivedError(
            view: WebView?,
            request: WebResourceRequest?,
            error: WebResourceError?
          ) {
            super.onReceivedError(view, request, error)
            if (request?.isForMainFrame == true) {
              view?.loadUrl("file:///android_asset/admin.html")
            }
          }

          override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            canGoBack = view?.canGoBack() == true
          }
        }

        loadUrl("$LOCAL_ADMIN_ORIGIN/admin.html")
        webViewInstance = this
      }
    },
    update = { wv ->
      canGoBack = wv.canGoBack()
    }
  )
}
