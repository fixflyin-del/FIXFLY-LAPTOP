package com.flixfy.vendor.ui.earnings

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.flixfy.vendor.R
import com.flixfy.vendor.data.EarningItem
import com.flixfy.vendor.data.EarningsReport
import com.flixfy.vendor.data.formatInr
import com.flixfy.vendor.data.formatShortDate
import com.flixfy.vendor.ui.theme.FixflyBrand
import com.flixfy.vendor.ui.theme.OutfitFontFamily

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VendorEarningsScreen(
  report: EarningsReport,
  selectedItem: EarningItem?,
  isLoading: Boolean,
  errorMessage: String?,
  onBack: () -> Unit,
  onRefresh: () -> Unit,
  onSelectItem: (EarningItem?) -> Unit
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
              .testTag("earnings_back_button")
          ) {
            Icon(
              imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
              contentDescription = "Back",
              tint = Color.White
            )
          }
          Text(
            text = stringResource(id = R.string.earning_details_title),
            style = MaterialTheme.typography.titleLarge,
            color = Color.White
          )
        }
        IconButton(
          onClick = onRefresh,
          modifier = Modifier
            .size(48.dp)
            .testTag("earnings_refresh_button")
        ) {
          Icon(
            imageVector = Icons.Rounded.Refresh,
            contentDescription = "Refresh earnings",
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

        // Top Summary Card
        item {
          Box(
            modifier = Modifier
              .fillMaxWidth()
              .widthIn(max = 600.dp)
              .clip(RoundedCornerShape(24.dp))
              .background(
                Brush.linearGradient(listOf(FixflyBrand.Navy, FixflyBrand.Blue))
              )
              .padding(18.dp)
          ) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
              Text(
                text = "VERIFIED ENGINEER EARNINGS (${report.earningPercent}%)",
                style = MaterialTheme.typography.labelSmall,
                color = Color(0xFFBAE6FD)
              )
              Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth()
              ) {
                EarningMetricTile(
                  label = "Total Billing",
                  value = formatInr(report.totalBillingAmount),
                  modifier = Modifier.weight(1f)
                )
                EarningMetricTile(
                  label = "Your ${report.earningPercent}% Share",
                  value = formatInr(report.totalEngineerEarning),
                  highlight = true,
                  modifier = Modifier.weight(1f)
                )
                EarningMetricTile(
                  label = "Completed",
                  value = report.completedTasksCount.toString(),
                  modifier = Modifier.weight(0.75f)
                )
              }
            }
          }
        }

        if (report.items.isEmpty() && !isLoading) {
          item {
            Surface(
              shape = RoundedCornerShape(20.dp),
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
                  imageVector = Icons.Rounded.AccountBalanceWallet,
                  contentDescription = null,
                  tint = FixflyBrand.SlateMuted,
                  modifier = Modifier.size(36.dp)
                )
                Text(
                  text = "No Completed Earnings Yet",
                  style = MaterialTheme.typography.titleMedium,
                  color = FixflyBrand.Navy
                )
                Text(
                  text = "Completed tasks assigned to you will appear here with your verified 50% share.",
                  style = MaterialTheme.typography.bodySmall,
                  color = FixflyBrand.SlateMuted
                )
              }
            }
          }
        } else {
          items(report.items, key = { it.bookingId }) { item ->
            EarningTaskCard(
              item = item,
              onClick = { onSelectItem(item) },
              modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 600.dp)
            )
          }
        }
      }
    }
  }

  if (selectedItem != null) {
    ModalBottomSheet(
      onDismissRequest = { onSelectItem(null) },
      containerColor = Color.White
    ) {
      EarningBreakdownSheet(
        item = selectedItem,
        onClose = { onSelectItem(null) }
      )
    }
  }
}

@Composable
private fun EarningMetricTile(
  label: String,
  value: String,
  highlight: Boolean = false,
  modifier: Modifier = Modifier
) {
  Column(
    verticalArrangement = Arrangement.spacedBy(4.dp),
    modifier = modifier
      .clip(RoundedCornerShape(14.dp))
      .background(if (highlight) Color.White.copy(alpha = 0.18f) else Color.White.copy(alpha = 0.10f))
      .padding(horizontal = 10.dp, vertical = 10.dp)
  ) {
    Text(
      text = label,
      style = MaterialTheme.typography.labelSmall,
      color = Color(0xFFD6EEFF),
      maxLines = 1,
      overflow = TextOverflow.Ellipsis
    )
    Text(
      text = value,
      fontFamily = OutfitFontFamily,
      fontWeight = FontWeight.ExtraBold,
      fontSize = 18.sp,
      color = if (highlight) Color(0xFF6EE7B7) else Color.White,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis
    )
  }
}

