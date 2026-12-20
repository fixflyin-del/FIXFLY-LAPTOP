'use strict';

const db = require('./db');

const ENGINEER_SHARE_PERCENT = 50;
const ALLOWED_COLLECTION_MODES = ['Cash', 'UPI', 'Payment Pending'];
const NEW_TASK_STATUSES = ['New', 'Confirmed', 'In Progress'];

function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function computeEngineerEarning(finalBillingAmount) {
  const clean = roundMoney(finalBillingAmount);
  if (clean <= 0) return 0;
  return roundMoney((clean * ENGINEER_SHARE_PERCENT) / 100);
}

function normalizeEngineerLoginId(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const digits = str.replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length >= 10 && digits.length <= 15 && /^[\d+\-\s()]+$/.test(str)) {
    return digits;
  }
  return str.toLowerCase();
}

function normalizeCollectionMode(rawMode) {
  const val = String(rawMode || '').trim().toLowerCase();
  if (val === 'cash') {
    return {
      collectionMode: 'Cash',
      paymentStatus: 'Collected',
      invoicePaymentStatus: 'Paid'
    };
  }
  if (val === 'upi') {
    return {
      collectionMode: 'UPI',
      paymentStatus: 'Collected',
      invoicePaymentStatus: 'Paid'
    };
  }
  if (val === 'payment pending' || val === 'pending' || val === 'unpaid') {
    return {
      collectionMode: 'Payment Pending',
      paymentStatus: 'Pending',
      invoicePaymentStatus: 'Unpaid'
    };
  }
  return null;
}

function sanitizeEngineerForAdmin(eng) {
  if (!eng || typeof eng !== 'object') return null;
  const clone = Object.assign({}, eng);
  const hasCreds = Boolean(clone.passwordHash || clone.hasCredentials);
  delete clone.passwordHash;
  clone.hasCredentials = hasCreds;
  clone.loginId = clone.loginId || normalizeEngineerLoginId(clone.phone || '');
  return clone;
}

function sanitizeEngineerForVendor(eng) {
  if (!eng || typeof eng !== 'object') return null;
  return {
    id: String(eng.id || ''),
    name: String(eng.name || 'Fixfly Engineer').trim(),
    phone: String(eng.phone || '').trim(),
    email: String(eng.email || '').trim().toLowerCase(),
    loginId: String(eng.loginId || normalizeEngineerLoginId(eng.phone || '')),
    city: String(eng.city || '').trim(),
    specialty: String(eng.specialty || 'Laptop & Desktop Repair').trim(),
    designation: String(eng.designation || '').trim(),
    experience: String(eng.experience || '').trim(),
    serviceArea: String(eng.serviceArea || '').trim(),
    active: eng.active !== false
  };
}

function getTaskBucket(status) {
  const st = String(status || 'New').trim();
  if (st === 'Completed') return 'completed';
  if (st === 'Rescheduled') return 'rescheduled';
  if (st === 'Cancelled') return 'cancelled';
  return 'new';
}

function buildServiceSummary(booking) {
  const b = booking || {};
  const parts = [];
  if (b.serviceTitle || b.serviceName) parts.push(String(b.serviceTitle || b.serviceName).trim());
  const device = [b.deviceCategory, b.deviceModel].filter(Boolean).join(' • ');
  if (device) parts.push(device);
  if (b.issueSummary) parts.push(String(b.issueSummary).trim());
  return parts.join(' — ') || 'Doorstep Laptop Repair';
}

function resolveBookingBillingParts(booking, overrides = {}) {
  const b = booking || {};
  const hasFinalOverride = overrides.finalBillingAmount != null && Number.isFinite(Number(overrides.finalBillingAmount));
  const finalBillingAmount = roundMoney(
    Math.max(0, hasFinalOverride ? Number(overrides.finalBillingAmount) : Number(b.grandTotal || 0))
  );
  const rawServiceCharge = overrides.serviceCharge != null
    ? Number(overrides.serviceCharge)
    : Number(b.serviceCharge != null ? b.serviceCharge : finalBillingAmount);
  const rawSpareCharge = overrides.sparePartsCharge != null
    ? Number(overrides.sparePartsCharge)
    : Number(b.sparePartsCharge != null ? b.sparePartsCharge : (b.otherCharges || 0));

  const serviceCharge = roundMoney(Math.max(0, Number.isFinite(rawServiceCharge) ? rawServiceCharge : 0));
  const sparePartsCharge = roundMoney(Math.max(0, Number.isFinite(rawSpareCharge) ? rawSpareCharge : 0));
  return {
    serviceCharge,
    sparePartsCharge,
    finalBillingAmount
  };
}

