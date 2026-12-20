'use strict';

const crypto = require('crypto');
const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const {
  WARRANTY_BY_CODE,
  getAppBaseUrl,
  getTodayIstYmd,
  computeWarrantyDates
} = require('./_lib/config');
const {
  readJsonBody,
  parseQuery,
  sendJson,
  sendError,
  setCommonHeaders,
  getIdempotencyKey
} = require('./_lib/http');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent, sendVendorLoginOtpWhatsapp } = require('./_lib/notifications');
const {
  ENGINEER_SHARE_PERCENT,
  roundMoney,
  computeEngineerEarning,
  normalizeCollectionMode,
  sanitizeEngineerForVendor,
  getTaskBucket,
  upsertEngineerEarningLedger,
  reverseEngineerEarningLedger,
  getEngineerEarningsReport,
  projectVendorTask,
  acceptEngineerAssignmentSignal,
  clearTaskFromEngineerSignal,
  getEngineerAssignmentSignal
} = require('./_lib/vendorEarnings');

const VENDOR_PORTAL_VERSION = '20261219a';
const VENDOR_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const VENDOR_OTP_RESEND_COOLDOWN_MS = 20 * 1000; // 20 seconds
const VENDOR_OTP_MAX_ATTEMPTS = 5;

function extractStrictPhone10(raw) {
  const s = String(raw || '').trim();
  if (!/^\d{10}$/.test(s) || /^0{10}$/.test(s)) return '';
  return s;
}

function hashVendorOtp(otp, saltHex) {
  return crypto.createHmac('sha256', String(saltHex)).update(String(otp)).digest('hex');
}

