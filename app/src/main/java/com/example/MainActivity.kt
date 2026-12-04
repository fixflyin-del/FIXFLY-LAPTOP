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
import com.example.ui.theme.MyApplicationTheme

class MainActivity : ComponentActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent {
      MyApplicationTheme {
        Surface(
          modifier = Modifier.fillMaxSize(),
          color = MaterialTheme.colorScheme.background
        ) {
          Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
            FixflyWebViewContainer()
          }
        }
      }
    }
  }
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
fun FixflyWebViewContainer(modifier: Modifier = Modifier) {
  var webViewInstance by remember { mutableStateOf<WebView?>(null) }
  var canGoBack by remember { mutableStateOf(false) }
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

  BackHandler(enabled = canGoBack) {
    webViewInstance?.let { wv ->
      if (wv.canGoBack()) {
        wv.goBack()
      }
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
          cacheMode = WebSettings.LOAD_DEFAULT
          allowFileAccessFromFileURLs = true
          allowUniversalAccessFromFileURLs = true
          mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
          setGeolocationEnabled(true)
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
              pendingFileCallback?.onReceiveValue(null)
              pendingFileCallback = null
              false
            }
          }
        }

        webViewClient = object : WebViewClient() {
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
              url.startsWith("https://fixfly.in") -> false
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
            if (request?.isForMainFrame == true && failingUrl?.startsWith("https://fixfly.in") == true) {
              view?.loadUrl("file:///android_asset/index.html")
            }
          }

          override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            canGoBack = view?.canGoBack() == true
          }
        }

        // Load live website so any changes in Admin Panel reflect in the Android App in real-time
        loadUrl("https://fixfly.in")
        webViewInstance = this
      }
    },
    update = { wv ->
      canGoBack = wv.canGoBack()
    }
  )
}
