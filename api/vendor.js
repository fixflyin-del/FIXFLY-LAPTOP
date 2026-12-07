'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { getAppBaseUrl, getTodayIstYmd, computeWarrantyDates } = require('./_lib/config');
const { readJsonBody, parseQuery, sendJson, sendError, setCommonHeaders } = require('./_lib/http');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent } = require('./_lib/notifications');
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
  getEngineerAssignmentSignal
} = require('./_lib/vendorEarnings');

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

module.exports = async function vendorHandler(req, res) {
  if (req.method === 'OPTIONS') {
    setCommonHeaders(res);
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const q = parseQuery(req);

    // ==================== POST (LOGIN / LOGOUT / COMPLETE TASK) ====================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || q.action || '').trim();

      if (action === 'login') {
        const loginId = String(body.loginId || body.phone || '').trim();
        const password = String(body.password || '');
        if (!loginId || !password) {
          return sendError(res, 400, 'Please enter your registered mobile number and password.');
        }

        const engineer = await auth.authenticateEngineer(loginId, password);
        if (!engineer) {
          return sendError(res, 401, 'Invalid mobile number or password, or your engineer account is inactive.');
        }

        const token = auth.signVendorSessionToken(engineer);
        auth.setSessionCookie(res, auth.VENDOR_COOKIE_NAME, token, req);
        return sendJson(res, 200, {
          ok: true,
          token,
          engineer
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

      if (action === 'complete') {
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

        const serviceCharge = roundMoney(body.serviceCharge);
        const sparePartsCharge = roundMoney(body.sparePartsCharge != null ? body.sparePartsCharge : 0);
        if (!Number.isFinite(serviceCharge) || serviceCharge < 0 || serviceCharge > 500000) {
          return sendError(res, 400, 'Please enter a valid non-negative service charge.');
        }
        if (!Number.isFinite(sparePartsCharge) || sparePartsCharge < 0 || sparePartsCharge > 500000) {
          return sendError(res, 400, 'Please enter a valid non-negative spare parts charge.');
        }

        const paymentModeInfo = normalizeCollectionMode(body.collectionMode || body.paymentMethod);
        if (!paymentModeInfo) {
          return sendError(res, 400, 'Please select a valid payment collection mode: Cash, UPI, or Payment Pending.');
        }

        // Server-side authoritative calculation (never trust client-computed totals or earning %)
        const finalBillingAmount = roundMoney(serviceCharge + sparePartsCharge);
        const engineerEarning = computeEngineerEarning(finalBillingAmount);
        const amountPaid = paymentModeInfo.paymentStatus === 'Collected' ? finalBillingAmount : 0;
        const balanceDue = roundMoney(Math.max(0, finalBillingAmount - amountPaid));
        const resolutionNote = String(body.workNote || body.resolutionNote || '').trim()
          || 'Doorstep laptop service completed by Fixfly Engineer.';

        const now = new Date().toISOString();
        const warrantyInfo = computeWarrantyDates('30_days', getTodayIstYmd());
        const settings = await db.getPublicSettings();

        // Save spare parts item if sparePartsCharge > 0
        const savedItems = [];
        if (sparePartsCharge > 0) {
          const spareDesc = String(body.sparePartsNote || '').trim() || 'Spare Parts / Hardware Replacement';
          const savedItem = await db.setSubDoc('bookings', booking.id, 'items', db.newId('itm'), {
            bookingId: booking.id,
            customerId: booking.customerId,
            partName: spareDesc,
            quantity: 1,
            unitPrice: sparePartsCharge,
            lineTotal: sparePartsCharge,
            warrantyCode: warrantyInfo.warrantyCode,
            warrantyLabel: warrantyInfo.warrantyLabel,
            warrantyStart: warrantyInfo.warrantyStart,
            warrantyExpiry: warrantyInfo.warrantyExpiry,
            createdAt: now
          });
          savedItems.push(savedItem);
        }

        // Reuse existing invoice number if task was previously reopened, else issue a fresh invoice
        const year = getTodayIstYmd().slice(0, 4);
        const prefix = String(settings.invoicePrefix || 'FF-INV').replace(/[^A-Za-z0-9-]/g, '') || 'FF-INV';
        const invoiceId = booking.invoiceId || db.newId('inv');
        let invoiceNumber = booking.invoiceNumber || '';
        if (!invoiceNumber) {
          const invSeq = await db.nextCounter('invoice');
          invoiceNumber = `${prefix}-${year}-${String(invSeq).padStart(4, '0')}`;
        }

        const updatedBooking = await db.setDoc('bookings', booking.id, {
          status: 'Completed',
          completedAt: now,
          completedByActor: 'engineer',
          completedByEngineerId: vendorCtx.engineer.id,
          resolutionNote,
          assignedEngineerId: vendorCtx.engineer.id,
          assignedEngineerName: vendorCtx.engineer.name,
          invoiceId,
          invoiceNumber,
          serviceCharge,
          sparePartsCharge,
          otherCharges: 0,
          subtotal: finalBillingAmount,
          discount: 0,
          grandTotal: finalBillingAmount,
          amountPaid,
          balanceDue,
          paymentStatus: paymentModeInfo.invoicePaymentStatus,
          paymentMethod: paymentModeInfo.collectionMode,
          engineerCollectionMode: paymentModeInfo.collectionMode,
          engineerPaymentStatus: paymentModeInfo.paymentStatus,
          engineerSharePercent: ENGINEER_SHARE_PERCENT,
          engineerEarningAmount: engineerEarning,
          serviceWarrantyCode: warrantyInfo.warrantyCode,
          serviceWarrantyLabel: warrantyInfo.warrantyLabel,
          serviceWarrantyStart: warrantyInfo.warrantyStart,
          serviceWarrantyExpiry: warrantyInfo.warrantyExpiry,
          updatedAt: now
        }, true);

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
          engineerName: vendorCtx.engineer.name,
          serviceCharge,
          otherCharges: 0,
          sparesTotal: sparePartsCharge,
          subtotal: finalBillingAmount,
          discount: 0,
          grandTotal: finalBillingAmount,
          amountPaid,
          balanceDue,
          paymentStatus: paymentModeInfo.invoicePaymentStatus,
          paymentMethod: paymentModeInfo.collectionMode,
          paymentReference: '',
          serviceWarrantyCode: warrantyInfo.warrantyCode,
          serviceWarrantyLabel: warrantyInfo.warrantyLabel,
          serviceWarrantyStart: warrantyInfo.warrantyStart,
          serviceWarrantyExpiry: warrantyInfo.warrantyExpiry,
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

        if (amountPaid > 0) {
          await db.setDoc('payments', db.newId('pay'), {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            customerId: booking.customerId,
            customerName: booking.customerName,
            amount: amountPaid,
            method: paymentModeInfo.collectionMode,
            status: 'Received',
            referenceNo: '',
            notes: `Collected by engineer ${vendorCtx.engineer.name} via ${paymentModeInfo.collectionMode}.`,
            recordedBy: `Engineer: ${vendorCtx.engineer.name}`,
            paidAt: now,
            createdAt: now
          });
        }

        // Write deterministic 1-to-1 earning ledger document (keyed by booking.id)
        const earningEntry = await upsertEngineerEarningLedger(updatedBooking, {
          serviceCharge,
          sparePartsCharge,
          finalBillingAmount,
          collectionMode: paymentModeInfo.collectionMode,
          resolutionNote,
          completedAt: now
        });

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'completed',
          visibility: 'customer',
          actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
          note: `Task completed by ${vendorCtx.engineer.name}. Final Billing: Rs. ${finalBillingAmount} (Service Rs. ${serviceCharge} + Parts Rs. ${sparePartsCharge}). Payment: ${paymentModeInfo.collectionMode}.`,
          createdAt: now
        });

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_completed',
          title: `Task Completed by ${vendorCtx.engineer.name}`,
          message: `${booking.bookingCode} • Final Bill Rs. ${finalBillingAmount} (Engineer 50%: Rs. ${engineerEarning}) • ${paymentModeInfo.collectionMode}`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        // Fire customer completion email / WhatsApp notification (best-effort, non-blocking error)
        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const accessLink = auth.createDirectBookingTrackLink(customer, updatedBooking, req);
          const absoluteInvoiceLink = invoice && invoice.pdfUrl
            ? `${getAppBaseUrl(req)}${invoice.pdfUrl}`
            : accessLink.url;
          await notifyBookingEvent('booking_completed', {
            booking: updatedBooking,
            customer,
            invoice,
            accessLink,
            accessUrl: accessLink.url,
            invoiceLink: absoluteInvoiceLink,
            pdfBuffer,
            req
          });
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Completion notify warning:', notifErr.message);
        }

        const earningsReport = await getEngineerEarningsReport(vendorCtx.engineer.id);
        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updatedBooking),
          earningEntry,
          earningsSummary: {
            totalBillingAmount: earningsReport.totalBillingAmount,
            totalEngineerEarning: earningsReport.totalEngineerEarning,
            completedTasksCount: earningsReport.completedTasksCount,
            earningPercent: ENGINEER_SHARE_PERCENT
          }
        });
      }

      return sendError(res, 400, 'Unsupported vendor POST action.');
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

      if (view === 'ping') {
        const signal = await getEngineerAssignmentSignal(vendorCtx.engineer.id);
        return sendJson(res, 200, {
          ok: true,
          engineerId: vendorCtx.engineer.id,
          signal: signal || null
        });
      }

      if (view === 'dashboard') {
        const [assignedBookings, earningsReport] = await Promise.all([
          db.listCollection('bookings', b => b && b.assignedEngineerId === vendorCtx.engineer.id),
          getEngineerEarningsReport(vendorCtx.engineer.id)
        ]);

        let newTasks = 0;
        let completedTasks = 0;
        let rescheduledTasks = 0;
        let cancelledTasks = 0;

        for (const b of assignedBookings) {
          const bucket = getTaskBucket(b.status);
          if (bucket === 'new') newTasks += 1;
          else if (bucket === 'completed') completedTasks += 1;
          else if (bucket === 'rescheduled') rescheduledTasks += 1;
          else if (bucket === 'cancelled') cancelledTasks += 1;
        }

        return sendJson(res, 200, {
          ok: true,
          engineer: vendorCtx.engineer,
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
          }
        });
      }

      if (view === 'tasks') {
        const bucketFilter = String(q.bucket || 'all').trim().toLowerCase();
        const assignedBookings = await db.listCollection(
          'bookings',
          b => b && b.assignedEngineerId === vendorCtx.engineer.id
        );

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
        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(booking)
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
        const reason = String(body.note || body.reason || '').trim() || `Rescheduled by engineer ${vendorCtx.engineer.name}`;
        if (!newDate || !newTime) {
          return sendError(res, 400, 'Please select a new visit date and time slot.');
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
          updatedAt: now
        }, true);

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'rescheduled',
          visibility: 'customer',
          oldDate,
          oldTime,
          newDate,
          newTime,
          reason,
          actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
          createdAt: now
        });

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_rescheduled',
          title: `Task Rescheduled by ${vendorCtx.engineer.name}`,
          message: `${booking.bookingCode} moved to ${newDate} (${newTime}) — ${reason}`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const accessLink = auth.createDirectBookingTrackLink(customer, updated, req);
          await notifyBookingEvent('booking_rescheduled', {
            booking: updated,
            customer,
            accessLink,
            accessUrl: accessLink.url,
            extraNote: reason,
            req
          });
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Reschedule notify warning:', notifErr.message);
        }

        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updated)
        });
      }

      if (action === 'cancel') {
        if (booking.status === 'Completed') {
          return sendError(res, 400, 'Completed tasks cannot be cancelled by an engineer.');
        }
        if (booking.status === 'Cancelled') {
          return sendError(res, 400, 'This task is already cancelled.');
        }
        const cancellationReason = String(body.reason || body.cancellationReason || '').trim();
        if (cancellationReason.length < 3) {
          return sendError(res, 400, 'Please enter a cancellation reason (at least 3 characters).');
        }

        const updated = await db.setDoc('bookings', booking.id, {
          status: 'Cancelled',
          cancellationReason,
          cancelledAt: now,
          cancelledByActor: 'engineer',
          updatedAt: now
        }, true);

        await reverseEngineerEarningLedger(booking.id, `Task cancelled by engineer: ${cancellationReason}`);

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'cancelled',
          visibility: 'customer',
          reason: cancellationReason,
          actorLabel: `Engineer: ${vendorCtx.engineer.name}`,
          createdAt: now
        });

        await db.setDoc('adminNotifications', db.newId('anotif'), {
          type: 'vendor_task_cancelled',
          title: `Task Cancelled by ${vendorCtx.engineer.name}`,
          message: `${booking.bookingCode} cancelled — ${cancellationReason}`,
          bookingId: booking.id,
          bookingCode: booking.bookingCode || '',
          read: false,
          createdAt: now
        });

        try {
          const dbCust = booking.customerId ? await db.getDoc('customers', booking.customerId) : null;
          const customer = buildCustomerRecordForNotify(booking, dbCust);
          const accessLink = auth.createDirectBookingTrackLink(customer, updated, req);
          await notifyBookingEvent('booking_cancelled', {
            booking: updated,
            customer,
            accessLink,
            accessUrl: accessLink.url,
            extraNote: cancellationReason,
            req
          });
        } catch (notifErr) {
          console.error('[Fixfly Vendor] Cancel notify warning:', notifErr.message);
        }

        return sendJson(res, 200, {
          ok: true,
          task: projectVendorTask(updated)
        });
      }

      return sendError(res, 400, 'Unsupported vendor PATCH action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Vendor API request failed.');
  }
};
