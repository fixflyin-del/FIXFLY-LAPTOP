package com.flixfy.vendor.ui.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.flixfy.vendor.alert.VendorAlertMonitorService
import com.flixfy.vendor.alert.VendorRingManager
import com.flixfy.vendor.data.DashboardPayload
import com.flixfy.vendor.data.EarningItem
import com.flixfy.vendor.data.EarningsReport
import com.flixfy.vendor.data.EarningsSummary
import com.flixfy.vendor.data.EngineerProfile
import com.flixfy.vendor.data.PaymentCollectionMode
import com.flixfy.vendor.data.TaskBucket
import com.flixfy.vendor.data.TaskCounts
import com.flixfy.vendor.data.VendorAlertSignal
import com.flixfy.vendor.data.VendorApiClient
import com.flixfy.vendor.data.VendorApiException
import com.flixfy.vendor.data.VendorSessionStore
import com.flixfy.vendor.data.VendorTask
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

sealed interface VendorScreen {
  data object Login : VendorScreen
  data object Dashboard : VendorScreen
  data object Earnings : VendorScreen
  data class TaskList(val bucket: TaskBucket) : VendorScreen
  data class TaskDetail(val bookingId: String, val returnBucket: TaskBucket) : VendorScreen
}

data class VendorUiState(
  val showSplash: Boolean = true,
  val isBootstrapping: Boolean = true,
  val screen: VendorScreen = VendorScreen.Login,
  val savedLoginId: String = "",
  val engineer: EngineerProfile? = null,
  val earningsSummary: EarningsSummary = EarningsSummary(),
  val taskCounts: TaskCounts = TaskCounts(),
  val currentTasks: List<VendorTask> = emptyList(),
  val selectedTask: VendorTask? = null,
  val earningsReport: EarningsReport = EarningsReport(),
  val selectedEarningItem: EarningItem? = null,
  val isLoading: Boolean = false,
  val isSubmitting: Boolean = false,
  val errorMessage: String? = null,
  val snackbarMessage: String? = null
)

class VendorViewModel(application: Application) : AndroidViewModel(application) {
  private val appContext = application.applicationContext
  private val sessionStore = VendorSessionStore(appContext)
  private val apiClient = VendorApiClient.getInstance(appContext)

  private var authToken: String? = null
  private var pendingAlertTaskId: String? = null
  private var pendingOpenNewTasks: Boolean = false

  private val _uiState = MutableStateFlow(VendorUiState())
  val uiState: StateFlow<VendorUiState> = _uiState.asStateFlow()

  val activeRingingAlert: StateFlow<VendorAlertSignal?> = VendorRingManager.activeAlert
  val isRinging: StateFlow<Boolean> = VendorRingManager.isRinging
  val isBackgroundMonitorActive: StateFlow<Boolean> = VendorAlertMonitorService.isRunning

  init {
    // Proactively clear any Vercel Security Checkpoint during splash screen
    viewModelScope.launch {
      apiClient.warmUpConnection()
    }
    // Auto-refresh dashboard counts whenever a new background task assignment arrives
    viewModelScope.launch {
      var lastSeenVersion = 0L
      VendorRingManager.activeAlert.collectLatest { alert ->
        if (alert != null && alert.signalVersion > 0L && alert.signalVersion != lastSeenVersion) {
          lastSeenVersion = alert.signalVersion
          if (!authToken.isNullOrBlank()) {
            refreshDashboardSilently()
          }
        }
      }
    }
    bootstrapSession()
  }

  private fun bootstrapSession() {
    viewModelScope.launch {
      val lastLoginId = sessionStore.getLastLoginId()
      val storedToken = sessionStore.getToken()
      _uiState.update { it.copy(savedLoginId = lastLoginId) }

      if (storedToken.isNullOrBlank()) {
        _uiState.update {
          it.copy(
            isBootstrapping = false,
            screen = VendorScreen.Login
          )
        }
        return@launch
      }

      authToken = storedToken
      VendorAlertMonitorService.start(appContext)

      try {
        val dashboard = apiClient.fetchDashboard(storedToken)
        applyDashboard(dashboard)
        _uiState.update {
          it.copy(
            isBootstrapping = false,
            screen = VendorScreen.Dashboard,
            errorMessage = null
          )
        }
        consumePendingAlertNavigation()
      } catch (e: VendorApiException) {
        if (e.statusCode == 401) {
          VendorAlertMonitorService.stop(appContext)
          sessionStore.clearSession()
          authToken = null
          _uiState.update {
            it.copy(
              isBootstrapping = false,
              screen = VendorScreen.Login,
              engineer = null
            )
          }
        } else {
          _uiState.update {
            it.copy(
              isBootstrapping = false,
              screen = VendorScreen.Dashboard,
              errorMessage = e.message
            )
          }
        }
      }
    }
  }