function deriveCollectionFields(booking, overrides = {}) {
  const rawMode = overrides.collectionMode || booking.engineerCollectionMode || booking.paymentMethod || '';
  const parsed = normalizeCollectionMode(rawMode);
  if (parsed) return parsed;
  const paid = Number(booking.amountPaid || 0);
  const total = Number(booking.grandTotal || 0);
  if (String(booking.paymentStatus || '').toLowerCase() === 'paid' || (total > 0 && paid >= total)) {
    return {
      collectionMode: String(booking.paymentMethod || 'Cash').trim() || 'Cash',
      paymentStatus: 'Collected',
      invoicePaymentStatus: 'Paid'
    };
  }
  return {
    collectionMode: 'Payment Pending',
    paymentStatus: 'Pending',
    invoicePaymentStatus: 'Unpaid'
  };
}

/**
 * Upserts a deterministic 1-to-1 earning ledger document keyed by booking.id.
 * Prevents duplicate counting across retries, edits, or re-completions.
 */
async function upsertEngineerEarningLedger(booking, overrides = {}) {
  if (!booking || !booking.id) return null;
  const now = new Date().toISOString();

  if (booking.status !== 'Completed' || !booking.assignedEngineerId) {
    await reverseEngineerEarningLedger(booking.id, 'Task is not in Completed state for an assigned engineer.');
    return null;
  }

  const billing = resolveBookingBillingParts(booking, overrides);
  const engineerEarning = computeEngineerEarning(billing.finalBillingAmount);
  const paymentInfo = deriveCollectionFields(booking, overrides);

  const entry = {
    bookingId: booking.id,
    bookingCode: String(booking.bookingCode || '').trim(),
    engineerId: String(booking.assignedEngineerId).trim(),
    engineerName: String(booking.assignedEngineerName || 'Fixfly Engineer').trim(),
    customerName: String(booking.customerName || 'Customer').trim(),
    serviceType: String(booking.serviceTitle || booking.serviceName || 'Doorstep Laptop Repair').trim(),
    deviceSummary: [booking.deviceCategory, booking.deviceModel].filter(Boolean).join(' • ') || 'Laptop',
    issueDescription: String(booking.issueSummary || 'General service / inspection').trim(),
    serviceSummary: buildServiceSummary(booking),
    serviceCharge: billing.serviceCharge,
    sparePartsCharge: billing.sparePartsCharge,
    finalBillingAmount: billing.finalBillingAmount,
    earningPercent: ENGINEER_SHARE_PERCENT,
    engineerEarning,
    collectionMode: paymentInfo.collectionMode,
    paymentStatus: paymentInfo.paymentStatus,
    resolutionNote: String(overrides.resolutionNote != null ? overrides.resolutionNote : (booking.resolutionNote || '')).trim(),
    completedAt: String(overrides.completedAt || booking.completedAt || now),
    status: 'active',
    reversedAt: null,
    reversalReason: '',
    reopenCount: Number(booking.reopenCount || 0),
    updatedAt: now
  };

  return db.setDoc('engineerEarnings', booking.id, entry, false);
}

async function reverseEngineerEarningLedger(bookingId, reason = 'Task reopened by Admin') {
  if (!bookingId) return null;
  const existing = await db.getDoc('engineerEarnings', bookingId);
  if (!existing) return null;
  const now = new Date().toISOString();
  return db.setDoc('engineerEarnings', bookingId, {
    status: 'reversed',
    reversedAt: now,
    reversalReason: String(reason || 'Reversed').trim(),
    updatedAt: now
  }, true);
}

async function deleteEngineerEarningLedger(bookingId) {
  if (!bookingId) return false;
  const existing = await db.getDoc('engineerEarnings', bookingId);
  if (!existing) return false;
  await db.deleteDoc('engineerEarnings', bookingId);
  return true;
}

/**
 * Computes strictly isolated, duplicate-free 50% earnings report for a single engineer.
 * Reconciles against live bookings so reopened, cancelled, reassigned, or edited tasks
 * are always reflected with 100% accuracy.
 */
