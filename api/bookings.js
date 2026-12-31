'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent, sendEngineerAssignmentEmail } = require('./_lib/notifications');
const {
  WARRANTY_BY_CODE,
  OPEN_STATUSES,
  BOOKING_STATUSES,
  normalizePhone,
  normalizeEmail,
  getTodayIstYmd,
  computeWarrantyDates,
  isWarrantyActive,
  roundMoney,
  getAppBaseUrl
} = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody, getIdempotencyKey, attachCorsContext, handleCorsPreflight } = require('./_lib/http');
const {
  ENGINEER_SHARE_PERCENT,
  computeEngineerEarning,
  upsertEngineerEarningLedger,
  reverseEngineerEarningLedger,
  emitEngineerAssignmentSignal,
  clearTaskFromEngineerSignal
} = require('./_lib/vendorEarnings');

async function dispatchEngineerTaskAssignment({ booking, engineer, adminNote = '', reason = 'assigned', req = null }) {
  if (!booking || !booking.assignedEngineerId) return null;
  let eng = engineer;
  if (!eng || eng.id !== booking.assignedEngineerId) {
    eng = await db.getDoc('engineers', booking.assignedEngineerId).catch(() => null);
  }
  await emitEngineerAssignmentSignal(booking, reason).catch(() => {});
  if (!eng) return null;
  try {
    const res = await sendEngineerAssignmentEmail({ booking, engineer: eng, adminNote, req });
    return {
      engineerId: eng.id,
      engineerName: eng.name || booking.assignedEngineerName || 'Engineer',
      engineerPhone: res.engineerPhone || eng.phone || '',
      engineerEmail: res.to || eng.email || '',
      emailStatus: res.status || 'skipped',
      emailError: res.error || res.reason || '',
      viewTaskUrl: res.viewTaskUrl || '',
      whatsappText: res.whatsappText || '',
      whatsappUrl: res.whatsappUrl || ''
    };
  } catch (err) {
    return {
      engineerId: eng.id,
      engineerName: eng.name || booking.assignedEngineerName || 'Engineer',
      engineerPhone: eng.phone || '',
      engineerEmail: eng.email || '',
      emailStatus: 'failed',
      emailError: err.message || 'Failed to send engineer assignment email.',
      viewTaskUrl: '',
      whatsappText: '',
      whatsappUrl: ''
    };
  }
}

async function hydrateBooking(booking, { includePrivateAdmin = false, claimsByBookingId = null, invoicesById = null } = {}) {
  const [eventsRaw, itemsRaw, invoice, claimsRaw, privateNotesRaw] = await Promise.all([
    db.listSubCollection('bookings', booking.id, 'events'),
    db.listSubCollection('bookings', booking.id, 'items'),
    booking.invoiceId
      ? (invoicesById ? Promise.resolve(invoicesById.get(booking.invoiceId) || null) : db.getDoc('invoices', booking.invoiceId))
      : Promise.resolve(null),
    claimsByBookingId
      ? Promise.resolve(claimsByBookingId.get(booking.id) || [])
      : db.queryWhere('warrantyClaims', 'bookingId', booking.id),
    includePrivateAdmin
      ? db.listSubCollection('bookings', booking.id, 'privateAdmin')
      : Promise.resolve(null)
  ]);

  const today = getTodayIstYmd();
  const events = eventsRaw
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .map(ev => {
      if (!Array.isArray(ev.images) || ev.images.length === 0) return ev;
      const hydratedImages = ev.images.map(img => {
        if (!img || !img.url) return img;
        if (String(img.url).startsWith('/api/files?id=') && img.fileId && !String(img.url).includes('&dl=')) {
          const dl = auth.signDownloadToken({
            fileId: img.fileId,
            customerId: booking.customerId,
            actor: includePrivateAdmin ? 'admin' : 'customer'
          });
          return Object.assign({}, img, {
            signedUrl: `${img.url}&dl=${encodeURIComponent(dl)}`
          });
        }
        return img;
      });
      return Object.assign({}, ev, { images: hydratedImages });
    });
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

async function hydrateBookingsBatch(rows, { includePrivateAdmin = false } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  // For small batches (e.g. a single customer's 1-5 bookings), avoid full-collection scans
  // of warrantyClaims & invoices; hydrateBooking will fetch only the needed docs via getDoc/queryWhere.
  let claimsByBookingId = null;
  let invoicesById = null;
  if (rows.length > 5) {
    const needInvoices = rows.some(b => b && b.invoiceId);
    const [allClaims, allInvoices] = await Promise.all([
      db.listCollection('warrantyClaims'),
      needInvoices ? db.listCollection('invoices') : Promise.resolve([])
    ]);

    claimsByBookingId = new Map();
    for (const c of allClaims) {
      if (!c || !c.bookingId) continue;
      if (!claimsByBookingId.has(c.bookingId)) claimsByBookingId.set(c.bookingId, []);
      claimsByBookingId.get(c.bookingId).push(c);
    }
    invoicesById = new Map();
    for (const inv of allInvoices) {
      if (inv && inv.id) invoicesById.set(inv.id, inv);
    }
  }

  // Bounded concurrency (batch of 8) to keep Firestore RPC latency low and prevent timeouts
  const out = new Array(rows.length);
  const BATCH_SIZE = 8;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const slice = rows.slice(i, i + BATCH_SIZE);
    const hydratedSlice = await Promise.all(
      slice.map(b => hydrateBooking(b, { includePrivateAdmin, claimsByBookingId, invoicesById }))
    );
    for (let j = 0; j < hydratedSlice.length; j++) {
      out[i + j] = hydratedSlice[j];
    }
  }
  return out;
}

