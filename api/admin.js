'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { retryNotificationLog, getResolvedNotificationConfig, sendTestNotification, sanitizeTemplateMappingInput } = require('./_lib/notifications');
const {
  OPEN_STATUSES,
  AMC_STATUSES,
  ALLOWED_PUBLIC_SETTING_KEYS,
  FORBIDDEN_SETTING_PATTERN,
  FAST2SMS_WHATSAPP_ENDPOINT,
  WHATSAPP_BUTTON_URL_PARAM_OPTIONS,
  WHATSAPP_SUPPORTED_VARIABLES,
  WHATSAPP_TEMPLATE_SPECS,
  getTodayIstYmd,
  roundMoney,
  getIntegrationReadiness
} = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody, attachCorsContext, handleCorsPreflight } = require('./_lib/http');
const {
  normalizeEngineerLoginId,
  sanitizeEngineerForAdmin,
  deleteEngineerEarningLedger
} = require('./_lib/vendorEarnings');

module.exports = async function handler(req, res) {
  attachCorsContext(req, res);
  if (req && req.method === 'OPTIONS') {
    return handleCorsPreflight(req, res);
  }

  try {
    const adminSession = auth.getAdminSession(req);
    if (!adminSession) {
      return sendError(res, 401, 'Admin authentication required.');
    }

    // ==================== GET ADMIN VIEWS ====================
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const view = String(q.view || 'overview').trim().toLowerCase();
      const isFresh = q.fresh === '1' || q.fresh === 'true';
      const listOpts = isFresh ? { fresh: true } : null;

      if (view === 'tasks_bundle') {
        const [bookingsRaw, engineersRaw, alertsRaw, amcEnquiries, invoices] = await Promise.all([
          db.listCollection('bookings', null, listOpts),
          db.listCollection('engineers', null, listOpts),
          db.listCollection('adminNotifications', null, listOpts),
          db.listCollection('amcEnquiries', null, listOpts),
          db.listCollection('invoices', null, listOpts)
        ]);

        const bookings = bookingsRaw
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

        const engineers = engineersRaw
          .slice()
          .map(sanitizeEngineerForAdmin)
          .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

        const invByBooking = new Map();
        for (const inv of invoices) {
          if (inv && inv.bookingId) invByBooking.set(inv.bookingId, inv);
        }

        let pending = 0;
        let completed = 0;
        let cancelled = 0;
        let totalEarning = 0;
        let totalExpense = 0;
        for (const b of bookings) {
          if (b.status === 'Completed') {
            completed += 1;
            const inv = invByBooking.get(b.id);
            totalEarning = roundMoney(totalEarning + (Number((inv && inv.grandTotal != null) ? inv.grandTotal : (b.grandTotal || 0)) || 0));
            totalExpense = roundMoney(totalExpense + Math.max(0, Number(b.taskExpense || 0) || 0));
          } else if (b.status === 'Cancelled') {
            cancelled += 1;
          } else if (['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)) {
            pending += 1;
          }
        }
        const totalProfit = roundMoney(totalEarning - totalExpense);
        const counts = { pending, completed, cancelled, total: bookings.length };

        const alerts = alertsRaw
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const unreadAlertsCount = alerts.filter(a => !a.read).length;
        const newAmcCount = amcEnquiries.filter(q => String(q.status || 'New') === 'New').length;
        const recentAlerts = alerts.slice(0, 30);

        return sendJson(res, 200, {
          ok: true,
          bookings,
          counts,
          engineers,
          unreadAlertsCount,
          alerts: recentAlerts,
          latestAlert: recentAlerts[0] || null,
          newAmcCount,
          totalAmcCount: amcEnquiries.length,
          totalEarning,
          totalExpense,
          totalProfit,
          kpis: {
            pendingTasks: pending,
            completedBookings: completed,
            cancelledBookings: cancelled,
            completedTasksEarning: totalEarning,
            completedTasksExpense: totalExpense,
            completedTasksProfit: totalProfit,
            newAmcCount,
            totalAmcCount: amcEnquiries.length
          },
          syncedAt: new Date().toISOString()
        });
      }

      if (view === 'overview') {
        const [bookings, customers, invoices, claims, alerts, amcEnquiries] = await Promise.all([
          db.listCollection('bookings', null, listOpts),
          db.listCollection('customers', null, listOpts),
          db.listCollection('invoices', null, listOpts),
          db.listCollection('warrantyClaims', null, listOpts),
          db.listCollection('adminNotifications', null, listOpts),
          db.listCollection('amcEnquiries', null, listOpts)
        ]);

        const today = getTodayIstYmd();
        const cancelledBookingIds = new Set(bookings.filter(b => b.status === 'Cancelled').map(b => b.id));
        const validInvoices = invoices.filter(i => !cancelledBookingIds.has(i.bookingId));

        const invoiceByBookingId = new Map();
        for (const inv of invoices) {
          if (inv && inv.bookingId) invoiceByBookingId.set(inv.bookingId, inv);
        }

        let totalBilled = 0;
        let amountReceived = 0;
        let pendingBalance = 0;
        for (const inv of validInvoices) {
          totalBilled = roundMoney(totalBilled + Number(inv.grandTotal || 0));
          amountReceived = roundMoney(amountReceived + Number(inv.amountPaid || 0));
          pendingBalance = roundMoney(pendingBalance + Number(inv.balanceDue || 0));
        }

        const completedBookingsList = bookings.filter(b => b.status === 'Completed');
        let completedTasksEarning = 0;
        let completedTasksExpense = 0;
        for (const b of completedBookingsList) {
          const inv = invoiceByBookingId.get(b.id);
          const billAmt = roundMoney(Number((inv && inv.grandTotal != null) ? inv.grandTotal : (b.grandTotal || 0)) || 0);
          const expAmt = roundMoney(Math.max(0, Number(b.taskExpense || 0) || 0));
          completedTasksEarning = roundMoney(completedTasksEarning + billAmt);
          completedTasksExpense = roundMoney(completedTasksExpense + expAmt);
        }
        const completedTasksProfit = roundMoney(completedTasksEarning - completedTasksExpense);

        const newAmcCount = amcEnquiries.filter(q => String(q.status || 'New') === 'New').length;
        const kpis = {
          pendingTasks: bookings.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)).length,
          openBookings: bookings.filter(b => OPEN_STATUSES.includes(b.status)).length,
          todayBookings: bookings.filter(b => String(b.preferredDate || '') === today || String(b.createdAt || '').startsWith(today)).length,
          rescheduledBookings: bookings.filter(b => b.status === 'Rescheduled').length,
          completedBookings: completedBookingsList.length,
          cancelledBookings: bookings.filter(b => b.status === 'Cancelled').length,
          customerCount: customers.length,
          totalBilled,
          amountReceived,
          pendingBalance,
          completedTasksEarning,
          completedTasksExpense,
          completedTasksProfit,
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
          db.listCollection('customers', null, listOpts),
          db.listCollection('bookings', null, listOpts),
          db.listCollection('invoices', null, listOpts)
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
        const [payments, invoices, bookings, engineers] = await Promise.all([
          db.listCollection('payments', null, listOpts),
          db.listCollection('invoices', null, listOpts),
          db.listCollection('bookings', null, listOpts),
          db.listCollection('engineers', null, listOpts)
        ]);
        const cancelledIds = new Set(bookings.filter(b => b.status === 'Cancelled').map(b => b.id));
        const outstandingInvoices = invoices
          .filter(i => !cancelledIds.has(i.bookingId) && Number(i.balanceDue || 0) > 0)
          .sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));

        const invoiceByBookingId = new Map();
        for (const inv of invoices) {
          if (inv && inv.bookingId) invoiceByBookingId.set(inv.bookingId, inv);
        }

        const extractIstMonthYear = (isoVal) => {
          const d = new Date(isoVal || Date.now());
          if (Number.isNaN(d.getTime())) {
            const nowIst = getTodayIstYmd().split('-');
            return { year: Number(nowIst[0]), month: Number(nowIst[1]) };
          }
          const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit'
          }).formatToParts(d);
          const y = Number((parts.find(p => p.type === 'year') || {}).value || new Date().getUTCFullYear());
          const m = Number((parts.find(p => p.type === 'month') || {}).value || (new Date().getUTCMonth() + 1));
          return { year: y, month: m };
        };

        const engineerSet = new Set();
        for (const eng of engineers) {
          if (eng && eng.name && String(eng.name).trim()) engineerSet.add(String(eng.name).trim());
        }
        const yearSet = new Set([Number(getTodayIstYmd().slice(0, 4))]);

        const completedTasks = bookings
          .filter(b => b.status === 'Completed')
          .map(b => {
            const inv = invoiceByBookingId.get(b.id) || null;
            const completedAt = b.completedAt || (inv && inv.issuedAt) || b.updatedAt || b.createdAt || '';
            const { year, month } = extractIstMonthYear(completedAt);
            yearSet.add(year);
            const engName = String(
              b.assignedEngineerName ||
              b.engineerName ||
              (inv && inv.engineerName) ||
              'Unassigned'
            ).trim() || 'Unassigned';
            if (engName !== 'Unassigned') engineerSet.add(engName);

            const billAmount = roundMoney(Number((inv && inv.grandTotal != null) ? inv.grandTotal : (b.grandTotal || 0)) || 0);
            const expenseAmount = roundMoney(Math.max(0, Number(b.taskExpense || 0) || 0));
            const netProfit = roundMoney(billAmount - expenseAmount);

            return {
              id: b.id,
              bookingCode: b.bookingCode || '',
              customerName: b.customerName || 'Walk-in Customer',
              customerPhone: b.customerPhone || '',
              deviceCategory: b.deviceCategory || 'Laptop',
              deviceModel: b.deviceModel || '',
              serviceName: b.serviceName || '',
              engineerName: engName,
              completedAt,
              completedMonth: month,
              completedYear: year,
              invoiceId: inv ? inv.id : (b.invoiceId || ''),
              invoiceNumber: inv ? inv.invoiceNumber : (b.invoiceNumber || ''),
              pdfUrl: inv ? `/api/invoices?invoiceId=${encodeURIComponent(inv.id)}&format=pdf` : '',
              billAmount,
              expenseAmount,
              expenseNote: String(b.taskExpenseNote || '').trim(),
              netProfit
            };
          })
          .sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')));

        const totalEarning = roundMoney(completedTasks.reduce((s, t) => s + t.billAmount, 0));
        const totalExpense = roundMoney(completedTasks.reduce((s, t) => s + t.expenseAmount, 0));
        const totalProfit = roundMoney(totalEarning - totalExpense);

        payments.sort((a, b) => String(b.paidAt || b.createdAt || '').localeCompare(String(a.paidAt || a.createdAt || '')));
        return sendJson(res, 200, {
          ok: true,
          payments,
          outstandingInvoices,
          completedTasks,
          summary: {
            totalEarning,
            totalExpense,
            totalProfit,
            completedCount: completedTasks.length
          },
          availableEngineers: Array.from(engineerSet).sort((a, b) => a.localeCompare(b)),
          availableYears: Array.from(yearSet).sort((a, b) => b - a)
        });
      }

      if (view === 'services') {
        const services = await db.ensureSeedServices();
        services.sort((a, b) => Number(a.sortOrder || 999) - Number(b.sortOrder || 999));
        return sendJson(res, 200, { ok: true, services });
      }

      if (view === 'engineers') {
        const engineers = (await db.listCollection('engineers', null, listOpts)).map(sanitizeEngineerForAdmin);
        engineers.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        return sendJson(res, 200, { ok: true, engineers });
      }

      if (view === 'amc') {
        const enquiries = await db.listCollection('amcEnquiries', null, listOpts);
        enquiries.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        return sendJson(res, 200, { ok: true, enquiries });
      }

      if (view === 'reports') {
        const [bookings, invoices, payments] = await Promise.all([
          db.listCollection('bookings', null, listOpts),
          db.listCollection('invoices', null, listOpts),
          db.listCollection('payments', null, listOpts)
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
        const [alerts, amcEnquiries, bookings, invoices] = await Promise.all([
          db.listCollection('adminNotifications', null, listOpts),
          db.listCollection('amcEnquiries', null, listOpts),
          db.listCollection('bookings', null, listOpts),
          db.listCollection('invoices', null, listOpts)
        ]);
        const invMap = new Map();
        for (const inv of invoices) {
          if (inv && inv.bookingId) invMap.set(inv.bookingId, inv);
        }
        let totalEarning = 0;
        let totalExpense = 0;
        let pendingCount = 0;
        for (const b of bookings) {
          if (['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)) {
            pendingCount += 1;
          }
          if (b.status !== 'Completed') continue;
          const inv = invMap.get(b.id);
          totalEarning = roundMoney(totalEarning + (Number((inv && inv.grandTotal != null) ? inv.grandTotal : (b.grandTotal || 0)) || 0));
          totalExpense = roundMoney(totalExpense + Math.max(0, Number(b.taskExpense || 0) || 0));
        }
        alerts.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const unreadCount = alerts.filter(a => !a.read).length;
        const newAmcCount = amcEnquiries.filter(q => String(q.status || 'New') === 'New').length;
        const recent = alerts.slice(0, 40);
        const sortedBookings = bookings.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const latestBooking = sortedBookings[0]
          ? {
              id: sortedBookings[0].id,
              bookingCode: sortedBookings[0].bookingCode || '',
              customerName: sortedBookings[0].customerName || 'Customer',
              deviceModel: sortedBookings[0].deviceModel || sortedBookings[0].deviceCategory || 'Laptop',
              issueSummary: sortedBookings[0].issueSummary || 'Doorstep Repair',
              status: sortedBookings[0].status || 'New',
              createdAt: sortedBookings[0].createdAt || ''
            }
          : null;
        return sendJson(res, 200, {
          ok: true,
          unreadCount,
          pendingCount,
          newAmcCount,
          totalAmcCount: amcEnquiries.length,
          totalEarning,
          totalExpense,
          totalProfit: roundMoney(totalEarning - totalExpense),
          latestAlert: recent[0] || null,
          latestBooking,
          alerts: recent,
          notifications: recent
        });
      }

      if (view === 'notifications') {
        const [logs, inboundMessages, adminAlerts] = await Promise.all([
          db.listCollection('notificationLogs', null, listOpts),
          db.listCollection('whatsappMessages', null, listOpts),
          db.listCollection('adminNotifications', null, listOpts)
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
        if (cfg.fast2smsApiKey) {
          readiness.whatsapp = {
            status: 'configured',
            provider: 'fast2sms',
            endpoint: FAST2SMS_WHATSAPP_ENDPOINT
          };
          if (cfg.whatsappAdminRecipients) {
            readiness.whatsappAdminAlerts = { status: 'configured', provider: 'fast2sms' };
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
            whatsappProvider: 'fast2sms',
            fast2smsEndpoint: FAST2SMS_WHATSAPP_ENDPOINT,
            hasFast2smsApiKey: Boolean(cfg.fast2smsApiKey),
            fast2smsSenderNumber: cfg.fast2smsSenderNumber,
            fast2smsPhoneNumberId: cfg.fast2smsPhoneNumberId,
            fast2smsVendorOtpTemplateId: cfg.fast2smsVendorOtpTemplateId,
            whatsappAdminRecipients: cfg.whatsappAdminRecipients,
            whatsappTemplates: cfg.whatsappTemplatesList,
            whatsappButtonUrlParamOptions: WHATSAPP_BUTTON_URL_PARAM_OPTIONS,
            availableTemplateVariables: WHATSAPP_SUPPORTED_VARIABLES,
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
        const phone = String(body.phone || '').trim();
        const loginId = normalizeEngineerLoginId(body.loginId || phone);
        const rawPin = String(body.pin !== undefined ? body.pin : (body.password || '')).trim();
        const email = String(body.email || '').trim().toLowerCase();
        const id = String(body.id || db.newId('eng'));
        const existing = await db.getDoc('engineers', id);

        if (!phone) {
          return sendError(res, 400, 'Engineer mobile number (Login ID) is required.');
        }
        if (loginId.length < 10) {
          return sendError(res, 400, 'Please enter a valid 10-digit mobile number for Engineer Login ID.');
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return sendError(res, 400, 'Please enter a valid engineer email address.');
        }
        if (rawPin && !/^\d{4}$/.test(rawPin)) {
          return sendError(res, 400, 'Vendor login PIN must be exactly 4 numeric digits (0-9).');
        }

        const rawWhatsapp = body.whatsappNumber !== undefined
          ? String(body.whatsappNumber || '').trim()
          : String((existing && existing.whatsappNumber) || '').trim();
        const whatsappDigits = rawWhatsapp ? normalizeEngineerLoginId(rawWhatsapp) : '';
        if (rawWhatsapp && whatsappDigits.length < 10) {
          return sendError(res, 400, 'Alternate WhatsApp number must be a valid 10-digit mobile number (or leave blank).');
        }

        // Enforce unique phone/Login ID across engineers
        const allEngineers = await db.listCollection('engineers');
        const duplicate = loginId
          ? allEngineers.find(e =>
              e && e.id !== id && normalizeEngineerLoginId(e.loginId || e.phone || '') === loginId
            )
          : null;
        if (duplicate) {
          return sendError(res, 409, `Another engineer (${duplicate.name}) already uses this mobile number as Login ID.`);
        }

        const resolvedEmail = body.email !== undefined
          ? email
          : String((existing && existing.email) || '').trim().toLowerCase();
        const resolvedCity = body.city !== undefined
          ? String(body.city || '').trim()
          : String((existing && existing.city) || 'Mumbai').trim();
        const resolvedSpec = body.specialty !== undefined
          ? String(body.specialty || '').trim()
          : String((existing && existing.specialty) || 'Laptop & Desktop Repair').trim();
        const resolvedDesignation = body.designation !== undefined
          ? String(body.designation || '').trim().slice(0, 80)
          : String((existing && existing.designation) || '').trim();
        const resolvedExperience = body.experience !== undefined
          ? String(body.experience || '').trim().slice(0, 40)
          : String((existing && existing.experience) || '').trim();
        const resolvedServiceArea = body.serviceArea !== undefined
          ? String(body.serviceArea || '').trim().slice(0, 200)
          : String((existing && existing.serviceArea) || '').trim();
        const resolvedAddress = body.address !== undefined
          ? String(body.address || '').trim().slice(0, 300)
          : String((existing && existing.address) || '').trim();
        const resolvedJoinedDate = body.joinedDate !== undefined
          ? String(body.joinedDate || '').trim().slice(0, 20)
          : String((existing && existing.joinedDate) || '').trim();
        const resolvedNotes = body.notes !== undefined
          ? String(body.notes || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, 1000)
          : String((existing && existing.notes) || '').trim();

        const patch = {
          name: name.slice(0, 100),
          phone: loginId,
          loginId,
          whatsappNumber: whatsappDigits,
          email: resolvedEmail,
          city: resolvedCity || 'Mumbai',
          specialty: resolvedSpec || 'Laptop & Desktop Repair',
          designation: resolvedDesignation,
          experience: resolvedExperience,
          serviceArea: resolvedServiceArea,
          address: resolvedAddress,
          joinedDate: resolvedJoinedDate,
          notes: resolvedNotes,
          active: body.active !== false,
          hasCredentials: Boolean(rawPin || (existing && (existing.passwordHash || existing.hasCredentials))),
          pinLength: 4,
          updatedAt: now
        };
        if (!existing) {
          patch.createdAt = now;
        }
        if (rawPin) {
          patch.passwordHash = auth.hashPassword(rawPin);
          patch.passwordUpdatedAt = now;
        }
        const saved = await db.setDoc('engineers', id, patch, true);
        return sendJson(res, 200, { ok: true, updated: Boolean(existing), engineer: sanitizeEngineerForAdmin(saved) });
      }

      if (action === 'delete_engineer') {
        if (!body.id) return sendError(res, 400, 'Engineer ID is required.');
        await db.deleteDoc('engineers', body.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'delete_booking') {
        const bookingId = String(body.bookingId || body.id || '').trim();
        if (!bookingId) return sendError(res, 400, 'Booking ID is required.');
        const existing = await db.getDoc('bookings', bookingId);
        if (!existing) return sendError(res, 404, 'Task / booking not found.');

        const [invoices, payments, claims, alerts, shortLinks] = await Promise.all([
          db.queryWhere('invoices', 'bookingId', bookingId),
          db.queryWhere('payments', 'bookingId', bookingId),
          db.queryWhere('warrantyClaims', 'bookingId', bookingId),
          db.queryWhere('adminNotifications', 'bookingId', bookingId),
          db.queryWhere('shortLinks', 'bookingId', bookingId)
        ]);

        await Promise.all([
          db.deleteSubCollection('bookings', bookingId, 'items'),
          db.deleteSubCollection('bookings', bookingId, 'events'),
          deleteEngineerEarningLedger(bookingId),
          ...invoices.map(inv => db.deleteDoc('invoices', inv.id)),
          ...payments.map(p => p.id ? db.deleteDoc('payments', p.id) : Promise.resolve()),
          ...claims.map(c => db.deleteDoc('warrantyClaims', c.id)),
          ...alerts.map(n => db.deleteDoc('adminNotifications', n.id)),
          ...shortLinks.map(s => db.deleteDoc('shortLinks', s.id))
        ]);
        await db.deleteDoc('bookings', bookingId);

        return sendJson(res, 200, {
          ok: true,
          deletedBookingId: bookingId,
          bookingCode: existing.bookingCode || '',
          removedInvoices: invoices.length,
          removedPayments: payments.length
        });
      }

      if (action === 'delete_payment') {
        const paymentId = String(body.paymentId || body.id || '').trim();
        if (!paymentId) return sendError(res, 400, 'Payment ID is required.');
        const existing = await db.getDoc('payments', paymentId);
        if (!existing) return sendError(res, 404, 'Payment record not found.');

        await db.deleteDoc('payments', paymentId);

        let updatedInvoice = null;
        if (existing.invoiceId) {
          const inv = await db.getDoc('invoices', existing.invoiceId);
          if (inv) {
            const remainingPayments = (await db.queryWhere('payments', 'invoiceId', inv.id))
              .filter(p => p.status !== 'Void' && p.status !== 'Refunded');
            const amountPaid = roundMoney(remainingPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
            const grandTotal = roundMoney(inv.grandTotal || 0);
            const balanceDue = Math.max(0, roundMoney(grandTotal - amountPaid));
            const paymentStatus = grandTotal <= 0
              ? 'Paid'
              : (balanceDue <= 0 ? 'Paid' : (amountPaid > 0 ? 'Partially Paid' : 'Unpaid'));

            updatedInvoice = await db.setDoc('invoices', inv.id, {
              amountPaid,
              balanceDue,
              paymentStatus,
              updatedAt: now
            }, true);

            if (inv.bookingId) {
              const parentBooking = await db.getDoc('bookings', inv.bookingId);
              if (parentBooking) {
                await db.setDoc('bookings', parentBooking.id, {
                  amountPaid,
                  balanceDue,
                  paymentStatus,
                  updatedAt: now
                }, true);
              }
            }
          }
        }

        return sendJson(res, 200, {
          ok: true,
          deletedPaymentId: paymentId,
          invoice: updatedInvoice
        });
      }

      if (action === 'delete_customer') {
        const customerId = String(body.customerId || body.id || '').trim();
        if (!customerId) return sendError(res, 400, 'Customer ID is required.');
        const existing = await db.getDoc('customers', customerId);
        if (!existing) return sendError(res, 404, 'Customer not found.');

        const custBookings = await db.listCollection('bookings', b => b.customerId === customerId);
        const bookingIdSet = new Set(custBookings.map(b => b.id));

        const [invoices, payments, claims, alerts, shortLinks] = await Promise.all([
          db.listCollection('invoices', inv => inv.customerId === customerId || bookingIdSet.has(inv.bookingId)),
          db.listCollection('payments', p => p.customerId === customerId || bookingIdSet.has(p.bookingId)),
          db.listCollection('warrantyClaims', c => c.customerId === customerId || bookingIdSet.has(c.bookingId)),
          db.listCollection('adminNotifications', n => bookingIdSet.has(n.bookingId)),
          db.listCollection('shortLinks', s => bookingIdSet.has(s.bookingId))
        ]);

        await Promise.all([
          ...custBookings.map(async b => {
            await db.deleteSubCollection('bookings', b.id, 'items');
            await db.deleteSubCollection('bookings', b.id, 'events');
            await db.deleteDoc('bookings', b.id);
          }),
          ...invoices.map(inv => db.deleteDoc('invoices', inv.id)),
          ...payments.map(p => db.deleteDoc('payments', p.id)),
          ...claims.map(c => db.deleteDoc('warrantyClaims', c.id)),
          ...alerts.map(n => db.deleteDoc('adminNotifications', n.id)),
          ...shortLinks.map(s => db.deleteDoc('shortLinks', s.id))
        ]);
        await db.deleteDoc('customers', customerId);

        return sendJson(res, 200, {
          ok: true,
          deletedCustomerId: customerId,
          deletedBookingsCount: custBookings.length,
          deletedInvoicesCount: invoices.length,
          deletedPaymentsCount: payments.length
        });
      }

      if (action === 'save_task_expense') {
        const bookingId = String(body.bookingId || body.id || '').trim();
        if (!bookingId) return sendError(res, 400, 'Booking ID is required.');
        const existing = await db.getDoc('bookings', bookingId);
        if (!existing) return sendError(res, 404, 'Completed task not found.');

        const rawExpense = Number(body.expenseAmount !== undefined ? body.expenseAmount : body.taskExpense);
        if (!Number.isFinite(rawExpense) || rawExpense < 0) {
          return sendError(res, 400, 'Valid non-negative expense amount is required.');
        }
        const expenseAmount = roundMoney(rawExpense);
        const expenseNote = String(body.expenseNote !== undefined ? body.expenseNote : (body.taskExpenseNote || '')).trim().slice(0, 300);

        const invs = existing.invoiceId
          ? [await db.getDoc('invoices', existing.invoiceId)].filter(Boolean)
          : await db.queryWhere('invoices', 'bookingId', bookingId);
        const inv = invs[0] || null;
        const billAmount = roundMoney(Number((inv && inv.grandTotal != null) ? inv.grandTotal : (existing.grandTotal || 0)) || 0);
        const netProfit = roundMoney(billAmount - expenseAmount);

        await db.setDoc('bookings', bookingId, {
          taskExpense: expenseAmount,
          taskExpenseNote: expenseNote,
          taskExpenseUpdatedAt: now,
          updatedAt: now
        }, true);

        return sendJson(res, 200, {
          ok: true,
          bookingId,
          billAmount,
          expenseAmount,
          expenseNote,
          netProfit
        });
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
        setSecret('fast2smsApiKey');
        setStr('fast2smsSenderNumber');
        setStr('fast2smsPhoneNumberId');
        setStr('fast2smsVendorOtpTemplateId');
        setStr('whatsappAdminRecipients');
        setStr('adminAlertEmails');

        if (incoming.whatsappTemplates && typeof incoming.whatsappTemplates === 'object' && !Array.isArray(incoming.whatsappTemplates)) {
          const existingSecrets = await db.getIntegrationSecrets();
          const prevClean = sanitizeTemplateMappingInput(
            existingSecrets && existingSecrets.whatsappTemplates && typeof existingSecrets.whatsappTemplates === 'object'
              ? existingSecrets.whatsappTemplates
              : {}
          );
          const cleanedTemplates = sanitizeTemplateMappingInput(incoming.whatsappTemplates);
          patch.whatsappTemplates = Object.assign({}, prevClean, cleanedTemplates);
        }

        await db.saveIntegrationSecrets(patch);
        const cfg = await getResolvedNotificationConfig();
        const persistedToCloud = db.isFirestoreActive();
        const configuredTemplatesCount = cfg.whatsappTemplatesList.filter(t => t.enabled && t.messageId).length;
        return sendJson(res, 200, {
          ok: true,
          persistedToCloud,
          firestore: db.getFirestoreDiagnostics(),
          emailConfigured: Boolean(cfg.resendApiKey || (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass)),
          whatsappConfigured: Boolean(cfg.fast2smsApiKey),
          vendorOtpConfigured: Boolean(cfg.fast2smsApiKey && cfg.fast2smsVendorOtpTemplateId),
          whatsappProvider: 'fast2sms',
          configuredTemplatesCount
        });
      }

      if (action === 'test_firestore') {
        const result = await db.verifyFirestoreConnection();
        return sendJson(res, 200, { ok: true, firestore: result });
      }

      if (action === 'test_notification') {
        const channel = String(body.channel || '').trim().toLowerCase();
        const to = String(body.to || '').trim();
        const templateKey = String(body.templateKey || 'newbooking').trim();
        const sampleVariables = body.sampleVariables && typeof body.sampleVariables === 'object' ? body.sampleVariables : {};
        if (!to) return sendError(res, 400, 'Recipient email or WhatsApp number is required.');
        try {
          const result = await sendTestNotification({ channel, to, templateKey, sampleVariables, req });
          return sendJson(res, 200, { ok: true, result });
        } catch (err) {
          return sendError(res, 400, err.message || 'Test notification failed.');
        }
      }

      return sendError(res, 400, 'Unsupported admin POST action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Admin request failed.');
  }
};