async function getEngineerEarningsReport(engineerId) {
  const cleanEngId = String(engineerId || '').trim();
  if (!cleanEngId) {
    return {
      totalBillingAmount: 0,
      totalEngineerEarning: 0,
      completedTasksCount: 0,
      earningPercent: ENGINEER_SHARE_PERCENT,
      items: []
    };
  }

  const [ledgerRows, allBookings] = await Promise.all([
    db.queryWhere('engineerEarnings', 'engineerId', cleanEngId),
    db.queryWhere('bookings', 'assignedEngineerId', cleanEngId)
  ]);

  const bookingById = new Map();
  for (const b of allBookings) {
    if (b && b.id) bookingById.set(b.id, b);
  }

  const byBookingId = new Map();

  // First load active ledger entries that match a currently Completed booking for this engineer
  for (const entry of ledgerRows) {
    if (!entry || !entry.bookingId || entry.status !== 'active') continue;
    const liveBooking = bookingById.get(entry.bookingId);
    if (!liveBooking || liveBooking.status !== 'Completed' || liveBooking.assignedEngineerId !== cleanEngId) {
      continue;
    }
    const billing = resolveBookingBillingParts(liveBooking, {
      finalBillingAmount: liveBooking.grandTotal != null ? liveBooking.grandTotal : entry.finalBillingAmount,
      serviceCharge: liveBooking.serviceCharge != null ? liveBooking.serviceCharge : entry.serviceCharge,
      sparePartsCharge: liveBooking.sparePartsCharge != null ? liveBooking.sparePartsCharge : entry.sparePartsCharge
    });
    const earning = computeEngineerEarning(billing.finalBillingAmount);
    const payInfo = deriveCollectionFields(liveBooking, { collectionMode: liveBooking.engineerCollectionMode || entry.collectionMode });

    byBookingId.set(entry.bookingId, {
      bookingId: liveBooking.id,
      bookingCode: String(liveBooking.bookingCode || entry.bookingCode || ''),
      customerName: String(liveBooking.customerName || entry.customerName || 'Customer'),
      serviceType: String(liveBooking.serviceTitle || liveBooking.serviceName || entry.serviceType || 'Doorstep Laptop Repair'),
      deviceSummary: [liveBooking.deviceCategory, liveBooking.deviceModel].filter(Boolean).join(' • ') || entry.deviceSummary || 'Laptop',
      issueDescription: String(liveBooking.issueSummary || entry.issueDescription || 'General service / inspection'),
      serviceSummary: buildServiceSummary(liveBooking),
      completedAt: String(liveBooking.completedAt || entry.completedAt || liveBooking.updatedAt || ''),
      serviceCharge: billing.serviceCharge,
      sparePartsCharge: billing.sparePartsCharge,
      finalBillingAmount: billing.finalBillingAmount,
      earningPercent: ENGINEER_SHARE_PERCENT,
      engineerEarning: earning,
      collectionMode: payInfo.collectionMode,
      paymentStatus: payInfo.paymentStatus,
      resolutionNote: String(liveBooking.resolutionNote || entry.resolutionNote || '')
    });
  }

  // Reconcile any Completed booking assigned to this engineer that pre-dated the ledger
  for (const b of allBookings) {
    if (!b || b.status !== 'Completed' || byBookingId.has(b.id)) continue;
    const billing = resolveBookingBillingParts(b);
    const earning = computeEngineerEarning(billing.finalBillingAmount);
    const payInfo = deriveCollectionFields(b);
    byBookingId.set(b.id, {
      bookingId: b.id,
      bookingCode: String(b.bookingCode || ''),
      customerName: String(b.customerName || 'Customer'),
      serviceType: String(b.serviceTitle || b.serviceName || 'Doorstep Laptop Repair'),
      deviceSummary: [b.deviceCategory, b.deviceModel].filter(Boolean).join(' • ') || 'Laptop',
      issueDescription: String(b.issueSummary || 'General service / inspection'),
      serviceSummary: buildServiceSummary(b),
      completedAt: String(b.completedAt || b.updatedAt || b.createdAt || ''),
      serviceCharge: billing.serviceCharge,
      sparePartsCharge: billing.sparePartsCharge,
      finalBillingAmount: billing.finalBillingAmount,
      earningPercent: ENGINEER_SHARE_PERCENT,
      engineerEarning: earning,
      collectionMode: payInfo.collectionMode,
      paymentStatus: payInfo.paymentStatus,
      resolutionNote: String(b.resolutionNote || '')
    });
  }

  const items = Array.from(byBookingId.values()).sort((a, b) =>
    String(b.completedAt || '').localeCompare(String(a.completedAt || ''))
  );

  const totalBillingAmount = roundMoney(items.reduce((sum, item) => sum + Number(item.finalBillingAmount || 0), 0));
  const totalEngineerEarning = roundMoney(items.reduce((sum, item) => sum + Number(item.engineerEarning || 0), 0));

  return {
    totalBillingAmount,
    totalEngineerEarning,
    completedTasksCount: items.length,
    earningPercent: ENGINEER_SHARE_PERCENT,
    items
  };
}