  fun handleNotificationLaunch(silenceRing: Boolean, taskId: String?, openNewTasks: Boolean) {
    if (silenceRing) {
      VendorRingManager.stopRinging(appContext, clearAlertBanner = true)
    }
    if (!taskId.isNullOrBlank() || openNewTasks) {
      pendingAlertTaskId = taskId?.takeIf { it.isNotBlank() }
      pendingOpenNewTasks = openNewTasks
      if (!authToken.isNullOrBlank() && !_uiState.value.isBootstrapping) {
        consumePendingAlertNavigation()
      }
    }
  }

  private fun consumePendingAlertNavigation() {
    val taskId = pendingAlertTaskId
    val openNew = pendingOpenNewTasks
    pendingAlertTaskId = null
    pendingOpenNewTasks = false

    if (!taskId.isNullOrBlank()) {
      openTaskDetailById(taskId, TaskBucket.NEW)
    } else if (openNew) {
      openTaskBucket(TaskBucket.NEW)
    }
  }

  fun ensureBackgroundMonitorStarted() {
    if (!authToken.isNullOrBlank()) {
      VendorAlertMonitorService.start(appContext)
    }
  }

  fun silenceRing() {
    VendorRingManager.dismissBanner(appContext)
  }

  fun openRingingTask(signal: VendorAlertSignal) {
    VendorRingManager.dismissBanner(appContext)
    if (signal.latestTaskId.isNotBlank()) {
      openTaskDetailById(signal.latestTaskId, TaskBucket.NEW)
    } else {
      openTaskBucket(TaskBucket.NEW)
    }
  }

  fun testRingAlert() {
    if (VendorRingManager.isRinging.value) {
      VendorRingManager.dismissBanner(appContext)
      return
    }
    val sample = VendorAlertSignal(
      engineerId = _uiState.value.engineer?.id.orEmpty(),
      latestTaskId = "",
      latestBookingCode = "TEST-RING",
      customerName = "Test Ring Verification",
      deviceSummary = "Fixfly Background Alert",
      issueSummary = "Your phone will ring like this whenever Admin assigns a task.",
      reason = "test",
      signalVersion = 0L
    )
    VendorRingManager.startRinging(appContext, sample, durationMs = 15_000L)
  }

  fun dismissSplash() {
    _uiState.update { it.copy(showSplash = false) }
  }

  fun consumeSnackbar() {
    _uiState.update { it.copy(snackbarMessage = null) }
  }

  fun clearError() {
    _uiState.update { it.copy(errorMessage = null) }
  }

