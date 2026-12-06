package com.flixfy.vendor.ui.tasks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Cancel
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.EventRepeat
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.flixfy.vendor.R
import com.flixfy.vendor.data.PaymentCollectionMode
import com.flixfy.vendor.data.VendorTask
import com.flixfy.vendor.data.formatInr
import com.flixfy.vendor.data.formatShortDate
import com.flixfy.vendor.ui.theme.FixflyBrand
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

private val TIME_SLOTS = listOf(
  "10:00 AM - 12:00 PM",
  "12:00 PM - 02:00 PM",
  "02:00 PM - 04:00 PM",
  "04:00 PM - 06:00 PM",
  "06:00 PM - 08:00 PM"
)

@Composable
fun VendorTaskDetailScreen(
  task: VendorTask?,
  isLoading: Boolean,
  isSubmitting: Boolean,
  errorMessage: String?,
  onBack: () -> Unit,
  onRefresh: () -> Unit,
  onComplete: (Double, Double, String, PaymentCollectionMode, () -> Unit) -> Unit,
  onReschedule: (String, String, String, () -> Unit) -> Unit,
  onCancel: (String, () -> Unit) -> Unit
) {
  var showCompleteDialog by remember { mutableStateOf(false) }
  var showRescheduleDialog by remember { mutableStateOf(false) }
  var showCancelDialog by remember { mutableStateOf(false) }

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
              .testTag("task_detail_back_button")
          ) {
            Icon(
              imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
              contentDescription = "Back",
              tint = Color.White
            )
          }
          Column {
            Text(
              text = task?.bookingCode?.ifBlank { "Task Details" } ?: "Task Details",
              style = MaterialTheme.typography.titleLarge,
              color = Color.White
            )
            Text(
              text = task?.customerName ?: "",
              style = MaterialTheme.typography.bodySmall,
              color = Color(0xFFBAE6FD)
            )
          }
        }
        IconButton(
          onClick = onRefresh,
          modifier = Modifier
            .size(48.dp)
            .testTag("task_detail_refresh_button")
        ) {
          Icon(
            imageVector = Icons.Rounded.Refresh,
            contentDescription = "Refresh task",
            tint = Color.White
          )
        }
      }
    }

    if (task == null) {
      Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier.fillMaxSize()
      ) {
        if (isLoading) {
          CircularProgressIndicator(color = FixflyBrand.Blue)
        } else {
          Text("Task details unavailable.", style = MaterialTheme.typography.bodyMedium)
        }
      }
      return
    }

    val (pillBg, pillFg, pillBorder) = statusColors(task.status)

    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(16.dp)
    ) {
      Column(
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 600.dp)
      ) {
        if (!errorMessage.isNullOrBlank()) {
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = FixflyBrand.RoseBg,
            border = BorderStroke(1.dp, FixflyBrand.RoseBorder),
            modifier = Modifier.fillMaxWidth()
          ) {
            Text(
              text = errorMessage,
              style = MaterialTheme.typography.bodySmall,
              color = FixflyBrand.Rose,
              modifier = Modifier.padding(12.dp)
            )
          }
        }

        // Strict-Isolation Task Information Card (NO email, NO call, NO WhatsApp)
        Surface(
          shape = RoundedCornerShape(22.dp),
          color = Color.White,
          border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
          shadowElevation = 2.dp,
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.padding(18.dp)
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
              modifier = Modifier.fillMaxWidth()
            ) {
              Text(
                text = task.bookingCode,
                style = MaterialTheme.typography.titleMedium,
                color = FixflyBrand.Navy
              )
              Surface(
                shape = RoundedCornerShape(999.dp),
                color = pillBg,
                border = BorderStroke(1.dp, pillBorder)
              ) {
                Text(
                  text = task.status,
                  style = MaterialTheme.typography.labelSmall,
                  color = pillFg,
                  modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp)
                )
              }
            }

            HorizontalDivider(color = FixflyBrand.BorderSubtle)

            TaskFieldBlock("Customer Name", task.customerName)
            TaskFieldBlock("Service Type", task.serviceType)
            TaskFieldBlock("Device", task.deviceSummary)
            TaskFieldBlock("Laptop Issue / Problem Description", task.issueDescription)
            if (task.serviceDetails.isNotBlank()) {
              TaskFieldBlock("Complete Service Details", task.serviceDetails)
            }
            TaskFieldBlock(
              "Customer Address",
              task.customerAddress.ifBlank { "Address not specified" }
            )
            TaskFieldBlock(
              "Visit Date & Time",
              listOf(
                if (task.visitDate.isNotBlank()) formatShortDate(task.visitDate) else task.visitDateLabel,
                task.visitTime
              ).filter { it.isNotBlank() }.joinToString(" • ")
            )
          }
        }

        // Admin Assignment Note (if provided by Admin)
        if (task.adminAssignmentNote.isNotBlank()) {
          Surface(
            shape = RoundedCornerShape(18.dp),
            color = FixflyBrand.BlueBg,
            border = BorderStroke(1.dp, FixflyBrand.BlueBorder),
            modifier = Modifier.fillMaxWidth()
          ) {
            Row(
              horizontalArrangement = Arrangement.spacedBy(10.dp),
              verticalAlignment = Alignment.Top,
              modifier = Modifier.padding(14.dp)
            ) {
              Icon(
                imageVector = Icons.Rounded.Info,
                contentDescription = null,
                tint = FixflyBrand.Blue,
                modifier = Modifier.size(20.dp)
              )
              Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                  text = "ADMIN ASSIGNMENT NOTE",
                  style = MaterialTheme.typography.labelSmall,
                  color = FixflyBrand.Blue
                )
                Text(
                  text = task.adminAssignmentNote,
                  style = MaterialTheme.typography.bodyMedium,
                  color = FixflyBrand.Navy
                )
              }
            }
          }
        }

        // Completed Read-Only Summary (Engineer cannot alter after completion)
        if (task.status == "Completed") {
          Surface(
            shape = RoundedCornerShape(20.dp),
            color = FixflyBrand.EmeraldBg,
            border = BorderStroke(1.dp, FixflyBrand.EmeraldBorder),
            modifier = Modifier.fillMaxWidth()
          ) {
            Column(
              verticalArrangement = Arrangement.spacedBy(8.dp),
              modifier = Modifier.padding(16.dp)
            ) {
              Text(
                text = "TASK COMPLETED (LOCKED)",
                style = MaterialTheme.typography.labelSmall,
                color = FixflyBrand.Emerald
              )
              if (task.resolutionNote.isNotBlank()) {
                TaskFieldBlock("Work Summary", task.resolutionNote)
              }
              if (task.finalBillingAmount != null) {
                Row(
                  horizontalArrangement = Arrangement.SpaceBetween,
                  modifier = Modifier.fillMaxWidth()
                ) {
                  Column {
                    Text("Final Billing", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.SlateMuted)
                    Text(
                      formatInr(task.finalBillingAmount),
                      style = MaterialTheme.typography.titleMedium,
                      color = FixflyBrand.Navy
                    )
                  }
                  Column(horizontalAlignment = Alignment.End) {
                    Text("Your 50% Earning", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.Emerald)
                    Text(
                      formatInr(task.engineerEarning ?: (task.finalBillingAmount * 0.5)),
                      style = MaterialTheme.typography.titleMedium,
                      color = FixflyBrand.Emerald
                    )
                  }
                }
              }
              if (!task.collectionMode.isNullOrBlank()) {
                Text(
                  text = "Payment Mode: ${task.collectionMode} (${task.paymentStatus ?: "Recorded"})",
                  style = MaterialTheme.typography.bodySmall,
                  fontWeight = FontWeight.SemiBold,
                  color = FixflyBrand.Navy
                )
              }
            }
          }
        }

        if (task.status == "Cancelled" && task.cancellationReason.isNotBlank()) {
          Surface(
            shape = RoundedCornerShape(18.dp),
            color = FixflyBrand.RoseBg,
            border = BorderStroke(1.dp, FixflyBrand.RoseBorder),
            modifier = Modifier.fillMaxWidth()
          ) {
            Column(
              verticalArrangement = Arrangement.spacedBy(4.dp),
              modifier = Modifier.padding(14.dp)
            ) {
              Text("CANCELLATION REASON", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.Rose)
              Text(task.cancellationReason, style = MaterialTheme.typography.bodyMedium, color = FixflyBrand.Navy)
            }
          }
        }

        // Field Action Buttons for Active / Rescheduled Tasks
        if (task.canEngineerAct) {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
              onClick = { showCompleteDialog = true },
              enabled = !isSubmitting,
              shape = RoundedCornerShape(16.dp),
              colors = ButtonDefaults.buttonColors(
                containerColor = FixflyBrand.Emerald,
                contentColor = Color.White
              ),
              modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
                .testTag("action_complete_task_button")
            ) {
              Icon(imageVector = Icons.Rounded.CheckCircle, contentDescription = null, modifier = Modifier.size(20.dp))
              Spacer(modifier = Modifier.size(8.dp))
              Text(stringResource(id = R.string.action_complete_task), style = MaterialTheme.typography.labelLarge)
            }

            Row(
              horizontalArrangement = Arrangement.spacedBy(10.dp),
              modifier = Modifier.fillMaxWidth()
            ) {
              OutlinedButton(
                onClick = { showRescheduleDialog = true },
                enabled = !isSubmitting,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.5.dp, FixflyBrand.Amber),
                modifier = Modifier
                  .weight(1f)
                  .height(52.dp)
                  .testTag("action_reschedule_task_button")
              ) {
                Icon(
                  imageVector = Icons.Rounded.EventRepeat,
                  contentDescription = null,
                  tint = FixflyBrand.Amber,
                  modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text(
                  stringResource(id = R.string.action_reschedule_task),
                  color = FixflyBrand.Amber,
                  style = MaterialTheme.typography.labelLarge
                )
              }

              OutlinedButton(
                onClick = { showCancelDialog = true },
                enabled = !isSubmitting,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.5.dp, FixflyBrand.Rose),
                modifier = Modifier
                  .weight(1f)
                  .height(52.dp)
                  .testTag("action_cancel_task_button")
              ) {
                Icon(
                  imageVector = Icons.Rounded.Cancel,
                  contentDescription = null,
                  tint = FixflyBrand.Rose,
                  modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text(
                  stringResource(id = R.string.action_cancel_task),
                  color = FixflyBrand.Rose,
                  style = MaterialTheme.typography.labelLarge
                )
              }
            }
          }
        }

        Spacer(modifier = Modifier.height(16.dp))
      }
    }
  }

  val activeTask = task ?: return

  if (showCompleteDialog) {
    CompleteTaskDialog(
      bookingCode = activeTask.bookingCode,
      isSubmitting = isSubmitting,
      onDismiss = { showCompleteDialog = false },
      onSubmit = { svc, spares, note, mode ->
        onComplete(svc, spares, note, mode) {
          showCompleteDialog = false
        }
      }
    )
  }

  if (showRescheduleDialog) {
    RescheduleTaskDialog(
      bookingCode = activeTask.bookingCode,
      isSubmitting = isSubmitting,
      onDismiss = { showRescheduleDialog = false },
      onSubmit = { newDate, newTime, note ->
        onReschedule(newDate, newTime, note) {
          showRescheduleDialog = false
        }
      }
    )
  }

  if (showCancelDialog) {
    CancelTaskDialog(
      bookingCode = activeTask.bookingCode,
      isSubmitting = isSubmitting,
      onDismiss = { showCancelDialog = false },
      onSubmit = { reason ->
        onCancel(reason) {
          showCancelDialog = false
        }
      }
    )
  }
}