/**
 * STRICT SERVER-SIDE ALLOWLIST PROJECTOR FOR FIXFLY VENDOR
 * Physically strips Customer Email, Customer Phone, WhatsApp links, Call actions,
 * Private Admin Notes, Task Expenses/Admin Profit, and other engineers' info.
 */
function projectVendorTask(booking, options = {}) {
  const b = booking || {};
  const isCompleted = b.status === 'Completed';
  const deviceSummary = [b.deviceCategory, b.deviceModel].filter(Boolean).join(' • ') || 'Laptop';
  const serviceType = String(b.serviceTitle || b.serviceName || 'Doorstep Laptop Repair').trim();
  const detailParts = [
    `Device: ${deviceSummary}`,
    `Service: ${serviceType}`
  ];
  if (b.isWarrantySupport || b.bookingType === 'Warranty Support') {
    detailParts.push(`Warranty Support Booking${b.coveredItemName ? ` (${b.coveredItemName})` : ''}`);
  }
  if (b.preferredDateLabel || b.preferredDate) {
    detailParts.push(`Visit: ${b.preferredDateLabel || b.preferredDate}${b.preferredTime ? ' • ' + b.preferredTime : ''}`);
  }

  const projected = {
    id: String(b.id || ''),
    bookingCode: String(b.bookingCode || ''),
    status: String(b.status || 'New'),
    bucket: getTaskBucket(b.status),
    customerName: String(b.customerName || 'Customer').trim(),
    serviceType,
    deviceCategory: String(b.deviceCategory || 'Laptop').trim(),
    deviceModel: String(b.deviceModel || '').trim(),
    deviceSummary,
    issueDescription: String(b.issueSummary || 'General service / inspection').trim(),
    serviceDetails: detailParts.join('\n'),
    customerAddress: String(b.serviceAddress || '').trim(),
    visitDate: String(b.preferredDate || '').trim(),
    visitDateLabel: String(b.preferredDateLabel || b.preferredDate || 'Flexible / Earliest Available').trim(),
    visitTime: String(b.preferredTime || '').trim(),
    adminAssignmentNote: String(b.adminAssignmentNote || '').trim(),
    rescheduleNote: String(b.rescheduleNote || '').trim(),
    cancellationReason: b.status === 'Cancelled' ? String(b.cancellationReason || '').trim() : '',
    cancellationCustomerNote: b.status === 'Cancelled' ? String(b.cancellationCustomerNote || '').trim() : '',
    resolutionNote: isCompleted ? String(b.resolutionNote || '').trim() : '',
    reopenCount: Number(b.reopenCount || 0),
    createdAt: String(b.createdAt || ''),
    updatedAt: String(b.updatedAt || ''),
    completedAt: isCompleted ? String(b.completedAt || '') : '',
    cancelledAt: b.status === 'Cancelled' ? String(b.cancelledAt || '') : '',
    vendorAcceptedAt: String(b.vendorAcceptedAt || ''),
    needsAcceptance: Boolean(b.assignedEngineerId && !b.vendorAcceptedAt && !['Completed', 'Cancelled'].includes(b.status))
  };

  // Direct Call & WhatsApp quick action links for the assigned engineer on active bookings only
  // (never exposed on Completed/Cancelled tasks; keeps raw customerPhone / customerEmail out of payload)
  const isClosedTask = isCompleted || b.status === 'Cancelled';
  const rawDial = normalizeEngineerLoginId(b.customerPhone || b.customerPhoneE164 || b.customerWhatsapp || '');
  if (!isClosedTask && rawDial.length === 10 && options.includeContactActions !== false) {
    const waText = `Hello ${projected.customerName}, I am the Fixfly service engineer assigned to your booking ${projected.bookingCode} (${projected.deviceSummary}).`;
    projected.contactCallUrl = `tel:+91${rawDial}`;
    projected.contactWhatsappUrl = `https://wa.me/91${rawDial}?text=${encodeURIComponent(waText)}`;
  }

  // Financial breakdown is only returned when explicitly requested for Completed task / Earning Details
  if (isCompleted && options.includeCompletedFinancials !== false) {
    const billing = resolveBookingBillingParts(b);
    const payInfo = deriveCollectionFields(b);
    projected.invoiceNumber = String(b.invoiceNumber || '').trim();
    projected.serviceCharge = billing.serviceCharge;
    projected.sparePartsCharge = billing.sparePartsCharge;
    projected.otherCharges = roundMoney(b.otherCharges || 0);
    projected.discount = roundMoney(b.discount || 0);
    projected.finalBillingAmount = billing.finalBillingAmount;
    projected.amountPaid = roundMoney(b.amountPaid != null ? b.amountPaid : billing.finalBillingAmount);
    projected.balanceDue = roundMoney(b.balanceDue != null ? b.balanceDue : 0);
    projected.earningPercent = ENGINEER_SHARE_PERCENT;
    projected.engineerEarning = computeEngineerEarning(billing.finalBillingAmount);
    projected.collectionMode = payInfo.collectionMode;
    projected.paymentStatus = payInfo.paymentStatus;
    projected.serviceWarrantyLabel = String(b.serviceWarrantyLabel || 'No Warranty').trim();
    projected.serviceWarrantyExpiry = String(b.serviceWarrantyExpiry || '').trim();
  }

  return projected;
}