@Composable
private fun EarningTaskCard(
  item: EarningItem,
  onClick: () -> Unit,
  modifier: Modifier = Modifier
) {
  val isCollected = item.paymentStatus.equals("Collected", ignoreCase = true)
  Surface(
    shape = RoundedCornerShape(20.dp),
    color = Color.White,
    border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
    shadowElevation = 1.dp,
    modifier = modifier
      .clip(RoundedCornerShape(20.dp))
      .clickable(onClick = onClick)
      .testTag("earning_item_${item.bookingId}")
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
            text = item.bookingCode.ifBlank { item.bookingId },
            style = MaterialTheme.typography.labelSmall,
            color = FixflyBrand.Navy,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
          )
        }
        Text(
          text = formatShortDate(item.completedAt),
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.SlateMuted
        )
      }

      Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
          text = item.customerName,
          style = MaterialTheme.typography.titleMedium,
          color = FixflyBrand.Navy
        )
        Text(
          text = "${item.deviceSummary} • ${item.issueDescription}",
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.SlateText,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis
        )
      }

      HorizontalDivider(color = FixflyBrand.BorderSubtle)

      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
        modifier = Modifier.fillMaxWidth()
      ) {
        Column {
          Text("Final Billing", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.SlateMuted)
          Text(
            text = formatInr(item.finalBillingAmount),
            style = MaterialTheme.typography.titleMedium,
            color = FixflyBrand.Navy
          )
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
          Text("Your ${item.earningPercent}% Share", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.Emerald)
          Text(
            text = formatInr(item.engineerEarning),
            style = MaterialTheme.typography.titleMedium,
            color = FixflyBrand.Emerald
          )
        }
        Column(horizontalAlignment = Alignment.End) {
          Surface(
            shape = RoundedCornerShape(999.dp),
            color = if (isCollected) FixflyBrand.EmeraldBg else FixflyBrand.AmberBg,
            border = BorderStroke(1.dp, if (isCollected) FixflyBrand.EmeraldBorder else FixflyBrand.AmberBorder)
          ) {
            Text(
              text = "${item.collectionMode} • ${item.paymentStatus}",
              style = MaterialTheme.typography.labelSmall,
              color = if (isCollected) FixflyBrand.Emerald else FixflyBrand.Amber,
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
            )
          }
        }
      }
    }
  }
}

@Composable
private fun EarningBreakdownSheet(
  item: EarningItem,
  onClose: () -> Unit
) {
  Column(
    verticalArrangement = Arrangement.spacedBy(12.dp),
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = 20.dp)
      .padding(bottom = 28.dp)
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
      modifier = Modifier.fillMaxWidth()
    ) {
      Column {
        Text(
          text = "Billing & Earning Details",
          style = MaterialTheme.typography.titleLarge,
          color = FixflyBrand.Navy
        )
        Text(
          text = "${item.bookingCode} • ${item.customerName}",
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.SlateMuted
        )
      }
      IconButton(onClick = onClose) {
        Icon(imageVector = Icons.Rounded.Close, contentDescription = "Close")
      }
    }

    Surface(
      shape = RoundedCornerShape(18.dp),
      color = FixflyBrand.CanvasBg,
      border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.padding(16.dp)
      ) {
        DetailRow("Service / Device", item.deviceSummary)
        DetailRow("Laptop Issue", item.issueDescription)
        DetailRow("Completion Date", formatShortDate(item.completedAt))
        HorizontalDivider(color = FixflyBrand.BorderSubtle)
        DetailRow("Service Charges", formatInr(item.serviceCharge))
        DetailRow("Spare Parts Charges", formatInr(item.sparePartsCharge))
        DetailRow("Final Billing Amount", formatInr(item.finalBillingAmount), boldValue = true)
        DetailRow(
          label = "Your Earning (${item.earningPercent}%)",
          value = formatInr(item.engineerEarning),
          boldValue = true,
          valueColor = FixflyBrand.Emerald
        )
        HorizontalDivider(color = FixflyBrand.BorderSubtle)
        DetailRow("Payment Collection Mode", item.collectionMode, boldValue = true)
        DetailRow("Payment Collection Status", item.paymentStatus, boldValue = true)
        if (item.resolutionNote.isNotBlank()) {
          HorizontalDivider(color = FixflyBrand.BorderSubtle)
          Text("Work Summary", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.SlateMuted)
          Text(item.resolutionNote, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.Navy)
        }
      }
    }

    Spacer(modifier = Modifier.height(4.dp))
  }
}

@Composable
private fun DetailRow(
  label: String,
  value: String,
  boldValue: Boolean = false,
  valueColor: Color = FixflyBrand.Navy
) {
  Row(
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.Top,
    modifier = Modifier.fillMaxWidth()
  ) {
    Text(
      text = label,
      style = MaterialTheme.typography.bodySmall,
      color = FixflyBrand.SlateMuted,
      modifier = Modifier.weight(0.45f)
    )
    Text(
      text = value,
      style = if (boldValue) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodySmall,
      color = valueColor,
      modifier = Modifier.weight(0.55f)
    )
  }
}
