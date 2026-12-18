package com.flixfy.vendor.data

import java.text.NumberFormat
import java.util.Locale

enum class TaskBucket(val apiKey: String, val label: String) {
  NEW("new", "New Tasks"),
  COMPLETED("completed", "Completed Tasks"),
  RESCHEDULED("rescheduled", "Rescheduled Tasks"),
  CANCELLED("cancelled", "Cancelled Tasks")
}

enum class PaymentCollectionMode(val apiValue: String, val displayLabel: String) {
  CASH("Cash", "Cash"),
  UPI("UPI", "UPI"),
  PENDING("Payment Pending", "Payment Pending")
}

data class EngineerProfile(
  val id: String,
  val name: String,
  val loginId: String,
  val city: String,
  val specialty: String,
  val active: Boolean
)

data class EarningsSummary(
  val totalBillingAmount: Double = 0.0,
  val totalEngineerEarning: Double = 0.0,
  val completedTasksCount: Int = 0,
  val earningPercent: Int = 50
)

data class TaskCounts(
  val newTasks: Int = 0,
  val completedTasks: Int = 0,
  val rescheduledTasks: Int = 0,
  val cancelledTasks: Int = 0
)

/**
 * Strictly isolated Vendor Task model.
 * Intentionally omits customer email, customer phone, WhatsApp links, and admin-private fields.
 */
data class VendorTask(
  val id: String,
  val bookingCode: String,
  val status: String,
  val bucket: String,
  val customerName: String,
  val serviceType: String,
  val deviceCategory: String,
  val deviceModel: String,
  val deviceSummary: String,
  val issueDescription: String,
  val serviceDetails: String,
  val customerAddress: String,
  val visitDate: String,
  val visitDateLabel: String,
  val visitTime: String,
  val adminAssignmentNote: String,
  val cancellationReason: String,
  val resolutionNote: String,
  val reopenCount: Int,
  val createdAt: String,
  val updatedAt: String,
  val completedAt: String,
  val cancelledAt: String,
  val vendorAcceptedAt: String = "",
  val needsAcceptance: Boolean = false,
  // Read-only financial breakdown present only for completed tasks
  val serviceCharge: Double? = null,
  val sparePartsCharge: Double? = null,
  val finalBillingAmount: Double? = null,
  val earningPercent: Int? = null,
  val engineerEarning: Double? = null,
  val collectionMode: String? = null,
  val paymentStatus: String? = null
) {
  val canEngineerAct: Boolean
    get() = status != "Completed" && status != "Cancelled"
}

data class EarningItem(
  val bookingId: String,
  val bookingCode: String,
  val customerName: String,
  val serviceType: String,
  val deviceSummary: String,
  val issueDescription: String,
  val serviceSummary: String,
  val completedAt: String,
  val serviceCharge: Double,
  val sparePartsCharge: Double,
  val finalBillingAmount: Double,
  val earningPercent: Int,
  val engineerEarning: Double,
  val collectionMode: String,
  val paymentStatus: String,
  val resolutionNote: String
)

data class EarningsReport(
  val totalBillingAmount: Double = 0.0,
  val totalEngineerEarning: Double = 0.0,
  val completedTasksCount: Int = 0,
  val earningPercent: Int = 50,
  val items: List<EarningItem> = emptyList()
)

data class DashboardPayload(
  val engineer: EngineerProfile,
  val earningsSummary: EarningsSummary,
  val taskCounts: TaskCounts
)

data class LoginPayload(
  val token: String,
  val engineer: EngineerProfile
)

/**
 * Lightweight 1-document alert signal emitted when Admin assigns a task to this engineer.
 * Strictly omits customer phone, email, and admin-private fields.
 */
data class VendorAlertSignal(
  val engineerId: String = "",
  val latestTaskId: String = "",
  val latestBookingCode: String = "",
  val customerName: String = "Customer",
  val deviceSummary: String = "Laptop",
  val issueSummary: String = "New repair task assigned",
  val reason: String = "assigned",
  val assignedAt: String = "",
  val signalVersion: Long = 0L,
  val ringPending: Boolean = false,
  val pendingAcceptCount: Int = 0
)

fun formatInr(amount: Double): String {
  val nf = NumberFormat.getNumberInstance(Locale("en", "IN"))
  nf.maximumFractionDigits = if (amount % 1.0 == 0.0) 0 else 2
  nf.minimumFractionDigits = 0
  return "₹${nf.format(amount)}"
}

fun formatShortDate(isoOrYmd: String): String {
  val raw = isoOrYmd.trim()
  if (raw.isEmpty()) return "Flexible"
  val datePart = if (raw.length >= 10) raw.substring(0, 10) else raw
  val parts = datePart.split("-")
  if (parts.size == 3) {
    val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    val mIdx = (parts[1].toIntOrNull() ?: 1) - 1
    val mName = months.getOrElse(mIdx) { parts[1] }
    return "${parts[2]} $mName ${parts[0]}"
  }
  return raw
}
