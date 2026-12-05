'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent } = require('./_lib/notifications');
const {
  WARRANTY_BY_CODE,
  OPEN_STATUSES,
  BOOKING_STATUSES,
  normalizePhone,
  normalizeEmail,
  getTodayIstYmd,
  computeWarrantyDates,
  isWarrantyActive,
  roundMoney
} = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody, getIdempotencyKey } = require('./_lib/http');

async function hydrateBooking(booking, { includePrivateAdmin = false } = {}) {
  const [eventsRaw, itemsRaw, invoice, claimsRaw, privateNotesRaw] = await Promise.all([
    db.listSubCollection('bookings', booking.id, 'events'),
    db.listSubCollection('bookings', booking.id, 'items'),
    booking.invoiceId ? db.getDoc('invoices', booking.invoiceId) : Promise.resolve(null),
    db.listCollection('warrantyClaims', c => c.bookingId === booking.id),
    includePrivateAdmin
      ? db.listSubCollection('bookings', booking.id, 'privateAdmin')
      : Promise.resolve(null)
  ]);

  const today = getTodayIstYmd();
  const events = eventsRaw.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const items = itemsRaw
    .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    .map(it => Object.assign({}, it, {
      warrantyValid: isWarrantyActive(it.warrantyCode, it.warrantyExpiry, today)
    }));

  const serviceWarrantyValid = isWarrantyActive(booking.serviceWarrantyCode, booking.serviceWarrantyExpiry, today);
  const hasEligibleWarranty = booking.status === 'Completed' && (items.some(i => i.warrantyValid) || serviceWarrantyValid);

  const warrantyClaims = claimsRaw
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map(c => {
      if (includePrivateAdmin) return c;
      const sanitized = Object.assign({}, c);
      delete sanitized.internalNotes;
      return sanitized;
    });

  const hydrated = Object.assign({}, booking, {
    events,
    items,
    serviceWarrantyValid,
    hasEligibleWarranty,
    warrantyClaims,
    invoice: invoice
      ? Object.assign({}, invoice, {
          pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoice.id)}&format=pdf&dl=${encodeURIComponent(
            auth.signDownloadToken({
              invoiceId: invoice.id,
              customerId: invoice.customerId,
              actor: includePrivateAdmin ? 'admin' : 'customer'
            })
          )}`
        })
      : null
  });

  if (includePrivateAdmin) {
    hydrated.privateAdminNotes = (privateNotesRaw || []).sort((a, b) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );
  } else {
    delete hydrated.privateAdminNotes;
    delete hydrated.internalNotes;
  }

  return hydrated;
}

function validateAndComputeBilling(body, todayYmd = getTodayIstYmd()) {
  const sparesInput = Array.isArray(body.spares) ? body.spares : [];
  const items = [];
  let sparesTotal = 0;

  for (let i = 0; i < sparesInput.length; i++) {
    const row = sparesInput[i] || {};
    const partName = String(row.partName || '').trim();
    if (!partName) continue;
    const quantity = Math.max(1, Math.round(Number(row.quantity || 1)));
    const unitPrice = roundMoney(row.unitPrice);
    if (unitPrice < 0) throw new Error('Spare part unit price cannot be negative.');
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

  const serviceCharge = roundMoney(body.serviceCharge || 0);
  const otherCharges = roundMoney(body.otherCharges || 0);
  const discount = roundMoney(body.discount || 0);
  if (serviceCharge < 0 || otherCharges < 0 || discount < 0) {
    throw new Error('Billing amounts cannot be negative.');
  }

  const serviceWarrantyCode = String(body.serviceWarrantyCode || 'none');
  if (!WARRANTY_BY_CODE[serviceWarrantyCode]) {
    throw new Error(`Invalid service warranty option "${serviceWarrantyCode}". Allowed: No Warranty, 30 days, 90 days, 180 days, 1 year, 5 years.`);
  }
  const sw = computeWarrantyDates(serviceWarrantyCode, todayYmd);

  const subtotal = roundMoney(sparesTotal + serviceCharge + otherCharges);
  const grandTotal = roundMoney(Math.max(0, subtotal - discount));
  const amountPaid = roundMoney(Math.max(0, Number(body.amountPaid || 0)));
  const balanceDue = roundMoney(Math.max(0, grandTotal - amountPaid));

  let paymentStatus = 'Unpaid';
  if (grandTotal === 0 || amountPaid >= grandTotal) paymentStatus = 'Paid';
  else if (amountPaid > 0) paymentStatus = 'Partially Paid';

  return {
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
    serviceWarrantyCode: sw.warrantyCode,
    serviceWarrantyLabel: sw.warrantyLabel,
    serviceWarrantyStart: sw.warrantyStart,
    serviceWarrantyExpiry: sw.warrantyExpiry
  };
}

async function upsertCustomer({ name, phone, email, address }) {
  const existing = await db.listCollection('customers', c => {
    if (phone.e164 && c.phoneE164 === phone.e164) return true;
    if (!phone.e164 && email && c.email && String(c.email).toLowerCase() === email) return true;
    return false;
  });

  const now = new Date().toISOString();
  if (existing.length > 0) {
    const prev = existing[0];
    const updated = await db.setDoc('customers', prev.id, {
      name: name || prev.name,
      phoneE164: phone.e164 || prev.phoneE164,
      phoneDisplay: phone.display || prev.phoneDisplay,
      email: email || prev.email || '',
      address: address || prev.address || '',
      updatedAt: now
    }, true);
    return { customer: updated, created: false };
  }

  const id = db.newId('cust');
  const createdRec = await db.setDoc('customers', id, {
    name,
    phoneE164: phone.e164,
    phoneDisplay: phone.display,
    email: email || '',
    address: address || '',
    createdAt: now,
    updatedAt: now
  });
  return { customer: createdRec, created: true };
}

module.exports = async function handler(req, res) {
  try {
    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);

    // ==================== GET BOOKINGS ====================
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const isCustomerScope = q.scope === 'customer' || (!adminSession && Boolean(customerSession));

      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      if (isCustomerScope) {
        if (!customerSession) return sendError(res, 401, 'Customer session required.');

        if (q.bookingId) {
          const booking = await db.getDoc('bookings', q.bookingId);
          if (!booking) return sendError(res, 404, 'Booking not found.');
          if (booking.customerId !== customerSession.customerId) {
            return sendError(res, 403, 'Access denied to this booking.');
          }
          const hydrated = await hydrateBooking(booking, { includePrivateAdmin: false });
          return sendJson(res, 200, { ok: true, booking: hydrated });
        }

        const mine = await db.listCollection('bookings', b => b.customerId === customerSession.customerId);
        mine.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const hydrated = await Promise.all(mine.map(b => hydrateBooking(b, { includePrivateAdmin: false })));
        return sendJson(res, 200, { ok: true, bookings: hydrated });
      }

      // Admin scope
      if (!adminSession) return sendError(res, 401, 'Admin authentication required.');

      if (q.bookingId) {
        const booking = await db.getDoc('bookings', q.bookingId);
        if (!booking) return sendError(res, 404, 'Booking not found.');
        const hydrated = await hydrateBooking(booking, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated });
      }

      let rows = await db.listCollection('bookings');
      const statusFilter = String(q.status || '').trim().toLowerCase();
      if (statusFilter === 'open') {
        rows = rows.filter(b => OPEN_STATUSES.includes(b.status));
      } else if (statusFilter === 'rescheduled') {
        rows = rows.filter(b => b.status === 'Rescheduled');
      } else if (statusFilter === 'completed') {
        rows = rows.filter(b => b.status === 'Completed');
      } else if (statusFilter === 'cancelled') {
        rows = rows.filter(b => b.status === 'Cancelled');
      } else if (statusFilter) {
        rows = rows.filter(b => String(b.status || '').toLowerCase() === statusFilter);
      }

      const search = String(q.q || '').trim().toLowerCase();
      if (search) {
        rows = rows.filter(b =>
          [b.bookingCode, b.customerName, b.customerPhone, b.customerEmail, b.deviceCategory, b.serviceTitle, b.issueSummary, b.serviceAddress, b.invoiceNumber]
            .some(v => String(v || '').toLowerCase().includes(search))
        );
      }

      rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const hydrated = await Promise.all(rows.map(b => hydrateBooking(b, { includePrivateAdmin: true })));
      return sendJson(res, 200, { ok: true, bookings: hydrated });
    }

    // ==================== POST BOOKINGS (CREATE / PREVIEW / COMPLETE) ====================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'create').trim();
      const idemKey = getIdempotencyKey(req, body);

      if (action === 'admin_task') {
        if (!adminSession) return sendError(res, 401, 'Admin authentication required.');

        if (idemKey) {
          const cached = await db.getIdempotencyRecord('admin_task:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 201, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const rawPhone = String(body.customerPhone || '').trim();
        const rawEmail = String(body.customerEmail || '').trim();
        const phone = normalizePhone(rawPhone);
        const email = normalizeEmail(rawEmail);
        if (rawPhone && !phone.e164) return sendError(res, 400, 'Please enter a valid WhatsApp number.');
        if (rawEmail && !email) return sendError(res, 400, 'Please enter a valid email address.');

        const customerName = String(body.customerName || '').trim();
        const deviceCategory = String(body.deviceCategory || '').trim();
        const issueSummary = String(body.issueSummary || '').trim();
        const serviceTitle = String(body.serviceTitle || (deviceCategory ? deviceCategory + ' Service Task' : 'Service Task')).trim();
        const preferredDate = String(body.preferredDate || getTodayIstYmd()).trim();
        const preferredTime = String(body.preferredTime || '').trim();
        const now = new Date().toISOString();

        const { customer, created } = await upsertCustomer({
          name: customerName || 'Customer',
          phone,
          email,
          address: ''
        });

        const seq = await db.nextCounter('booking');
        const year = getTodayIstYmd().slice(0, 4);
        const bookingCode = `FF-${year}-${String(seq).padStart(4, '0')}`;
        const bookingId = db.newId('bkg');
        const booking = await db.setDoc('bookings', bookingId, {
          bookingCode,
          source: 'admin_manual',
          taskType: 'admin_task',
          status: 'New',
          customerId: customer.id,
          customerName: customerName || '',
          customerPhone: phone.display || '',
          customerPhoneE164: phone.e164 || '',
          customerEmail: email || '',
          deviceCategory: deviceCategory || '',
          serviceId: '',
          serviceTitle,
          issueSummary,
          serviceAddress: '',
          preferredDate,
          preferredTime,
          previousDate: null,
          previousTime: null,
          whatsappOptIn: true,
          assignedEngineerId: '',
          assignedEngineerName: '',
          assignedEngineerPhoneShared: '',
          resolutionNote: '',
          cancellationReason: '',
          cancellationCustomerNote: '',
          invoiceId: null,
          invoiceNumber: null,
          subtotal: 0,
          discount: 0,
          grandTotal: 0,
          amountPaid: 0,
          balanceDue: 0,
          paymentStatus: 'Unpaid',
          serviceCharge: 0,
          serviceWarrantyCode: 'none',
          serviceWarrantyLabel: 'No Warranty',
          serviceWarrantyStart: null,
          serviceWarrantyExpiry: null,
          createdAt: now,
          updatedAt: now
        });

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'created',
          actorLabel: adminSession.email || 'Admin',
          note: 'Admin task created.',
          createdAt: now
        });

        const accessLink = (email || phone.e164)
          ? await auth.createCustomerAccessLink(customer, booking.id, req)
          : null;
        const notifications = await notifyBookingEvent('booking_confirmed', {
          booking,
          customer,
          accessUrl: accessLink ? accessLink.url : 'https://fixfly.in/my-bookings'
        });

        const payload = {
          ok: true,
          booking: await hydrateBooking(booking, { includePrivateAdmin: true }),
          customer: Object.assign({}, customer, { created }),
          notifications
        };
        if (idemKey) await db.saveIdempotencyRecord('admin_task:' + idemKey, payload);
        return sendJson(res, 201, payload);
      }

      if (action === 'create') {
        if (idemKey) {
          const cached = await db.getIdempotencyRecord('create:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 201, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const source = body.source === 'admin_manual' ? 'admin_manual' : 'customer_web';
        if (source === 'admin_manual' && !adminSession) {
          return sendError(res, 401, 'Admin authentication required to create manual bookings.');
        }

        const customerName = String(body.customerName || '').trim();
        const phone = normalizePhone(body.customerPhone);
        const email = normalizeEmail(body.customerEmail);
        const deviceCategory = String(body.deviceCategory || 'Laptop').trim();
        const serviceId = String(body.serviceId || '').trim();
        const serviceTitle = String(body.serviceTitle || `${deviceCategory} Repair`).trim();
        const issueSummary = String(body.issueSummary || '').trim();
        const serviceAddress = String(body.serviceAddress || '').trim();
        const preferredDate = String(body.preferredDate || getTodayIstYmd()).trim();
        const preferredTime = String(body.preferredTime || '12:00 PM - 3:00 PM').trim();

        if (!customerName) return sendError(res, 400, 'Customer name is required.');
        if (!phone.e164) return sendError(res, 400, 'Please enter a valid 10-digit mobile/WhatsApp number.');
        if (!issueSummary) return sendError(res, 400, 'Please describe the device issue.');
        if (!serviceAddress) return sendError(res, 400, 'Full service address is required.');

        const { customer, created } = await upsertCustomer({
          name: customerName,
          phone,
          email,
          address: serviceAddress
        });

        let assignedEngineerId = '';
        let assignedEngineerName = '';
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            assignedEngineerId = eng.id;
            assignedEngineerName = eng.name || '';
          }
        }

        const seq = await db.nextCounter('booking');
        const year = getTodayIstYmd().slice(0, 4);
        const bookingCode = `FF-${year}-${String(seq).padStart(4, '0')}`;
        const bookingId = db.newId('bkg');
        const now = new Date().toISOString();

        const booking = await db.setDoc('bookings', bookingId, {
          bookingCode,
          source,
          status: 'New',
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay,
          customerPhoneE164: customer.phoneE164,
          customerEmail: customer.email || '',
          deviceCategory,
          serviceId,
          serviceTitle,
          issueSummary,
          serviceAddress,
          preferredDate,
          preferredTime,
          previousDate: null,
          previousTime: null,
          whatsappOptIn: body.whatsappOptIn !== false,
          assignedEngineerId,
          assignedEngineerName,
          assignedEngineerPhoneShared: '',
          resolutionNote: '',
          cancellationReason: '',
          cancellationCustomerNote: '',
          invoiceId: null,
          invoiceNumber: null,
          subtotal: 0,
          discount: 0,
          grandTotal: 0,
          amountPaid: 0,
          balanceDue: 0,
          paymentStatus: 'Unpaid',
          serviceCharge: 0,
          serviceWarrantyCode: 'none',
          serviceWarrantyLabel: 'No Warranty',
          serviceWarrantyStart: null,
          serviceWarrantyExpiry: null,
          createdAt: now,
          updatedAt: now
        });

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'created',
          actorLabel: source === 'admin_manual' ? (adminSession.email || 'Admin') : 'Customer Web',
          note: `Booking registered (${deviceCategory}) for ${preferredDate} ${preferredTime}.`,
          createdAt: now
        });

        // Private internal admin notes MUST ONLY live in privateAdmin subcollection
        if (source === 'admin_manual' && body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const accessLink = await auth.createCustomerAccessLink(customer, booking.id, req);
        const notifications = await notifyBookingEvent('booking_confirmed', {
          booking,
          customer,
          accessUrl: accessLink.url
        });

        const customerToken = auth.signSessionToken({
          scope: 'customer',
          customerId: customer.id
        });
        if (source !== 'admin_manual') {
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, customerToken, req);
        }

        const hydrated = await hydrateBooking(booking, { includePrivateAdmin: source === 'admin_manual' });
        const payload = {
          ok: true,
          booking: hydrated,
          customer: Object.assign({}, customer, { created }),
          customerToken: source === 'admin_manual' ? undefined : customerToken,
          notifications
        };

        if (idemKey) {
          await db.saveIdempotencyRecord('create:' + idemKey, payload);
        }
        return sendJson(res, 201, payload);
      }

      if (action === 'preview_complete') {
        if (!adminSession) return sendError(res, 401, 'Admin authentication required.');
        try {
          const preview = validateAndComputeBilling(body);
          return sendJson(res, 200, { ok: true, preview });
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }

      if (action === 'complete') {
        if (!adminSession) return sendError(res, 401, 'Admin authentication required.');

        if (idemKey) {
          const cached = await db.getIdempotencyRecord('complete:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 200, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const bookingId = String(body.bookingId || '').trim();
        const booking = await db.getDoc('bookings', bookingId);
        if (!booking) return sendError(res, 404, 'Booking not found.');
        if (booking.status === 'Completed') {
          return sendError(res, 400, 'Booking is already completed.');
        }
        if (booking.status === 'Cancelled') {
          return sendError(res, 400, 'Cannot complete a cancelled booking.');
        }

        const resolutionNote = String(body.resolutionNote || '').trim();
        if (!resolutionNote) return sendError(res, 400, 'Resolution note (work performed) is required.');

        let calc;
        try {
          calc = validateAndComputeBilling(body);
        } catch (err) {
          return sendError(res, 400, err.message);
        }

        const now = new Date().toISOString();
        const engineerName = String(body.engineerName || booking.assignedEngineerName || 'Fixfly Engineer').trim();
        const engineerPhoneRaw = String(body.engineerPhone || '').trim();
        const shareEngineerPhone = Boolean(body.shareEngineerPhone);
        const assignedEngineerPhoneShared = shareEngineerPhone && engineerPhoneRaw ? engineerPhoneRaw : '';
        const paymentMethod = String(body.paymentMethod || (calc.amountPaid > 0 ? 'UPI' : 'Unpaid')).trim();
        const paymentReference = String(body.paymentReference || '').trim();

        // Save spare part items in subcollection
        const savedItems = [];
        for (const it of calc.items) {
          const saved = await db.setSubDoc('bookings', booking.id, 'items', db.newId('itm'), Object.assign({}, it, {
            bookingId: booking.id,
            customerId: booking.customerId,
            createdAt: now
          }));
          savedItems.push(saved);
        }

        // Save private internal admin notes strictly in privateAdmin subcollection
        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const settings = await db.getPublicSettings();
        const invSeq = await db.nextCounter('invoice');
        const year = getTodayIstYmd().slice(0, 4);
        const prefix = String(settings.invoicePrefix || 'FF-INV').replace(/[^A-Za-z0-9-]/g, '') || 'FF-INV';
        const invoiceNumber = `${prefix}-${year}-${String(invSeq).padStart(4, '0')}`;
        const invoiceId = db.newId('inv');

        const updatedBooking = await db.setDoc('bookings', booking.id, {
          status: 'Completed',
          completedAt: now,
          resolutionNote,
          assignedEngineerName: engineerName,
          assignedEngineerPhoneShared,
          invoiceId,
          invoiceNumber,
          serviceCharge: calc.serviceCharge,
          otherCharges: calc.otherCharges,
          subtotal: calc.subtotal,
          discount: calc.discount,
          grandTotal: calc.grandTotal,
          amountPaid: calc.amountPaid,
          balanceDue: calc.balanceDue,
          paymentStatus: calc.paymentStatus,
          paymentMethod,
          paymentReference,
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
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
          serviceCharge: calc.serviceCharge,
          otherCharges: calc.otherCharges,
          sparesTotal: calc.sparesTotal,
          subtotal: calc.subtotal,
          discount: calc.discount,
          grandTotal: calc.grandTotal,
          amountPaid: calc.amountPaid,
          balanceDue: calc.balanceDue,
          paymentStatus: calc.paymentStatus,
          paymentMethod,
          paymentReference,
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
          issuedAt: now,
          updatedAt: now
        };

        const pdfBuffer = await generateStandardInvoicePdfBuffer({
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

        const invoice = await db.setDoc('invoices', invoiceId, Object.assign({}, invoiceDraft, {
          pdfFileId: storedPdf.id,
          pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoiceId)}&format=pdf`
        }));

        if (calc.amountPaid > 0) {
          await db.setDoc('payments', db.newId('pay'), {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            bookingId: booking.id,
            bookingCode: booking.bookingCode,
            customerId: booking.customerId,
            customerName: booking.customerName,
            amount: calc.amountPaid,
            method: paymentMethod,
            status: 'Received',
            referenceNo: paymentReference,
            notes: 'Initial payment recorded on task completion.',
            recordedBy: adminSession.email || 'Admin',
            paidAt: now,
            createdAt: now
          });
        }

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'completed',
          actorLabel: adminSession.email || 'Admin',
          note: `Task completed. Standard Service Invoice ${invoiceNumber} issued (Total Rs. ${calc.grandTotal}, Paid Rs. ${calc.amountPaid}).`,
          createdAt: now
        });

        const customer = (await db.getDoc('customers', booking.customerId)) || {
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        };
        const accessLink = await auth.createCustomerAccessLink(customer, booking.id, req);
        const notifications = await notifyBookingEvent('booking_completed', {
          booking: updatedBooking,
          customer,
          invoice,
          accessUrl: accessLink.url,
          pdfBuffer
        });

        const hydrated = await hydrateBooking(updatedBooking, { includePrivateAdmin: true });
        const payload = { ok: true, booking: hydrated, invoice, notifications };
        if (idemKey) {
          await db.saveIdempotencyRecord('complete:' + idemKey, payload);
        }
        return sendJson(res, 200, payload);
      }

      return sendError(res, 400, 'Unsupported booking POST action.');
    }

    // ==================== PATCH BOOKINGS (RESCHEDULE / CANCEL / STATUS) ====================
    if (req.method === 'PATCH') {
      if (!adminSession) return sendError(res, 401, 'Admin authentication required.');
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const bookingId = String(body.bookingId || '').trim();

      const booking = await db.getDoc('bookings', bookingId);
      if (!booking) return sendError(res, 404, 'Booking not found.');

      const now = new Date().toISOString();

      if (action === 'reschedule') {
        if (['Completed', 'Cancelled'].includes(booking.status)) {
          return sendError(res, 400, 'Completed or cancelled bookings cannot be rescheduled.');
        }
        const reason = String(body.reason || '').trim();
        const newDate = String(body.newDate || '').trim();
        const newTime = String(body.newTime || '').trim();
        if (!reason || !newDate || !newTime) {
          return sendError(res, 400, 'Reschedule reason, new date, and new time slot are required.');
        }

        const rawImages = Array.isArray(body.images) ? body.images : [];
        if (rawImages.length > 2) {
          return sendError(res, 400, 'Maximum 2 optional images can be attached to a reschedule event.');
        }

        const storedImages = [];
        for (let i = 0; i < rawImages.length; i++) {
          let parsed;
          try {
            parsed = storage.parseDataUrlImage(rawImages[i], `reschedule_${i + 1}.png`);
          } catch (err) {
            return sendError(res, 400, err.message);
          }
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

        const oldDate = booking.preferredDate;
        const oldTime = booking.preferredTime;

        const updated = await db.setDoc('bookings', booking.id, {
          status: 'Rescheduled',
          previousDate: oldDate,
          previousTime: oldTime,
          preferredDate: newDate,
          preferredTime: newTime,
          updatedAt: now
        }, true);

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'rescheduled',
          oldDate,
          oldTime,
          newDate,
          newTime,
          reason,
          images: storedImages,
          actorLabel: adminSession.email || 'Admin',
          createdAt: now
        });

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const customer = (await db.getDoc('customers', booking.customerId)) || {
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          email: booking.customerEmail
        };
        const accessLink = await auth.createCustomerAccessLink(customer, booking.id, req);
        const notifications = await notifyBookingEvent('booking_rescheduled', {
          booking: updated,
          customer,
          accessUrl: accessLink.url,
          extraNote: reason
        });

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated, notifications });
      }

      if (action === 'cancel') {
        if (booking.status === 'Completed') {
          return sendError(res, 400, 'Completed bookings cannot be cancelled.');
        }
        const cancellationReason = String(body.cancellationReason || '').trim();
        if (!cancellationReason) {
          return sendError(res, 400, 'Cancellation reason is required.');
        }

        const updated = await db.setDoc('bookings', booking.id, {
          status: 'Cancelled',
          cancellationReason,
          cancellationCustomerNote: String(body.customerNote || '').trim(),
          cancelledAt: now,
          updatedAt: now
        }, true);

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'cancelled',
          reason: cancellationReason,
          actorLabel: adminSession.email || 'Admin',
          createdAt: now
        });

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const customer = (await db.getDoc('customers', booking.customerId)) || {
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          email: booking.customerEmail
        };
        const notifications = await notifyBookingEvent('booking_cancelled', {
          booking: updated,
          customer,
          extraNote: cancellationReason
        });

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated, notifications });
      }

      if (action === 'update_status') {
        const patch = { updatedAt: now };
        if (body.status && BOOKING_STATUSES.includes(body.status)) {
          patch.status = body.status;
        }
        let engPhone = '';
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            patch.assignedEngineerId = eng.id;
            patch.assignedEngineerName = eng.name || body.assignedEngineerName || '';
            engPhone = eng.phone || '';
          }
        } else if (body.assignedEngineerName !== undefined) {
          patch.assignedEngineerName = String(body.assignedEngineerName || '').trim();
        }
        if (body.shareEngineerPhone !== undefined) {
          patch.assignedEngineerPhoneShared = body.shareEngineerPhone ? (engPhone || body.engineerPhone || '') : '';
        }

        const updated = await db.setDoc('bookings', booking.id, patch, true);
        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'status_updated',
          actorLabel: adminSession.email || 'Admin',
          note: `Status: ${updated.status}${updated.assignedEngineerName ? ' | Engineer: ' + updated.assignedEngineerName : ''}`,
          createdAt: now
        });

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated });
      }

      return sendError(res, 400, 'Unsupported booking PATCH action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Bookings request failed.');
  }
};