  fun login(loginId: String, password: String) {
    val cleanId = loginId.trim()
    if (cleanId.isEmpty() || password.isEmpty()) {
      _uiState.update { it.copy(errorMessage = "Please enter your mobile number and password.") }
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, errorMessage = null) }
      try {
        val res = apiClient.login(cleanId, password)
        authToken = res.token
        sessionStore.saveSession(res.token, res.engineer.loginId.ifBlank { cleanId }, res.engineer.name)
        VendorAlertMonitorService.start(appContext)
        val dashboard = apiClient.fetchDashboard(res.token)
        applyDashboard(dashboard)
        _uiState.update {
          it.copy(
            isSubmitting = false,
            savedLoginId = res.engineer.loginId.ifBlank { cleanId },
            screen = VendorScreen.Dashboard,
            snackbarMessage = "Welcome, ${res.engineer.name}"
          )
        }
      } catch (e: Exception) {
        _uiState.update {
          it.copy(
            isSubmitting = false,
            errorMessage = e.message ?: "Unable to sign in. Please check your credentials."
          )
        }
      }
    }
  }

  fun logout() {
    viewModelScope.launch {
      val token = authToken
      authToken = null
      VendorAlertMonitorService.stop(appContext)
      sessionStore.clearSession()
      apiClient.logout(token)
      _uiState.update {
        it.copy(
          screen = VendorScreen.Login,
          engineer = null,
          earningsSummary = EarningsSummary(),
          taskCounts = TaskCounts(),
          currentTasks = emptyList(),
          selectedTask = null,
          earningsReport = EarningsReport(),
          selectedEarningItem = null,
          errorMessage = null,
          snackbarMessage = "Signed out securely."
        )
      }
    }
  }

  private fun refreshDashboardSilently() {
    val token = authToken ?: return
    viewModelScope.launch {
      try {
        val dashboard = apiClient.fetchDashboard(token)
        applyDashboard(dashboard)
      } catch (_: Exception) {
      }
    }
  }

  fun refreshDashboard() {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isLoading = true, errorMessage = null) }
      try {
        val dashboard = apiClient.fetchDashboard(token)
        applyDashboard(dashboard)
        _uiState.update { it.copy(isLoading = false) }
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun openEarnings() {
    _uiState.update { it.copy(screen = VendorScreen.Earnings, selectedEarningItem = null) }
    refreshEarnings()
  }

  fun refreshEarnings() {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isLoading = true, errorMessage = null) }
      try {
        val report = apiClient.fetchEarnings(token)
        _uiState.update {
          it.copy(
            isLoading = false,
            earningsReport = report,
            earningsSummary = EarningsSummary(
              totalBillingAmount = report.totalBillingAmount,
              totalEngineerEarning = report.totalEngineerEarning,
              completedTasksCount = report.completedTasksCount,
              earningPercent = report.earningPercent
            )
          )
        }
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun selectEarningItem(item: EarningItem?) {
    _uiState.update { it.copy(selectedEarningItem = item) }
  }

  fun openTaskBucket(bucket: TaskBucket) {
    _uiState.update {
      it.copy(
        screen = VendorScreen.TaskList(bucket),
        currentTasks = emptyList(),
        errorMessage = null
      )
    }
    refreshTaskBucket(bucket)
  }

  fun refreshTaskBucket(bucket: TaskBucket) {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isLoading = true, errorMessage = null) }
      try {
        val tasks = apiClient.fetchTasks(token, bucket)
        _uiState.update {
          it.copy(
            isLoading = false,
            currentTasks = tasks
          )
        }
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun openTaskDetail(task: VendorTask, returnBucket: TaskBucket) {
    _uiState.update {
      it.copy(
        selectedTask = task,
        screen = VendorScreen.TaskDetail(task.id, returnBucket),
        errorMessage = null
      )
    }
    refreshTaskDetail(task.id)
  }

  private fun openTaskDetailById(bookingId: String, returnBucket: TaskBucket) {
    _uiState.update {
      it.copy(
        selectedTask = null,
        screen = VendorScreen.TaskDetail(bookingId, returnBucket),
        errorMessage = null
      )
    }
    refreshTaskDetail(bookingId)
  }

  fun refreshTaskDetail(bookingId: String) {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isLoading = true, errorMessage = null) }
      try {
        val latest = apiClient.fetchTaskDetail(token, bookingId)
        _uiState.update { state ->
          state.copy(
            isLoading = false,
            selectedTask = latest,
            currentTasks = state.currentTasks.map { if (it.id == latest.id) latest else it }
          )
        }
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun completeTask(
    bookingId: String,
    serviceCharge: Double,
    sparePartsCharge: Double,
    workNote: String,
    collectionMode: PaymentCollectionMode,
    onDone: () -> Unit
  ) {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, errorMessage = null) }
      try {
        val updated = apiClient.completeTask(
          token = token,
          bookingId = bookingId,
          serviceCharge = serviceCharge,
          sparePartsCharge = sparePartsCharge,
          workNote = workNote,
          collectionMode = collectionMode
        )
        val dashboard = apiClient.fetchDashboard(token)
        applyDashboard(dashboard)
        _uiState.update { state ->
          state.copy(
            isSubmitting = false,
            selectedTask = updated,
            snackbarMessage = "Task completed! Your 50% earning has been credited."
          )
        }
        onDone()
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun rescheduleTask(
    bookingId: String,
    newDate: String,
    newTime: String,
    note: String,
    onDone: () -> Unit
  ) {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, errorMessage = null) }
      try {
        val updated = apiClient.rescheduleTask(token, bookingId, newDate, newTime, note)
        val dashboard = apiClient.fetchDashboard(token)
        applyDashboard(dashboard)
        _uiState.update {
          it.copy(
            isSubmitting = false,
            selectedTask = updated,
            snackbarMessage = "Task rescheduled to $newDate ($newTime)."
          )
        }
        onDone()
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun cancelTask(
    bookingId: String,
    reason: String,
    onDone: () -> Unit
  ) {
    val token = authToken ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, errorMessage = null) }
      try {
        val updated = apiClient.cancelTask(token, bookingId, reason)
        val dashboard = apiClient.fetchDashboard(token)
        applyDashboard(dashboard)
        _uiState.update {
          it.copy(
            isSubmitting = false,
            selectedTask = updated,
            snackbarMessage = "Task marked as cancelled."
          )
        }
        onDone()
      } catch (e: Exception) {
        handleApiFailure(e)
      }
    }
  }

  fun navigateBack() {
    when (val current = _uiState.value.screen) {
      is VendorScreen.TaskDetail -> {
        _uiState.update { it.copy(screen = VendorScreen.TaskList(current.returnBucket), selectedTask = null) }
        refreshTaskBucket(current.returnBucket)
      }
      is VendorScreen.TaskList, is VendorScreen.Earnings -> {
        _uiState.update { it.copy(screen = VendorScreen.Dashboard, selectedEarningItem = null) }
        refreshDashboard()
      }
      else -> Unit
    }
  }

  private fun applyDashboard(dashboard: DashboardPayload) {
    _uiState.update {
      it.copy(
        engineer = dashboard.engineer,
        earningsSummary = dashboard.earningsSummary,
        taskCounts = dashboard.taskCounts
      )
    }
  }

  private suspend fun handleApiFailure(e: Exception) {
    if (e is VendorApiException && e.statusCode == 401) {
      authToken = null
      VendorAlertMonitorService.stop(appContext)
      sessionStore.clearSession()
      _uiState.update {
        it.copy(
          isLoading = false,
          isSubmitting = false,
          screen = VendorScreen.Login,
          engineer = null,
          errorMessage = "Session expired or account deactivated. Please sign in again."
        )
      }
    } else {
      _uiState.update {
        it.copy(
          isLoading = false,
          isSubmitting = false,
          errorMessage = e.message ?: "Something went wrong. Please try again."
        )
      }
    }
  }
}
