package com.flixfy.vendor

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.flixfy.vendor.alert.VendorAlertMonitorService
import com.flixfy.vendor.ui.dashboard.VendorDashboardScreen
import com.flixfy.vendor.ui.earnings.VendorEarningsScreen
import com.flixfy.vendor.ui.login.VendorLoginScreen
import com.flixfy.vendor.ui.splash.VendorSplashScreen
import com.flixfy.vendor.ui.tasks.VendorTaskDetailScreen
import com.flixfy.vendor.ui.tasks.VendorTaskListScreen
import com.flixfy.vendor.ui.theme.FixflyVendorTheme
import com.flixfy.vendor.ui.viewmodel.VendorScreen
import com.flixfy.vendor.ui.viewmodel.VendorViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

private data class LaunchNotificationAction(
  val seq: Long,
  val silenceRing: Boolean,
  val taskId: String?,
  val openNewTasks: Boolean
)

class VendorMainActivity : ComponentActivity() {
  private val _pendingAction = MutableStateFlow<LaunchNotificationAction?>(null)
  private val pendingAction = _pendingAction.asStateFlow()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    dispatchIntentExtras(intent)
    setContent {
      FixflyVendorTheme {
        val action by pendingAction.collectAsStateWithLifecycle()
        FixflyVendorApp(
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

  private fun dispatchIntentExtras(intent: Intent?) {
    if (intent == null) return
    val silence = intent.getBooleanExtra(VendorAlertMonitorService.EXTRA_SILENCE_RING, false)
    val taskId = intent.getStringExtra(VendorAlertMonitorService.EXTRA_OPEN_TASK_ID)
    val openNew = intent.getBooleanExtra(VendorAlertMonitorService.EXTRA_OPEN_NEW_TASKS, false)
    if (silence || !taskId.isNullOrBlank() || openNew) {
      _pendingAction.value = LaunchNotificationAction(
        seq = System.nanoTime(),
        silenceRing = silence,
        taskId = taskId,
        openNewTasks = openNew
      )
      intent.removeExtra(VendorAlertMonitorService.EXTRA_SILENCE_RING)
      intent.removeExtra(VendorAlertMonitorService.EXTRA_OPEN_TASK_ID)
      intent.removeExtra(VendorAlertMonitorService.EXTRA_OPEN_NEW_TASKS)
    }
  }
}

@Composable
private fun FixflyVendorApp(
  launchAction: LaunchNotificationAction?,
  onConsumedLaunchAction: () -> Unit,
  viewModel: VendorViewModel = viewModel()
) {
  val context = LocalContext.current
  val uiState by viewModel.uiState.collectAsStateWithLifecycle()
  val activeRingingAlert by viewModel.activeRingingAlert.collectAsStateWithLifecycle()
  val isRinging by viewModel.isRinging.collectAsStateWithLifecycle()
  val isBackgroundMonitorActive by viewModel.isBackgroundMonitorActive.collectAsStateWithLifecycle()
  val snackbarHostState = remember { SnackbarHostState() }
  var requestedNotifPerm by remember { mutableStateOf(false) }

  val notificationPermissionLauncher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.RequestPermission()
  ) { _ ->
    viewModel.ensureBackgroundMonitorStarted()
  }

  LaunchedEffect(launchAction?.seq) {
    if (launchAction != null) {
      viewModel.handleNotificationLaunch(
        silenceRing = launchAction.silenceRing,
        taskId = launchAction.taskId,
        openNewTasks = launchAction.openNewTasks
      )
      onConsumedLaunchAction()
    }
  }

  // Request Android 13+ notification permission once signed in so background ring notifications always appear
  LaunchedEffect(uiState.screen, uiState.showSplash) {
    if (uiState.screen is VendorScreen.Dashboard && !uiState.showSplash && !requestedNotifPerm) {
      requestedNotifPerm = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val granted = ContextCompat.checkSelfPermission(
          context,
          Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
          notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
          viewModel.ensureBackgroundMonitorStarted()
        }
      } else {
        viewModel.ensureBackgroundMonitorStarted()
      }
    }
  }

  LaunchedEffect(uiState.snackbarMessage) {
    val msg = uiState.snackbarMessage
    if (!msg.isNullOrBlank()) {
      snackbarHostState.showSnackbar(msg)
      viewModel.consumeSnackbar()
    }
  }

  val canGoBack = uiState.screen !is VendorScreen.Login && uiState.screen !is VendorScreen.Dashboard
  BackHandler(enabled = canGoBack) {
    viewModel.navigateBack()
  }

  Box(modifier = Modifier.fillMaxSize()) {
    Scaffold(
      snackbarHost = { SnackbarHost(hostState = snackbarHostState) }
    ) { innerPadding ->
      Box(
        modifier = Modifier
          .fillMaxSize()
          .padding(bottom = innerPadding.calculateBottomPadding())
      ) {
        when (val current = uiState.screen) {
          VendorScreen.Login -> {
            VendorLoginScreen(
              initialLoginId = uiState.savedLoginId,
              isSubmitting = uiState.isSubmitting,
              errorMessage = uiState.errorMessage,
              onLogin = viewModel::login
            )
          }

          VendorScreen.Dashboard -> {
            VendorDashboardScreen(
              engineer = uiState.engineer,
              earningsSummary = uiState.earningsSummary,
              taskCounts = uiState.taskCounts,
              isLoading = uiState.isLoading,
              errorMessage = uiState.errorMessage,
              activeRingingAlert = activeRingingAlert,
              isRinging = isRinging,
              isBackgroundMonitorActive = isBackgroundMonitorActive,
              onRefresh = viewModel::refreshDashboard,
              onOpenEarnings = viewModel::openEarnings,
              onOpenBucket = viewModel::openTaskBucket,
              onSilenceRing = viewModel::silenceRing,
              onOpenRingingTask = viewModel::openRingingTask,
              onTestRing = viewModel::testRingAlert,
              onLogout = viewModel::logout
            )
          }

          VendorScreen.Earnings -> {
            VendorEarningsScreen(
              report = uiState.earningsReport,
              selectedItem = uiState.selectedEarningItem,
              isLoading = uiState.isLoading,
              errorMessage = uiState.errorMessage,
              onBack = viewModel::navigateBack,
              onRefresh = viewModel::refreshEarnings,
              onSelectItem = viewModel::selectEarningItem
            )
          }

          is VendorScreen.TaskList -> {
            VendorTaskListScreen(
              bucket = current.bucket,
              tasks = uiState.currentTasks,
              isLoading = uiState.isLoading,
              errorMessage = uiState.errorMessage,
              onBack = viewModel::navigateBack,
              onRefresh = { viewModel.refreshTaskBucket(current.bucket) },
              onOpenTask = { task -> viewModel.openTaskDetail(task, current.bucket) }
            )
          }

          is VendorScreen.TaskDetail -> {
            VendorTaskDetailScreen(
              task = uiState.selectedTask,
              isLoading = uiState.isLoading,
              isSubmitting = uiState.isSubmitting,
              errorMessage = uiState.errorMessage,
              onBack = viewModel::navigateBack,
              onRefresh = { viewModel.refreshTaskDetail(current.bookingId) },
              onComplete = { svc, spares, note, mode, onDone ->
                viewModel.completeTask(current.bookingId, svc, spares, note, mode, onDone)
              },
              onReschedule = { date, time, note, onDone ->
                viewModel.rescheduleTask(current.bookingId, date, time, note, onDone)
              },
              onCancel = { reason, onDone ->
                viewModel.cancelTask(current.bookingId, reason, onDone)
              }
            )
          }
        }
      }
    }

    AnimatedVisibility(
      visible = uiState.showSplash,
      exit = fadeOut()
    ) {
      VendorSplashScreen(onFinished = viewModel::dismissSplash)
    }
  }
}