function verifyVendorOtpHash(otp, saltHex, expectedHex) {
  if (!saltHex || !expectedHex) return false;
  const actualHex = hashVendorOtp(otp, saltHex);
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function requireActiveVendor(req) {
  const session = auth.getVendorSession(req);
  if (!session || !session.engineerId) return null;
  const eng = await db.getDoc('engineers', session.engineerId);
  if (!eng || eng.active === false) return null;
  return {
    session,
    engineer: sanitizeEngineerForVendor(eng)
  };
}

function buildCustomerRecordForNotify(booking, dbCust) {
  return Object.assign({
    id: booking.customerId,
    name: booking.customerName,
    phoneE164: booking.customerPhoneE164,
    phoneDisplay: booking.customerPhone,
    email: booking.customerEmail
  }, dbCust || {}, {
    email: (dbCust && dbCust.email) || booking.customerEmail || '',
    phoneE164: (dbCust && dbCust.phoneE164) || booking.customerPhoneE164 || '',
    phoneDisplay: (dbCust && dbCust.phoneDisplay) || booking.customerPhone || ''
  });
}

/**
 * Exact parity with Admin's validateAndComputeBilling in api/bookings.js,
 * while remaining backwards compatible with legacy simple vendor completion payloads
 * (sparePartsCharge + collectionMode).
 */
function validateAndComputeVendorBilling(body, todayYmd = getTodayIstYmd()) {
  const isAdminParityPayload =
    Array.isArray(body.spares) ||
    body.markPaidInFull !== undefined ||
    body.serviceWarrantyCode !== undefined ||
    body.discount !== undefined ||
    body.otherCharges !== undefined ||
    !body.collectionMode;

  if (isAdminParityPayload) {
    const sparesInput = Array.isArray(body.spares) ? body.spares : [];
    const items = [];
    let sparesTotal = 0;

    for (let i = 0; i < sparesInput.length; i++) {
      const row = sparesInput[i] || {};
      const partName = String(row.partName || '').trim();
      if (!partName) continue;
      const quantity = Math.max(1, Math.round(Number(row.quantity || 1)));
      const unitPrice = roundMoney(row.unitPrice);
      if (unitPrice < 0 || unitPrice > 500000) {
        throw new Error('Spare part unit price must be between ₹0 and ₹5,00,000.');
      }
      const warrantyCode = String(row.warrantyCode || 'none');
      if (!WARRANTY_BY_CODE[warrantyCode]) {
        throw new Error(`Invalid warranty option "${warrantyCode}" for "${partName}". Allowed: No Warranty, 30 days, 90 days, 180 days, 1 year, 5 years.`);
      }
      const w = computeWarrantyDates(warrantyCode, todayYmd);
      const lineTotal = roundMoney(quantity * unitPrice);
      sparesTotal = roundMoney(sparesTotal + lineTotal);
      items.push({
        sortOrder: i + 1,
        partName,
        quantity,
        unitPrice,
        lineTotal,
        warrantyCode: w.warrantyCode,
        warrantyLabel: w.warrantyLabel,
        warrantyStart: w.warrantyStart,
        warrantyExpiry: w.warrantyExpiry
      });
    }

    // If caller didn't send spares rows but sent numeric sparePartsCharge > 0
    if (items.length === 0 && Number(body.sparePartsCharge || 0) > 0) {
      const spareAmt = roundMoney(body.sparePartsCharge);
      if (spareAmt < 0 || spareAmt > 500000) {
        throw new Error('Please enter a valid non-negative spare parts charge.');
      }
      const w = computeWarrantyDates('30_days', todayYmd);
      sparesTotal = spareAmt;
      items.push({
        sortOrder: 1,
        partName: String(body.sparePartsNote || '').trim() || 'Spare Parts / Hardware Replacement',
        quantity: 1,
        unitPrice: spareAmt,
        lineTotal: spareAmt,
        warrantyCode: w.warrantyCode,
        warrantyLabel: w.warrantyLabel,
        warrantyStart: w.warrantyStart,
        warrantyExpiry: w.warrantyExpiry
      });
    }

    const serviceCharge = roundMoney(body.serviceCharge || 0);
    const otherCharges = roundMoney(body.otherCharges || 0);
    const discount = roundMoney(body.discount || 0);
    if (serviceCharge < 0 || otherCharges < 0 || discount < 0) {
      throw new Error('Billing amounts cannot be negative.');
    }
    if (serviceCharge > 500000 || otherCharges > 500000) {
      throw new Error('Billing amount exceeds allowed maximum.');
    }

    const serviceWarrantyCode = String(body.serviceWarrantyCode || 'none');
    if (!WARRANTY_BY_CODE[serviceWarrantyCode]) {
      throw new Error(`Invalid service warranty option "${serviceWarrantyCode}". Allowed: No Warranty, 30 days, 90 days, 180 days, 1 year, 5 years.`);
    }
    const sw = computeWarrantyDates(serviceWarrantyCode, todayYmd);

    const subtotal = roundMoney(sparesTotal + serviceCharge + otherCharges);
    const grandTotal = roundMoney(Math.max(0, subtotal - discount));
    const hasExplicitPaid = body.amountPaid !== undefined && body.amountPaid !== null && body.amountPaid !== '';
    const amountPaid = (body.markPaidInFull === true || !hasExplicitPaid)
      ? grandTotal
      : roundMoney(Math.max(0, Number(body.amountPaid || 0)));
    const balanceDue = roundMoney(Math.max(0, grandTotal - amountPaid));

    let paymentStatus = 'Paid';
    if (grandTotal > 0 && amountPaid === 0) paymentStatus = 'Unpaid';
    else if (grandTotal > 0 && amountPaid < grandTotal) paymentStatus = 'Partially Paid';

    const paymentMethod = String(body.paymentMethod || (paymentStatus === 'Paid' ? 'Paid' : 'Unpaid')).trim();
    const engineerCollectionMode = paymentStatus === 'Paid'
      ? (paymentMethod.toLowerCase() === 'upi' ? 'UPI' : 'Cash')
      : 'Payment Pending';
    const engineerPaymentStatus = paymentStatus === 'Paid' ? 'Collected' : 'Pending';

    return {
      isAdminParityPayload: true,
      items,
      sparesTotal,
      serviceCharge,
      otherCharges,
      subtotal,
      discount,
      grandTotal,
      amountPaid,
      balanceDue,
      paymentStatus,
      paymentMethod,
      engineerCollectionMode,
      engineerPaymentStatus,
      serviceWarrantyCode: sw.warrantyCode,
      serviceWarrantyLabel: sw.warrantyLabel,
      serviceWarrantyStart: sw.warrantyStart,
      serviceWarrantyExpiry: sw.warrantyExpiry
    };
  }

  // Legacy simple vendor completion payload (sparePartsCharge + collectionMode)
  const serviceCharge = roundMoney(body.serviceCharge);
  const sparePartsCharge = roundMoney(body.sparePartsCharge != null ? body.sparePartsCharge : 0);
  if (!Number.isFinite(serviceCharge) || serviceCharge < 0 || serviceCharge > 500000) {
    throw new Error('Please enter a valid non-negative service charge.');
  }
  if (!Number.isFinite(sparePartsCharge) || sparePartsCharge < 0 || sparePartsCharge > 500000) {
    throw new Error('Please enter a valid non-negative spare parts charge.');
  }
  const paymentModeInfo = normalizeCollectionMode(body.collectionMode || body.paymentMethod);
  if (!paymentModeInfo) {
    throw new Error('Please select a valid payment collection mode: Cash, UPI, or Payment Pending.');
  }

  const grandTotal = roundMoney(serviceCharge + sparePartsCharge);
  const amountPaid = paymentModeInfo.paymentStatus === 'Collected' ? grandTotal : 0;
  const balanceDue = roundMoney(Math.max(0, grandTotal - amountPaid));
  const sw = computeWarrantyDates('30_days', todayYmd);

  const items = [];
  if (sparePartsCharge > 0) {
    items.push({
      sortOrder: 1,
      partName: String(body.sparePartsNote || '').trim() || 'Spare Parts / Hardware Replacement',
      quantity: 1,
      unitPrice: sparePartsCharge,
      lineTotal: sparePartsCharge,
      warrantyCode: sw.warrantyCode,
      warrantyLabel: sw.warrantyLabel,
      warrantyStart: sw.warrantyStart,
      warrantyExpiry: sw.warrantyExpiry
    });
  }

  return {
    isAdminParityPayload: false,
    items,
    sparesTotal: sparePartsCharge,
    serviceCharge,
    otherCharges: 0,
    subtotal: grandTotal,
    discount: 0,
    grandTotal,
    amountPaid,
    balanceDue,
    paymentStatus: paymentModeInfo.invoicePaymentStatus,
    paymentMethod: paymentModeInfo.collectionMode,
    engineerCollectionMode: paymentModeInfo.collectionMode,
    engineerPaymentStatus: paymentModeInfo.paymentStatus,
    serviceWarrantyCode: sw.warrantyCode,
    serviceWarrantyLabel: sw.warrantyLabel,
    serviceWarrantyStart: sw.warrantyStart,
    serviceWarrantyExpiry: sw.warrantyExpiry
  };
}

function sanitizeInvoiceForVendor(invoice, itemsCount = 0) {
  if (!invoice || typeof invoice !== 'object') return null;
  return {
    id: String(invoice.id || ''),
    invoiceNumber: String(invoice.invoiceNumber || ''),
    invoiceType: String(invoice.invoiceType || 'Standard Service Invoice'),
    currency: String(invoice.currency || 'INR'),
    bookingId: String(invoice.bookingId || ''),
    bookingCode: String(invoice.bookingCode || ''),
    serviceCharge: roundMoney(invoice.serviceCharge || 0),
    otherCharges: roundMoney(invoice.otherCharges || 0),
    sparesTotal: roundMoney(invoice.sparesTotal || 0),
    subtotal: roundMoney(invoice.subtotal || 0),
    discount: roundMoney(invoice.discount || 0),
    grandTotal: roundMoney(invoice.grandTotal || 0),
    amountPaid: roundMoney(invoice.amountPaid || 0),
    balanceDue: roundMoney(invoice.balanceDue || 0),
    paymentStatus: String(invoice.paymentStatus || 'Paid'),
    paymentMethod: String(invoice.paymentMethod || 'Paid'),
    serviceWarrantyCode: String(invoice.serviceWarrantyCode || 'none'),
    serviceWarrantyLabel: String(invoice.serviceWarrantyLabel || 'No Warranty'),
    serviceWarrantyStart: String(invoice.serviceWarrantyStart || ''),
    serviceWarrantyExpiry: String(invoice.serviceWarrantyExpiry || ''),
    itemsCount,
    issuedAt: String(invoice.issuedAt || '')
  };
}

function sanitizeNotificationResultForVendor(notifications) {
  const wa = (notifications && notifications.whatsapp) || {};
  const em = (notifications && notifications.email) || {};
  return {
    whatsappStatus: wa.status || 'skipped',
    emailStatus: em.status || 'skipped'
  };
}

module.exports = async function vendorHandler(req, res) {
  if (req.method === 'OPTIONS') {
    setCommonHeaders(res);
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const q = parseQuery(req);
    const idemKey = getIdempotencyKey(req);

    // ==================== POST (LOGIN / LOGOUT / COMPLETE TASK) ====================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || q.action || '').trim();

      if (action === 'request_otp') {
        const phone10 = extractStrictPhone10(body.phone || body.loginId || '');
        if (!phone10) {
          return sendError(res, 400, 'Please enter a valid 10-digit registered mobile number.');
        }

        const engineer = await auth.findActiveEngineerByPhone10(phone10);
        if (!engineer) {
          return sendError(res, 404, 'This 10-digit mobile number is not registered as an active Fixfly Engineer. Contact Fixfly Admin.');
        }

        const nowMs = Date.now();
        const existingChallenge = await db.getDoc('vendorOtpChallenges', engineer.id);
        const cooldownMs = process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE !== undefined
          ? Math.max(0, Number(process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE) || 0)
          : VENDOR_OTP_RESEND_COOLDOWN_MS;
        if (existingChallenge && !existingChallenge.usedAt && existingChallenge.createdAtMs) {
          const elapsed = nowMs - Number(existingChallenge.createdAtMs);
          if (elapsed >= 0 && elapsed < cooldownMs) {
            const waitSec = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
            return sendError(res, 429, `Please wait ${waitSec}s before requesting another WhatsApp OTP.`);
          }
        }

        const otp = String(crypto.randomInt(100000, 1000000));
        const delivery = await sendVendorLoginOtpWhatsapp({ phone10, otp });
        if (!delivery.ok) {
          return sendError(res, delivery.pendingConfig ? 503 : 502, delivery.error || 'Could not send WhatsApp OTP. Please try again.');
        }

        const otpSalt = crypto.randomBytes(16).toString('hex');
        const otpHash = hashVendorOtp(otp, otpSalt);
        await db.setDoc('vendorOtpChallenges', engineer.id, {
          engineerId: engineer.id,
          phone10,
          otpSalt,
          otpHash,
          attempts: 0,
          maxAttempts: VENDOR_OTP_MAX_ATTEMPTS,
          usedAt: null,
          providerMessageId: delivery.providerMessageId || '',
          createdAtMs: nowMs,
          expiresAtMs: nowMs + VENDOR_OTP_TTL_MS,
          createdAt: new Date(nowMs).toISOString()
        });

        const firstName = String(engineer.name || 'Engineer').trim().split(/\s+/)[0] || 'Engineer';
        return sendJson(res, 200, {
          ok: true,
          phone10,
          maskedPhone: `+91 ${phone10.slice(0, 2)}••••${phone10.slice(-4)}`,
          engineerFirstName: firstName,
          expiresInSeconds: Math.floor(VENDOR_OTP_TTL_MS / 1000),
          resendAfterSeconds: Math.ceil(cooldownMs / 1000)
        });
      }

      if (action === 'verify_otp') {
        const phone10 = extractStrictPhone10(body.phone || body.loginId || '');
        const otp = String(body.otp || '').replace(/\D+/g, '');
        if (!phone10) {
          return sendError(res, 400, 'Please enter a valid 10-digit registered mobile number.');
        }
        if (!/^\d{6}$/.test(otp)) {
          return sendError(res, 400, 'Please enter the 6-digit WhatsApp OTP.');
        }

        const engineer = await auth.findActiveEngineerByPhone10(phone10);
        if (!engineer) {
          return sendError(res, 401, 'Engineer account is inactive or not found.');
        }

        const challenge = await db.getDoc('vendorOtpChallenges', engineer.id);
        if (!challenge || challenge.usedAt || !challenge.otpHash) {
          return sendError(res, 400, 'OTP not found or already used. Please request a fresh WhatsApp OTP.');
        }
        if (String(challenge.phone10 || '') !== phone10) {
          return sendError(res, 401, 'Mobile number does not match the OTP request.');
        }
        if (Date.now() > Number(challenge.expiresAtMs || 0)) {
          return sendError(res, 400, 'This OTP has expired. Please tap Resend OTP on WhatsApp.');
        }
        const prevAttempts = Number(challenge.attempts || 0);
        const maxAttempts = Number(challenge.maxAttempts || VENDOR_OTP_MAX_ATTEMPTS);
        if (prevAttempts >= maxAttempts) {
          return sendError(res, 429, 'Too many wrong OTP attempts. Please request a new WhatsApp OTP.');
        }

        const valid = verifyVendorOtpHash(otp, challenge.otpSalt, challenge.otpHash);
        if (!valid) {
          const nextAttempts = prevAttempts + 1;
          await db.setDoc('vendorOtpChallenges', engineer.id, {
            attempts: nextAttempts,
            lastFailedAt: new Date().toISOString()
          }, true);
          const remaining = Math.max(0, maxAttempts - nextAttempts);
          return sendError(
            res,
            401,
            remaining > 0
              ? `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
              : 'Too many wrong OTP attempts. Please request a new WhatsApp OTP.'
          );
        }

        // Single-use invalidation immediately on success
        await db.setDoc('vendorOtpChallenges', engineer.id, {
          usedAt: new Date().toISOString(),
          otpHash: '',
          otpSalt: ''
        }, true);

        const token = auth.signVendorSessionToken(engineer, auth.VENDOR_SESSION_TTL_MS);
        auth.setSessionCookie(res, auth.VENDOR_COOKIE_NAME, token, req, auth.VENDOR_SESSION_TTL_MS);
        return sendJson(res, 200, {
          ok: true,
          token,
          engineer,
          sessionPersistent: true
        });
      }

      if (action === 'login') {
        const loginId = String(body.loginId || body.phone || '').trim();
        const pin = String(body.pin !== undefined ? body.pin : (body.password || '')).trim();
        if (!loginId || !pin) {
          return sendError(res, 400, 'Please enter your registered mobile number and 4-digit numeric PIN.');
        }
        if (!/^\d{4}$/.test(pin)) {
          return sendError(res, 400, 'Vendor login PIN must be exactly 4 numeric digits (0-9).');
        }

        const engineer = await auth.authenticateEngineer(loginId, pin);
        if (!engineer) {
          return sendError(res, 401, 'Invalid mobile number or 4-digit PIN, or your engineer account is inactive.');
        }

        const token = auth.signVendorSessionToken(engineer, auth.VENDOR_SESSION_TTL_MS);
        auth.setSessionCookie(res, auth.VENDOR_COOKIE_NAME, token, req, auth.VENDOR_SESSION_TTL_MS);
        return sendJson(res, 200, {
          ok: true,
          token,
          engineer,
          sessionPersistent: true
        });
      }

      if (action === 'logout') {
        auth.clearSessionCookie(res, auth.VENDOR_COOKIE_NAME, req);
        return sendJson(res, 200, { ok: true });
      }

      const vendorCtx = await requireActiveVendor(req);
      if (!vendorCtx) {
        return sendError(res, 401, 'Engineer authentication required. Please sign in again.');
      }

      if (action === 'accept_task') {
        const bookingId = String(body.bookingId || '').trim();
        if (!bookingId) return sendError(res, 400, 'Booking ID is required.');
        const booking = await db.getDoc('bookings', bookingId);
        if (!booking) return sendError(res, 404, 'Assigned task not found.');
        if (booking.assignedEngineerId !== vendorCtx.engineer.id) {
          return sendError(res, 403, 'You can only accept tasks assigned to your engineer account.');
        }
        if (['Completed', 'Cancelled'].includes(booking.status)) {
          await clearTaskFromEngineerSignal(vendorCtx.engineer.id, booking.id).catch(() => {});
          return sendError(res, 400, 'Completed or cancelled tasks cannot be accepted.');
        }

        const now = new Date().toISOString();
        const nextStatus = booking.status === 'New' ? 'Confirmed' : booking.status;
        const updatedBooking = booking.vendorAcceptedAt
          ? booking
          : await db.setDoc('bookings', booking.id, {
              status: nextStatus,
              vendorAcceptedAt: now,
              vendorAcceptedBy: vendorCtx.engineer.name,
              updatedAt: now
            }, true);

        const updatedSignal = await acceptEngineerAssignmentSignal(vendorCtx.engineer.id, booking.id).catch(() => null);

        if (!booking.vendorAcceptedAt) {
          await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
            type: 'accepted_by_engineer',
            visibility: 'customer',
            actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
            note: `Engineer ${vendorCtx.engineer.name} accepted the task and is preparing for service.`,
            createdAt: now
          });

          await db.setDoc('adminNotifications', db.newId('anotif'), {
            type: 'vendor_task_accepted',
            title: `Task Accepted by ${vendorCtx.engineer.name}`,
            message: `${booking.bookingCode} accepted by ${vendorCtx.engineer.name}.`,
            bookingId: booking.id,
            bookingCode: booking.bookingCode || '',
            read: false,
            createdAt: now
          });
        }

        const finalSignal = updatedSignal || (await getEngineerAssignmentSignal(vendorCtx.engineer.id));
        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updatedBooking),
          ringPending: Boolean(finalSignal && finalSignal.ringPending),
          pendingAcceptCount: Number((finalSignal && finalSignal.pendingAcceptCount) || 0),
          signal: finalSignal
        });
      }

      if (action === 'complete') {
        if (idemKey) {
          const cached = await db.getIdempotencyRecord('complete:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 200, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const bookingId = String(body.bookingId || '').trim();
        if (!bookingId) return sendError(res, 400, 'Booking ID is required.');

        const booking = await db.getDoc('bookings', bookingId);
        if (!booking) return sendError(res, 404, 'Assigned task not found.');
        if (booking.assignedEngineerId !== vendorCtx.engineer.id) {
          return sendError(res, 403, 'You can only update tasks assigned to your engineer account.');
        }
        if (booking.status === 'Completed') {
          return sendError(res, 400, 'This task is already completed and cannot be modified by an engineer.');
        }
        if (booking.status === 'Cancelled') {
          return sendError(res, 400, 'Cancelled tasks cannot be completed until reopened by Admin.');
        }

        let calc;
        try {
          calc = validateAndComputeVendorBilling(body, getTodayIstYmd());
        } catch (err) {
          return sendError(res, 400, err.message);
        }

        const rawResolution = String(body.resolutionNote || body.workNote || '').trim();
        if (calc.isAdminParityPayload && !rawResolution) {
          return sendError(res, 400, 'Resolution note (work performed) is required.');
        }
        const resolutionNote = rawResolution || 'Doorstep laptop service completed by Fixfly Engineer.';

        const now = new Date().toISOString();
        const engineerName = String(body.engineerName || vendorCtx.engineer.name || booking.assignedEngineerName || 'Fixfly Engineer').trim();
        const paymentReference = String(body.paymentReference || '').trim();
        const settings = await db.getPublicSettings();

        // Save all spare part items in bookings/{id}/items (100% identical to Admin)
        const savedItems = [];
        for (const it of calc.items) {
          const savedItem = await db.setSubDoc('bookings', booking.id, 'items', db.newId('itm'), Object.assign({}, it, {
            bookingId: booking.id,
            customerId: booking.customerId,
            createdAt: now
          }));
          savedItems.push(savedItem);
        }

        // Save optional internal notes strictly in privateAdmin subcollection (identical to Admin)
        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: `Engineer: ${engineerName}`,
            createdAt: now
          });
        }

        // Reuse existing invoice number if task was previously reopened, else issue a fresh sequential invoice
        const year = getTodayIstYmd().slice(0, 4);
        const prefix = String(settings.invoicePrefix || 'FF-INV').replace(/[^A-Za-z0-9-]/g, '') || 'FF-INV';
        const invoiceId = booking.invoiceId || db.newId('inv');
        let invoiceNumber = booking.invoiceNumber || '';
        if (!invoiceNumber) {
          const invSeq = await db.nextCounter('invoice');
          invoiceNumber = `${prefix}-${year}-${String(invSeq).padStart(4, '0')}`;
        }

        const engineerEarning = computeEngineerEarning(calc.grandTotal);

        const updatedBooking = await db.setDoc('bookings', booking.id, {
          status: 'Completed',
          completedAt: now,
          completedByActor: 'engineer',
          completedByEngineerId: vendorCtx.engineer.id,
          resolutionNote,
          assignedEngineerId: vendorCtx.engineer.id,
          assignedEngineerName: engineerName,
          invoiceId,
          invoiceNumber,
          serviceCharge: calc.serviceCharge,
          sparePartsCharge: calc.sparesTotal,
          otherCharges: calc.otherCharges,
          subtotal: calc.subtotal,
          discount: calc.discount,
          grandTotal: calc.grandTotal,
          amountPaid: calc.amountPaid,
          balanceDue: calc.balanceDue,
          paymentStatus: calc.paymentStatus,
          paymentMethod: calc.paymentMethod,
          paymentReference,
          engineerCollectionMode: calc.engineerCollectionMode,
          engineerPaymentStatus: calc.engineerPaymentStatus,
          engineerSharePercent: ENGINEER_SHARE_PERCENT,
          engineerEarningAmount: engineerEarning,
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
          vendorAcceptedAt: booking.vendorAcceptedAt || now,
          updatedAt: now
        }, true);
        await clearTaskFromEngineerSignal(vendorCtx.engineer.id, booking.id).catch(() => {});

        const invoiceDraft = {
          id: invoiceId,
          invoiceNumber,
          invoiceType: 'Standard Service Invoice',
          nonGstMode: true,
          currency: 'INR',
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          customerName: booking.customerName,
          customerPhone: booking.customerPhone,
          customerEmail: booking.customerEmail || '',
          engineerName,
          serviceCharge: calc.serviceCharge,
          otherCharges: calc.otherCharges,
          sparesTotal: calc.sparesTotal,
          subtotal: calc.subtotal,
          discount: calc.discount,
          grandTotal: calc.grandTotal,
          amountPaid: calc.amountPaid,
          balanceDue: calc.balanceDue,
          paymentStatus: calc.paymentStatus,
          paymentMethod: calc.paymentMethod,
          paymentReference,
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
          issuedAt: now,
          updatedAt: now
        };

        let pdfBuffer = null;
        let invoice = invoiceDraft;
        try {
          pdfBuffer = await generateStandardInvoicePdfBuffer({
            invoice: invoiceDraft,
            booking: updatedBooking,
            items: savedItems,
            settings
          });
          const storedPdf = await storage.savePrivateBuffer({
            buffer: pdfBuffer,
            mime: 'application/pdf',
            fileName: `${invoiceNumber}.pdf`,
            ownerCustomerId: booking.customerId,
            bookingId: booking.id,
            purpose: 'invoice'
          });
          const initialDl = auth.signDownloadToken({
            invoiceId,
            customerId: booking.customerId,
            actor: 'customer'
          });
          invoice = await db.setDoc('invoices', invoiceId, Object.assign({}, invoiceDraft, {
            pdfFileId: storedPdf.id,
            pdfTemplateVersion: 3,
            pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoiceId)}&format=pdf&dl=${encodeURIComponent(initialDl)}`
          }), false);
        } catch (pdfErr) {
          console.error('[Fixfly Vendor] Invoice PDF generation warning:', pdfErr.message);
          invoice = await db.setDoc('invoices', invoiceId, invoiceDraft, true);
        }

        if (calc.amountPaid > 0) {
          await db.setDoc('payments', db.newId('pay'), {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            customerId: booking.customerId,
            customerName: booking.customerName,
            amount: calc.amountPaid,
            method: calc.paymentMethod,
            status: 'Received',
            referenceNo: paymentReference,
            notes: 'Initial payment recorded on task completion.',
            recordedBy: `Engineer: ${engineerName}`,
            paidAt: now,
            createdAt: now
          });
        }

        // Write deterministic 1-to-1 earning ledger document (keyed by booking.id)
        const earningEntry = await upsertEngineerEarningLedger(updatedBooking, {
          serviceCharge: calc.serviceCharge,
          sparePartsCharge: calc.sparesTotal,
          finalBillingAmount: calc.grandTotal,
          collectionMode: calc.engineerCollectionMode,
          resolutionNote,
          completedAt: now
        });

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'completed',
          visibility: 'customer',
          actorLabel: `Engineer: ${engineerName}`,
          note: `Task completed. Standard Service Invoice ${invoiceNumber} issued (Total Rs. ${calc.grandTotal}, Paid Rs. ${calc.amountPaid}).`,
          createdAt: now
        });

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_completed',
          title: `Task Completed by ${engineerName}`,
          message: `${booking.bookingCode} • Invoice ${invoiceNumber} • Final Bill Rs. ${calc.grandTotal} (Engineer 50%: Rs. ${engineerEarning})`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        // Fire EXACT same customer completion Email (with PDF invoice) & Fast2SMS WhatsApp (booking_completed) as Admin
        let notifications = { email: { status: 'skipped' }, whatsapp: { status: 'skipped' } };
        let updatedWithNotif = updatedBooking;
        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const accessLink = auth.createDirectBookingTrackLink(customer, updatedBooking, req);
          const absoluteInvoiceLink = invoice && invoice.pdfUrl
            ? `${getAppBaseUrl(req)}${invoice.pdfUrl}`
            : accessLink.url;
          notifications = await notifyBookingEvent('booking_completed', {
            booking: updatedBooking,
            customer,
            invoice,
            accessLink,
            accessUrl: accessLink.url,
            invoiceLink: absoluteInvoiceLink,
            pdfBuffer,
            req
          });

          updatedWithNotif = await db.setDoc('bookings', booking.id, {
            notificationSummary: {
              whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
              whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
              whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
              emailStatus: (notifications.email && notifications.email.status) || 'skipped',
              emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
              trackingUrl: accessLink.url,
              updatedAt: now
            }
          }, true);
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Completion notify warning:', notifErr.message);
        }

        const earningsReport = await getEngineerEarningsReport(vendorCtx.engineer.id);
        const payload = {
          ok: true,
          task: projectVendorTask(updatedWithNotif),
          invoice: sanitizeInvoiceForVendor(invoice, savedItems.length),
          notifications: sanitizeNotificationResultForVendor(notifications),
          earningEntry,
          earningsSummary: {
            totalBillingAmount: earningsReport.totalBillingAmount,
            totalEngineerEarning: earningsReport.totalEngineerEarning,
            completedTasksCount: earningsReport.completedTasksCount,
            earningPercent: ENGINEER_SHARE_PERCENT
          }
        };

        if (idemKey) {
          await db.saveIdempotencyRecord('complete:' + idemKey, payload);
        }
        return sendJson(res, 200, payload);
      }

      return sendError(res, 400, 'Unsupported vendor POST action.');
    }

    // ==================== ULTRA-LOW-READ ASSIGNMENT PING FAST PATH ====================
    // Verifies signed vendor JWT directly (0 Firestore reads for auth!) and reads only
    // 1 cached engineerAlertSignal doc (30s TTL, instantly refreshed when Admin assigns).
    // Stops already-installed APKs from burning 34,000+ reads/day on /api/vendor?view=ping.
    if (req.method === 'GET' && String(q.view || '').trim().toLowerCase() === 'ping') {
      const pingSession = auth.getVendorSession(req);
      if (!pingSession || !pingSession.engineerId) {
        return sendError(res, 401, 'Engineer authentication required. Please sign in again.');
      }
      const signal = await getEngineerAssignmentSignal(pingSession.engineerId);
      return sendJson(res, 200, {
        ok: true,
        portalVersion: VENDOR_PORTAL_VERSION,
        engineerId: pingSession.engineerId,
        signal: signal || null
      }, { cacheControl: 'private, max-age=20' });
    }

    // ==================== AUTHENTICATED GET & PATCH ROUTES ====================
    const vendorCtx = await requireActiveVendor(req);
    if (!vendorCtx) {
      return sendError(res, 401, 'Engineer authentication required. Please sign in again.');
    }

    if (req.method === 'GET') {
      const view = String(q.view || 'dashboard').trim().toLowerCase();

      if (view === 'me') {
        return sendJson(res, 200, {
          ok: true,
          engineer: vendorCtx.engineer
        });
      }

      if (view === 'dashboard') {
        const [assignedBookings, earningsReport] = await Promise.all([
          db.queryWhere('bookings', 'assignedEngineerId', vendorCtx.engineer.id),
          getEngineerEarningsReport(vendorCtx.engineer.id)
        ]);

        let newTasks = 0;
        let completedTasks = 0;
        let rescheduledTasks = 0;
        let cancelledTasks = 0;
        const newTaskRows = [];

        for (const b of assignedBookings) {
          const bucket = getTaskBucket(b.status);
          if (bucket === 'new') {
            newTasks += 1;
            newTaskRows.push(b);
          } else if (bucket === 'completed') completedTasks += 1;
          else if (bucket === 'rescheduled') rescheduledTasks += 1;
          else if (bucket === 'cancelled') cancelledTasks += 1;
        }

        const projectedNewTasks = newTaskRows
          .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
          .map(b => projectVendorTask(b));

        const pendingAcceptTasks = projectedNewTasks
          .filter(t => t.needsAcceptance)
          .map(t => ({
            taskId: t.id,
            bookingCode: t.bookingCode,
            customerName: t.customerName,
            deviceSummary: t.deviceSummary,
            issueSummary: t.issueDescription,
            visitDateLabel: t.visitDateLabel,
            visitTime: t.visitTime
          }));

        // Auto-upgrade any existing shorter-TTL engineer session to a 10-year persistent session
        const oneYearMs = 1000 * 60 * 60 * 24 * 365;
        let refreshedToken = null;
        if (!vendorCtx.session.exp || (Number(vendorCtx.session.exp) - Date.now()) < oneYearMs) {
          refreshedToken = auth.signVendorSessionToken(vendorCtx.engineer, auth.VENDOR_SESSION_TTL_MS);
          auth.setSessionCookie(res, auth.VENDOR_COOKIE_NAME, refreshedToken, req, auth.VENDOR_SESSION_TTL_MS);
        }

        return sendJson(res, 200, {
          ok: true,
          portalVersion: VENDOR_PORTAL_VERSION,
          engineer: vendorCtx.engineer,
          refreshedToken,
          earningsSummary: {
            totalBillingAmount: earningsReport.totalBillingAmount,
            totalEngineerEarning: earningsReport.totalEngineerEarning,
            completedTasksCount: earningsReport.completedTasksCount,
            earningPercent: ENGINEER_SHARE_PERCENT
          },
          taskCounts: {
            newTasks,
            completedTasks,
            rescheduledTasks,
            cancelledTasks
          },
          pendingAcceptCount: pendingAcceptTasks.length,
          pendingAcceptTasks,
          newTasks: projectedNewTasks
        });
      }

      if (view === 'tasks') {
        const bucketFilter = String(q.bucket || 'all').trim().toLowerCase();
        const assignedBookings = await db.queryWhere('bookings', 'assignedEngineerId', vendorCtx.engineer.id);

        const filtered = assignedBookings
          .filter(b => bucketFilter === 'all' || getTaskBucket(b.status) === bucketFilter)
          .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
          .map(b => projectVendorTask(b));

        return sendJson(res, 200, {
          ok: true,
          bucket: bucketFilter,
          tasks: filtered
        });
      }

      if (view === 'task') {
        const bookingId = String(q.bookingId || '').trim();
        if (!bookingId) return sendError(res, 400, 'Booking ID is required.');
        const booking = await db.getDoc('bookings', bookingId);
        if (!booking || booking.assignedEngineerId !== vendorCtx.engineer.id) {
          return sendError(res, 404, 'Assigned task not found.');
        }
        const task = projectVendorTask(booking);
        // Include PII-free spare part items for Completed tasks so breakdown matches Admin
        if (booking.status === 'Completed') {
          const rawItems = await db.listSubCollection('bookings', booking.id, 'items');
          task.items = (rawItems || [])
            .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
            .map(it => ({
              partName: String(it.partName || ''),
              quantity: Number(it.quantity || 1),
              unitPrice: roundMoney(it.unitPrice || 0),
              lineTotal: roundMoney(it.lineTotal || 0),
              warrantyLabel: String(it.warrantyLabel || 'No Warranty'),
              warrantyExpiry: String(it.warrantyExpiry || '')
            }));
        }
        return sendJson(res, 200, {
          ok: true,
          task
        });
      }

      if (view === 'earnings') {
        const report = await getEngineerEarningsReport(vendorCtx.engineer.id);
        return sendJson(res, 200, {
          ok: true,
          engineer: vendorCtx.engineer,
          totalBillingAmount: report.totalBillingAmount,
          totalEngineerEarning: report.totalEngineerEarning,
          completedTasksCount: report.completedTasksCount,
          earningPercent: report.earningPercent,
          items: report.items
        });
      }

      return sendError(res, 400, `Unsupported vendor view "${view}".`);
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const bookingId = String(body.bookingId || '').trim();
      if (!bookingId) return sendError(res, 400, 'Booking ID is required.');

      const booking = await db.getDoc('bookings', bookingId);
      if (!booking) return sendError(res, 404, 'Assigned task not found.');
      if (booking.assignedEngineerId !== vendorCtx.engineer.id) {
        return sendError(res, 403, 'You can only update tasks assigned to your engineer account.');
      }

      const now = new Date().toISOString();

      if (action === 'reschedule') {
        if (['Completed', 'Cancelled'].includes(booking.status)) {
          return sendError(res, 400, 'Completed or cancelled tasks cannot be rescheduled.');
        }
        const newDate = String(body.newDate || '').trim();
        const newTime = String(body.newTime || '').trim();
        const reason = String(body.reason || body.note || '').trim();
        if (!reason || !newDate || !newTime) {
          return sendError(res, 400, 'Reschedule reason, new date, and new time slot are required.');
        }

        const rawImages = Array.isArray(body.images) ? body.images : [];
        if (rawImages.length > 2) {
          return sendError(res, 400, 'Maximum 2 optional images can be attached to a reschedule event.');
        }

        // Exact same Cloudinary + private buffer image handling as Admin (api/bookings.js)
        const storedImages = [];
        const preferServerCloudinary = Boolean(
          process.env.VERCEL === '1' ||
          (process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)
        );
        for (let i = 0; i < rawImages.length; i++) {
          const rawItem = rawImages[i];
          const directUrl = rawItem && typeof rawItem === 'object' ? String(rawItem.url || '').trim() : '';
          if (directUrl && storage.isValidCloudinaryImageUrl(directUrl)) {
            const safeName = String(rawItem.fileName || `reschedule_${i + 1}.jpg`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
            storedImages.push({
              fileId: String(rawItem.publicId || rawItem.fileId || db.newId('cld')),
              url: directUrl,
              fileName: safeName,
              provider: 'cloudinary'
            });
            continue;
          }

          let parsed;
          try {
            parsed = storage.parseDataUrlImage(rawItem, `reschedule_${i + 1}.png`);
          } catch (err) {
            return sendError(res, 400, err.message);
          }

          let uploadedCloud = null;
          if (preferServerCloudinary) {
            try {
              const rawDataUrl = typeof rawItem === 'string' ? rawItem : rawItem.dataUrl;
              uploadedCloud = await storage.uploadDataUrlToCloudinary({
                dataUrl: rawDataUrl,
                fileName: parsed.fileName,
                folder: 'fixfly/reschedules'
              });
            } catch (cloudErr) {
              console.warn('[Fixfly Vendor Reschedule] Server Cloudinary upload fallback:', cloudErr.message);
            }
          }

          if (uploadedCloud && uploadedCloud.url) {
            storedImages.push({
              fileId: uploadedCloud.fileId,
              url: uploadedCloud.url,
              fileName: uploadedCloud.fileName,
              provider: 'cloudinary'
            });
          } else {
            const saved = await storage.savePrivateBuffer({
              buffer: parsed.buffer,
              mime: parsed.mime,
              fileName: parsed.fileName,
              ownerCustomerId: booking.customerId,
              bookingId: booking.id,
              purpose: 'reschedule'
            });
            storedImages.push({ fileId: saved.id, url: saved.url, fileName: saved.fileName });
          }
        }

        const oldDate = booking.preferredDate || '';
        const oldTime = booking.preferredTime || '';
        const updated = await db.setDoc('bookings', booking.id, {
          status: 'Rescheduled',
          previousDate: oldDate,
          previousTime: oldTime,
          preferredDate: newDate,
          preferredDateLabel: newDate,
          preferredTime: newTime,
          rescheduleNote: reason,
          vendorAcceptedAt: booking.vendorAcceptedAt || now,
          updatedAt: now
        }, true);
        await clearTaskFromEngineerSignal(vendorCtx.engineer.id, booking.id).catch(() => {});

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'rescheduled',
          visibility: 'customer',
          oldDate,
          oldTime,
          newDate,
          newTime,
          reason,
          images: storedImages,
          actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
          createdAt: now
        });

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: `Engineer: ${vendorCtx.engineer.name}`,
            createdAt: now
          });
        }

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_rescheduled',
          title: `Task Rescheduled by ${vendorCtx.engineer.name}`,
          message: `${booking.bookingCode} moved to ${newDate} (${newTime}) — ${reason}`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        let notifications = { email: { status: 'skipped' }, whatsapp: { status: 'skipped' } };
        let updatedWithNotif = updated;
        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const accessLink = auth.createDirectBookingTrackLink(customer, updated, req);
          notifications = await notifyBookingEvent('booking_rescheduled', {
            booking: updated,
            customer,
            accessLink,
            accessUrl: accessLink.url,
            extraNote: reason,
            rescheduleImages: storedImages,
            req
          });

          updatedWithNotif = await db.setDoc('bookings', booking.id, {
            notificationSummary: {
              whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
              whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
              whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
              emailStatus: (notifications.email && notifications.email.status) || 'skipped',
              emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
              trackingUrl: accessLink.url,
              updatedAt: now
            }
          }, true);
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Reschedule notify warning:', notifErr.message);
        }

        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updatedWithNotif),
          imagesCount: storedImages.length,
          notifications: sanitizeNotificationResultForVendor(notifications)
        });
      }

      if (action === 'cancel') {
        if (booking.status === 'Completed') {
          return sendError(res, 400, 'Completed tasks cannot be cancelled by an engineer.');
        }
        if (booking.status === 'Cancelled') {
          return sendError(res, 400, 'This task is already cancelled.');
        }
        const cancellationReason = String(body.cancellationReason || body.reason || '').trim();
        if (cancellationReason.length < 3) {
          return sendError(res, 400, 'Please enter a cancellation reason (at least 3 characters).');
        }
        const customerNote = String(body.customerNote || '').trim();

        const updated = await db.setDoc('bookings', booking.id, {
          status: 'Cancelled',
          cancellationReason,
          cancellationCustomerNote: customerNote,
          cancelledAt: now,
          cancelledByActor: 'engineer',
          vendorAcceptedAt: booking.vendorAcceptedAt || now,
          updatedAt: now
        }, true);
        await clearTaskFromEngineerSignal(vendorCtx.engineer.id, booking.id).catch(() => {});

        await reverseEngineerEarningLedger(booking.id, `Task cancelled by engineer: ${cancellationReason}`);

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'cancelled',
          visibility: 'customer',
          reason: cancellationReason,
          actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
          createdAt: now
        });

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: `Engineer: ${vendorCtx.engineer.name}`,
            createdAt: now
          });
        }

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_cancelled',
          title: `Task Cancelled by ${vendorCtx.engineer.name}`,
          message: `${booking.bookingCode} cancelled — ${cancellationReason}`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        let notifications = { email: { status: 'skipped' }, whatsapp: { status: 'skipped' } };
        let updatedWithNotif = updated;
        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const cancelTrackLink = auth.createDirectBookingTrackLink(customer, updated, req);
          notifications = await notifyBookingEvent('booking_cancelled', {
            booking: updated,
            customer,
            accessLink: cancelTrackLink,
            accessUrl: cancelTrackLink.url,
            extraNote: cancellationReason,
            req
          });

          updatedWithNotif = await db.setDoc('bookings', booking.id, {
            notificationSummary: {
              whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
              whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
              whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
              emailStatus: (notifications.email && notifications.email.status) || 'skipped',
              emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
              trackingUrl: cancelTrackLink.url,
              updatedAt: now
            }
          }, true);
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Cancel notify warning:', notifErr.message);
        }

        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updatedWithNotif),
          notifications: sanitizeNotificationResultForVendor(notifications)
        });
      }

      return sendError(res, 400, 'Unsupported vendor PATCH action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Vendor API request failed.');
  }
};
