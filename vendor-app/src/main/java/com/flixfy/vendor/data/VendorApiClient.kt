package com.flixfy.vendor.data

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebSettings
import com.flixfy.vendor.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class VendorApiException(
  val statusCode: Int,
  override val message: String
) : Exception(message)

class VendorApiClient private constructor(
  context: Context,
  private val baseUrl: String = BuildConfig.API_BASE_URL.trimEnd('/')
) {
  private val appContext = context.applicationContext
  private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
  private val webTransport = VendorWebTransport(appContext, baseUrl)

  @Volatile
  private var preferWebViewTransport: Boolean = false

  private val browserUserAgent: String by lazy {
    val raw = try {
      WebSettings.getDefaultUserAgent(appContext)
    } catch (_: Exception) {
      "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    }
    raw.replace("; wv", "").replace(Regex("Version/[0-9.]+\\s*"), "")
  }

  private val webViewCookieJar = object : CookieJar {
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
      try {
        val cm = CookieManager.getInstance()
        val urlStr = url.toString()
        for (c in cookies) {
          cm.setCookie(urlStr, c.toString())
        }
        cm.flush()
      } catch (_: Exception) {
      }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
      return try {
        val raw = CookieManager.getInstance().getCookie(url.toString()).orEmpty()
        if (raw.isBlank()) return emptyList()
        raw.split(";").mapNotNull { part ->
          val trimmed = part.trim()
          if (trimmed.isEmpty()) null else Cookie.parse(url, trimmed)
        }
      } catch (_: Exception) {
        emptyList()
      }
    }
  }

  private val client = OkHttpClient.Builder()
    .cookieJar(webViewCookieJar)
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(25, TimeUnit.SECONDS)
    .writeTimeout(25, TimeUnit.SECONDS)
    .build()

  /**
   * Proactively warms up Chromium WebView clearance cookies during Splash Screen
   * so Vercel Security Checkpoint never delays Engineer Sign In.
   */
  suspend fun warmUpConnection() {
    try {
      webTransport.ensureCleared(forceReload = false)
    } catch (_: Exception) {
    }
  }

  suspend fun login(loginId: String, password: String): LoginPayload = withContext(Dispatchers.IO) {
    val body = JSONObject()
      .put("action", "login")
      .put("loginId", loginId.trim())
      .put("password", password)

    val json = executeRequest("POST", "/api/vendor", null, body)
    val token = json.optString("token", "")
    val engObj = json.optJSONObject("engineer")
      ?: throw VendorApiException(500, "Invalid login response from server.")
    if (token.isBlank()) throw VendorApiException(500, "Authentication token missing.")
    LoginPayload(token = token, engineer = parseEngineer(engObj))
  }

  suspend fun logout(token: String?) = withContext(Dispatchers.IO) {
    try {
      val body = JSONObject().put("action", "logout")
      executeRequest("POST", "/api/vendor", token, body)
    } catch (_: Exception) {
      // Always allow local logout even if offline
    }
  }

  suspend fun fetchAlertPing(token: String): VendorAlertSignal? = withContext(Dispatchers.IO) {
    val json = executeRequest("GET", "/api/vendor?view=ping", token, null)
    val sigObj = json.optJSONObject("signal") ?: return@withContext null
    val ver = sigObj.optLong("signalVersion", 0L)
    val ringPending = sigObj.optBoolean("ringPending", false)
    val pendingAcceptCount = sigObj.optInt("pendingAcceptCount", 0)
    if (ver <= 0L && !ringPending) return@withContext null
    VendorAlertSignal(
      engineerId = sigObj.optString("engineerId", ""),
      latestTaskId = sigObj.optString("latestTaskId", ""),
      latestBookingCode = sigObj.optString("latestBookingCode", ""),
      customerName = sigObj.optString("customerName", "Customer"),
      deviceSummary = sigObj.optString("deviceSummary", "Laptop"),
      issueSummary = sigObj.optString("issueSummary", "New repair task assigned"),
      reason = sigObj.optString("reason", "assigned"),
      assignedAt = sigObj.optString("assignedAt", ""),
      signalVersion = ver,
      ringPending = ringPending,
      pendingAcceptCount = pendingAcceptCount
    )
  }

  suspend fun acceptTask(token: String, bookingId: String): VendorTask = withContext(Dispatchers.IO) {
    val body = JSONObject()
      .put("action", "accept_task")
      .put("bookingId", bookingId.trim())
    val json = executeRequest("POST", "/api/vendor", token, body)
    parseTask(json.optJSONObject("task") ?: JSONObject())
  }

  suspend fun fetchDashboard(token: String): DashboardPayload = withContext(Dispatchers.IO) {
    val json = executeRequest("GET", "/api/vendor?view=dashboard", token, null)
    val eng = parseEngineer(json.optJSONObject("engineer") ?: JSONObject())
    val earn = json.optJSONObject("earningsSummary") ?: JSONObject()
    val counts = json.optJSONObject("taskCounts") ?: JSONObject()

    DashboardPayload(
      engineer = eng,
      earningsSummary = EarningsSummary(
        totalBillingAmount = earn.optDouble("totalBillingAmount", 0.0),
        totalEngineerEarning = earn.optDouble("totalEngineerEarning", 0.0),
        completedTasksCount = earn.optInt("completedTasksCount", 0),
        earningPercent = earn.optInt("earningPercent", 50)
      ),
      taskCounts = TaskCounts(
        newTasks = counts.optInt("newTasks", 0),
        completedTasks = counts.optInt("completedTasks", 0),
        rescheduledTasks = counts.optInt("rescheduledTasks", 0),
        cancelledTasks = counts.optInt("cancelledTasks", 0)
      )
    )
  }

  suspend fun fetchTasks(token: String, bucket: TaskBucket): List<VendorTask> = withContext(Dispatchers.IO) {
    val encoded = URLEncoder.encode(bucket.apiKey, "UTF-8")
    val json = executeRequest("GET", "/api/vendor?view=tasks&bucket=$encoded", token, null)
    val arr = json.optJSONArray("tasks") ?: JSONArray()
    buildList {
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        add(parseTask(obj))
      }
    }
  }

  suspend fun fetchTaskDetail(token: String, bookingId: String): VendorTask = withContext(Dispatchers.IO) {
    val encoded = URLEncoder.encode(bookingId, "UTF-8")
    val json = executeRequest("GET", "/api/vendor?view=task&bookingId=$encoded", token, null)
    val taskObj = json.optJSONObject("task")
      ?: throw VendorApiException(404, "Task not found.")
    parseTask(taskObj)
  }

  suspend fun fetchEarnings(token: String): EarningsReport = withContext(Dispatchers.IO) {
    val json = executeRequest("GET", "/api/vendor?view=earnings", token, null)
    val arr = json.optJSONArray("items") ?: JSONArray()
    val items = buildList {
      for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        add(
          EarningItem(
            bookingId = o.optString("bookingId", ""),
            bookingCode = o.optString("bookingCode", ""),
            customerName = o.optString("customerName", "Customer"),
            serviceType = o.optString("serviceType", "Laptop Repair"),
            deviceSummary = o.optString("deviceSummary", "Laptop"),
            issueDescription = o.optString("issueDescription", ""),
            serviceSummary = o.optString("serviceSummary", ""),
            completedAt = o.optString("completedAt", ""),
            serviceCharge = o.optDouble("serviceCharge", 0.0),
            sparePartsCharge = o.optDouble("sparePartsCharge", 0.0),
            finalBillingAmount = o.optDouble("finalBillingAmount", 0.0),
            earningPercent = o.optInt("earningPercent", 50),
            engineerEarning = o.optDouble("engineerEarning", 0.0),
            collectionMode = o.optString("collectionMode", "Payment Pending"),
            paymentStatus = o.optString("paymentStatus", "Pending"),
            resolutionNote = o.optString("resolutionNote", "")
          )
        )
      }
    }
    EarningsReport(
      totalBillingAmount = json.optDouble("totalBillingAmount", 0.0),
      totalEngineerEarning = json.optDouble("totalEngineerEarning", 0.0),
      completedTasksCount = json.optInt("completedTasksCount", items.size),
      earningPercent = json.optInt("earningPercent", 50),
      items = items
    )
  }

  suspend fun completeTask(
    token: String,
    bookingId: String,
    serviceCharge: Double,
    sparePartsCharge: Double,
    workNote: String,
    collectionMode: PaymentCollectionMode
  ): VendorTask = withContext(Dispatchers.IO) {
    val body = JSONObject()
      .put("action", "complete")
      .put("bookingId", bookingId)
      .put("serviceCharge", serviceCharge)
      .put("sparePartsCharge", sparePartsCharge)
      .put("workNote", workNote.trim())
      .put("collectionMode", collectionMode.apiValue)
    val json = executeRequest("POST", "/api/vendor", token, body)
    parseTask(json.optJSONObject("task") ?: JSONObject())
  }

  suspend fun rescheduleTask(
    token: String,
    bookingId: String,
    newDate: String,
    newTime: String,
    note: String
  ): VendorTask = withContext(Dispatchers.IO) {
    val body = JSONObject()
      .put("action", "reschedule")
      .put("bookingId", bookingId)
      .put("newDate", newDate.trim())
      .put("newTime", newTime.trim())
      .put("note", note.trim())
    val json = executeRequest("PATCH", "/api/vendor", token, body)
    parseTask(json.optJSONObject("task") ?: JSONObject())
  }

  suspend fun cancelTask(
    token: String,
    bookingId: String,
    reason: String
  ): VendorTask = withContext(Dispatchers.IO) {
    val body = JSONObject()
      .put("action", "cancel")
      .put("bookingId", bookingId)
      .put("reason", reason.trim())
    val json = executeRequest("PATCH", "/api/vendor", token, body)
    parseTask(json.optJSONObject("task") ?: JSONObject())
  }

  private suspend fun executeRequest(
    method: String,
    path: String,
    token: String?,
    jsonBody: JSONObject?
  ): JSONObject {
    // Once Vercel challenge mode is detected on this domain, use Chromium WebView transport directly
    if (preferWebViewTransport) {
      return executeViaWebTransport(method, path, token, jsonBody)
    }

    val okResult = executeViaOkHttp(method, path, token, jsonBody)
    if (VendorWebTransport.isVercelChallenge(okResult.statusCode, okResult.mitigatedHeader, okResult.body)) {
      preferWebViewTransport = true
      return executeViaWebTransport(method, path, token, jsonBody)
    }

    return parseOrThrow(okResult.statusCode, okResult.body, okResult.mitigatedHeader)
  }

  private fun executeViaOkHttp(
    method: String,
    path: String,
    token: String?,
    jsonBody: JSONObject?
  ): WebTransportResponse {
    val reqBuilder = Request.Builder()
      .url("$baseUrl$path")
      .header("Accept", "application/json")
      .header("Cache-Control", "no-cache")
      .header("User-Agent", browserUserAgent)
      .header("Origin", baseUrl)
      .header("Referer", "$baseUrl/")

    if (!token.isNullOrBlank()) {
      reqBuilder.header("Authorization", "Bearer $token")
    }

    when (method) {
      "GET" -> reqBuilder.get()
      "POST" -> reqBuilder.post((jsonBody?.toString() ?: "{}").toRequestBody(jsonMediaType))
      "PATCH" -> reqBuilder.patch((jsonBody?.toString() ?: "{}").toRequestBody(jsonMediaType))
      else -> throw IllegalArgumentException("Unsupported method $method")
    }

    val response = try {
      client.newCall(reqBuilder.build()).execute()
    } catch (_: IOException) {
      throw VendorApiException(0, "Network error. Please check your internet connection and try again.")
    }

    response.use { res ->
      val raw = res.body?.string().orEmpty()
      val mitigated = res.header("x-vercel-mitigated").orEmpty()
      return WebTransportResponse(
        statusCode = res.code,
        body = raw,
        mitigatedHeader = mitigated
      )
    }
  }

  private suspend fun executeViaWebTransport(
    method: String,
    path: String,
    token: String?,
    jsonBody: JSONObject?
  ): JSONObject {
    val res = webTransport.executeFetch(method, path, token, jsonBody)
    if (res.statusCode <= 0) {
      throw VendorApiException(
        0,
        "Unable to connect to Fixfly server. Please check your internet connection and try again."
      )
    }
    return parseOrThrow(res.statusCode, res.body, res.mitigatedHeader)
  }

  private fun parseOrThrow(
    statusCode: Int,
    raw: String,
    mitigatedHeader: String
  ): JSONObject {
    if (VendorWebTransport.isVercelChallenge(statusCode, mitigatedHeader, raw)) {
      throw VendorApiException(
        statusCode,
        "Security verification is still in progress. Please wait 2 seconds and tap Sign In again."
      )
    }

    val parsed = try {
      if (raw.isNotBlank()) JSONObject(raw) else JSONObject()
    } catch (_: Exception) {
      JSONObject()
    }

    val isSuccessful = statusCode in 200..299
    if (!isSuccessful || parsed.optBoolean("ok", true) == false) {
      val serverError = parsed.optString("error", "").trim()
      val fallbackMsg = when (statusCode) {
        401 -> "Session expired or invalid credentials. Please sign in again."
        403 -> "Access denied. Please sign in again."
        404 -> "Requested record not found."
        else -> "Server request failed ($statusCode). Please try again."
      }
      throw VendorApiException(statusCode, serverError.ifBlank { fallbackMsg })
    }
    return parsed
  }

  private fun parseEngineer(o: JSONObject): EngineerProfile = EngineerProfile(
    id = o.optString("id", ""),
    name = o.optString("name", "Fixfly Engineer"),
    loginId = o.optString("loginId", ""),
    city = o.optString("city", ""),
    specialty = o.optString("specialty", "Laptop & Desktop Repair"),
    active = o.optBoolean("active", true)
  )

  private fun parseTask(o: JSONObject): VendorTask = VendorTask(
    id = o.optString("id", ""),
    bookingCode = o.optString("bookingCode", ""),
    status = o.optString("status", "New"),
    bucket = o.optString("bucket", "new"),
    customerName = o.optString("customerName", "Customer"),
    serviceType = o.optString("serviceType", "Doorstep Laptop Repair"),
    deviceCategory = o.optString("deviceCategory", "Laptop"),
    deviceModel = o.optString("deviceModel", ""),
    deviceSummary = o.optString("deviceSummary", "Laptop"),
    issueDescription = o.optString("issueDescription", "General service / inspection"),
    serviceDetails = o.optString("serviceDetails", ""),
    customerAddress = o.optString("customerAddress", ""),
    visitDate = o.optString("visitDate", ""),
    visitDateLabel = o.optString("visitDateLabel", "Flexible"),
    visitTime = o.optString("visitTime", ""),
    adminAssignmentNote = o.optString("adminAssignmentNote", ""),
    cancellationReason = o.optString("cancellationReason", ""),
    resolutionNote = o.optString("resolutionNote", ""),
    reopenCount = o.optInt("reopenCount", 0),
    createdAt = o.optString("createdAt", ""),
    updatedAt = o.optString("updatedAt", ""),
    completedAt = o.optString("completedAt", ""),
    cancelledAt = o.optString("cancelledAt", ""),
    vendorAcceptedAt = o.optString("vendorAcceptedAt", ""),
    needsAcceptance = o.optBoolean("needsAcceptance", false),
    serviceCharge = if (o.has("serviceCharge") && !o.isNull("serviceCharge")) o.optDouble("serviceCharge", 0.0) else null,
    sparePartsCharge = if (o.has("sparePartsCharge") && !o.isNull("sparePartsCharge")) o.optDouble("sparePartsCharge", 0.0) else null,
    finalBillingAmount = if (o.has("finalBillingAmount") && !o.isNull("finalBillingAmount")) o.optDouble("finalBillingAmount", 0.0) else null,
    earningPercent = if (o.has("earningPercent") && !o.isNull("earningPercent")) o.optInt("earningPercent", 50) else null,
    engineerEarning = if (o.has("engineerEarning") && !o.isNull("engineerEarning")) o.optDouble("engineerEarning", 0.0) else null,
    collectionMode = o.optString("collectionMode", "").takeIf { it.isNotBlank() },
    paymentStatus = o.optString("paymentStatus", "").takeIf { it.isNotBlank() }
  )

  companion object {
    @Volatile
    private var INSTANCE: VendorApiClient? = null

    fun getInstance(context: Context): VendorApiClient {
      return INSTANCE ?: synchronized(this) {
        INSTANCE ?: VendorApiClient(context.applicationContext).also { INSTANCE = it }
      }
    }
  }
}