/**
 * Emits a tiny, strictly PII-free 1-document alert signal when Admin assigns
 * (or reopens & assigns) a task to an engineer.
 * Tracks unaccepted task IDs so ringing continues until the engineer taps Accept Task.
 */
function buildPendingSignalTaskEntry(booking, signalVersion, assignedAtIso) {
  const deviceSummary = [booking.deviceCategory, booking.deviceModel].filter(Boolean).join(' • ') || 'Laptop';
  return {
    taskId: String(booking.id || ''),
    bookingCode: String(booking.bookingCode || ''),
    customerName: String(booking.customerName || 'Customer').trim(),
    deviceSummary,
    issueSummary: String(booking.issueSummary || 'New repair task assigned').trim().slice(0, 140),
    visitDateLabel: String(booking.preferredDateLabel || booking.preferredDate || 'Flexible').trim(),
    visitTime: String(booking.preferredTime || '').trim(),
    assignedAt: String(assignedAtIso || new Date().toISOString()),
    signalVersion: Number(signalVersion || Date.now())
  };
}

async function emitEngineerAssignmentSignal(booking, reason = 'assigned') {
  if (!booking || !booking.assignedEngineerId) return null;
  const engId = String(booking.assignedEngineerId).trim();
  if (!engId) return null;
  const nowIso = new Date().toISOString();
  const deviceSummary = [booking.deviceCategory, booking.deviceModel].filter(Boolean).join(' • ') || 'Laptop';
  const prev = await db.getDoc('engineerAlertSignal', engId);
  const prevVer = prev && Number.isFinite(Number(prev.signalVersion)) ? Number(prev.signalVersion) : 0;
  const signalVersion = Math.max(Date.now(), prevVer + 1);

  const prevPending = Array.isArray(prev && prev.pendingAcceptTasks) ? prev.pendingAcceptTasks : [];
  const nextEntry = buildPendingSignalTaskEntry(booking, signalVersion, nowIso);
  const pendingAcceptTasks = [nextEntry]
    .concat(prevPending.filter(item => item && item.taskId && item.taskId !== nextEntry.taskId))
    .slice(0, 25);

  return db.setDoc('engineerAlertSignal', engId, {
    engineerId: engId,
    latestTaskId: String(booking.id || ''),
    latestBookingCode: String(booking.bookingCode || ''),
    customerName: String(booking.customerName || 'Customer').trim(),
    deviceSummary,
    issueSummary: String(booking.issueSummary || 'New repair task assigned').trim().slice(0, 140),
    reason: String(reason || 'assigned').trim(),
    assignedAt: nowIso,
    acceptedAt: null,
    ringPending: pendingAcceptTasks.length > 0,
    pendingAcceptCount: pendingAcceptTasks.length,
    pendingAcceptTasks,
    signalVersion,
    updatedAt: nowIso
  }, false);
}

