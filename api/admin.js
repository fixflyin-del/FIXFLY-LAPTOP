'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { retryNotificationLog, getResolvedNotificationConfig, sendTestNotification } = require('./_lib/notifications');
const {
  OPEN_STATUSES,
  AMC_STATUSES,
  ALLOWED_PUBLIC_SETTING_KEYS,
  FORBIDDEN_SETTING_PATTERN,
  WHATSAPP_TEMPLATE_SPECS,
  getTodayIstYmd,
  roundMoney,
  getIntegrationReadiness
} = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');

module.exports = async function handler(req, res) {
  try {
    const adminSession = auth.getAdminSession(req);
    if (!adminSession) {
      return sendError(res, 401, 'Admin authentication required.');
    }

    // ==================== GET ADMIN VIEWS ====================
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const view = String(q.view || 'overview').trim().toLowerCase();

      if (view === 'overview') {
        const [bookings, customers, invoices, claims, alerts, amcEnquiries] = await Promise.all([
          db.listCollection('bookings'),
          db.listCollection('customers'),
          db.listCollection('invoices'),
          db.listCollection('warrantyClaims'),
          db.listCollection('adminNotifications'),
          db.listCollection('amcEnquiries')
        ]);

        const today = getTodayIstYmd();
        const cancelledBookingIds = new Set(bookings.filter(b => b.status === 'Cancelled').map(b => b.id));
        const validInvoices = invoices.filter(i => !cancelledBookingIds.has(i.bookingId));

        let totalBilled = 0;
        let amountReceived = 0;
        let pendingBalance = 0;
        for (const inv of validInvoices) {
          totalBilled = roundMoney(totalBilled + Number(inv.grandTotal || 0));
          amountReceived = roundMoney(amountReceived + Number(inv.amountPaid || 0));
          pendingBalance = roundMoney(pendingBalance + Number(inv.balanceDue || 0));
        }

        const newAmcCount = amcEnquiries.filter(q => String(q.status || 'New') === 'New').length;
        const kpis = {
          pendingTasks: bookings.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)).length,
          openBookings: bookings.filter(b => OPEN_STATUSES.includes(b.status)).length,
          todayBookings: bookings.filter(b => String(b.preferredDate || '') === today || String(b.createdAt || '').startsWith(today)).length,
          rescheduledBookings: bookings.filter(b => b.status === 'Rescheduled').length,
          completedBookings: bookings.filter(b => b.status === 'Completed').length,
          cancelledBookings: bookings.filter(b => b.status === 'Cancelled').length,
          customerCount: customers.length,
          totalBilled,
          amountReceived,
          pendingBalance,
          openWarrantyClaims: claims.filter(c => !['Resolved', 'Rejected'].includes(c.status)).length,
          newAmcCount,
          totalAmcCount: amcEnquiries.length
        };

        const recentBookings = bookings
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .slice(0, 6);

        const recentClaims = claims
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .slice(0, 6);

        return sendJson(res, 200, {
          ok: true,
          kpis,
          unreadAlertsCount: alerts.filter(a => !a.read).length,
          newAmcCount,
          totalAmcCount: amcEnquiries.length,
          recentBookings,
          recentClaims,
          readiness: getIntegrationReadiness()
        });
      }

      if (view === 'customers') {
        const [customers, bookings, invoices] = await Promise.all([
          db.listCollection('customers'),
          db.listCollection('bookings'),
          db.listCollection('invoices')
        ]);

        const search = String(q.q || '').trim().toLowerCase();
        const enriched = customers.map(c => {
          const custBookings = bookings
            .filter(b => b.customerId === c.id)
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          const cancelledIds = new Set(custBookings.filter(b => b.status === 'Cancelled').map(b => b.id));
          const custInvoices = invoices.filter(i => i.customerId === c.id && !cancelledIds.has(i.bookingId));

          const devices = Array.from(new Set(custBookings.map(b => b.deviceCategory).filter(Boolean)));
          const totalBilled = custInvoices.reduce((s, i) => roundMoney(s + Number(i.grandTotal || 0)), 0);
          const totalPaid = custInvoices.reduce((s, i) => roundMoney(s + Number(i.amountPaid || 0)), 0);
          const pendingBalance = custInvoices.reduce((s, i) => roundMoney(s + Number(i.balanceDue || 0)), 0);

          return Object.assign({}, c, {
            bookingCount: custBookings.length,
            devices,
            totalBilled,
            totalPaid,
            pendingBalance,
            bookings: custBookings.map(b => ({
              id: b.id,
              bookingCode: b.bookingCode,
              deviceCategory: b.deviceCategory,
              status: b.status,
              preferredDate: b.preferredDate
            }))
          });
        }).filter(c => {
          if (!search) return true;
          return [c.name, c.phoneDisplay, c.phoneE164, c.email, c.address].some(v =>
            String(v || '').toLowerCase().includes(search)
          );
        });

        enriched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
        return sendJson(res, 200, { ok: true, customers: enriched });
      }

      if (view === 'payments') {
        const [payments, invoices, bookings] = await Promise.all([
          db.listCollection('payments'),
          db.listCollection('invoices'),
          db.listCollection('bookings')
        ]);
        const cancelledIds = new Set(bookings.filter(b => b.status === 'Cancelled').map(b => b.id));
        const outstandingInvoices = invoices
          .filter(i => !cancelledIds.has(i.bookingId) && Number(i.balanceDue || 0) > 0)
          .sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));

        payments.sort((a, b) => String(b.paidAt || b.createdAt || '').localeCompare(String(a.paidAt || a.createdAt || '')));
        return sendJson(res, 200, { ok: true, payments, outstandingInvoices });
      }

      if (view === 'services') {
        const services = await db.ensureSeedServices();
        services.sort((a, b) => Number(a.sortOrder || 999) - Number(b.sortOrder || 999));
        return sendJson(res, 200, { ok: true, services });
      }

      if (view === 'engineers') {
        const engineers = await db.listCollection('engineers');
        engineers.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        return sendJson(res, 200, { ok: true, engineers });
      }

      if (view === 'amc') {
        const enquiries = await db.listCollection('amcEnquiries');
        enquiries.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        return sendJson(res, 200, { ok: true, enquiries });
      }

      if (view === 'reports') {
        const [bookings, invoices, payments] = await Promise.all([
          db.listCollection('bookings'),
          db.listCollection('invoices'),
          db.listCollection('payments')
        ]);
        const dateFrom = String(q.dateFrom || '').trim();
        const dateTo = String(q.dateTo || '').trim();
        const inRange = (isoOrYmd) => {
          const ymd = String(isoOrYmd || '').slice(0, 10);
          if (!ymd) return true;
          if (dateFrom && ymd < dateFrom) return false;
          if (dateTo && ymd > dateTo) return false;
          return true;
        };

        const filteredBookings = bookings.filter(b => inRange(b.preferredDate || b.createdAt));
        const filteredBookingIds = new Set(filteredBookings.map(b => b.id));
        const cancelledIds = new Set(filteredBookings.filter(b => b.status === 'Cancelled').map(b => b.id));

        const filteredInvoices = invoices.filter(i => filteredBookingIds.has(i.bookingId) && !cancelledIds.has(i.bookingId));
        const filteredPayments = payments.filter(p => p.status === 'Received' && inRange(p.paidAt || p.createdAt));

        const totalBilled = filteredInvoices.reduce((s, i) => roundMoney(s + Number(i.grandTotal || 0)), 0);
        const totalReceived = filteredInvoices.reduce((s, i) => roundMoney(s + Number(i.amountPaid || 0)), 0);
        const totalOutstanding = filteredInvoices.reduce((s, i) => roundMoney(s + Number(i.balanceDue || 0)), 0);

        const deviceBreakdown = {};
        for (const b of filteredBookings) {
          const dev = b.deviceCategory || 'Other';
          if (!deviceBreakdown[dev]) deviceBreakdown[dev] = { count: 0, completedRevenue: 0 };
          deviceBreakdown[dev].count += 1;
          if (b.status === 'Completed') {
            deviceBreakdown[dev].completedRevenue = roundMoney(deviceBreakdown[dev].completedRevenue + Number(b.grandTotal || 0));
          }
        }

        const paymentMethodBreakdown = {};
        for (const p of filteredPayments) {
          const m = p.method || 'Other';
          paymentMethodBreakdown[m] = roundMoney((paymentMethodBreakdown[m] || 0) + Number(p.amount || 0));
        }

        return sendJson(res, 200, {
          ok: true,
          totals: {
            bookingsCount: filteredBookings.length,
            completedCount: filteredBookings.filter(b => b.status === 'Completed').length,
            cancelledCount: filteredBookings.filter(b => b.status === 'Cancelled').length,
            totalBilled,
            totalReceived,
            totalOutstanding
          },
          deviceBreakdown,
          paymentMethodBreakdown
        });
      }

      if (view === 'alerts') {
        const [alerts, amcEnquiries] = await Promise.all([
          db.listCollection('adminNotifications'),
          db.listCollection('amcEnquiries')
        ]);
        alerts.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const unreadCount = alerts.filter(a => !a.read).length;
        const newAmcCount = amcEnquiries.filter(q => String(q.status || 'New') === 'New').length;
        const recent = alerts.slice(0, 40);
        return sendJson(res, 200, {
          ok: true,
          unreadCount,
          newAmcCount,
          totalAmcCount: amcEnquiries.length,
          alerts: recent,
          notifications: recent
        });
      }

      if (view === 'notifications') {
        const [logs, inboundMessages, adminAlerts] = await Promise.all([
          db.listCollection('notificationLogs'),
          db.listCollection('whatsappMessages'),
          db.listCollection('adminNotifications')
        ]);
        logs.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
        inboundMessages.sort((a, b) => String(b.receivedAt || b.createdAt || '').localeCompare(String(a.receivedAt || a.createdAt || '')));
        adminAlerts.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        return sendJson(res, 200, {
          ok: true,
          logs: logs.slice(0, 150),
          whatsappMessages: inboundMessages.slice(0, 100),
          adminNotifications: adminAlerts.slice(0, 50),
          whatsappTemplates: WHATSAPP_TEMPLATE_SPECS
        });
      }

      if (view === 'settings') {
        const [settings, cfg] = await Promise.all([
          db.getPublicSettings(),
          getResolvedNotificationConfig()
        ]);
        const readiness = getIntegrationReadiness();
        if (cfg.resendApiKey || (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass)) {
          readiness.email = {
            status: 'configured',
            provider: cfg.resendApiKey ? 'resend' : 'smtp',
            from: cfg.emailFrom
          };
        }
        if (cfg.whatsappPhoneNumberId && cfg.whatsappAccessToken) {
          readiness.whatsapp = { status: 'configured', apiVersion: cfg.whatsappApiVersion };
          if (cfg.whatsappAdminRecipients) {
            readiness.whatsappAdminAlerts = { status: 'configured' };
          }
        }
        const firestoreDiag = db.getFirestoreDiagnostics();
        if (firestoreDiag.active) {
          readiness.firebaseAdmin = { status: 'configured', mode: 'firestore', databaseId: firestoreDiag.databaseId };
        }
        return sendJson(res, 200, {
          ok: true,
          settings,
          readiness,
          firestore: firestoreDiag,
          integrationConfig: {
            emailProvider: cfg.resendApiKey ? 'resend' : (cfg.smtpHost ? 'smtp' : ''),
            hasResendApiKey: Boolean(cfg.resendApiKey),
            smtpHost: cfg.smtpHost,
            smtpPort: cfg.smtpPort,
            smtpUser: cfg.smtpUser,
            hasSmtpPass: Boolean(cfg.smtpPass),
            emailFrom: cfg.emailFrom,
            emailReplyTo: cfg.emailReplyTo,
            whatsappPhoneNumberId: cfg.whatsappPhoneNumberId,
            hasWhatsappAccessToken: Boolean(cfg.whatsappAccessToken),
            whatsappAdminRecipients: cfg.whatsappAdminRecipients,
            adminAlertEmails: cfg.adminAlertEmails
          }
        });
      }

      return sendError(res, 400, `Unsupported admin view "${view}".`);
    }

    // ==================== POST ADMIN ACTIONS ====================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const now = new Date().toISOString();

      if (action === 'save_service') {
        const title = String(body.title || '').trim();
        if (!title) return sendError(res, 400, 'Service title is required.');
        const id = String(body.id || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || db.newId('svc'));
        const inclusions = Array.isArray(body.inclusions)
          ? body.inclusions.map(s => String(s).trim()).filter(Boolean)
          : String(body.inclusions || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);

        const service = await db.setDoc('services', id, {
          title,
          category: String(body.category || 'laptop').trim(),
          rate: String(body.rate || '₹199').trim(),
          description: String(body.description || '').trim(),
          inclusions,
          active: body.active !== false,
          updatedAt: now
        }, true);
        return sendJson(res, 200, { ok: true, service });
      }

      if (action === 'delete_service') {
        if (!body.id) return sendError(res, 400, 'Service ID is required.');
        await db.deleteDoc('services', body.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'save_engineer') {
        const name = String(body.name || '').trim();
        if (!name) return sendError(res, 400, 'Engineer name is required.');
        const id = String(body.id || db.newId('eng'));
        const engineer = await db.setDoc('engineers', id, {
          name,
          phone: String(body.phone || '').trim(),
          city: String(body.city || 'Mumbai').trim(),
          specialty: String(body.specialty || 'Laptop & Desktop Repair').trim(),
          active: body.active !== false,
          updatedAt: now
        }, true);
        return sendJson(res, 200, { ok: true, engineer });
      }

      if (action === 'delete_engineer') {
        if (!body.id) return sendError(res, 400, 'Engineer ID is required.');
        await db.deleteDoc('engineers', body.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'update_amc') {
        if (!body.id) return sendError(res, 400, 'AMC enquiry ID is required.');
        const existing = await db.getDoc('amcEnquiries', body.id);
        if (!existing) return sendError(res, 404, 'AMC enquiry not found.');
        const status = AMC_STATUSES.includes(body.status) ? body.status : existing.status;
        const enquiry = await db.setDoc('amcEnquiries', existing.id, {
          status,
          adminNotes: body.adminNotes !== undefined ? String(body.adminNotes).trim() : existing.adminNotes,
          updatedAt: now
        }, true);
        return sendJson(res, 200, { ok: true, enquiry });
      }

      if (action === 'save_settings') {
        const incoming = body.settings;
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          return sendError(res, 400, 'Invalid settings payload.');
        }

        const sanitized = {};
        for (const [k, v] of Object.entries(incoming)) {
          if (FORBIDDEN_SETTING_PATTERN.test(k) || !ALLOWED_PUBLIC_SETTING_KEYS.has(k)) {
            return sendError(res, 400, `Setting "${k}" is not permitted. Secrets, API keys, and GST/tax fields are strictly disallowed in Business Settings.`);
          }
          const strVal = String(v == null ? '' : v).trim();
          if (/\b(GST|CGST|SGST|IGST|GSTIN|Tax Invoice)\b/i.test(strVal)) {
            return sendError(res, 400, `Setting "${k}" cannot contain GST or Tax Invoice terminology.`);
          }
          sanitized[k] = strVal;
        }

        sanitized.currency = 'INR';
        sanitized.timezone = 'Asia/Kolkata';
        sanitized.updatedAt = now;
        sanitized.updatedBy = adminSession.email || 'Admin';

        const saved = await db.setDoc('businessSettings', 'public', sanitized, true);
        return sendJson(res, 200, { ok: true, settings: saved });
      }

      if (action === 'mark_notifications_read') {
        const targetIds = Array.isArray(body.ids) && body.ids.length > 0
          ? body.ids.map(x => String(x || '').trim()).filter(Boolean)
          : (body.notificationId ? [String(body.notificationId).trim()] : []);

        if (targetIds.length > 0) {
          await Promise.all(targetIds.map(async (id) => {
            const existing = await db.getDoc('adminNotifications', id);
            if (existing) {
              await db.setDoc('adminNotifications', existing.id, { read: true, readAt: now, readBy: adminSession.email || 'Admin' }, true);
            }
          }));
        } else {
          const all = await db.listCollection('adminNotifications', n => !n.read);
          await Promise.all(all.map(n => db.setDoc('adminNotifications', n.id, { read: true, readAt: now, readBy: adminSession.email || 'Admin' }, true)));
        }
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'retry_notification') {
        if (!body.logId) return sendError(res, 400, 'Notification logId is required.');
        try {
          const log = await retryNotificationLog(body.logId);
          return sendJson(res, 200, { ok: true, log });
        } catch (err) {
          return sendError(res, 400, err.message);
        }
      }

      if (action === 'save_integrations') {
        const incoming = body.integrations && typeof body.integrations === 'object' ? body.integrations : body;
        const patch = {};
        const setStr = (key) => {
          if (incoming[key] !== undefined && incoming[key] !== null) {
            const val = String(incoming[key]).trim();
            patch[key] = val;
          }
        };
        const setSecret = (key) => {
          if (incoming[key] !== undefined && incoming[key] !== null) {
            const val = String(incoming[key]).trim();
            if (val) patch[key] = val;
          }
        };
        setSecret('resendApiKey');
        setStr('smtpHost');
        if (incoming.smtpPort !== undefined && String(incoming.smtpPort).trim()) {
          patch.smtpPort = Number(incoming.smtpPort) || 465;
        }
        setStr('smtpUser');
        setSecret('smtpPass');
        setStr('emailFrom');
        setStr('emailReplyTo');
        setStr('whatsappPhoneNumberId');
        setSecret('whatsappAccessToken');
        setStr('whatsappAdminRecipients');
        setStr('adminAlertEmails');

        await db.saveIntegrationSecrets(patch);
        const cfg = await getResolvedNotificationConfig();
        const persistedToCloud = db.isFirestoreActive();
        return sendJson(res, 200, {
          ok: true,
          persistedToCloud,
          firestore: db.getFirestoreDiagnostics(),
          emailConfigured: Boolean(cfg.resendApiKey || (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass)),
          whatsappConfigured: Boolean(cfg.whatsappPhoneNumberId && cfg.whatsappAccessToken)
        });
      }

      if (action === 'test_firestore') {
        const result = await db.verifyFirestoreConnection();
        return sendJson(res, 200, { ok: true, firestore: result });
      }

      if (action === 'test_notification') {
        const channel = String(body.channel || '').trim().toLowerCase();
        const to = String(body.to || '').trim();
        if (!to) return sendError(res, 400, 'Recipient email or WhatsApp number is required.');
        try {
          const result = await sendTestNotification({ channel, to });
          return sendJson(res, 200, { ok: true, result });
        } catch (err) {
          return sendError(res, 400, err.message || 'Test notification failed.');
        }
      }

      return sendError(res, 400, 'Unsupported admin POST action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Admin request failed.');
  }
};
