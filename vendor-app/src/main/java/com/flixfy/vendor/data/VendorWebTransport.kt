package com.flixfy.vendor.data

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal data class WebTransportResponse(
  val statusCode: Int,
  val body: String,
  val mitigatedHeader: String = "",
  val networkError: String = ""
)

/**
 * Headless Chromium WebView transport for Fixfly Vendor.
 *
 * Solves Vercel Security Checkpoint / Bot Protection challenges natively using
 * Android's Chromium engine and executes same-origin fetch() calls against
 * https://fixfly.in so TLS fingerprint, User-Agent, and _vcrcs clearance cookies
 * always match a real Android browser session.
 */
internal class VendorWebTransport(
  context: Context,
  private val baseUrl: String
) {
  private val appContext = context.applicationContext
  private val warmUpMutex = Mutex()
  private val pendingRequests = ConcurrentHashMap<String, CompletableDeferred<WebTransportResponse>>()

  @Volatile
  private var webView: WebView? = null

  @Volatile
  private var lastClearedAtMs: Long = 0L

  @Volatile
  private var lastLoadFailed: Boolean = false

  private val clearanceTtlMs = 20L * 60L * 1000L // 20 minutes

  private inner class JsBridge {
    @JavascriptInterface
    fun onFetchResult(requestId: String, statusCode: Int, body: String, extra: String) {
      val deferred = pendingRequests.remove(requestId) ?: return
      val isNetErr = statusCode <= 0
      deferred.complete(
        WebTransportResponse(
          statusCode = statusCode,
          body = body,
          mitigatedHeader = if (isNetErr) "" else extra,
          networkError = if (isNetErr) extra else ""
        )
      )
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private suspend fun getOrCreateWebView(): WebView = withContext(Dispatchers.Main) {
    webView?.let { return@withContext it }

    val cm = CookieManager.getInstance()
    cm.setAcceptCookie(true)

    val wv = WebView(appContext).apply {
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      settings.databaseEnabled = true
      settings.cacheMode = WebSettings.LOAD_DEFAULT
      settings.loadsImagesAutomatically = false
      settings.blockNetworkImage = true
      settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      val defaultUa = settings.userAgentString ?: ""
      if (defaultUa.isNotBlank()) {
        settings.userAgentString = defaultUa.replace("; wv", "").replace(Regex("Version/[0-9.]+\\s*"), "")
      }
      addJavascriptInterface(JsBridge(), "FixflyVendorBridge")
      webViewClient = object : WebViewClient() {
        override fun onReceivedError(
          view: WebView?,
          request: WebResourceRequest?,
          error: WebResourceError?
        ) {
          if (request?.isForMainFrame == true) {
            lastLoadFailed = true
          }
        }
      }
    }
    cm.setAcceptThirdPartyCookies(wv, true)
    webView = wv
    wv
  }

  suspend fun ensureCleared(forceReload: Boolean = false): Boolean = warmUpMutex.withLock {
    val now = System.currentTimeMillis()
    if (!forceReload && lastClearedAtMs > 0L && (now - lastClearedAtMs) < clearanceTtlMs && webView != null) {
      return@withLock true
    }

    val wv = getOrCreateWebView()
    lastLoadFailed = false

    withContext(Dispatchers.Main) {
      wv.loadUrl("$baseUrl/vendor")
    }

    // Wait up to 16 seconds for Vercel's JS challenge (if active) to solve & reload onto fixfly.in
    val deadline = System.currentTimeMillis() + 16_000L
    while (System.currentTimeMillis() < deadline) {
      delay(400L)
      val state = inspectPageState(wv)
      if (state == PageProbeState.CLEARED) {
        withContext(Dispatchers.Main) {
          try {
            CookieManager.getInstance().flush()
          } catch (_: Exception) {
          }
        }
        lastClearedAtMs = System.currentTimeMillis()
        return@withLock true
      }
      if (lastLoadFailed && state == PageProbeState.UNKNOWN) {
        // Give one brief moment in case of redirect retry, then bail
        delay(500L)
        if (lastLoadFailed) return@withLock false
      }
    }

    // Even if timeout reached, flush any cookies obtained so far and check once more
    withContext(Dispatchers.Main) {
      try {
        CookieManager.getInstance().flush()
      } catch (_: Exception) {
      }
    }
    val finalState = inspectPageState(wv)
    if (finalState == PageProbeState.CLEARED) {
      lastClearedAtMs = System.currentTimeMillis()
      return@withLock true
    }
    false
  }

  suspend fun executeFetch(
    method: String,
    path: String,
    token: String?,
    jsonBody: JSONObject?
  ): WebTransportResponse {
    ensureCleared(forceReload = false)
    var response = runFetchOnce(method, path, token, jsonBody)

    // If clearance cookie expired mid-session, force-refresh checkpoint and retry once
    if (isVercelChallenge(response.statusCode, response.mitigatedHeader, response.body)) {
      lastClearedAtMs = 0L
      ensureCleared(forceReload = true)
      response = runFetchOnce(method, path, token, jsonBody)
    }

    return response
  }

  private suspend fun runFetchOnce(
    method: String,
    path: String,
    token: String?,
    jsonBody: JSONObject?
  ): WebTransportResponse {
    val wv = getOrCreateWebView()
    val reqId = UUID.randomUUID().toString()
    val deferred = CompletableDeferred<WebTransportResponse>()
    pendingRequests[reqId] = deferred

    val fullUrl = if (path.startsWith("http://") || path.startsWith("https://")) {
      path
    } else {
      "$baseUrl$path"
    }

    val headersObj = JSONObject()
      .put("Accept", "application/json")
      .put("Cache-Control", "no-cache")
    if (!token.isNullOrBlank()) {
      headersObj.put("Authorization", "Bearer $token")
    }
    val bodyStr: String? = if (method == "POST" || method == "PATCH" || method == "PUT") {
      headersObj.put("Content-Type", "application/json; charset=utf-8")
      jsonBody?.toString() ?: "{}"
    } else {
      null
    }

    val payload = JSONObject()
      .put("reqId", reqId)
      .put("url", fullUrl)
      .put("method", method)
      .put("headers", headersObj)
      .put("body", bodyStr ?: JSONObject.NULL)

    val js = """
      (function(cfg) {
        try {
          var opts = {
            method: cfg.method,
            credentials: 'include',
            cache: 'no-store',
            headers: cfg.headers || {}
          };
          if (cfg.body !== null && cfg.body !== undefined) {
            opts.body = cfg.body;
          }
          fetch(cfg.url, opts)
            .then(function(res) {
              var mitigated = '';
              try { mitigated = res.headers.get('x-vercel-mitigated') || ''; } catch (e) {}
              return res.text().then(function(txt) {
                window.FixflyVendorBridge.onFetchResult(cfg.reqId, res.status, txt || '', mitigated);
              });
            })
            .catch(function(err) {
              window.FixflyVendorBridge.onFetchResult(cfg.reqId, 0, '', String(err && err.message ? err.message : err));
            });
        } catch (err) {
          window.FixflyVendorBridge.onFetchResult(cfg.reqId, 0, '', String(err && err.message ? err.message : err));
        }
      })($payload);
    """.trimIndent()

    withContext(Dispatchers.Main) {
      wv.evaluateJavascript(js, null)
    }

    return try {
      withTimeout(25_000L) {
        deferred.await()
      }
    } catch (_: Exception) {
      pendingRequests.remove(reqId)
      WebTransportResponse(
        statusCode = 0,
        body = "",
        networkError = "Request timed out while contacting Fixfly server."
      )
    }
  }

  private enum class PageProbeState {
    CLEARED,
    CHALLENGE,
    UNKNOWN
  }

  private suspend fun inspectPageState(wv: WebView): PageProbeState {
    val deferred = CompletableDeferred<String>()
    withContext(Dispatchers.Main) {
      wv.evaluateJavascript(
        """
        (function() {
          try {
            var href = String(window.location.href || '');
            var title = String(document.title || '').toLowerCase();
            var ready = String(document.readyState || '');
            var text = String((document.body && document.body.innerText) || '').slice(0, 600).toLowerCase();
            var isChallenge = title.indexOf('security checkpoint') !== -1 ||
              title.indexOf('just a moment') !== -1 ||
              title.indexOf('attention required') !== -1 ||
              text.indexOf('vercel security checkpoint') !== -1 ||
              text.indexOf('verifying your browser') !== -1 ||
              text.indexOf('enable javascript to continue') !== -1 ||
              href.indexOf('vercel/security') !== -1;
            if (isChallenge) return 'CHALLENGE';
            if (href.indexOf('fixfly.in') !== -1 && (ready === 'interactive' || ready === 'complete') && title.length > 0) {
              return 'CLEARED';
            }
            return 'UNKNOWN';
          } catch (e) {
            return 'UNKNOWN';
          }
        })();
        """.trimIndent()
      ) { raw ->
        deferred.complete(raw.orEmpty().trim('"'))
      }
    }

    return when (deferred.await()) {
      "CLEARED" -> PageProbeState.CLEARED
      "CHALLENGE" -> PageProbeState.CHALLENGE
      else -> PageProbeState.UNKNOWN
    }
  }

  companion object {
    fun isVercelChallenge(statusCode: Int, mitigatedHeader: String?, body: String?): Boolean {
      val mitigated = mitigatedHeader.orEmpty().lowercase()
      if (mitigated.contains("challenge") || mitigated.contains("deny")) return true
      val text = body.orEmpty()
      val lower = text.lowercase()
      if (lower.contains("\"code\":\"challenge\"") || lower.contains("\"code\": \"challenge\"")) return true
      if (lower.contains("this request requires a challenge to be completed")) return true
      if (lower.contains("vercel security checkpoint")) return true
      if (lower.contains("x-vercel-challenge") || lower.contains("_vcrcs")) return true
      if ((statusCode == 403 || statusCode == 429) && lower.contains("<html")) return true
      return false
    }
  }
}