async function removeTaskFromSignalQueue(engineerId, bookingId, { markAccepted = false } = {}) {
  const cleanEngId = String(engineerId || '').trim();
  const cleanBookingId = String(bookingId || '').trim();
  if (!cleanEngId) return null;
  const prev = await db.getDoc('engineerAlertSignal', cleanEngId);
  if (!prev) return null;

  const nowIso = new Date().toISOString();
  const prevPending = Array.isArray(prev.pendingAcceptTasks) ? prev.pendingAcceptTasks : [];
  let remaining = prevPending.filter(item => item && item.taskId && item.taskId !== cleanBookingId);

  // Backwards compatibility if prev existed without pendingAcceptTasks array
  if (prevPending.length === 0 && prev.latestTaskId && prev.latestTaskId === cleanBookingId && !prev.acceptedAt) {
    remaining = [];
  }

  const head = remaining[0] || null;
  const prevVer = Number.isFinite(Number(prev.signalVersion)) ? Number(prev.signalVersion) : 0;
  const nextVer = Math.max(Date.now(), prevVer + 1);

  return db.setDoc('engineerAlertSignal', cleanEngId, {
    engineerId: cleanEngId,
    latestTaskId: head ? head.taskId : (markAccepted ? '' : String(prev.latestTaskId || '')),
    latestBookingCode: head ? head.bookingCode : (markAccepted ? '' : String(prev.latestBookingCode || '')),
    customerName: head ? head.customerName : String(prev.customerName || 'Customer'),
    deviceSummary: head ? head.deviceSummary : String(prev.deviceSummary || 'Laptop'),
    issueSummary: head ? head.issueSummary : String(prev.issueSummary || 'New repair task assigned'),
    reason: head ? String(prev.reason || 'assigned') : (markAccepted ? 'accepted' : 'cleared'),
    assignedAt: head ? head.assignedAt : String(prev.assignedAt || ''),
    acceptedAt: remaining.length === 0 ? nowIso : null,
    ringPending: remaining.length > 0,
    pendingAcceptCount: remaining.length,
    pendingAcceptTasks: remaining,
    signalVersion: nextVer,
    updatedAt: nowIso
  }, false);
}

async function acceptEngineerAssignmentSignal(engineerId, bookingId) {
  return removeTaskFromSignalQueue(engineerId, bookingId, { markAccepted: true });
}

async function clearTaskFromEngineerSignal(engineerId, bookingId) {
  return removeTaskFromSignalQueue(engineerId, bookingId, { markAccepted: false });
}

async function getEngineerAssignmentSignal(engineerId) {
  const cleanId = String(engineerId || '').trim();
  if (!cleanId) return null;
  const doc = await db.getDoc('engineerAlertSignal', cleanId);
  if (!doc) return null;
  const pendingAcceptTasks = Array.isArray(doc.pendingAcceptTasks) ? doc.pendingAcceptTasks : [];
  const hasExplicitPending = Array.isArray(doc.pendingAcceptTasks);
  const ringPending = hasExplicitPending
    ? pendingAcceptTasks.length > 0
    : Boolean(doc.latestTaskId && !doc.acceptedAt);
  return {
    engineerId: String(doc.engineerId || cleanId),
    latestTaskId: String(doc.latestTaskId || ''),
    latestBookingCode: String(doc.latestBookingCode || ''),
    customerName: String(doc.customerName || 'Customer'),
    deviceSummary: String(doc.deviceSummary || 'Laptop'),
    issueSummary: String(doc.issueSummary || 'New repair task assigned'),
    reason: String(doc.reason || 'assigned'),
    assignedAt: String(doc.assignedAt || ''),
    acceptedAt: doc.acceptedAt ? String(doc.acceptedAt) : null,
    ringPending,
    pendingAcceptCount: hasExplicitPending ? pendingAcceptTasks.length : (ringPending ? 1 : 0),
    pendingAcceptTasks,
    signalVersion: Number(doc.signalVersion || 0)
  };
}

module.exports = {
  ENGINEER_SHARE_PERCENT,
  ALLOWED_COLLECTION_MODES,
  NEW_TASK_STATUSES,
  roundMoney,
  computeEngineerEarning,
  normalizeEngineerLoginId,
  normalizeCollectionMode,
  sanitizeEngineerForAdmin,
  sanitizeEngineerForVendor,
  getTaskBucket,
  buildServiceSummary,
  upsertEngineerEarningLedger,
  reverseEngineerEarningLedger,
  deleteEngineerEarningLedger,
  getEngineerEarningsReport,
  projectVendorTask,
  emitEngineerAssignmentSignal,
  acceptEngineerAssignmentSignal,
  clearTaskFromEngineerSignal,
  getEngineerAssignmentSignal
};
