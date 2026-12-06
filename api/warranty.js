'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { WARRANTY_CLAIM_STATUSES, getTodayIstYmd, isWarrantyActive } = require('./_lib/config');
const { dispatchEmail, notifyBookingEvent } = require('./_lib/notifications');
const bookingsHandler = require('./bookings');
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

      const originalBooking = await db.getDoc('bookings', bookingId);
      if (!originalBooking) return sendError(res, 404, 'Booking not found.');

      if (!isAdminActor) {
        if (!customerSession || !bookingsHandler.customerOwnsBooking(originalBooking, customerSession)) {
          return sendError(res, 403, 'Access denied to submit warranty claim for this booking.');
        }
      }
      if (originalBooking.status !== 'Completed') {
        return sendError(res, 400, 'Warranty claims can only be submitted on completed bookings.');
      }

      let coveredItemName = '';
      let warrantyCode = 'none';
      let warrantyLabel = 'No Warranty';
      let warrantyExpiry = null;

      if (itemId === 'service') {
        coveredItemName = 'Service / Labour Coverage';
        warrantyCode = originalBooking.serviceWarrantyCode || 'none';
        warrantyLabel = originalBooking.serviceWarrantyLabel || 'No Warranty';
        warrantyExpiry = originalBooking.serviceWarrantyExpiry || null;
      } else {
        const items = await db.listSubCollection('bookings', originalBooking.id, 'items');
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
      const claimEventImages = [];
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
          ownerCustomerId: originalBooking.customerId,
          bookingId: originalBooking.id,
          purpose: 'warranty_claim'
        });
        photoUrls.push(stored.url);
        photoFileIds.push(stored.id);
        claimEventImages.push({ fileId: stored.id, url: stored.url, fileName: stored.fileName });
      }

      const now = new Date().toISOString();
      const year = getTodayIstYmd().slice(0, 4);
      const [claimSeq, supportBookingSeq] = await Promise.all([
        db.nextCounter('warranty_claim'),
        db.nextCounter('booking')
      ]);

      const claimCode = `FF-WC-${year}-${String(claimSeq).padStart(4, '0')}`;
      const claimId = db.newId('wc');
      const supportBookingCode = `FF-${year}-${String(supportBookingSeq).padStart(4, '0')}`;
      const supportBookingId = db.newId('bkg');

      const rawPrefDate = body.preferredDate == null ? '' : String(body.preferredDate).trim();
      const preferredDate = /^\d{4}-\d{2}-\d{2}$/.test(rawPrefDate) ? rawPrefDate : '';
      const preferredDateLabel = preferredDate || 'Priority Warranty Support (Earliest Available)';
      const preferredTime = String(body.preferredTime || (preferredDate ? '12:00 PM - 3:00 PM' : '')).trim();
      const serviceAddress = String(body.serviceAddress || originalBooking.serviceAddress || '').trim();

      // IMPORTANT: NEVER reopen or overwrite originalBooking.
      // Create a brand-new Support Booking in Firestore linked via originalBookingId.
      const supportBooking = await db.setDoc('bookings', supportBookingId, {
        bookingCode: supportBookingCode,
        bookingType: 'Warranty Support',
        isWarrantySupport: true,
        originalBookingId: originalBooking.id,
        originalBookingCode: originalBooking.bookingCode,
        warrantyClaimId: claimId,
        warrantyClaimCode: claimCode,
        coveredItemId: itemId,
        coveredItemName,
        coveredWarrantyLabel: warrantyLabel,
        coveredWarrantyExpiry: warrantyExpiry,
        source: isAdminActor ? 'admin_warranty_support' : 'warranty_claim',
        status: 'New',
        customerId: originalBooking.customerId,
        customerUid: originalBooking.customerUid || null,
        customerName: originalBooking.customerName,
        customerPhone: originalBooking.customerPhone || '',
        customerPhoneE164: originalBooking.customerPhoneE164 || '',
        customerEmail: originalBooking.customerEmail || '',
        deviceCategory: originalBooking.deviceCategory || 'Laptop',
        deviceModel: originalBooking.deviceModel || '',
        serviceId: originalBooking.serviceId || '',
        serviceTitle: `Warranty Support — ${coveredItemName}`,
        issueSummary: `[Warranty Support: ${coveredItemName}] ${claimReason}`,
        serviceAddress,
        preferredDate,
        preferredDateLabel,
        preferredTime,
        previousDate: null,
        previousTime: null,
        whatsappOptIn: originalBooking.whatsappOptIn !== false,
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

      await db.setSubDoc('bookings', supportBooking.id, 'events', db.newId('evt'), {
        type: 'created',
        visibility: 'customer',
        actorLabel: isAdminActor ? (adminSession.email || 'Admin') : 'Customer Warranty Claim',
        note: `Warranty Support Booking created against ${originalBooking.bookingCode} (${coveredItemName}). Claim: ${claimCode}.`,
        images: claimEventImages,
        createdAt: now
      });

      const claim = await db.setDoc('warrantyClaims', claimId, {
        claimCode,
        bookingId: originalBooking.id,
        bookingCode: originalBooking.bookingCode,
        supportBookingId: supportBooking.id,
        supportBookingCode: supportBooking.bookingCode,
        customerId: originalBooking.customerId,
        customerName: originalBooking.customerName,
        customerPhone: originalBooking.customerPhone,
        customerEmail: originalBooking.customerEmail || '',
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

      const dbCustClaim = await db.getDoc('customers', originalBooking.customerId);
      const claimCustomer = Object.assign({
        id: originalBooking.customerId,
        name: originalBooking.customerName,
        phoneE164: originalBooking.customerPhoneE164,
        phoneDisplay: originalBooking.customerPhone,
        email: originalBooking.customerEmail
      }, dbCustClaim || {}, {
        email: (dbCustClaim && dbCustClaim.email) || originalBooking.customerEmail || '',
        phoneE164: (dbCustClaim && dbCustClaim.phoneE164) || originalBooking.customerPhoneE164 || '',
        phoneDisplay: (dbCustClaim && dbCustClaim.phoneDisplay) || originalBooking.customerPhone || ''
      });

      // Reuse exact existing Passwordless Direct Booking Access link pointing to the NEW Support Booking
      const supportAccessLink = auth.createDirectBookingTrackLink(claimCustomer, supportBooking, req);
      const notifications = await notifyBookingEvent('warranty_support_booking', {
        booking: supportBooking,
        customer: claimCustomer,
        accessLink: supportAccessLink,
        accessUrl: supportAccessLink.url,
        warrantyClaim: claim,
        extraNote: claimReason,
        req
      });

      const notificationSummary = {
        whatsappStatus: (notifications.whatsapp && notifications.whatsapp.status) || 'skipped',
        whatsappError: (notifications.whatsapp && (notifications.whatsapp.error || notifications.whatsapp.reason)) || '',
        whatsappFallbackUrl: (notifications.whatsapp && notifications.whatsapp.fallbackUrl) || null,
        emailStatus: (notifications.email && notifications.email.status) || 'skipped',
        emailError: (notifications.email && (notifications.email.error || notifications.email.reason)) || '',
        trackingUrl: supportAccessLink.url,
        updatedAt: now
      };
      const updatedSupportBooking = await db.setDoc('bookings', supportBooking.id, { notificationSummary }, true);

      await db.setDoc('adminNotifications', db.newId('admnotif'), {
        type: 'warranty_support_booking',
        bookingId: supportBooking.id,
        bookingCode: supportBooking.bookingCode,
        originalBookingId: originalBooking.id,
        originalBookingCode: originalBooking.bookingCode,
        warrantyClaimId: claim.id,
        warrantyClaimCode: claimCode,
        customerId: claimCustomer.id,
        customerName: claimCustomer.name,
        customerPhone: claimCustomer.phoneDisplay || '',
        deviceCategory: supportBooking.deviceCategory,
        deviceModel: supportBooking.deviceModel || '',
        issueSummary: supportBooking.issueSummary,
        preferredDate: supportBooking.preferredDate,
        preferredDateLabel: supportBooking.preferredDateLabel,
        read: false,
        createdAt: now
      });

      const hydratedSupportBooking = await bookingsHandler.hydrateBooking(updatedSupportBooking, {
        includePrivateAdmin: isAdminActor
      });
      const responseClaim = isAdminActor ? claim : (({ internalNotes, ...rest }) => rest)(claim);
      return sendJson(res, 201, {
        ok: true,
        claim: responseClaim,
        supportBooking: hydratedSupportBooking,
        trackingUrl: supportAccessLink.url,
        notifications
      });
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

      // Email update for claim status review (no unapproved WhatsApp template is triggered here;
      // lifecycle updates on the linked Warranty Support Booking use the 6 approved WhatsApp templates).
      const msg = `Hello ${existing.customerName}, your Fixfly warranty claim ${existing.claimCode} status is now "${status}".${updated.adminDecisionNote ? ' Note: ' + updated.adminDecisionNote : ''}`;
      if (existing.customerEmail) {
        await dispatchEmail({
          bookingId: existing.supportBookingId || existing.bookingId,
          customerId: existing.customerId,
          templateKey: 'warranty_claim_status',
          to: existing.customerEmail,
          subject: `Warranty Claim Update: ${existing.claimCode} (${status})`,
          text: msg,
          html: `<p>${msg}</p>`
        });
      }

      return sendJson(res, 200, { ok: true, claim: updated });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Warranty claim request failed.');
  }
};
