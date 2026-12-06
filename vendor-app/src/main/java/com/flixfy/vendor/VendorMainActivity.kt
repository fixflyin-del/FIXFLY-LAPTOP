package com.flixfy.vendor

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.flixfy.vendor.ui.dashboard.VendorDashboardScreen
import com.flixfy.vendor.ui.earnings.VendorEarningsScreen
import com.flixfy.vendor.ui.login.VendorLoginScreen
import com.flixfy.vendor.ui.splash.VendorSplashScreen
import com.flixfy.vendor.ui.tasks.VendorTaskDetailScreen
import com.flixfy.vendor.ui.tasks.VendorTaskListScreen
import com.flixfy.vendor.ui.theme.FixflyVendorTheme
import com.flixfy.vendor.ui.viewmodel.VendorScreen
import com.flixfy.vendor.ui.viewmodel.VendorViewModel

class VendorMainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent {
      FixflyVendorTheme {
        FixflyVendorApp()
      }
    }
  }
}

@Composable
private fun FixflyVendorApp(
  viewModel: VendorViewModel = viewModel()
) {
  val uiState by viewModel.uiState.collectAsStateWithLifecycle()
  val snackbarHostState = remember { SnackbarHostState() }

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
              onRefresh = viewModel::refreshDashboard,
              onOpenEarnings = viewModel::openEarnings,
              onOpenBucket = viewModel::openTaskBucket,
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
