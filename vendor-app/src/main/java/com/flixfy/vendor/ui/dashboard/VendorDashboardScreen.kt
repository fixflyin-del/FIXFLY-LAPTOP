package com.flixfy.vendor.ui.dashboard

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForwardIos
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Assignment
import androidx.compose.material.icons.rounded.Cancel
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.EventRepeat
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.NotificationsOff
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.flixfy.vendor.R
import com.flixfy.vendor.data.EarningsSummary
import com.flixfy.vendor.data.EngineerProfile
import com.flixfy.vendor.data.TaskBucket
import com.flixfy.vendor.data.TaskCounts
import com.flixfy.vendor.data.VendorAlertSignal
import com.flixfy.vendor.data.formatInr
import com.flixfy.vendor.ui.theme.FixflyBrand
import com.flixfy.vendor.ui.theme.OutfitFontFamily

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VendorDashboardScreen(
  engineer: EngineerProfile?,
  earningsSummary: EarningsSummary,
  taskCounts: TaskCounts,
  isLoading: Boolean,
  errorMessage: String?,
  activeRingingAlert: VendorAlertSignal?,
  isRinging: Boolean,
  isBackgroundMonitorActive: Boolean,
  onRefresh: () -> Unit,
  onOpenEarnings: () -> Unit,
  onOpenBucket: (TaskBucket) -> Unit,
  onSilenceRing: () -> Unit,
  onOpenRingingTask: (VendorAlertSignal) -> Unit,
  onTestRing: () -> Unit,
  onLogout: () -> Unit
) {
  var showLogoutConfirm by remember { mutableStateOf(false) }

  if (showLogoutConfirm) {
    AlertDialog(
      onDismissRequest = { showLogoutConfirm = false },
      title = { Text("Sign Out?", style = MaterialTheme.typography.titleLarge) },
      text = { Text("You will need your mobile number and password to sign back into Fixfly Vendor.") },
      confirmButton = {
        TextButton(
          onClick = {
            showLogoutConfirm = false
            onLogout()
          },
          modifier = Modifier.testTag("confirm_logout_button")
        ) {
          Text("Sign Out", color = FixflyBrand.Rose, fontWeight = FontWeight.Bold)
        }
      },
      dismissButton = {
        TextButton(onClick = { showLogoutConfirm = false }) {
          Text("Cancel")
        }
      }
    )
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .background(FixflyBrand.CanvasBg)
      .windowInsetsPadding(WindowInsets.safeDrawing)
  ) {
    // Top Fixfly Vendor Header
    Surface(
      color = FixflyBrand.Navy,
      shadowElevation = 4.dp,
      modifier = Modifier.fillMaxWidth()
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 12.dp)
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(10.dp),
          modifier = Modifier.weight(1f)
        ) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = Color.White
          ) {
            Image(
              painter = painterResource(id = R.drawable.fixfly_logo_transparent),
              contentDescription = "Fixfly Vendor",
              contentScale = ContentScale.Fit,
              modifier = Modifier
                .padding(horizontal = 8.dp, vertical = 5.dp)
                .width(56.dp)
                .height(22.dp)
            )
          }
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = engineer?.name ?: "Fixfly Engineer",
              style = MaterialTheme.typography.titleMedium,
              color = Color.White,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
            Text(
              text = listOfNotNull(
                engineer?.city?.takeIf { it.isNotBlank() },
                "ID: ${engineer?.loginId.orEmpty()}".takeIf { !engineer?.loginId.isNullOrBlank() }
              ).joinToString(" • ").ifBlank { "Service Engineer" },
              style = MaterialTheme.typography.bodySmall,
              color = Color(0xFFBAE6FD),
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
          }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
          IconButton(
            onClick = onRefresh,
            modifier = Modifier
              .size(48.dp)
              .testTag("dashboard_refresh_button")
          ) {
            Icon(
              imageVector = Icons.Rounded.Refresh,
              contentDescription = "Refresh dashboard",
              tint = Color.White
            )
          }
          IconButton(
            onClick = { showLogoutConfirm = true },
            modifier = Modifier
              .size(48.dp)
              .testTag("dashboard_logout_button")
          ) {
            Icon(
              imageVector = Icons.AutoMirrored.Rounded.Logout,
              contentDescription = "Sign out",
              tint = Color(0xFFFCA5A5)
            )
          }
        }
      }
    }

    PullToRefreshBox(
      isRefreshing = isLoading,
      onRefresh = onRefresh,
      modifier = Modifier.fillMaxSize()
    ) {
      Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(horizontal = 16.dp, vertical = 18.dp)
      ) {
        Column(
          verticalArrangement = Arrangement.spacedBy(16.dp),
          modifier = Modifier
            .fillMaxWidth()
            .widthIn(max = 600.dp)
        ) {
          if (activeRingingAlert != null) {
            Surface(
              shape = RoundedCornerShape(22.dp),
              color = Color(0xFFFEF2F2),
              border = BorderStroke(2.dp, FixflyBrand.Rose),
              shadowElevation = 6.dp,
              modifier = Modifier
                .fillMaxWidth()
                .testTag("incoming_task_ring_banner")
            ) {
              Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.padding(16.dp)
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  Box(
                    modifier = Modifier
                      .size(40.dp)
                      .clip(CircleShape)
                      .background(FixflyBrand.Rose),
                    contentAlignment = Alignment.Center
                  ) {
                    Icon(
                      imageVector = Icons.Rounded.NotificationsActive,
                      contentDescription = "New task assigned ring alert",
                      tint = Color.White,
                      modifier = Modifier.size(22.dp)
                    )
                  }
                  Column(modifier = Modifier.weight(1f)) {
                    Text(
                      text = if (isRinging) "NEW TASK ASSIGNED • RINGING" else "NEW TASK ASSIGNED",
                      style = MaterialTheme.typography.labelLarge,
                      color = FixflyBrand.Rose,
                      fontWeight = FontWeight.ExtraBold
                    )
                    Text(
                      text = listOf(
                        activeRingingAlert.latestBookingCode.takeIf { it.isNotBlank() },
                        activeRingingAlert.customerName.takeIf { it.isNotBlank() }
                      ).filterNotNull().joinToString(" • "),
                      style = MaterialTheme.typography.titleMedium,
                      color = FixflyBrand.Navy
                    )
                  }
                }

                Text(
                  text = "${activeRingingAlert.deviceSummary} — ${activeRingingAlert.issueSummary}",
                  style = MaterialTheme.typography.bodySmall,
                  color = FixflyBrand.SlateMuted
                )

                Row(
                  horizontalArrangement = Arrangement.spacedBy(10.dp),
                  modifier = Modifier.fillMaxWidth()
                ) {
                  if (activeRingingAlert.latestTaskId.isNotBlank()) {
                    Button(
                      onClick = { onOpenRingingTask(activeRingingAlert) },
                      colors = ButtonDefaults.buttonColors(containerColor = FixflyBrand.Blue),
                      shape = RoundedCornerShape(12.dp),
                      modifier = Modifier
                        .weight(1f)
                        .testTag("open_ringing_task_button")
                    ) {
                      Text("Open Task", fontWeight = FontWeight.Bold)
                    }
                  }
                  OutlinedButton(
                    onClick = onSilenceRing,
                    border = BorderStroke(1.5.dp, FixflyBrand.Rose),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                      .weight(1f)
                      .testTag("silence_ring_button")
                  ) {
                    Icon(
                      imageVector = Icons.Rounded.NotificationsOff,
                      contentDescription = null,
                      tint = FixflyBrand.Rose,
                      modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Silence Ring", color = FixflyBrand.Rose, fontWeight = FontWeight.Bold)
                  }
                }
              }
            }
          }

          if (!errorMessage.isNullOrBlank()) {
            Surface(
              shape = RoundedCornerShape(16.dp),
              color = FixflyBrand.RoseBg,
              border = BorderStroke(1.dp, FixflyBrand.RoseBorder),
              modifier = Modifier.fillMaxWidth()
            ) {
              Text(
                text = errorMessage,
                style = MaterialTheme.typography.bodySmall,
                color = FixflyBrand.Rose,
                modifier = Modifier.padding(14.dp)
              )
            }
          }

          // Prominent TOTAL EARNING Hero Card (50% Verified Engineer Share)
          Box(
            modifier = Modifier
              .fillMaxWidth()
              .clip(RoundedCornerShape(26.dp))
              .background(
                Brush.linearGradient(
                  colors = listOf(FixflyBrand.Navy, Color(0xFF0A4B8A), FixflyBrand.Blue)
                )
              )
              .clickable(onClick = onOpenEarnings)
              .padding(22.dp)
              .testTag("total_earning_card")
          ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                  Box(
                    modifier = Modifier
                      .size(36.dp)
                      .clip(CircleShape)
                      .background(Color.White.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center
                  ) {
                    Icon(
                      imageVector = Icons.Rounded.AccountBalanceWallet,
                      contentDescription = null,
                      tint = FixflyBrand.Sky,
                      modifier = Modifier.size(20.dp)
                    )
                  }
                  Text(
                    text = stringResource(id = R.string.total_earning_title),
                    style = MaterialTheme.typography.labelLarge,
                    color = Color(0xFFBAE6FD),
                    letterSpacing = 1.sp
                  )
                }

                Surface(
                  shape = RoundedCornerShape(999.dp),
                  color = Color.White.copy(alpha = 0.15f)
                ) {
                  Text(
                    text = "${earningsSummary.earningPercent}% Share",
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                  )
                }
              }

              Text(
                text = formatInr(earningsSummary.totalEngineerEarning),
                fontFamily = OutfitFontFamily,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 38.sp,
                lineHeight = 42.sp,
                color = Color.White,
                modifier = Modifier.testTag("total_earning_amount")
              )

              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                  .fillMaxWidth()
                  .clip(RoundedCornerShape(14.dp))
                  .background(Color.White.copy(alpha = 0.12f))
                  .padding(horizontal = 14.dp, vertical = 10.dp)
              ) {
                Column {
                  Text(
                    text = "${earningsSummary.completedTasksCount} Completed Tasks",
                    style = MaterialTheme.typography.labelLarge,
                    color = Color.White
                  )
                  Text(
                    text = "Total Billing: ${formatInr(earningsSummary.totalBillingAmount)} • Tap for Details",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color(0xFFD6EEFF)
                  )
                }
                Icon(
                  imageVector = Icons.AutoMirrored.Rounded.ArrowForwardIos,
                  contentDescription = "Open Total Earning Details",
                  tint = Color.White,
                  modifier = Modifier.size(16.dp)
                )
              }
            }
          }

          // Task Overview Section Heading
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
              .fillMaxWidth()
              .padding(top = 4.dp)
          ) {
            Text(
              text = "My Assigned Tasks",
              style = MaterialTheme.typography.titleLarge,
              color = FixflyBrand.Navy
            )
            Text(
              text = "Pull down to sync",
              style = MaterialTheme.typography.bodySmall,
              color = FixflyBrand.SlateMuted
            )
          }

          // 2x2 Task Summary Grid
          Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth()
          ) {
            DashboardBucketCard(
              title = stringResource(id = R.string.new_tasks),
              count = taskCounts.newTasks,
              subtitle = "Active & Assigned",
              icon = Icons.Rounded.Assignment,
              accent = FixflyBrand.Blue,
              tintBg = FixflyBrand.BlueBg,
              border = FixflyBrand.BlueBorder,
              tag = "bucket_card_new",
              onClick = { onOpenBucket(TaskBucket.NEW) },
              modifier = Modifier.weight(1f)
            )
            DashboardBucketCard(
              title = stringResource(id = R.string.completed_tasks),
              count = taskCounts.completedTasks,
              subtitle = "Closed & Credited",
              icon = Icons.Rounded.CheckCircle,
              accent = FixflyBrand.Emerald,
              tintBg = FixflyBrand.EmeraldBg,
              border = FixflyBrand.EmeraldBorder,
              tag = "bucket_card_completed",
              onClick = { onOpenBucket(TaskBucket.COMPLETED) },
              modifier = Modifier.weight(1f)
            )
          }

          Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.fillMaxWidth()
          ) {
            DashboardBucketCard(
              title = stringResource(id = R.string.rescheduled_tasks),
              count = taskCounts.rescheduledTasks,
              subtitle = "Updated Visit Slot",
              icon = Icons.Rounded.EventRepeat,
              accent = FixflyBrand.Amber,
              tintBg = FixflyBrand.AmberBg,
              border = FixflyBrand.AmberBorder,
              tag = "bucket_card_rescheduled",
              onClick = { onOpenBucket(TaskBucket.RESCHEDULED) },
              modifier = Modifier.weight(1f)
            )
            DashboardBucketCard(
              title = stringResource(id = R.string.cancelled_tasks),
              count = taskCounts.cancelledTasks,
              subtitle = "Cancelled Visits",
              icon = Icons.Rounded.Cancel,
              accent = FixflyBrand.Rose,
              tintBg = FixflyBrand.RoseBg,
              border = FixflyBrand.RoseBorder,
              tag = "bucket_card_cancelled",
              onClick = { onOpenBucket(TaskBucket.CANCELLED) },
              modifier = Modifier.weight(1f)
            )
          }

          // Background Task Ring Alert Status Strip
          Surface(
            shape = RoundedCornerShape(18.dp),
            color = Color.White,
            border = BorderStroke(1.dp, if (isBackgroundMonitorActive) FixflyBrand.EmeraldBorder else FixflyBrand.AmberBorder),
            modifier = Modifier
              .fillMaxWidth()
              .testTag("background_alert_status_card")
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(12.dp),
              modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(38.dp)
                  .clip(RoundedCornerShape(12.dp))
                  .background(if (isBackgroundMonitorActive) FixflyBrand.EmeraldBg else FixflyBrand.AmberBg),
                contentAlignment = Alignment.Center
              ) {
                Icon(
                  imageVector = Icons.Rounded.NotificationsActive,
                  contentDescription = "Background task ring status",
                  tint = if (isBackgroundMonitorActive) FixflyBrand.Emerald else FixflyBrand.Amber,
                  modifier = Modifier.size(20.dp)
                )
              }
              Column(modifier = Modifier.weight(1f)) {
                Text(
                  text = if (isBackgroundMonitorActive) "Background Task Ring Active" else "Starting Background Alerts...",
                  style = MaterialTheme.typography.labelLarge,
                  color = FixflyBrand.Navy
                )
                Text(
                  text = "Phone rings automatically when Admin assigns a task",
                  style = MaterialTheme.typography.bodySmall,
                  color = FixflyBrand.SlateMuted
                )
              }
              TextButton(
                onClick = onTestRing,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                modifier = Modifier.testTag("test_ring_button")
              ) {
                Text(
                  text = if (isRinging) "Stop" else "Test Ring",
                  color = if (isRinging) FixflyBrand.Rose else FixflyBrand.Blue,
                  fontWeight = FontWeight.Bold
                )
              }
            }
          }

          Spacer(modifier = Modifier.height(12.dp))
        }
      }
    }
  }
}