@Composable
private fun TaskFieldBlock(label: String, value: String) {
  Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(
      text = label.uppercase(),
      style = MaterialTheme.typography.labelSmall,
      color = FixflyBrand.SlateMuted
    )
    Text(
      text = value,
      style = MaterialTheme.typography.bodyMedium,
      color = FixflyBrand.Navy
    )
  }
}

@Composable
private fun CompleteTaskDialog(
  bookingCode: String,
  isSubmitting: Boolean,
  onDismiss: () -> Unit,
  onSubmit: (Double, Double, String, PaymentCollectionMode) -> Unit
) {
  var serviceChargeText by rememberSaveable { mutableStateOf("") }
  var sparePartsText by rememberSaveable { mutableStateOf("0") }
  var workNote by rememberSaveable { mutableStateOf("") }
  var selectedMode by rememberSaveable { mutableStateOf(PaymentCollectionMode.CASH) }
  var localError by remember { mutableStateOf<String?>(null) }

  val svcAmount = serviceChargeText.toDoubleOrNull()?.coerceAtLeast(0.0) ?: 0.0
  val sparesAmount = sparePartsText.toDoubleOrNull()?.coerceAtLeast(0.0) ?: 0.0
  val totalBill = svcAmount + sparesAmount
  val engineerShare = totalBill * 0.5

  AlertDialog(
    onDismissRequest = { if (!isSubmitting) onDismiss() },
    title = {
      Column {
        Text("Complete Task", style = MaterialTheme.typography.titleLarge, color = FixflyBrand.Navy)
        Text(bookingCode, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.SlateMuted)
      }
    },
    text = {
      Column(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.verticalScroll(rememberScrollState())
      ) {
        if (localError != null) {
          Text(localError!!, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.Rose)
        }

        OutlinedTextField(
          value = serviceChargeText,
          onValueChange = { serviceChargeText = it.filter { ch -> ch.isDigit() || ch == '.' } },
          label = { Text("Service Charges (₹) *") },
          placeholder = { Text("e.g. 500") },
          singleLine = true,
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
          modifier = Modifier
            .fillMaxWidth()
            .testTag("complete_service_charge_input")
        )

        OutlinedTextField(
          value = sparePartsText,
          onValueChange = { sparePartsText = it.filter { ch -> ch.isDigit() || ch == '.' } },
          label = { Text("Spare Parts Charges (₹)") },
          placeholder = { Text("0") },
          singleLine = true,
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
          modifier = Modifier
            .fillMaxWidth()
            .testTag("complete_spares_charge_input")
        )

        // Read-only calculated Final Billing & 50% Engineer Earning preview
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = FixflyBrand.EmeraldBg,
          border = BorderStroke(1.dp, FixflyBrand.EmeraldBorder),
          modifier = Modifier.fillMaxWidth()
        ) {
          Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.padding(12.dp)
          ) {
            Column {
              Text("FINAL BILLING", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.SlateMuted)
              Text(formatInr(totalBill), style = MaterialTheme.typography.titleMedium, color = FixflyBrand.Navy)
            }
            Column(horizontalAlignment = Alignment.End) {
              Text("YOUR 50% EARNING", style = MaterialTheme.typography.labelSmall, color = FixflyBrand.Emerald)
              Text(formatInr(engineerShare), style = MaterialTheme.typography.titleMedium, color = FixflyBrand.Emerald)
            }
          }
        }

        Text("Payment Collection Mode *", style = MaterialTheme.typography.labelMedium, color = FixflyBrand.Navy)
        Row(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          modifier = Modifier.fillMaxWidth()
        ) {
          PaymentCollectionMode.entries.forEach { mode ->
            val selected = selectedMode == mode
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = if (selected) FixflyBrand.Navy else FixflyBrand.CanvasBg,
              border = BorderStroke(1.dp, if (selected) FixflyBrand.Navy else FixflyBrand.BorderSubtle),
              modifier = Modifier
                .weight(1f)
                .height(48.dp)
                .clip(RoundedCornerShape(12.dp))
                .clickable { selectedMode = mode }
                .testTag("payment_mode_${mode.name.lowercase()}")
            ) {
              Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
                modifier = Modifier.padding(horizontal = 4.dp)
              ) {
                Text(
                  text = if (mode == PaymentCollectionMode.PENDING) "Pending" else mode.displayLabel,
                  style = MaterialTheme.typography.labelSmall,
                  color = if (selected) Color.White else FixflyBrand.Navy
                )
              }
            }
          }
        }

        OutlinedTextField(
          value = workNote,
          onValueChange = { workNote = it },
          label = { Text("Work & Spare Parts Note (Optional)") },
          placeholder = { Text("e.g. SSD replaced + thermal paste cleaned") },
          maxLines = 3,
          modifier = Modifier
            .fillMaxWidth()
            .testTag("complete_work_note_input")
        )
      }
    },
    confirmButton = {
      Button(
        onClick = {
          val svc = serviceChargeText.toDoubleOrNull()
          val spares = sparePartsText.ifBlank { "0" }.toDoubleOrNull()
          if (svc == null || svc < 0) {
            localError = "Please enter a valid Service Charge amount."
            return@Button
          }
          if (spares == null || spares < 0) {
            localError = "Please enter a valid Spare Parts amount."
            return@Button
          }
          localError = null
          onSubmit(svc, spares, workNote, selectedMode)
        },
        enabled = !isSubmitting,
        colors = ButtonDefaults.buttonColors(containerColor = FixflyBrand.Emerald),
        modifier = Modifier.testTag("confirm_complete_task_button")
      ) {
        if (isSubmitting) {
          CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
        } else {
          Text("Confirm Complete")
        }
      }
    },
    dismissButton = {
      TextButton(onClick = onDismiss, enabled = !isSubmitting) {
        Text("Cancel")
      }
    }
  )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RescheduleTaskDialog(
  bookingCode: String,
  isSubmitting: Boolean,
  onDismiss: () -> Unit,
  onSubmit: (String, String, String) -> Unit
) {
  val dateFormatter = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US) }
  val todayYmd = remember { dateFormatter.format(Calendar.getInstance().time) }
  val tomorrowYmd = remember {
    Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 1) }.let { dateFormatter.format(it.time) }
  }
  val dayAfterYmd = remember {
    Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 2) }.let { dateFormatter.format(it.time) }
  }

  var selectedDate by rememberSaveable { mutableStateOf(tomorrowYmd) }
  var selectedTime by rememberSaveable { mutableStateOf(TIME_SLOTS.first()) }
  var note by rememberSaveable { mutableStateOf("") }
  var localError by remember { mutableStateOf<String?>(null) }

  AlertDialog(
    onDismissRequest = { if (!isSubmitting) onDismiss() },
    title = {
      Column {
        Text("Reschedule Task", style = MaterialTheme.typography.titleLarge, color = FixflyBrand.Navy)
        Text(bookingCode, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.SlateMuted)
      }
    },
    text = {
      Column(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.verticalScroll(rememberScrollState())
      ) {
        if (localError != null) {
          Text(localError!!, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.Rose)
        }

        Text("Quick Select Visit Date", style = MaterialTheme.typography.labelMedium, color = FixflyBrand.Navy)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          FilterChip(
            selected = selectedDate == todayYmd,
            onClick = { selectedDate = todayYmd },
            label = { Text("Today") }
          )
          FilterChip(
            selected = selectedDate == tomorrowYmd,
            onClick = { selectedDate = tomorrowYmd },
            label = { Text("Tomorrow") }
          )
          FilterChip(
            selected = selectedDate == dayAfterYmd,
            onClick = { selectedDate = dayAfterYmd },
            label = { Text(formatShortDate(dayAfterYmd)) }
          )
        }

        OutlinedTextField(
          value = selectedDate,
          onValueChange = { selectedDate = it },
          label = { Text("Visit Date (YYYY-MM-DD) *") },
          singleLine = true,
          modifier = Modifier
            .fillMaxWidth()
            .testTag("reschedule_date_input")
        )

        Text("Select Time Slot *", style = MaterialTheme.typography.labelMedium, color = FixflyBrand.Navy)
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
          TIME_SLOTS.forEach { slot ->
            FilterChip(
              selected = selectedTime == slot,
              onClick = { selectedTime = slot },
              label = { Text(slot, style = MaterialTheme.typography.labelSmall) }
            )
          }
        }

        OutlinedTextField(
          value = note,
          onValueChange = { note = it },
          label = { Text("Note (Optional)") },
          placeholder = { Text("e.g. Customer requested evening visit") },
          maxLines = 2,
          modifier = Modifier
            .fillMaxWidth()
            .testTag("reschedule_note_input")
        )
      }
    },
    confirmButton = {
      Button(
        onClick = {
          if (selectedDate.trim().length < 8) {
            localError = "Please enter a valid visit date (YYYY-MM-DD)."
            return@Button
          }
          localError = null
          onSubmit(selectedDate.trim(), selectedTime, note)
        },
        enabled = !isSubmitting,
        colors = ButtonDefaults.buttonColors(containerColor = FixflyBrand.Amber),
        modifier = Modifier.testTag("confirm_reschedule_button")
      ) {
        if (isSubmitting) {
          CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
        } else {
          Text("Save Reschedule")
        }
      }
    },
    dismissButton = {
      TextButton(onClick = onDismiss, enabled = !isSubmitting) {
        Text("Cancel")
      }
    }
  )
}

