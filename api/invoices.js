'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { generateStandardInvoicePdfBuffer } = require('./_lib/pdf');
const { notifyBookingEvent } = require('./_lib/notifications');
const { PAYMENT_METHODS, PAYMENT_RECORD_STATUSES, roundMoney } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');

module.exports = async function handler(req, res) {
  try {
    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);

    if (req.method === 'GET') {
      if (!adminSession && !customerSession) {
        return sendError(res, 401, 'Authentication required.');
      }

      const q = parseQuery(req);
      if (q.invoiceId) {
        const invoice = await db.getDoc('invoices', q.invoiceId);
        if (!invoice) return sendError(res, 404, 'Invoice not found.');

        const isAdmin = Boolean(adminSession);
        const isOwner = Boolean(customerSession && invoice.customerId === customerSession.customerId);
        if (!isAdmin && !isOwner) {
          return sendError(res, 403, 'Access denied to this invoice.');
        }

        if (q.format === 'pdf') {
          let pdfBuf = null;
          if (invoice.pdfFileId) {
            const stored = await storage.readPrivateFile(invoice.pdfFileId);
            if (stored && stored.buffer) pdfBuf = stored.buffer;
          }
          if (!pdfBuf) {
            const [booking, items, settings] = await Promise.all([
              db.getDoc('bookings', invoice.bookingId),
              db.listSubCollection('bookings', invoice.bookingId, 'items'),
              db.getPublicSettings()
            ]);
            pdfBuf = await generateStandardInvoicePdfBuffer({
              invoice,
              booking: booking || {},
              items,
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
            pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(invoice.id)}&format=pdf`
          })
        });
      }

      let invoices = await db.listCollection('invoices');
      if (!adminSession) {
        invoices = invoices.filter(i => i.customerId === customerSession.customerId);
      }
      invoices.sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));
      invoices = invoices.map(inv => Object.assign({}, inv, {
        pdfUrl: `/api/invoices?invoiceId=${encodeURIComponent(inv.id)}&format=pdf`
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

      const pdfBuffer = await generateStandardInvoicePdfBuffer({
        invoice: updatedInvoiceDraft,
        booking: booking || {},
        items,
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

        const customer = (await db.getDoc('customers', booking.customerId)) || {
          id: booking.customerId,
          name: booking.customerName,
          phoneE164: booking.customerPhoneE164,
          email: booking.customerEmail
        };
        await notifyBookingEvent('payment_update', {
          booking,
          customer,
          invoice: updatedInvoice
        });
      }

      return sendJson(res, 201, { ok: true, payment, invoice: updatedInvoice });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Invoices request failed.');
  }
};
