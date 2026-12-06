package com.flixfy.vendor.ui.tasks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AssignmentTurnedIn
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.LaptopMac
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.flixfy.vendor.data.TaskBucket
import com.flixfy.vendor.data.VendorTask
import com.flixfy.vendor.data.formatShortDate
import com.flixfy.vendor.ui.theme.FixflyBrand

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VendorTaskListScreen(
  bucket: TaskBucket,
  tasks: List<VendorTask>,
  isLoading: Boolean,
  errorMessage: String?,
  onBack: () -> Unit,
  onRefresh: () -> Unit,
  onOpenTask: (VendorTask) -> Unit
) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .background(FixflyBrand.CanvasBg)
      .windowInsetsPadding(WindowInsets.safeDrawing)
  ) {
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
          .padding(horizontal = 8.dp, vertical = 8.dp)
      ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          IconButton(
            onClick = onBack,
            modifier = Modifier
              .size(48.dp)
              .testTag("task_list_back_button")
          ) {
            Icon(
              imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
              contentDescription = "Back to dashboard",
              tint = Color.White
            )
          }
          Column {
            Text(
              text = bucket.label,
              style = MaterialTheme.typography.titleLarge,
              color = Color.White
            )
            Text(
              text = "${tasks.size} assigned task${if (tasks.size == 1) "" else "s"}",
              style = MaterialTheme.typography.bodySmall,
              color = Color(0xFFBAE6FD)
            )
          }
        }

        IconButton(
          onClick = onRefresh,
          modifier = Modifier
            .size(48.dp)
            .testTag("task_list_refresh_button")
        ) {
          Icon(
            imageVector = Icons.Rounded.Refresh,
            contentDescription = "Refresh tasks",
            tint = Color.White
          )
        }
      }
    }

    PullToRefreshBox(
      isRefreshing = isLoading,
      onRefresh = onRefresh,
      modifier = Modifier.fillMaxSize()
    ) {
      LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.fillMaxSize()
      ) {
        if (!errorMessage.isNullOrBlank()) {
          item {
            Surface(
              shape = RoundedCornerShape(14.dp),
              color = FixflyBrand.RoseBg,
              border = BorderStroke(1.dp, FixflyBrand.RoseBorder),
              modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 600.dp)
            ) {
              Text(
                text = errorMessage,
                style = MaterialTheme.typography.bodySmall,
                color = FixflyBrand.Rose,
                modifier = Modifier.padding(12.dp)
              )
            }
          }
        }

        if (tasks.isEmpty() && !isLoading) {
          item {
            Surface(
              shape = RoundedCornerShape(22.dp),
              color = Color.White,
              border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
              modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 600.dp)
            ) {
              Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(32.dp)
              ) {
                Icon(
                  imageVector = Icons.Rounded.AssignmentTurnedIn,
                  contentDescription = null,
                  tint = FixflyBrand.SlateMuted,
                  modifier = Modifier.size(38.dp)
                )
                Text(
                  text = "No ${bucket.label}",
                  style = MaterialTheme.typography.titleMedium,
                  color = FixflyBrand.Navy
                )
                Text(
                  text = "Tasks assigned to you in this category will show up here.",
                  style = MaterialTheme.typography.bodySmall,
                  color = FixflyBrand.SlateMuted
                )
              }
            }
          }
        } else {
          items(tasks, key = { it.id }) { task ->
            VendorTaskCard(
              task = task,
              onClick = { onOpenTask(task) },
              modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 600.dp)
            )
          }
        }
      }
    }
  }
}

@Composable
private fun VendorTaskCard(
  task: VendorTask,
  onClick: () -> Unit,
  modifier: Modifier = Modifier
) {
  val (pillBg, pillFg, pillBorder) = statusColors(task.status)

  Surface(
    shape = RoundedCornerShape(20.dp),
    color = Color.White,
    border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
    shadowElevation = 2.dp,
    modifier = modifier
      .clip(RoundedCornerShape(20.dp))
      .clickable(onClick = onClick)
      .testTag("vendor_task_card_${task.id}")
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
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = FixflyBrand.BlueBg
        ) {
          Text(
            text = task.bookingCode.ifBlank { task.id },
            style = MaterialTheme.typography.labelSmall,
            color = FixflyBrand.Navy,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
          )
        }
        Surface(
          shape = RoundedCornerShape(999.dp),
          color = pillBg,
          border = BorderStroke(1.dp, pillBorder)
        ) {
          Text(
            text = task.status,
            style = MaterialTheme.typography.labelSmall,
            color = pillFg,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
          )
        }
      }

      Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(
          text = task.customerName,
          style = MaterialTheme.typography.titleMedium,
          color = FixflyBrand.Navy
        )
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
          Icon(
            imageVector = Icons.Rounded.LaptopMac,
            contentDescription = null,
            tint = FixflyBrand.Blue,
            modifier = Modifier.size(15.dp)
          )
          Text(
            text = "${task.deviceSummary} • ${task.serviceType}",
            style = MaterialTheme.typography.bodySmall,
            color = FixflyBrand.Blue,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
          )
        }
        Text(
          text = task.issueDescription,
          style = MaterialTheme.typography.bodyMedium,
          color = FixflyBrand.SlateText,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis
        )
      }

      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
      ) {
        Icon(
          imageVector = Icons.Rounded.CalendarMonth,
          contentDescription = null,
          tint = FixflyBrand.SlateMuted,
          modifier = Modifier.size(15.dp)
        )
        Text(
          text = listOf(
            if (task.visitDate.isNotBlank()) formatShortDate(task.visitDate) else task.visitDateLabel,
            task.visitTime
          ).filter { it.isNotBlank() }.joinToString(" • "),
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.Navy
        )
      }

      if (task.customerAddress.isNotBlank()) {
        Row(
          verticalAlignment = Alignment.Top,
          horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
          Icon(
            imageVector = Icons.Rounded.LocationOn,
            contentDescription = null,
            tint = FixflyBrand.SlateMuted,
            modifier = Modifier.size(15.dp)
          )
          Text(
            text = task.customerAddress,
            style = MaterialTheme.typography.bodySmall,
            color = FixflyBrand.SlateText,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
          )
        }
      }
    }
  }
}

internal fun statusColors(status: String): Triple<Color, Color, Color> = when (status) {
  "Completed" -> Triple(FixflyBrand.EmeraldBg, FixflyBrand.Emerald, FixflyBrand.EmeraldBorder)
  "Rescheduled" -> Triple(FixflyBrand.AmberBg, FixflyBrand.Amber, FixflyBrand.AmberBorder)
  "Cancelled" -> Triple(FixflyBrand.RoseBg, FixflyBrand.Rose, FixflyBrand.RoseBorder)
  else -> Triple(FixflyBrand.BlueBg, FixflyBrand.Blue, FixflyBrand.BlueBorder)
}
