'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent } = require('./_lib/notifications');
const { PAYMENT_METHODS, PAYMENT_RECORD_STATUSES, roundMoney, getAppBaseUrl } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');

function buildSignedPdfUrl(invoice, actor) {
  const dl = auth.signDownloadToken({
    invoiceId: invoice.id,
    customerId: invoice.customerId,
    actor: actor || 'customer'
  });
  return `/api/invoices?invoiceId=${encodeURIComponent(invoice.id)}&format=pdf&dl=${encodeURIComponent(dl)}`;
}

module.exports = async function handler(req, res) {
  try {
    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);

    if (req.method === 'GET') {
      const q = parseQuery(req);
      const dlToken = q.dl ? auth.verifyDownloadToken(q.dl) : null;

      if (!adminSession && !customerSession && !dlToken) {
        return sendError(res, 401, 'Authentication required.');
      }

      if (q.invoiceId) {
        if (!adminSession && !customerSession) {
          if (q.format !== 'pdf' || !dlToken || dlToken.invoiceId !== q.invoiceId) {
            return sendError(res, 403, 'Download token is not valid for this invoice.');
          }
        }
        const invoice = await db.getDoc('invoices', q.invoiceId);
        if (!invoice) return sendError(res, 404, 'Invoice not found.');

        const isAdmin = Boolean(adminSession);
        const isOwner = Boolean(customerSession && invoice.customerId === customerSession.customerId);
        const isValidSignedDownload = Boolean(
          q.format === 'pdf' &&
          dlToken &&
          dlToken.invoiceId === invoice.id &&
          (dlToken.actor === 'admin' || dlToken.customerId === invoice.customerId)
        );

        if (!isAdmin && !isOwner && !isValidSignedDownload) {
          return sendError(res, 403, 'Access denied to this invoice.');
        }

        if (q.format === 'pdf') {
          let pdfBuf = null;
          if (invoice.pdfFileId && Number(invoice.pdfTemplateVersion || 0) >= 3) {
            const stored = await storage.readPrivateFile(invoice.pdfFileId);
            if (stored && stored.buffer) pdfBuf = stored.buffer;
          }
          if (!pdfBuf) {
            const [booking, items, settings] = await Promise.all([
              db.getDoc('bookings', invoice.bookingId),
              db.listSubCollection('bookings', invoice.bookingId, 'items'),
              db.getPublicSettings()
            ]);
            const resolvedItems = (Array.isArray(items) && items.length > 0)
              ? items
              : (Array.isArray(invoice.items) ? invoice.items : []);
            pdfBuf = await generateStandardInvoicePdfBuffer({
              invoice,
              booking: booking || {},
              items: resolvedItems,
              settings
            });
          }

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNumber || 'Fixfly-Invoice'}.pdf"`);
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Content-Length', pdfBuf.length);
          res.end(pdfBuf);
          return;
        }

        return sendJson(res, 200, {
          ok: true,
          invoice: Object.assign({}, invoice, {
            pdfUrl: buildSignedPdfUrl(invoice, isAdmin ? 'admin' : 'customer')
          })
        });
      }

      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      let invoices = adminSession
        ? await db.listCollection('invoices')
        : await db.queryWhere('invoices', 'customerId', customerSession.customerId);
      invoices.sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));
      invoices = invoices.map(inv => Object.assign({}, inv, {
        pdfUrl: buildSignedPdfUrl(inv, adminSession ? 'admin' : 'customer')
      }));
      return sendJson(res, 200, { ok: true, invoices });
    }

    if (req.method === 'POST') {
      if (!adminSession) return sendError(res, 401, 'Admin authentication required.');
      const body = await readJsonBody(req);
      const invoiceId = String(body.invoiceId || '').trim();
      const invoice = await db.getDoc('invoices', invoiceId);
      if (!invoice) return sendError(res, 404, 'Invoice not found.');

      const amount = roundMoney(body.amount);
      if (amount <= 0) return sendError(res, 400, 'Payment amount must be greater than zero.');

      const method = PAYMENT_METHODS.includes(body.method) ? body.method : 'UPI';
      const status = PAYMENT_RECORD_STATUSES.includes(body.status) ? body.status : 'Received';
      const referenceNo = String(body.referenceNo || '').trim();
      const notes = String(body.notes || '').trim();
      const now = new Date().toISOString();

      const payment = await db.setDoc('payments', db.newId('pay'), {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        bookingId: invoice.bookingId,
        bookingCode: invoice.bookingCode,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        amount,
        method,
        status,
        referenceNo,
        notes,
        recordedBy: adminSession.email || 'Admin',
        paidAt: now,
        createdAt: now
      });

      // Recompute invoice paid/balance totals from all payment ledger entries
      const allInvPayments = await db.listCollection('payments', p => p.invoiceId === invoice.id);
      let netPaid = 0;
      for (const p of allInvPayments) {
        if (p.status === 'Received') netPaid = roundMoney(netPaid + Number(p.amount || 0));
        else if (p.status === 'Refunded') netPaid = roundMoney(netPaid - Number(p.amount || 0));
      }
      netPaid = Math.max(0, netPaid);
      const grandTotal = roundMoney(invoice.grandTotal);
      const balanceDue = roundMoney(Math.max(0, grandTotal - netPaid));
      let paymentStatus = 'Unpaid';
      if (grandTotal === 0 || netPaid >= grandTotal) paymentStatus = 'Paid';
      else if (netPaid > 0) paymentStatus = 'Partially Paid';

      const [booking, items, settings] = await Promise.all([
        db.getDoc('bookings', invoice.bookingId),
        db.listSubCollection('bookings', invoice.bookingId, 'items'),
        db.getPublicSettings()
      ]);

      const updatedInvoiceDraft = Object.assign({}, invoice, {
        amountPaid: netPaid,
        balanceDue,
        paymentStatus,
        paymentMethod: method,
        paymentReference: referenceNo || invoice.paymentReference || '',
        updatedAt: now
      });

      const resolvedItems = (Array.isArray(items) && items.length > 0)
        ? items
        : (Array.isArray(invoice.items) ? invoice.items : []);
      const pdfBuffer = await generateStandardInvoicePdfBuffer({
        invoice: updatedInvoiceDraft,
        booking: booking || {},
        items: resolvedItems,
        settings
      });

      const storedPdf = await storage.savePrivateBuffer({
        buffer: pdfBuffer,
        mime: 'application/pdf',
        fileName: `${invoice.invoiceNumber}.pdf`,
        ownerCustomerId: invoice.customerId,
        bookingId: invoice.bookingId,
        purpose: 'invoice'
      });

      const updatedInvoice = await db.setDoc('invoices', invoice.id, Object.assign({}, updatedInvoiceDraft, {
        pdfFileId: storedPdf.id,
        pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoice.id)}&format=pdf`
      }), true);

      if (booking) {
        await db.setDoc('bookings', booking.id, {
          amountPaid: netPaid,
          balanceDue,
          paymentStatus,
          paymentMethod: method,
          paymentReference: referenceNo || booking.paymentReference || '',
          updatedAt: now
        }, true);

        const dbCustPay = await db.getDoc('customers', booking.customerId);
        const customer = Object.assign({
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          phoneDisplay: booking.customerPhone,
          email: booking.customerEmail
        }, dbCustPay || {}, {
          email: (dbCustPay && dbCustPay.email) || booking.customerEmail || '',
          phoneE164: (dbCustPay && dbCustPay.phoneE164) || booking.customerPhoneE164 || '',
          phoneDisplay: (dbCustPay && dbCustPay.phoneDisplay) || booking.customerPhone || ''
        });
        const payAccessLink = auth.createDirectBookingTrackLink(customer, booking, req);
        const signedInvoiceLink = `${getAppBaseUrl(req)}${buildSignedPdfUrl(updatedInvoice, 'customer')}`;
        await notifyBookingEvent('payment_completed', {
          booking,
          customer,
          invoice: updatedInvoice,
          accessUrl: payAccessLink.url,
          accessLink: payAccessLink,
          invoiceLink: signedInvoiceLink,
          req
        });
      }

      return sendJson(res, 201, { ok: true, payment, invoice: updatedInvoice });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Invoices request failed.');
  }
};
