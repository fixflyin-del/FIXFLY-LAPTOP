'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { WARRANTY_CLAIM_STATUSES, DEFAULT_PUBLIC_SETTINGS, getTodayIstYmd, isWarrantyActive, formatDisplayDate, normalizePhone } = require('./_lib/config');
const { dispatchEmail, dispatchWhatsApp } = require('./_lib/notifications');
const { sendJson, sendError, readJsonBody } = require('./_lib/http');

module.exports = async function handler(req, res) {
  try {
    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);

    if (req.method === 'GET') {
      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      let claims = await db.listCollection('warrantyClaims');
      if (!adminSession) {
        claims = claims
          .filter(c => c.customerId === customerSession.customerId)
          .map(c => {
            const copy = Object.assign({}, c);
            delete copy.internalNotes;
            return copy;
          });
      }
      claims.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return sendJson(res, 200, { ok: true, claims });
    }

    if (req.method === 'POST') {
      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      const body = await readJsonBody(req);
      const isAdminActor = Boolean(adminSession) && (body.actor === 'admin' || !customerSession);
      const bookingId = String(body.bookingId || '').trim();
      const itemId = String(body.itemId || '').trim();
      const claimReason = String(body.claimReason || '').trim();

      if (!bookingId || !itemId || !claimReason) {
        return sendError(res, 400, 'Booking, covered item, and claim reason are required.');
      }

      const booking = await db.getDoc('bookings', bookingId);
      if (!booking) return sendError(res, 404, 'Booking not found.');

      if (!isAdminActor) {
        if (!customerSession || booking.customerId !== customerSession.customerId) {
          return sendError(res, 403, 'Access denied to submit warranty claim for this booking.');
        }
      }
      if (booking.status !== 'Completed') {
        return sendError(res, 400, 'Warranty claims can only be submitted on completed bookings.');
      }

      let coveredItemName = '';
      let warrantyCode = 'none';
      let warrantyLabel = 'No Warranty';
      let warrantyExpiry = null;

      if (itemId === 'service') {
        coveredItemName = 'Service / Labour Coverage';
        warrantyCode = booking.serviceWarrantyCode || 'none';
        warrantyLabel = booking.serviceWarrantyLabel || 'No Warranty';
        warrantyExpiry = booking.serviceWarrantyExpiry || null;
      } else {
        const items = await db.listSubCollection('bookings', booking.id, 'items');
        const found = items.find(i => i.id === itemId);
        if (!found) return sendError(res, 404, 'Selected spare part item was not found on this booking.');
        coveredItemName = found.partName;
        warrantyCode = found.warrantyCode || 'none';
        warrantyLabel = found.warrantyLabel || 'No Warranty';
        warrantyExpiry = found.warrantyExpiry || null;
      }

      const active = isWarrantyActive(warrantyCode, warrantyExpiry, getTodayIstYmd());
      let expiredOverride = false;
      let expiredOverrideReason = '';

      if (!active) {
        if (isAdminActor && body.expiredOverride === true) {
          expiredOverrideReason = String(body.expiredOverrideReason || '').trim();
          if (!expiredOverrideReason) {
            return sendError(res, 400, 'An audit override reason is mandatory when approving an expired warranty claim.');
          }
          expiredOverride = true;
        } else {
          return sendError(res, 400, 'Warranty coverage for this item has expired or was not included.');
        }
      }

      const photosInput = Array.isArray(body.photos) ? body.photos : [];
      if (photosInput.length > 2) {
        return sendError(res, 400, 'Maximum 2 optional photos can be attached to a warranty claim.');
      }

      const photoUrls = [];
      const photoFileIds = [];
      for (let i = 0; i < photosInput.length; i++) {
        let parsed;
        try {
          parsed = storage.parseDataUrlImage(photosInput[i], `claim_${i + 1}.png`);
        } catch (err) {
          return sendError(res, 400, err.message);
        }
        const stored = await storage.savePrivateBuffer({
          buffer: parsed.buffer,
          mime: parsed.mime,
          fileName: parsed.fileName,
          ownerCustomerId: booking.customerId,
          bookingId: booking.id,
          purpose: 'warranty_claim'
        });
        photoUrls.push(stored.url);
        photoFileIds.push(stored.id);
      }

      const seq = await db.nextCounter('warranty_claim');
      const year = getTodayIstYmd().slice(0, 4);
      const claimCode = `FF-WC-${year}-${String(seq).padStart(4, '0')}`;
      const now = new Date().toISOString();

      const claim = await db.setDoc('warrantyClaims', db.newId('wc'), {
        claimCode,
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        customerId: booking.customerId,
        customerName: booking.customerName,
        customerPhone: booking.customerPhone,
        customerEmail: booking.customerEmail || '',
        itemId,
        coveredItemName,
        warrantyCode,
        warrantyLabel,
        warrantyExpiry,
        claimReason,
        photoUrls,
        photoFileIds,
        status: 'Submitted',
        adminDecisionNote: '',
        internalNotes: isAdminActor ? String(body.internalNotes || '').trim() : '',
        expiredOverride,
        expiredOverrideReason,
        submittedBy: isAdminActor ? (adminSession.email || 'Admin') : 'Customer',
        createdAt: now,
        updatedAt: now
      });

      const msg = `Hello ${booking.customerName}, your Fixfly warranty claim ${claimCode} for ${coveredItemName} (Booking ${booking.bookingCode}) has been received and is under review.`;
      if (booking.customerEmail) {
        await dispatchEmail({
          bookingId: booking.id,
          customerId: booking.customerId,
          templateKey: 'warranty_claim_received',
          to: booking.customerEmail,
          subject: `Warranty Claim Received: ${claimCode} — Fixfly Innovations`,
          text: msg,
          html: `<p>${msg}</p>`
        });
      }
      if (booking.customerPhoneE164) {
        const dbCustClaim = await db.getDoc('customers', booking.customerId);
        const claimCustomer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustClaim || {});
        const claimAccessLink = auth.createDirectBookingTrackLink(claimCustomer, booking, req);
        const claimDigits10 = normalizePhone(booking.customerPhoneE164).digits10 || '';
        const pubSet = await db.getPublicSettings().catch(() => DEFAULT_PUBLIC_SETTINGS);
        await dispatchWhatsApp({
          bookingId: booking.id,
          customerId: booking.customerId,
          templateKey: 'warranty_update',
          toPhoneE164: booking.customerPhoneE164,
          variableContext: {
            customerName: booking.customerName || 'Customer',
            bookingId: booking.bookingCode || claimCode,
            deviceModel: booking.deviceModel ? `${booking.deviceCategory || 'Device'} — ${booking.deviceModel}` : (booking.deviceCategory || 'Device'),
            issue: coveredItemName,
            bookingDate: booking.preferredDate ? formatDisplayDate(booking.preferredDate) : formatDisplayDate(now),
            bookingTime: booking.preferredTime || 'Flexible Slot',
            taskLink: claimAccessLink.url,
            invoiceLink: claimAccessLink.url,
            adminContact: (pubSet && pubSet.helplinePhone) || '+91 9931354354',
            status: 'Submitted',
            reason: claimReason,
            engineerName: booking.assignedEngineerName || 'Fixfly Engineer',
            invoiceNumber: booking.invoiceNumber || claimCode,
            customerPhone: booking.customerPhone || booking.customerPhoneE164
          },
          dedupeKey: `${booking.id}:warranty_update:${claim.id}:Submitted:${claimDigits10}`,
          fallbackText: msg
        });
      }

      const responseClaim = isAdminActor ? claim : (({ internalNotes, ...rest }) => rest)(claim);
      return sendJson(res, 201, { ok: true, claim: responseClaim });
    }

    if (req.method === 'PATCH') {
      if (!adminSession) return sendError(res, 401, 'Admin authentication required.');
      const body = await readJsonBody(req);
      const claimId = String(body.claimId || '').trim();
      const existing = await db.getDoc('warrantyClaims', claimId);
      if (!existing) return sendError(res, 404, 'Warranty claim not found.');

      const status = String(body.status || existing.status);
      if (!WARRANTY_CLAIM_STATUSES.includes(status)) {
        return sendError(res, 400, 'Invalid warranty claim status.');
      }

      const now = new Date().toISOString();
      const updated = await db.setDoc('warrantyClaims', existing.id, {
        status,
        adminDecisionNote: body.adminDecisionNote !== undefined ? String(body.adminDecisionNote).trim() : existing.adminDecisionNote,
        internalNotes: body.internalNotes !== undefined ? String(body.internalNotes).trim() : existing.internalNotes,
        reviewedBy: adminSession.email || 'Admin',
        updatedAt: now
      }, true);

      const booking = await db.getDoc('bookings', existing.bookingId);
      const msg = `Hello ${existing.customerName}, your Fixfly warranty claim ${existing.claimCode} status is now "${status}".${updated.adminDecisionNote ? ' Note: ' + updated.adminDecisionNote : ''}`;
      if (existing.customerEmail) {
        await dispatchEmail({
          bookingId: existing.bookingId,
          customerId: existing.customerId,
          templateKey: 'warranty_claim_status',
          to: existing.customerEmail,
          subject: `Warranty Claim Update: ${existing.claimCode} (${status})`,
          text: msg,
          html: `<p>${msg}</p>`
        });
      }
      if (booking && booking.customerPhoneE164) {
        const dbCustClaimUpd = await db.getDoc('customers', existing.customerId);
        const claimCustomerUpd = Object.assign({
          id: existing.customerId,
          name: existing.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: existing.customerEmail
        }, dbCustClaimUpd || {});
        const claimUpdLink = auth.createDirectBookingTrackLink(claimCustomerUpd, booking, req);
        const claimUpdDigits10 = normalizePhone(booking.customerPhoneE164).digits10 || '';
        const pubSetUpd = await db.getPublicSettings().catch(() => DEFAULT_PUBLIC_SETTINGS);
        await dispatchWhatsApp({
          bookingId: existing.bookingId,
          customerId: existing.customerId,
          templateKey: 'warranty_update',
          toPhoneE164: booking.customerPhoneE164,
          variableContext: {
            customerName: existing.customerName || 'Customer',
            bookingId: existing.bookingCode || existing.claimCode,
            deviceModel: booking.deviceModel ? `${booking.deviceCategory || 'Device'} — ${booking.deviceModel}` : (booking.deviceCategory || 'Device'),
            issue: existing.coveredItemName || 'Warranty Coverage',
            bookingDate: booking.preferredDate ? formatDisplayDate(booking.preferredDate) : formatDisplayDate(now),
            bookingTime: booking.preferredTime || 'Flexible Slot',
            taskLink: claimUpdLink.url,
            invoiceLink: claimUpdLink.url,
            adminContact: (pubSetUpd && pubSetUpd.helplinePhone) || '+91 9931354354',
            status,
            reason: updated.adminDecisionNote || existing.claimReason || status,
            engineerName: booking.assignedEngineerName || 'Fixfly Engineer',
            invoiceNumber: booking.invoiceNumber || existing.claimCode,
            customerPhone: booking.customerPhone || booking.customerPhoneE164
          },
          dedupeKey: `${existing.bookingId}:warranty_update:${existing.id}:${status}:${claimUpdDigits10}`,
          fallbackText: msg
        });
      }

      return sendJson(res, 200, { ok: true, claim: updated });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Warranty claim request failed.');
  }
};