@Composable
private fun CancelTaskDialog(
  bookingCode: String,
  isSubmitting: Boolean,
  onDismiss: () -> Unit,
  onSubmit: (String) -> Unit
) {
  var reason by rememberSaveable { mutableStateOf("") }
  var localError by remember { mutableStateOf<String?>(null) }

  AlertDialog(
    onDismissRequest = { if (!isSubmitting) onDismiss() },
    title = {
      Column {
        Text("Cancel Task", style = MaterialTheme.typography.titleLarge, color = FixflyBrand.Rose)
        Text(bookingCode, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.SlateMuted)
      }
    },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (localError != null) {
          Text(localError!!, style = MaterialTheme.typography.bodySmall, color = FixflyBrand.Rose)
        }
        Text(
          text = "Please provide a clear reason for cancelling this task. This will be synced to Admin immediately.",
          style = MaterialTheme.typography.bodySmall,
          color = FixflyBrand.SlateText
        )
        OutlinedTextField(
          value = reason,
          onValueChange = { reason = it },
          label = { Text("Cancellation Reason *") },
          placeholder = { Text("e.g. Customer unavailable at address") },
          minLines = 2,
          maxLines = 4,
          modifier = Modifier
            .fillMaxWidth()
            .testTag("cancel_reason_input")
        )
      }
    },
    confirmButton = {
      Button(
        onClick = {
          if (reason.trim().length < 3) {
            localError = "Cancellation reason is required (at least 3 characters)."
            return@Button
          }
          localError = null
          onSubmit(reason.trim())
        },
        enabled = !isSubmitting,
        colors = ButtonDefaults.buttonColors(containerColor = FixflyBrand.Rose),
        modifier = Modifier.testTag("confirm_cancel_task_button")
      ) {
        if (isSubmitting) {
          CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
        } else {
          Text("Confirm Cancel")
        }
      }
    },
    dismissButton = {
      TextButton(onClick = onDismiss, enabled = !isSubmitting) {
        Text("Keep Task")
      }
    }
  )
}