@Composable
private fun DashboardBucketCard(
  title: String,
  count: Int,
  subtitle: String,
  icon: ImageVector,
  accent: Color,
  tintBg: Color,
  border: Color,
  tag: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier
) {
  Surface(
    shape = RoundedCornerShape(22.dp),
    color = Color.White,
    border = BorderStroke(1.dp, border),
    shadowElevation = 2.dp,
    modifier = modifier
      .clip(RoundedCornerShape(22.dp))
      .clickable(onClick = onClick)
      .testTag(tag)
  ) {
    Column(
      verticalArrangement = Arrangement.spacedBy(10.dp),
      modifier = Modifier.padding(16.dp)
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth()
      ) {
        Box(
          modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(tintBg),
          contentAlignment = Alignment.Center
        ) {
          Icon(
            imageVector = icon,
            contentDescription = title,
            tint = accent,
            modifier = Modifier.size(22.dp)
          )
        }
        Text(
          text = count.toString(),
          fontFamily = OutfitFontFamily,
          fontWeight = FontWeight.ExtraBold,
          fontSize = 28.sp,
          color = FixflyBrand.Navy
        )
      }

      Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
          text = title,
          style = MaterialTheme.typography.titleMedium,
          color = FixflyBrand.Navy,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
        Text(
          text = subtitle,
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.SlateMuted,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
      }
    }
  }
}