function validateAndComputeBilling(body, todayYmd = getTodayIstYmd()) {
  const sparesInput = Array.isArray(body.spares)
    ? body.spares
    : (Array.isArray(body.items) ? body.items : []);
  const items = [];
  let sparesTotal = 0;

  for (let i = 0; i < sparesInput.length; i++) {
    const row = sparesInput[i] || {};
    const partName = String(row.partName || '').trim();
    if (!partName) continue;
    const quantity = Math.max(1, Math.round(Number(row.quantity || 1)));
    const rawUnit = row.unitPrice !== undefined && row.unitPrice !== null && row.unitPrice !== ''
      ? row.unitPrice
      : (row.unitCost !== undefined && row.unitCost !== null && row.unitCost !== '' ? row.unitCost : 0);
    const unitPrice = roundMoney(rawUnit);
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
  const hasExplicitPaid = body.amountPaid !== undefined && body.amountPaid !== null && body.amountPaid !== '';
  const amountPaid = (body.markPaidInFull === true || !hasExplicitPaid)
    ? grandTotal
    : roundMoney(Math.max(0, Number(body.amountPaid || 0)));
  const balanceDue = roundMoney(Math.max(0, grandTotal - amountPaid));

  let paymentStatus = 'Paid';
  if (grandTotal > 0 && amountPaid === 0) paymentStatus = 'Unpaid';
  else if (grandTotal > 0 && amountPaid < grandTotal) paymentStatus = 'Partially Paid';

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
  const safePhone = phone || { e164: '', display: '', digits10: '' };
  const safeEmail = email || '';
  let existing = [];
  if (safePhone.e164) {
    existing = await db.queryWhere('customers', 'phoneE164', safePhone.e164);
  } else if (safeEmail) {
    existing = await db.queryWhere('customers', 'email', safeEmail);
  }

  const now = new Date().toISOString();
  if (existing.length > 0) {
    const prev = existing[0];
    const updated = await db.setDoc('customers', prev.id, {
      name: (name && name !== 'Walk-in Customer') ? name : (prev.name || name || 'Walk-in Customer'),
      phoneE164: safePhone.e164 || prev.phoneE164 || '',
      phoneDisplay: safePhone.display || prev.phoneDisplay || '',
      email: safeEmail || prev.email || '',
      address: address || prev.address || '',
      updatedAt: now
    }, true);
    return { customer: updated, created: false };
  }

  const id = db.newId('cust');
  const createdRec = await db.setDoc('customers', id, {
    name: name || 'Walk-in Customer',
    phoneE164: safePhone.e164 || '',
    phoneDisplay: safePhone.display || '',
    email: safeEmail,
    address: address || '',
    createdAt: now,
    updatedAt: now
  });
  return { customer: createdRec, created: true };
}

function extractDigits10(val) {
  const digits = String(val || '').replace(/\D+/g, '');
  if (digits.length < 10) return '';
  return digits.slice(-10);
}

function customerOwnsBooking(booking, session) {
  if (!booking || !session) return false;
  if (session.customerId && booking.customerId === session.customerId) return true;
  const sessDigits = extractDigits10(session.phoneE164 || session.phoneDisplay);
  const bkgDigits = extractDigits10(booking.customerPhoneE164 || booking.customerPhone);
  if (sessDigits && bkgDigits && sessDigits === bkgDigits) return true;
  const sessEmail = String(session.email || '').trim().toLowerCase();
  const bkgEmail = String(booking.customerEmail || '').trim().toLowerCase();
  if (sessEmail && bkgEmail && sessEmail === bkgEmail) return true;
  return false;
}

async function findCustomerBookingsIndexed(session, extraBookingId = null, fresh = false) {
  if (!session) return [];
  const qOpts = fresh ? { fresh: true } : null;
  const queries = [];
  if (extraBookingId) {
    queries.push(db.getDoc('bookings', extraBookingId).then(d => (d ? [d] : [])));
  }
  if (session.customerId) {
    queries.push(db.queryWhere('bookings', 'customerId', session.customerId, qOpts));
  }
  const phoneE164 = String(session.phoneE164 || '').trim();
  if (phoneE164) {
    queries.push(db.queryWhere('bookings', 'customerPhoneE164', phoneE164, qOpts));
  }
  const emailLower = String(session.email || '').trim().toLowerCase();
  if (emailLower) {
    queries.push(db.queryWhere('bookings', 'customerEmail', emailLower, qOpts));
  }
  const results = await Promise.all(queries);
  const byId = new Map();
  for (const arr of results) {
    for (const b of (arr || [])) {
      if (b && b.id && (b.id === extraBookingId || customerOwnsBooking(b, session))) {
        byId.set(b.id, b);
      }
    }
  }
  return Array.from(byId.values());
}

module.exports = async function handler(req, res) {
  attachCorsContext(req, res);
  if (req && req.method === 'OPTIONS') {
    return handleCorsPreflight(req, res);
  }
  try {
    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);

    // ==================== GET BOOKINGS ====================
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const isFresh = q.fresh === '1' || q.fresh === 'true';
      const isCustomerScope = q.scope === 'customer' || (!adminSession && Boolean(customerSession));

      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      if (isCustomerScope) {
        if (!customerSession) return sendError(res, 401, 'Customer session required.');

        if (q.bookingId) {
          const booking = await db.getDoc('bookings', q.bookingId);
          if (!booking) return sendError(res, 404, 'Booking not found.');
          if (!customerOwnsBooking(booking, customerSession)) {
            return sendError(res, 403, 'Access denied to this booking.');
          }
          const hydrated = await hydrateBooking(booking, { includePrivateAdmin: false });
          return sendJson(res, 200, { ok: true, booking: hydrated });
        }

        const mine = await findCustomerBookingsIndexed(customerSession, null, isFresh);
        mine.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const hydrated = await hydrateBookingsBatch(mine, { includePrivateAdmin: false });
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

      const allRows = await db.listCollection('bookings', null, isFresh ? { fresh: true } : null);
      const counts = {
        pending: allRows.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)).length,
        completed: allRows.filter(b => b.status === 'Completed').length,
        cancelled: allRows.filter(b => b.status === 'Cancelled').length,
        total: allRows.length
      };

      let rows = allRows;
      const statusFilter = String(q.status || '').trim().toLowerCase();
      if (statusFilter === 'pending') {
        rows = rows.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status));
      } else if (statusFilter === 'open') {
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
          [b.bookingCode, b.bookingType, b.originalBookingCode, b.warrantyClaimCode, b.customerName, b.customerPhone, b.customerEmail, b.deviceCategory, b.deviceModel, b.serviceTitle, b.issueSummary, b.serviceAddress, b.invoiceNumber]
            .some(v => String(v || '').toLowerCase().includes(search))
        );
      }

      rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const isLite = q.lite === '1' || q.lite === 'true' || q.summary === '1';
      if (isLite) {
        return sendJson(res, 200, { ok: true, lite: true, bookings: rows, counts });
      }
      const hydrated = await hydrateBookingsBatch(rows, { includePrivateAdmin: true });
      return sendJson(res, 200, { ok: true, bookings: hydrated, counts });
    }

    // ==================== POST BOOKINGS (CREATE / PREVIEW / COMPLETE) ====================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'create').trim();
      const idemKey = getIdempotencyKey(req, body);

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

        const isAdminManual = source === 'admin_manual';
        const rawCustomerName = String(body.customerName || '').trim();
        const rawPhoneStr = String(body.customerPhone || '').trim();
        const phone = rawPhoneStr ? normalizePhone(rawPhoneStr) : { e164: '', display: '', digits10: '' };
        const email = normalizeEmail(body.customerEmail);
        const derivedNameFromEmail = email ? email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase()) : '';
        const customerName = rawCustomerName || (isAdminManual ? 'Walk-in Customer' : (derivedNameFromEmail || 'Fixfly Customer'));
        const rawDevice = String(body.deviceCategory || '').trim();
        const deviceModel = String(body.deviceModel || '').trim();
        const deviceCategoryMap = {
          'laptop': 'Laptop',
          'desktop': 'Desktop PC',
          'desktop pc': 'Desktop PC',
          'all-in-one': 'All-in-One PC',
          'all-in-one pc': 'All-in-One PC',
          'gaming pc': 'Gaming PC'
        };
        const deviceCategory = rawDevice
          ? (deviceCategoryMap[rawDevice.toLowerCase()] || rawDevice)
          : (isAdminManual ? (deviceModel ? 'Computer / Device' : 'General Device') : 'Laptop');
        const serviceId = String(body.serviceId || '').trim();
        const serviceTitle = String(body.serviceTitle || (deviceModel ? `${deviceModel} Repair` : `${deviceCategory} Repair`)).trim();
        const rawIssue = String(body.issueSummary || '').trim();
        const issueSummary = rawIssue || (isAdminManual ? 'General service / inspection' : 'Doorstep Inspection & Repair');
        const serviceAddress = String(body.serviceAddress || '').trim();
        const rawDate = body.preferredDate == null ? '' : String(body.preferredDate).trim();
        const preferredDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
        const preferredDateLabel = preferredDate || 'Flexible / Earliest Available';
        const preferredTime = String(body.preferredTime || (preferredDate ? '12:00 PM - 3:00 PM' : '')).trim();

        if (!isAdminManual) {
          if (!phone.e164) return sendError(res, 400, 'Please enter a valid 10-digit WhatsApp number.');
          if (!email) return sendError(res, 400, 'Please enter a valid email address.');
          if (!serviceAddress) return sendError(res, 400, 'Full doorstep service address is required.');
        } else if (rawPhoneStr && !phone.e164) {
          return sendError(res, 400, 'WhatsApp number format looks invalid. Enter a valid 10-digit mobile number or leave it blank.');
        }

        // If booking is submitted by an already signed-in Google customer, update & bind to their customer record
        let customer;
        let created = false;
        if (source === 'customer_web' && customerSession && customerSession.customerId) {
          const existingSignedIn = await db.getDoc('customers', customerSession.customerId);
          if (existingSignedIn) {
            const nowPatch = new Date().toISOString();
            customer = await db.setDoc('customers', existingSignedIn.id, {
              name: customerName || existingSignedIn.name,
              phoneDisplay: phone.display || existingSignedIn.phoneDisplay,
              phoneE164: phone.e164 || existingSignedIn.phoneE164,
              phoneDigits10: phone.digits10 || existingSignedIn.phoneDigits10,
              email: email || existingSignedIn.email || '',
              address: serviceAddress || existingSignedIn.address || '',
              updatedAt: nowPatch
            }, true);
          }
        }
        if (!customer) {
          const upserted = await upsertCustomer({
            name: customerName,
            phone,
            email,
            address: serviceAddress
          });
          customer = upserted.customer;
          created = upserted.created;
        }

        let assignedEngineerId = '';
        let assignedEngineerName = '';
        let assignedEngineerPhoneShared = '';
        let assignedEngDoc = null;
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            assignedEngDoc = eng;
            assignedEngineerId = eng.id;
            assignedEngineerName = eng.name || '';
            assignedEngineerPhoneShared = eng.phone || '';
          }
        }

        const seq = await db.nextCounter('booking');
        const year = getTodayIstYmd().slice(0, 4);
        const bookingCode = `FF-${year}-${String(seq).padStart(4, '0')}`;
        const bookingId = db.newId('bkg');
        const now = new Date().toISOString();

        const booking = await db.setDoc('bookings', bookingId, {
          bookingCode,
          bookingType: 'Standard Service',
          isWarrantySupport: false,
          originalBookingId: null,
          originalBookingCode: null,
          warrantyClaimId: null,
          warrantyClaimCode: null,
          source,
          status: 'New',
          customerId: customer.id,
          customerUid: customer.firebaseUid || null,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay || '',
          customerPhoneE164: customer.phoneE164 || '',
          customerEmail: customer.email || '',
          deviceCategory,
          deviceModel,
          serviceId,
          serviceTitle,
          issueSummary,
          serviceAddress,
          city: String(body.city || '').trim(),
          pincode: String(body.pincode || '').replace(/\D/g, '').slice(0, 6),
          locationLat: (body.locationLat !== undefined && body.locationLat !== '' && Number.isFinite(Number(body.locationLat))) ? Number(body.locationLat) : null,
          locationLng: (body.locationLng !== undefined && body.locationLng !== '' && Number.isFinite(Number(body.locationLng))) ? Number(body.locationLng) : null,
          preferredDate,
          preferredDateLabel,
          preferredTime,
          previousDate: null,
          previousTime: null,
          whatsappOptIn: body.whatsappOptIn !== false,
          assignedEngineerId,
          assignedEngineerName,
          assignedEngineerPhoneShared,
          adminAssignmentNote: body.adminAssignmentNote ? String(body.adminAssignmentNote).trim() : '',
          vendorAcceptedAt: null,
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
          visibility: 'customer',
          actorLabel: source === 'admin_manual' ? (adminSession.email || 'Admin') : 'Customer Web',
          note: `Booking registered (${deviceCategory}) — ${preferredDate ? (preferredDate + (preferredTime ? ' ' + preferredTime : '')) : 'Flexible Date'}.`,
          createdAt: now
        });

        let engineerNotification = null;
        if (booking.assignedEngineerId) {
          engineerNotification = await dispatchEngineerTaskAssignment({
            booking,
            engineer: assignedEngDoc,
            adminNote: booking.adminAssignmentNote || '',
            reason: 'assigned_on_create',
            req
          });
        }

        // Private internal admin notes MUST ONLY live in privateAdmin subcollection
        if (source === 'admin_manual' && body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', booking.id, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const accessLink = auth.createDirectBookingTrackLink(customer, booking, req);
        const createEventKey = source === 'admin_manual' ? 'admin_created_task' : 'booking_confirmed';
        const notifications = await notifyBookingEvent(createEventKey, {
          booking,
          customer,
          accessLink,
          accessUrl: accessLink.url,
          req
        });

        const notificationSummary = {
          whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
          whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
          whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
          emailStatus: (notifications.email && notifications.email.status) || 'skipped',
          emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
          adminEmailStatus: (notifications.adminEmail && notifications.adminEmail.status) || 'skipped',
          adminEmailError: (notifications.adminEmail && (notifications.adminEmail.error || notifications.adminEmail.reason)) || '',
          adminEmailFrom: (notifications.adminEmail && notifications.adminEmail.from) || 'Fixfly Innovations <info@fixfly.in>',
          adminEmailRecipient: (notifications.adminEmail && notifications.adminEmail.recipient) || 'fixfly.in@gmail.com',
          trackingUrl: accessLink.url,
          updatedAt: now
        };
        const updatedBookingWithNotif = await db.setDoc('bookings', booking.id, { notificationSummary }, true);

        const adminWaStatus = 'disabled';

        await db.setDoc('adminNotifications', db.newId('admnotif'), {
          type: 'new_booking',
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay || '',
          deviceCategory: booking.deviceCategory,
          deviceModel: booking.deviceModel || '',
          issueSummary: booking.issueSummary,
          preferredDate: booking.preferredDate,
          preferredDateLabel: booking.preferredDateLabel,
          whatsappAdminStatus: adminWaStatus,
          read: false,
          createdAt: now
        });

        const customerToken = auth.signCustomerSessionToken(customer);
        if (source !== 'admin_manual') {
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, customerToken, req);
        }

        const hydrated = await hydrateBooking(updatedBookingWithNotif, { includePrivateAdmin: source === 'admin_manual' });
        const payload = {
          ok: true,
          booking: hydrated,
          customer: Object.assign({}, customer, { created }),
          trackingUrl: accessLink.url,
          notifications,
          engineerNotification
        };
        if (source !== 'admin_manual') {
          payload.customerToken = customerToken;
          const syntheticSession = {
            customerId: customer.id,
            phoneE164: customer.phoneE164 || '',
            phoneDisplay: customer.phoneDisplay || '',
            email: customer.email || ''
          };
          const custRows = await findCustomerBookingsIndexed(syntheticSession, booking.id);
          custRows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          payload.allBookings = await hydrateBookingsBatch(custRows, { includePrivateAdmin: false });
        }

        if (idemKey) {
          try {
            await db.saveIdempotencyRecord('create:' + idemKey, payload);
          } catch (idemErr) {
            console.error('[Fixfly Bookings] Idempotency save skipped:', idemErr.message);
          }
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
        const paymentMethod = String(body.paymentMethod || (calc.paymentStatus === 'Paid' ? 'Paid' : 'Unpaid')).trim();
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
          completedByActor: 'admin',
          resolutionNote,
          assignedEngineerName: engineerName,
          assignedEngineerPhoneShared,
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
          paymentMethod,
          paymentReference,
          engineerCollectionMode: calc.paymentStatus === 'Paid' ? (paymentMethod === 'UPI' ? 'UPI' : 'Cash') : 'Payment Pending',
          engineerPaymentStatus: calc.paymentStatus === 'Paid' ? 'Collected' : 'Pending',
          engineerSharePercent: ENGINEER_SHARE_PERCENT,
          engineerEarningAmount: computeEngineerEarning(calc.grandTotal),
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
          vendorAcceptedAt: booking.vendorAcceptedAt || now,
          updatedAt: now
        }, true);

        if (updatedBooking.assignedEngineerId) {
          await clearTaskFromEngineerSignal(updatedBooking.assignedEngineerId, booking.id).catch(() => {});
        }

        await upsertEngineerEarningLedger(updatedBooking, {
          serviceCharge: calc.serviceCharge,
          sparePartsCharge: calc.sparesTotal,
          finalBillingAmount: calc.grandTotal,
          resolutionNote,
          completedAt: now
        });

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
          items: savedItems,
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

        const initialDl = auth.signDownloadToken({
          invoiceId,
          customerId: booking.customerId,
          actor: 'customer'
        });
        const invoice = await db.setDoc('invoices', invoiceId, Object.assign({}, invoiceDraft, {
          pdfFileId: storedPdf.id,
          pdfTemplateVersion: 3,
          pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoiceId)}&format=pdf&dl=${encodeURIComponent(initialDl)}`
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

        const dbCustComplete = await db.getDoc('customers', booking.customerId);
        const customer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustComplete || {}, {
          email: (dbCustComplete && dbCustComplete.email) || booking.customerEmail || '',
          phoneE164: (dbCustComplete && dbCustComplete.phoneE164) || booking.customerPhoneE164 || '',
          phoneDisplay: (dbCustComplete && dbCustComplete.phoneDisplay) || booking.customerPhone || ''
        });
        const accessLink = auth.createDirectBookingTrackLink(customer, updatedBooking, req);
        const absoluteInvoiceLink = invoice && invoice.pdfUrl
          ? `${getAppBaseUrl(req)}${invoice.pdfUrl}`
          : accessLink.url;
        const notifications = await notifyBookingEvent('booking_completed', {
          booking: updatedBooking,
          customer,
          invoice,
          accessLink,
          accessUrl: accessLink.url,
          invoiceLink: absoluteInvoiceLink,
          pdfBuffer,
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', booking.id, {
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

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
        const payload = { ok: true, booking: hydrated, invoice, notifications };
        if (idemKey) {
          await db.saveIdempotencyRecord('complete:' + idemKey, payload);
        }
        return sendJson(res, 200, payload);
      }

      // ==================== DIRECT ONE-STEP COMPLETE & BILL (NO PRE-BOOKING REQUIRED) ====================
      if (action === 'direct_complete') {
        if (!adminSession) return sendError(res, 401, 'Admin authentication required.');

        if (idemKey) {
          const cached = await db.getIdempotencyRecord('direct_complete:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 201, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const rawCustomerName = String(body.customerName || '').trim();
        const rawPhoneStr = String(body.customerPhone || '').trim();
        const phone = rawPhoneStr ? normalizePhone(rawPhoneStr) : { e164: '', display: '', digits10: '' };
        if (rawPhoneStr && !phone.e164) {
          return sendError(res, 400, 'WhatsApp number format looks invalid. Enter a valid 10-digit mobile number or leave it blank.');
        }
        const email = normalizeEmail(body.customerEmail);
        const customerName = rawCustomerName || 'Walk-in Customer';
        const serviceAddress = String(body.serviceAddress || '').trim();
        const rawDevice = String(body.deviceCategory || '').trim();
        const deviceModel = String(body.deviceModel || '').trim();
        const deviceCategoryMap = {
          'laptop': 'Laptop',
          'macbook': 'MacBook',
          'desktop': 'Desktop PC',
          'desktop pc': 'Desktop PC',
          'all-in-one': 'All-in-One PC',
          'all-in-one pc': 'All-in-One PC',
          'gaming pc': 'Gaming PC'
        };
        const deviceCategory = rawDevice
          ? (deviceCategoryMap[rawDevice.toLowerCase()] || rawDevice)
          : (deviceModel ? 'Computer / Device' : 'Laptop');
        const serviceTitle = String(body.serviceTitle || (deviceModel ? `${deviceModel} Repair` : `${deviceCategory} Repair`)).trim();
        const issueSummary = String(body.issueSummary || '').trim() || 'Direct Service & Billing';
        const resolutionNote = String(body.resolutionNote || '').trim();
        if (!resolutionNote) return sendError(res, 400, 'Resolution note (work performed) is required.');

        let calc;
        try {
          calc = validateAndComputeBilling(body);
        } catch (err) {
          return sendError(res, 400, err.message);
        }

        const upserted = await upsertCustomer({
          name: customerName,
          phone,
          email,
          address: serviceAddress
        });
        const customer = upserted.customer;

        let assignedEngineerId = '';
        let assignedEngineerName = String(body.engineerName || '').trim();
        let assignedEngineerPhoneShared = '';
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            assignedEngineerId = eng.id;
            assignedEngineerName = eng.name || assignedEngineerName;
            assignedEngineerPhoneShared = eng.phone || '';
          }
        }
        if (!assignedEngineerName) assignedEngineerName = 'Fixfly Engineer';

        const seq = await db.nextCounter('booking');
        const year = getTodayIstYmd().slice(0, 4);
        const bookingCode = `FF-${year}-${String(seq).padStart(4, '0')}`;
        const bookingId = db.newId('bkg');
        const now = new Date().toISOString();
        const todayYmd = getTodayIstYmd();

        const settings = await db.getPublicSettings();
        const invSeq = await db.nextCounter('invoice');
        const prefix = String(settings.invoicePrefix || 'FF-INV').replace(/[^A-Za-z0-9-]/g, '') || 'FF-INV';
        const invoiceNumber = `${prefix}-${year}-${String(invSeq).padStart(4, '0')}`;
        const invoiceId = db.newId('inv');

        const paymentMethod = String(body.paymentMethod || (calc.paymentStatus === 'Paid' ? 'Paid' : 'Unpaid')).trim();
        const paymentReference = String(body.paymentReference || '').trim();

        const completedBooking = await db.setDoc('bookings', bookingId, {
          bookingCode,
          bookingType: 'Standard Service',
          isWarrantySupport: false,
          originalBookingId: null,
          originalBookingCode: null,
          warrantyClaimId: null,
          warrantyClaimCode: null,
          source: 'admin_direct_complete',
          status: 'Completed',
          completedAt: now,
          completedByActor: 'admin',
          customerId: customer.id,
          customerUid: customer.firebaseUid || null,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay || '',
          customerPhoneE164: customer.phoneE164 || '',
          customerEmail: customer.email || '',
          deviceCategory,
          deviceModel,
          serviceId: '',
          serviceTitle,
          issueSummary,
          serviceAddress,
          preferredDate: todayYmd,
          preferredDateLabel: todayYmd,
          preferredTime: 'Direct Visit',
          previousDate: null,
          previousTime: null,
          whatsappOptIn: body.whatsappOptIn !== false,
          assignedEngineerId,
          assignedEngineerName,
          assignedEngineerPhoneShared,
          resolutionNote,
          cancellationReason: '',
          cancellationCustomerNote: '',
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
          paymentMethod,
          paymentReference,
          engineerCollectionMode: calc.paymentStatus === 'Paid' ? (paymentMethod === 'UPI' ? 'UPI' : 'Cash') : 'Payment Pending',
          engineerPaymentStatus: calc.paymentStatus === 'Paid' ? 'Collected' : 'Pending',
          engineerSharePercent: ENGINEER_SHARE_PERCENT,
          engineerEarningAmount: computeEngineerEarning(calc.grandTotal),
          serviceWarrantyCode: calc.serviceWarrantyCode,
          serviceWarrantyLabel: calc.serviceWarrantyLabel,
          serviceWarrantyStart: calc.serviceWarrantyStart,
          serviceWarrantyExpiry: calc.serviceWarrantyExpiry,
          createdAt: now,
          updatedAt: now
        });

        const savedItems = [];
        for (const it of calc.items) {
          const saved = await db.setSubDoc('bookings', bookingId, 'items', db.newId('itm'), Object.assign({}, it, {
            bookingId,
            customerId: customer.id,
            createdAt: now
          }));
          savedItems.push(saved);
        }

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', bookingId, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        await upsertEngineerEarningLedger(completedBooking, {
          serviceCharge: calc.serviceCharge,
          sparePartsCharge: calc.sparesTotal,
          finalBillingAmount: calc.grandTotal,
          resolutionNote,
          completedAt: now
        });

        const invoiceDraft = {
          id: invoiceId,
          invoiceNumber,
          invoiceType: 'Standard Service Invoice',
          nonGstMode: true,
          currency: 'INR',
          bookingId,
          bookingCode,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay || '',
          customerEmail: customer.email || '',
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
          items: savedItems,
          issuedAt: now,
          updatedAt: now
        };

        const pdfBuffer = await generateStandardInvoicePdfBuffer({
          invoice: invoiceDraft,
          booking: completedBooking,
          items: savedItems,
          settings
        });

        const storedPdf = await storage.savePrivateBuffer({
          buffer: pdfBuffer,
          mime: 'application/pdf',
          fileName: `${invoiceNumber}.pdf`,
          ownerCustomerId: customer.id,
          bookingId,
          purpose: 'invoice'
        });

        const initialDl = auth.signDownloadToken({
          invoiceId,
          customerId: customer.id,
          actor: 'customer'
        });
        const invoice = await db.setDoc('invoices', invoiceId, Object.assign({}, invoiceDraft, {
          pdfFileId: storedPdf.id,
          pdfTemplateVersion: 3,
          pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoiceId)}&format=pdf&dl=${encodeURIComponent(initialDl)}`
        }));

        if (calc.amountPaid > 0) {
          await db.setDoc('payments', db.newId('pay'), {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            bookingId,
            bookingCode,
            customerId: customer.id,
            customerName: customer.name,
            amount: calc.amountPaid,
            method: paymentMethod,
            status: 'Received',
            referenceNo: paymentReference,
            notes: 'Direct one-step task completion & payment recorded.',
            recordedBy: adminSession.email || 'Admin',
            paidAt: now,
            createdAt: now
          });
        }

        await db.setSubDoc('bookings', bookingId, 'events', db.newId('evt'), {
          type: 'completed',
          actorLabel: adminSession.email || 'Admin',
          note: `Direct task completed. Standard Service Invoice ${invoiceNumber} issued (Total Rs. ${calc.grandTotal}, Paid Rs. ${calc.amountPaid}).`,
          createdAt: now
        });

        const accessLink = auth.createDirectBookingTrackLink(customer, completedBooking, req);
        const absoluteInvoiceLink = invoice && invoice.pdfUrl
          ? `${getAppBaseUrl(req)}${invoice.pdfUrl}`
          : accessLink.url;
        const notifications = await notifyBookingEvent('booking_completed', {
          booking: completedBooking,
          customer,
          invoice,
          accessLink,
          accessUrl: accessLink.url,
          invoiceLink: absoluteInvoiceLink,
          pdfBuffer,
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', bookingId, {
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

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
        const payload = { ok: true, booking: hydrated, invoice, customer, notifications };
        if (idemKey) {
          await db.saveIdempotencyRecord('direct_complete:' + idemKey, payload);
        }
        return sendJson(res, 201, payload);
      }

      // ==================== DIRECT ONE-STEP RESCHEDULE (NO PRE-BOOKING REQUIRED) ====================
      if (action === 'direct_reschedule') {
        if (!adminSession) return sendError(res, 401, 'Admin authentication required.');

        if (idemKey) {
          const cached = await db.getIdempotencyRecord('direct_reschedule:' + idemKey);
          if (cached && cached.response) {
            return sendJson(res, 201, Object.assign({}, cached.response, { idempotentReplay: true }));
          }
        }

        const reason = String(body.reason || '').trim();
        const newDate = String(body.newDate || '').trim();
        const newTime = String(body.newTime || '').trim();
        if (!reason || !newDate || !newTime) {
          return sendError(res, 400, 'Reschedule reason, new date, and new time slot are required.');
        }

        const rawCustomerName = String(body.customerName || '').trim();
        const rawPhoneStr = String(body.customerPhone || '').trim();
        const phone = rawPhoneStr ? normalizePhone(rawPhoneStr) : { e164: '', display: '', digits10: '' };
        if (rawPhoneStr && !phone.e164) {
          return sendError(res, 400, 'WhatsApp number format looks invalid. Enter a valid 10-digit mobile number or leave it blank.');
        }
        const email = normalizeEmail(body.customerEmail);
        const customerName = rawCustomerName || 'Walk-in Customer';
        const serviceAddress = String(body.serviceAddress || '').trim();
        const rawDevice = String(body.deviceCategory || '').trim();
        const deviceModel = String(body.deviceModel || '').trim();
        const deviceCategoryMap = {
          'laptop': 'Laptop',
          'macbook': 'MacBook',
          'desktop': 'Desktop PC',
          'desktop pc': 'Desktop PC',
          'all-in-one': 'All-in-One PC',
          'all-in-one pc': 'All-in-One PC',
          'gaming pc': 'Gaming PC'
        };
        const deviceCategory = rawDevice
          ? (deviceCategoryMap[rawDevice.toLowerCase()] || rawDevice)
          : (deviceModel ? 'Computer / Device' : 'Laptop');
        const serviceTitle = String(body.serviceTitle || (deviceModel ? `${deviceModel} Repair` : `${deviceCategory} Repair`)).trim();
        const issueSummary = String(body.issueSummary || '').trim() || reason;

        const rawImages = Array.isArray(body.images)
          ? body.images
          : (Array.isArray(body.rescheduleImages) ? body.rescheduleImages : []);
        if (rawImages.length > 5) {
          return sendError(res, 400, 'Maximum 5 proof images can be attached to a reschedule event.');
        }

        const upserted = await upsertCustomer({
          name: customerName,
          phone,
          email,
          address: serviceAddress
        });
        const customer = upserted.customer;

        let assignedEngineerId = '';
        let assignedEngineerName = '';
        let assignedEngineerPhoneShared = '';
        let assignedEngineerObj = null;
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            assignedEngineerObj = eng;
            assignedEngineerId = eng.id;
            assignedEngineerName = eng.name || '';
            assignedEngineerPhoneShared = eng.phone || '';
          }
        }

        const seq = await db.nextCounter('booking');
        const year = getTodayIstYmd().slice(0, 4);
        const bookingCode = `FF-${year}-${String(seq).padStart(4, '0')}`;
        const bookingId = db.newId('bkg');
        const now = new Date().toISOString();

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
              console.warn('[Fixfly Direct Reschedule] Cloudinary fallback:', cloudErr.message);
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
              ownerCustomerId: customer.id,
              bookingId,
              purpose: 'reschedule'
            });
            storedImages.push({ fileId: saved.id, url: saved.url, fileName: saved.fileName });
          }
        }

        const rescheduledBooking = await db.setDoc('bookings', bookingId, {
          bookingCode,
          bookingType: 'Standard Service',
          isWarrantySupport: false,
          originalBookingId: null,
          originalBookingCode: null,
          warrantyClaimId: null,
          warrantyClaimCode: null,
          source: 'admin_direct_reschedule',
          status: 'Rescheduled',
          customerId: customer.id,
          customerUid: customer.firebaseUid || null,
          customerName: customer.name,
          customerPhone: customer.phoneDisplay || '',
          customerPhoneE164: customer.phoneE164 || '',
          customerEmail: customer.email || '',
          deviceCategory,
          deviceModel,
          serviceId: '',
          serviceTitle,
          issueSummary,
          serviceAddress,
          preferredDate: newDate,
          preferredDateLabel: newDate,
          preferredTime: newTime,
          previousDate: null,
          previousTime: null,
          whatsappOptIn: body.whatsappOptIn !== false,
          assignedEngineerId,
          assignedEngineerName,
          assignedEngineerPhoneShared,
          resolutionNote: '',
          rescheduleReason: reason,
          rescheduleImages: storedImages,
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

        await db.setSubDoc('bookings', bookingId, 'events', db.newId('evt'), {
          type: 'rescheduled',
          oldDate: null,
          oldTime: null,
          newDate,
          newTime,
          reason,
          images: storedImages,
          actorLabel: adminSession.email || 'Admin',
          createdAt: now
        });

        let engineerNotification = null;
        if (rescheduledBooking.assignedEngineerId) {
          engineerNotification = await dispatchEngineerTaskAssignment({
            booking: rescheduledBooking,
            engineer: assignedEngineerObj,
            adminNote: body.adminAssignmentNote || reason,
            reason: 'assigned_on_create',
            req
          });
        }

        if (body.internalNotes && String(body.internalNotes).trim()) {
          await db.setSubDoc('bookings', bookingId, 'privateAdmin', db.newId('note'), {
            note: String(body.internalNotes).trim(),
            createdBy: adminSession.email || 'Admin',
            createdAt: now
          });
        }

        const accessLink = auth.createDirectBookingTrackLink(customer, rescheduledBooking, req);
        const notifications = await notifyBookingEvent('booking_rescheduled', {
          booking: rescheduledBooking,
          customer,
          accessLink,
          accessUrl: accessLink.url,
          extraNote: reason,
          rescheduleImages: storedImages,
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', bookingId, {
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

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
        const payload = { ok: true, booking: hydrated, customer, notifications, engineerNotification };
        if (idemKey) {
          await db.saveIdempotencyRecord('direct_reschedule:' + idemKey, payload);
        }
        return sendJson(res, 201, payload);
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
        if (rawImages.length > 5) {
          return sendError(res, 400, 'Maximum 5 proof images can be attached to a reschedule event.');
        }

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
              console.warn('[Fixfly Reschedule] Server Cloudinary upload fallback:', cloudErr.message);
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

        const dbCustResched = await db.getDoc('customers', booking.customerId);
        const customer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustResched || {}, {
          email: (dbCustResched && dbCustResched.email) || booking.customerEmail || '',
          phoneE164: (dbCustResched && dbCustResched.phoneE164) || booking.customerPhoneE164 || '',
          phoneDisplay: (dbCustResched && dbCustResched.phoneDisplay) || booking.customerPhone || ''
        });
        const accessLink = auth.createDirectBookingTrackLink(customer, updated, req);
        const notifications = await notifyBookingEvent('booking_rescheduled', {
          booking: updated,
          customer,
          accessLink,
          accessUrl: accessLink.url,
          extraNote: reason,
          rescheduleImages: storedImages,
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', booking.id, {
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

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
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

        if (booking.assignedEngineerId) {
          await clearTaskFromEngineerSignal(booking.assignedEngineerId, booking.id).catch(() => {});
        }

        await reverseEngineerEarningLedger(booking.id, `Task cancelled by Admin: ${cancellationReason}`);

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

        const dbCustCancel = await db.getDoc('customers', booking.customerId);
        const customer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustCancel || {}, {
          email: (dbCustCancel && dbCustCancel.email) || booking.customerEmail || '',
          phoneE164: (dbCustCancel && dbCustCancel.phoneE164) || booking.customerPhoneE164 || '',
          phoneDisplay: (dbCustCancel && dbCustCancel.phoneDisplay) || booking.customerPhone || ''
        });
        const cancelTrackLink = auth.createDirectBookingTrackLink(customer, updated, req);
        const notifications = await notifyBookingEvent('booking_cancelled', {
          booking: updated,
          customer,
          accessLink: cancelTrackLink,
          accessUrl: cancelTrackLink.url,
          extraNote: cancellationReason,
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', booking.id, {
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

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated, notifications });
      }

      if (action === 'update_status') {
        const patch = { updatedAt: now };
        const prevStatus = booking.status;
        const prevEngName = booking.assignedEngineerName || '';
        if (body.status && BOOKING_STATUSES.includes(body.status)) {
          patch.status = body.status;
        }
        let engPhone = '';
        let assignedEngObj = null;
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', body.assignedEngineerId);
          if (eng) {
            assignedEngObj = eng;
            patch.assignedEngineerId = eng.id;
            patch.assignedEngineerName = eng.name || body.assignedEngineerName || '';
            engPhone = eng.phone || '';
            if (eng.id !== booking.assignedEngineerId || !booking.vendorAcceptedAt) {
              patch.vendorAcceptedAt = null;
            }
          }
        } else if (body.assignedEngineerId === '') {
          patch.assignedEngineerId = '';
          patch.assignedEngineerName = '';
          patch.vendorAcceptedAt = null;
        } else if (body.assignedEngineerName !== undefined) {
          patch.assignedEngineerName = String(body.assignedEngineerName || '').trim();
        }
        if (body.adminAssignmentNote !== undefined) {
          patch.adminAssignmentNote = String(body.adminAssignmentNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, 1500);
        }
        if (body.shareEngineerPhone !== undefined) {
          patch.assignedEngineerPhoneShared = body.shareEngineerPhone ? (engPhone || body.engineerPhone || '') : '';
        } else if (engPhone && !booking.assignedEngineerPhoneShared) {
          patch.assignedEngineerPhoneShared = engPhone;
        }

        const prevEngId = booking.assignedEngineerId || '';
        const updated = await db.setDoc('bookings', booking.id, patch, true);
        if (updated.status === 'Completed') {
          await upsertEngineerEarningLedger(updated);
        } else if (prevStatus === 'Completed' && updated.status !== 'Completed') {
          await reverseEngineerEarningLedger(booking.id, `Status changed from Completed to ${updated.status} by Admin.`);
        }
        if (prevEngId && prevEngId !== updated.assignedEngineerId) {
          await clearTaskFromEngineerSignal(prevEngId, booking.id).catch(() => {});
        }
        if (updated.assignedEngineerId && ['Completed', 'Cancelled'].includes(updated.status)) {
          await clearTaskFromEngineerSignal(updated.assignedEngineerId, booking.id).catch(() => {});
        }
        let engineerNotification = null;
        if (
          updated.assignedEngineerId &&
          !['Completed', 'Cancelled'].includes(updated.status) &&
          (updated.assignedEngineerId !== prevEngId || body.assignedEngineerId)
        ) {
          engineerNotification = await dispatchEngineerTaskAssignment({
            booking: updated,
            engineer: assignedEngObj,
            adminNote: updated.adminAssignmentNote || '',
            reason: 'assigned',
            req
          });
        }
        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'status_updated',
          visibility: 'customer',
          actorLabel: adminSession.email || 'Admin',
          note: `Status: ${updated.status}${updated.assignedEngineerName ? ' | Engineer: ' + updated.assignedEngineerName : ''}`,
          createdAt: now
        });

        const dbCustUpdate = await db.getDoc('customers', booking.customerId);
        const customer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustUpdate || {}, {
          email: (dbCustUpdate && dbCustUpdate.email) || booking.customerEmail || '',
          phoneE164: (dbCustUpdate && dbCustUpdate.phoneE164) || booking.customerPhoneE164 || '',
          phoneDisplay: (dbCustUpdate && dbCustUpdate.phoneDisplay) || booking.customerPhone || ''
        });

        const statusChanged = Boolean(patch.status && patch.status !== prevStatus);
        const engineerAssignedNow = Boolean(updated.assignedEngineerName && updated.assignedEngineerName !== prevEngName);
        let eventKey = 'booking_status_updated';
        if (statusChanged && updated.status === 'Cancelled') {
          eventKey = 'booking_cancelled';
        } else if (statusChanged && updated.status === 'Completed') {
          eventKey = 'booking_completed';
        } else if (statusChanged && updated.status === 'Rescheduled') {
          eventKey = 'booking_rescheduled';
        } else if (engineerAssignedNow) {
          eventKey = 'engineer_assigned';
        } else if (statusChanged && updated.status === 'In Progress') {
          eventKey = 'service_started';
        }

        const statusTrackLink = auth.createDirectBookingTrackLink(customer, updated, req);
        const notifications = await notifyBookingEvent(eventKey, {
          booking: updated,
          customer,
          accessLink: statusTrackLink,
          accessUrl: statusTrackLink.url,
          extraNote: engineerAssignedNow && statusChanged
            ? `Engineer ${updated.assignedEngineerName} assigned.`
            : '',
          req
        });

        const updatedWithNotif = await db.setDoc('bookings', booking.id, {
          notificationSummary: {
            whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
            whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
            whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
            emailStatus: (notifications.email && notifications.email.status) || 'skipped',
            emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
            trackingUrl: statusTrackLink.url,
            updatedAt: now
          }
        }, true);

        const hydrated = await hydrateBooking(updatedWithNotif, { includePrivateAdmin: true });
        return sendJson(res, 200, { ok: true, booking: hydrated, notifications, engineerNotification });
      }

      if (action === 'reopen') {
        if (!['Completed', 'Cancelled'].includes(booking.status)) {
          return sendError(res, 400, 'Only Completed or Cancelled tasks can be reopened.');
        }
        const prevStatus = booking.status;
        const prevEngId = booking.assignedEngineerId || '';
        const reopenNote = String(body.reopenNote || body.reason || '').trim();
        const nextReopenCount = Number(booking.reopenCount || 0) + 1;

        const patch = {
          status: 'New',
          reopenCount: nextReopenCount,
          lastReopenedAt: now,
          lastReopenReason: reopenNote || `Reopened from ${prevStatus} by Admin`,
          vendorAcceptedAt: null,
          updatedAt: now
        };

        let reopenEngObj = null;
        if (body.assignedEngineerId) {
          const eng = await db.getDoc('engineers', String(body.assignedEngineerId).trim());
          if (!eng) return sendError(res, 404, 'Selected engineer not found.');
          reopenEngObj = eng;
          patch.assignedEngineerId = eng.id;
          patch.assignedEngineerName = eng.name || '';
          if (eng.phone) patch.assignedEngineerPhoneShared = eng.phone;
        } else if (body.assignedEngineerId === '') {
          patch.assignedEngineerId = '';
          patch.assignedEngineerName = '';
        }

        if (body.adminAssignmentNote !== undefined) {
          patch.adminAssignmentNote = String(body.adminAssignmentNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, 1500);
        }

        // Reverse any prior completed engineer earning contribution immediately
        const reversedLedger = await reverseEngineerEarningLedger(
          booking.id,
          reopenNote || `Task reopened from ${prevStatus} by Admin`
        );

        const updated = await db.setDoc('bookings', booking.id, patch, true);
        if (prevEngId && prevEngId !== updated.assignedEngineerId) {
          await clearTaskFromEngineerSignal(prevEngId, booking.id).catch(() => {});
        }
        let engineerNotification = null;
        if (updated.assignedEngineerId) {
          engineerNotification = await dispatchEngineerTaskAssignment({
            booking: updated,
            engineer: reopenEngObj,
            adminNote: updated.adminAssignmentNote || reopenNote || '',
            reason: 'reopened_assigned',
            req
          });
        }
        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'reopened',
          visibility: 'customer',
          actorLabel: adminSession.email || 'Admin',
          note: `Task reopened from ${prevStatus} to New${updated.assignedEngineerName ? ' | Assigned to: ' + updated.assignedEngineerName : ''}${reopenNote ? ' | Note: ' + reopenNote : ''}. Prior earning reversed until re-completed.`,
          createdAt: now
        });

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, {
          ok: true,
          booking: hydrated,
          earningReversed: Boolean(reversedLedger),
          engineerNotification
        });
      }

      if (action === 'update_billing') {
        if (booking.status !== 'Completed') {
          return sendError(res, 400, 'Only Completed tasks can have their final billing amount updated.');
        }
        const hasSplit = body.serviceCharge !== undefined || body.sparePartsCharge !== undefined;
        let serviceCharge = roundMoney(hasSplit && body.serviceCharge !== undefined ? body.serviceCharge : (booking.serviceCharge || 0));
        let sparePartsCharge = roundMoney(hasSplit && body.sparePartsCharge !== undefined ? body.sparePartsCharge : (booking.sparePartsCharge || 0));
        let finalBillingAmount = body.grandTotal !== undefined
          ? roundMoney(body.grandTotal)
          : roundMoney(serviceCharge + sparePartsCharge);

        if (!Number.isFinite(finalBillingAmount) || finalBillingAmount < 0 || finalBillingAmount > 1000000) {
          return sendError(res, 400, 'Please enter a valid non-negative final billing amount.');
        }
        if (!hasSplit && body.grandTotal !== undefined) {
          serviceCharge = roundMoney(Math.max(0, finalBillingAmount - sparePartsCharge));
        }

        const amountPaid = roundMoney(booking.amountPaid || 0);
        const balanceDue = roundMoney(Math.max(0, finalBillingAmount - amountPaid));
        const paymentStatus = finalBillingAmount <= 0
          ? 'Paid'
          : (amountPaid >= finalBillingAmount ? 'Paid' : (amountPaid > 0 ? 'Partial' : 'Unpaid'));
        const engineerEarning = computeEngineerEarning(finalBillingAmount);

        const updated = await db.setDoc('bookings', booking.id, {
          serviceCharge,
          sparePartsCharge,
          subtotal: finalBillingAmount,
          grandTotal: finalBillingAmount,
          balanceDue,
          paymentStatus,
          engineerSharePercent: ENGINEER_SHARE_PERCENT,
          engineerEarningAmount: engineerEarning,
          updatedAt: now
        }, true);

        if (booking.invoiceId) {
          const existingInv = await db.getDoc('invoices', booking.invoiceId);
          if (existingInv) {
            await db.setDoc('invoices', existingInv.id, {
              serviceCharge,
              sparesTotal: sparePartsCharge,
              subtotal: finalBillingAmount,
              grandTotal: finalBillingAmount,
              balanceDue,
              paymentStatus,
              updatedAt: now
            }, true);
          }
        }

        const earningEntry = await upsertEngineerEarningLedger(updated, {
          serviceCharge,
          sparePartsCharge,
          finalBillingAmount
        });

        await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
          type: 'billing_updated',
          visibility: 'customer',
          actorLabel: adminSession.email || 'Admin',
          note: `Billing amount updated by Admin to Rs. ${finalBillingAmount} (Engineer 50% share recalculated to Rs. ${engineerEarning}).`,
          createdAt: now
        });

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, {
          ok: true,
          booking: hydrated,
          earningEntry
        });
      }

      if (action === 'edit_booking' || action === 'edit_task') {
        const patch = { updatedAt: now };
        const changedFields = [];
        const hasProp = (key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;

        if (hasProp('customerName')) {
          const nextName = String(body.customerName || '').trim().slice(0, 120);
          if (!nextName) {
            return sendError(res, 400, 'Customer name is required.');
          }
          if (nextName !== String(booking.customerName || '')) {
            patch.customerName = nextName;
            changedFields.push('customerName');
          }
        }

        if (hasProp('customerPhone')) {
          const rawPhone = String(body.customerPhone || '').trim();
          if (!rawPhone) {
            if (booking.customerPhone || booking.customerPhoneE164) {
              patch.customerPhone = '';
              patch.customerPhoneE164 = '';
              changedFields.push('customerPhone');
            }
          } else {
            const normPhone = normalizePhone(rawPhone);
            if (!normPhone.e164) {
              return sendError(res, 400, 'Please enter a valid 10-digit mobile / WhatsApp number.');
            }
            if (normPhone.display !== String(booking.customerPhone || '') || normPhone.e164 !== String(booking.customerPhoneE164 || '')) {
              patch.customerPhone = normPhone.display;
              patch.customerPhoneE164 = normPhone.e164;
              changedFields.push('customerPhone');
            }
          }
        }

        if (hasProp('customerEmail')) {
          const rawEmail = String(body.customerEmail || '').trim();
          if (!rawEmail) {
            if (booking.customerEmail) {
              patch.customerEmail = '';
              changedFields.push('customerEmail');
            }
          } else {
            const normEmail = normalizeEmail(rawEmail);
            if (!normEmail) {
              return sendError(res, 400, 'Please enter a valid email address.');
            }
            if (normEmail !== String(booking.customerEmail || '').trim().toLowerCase()) {
              patch.customerEmail = normEmail;
              changedFields.push('customerEmail');
            }
          }
        }

        let addressChanged = false;
        if (hasProp('serviceAddress')) {
          const nextAddr = String(body.serviceAddress || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
          if (nextAddr !== String(booking.serviceAddress || '').trim()) {
            patch.serviceAddress = nextAddr;
            addressChanged = true;
            changedFields.push('serviceAddress');
          }
        }

        const hasExplicitLatLng =
          hasProp('locationLat') && body.locationLat !== '' && body.locationLat !== null && Number.isFinite(Number(body.locationLat)) &&
          hasProp('locationLng') && body.locationLng !== '' && body.locationLng !== null && Number.isFinite(Number(body.locationLng));

        if (hasExplicitLatLng) {
          const nextLat = Number(body.locationLat);
          const nextLng = Number(body.locationLng);
          if (Math.abs(nextLat) <= 90 && Math.abs(nextLng) <= 180) {
            patch.locationLat = nextLat;
            patch.locationLng = nextLng;
            patch.latitude = nextLat;
            patch.longitude = nextLng;
            changedFields.push('location');
          }
        } else if (addressChanged || body.clearLocationCoords === true) {
          // Clear stale GPS pins / map URLs so Google Maps opens the newly edited address
          patch.locationLat = null;
          patch.locationLng = null;
          patch.latitude = null;
          patch.longitude = null;
          patch.lat = null;
          patch.lng = null;
          patch.customerMapUrl = '';
          patch.locationUrl = '';
          patch.mapUrl = '';
        }

        if (hasProp('city')) {
          const nextCity = String(body.city || '').trim().slice(0, 80);
          if (nextCity !== String(booking.city || '')) {
            patch.city = nextCity;
            changedFields.push('city');
          }
        }

        if (hasProp('pincode')) {
          const rawPin = String(body.pincode || '').replace(/\D/g, '');
          if (rawPin && rawPin.length !== 6) {
            return sendError(res, 400, 'Pincode must be 6 digits.');
          }
          if (rawPin !== String(booking.pincode || '')) {
            patch.pincode = rawPin;
            changedFields.push('pincode');
          }
        }

        if (hasProp('area')) {
          const nextArea = String(body.area || '').trim().slice(0, 100);
          if (nextArea !== String(booking.area || '')) {
            patch.area = nextArea;
            changedFields.push('area');
          }
        }

        if (hasProp('landmark')) {
          const nextLandmark = String(body.landmark || '').trim().slice(0, 150);
          if (nextLandmark !== String(booking.landmark || '')) {
            patch.landmark = nextLandmark;
            changedFields.push('landmark');
          }
        }

        if (hasProp('deviceCategory')) {
          const nextCat = String(body.deviceCategory || '').trim().slice(0, 60);
          if (nextCat !== String(booking.deviceCategory || '')) {
            patch.deviceCategory = nextCat;
            changedFields.push('deviceCategory');
          }
        }

        if (hasProp('deviceModel')) {
          const nextModel = String(body.deviceModel || '').trim().slice(0, 150);
          if (nextModel !== String(booking.deviceModel || '')) {
            patch.deviceModel = nextModel;
            changedFields.push('deviceModel');
          }
        }

        if (hasProp('serviceTitle')) {
          const nextSvc = String(body.serviceTitle || '').trim().slice(0, 150);
          if (nextSvc !== String(booking.serviceTitle || '')) {
            patch.serviceTitle = nextSvc;
            changedFields.push('serviceTitle');
          }
        }

        if (hasProp('issueSummary')) {
          const nextIssue = String(body.issueSummary || '').trim().slice(0, 1000);
          if (nextIssue !== String(booking.issueSummary || '')) {
            patch.issueSummary = nextIssue;
            changedFields.push('issueSummary');
          }
        }

        if (hasProp('preferredDate')) {
          const nextDate = String(body.preferredDate || '').trim();
          if (nextDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
            return sendError(res, 400, 'Preferred date must be in YYYY-MM-DD format.');
          }
          if (nextDate !== String(booking.preferredDate || '')) {
            patch.preferredDate = nextDate;
            patch.preferredDateLabel = nextDate || 'Flexible Date';
            changedFields.push('preferredDate');
          }
        }

        if (hasProp('preferredTime')) {
          const nextTime = String(body.preferredTime || '').trim().slice(0, 60);
          if (nextTime !== String(booking.preferredTime || '')) {
            patch.preferredTime = nextTime;
            changedFields.push('preferredTime');
          }
        }

        if (hasProp('adminAssignmentNote')) {
          const nextNote = String(body.adminAssignmentNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, 1500);
          if (nextNote !== String(booking.adminAssignmentNote || '')) {
            patch.adminAssignmentNote = nextNote;
            changedFields.push('adminAssignmentNote');
          }
        }

        const updated = await db.setDoc('bookings', booking.id, patch, true);

        const invoiceFields = ['customerName', 'customerPhone', 'customerEmail', 'serviceAddress', 'city', 'pincode', 'deviceCategory', 'deviceModel', 'issueSummary'];
        if (booking.invoiceId && changedFields.some(f => invoiceFields.includes(f))) {
          const existingInv = await db.getDoc('invoices', booking.invoiceId);
          if (existingInv) {
            await db.setDoc('invoices', existingInv.id, {
              customerName: updated.customerName || existingInv.customerName || '',
              customerPhone: updated.customerPhone !== undefined ? updated.customerPhone : (existingInv.customerPhone || ''),
              customerEmail: updated.customerEmail !== undefined ? updated.customerEmail : (existingInv.customerEmail || ''),
              serviceAddress: updated.serviceAddress !== undefined ? updated.serviceAddress : (existingInv.serviceAddress || ''),
              // Invalidate cached PDF so next download reflects updated task details
              pdfFileId: null,
              pdfTemplateVersion: 0,
              updatedAt: now
            }, true);
          }
        }

        if (updated.status === 'Completed' && updated.assignedEngineerId && changedFields.includes('customerName')) {
          await upsertEngineerEarningLedger(updated).catch(() => {});
        }

        if (changedFields.length > 0) {
          await db.setSubDoc('bookings', booking.id, 'events', db.newId('evt'), {
            type: 'edited',
            visibility: 'admin',
            changedFields,
            actorLabel: adminSession.email || 'Admin',
            note: `Task details edited by Admin (${changedFields.join(', ')}).`,
            createdAt: now
          });
        }

        const hydrated = await hydrateBooking(updated, { includePrivateAdmin: true });
        return sendJson(res, 200, {
          ok: true,
          booking: hydrated,
          changedFields
        });
      }

      return sendError(res, 400, 'Unsupported booking PATCH action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Bookings request failed.');
  }
};

module.exports.hydrateBooking = hydrateBooking;
module.exports.customerOwnsBooking = customerOwnsBooking;

