'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { retryNotificationLog, getResolvedNotificationConfig, sendTestNotification, sanitizeTemplateMappingInput, buildEmailSignatureHtml, sendEmailViaProvider } = require('./_lib/notifications');
const { getResolvedGoogleMapsKey, reverseGeocodeWithGoogleMaps } = require('./_lib/google-maps');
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

function maskSecretPreview(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  const prefixLen = s.startsWith('re_') ? 3 : Math.min(3, Math.floor(s.length / 4));
  const suffixLen = Math.min(4, Math.max(2, s.length - prefixLen - 4));
  return `${s.slice(0, prefixLen)}••••••${s.slice(-suffixLen)}`;
}

function slugifySeoText(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90);
}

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
        const savedSecrets = await db.getIntegrationSecrets();
        const mapsMeta = await getResolvedGoogleMapsKey();
        readiness.googleMaps = {
          status: mapsMeta.hasKey ? 'configured' : 'pending_config',
          provider: 'google_maps'
        };
        const resendFromEnv = Boolean(String(process.env.RESEND_API_KEY || '').trim());
        const resendWebhookFromEnv = Boolean(String(process.env.RESEND_WEBHOOK_SECRET || '').trim());
        const fast2smsFromEnv = Boolean(String(process.env.FAST2SMS_API_KEY || '').trim());
        const smtpPassFromEnv = Boolean(String(process.env.SMTP_PASS || '').trim());
        const reqProto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0].trim();
        const reqHost = String((req.headers && req.headers.host) || 'fixfly.in').trim();
        const baseOrigin = `${reqProto}://${reqHost}`;
        const emailWebhookStatus = await db.getDoc('adminSecrets', 'emailWebhookStatus').catch(() => null);
        return sendJson(res, 200, {
          ok: true,
          settings,
          readiness,
          firestore: firestoreDiag,
          integrationConfig: {
            emailProvider: cfg.resendApiKey ? 'resend' : (cfg.smtpHost ? 'smtp' : ''),
            hasResendApiKey: Boolean(cfg.resendApiKey),
            resendApiKeyMasked: maskSecretPreview(cfg.resendApiKey),
            resendApiKeySource: resendFromEnv ? 'env' : (savedSecrets && savedSecrets.resendApiKey ? 'firestore' : ''),
            hasResendWebhookSecret: Boolean(cfg.resendWebhookSecret),
            resendWebhookSecretMasked: maskSecretPreview(cfg.resendWebhookSecret),
            resendWebhookSecretInvalid: /^https?:\/\//i.test(String(cfg.resendWebhookSecret || '').trim()),
            resendWebhookSecretSource: resendWebhookFromEnv ? 'env' : (savedSecrets && savedSecrets.resendWebhookSecret ? 'firestore' : ''),
            emailWebhookStatus: emailWebhookStatus ? {
              lastWebhookAt: emailWebhookStatus.lastWebhookAt || '',
              lastEventType: emailWebhookStatus.lastEventType || '',
              lastMode: emailWebhookStatus.lastMode || '',
              lastInboundAt: emailWebhookStatus.lastInboundAt || '',
              lastInboundFrom: emailWebhookStatus.lastInboundFrom || '',
              lastInboundSubject: emailWebhookStatus.lastInboundSubject || '',
              lastError: emailWebhookStatus.lastError || '',
              lastDetailError: emailWebhookStatus.lastDetailError || '',
              lastSignatureFailedAt: emailWebhookStatus.lastSignatureFailedAt || ''
            } : null,
            resendWebhookUrl: cfg.resendInboundWebhookUrl && !/\?type=/.test(cfg.resendInboundWebhookUrl)
              ? cfg.resendInboundWebhookUrl
              : `${baseOrigin}/api/email-webhook`,
            defaultWebhookUrl: `${baseOrigin}/api/email-webhook`,
            resendInboundWebhookUrl: cfg.resendInboundWebhookUrl || `${baseOrigin}/api/email-webhook?type=inbound`,
            resendOutboundWebhookUrl: cfg.resendOutboundWebhookUrl || `${baseOrigin}/api/email-webhook?type=outbound`,
            defaultInboundWebhookUrl: `${baseOrigin}/api/email-webhook?type=inbound`,
            defaultOutboundWebhookUrl: `${baseOrigin}/api/email-webhook?type=outbound`,
            emailSignature: cfg.emailSignature,
            smtpHost: cfg.smtpHost,
            smtpPort: cfg.smtpPort,
            smtpUser: cfg.smtpUser,
            hasSmtpPass: Boolean(cfg.smtpPass),
            smtpPassMasked: maskSecretPreview(cfg.smtpPass),
            smtpPassSource: smtpPassFromEnv ? 'env' : (savedSecrets && savedSecrets.smtpPass ? 'firestore' : ''),
            emailFrom: cfg.emailFrom,
            emailReplyTo: cfg.emailReplyTo,
            whatsappProvider: 'fast2sms',
            fast2smsEndpoint: FAST2SMS_WHATSAPP_ENDPOINT,
            hasFast2smsApiKey: Boolean(cfg.fast2smsApiKey),
            fast2smsApiKeyMasked: maskSecretPreview(cfg.fast2smsApiKey),
            fast2smsApiKeySource: fast2smsFromEnv ? 'env' : (savedSecrets && savedSecrets.fast2smsApiKey ? 'firestore' : ''),
            fast2smsSenderNumber: cfg.fast2smsSenderNumber,
            fast2smsPhoneNumberId: cfg.fast2smsPhoneNumberId,
            fast2smsVendorOtpTemplateId: cfg.fast2smsVendorOtpTemplateId,
            whatsappAdminRecipients: cfg.whatsappAdminRecipients,
            whatsappTemplates: cfg.whatsappTemplatesList,
            whatsappButtonUrlParamOptions: WHATSAPP_BUTTON_URL_PARAM_OPTIONS,
            availableTemplateVariables: WHATSAPP_SUPPORTED_VARIABLES,
            adminAlertEmails: cfg.adminAlertEmails,
            hasGoogleMapsApiKey: mapsMeta.hasKey,
            googleMapsApiKeyMasked: maskSecretPreview(mapsMeta.apiKey),
            googleMapsApiKeySource: mapsMeta.source,
            googleMapsSavedInFirestore: mapsMeta.savedInFirestore
          },
          securityConfig: await auth.getAdminPinMeta()
        });
      }

      if (view === 'mail') {
        const [allMails, cfg] = await Promise.all([
          db.listCollection('mailMessages', null, listOpts),
          getResolvedNotificationConfig()
        ]);
        const folderFilter = String(q.folder || 'inbox').trim().toLowerCase();
        const searchTerm = String(q.search || '').trim().toLowerCase();
        const unreadOnly = q.unread === '1' || q.unread === 'true';

        const counts = { inbox: 0, unread: 0, starred: 0, sent: 0, drafts: 0, spam: 0, trash: 0 };
        for (const m of allMails) {
          if (!m) continue;
          const f = String(m.folder || (m.direction === 'outbound' ? 'sent' : 'inbox')).toLowerCase();
          if (f === 'inbox') {
            counts.inbox += 1;
            if (!m.read) counts.unread += 1;
          } else if (f === 'sent') counts.sent += 1;
          else if (f === 'drafts') counts.drafts += 1;
          else if (f === 'spam') counts.spam += 1;
          else if (f === 'trash') counts.trash += 1;
          if (m.starred && f !== 'trash') counts.starred += 1;
        }

        const filtered = allMails
          .filter(m => {
            if (!m) return false;
            const f = String(m.folder || (m.direction === 'outbound' ? 'sent' : 'inbox')).toLowerCase();
            if (folderFilter === 'starred') {
              if (!m.starred || f === 'trash') return false;
            } else if (f !== folderFilter) {
              return false;
            }
            if (unreadOnly && m.read) return false;
            if (searchTerm) {
              const hay = [m.subject, m.from, m.fromName, m.fromEmail, m.to, m.snippet, m.text].filter(Boolean).join(' ').toLowerCase();
              if (!hay.includes(searchTerm)) return false;
            }
            return true;
          })
          .sort((a, b) => String(b.receivedAt || b.sentAt || b.updatedAt || b.createdAt || '').localeCompare(String(a.receivedAt || a.sentAt || a.updatedAt || a.createdAt || '')));

        const senderMatch = String(cfg.emailFrom || '').match(/<([^>]+)>/);
        const mailWebhookStatus = await db.getDoc('adminSecrets', 'emailWebhookStatus').catch(() => null);
        return sendJson(res, 200, {
          ok: true,
          folder: folderFilter,
          messages: filtered.slice(0, 200),
          counts,
          senderEmail: senderMatch ? senderMatch[1] : String(cfg.emailFrom || 'info@fixfly.in'),
          senderFrom: cfg.emailFrom || 'Fixfly Innovations <info@fixfly.in>',
          resendConfigured: Boolean(cfg.resendApiKey),
          hasResendWebhookSecret: Boolean(cfg.resendWebhookSecret),
          resendWebhookSecretInvalid: /^https?:\/\//i.test(String(cfg.resendWebhookSecret || '').trim()),
          emailWebhookStatus: mailWebhookStatus ? {
            lastWebhookAt: mailWebhookStatus.lastWebhookAt || '',
            lastInboundAt: mailWebhookStatus.lastInboundAt || '',
            lastEventType: mailWebhookStatus.lastEventType || '',
            lastError: mailWebhookStatus.lastError || '',
            lastDetailError: mailWebhookStatus.lastDetailError || ''
          } : null,
          emailSignature: cfg.emailSignature
        });
      }

      if (view === 'products') {
        const [products, software] = await Promise.all([
          db.ensureSeedProducts(listOpts),
          db.ensureSeedSoftware(listOpts)
        ]);
        return sendJson(res, 200, { ok: true, products, software });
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
        const seoSlug = slugifySeoText(body.seoSlug || body.slug || body.id || title);
        const id = String(body.id || seoSlug || db.newId('svc'));
        const inclusions = Array.isArray(body.inclusions)
          ? body.inclusions.map(s => String(s).trim()).filter(Boolean)
          : String(body.inclusions || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const finalSlug = seoSlug || slugifySeoText(id);
        const rawSeoUrl = String(body.seoUrl || '').trim();
        const seoUrl = rawSeoUrl || `https://fixfly.in/services/${finalSlug}`;

        const service = await db.setDoc('services', id, {
          title,
          category: String(body.category || 'laptop').trim(),
          rate: String(body.rate || '₹199').trim(),
          description: String(body.description || '').trim(),
          inclusions,
          imageUrl: String(body.imageUrl || body.image || '').trim(),
          image: String(body.imageUrl || body.image || '').trim(),
          imageAlt: String(body.imageAlt || title).trim(),
          seoTitle: String(body.seoTitle || '').trim(),
          seoSlug: finalSlug,
          metaTitle: String(body.metaTitle || '').trim(),
          metaDescription: String(body.metaDescription || '').trim(),
          seoUrl,
          active: body.active !== false,
          updatedAt: now
        }, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('services');
        return sendJson(res, 200, { ok: true, service });
      }

      if (action === 'delete_service') {
        if (!body.id) return sendError(res, 400, 'Service ID is required.');
        await db.deleteDoc('services', body.id);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('services');
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'save_product') {
        const title = String(body.title || '').trim();
        if (!title) return sendError(res, 400, 'Product title is required.');
        const id = String(body.id || ('prod-' + Date.now()));
        const product = await db.setDoc('products', id, {
          id,
          title,
          itemType: String(body.itemType || 'hardware').trim(),
          price: String(body.price || 'Check on Amazon.in').trim(),
          directPrice: String(body.directPrice || '').trim(),
          badge: String(body.badge || 'Hardware Supply').trim(),
          rating: String(body.rating || 'Amazon Store').trim(),
          reviewsCount: String(body.reviewsCount || 'Listed on Amazon.in').trim(),
          availabilityNote: String(body.availabilityNote || 'Available on Amazon.in & Direct Buy').trim(),
          image: String(body.image || body.imageUrl || '').trim(),
          amazonUrl: String(body.amazonUrl || '').trim(),
          directBuyUrl: String(body.directBuyUrl || '').trim(),
          description: String(body.description || '').trim(),
          active: body.active !== false,
          updatedAt: now
        }, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('products');
        return sendJson(res, 200, { ok: true, product });
      }

      if (action === 'delete_product') {
        if (!body.id) return sendError(res, 400, 'Product ID is required.');
        await db.deleteDoc('products', String(body.id));
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('products');
        return sendJson(res, 200, { ok: true, deletedId: String(body.id) });
      }

      if (action === 'save_software') {
        const title = String(body.title || '').trim();
        if (!title) return sendError(res, 400, 'Software title is required.');
        const id = String(body.id || ('sw-' + Date.now()));
        const bullets = Array.isArray(body.bullets)
          ? body.bullets.map(s => String(s).trim()).filter(Boolean)
          : String(body.bullets || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const software = await db.setDoc('software', id, {
          id,
          title,
          category: String(body.category || 'Operating Systems').trim(),
          price: Number(body.price) || 0,
          priceDisplay: String(body.priceDisplay || (Number(body.price) > 0 ? ('₹' + Number(body.price)) : 'Service Quote via Support')).trim(),
          badge: String(body.badge || 'Setup Service').trim(),
          image: String(body.image || body.imageUrl || '').trim(),
          amazonUrl: String(body.amazonUrl || '').trim(),
          directBuyUrl: String(body.directBuyUrl || '').trim(),
          bullets,
          description: String(body.description || '').trim(),
          availabilityLabel: String(body.availabilityLabel || 'Available for Direct Buy & Setup Support').trim(),
          active: body.active !== false,
          updatedAt: now
        }, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('software');
        return sendJson(res, 200, { ok: true, software });
      }

      if (action === 'delete_software') {
        if (!body.id) return sendError(res, 400, 'Software ID is required.');
        await db.deleteDoc('software', String(body.id));
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('software');
        return sendJson(res, 200, { ok: true, deletedId: String(body.id) });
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

      if (action === 'delete_amc') {
        if (!body.id) return sendError(res, 400, 'AMC enquiry ID is required.');
        const existing = await db.getDoc('amcEnquiries', String(body.id));
        if (!existing) return sendError(res, 404, 'AMC enquiry not found.');
        await db.deleteDoc('amcEnquiries', String(body.id));
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('amcEnquiries');
        return sendJson(res, 200, { ok: true, deletedId: String(body.id) });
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
            const val = String(incoming[key]).trim().replace(/^["']+|["']+$/g, '').trim();
            if (val) patch[key] = val;
          }
        };
        if (incoming.resendWebhookSecret !== undefined && incoming.resendWebhookSecret !== null) {
          const whVal = String(incoming.resendWebhookSecret).trim();
          if (whVal && /^https?:\/\//i.test(whVal)) {
            return sendError(res, 400, 'Invalid Webhook Signing Secret: paste the whsec_... key from Resend → Webhooks, not a URL.');
          }
          if (whVal) patch.resendWebhookSecret = whVal;
        }
        setSecret('resendApiKey');
        if (incoming.resendWebhookUrl !== undefined && incoming.resendWebhookUrl !== null) {
          const u = String(incoming.resendWebhookUrl).trim();
          if (u) {
            patch.resendInboundWebhookUrl = u;
            patch.resendOutboundWebhookUrl = u;
          }
        }
        setStr('resendInboundWebhookUrl');
        setStr('resendOutboundWebhookUrl');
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
        setSecret('googleMapsApiKey');

        if (incoming.emailSignature && typeof incoming.emailSignature === 'object' && !Array.isArray(incoming.emailSignature)) {
          const s = incoming.emailSignature;
          patch.emailSignature = {
            enabled: s.enabled !== false,
            layout: ['side-by-side', 'stacked', 'minimal'].includes(s.layout) ? s.layout : 'side-by-side',
            accentColor: /^#[0-9a-fA-F]{3,8}$/.test(String(s.accentColor || '')) ? String(s.accentColor) : '#0879D1',
            logoRemoved: Boolean(s.logoRemoved),
            logoUrl: s.logoRemoved ? '' : String(s.logoUrl || '').trim().slice(0, 500),
            businessName: String(s.businessName || '').trim().slice(0, 120),
            roleTagline: String(s.roleTagline || '').trim().slice(0, 120),
            phone: String(s.phone || '').trim().slice(0, 60),
            supportPhone: String(s.supportPhone || '').trim().slice(0, 60),
            email: String(s.email || '').trim().slice(0, 120),
            website: String(s.website || '').trim().slice(0, 120),
            city: String(s.city || '').trim().slice(0, 100),
            address: String(s.address || '').trim().slice(0, 260)
          };
        }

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
          hasResendApiKey: Boolean(cfg.resendApiKey),
          resendApiKeyMasked: maskSecretPreview(cfg.resendApiKey),
          hasResendWebhookSecret: Boolean(cfg.resendWebhookSecret),
          resendWebhookSecretMasked: maskSecretPreview(cfg.resendWebhookSecret),
          resendWebhookSecretInvalid: /^https?:\/\//i.test(String(cfg.resendWebhookSecret || '').trim()),
          emailSignature: cfg.emailSignature,
          hasSmtpPass: Boolean(cfg.smtpPass),
          smtpPassMasked: maskSecretPreview(cfg.smtpPass),
          hasFast2smsApiKey: Boolean(cfg.fast2smsApiKey),
          fast2smsApiKeyMasked: maskSecretPreview(cfg.fast2smsApiKey),
          whatsappConfigured: Boolean(cfg.fast2smsApiKey),
          vendorOtpConfigured: Boolean(cfg.fast2smsApiKey && cfg.fast2smsVendorOtpTemplateId),
          whatsappProvider: 'fast2sms',
          configuredTemplatesCount
        });
      }

      if (action === 'clear_invalid_webhook_secret') {
        await db.saveIntegrationSecrets({ resendWebhookSecret: '' });
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'clear_google_maps_key') {
        await db.saveIntegrationSecrets({ googleMapsApiKey: '' });
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'test_google_maps') {
        const lat = body.lat !== undefined ? body.lat : 19.0368;
        const lng = body.lng !== undefined ? body.lng : 72.8632;
        const explicitKey = String(body.googleMapsApiKey || '').trim();
        const result = await reverseGeocodeWithGoogleMaps(lat, lng, explicitKey);
        return sendJson(res, 200, { ok: Boolean(result.ok), result });
      }

      if (action === 'change_admin_pin') {
        const currentPin = String(body.currentPin || '').trim();
        const newPin = String(body.newPin || '').trim();
        const confirmPin = body.confirmPin !== undefined ? String(body.confirmPin || '').trim() : newPin;
        if (!currentPin) return sendError(res, 400, 'Please enter your current Admin PIN.');
        if (!/^\d{4,6}$/.test(newPin)) return sendError(res, 400, 'New PIN must be 4 to 6 digits (numbers only).');
        if (newPin !== confirmPin) return sendError(res, 400, 'New PIN and Confirm PIN do not match.');
        try {
          const updated = await auth.updateAdminLoginPin({ currentPin, newPin });
          return sendJson(res, 200, { ok: true, securityConfig: updated });
        } catch (err) {
          return sendError(res, 400, err.message || 'Unable to update Admin PIN.');
        }
      }

      if (action === 'save_email_signature') {
        const s = body.signature && typeof body.signature === 'object' ? body.signature : body;
        const emailSignature = {
          enabled: s.enabled !== false,
          layout: ['side-by-side', 'stacked', 'minimal'].includes(s.layout) ? s.layout : 'side-by-side',
          accentColor: /^#[0-9a-fA-F]{3,8}$/.test(String(s.accentColor || '')) ? String(s.accentColor) : '#0879D1',
          logoRemoved: Boolean(s.logoRemoved),
          logoUrl: s.logoRemoved ? '' : String(s.logoUrl || '').trim().slice(0, 500),
          businessName: String(s.businessName || '').trim().slice(0, 120),
          roleTagline: String(s.roleTagline || '').trim().slice(0, 120),
          phone: String(s.phone || '').trim().slice(0, 60),
          supportPhone: String(s.supportPhone || '').trim().slice(0, 60),
          email: String(s.email || '').trim().slice(0, 120),
          website: String(s.website || '').trim().slice(0, 120),
          city: String(s.city || '').trim().slice(0, 100),
          address: String(s.address || '').trim().slice(0, 260)
        };
        await db.saveIntegrationSecrets({ emailSignature });
        const resolved = await getResolvedNotificationConfig();
        return sendJson(res, 200, { ok: true, emailSignature: resolved.emailSignature });
      }

      if (action === 'send_email') {
        const to = String(body.to || '').trim();
        const cc = String(body.cc || '').trim();
        const subject = String(body.subject || '').trim();
        const bodyText = String(body.text || body.body || '').trim();
        const includeSignature = body.includeSignature !== false;
        if (!to) return sendError(res, 400, 'Recipient email address is required.');
        if (!subject) return sendError(res, 400, 'Email subject is required.');
        if (!bodyText) return sendError(res, 400, 'Email message body is required.');

        const cfg = await getResolvedNotificationConfig();
        const escHtml = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const reqProto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0].trim();
        const reqHost = String((req.headers && req.headers.host) || 'fixfly.in').trim();
        const sigHtml = includeSignature ? buildEmailSignatureHtml(cfg.emailSignature, `${reqProto}://${reqHost}`) : '';
        const html = `<div style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#1e293b;line-height:1.6;">${escHtml(bodyText).replace(/\r?\n/g, '<br>')}${sigHtml}</div>`;

        let sendRes = { provider: 'unconfigured', providerMessageId: '', from: cfg.emailFrom };
        let deliveryStatus = 'sent';
        let sendErrorMsg = '';
        try {
          sendRes = await sendEmailViaProvider({ to, subject, html, text: bodyText });
          if (sendRes && sendRes.pendingConfig) {
            deliveryStatus = 'pending_config';
            sendErrorMsg = 'Resend API Key is not configured yet. Add it in Settings → Email & Resend.';
          }
        } catch (err) {
          deliveryStatus = 'failed';
          sendErrorMsg = err.message || 'Email delivery failed.';
        }

        const draftId = String(body.draftId || '').trim();
        const docId = draftId || db.newId('mail');
        const senderMatch = String(sendRes.from || cfg.emailFrom || '').match(/<([^>]+)>/);
        const saved = await db.setDoc('mailMessages', docId, {
          id: docId,
          providerMessageId: (sendRes && sendRes.providerMessageId) || '',
          direction: 'outbound',
          folder: 'sent',
          from: sendRes.from || cfg.emailFrom || 'Fixfly Innovations <info@fixfly.in>',
          fromName: (cfg.emailSignature && cfg.emailSignature.businessName) || 'Fixfly Innovations',
          fromEmail: senderMatch ? senderMatch[1] : 'info@fixfly.in',
          to,
          cc,
          subject,
          snippet: bodyText.replace(/\s+/g, ' ').slice(0, 180),
          text: bodyText,
          html,
          attachments: [],
          read: true,
          starred: false,
          deliveryStatus,
          error: sendErrorMsg,
          threadKey: subject.replace(/^(re|fwd?):\s*/i, '').trim().toLowerCase() || docId,
          sentAt: now,
          createdAt: now,
          updatedAt: now
        }, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('mailMessages');
        return sendJson(res, deliveryStatus === 'failed' ? 502 : 200, {
          ok: deliveryStatus !== 'failed',
          error: sendErrorMsg || undefined,
          mail: saved
        });
      }

      if (action === 'save_email_draft') {
        const docId = String(body.id || db.newId('draft'));
        const to = String(body.to || '').trim();
        const cc = String(body.cc || '').trim();
        const subject = String(body.subject || '(Untitled Draft)').trim();
        const bodyText = String(body.text || body.body || '').trim();
        const saved = await db.setDoc('mailMessages', docId, {
          id: docId,
          direction: 'outbound',
          folder: 'drafts',
          to,
          cc,
          subject,
          snippet: bodyText.replace(/\s+/g, ' ').slice(0, 180) || '(Empty draft)',
          text: bodyText,
          html: '',
          read: true,
          starred: false,
          deliveryStatus: 'draft',
          updatedAt: now,
          createdAt: now
        }, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('mailMessages');
        return sendJson(res, 200, { ok: true, mail: saved });
      }

      if (action === 'update_email_flags') {
        const id = String(body.id || '').trim();
        if (!id) return sendError(res, 400, 'Email ID is required.');
        const existing = await db.getDoc('mailMessages', id);
        if (!existing) return sendError(res, 404, 'Email not found.');
        const patch = { updatedAt: now };
        if (body.read !== undefined) patch.read = Boolean(body.read);
        if (body.starred !== undefined) patch.starred = Boolean(body.starred);
        if (body.folder && ['inbox', 'sent', 'drafts', 'spam', 'trash'].includes(String(body.folder))) {
          patch.folder = String(body.folder);
        }
        const saved = await db.setDoc('mailMessages', id, patch, true);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('mailMessages');
        return sendJson(res, 200, { ok: true, mail: saved });
      }

      if (action === 'delete_email_permanent') {
        const id = String(body.id || '').trim();
        if (!id) return sendError(res, 400, 'Email ID is required.');
        await db.deleteDoc('mailMessages', id);
        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('mailMessages');
        return sendJson(res, 200, { ok: true, deletedId: id });
      }

      if (action === 'sync_resend_emails') {
        const cfg = await getResolvedNotificationConfig();
        if (!cfg.resendApiKey) {
          return sendError(res, 400, 'Save your full-access Resend API Key first in Settings → Email & Resend.');
        }
        const htmlToReadable = (html) => String(html || '')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<head[\s\S]*?<\/head>/gi, ' ')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .replace(/[ \t]{2,}/g, ' ')
          .trim();

        let importedSent = 0;
        let importedReceived = 0;
        let receivingApiCount = 0;
        let sentError = '';
        let inboundError = '';
        let inboundDetailWarning = '';
        const headers = { 'Authorization': `Bearer ${cfg.resendApiKey}` };

        try {
          const sentResp = await fetch('https://api.resend.com/emails?limit=50', { headers });
          const sentData = await sentResp.json().catch(() => ({}));
          if (sentResp.ok) {
            const list = Array.isArray(sentData.data) ? sentData.data : [];
            for (const item of list) {
              if (!item || !item.id) continue;
              const docId = `rs_${String(item.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)}`;
              await db.setDoc('mailMessages', docId, {
                id: docId,
                providerMessageId: item.id,
                direction: 'outbound',
                folder: 'sent',
                from: item.from || cfg.emailFrom || 'Fixfly Innovations <info@fixfly.in>',
                fromName: 'Fixfly Innovations',
                fromEmail: 'info@fixfly.in',
                to: Array.isArray(item.to) ? item.to.join(', ') : String(item.to || ''),
                subject: String(item.subject || '(No Subject)'),
                snippet: String(item.last_event || 'Synced from Resend').slice(0, 140),
                read: true,
                deliveryStatus: String(item.last_event || 'sent').toLowerCase(),
                sentAt: item.created_at || now,
                createdAt: item.created_at || now,
                updatedAt: now
              }, true);
              importedSent += 1;
            }
          } else {
            sentError = String(sentData.message || sentData.error || (`Resend Sent HTTP ${sentResp.status}`));
          }
        } catch (e) {
          sentError = String((e && e.message) || 'Failed to reach Resend sent API');
        }

        try {
          const recResp = await fetch('https://api.resend.com/emails/receiving?limit=50', { headers });
          const recData = await recResp.json().catch(() => ({}));
          if (recResp.ok) {
            const list = Array.isArray(recData.data) ? recData.data : [];
            receivingApiCount = list.length;
            for (const item of list) {
              const recId = String((item && (item.id || item.email_id)) || '').trim();
              if (!recId) continue;
              const docId = `in_${recId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)}`;
              const existing = await db.getDoc('mailMessages', docId);
              if (existing && (existing.html || existing.text)) continue;

              let fullItem = item;
              let detailErr = '';
              if (!fullItem.html && !fullItem.text) {
                try {
                  const detailResp = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(recId)}`, { headers });
                  const detailRaw = await detailResp.json().catch(() => null);
                  if (detailResp.ok) {
                    const detail = (detailRaw && detailRaw.data && typeof detailRaw.data === 'object') ? detailRaw.data : detailRaw;
                    if (detail && typeof detail === 'object') fullItem = Object.assign({}, item, detail);
                  } else {
                    const dMsg = (detailRaw && (detailRaw.message || detailRaw.error)) || `HTTP ${detailResp.status}`;
                    detailErr = String(dMsg).slice(0, 200);
                    if (!inboundDetailWarning) inboundDetailWarning = detailErr;
                  }
                } catch (e) {
                  detailErr = String((e && e.message) || 'Failed to fetch email body').slice(0, 200);
                  if (!inboundDetailWarning) inboundDetailWarning = detailErr;
                }
              }

              const fromRaw = Array.isArray(fullItem.from) ? fullItem.from[0] : String(fullItem.from || '');
              const textBody = String(fullItem.text || '').trim();
              const htmlBody = String(fullItem.html || '').trim();
              const readableText = textBody || htmlToReadable(htmlBody);
              const plainSnippet = readableText.replace(/\s+/g, ' ').trim().slice(0, 180);
              const attachments = Array.isArray(fullItem.attachments)
                ? fullItem.attachments.map(a => ({
                    filename: String(a.filename || a.name || 'attachment'),
                    contentType: String(a.content_type || a.contentType || 'application/octet-stream'),
                    size: Number(a.size || 0) || 0,
                    id: String(a.id || '')
                  }))
                : [];

              await db.setDoc('mailMessages', docId, {
                id: docId,
                providerMessageId: recId,
                messageId: String(fullItem.message_id || '').trim(),
                direction: 'inbound',
                folder: 'inbox',
                from: fromRaw,
                fromName: fromRaw.split('<')[0].replace(/"/g, '').trim() || fromRaw.split('@')[0] || 'Sender',
                fromEmail: (fromRaw.match(/<([^>]+)>/) || [null, fromRaw])[1] || fromRaw,
                to: Array.isArray(fullItem.to) ? fullItem.to.join(', ') : String(fullItem.to || 'info@fixfly.in'),
                cc: Array.isArray(fullItem.cc) ? fullItem.cc.join(', ') : String(fullItem.cc || ''),
                replyTo: Array.isArray(fullItem.reply_to) ? fullItem.reply_to.join(', ') : String(fullItem.reply_to || ''),
                subject: String(fullItem.subject || '(No Subject)'),
                snippet: plainSnippet || (detailErr ? 'Body fetch blocked — check Full Access API key' : 'Open email to view full content'),
                text: readableText,
                html: htmlBody,
                attachments,
                detailFetchError: detailErr,
                read: existing ? Boolean(existing.read) : false,
                starred: existing ? Boolean(existing.starred) : false,
                deliveryStatus: 'received',
                receivedAt: fullItem.created_at || now,
                createdAt: fullItem.created_at || now,
                updatedAt: now
              }, true);
              importedReceived += 1;
            }
          } else {
            const hint = (recResp.status === 401 || recResp.status === 403)
              ? ' — Resend API Key must be Full Access (Sending-only key cannot receive emails)'
              : '';
            inboundError = String(recData.message || recData.error || (`Resend Receiving HTTP ${recResp.status}`)) + hint;
          }
        } catch (e) {
          inboundError = String((e && e.message) || 'Failed to reach Resend receiving API');
        }

        if (typeof db.invalidateCollectionCache === 'function') db.invalidateCollectionCache('mailMessages');
        return sendJson(res, 200, {
          ok: true,
          importedSent,
          importedReceived,
          receivingApiCount,
          sentError,
          inboundError,
          inboundDetailWarning
        });
      }

      if (action === 'diagnose_email_receive') {
        const dns = require('dns').promises;
        const cfg = await getResolvedNotificationConfig();
        const emailFromRaw = String(cfg.emailFrom || cfg.emailReplyTo || 'info@fixfly.in').trim();
        const emailMatch = emailFromRaw.match(/<([^>]+)>/) || emailFromRaw.match(/([^\s<>]+@[^\s<>]+)/);
        const senderAddr = emailMatch ? emailMatch[1].trim().toLowerCase() : 'info@fixfly.in';
        const rawDomain = senderAddr.includes('@') ? senderAddr.split('@')[1] : 'fixfly.in';
        const domain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawDomain) ? rawDomain : 'fixfly.in';

        const reqProto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0].trim();
        const reqHost = String((req.headers && req.headers.host) || 'fixfly.in').trim();
        const expectedWebhookUrl = `${reqProto}://${reqHost}/api/email-webhook`;

        const checks = [];
        let mxRecords = [];
        let receivingCount = null;

        const fetchWithTimeout = async (url, options = {}, timeoutMs = 8000) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), timeoutMs);
          try {
            return await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
          } finally {
            clearTimeout(timer);
          }
        };

        // 1) DNS MX Check
        try {
          const mx = await Promise.race([
            dns.resolveMx(domain),
            new Promise((_, reject) => setTimeout(() => reject(new Error('DNS lookup timed out')), 5000))
          ]);
          mxRecords = (Array.isArray(mx) ? mx : [])
            .sort((a, b) => Number(a.priority || 0) - Number(b.priority || 0))
            .map(r => ({ priority: Number(r.priority || 0), exchange: String(r.exchange || '').toLowerCase() }));
          const pointsToResend = mxRecords.some(r => /resend|inbound-smtp\..*\.amazonaws\.com/i.test(r.exchange));
          const pointsToOther = mxRecords.some(r => /(google\.com|googlemail\.com|zoho|hostinger|titan|outlook|secureserver|privateemail)/i.test(r.exchange));
          if (pointsToResend) {
            checks.push({
              id: 'mx',
              label: `DNS MX Record (${domain})`,
              status: 'ok',
              detail: `MX points to Resend Receiving: ${mxRecords.map(r => `${r.exchange} (p${r.priority})`).join(', ')}`,
              fix: ''
            });
          } else if (mxRecords.length === 0) {
            checks.push({
              id: 'mx',
              label: `DNS MX Record (${domain})`,
              status: 'error',
              detail: `No MX records found for ${domain}. Incoming emails cannot reach Resend.`,
              fix: `Resend → Domains → ${domain} → Receiving enable karein aur Resend wala MX record DNS me add karein.`
            });
          } else {
            checks.push({
              id: 'mx',
              label: `DNS MX Record (${domain})`,
              status: 'error',
              detail: `MX currently points elsewhere (${mxRecords.map(r => `${r.exchange} (p${r.priority})`).join(', ')})${pointsToOther ? ' — NOT Resend Receiving' : ''}.`,
              fix: `Isliye mail send ho raha hai par Resend me receive nahi ho raha! Resend → Domains → ${domain} → Receiving me jo MX record dikhta hai use DNS me add karein (lowest priority, e.g. 10) aur purane conflicting MX record hatayein.`
            });
          }
        } catch (e) {
          checks.push({
            id: 'mx',
            label: `DNS MX Record (${domain})`,
            status: 'warn',
            detail: `Could not verify MX records right now: ${String((e && e.message) || e)}`,
            fix: `DNS provider me check karein ki ${domain} ka MX record Resend Receiving par set hai.`
          });
        }

        // 2) Resend API Key + Receiving Access Check
        if (!cfg.resendApiKey) {
          checks.push({
            id: 'api_key',
            label: 'Resend API Key (Receiving Access)',
            status: 'error',
            detail: 'Resend API Key is not configured.',
            fix: 'Resend dashboard me Full Access API Key banakar Settings → Email & Resend me save karein.'
          });
        } else {
          const headers = { 'Authorization': `Bearer ${cfg.resendApiKey}` };
          try {
            const recResp = await fetchWithTimeout('https://api.resend.com/emails/receiving?limit=5', { headers });
            const recData = await recResp.json().catch(() => ({}));
            if (recResp.ok) {
              const list = Array.isArray(recData.data) ? recData.data : [];
              receivingCount = list.length;
              checks.push({
                id: 'api_key',
                label: 'Resend API Key (Receiving Access)',
                status: 'ok',
                detail: `Full Access OK — Resend Receiving API reachable (${list.length} recent email${list.length === 1 ? '' : 's'} returned).`,
                fix: list.length === 0 ? 'Abhi Resend ke Receiving Inbox me 0 emails hain — pehle MX record aur Domain Receiving check karein.' : ''
              });
            } else {
              const isPermErr = recResp.status === 401 || recResp.status === 403 || /restrict|permission|sending/i.test(String(recData.message || recData.name || ''));
              checks.push({
                id: 'api_key',
                label: 'Resend API Key (Receiving Access)',
                status: 'error',
                detail: `HTTP ${recResp.status}: ${String(recData.message || recData.error || 'Access denied')}`,
                fix: isPermErr
                  ? 'Aapki Resend API Key "Sending access" only lag rahi hai! Resend → API Keys me "Full access" wali nayi key banakar Vercel/Settings me update karein.'
                  : 'Resend API Key validity check karein.'
              });
            }
          } catch (e) {
            checks.push({
              id: 'api_key',
              label: 'Resend API Key (Receiving Access)',
              status: 'warn',
              detail: `Could not reach Resend Receiving API: ${String((e && e.message) || e)}`,
              fix: 'Dobara Check karein ya API Key check karein.'
            });
          }

          // 3) Resend Domain Receiving Capability Check
          try {
            const domResp = await fetchWithTimeout('https://api.resend.com/domains', { headers });
            const domData = await domResp.json().catch(() => ({}));
            if (domResp.ok) {
              const list = Array.isArray(domData.data) ? domData.data : [];
              const match = list.find(d => String((d && d.name) || '').toLowerCase() === domain);
              if (!match) {
                checks.push({
                  id: 'domain',
                  label: `Resend Domain (${domain})`,
                  status: 'warn',
                  detail: `${domain} not found in this Resend account's domains list.`,
                  fix: `Check karein ki sahi Resend account ki API Key lagi hai aur ${domain} added & verified hai.`
                });
              } else {
                const recCap = String((match.capabilities && match.capabilities.receiving) || '').toLowerCase();
                const domStatus = String(match.status || '').toLowerCase();
                if (recCap === 'enabled') {
                  checks.push({
                    id: 'domain',
                    label: `Resend Domain (${domain})`,
                    status: 'ok',
                    detail: `Domain status: ${domStatus || 'unknown'} • Receiving capability: enabled.`,
                    fix: ''
                  });
                } else if (recCap === 'disabled') {
                  checks.push({
                    id: 'domain',
                    label: `Resend Domain (${domain})`,
                    status: 'error',
                    detail: `Domain status: ${domStatus || 'unknown'} • Receiving capability is DISABLED in Resend!`,
                    fix: `Resend → Domains → ${domain} → "Enable Receiving" ON karein aur dikhaya gaya MX record DNS me add karein.`
                  });
                } else {
                  checks.push({
                    id: 'domain',
                    label: `Resend Domain (${domain})`,
                    status: domStatus === 'verified' ? 'warn' : 'error',
                    detail: `Domain status: ${domStatus || 'unknown'} • Receiving state: ${recCap || 'not reported by API'}.`,
                    fix: `Resend → Domains → ${domain} open karke verify karein ki Receiving toggle ON hai aur MX record verified hai.`
                  });
                }
              }
            } else {
              checks.push({
                id: 'domain',
                label: `Resend Domain (${domain})`,
                status: 'warn',
                detail: `Could not list domains (HTTP ${domResp.status}: ${String(domData.message || domData.error || '')}).`,
                fix: 'Full Access API Key use karein taaki domain receiving status verify ho sake.'
              });
            }
          } catch (e) {
            checks.push({
              id: 'domain',
              label: `Resend Domain (${domain})`,
              status: 'warn',
              detail: `Domain check failed: ${String((e && e.message) || e)}`,
              fix: ''
            });
          }

          // 4) Resend Webhooks Check
          try {
            const whResp = await fetchWithTimeout('https://api.resend.com/webhooks', { headers });
            const whData = await whResp.json().catch(() => ({}));
            if (whResp.ok) {
              const list = Array.isArray(whData.data) ? whData.data : [];
              const match = list.find(w => {
                const ep = String((w && (w.endpoint || w.url)) || '').toLowerCase();
                return ep.includes('/api/email-webhook');
              });
              if (!match) {
                checks.push({
                  id: 'webhook',
                  label: 'Resend Webhook (email.received)',
                  status: 'error',
                  detail: `No webhook pointing to ${expectedWebhookUrl} found in Resend (${list.length} total webhook${list.length === 1 ? '' : 's'}).`,
                  fix: `Resend → Webhooks → Add Webhook: URL "${expectedWebhookUrl}" daalein aur "email.received" event tick karke save karein.`
                });
              } else {
                const events = Array.isArray(match.events) ? match.events.map(e => String(e).toLowerCase()) : [];
                const hasReceived = events.includes('email.received');
                const whStatus = String(match.status || 'enabled').toLowerCase();
                if (hasReceived && whStatus !== 'disabled') {
                  checks.push({
                    id: 'webhook',
                    label: 'Resend Webhook (email.received)',
                    status: 'ok',
                    detail: `Registered (${match.endpoint || expectedWebhookUrl}) • Status: ${whStatus} • Events: ${events.join(', ')}.`,
                    fix: ''
                  });
                } else {
                  checks.push({
                    id: 'webhook',
                    label: 'Resend Webhook (email.received)',
                    status: 'error',
                    detail: `Webhook found (${match.endpoint || ''}) • Status: ${whStatus} • email.received ticked: ${hasReceived ? 'YES' : 'NO'}.`,
                    fix: hasReceived
                      ? 'Resend → Webhooks me is webhook ko Enable karein.'
                      : 'Resend → Webhooks me edit karke "email.received" event checkbox tick karein.'
                  });
                }
              }
            } else {
              checks.push({
                id: 'webhook',
                label: 'Resend Webhook (email.received)',
                status: 'warn',
                detail: `Could not read webhooks from Resend (HTTP ${whResp.status}: ${String(whData.message || whData.error || '')}).`,
                fix: `Manually verify karein ki Resend → Webhooks me "${expectedWebhookUrl}" add hai aur "email.received" ticked hai.`
              });
            }
          } catch (e) {
            checks.push({
              id: 'webhook',
              label: 'Resend Webhook (email.received)',
              status: 'warn',
              detail: `Webhook API check failed: ${String((e && e.message) || e)}`,
              fix: ''
            });
          }
        }

        // 5) Signing Secret & Last Webhook Receipt Check
        const whStatusDoc = await db.getDoc('adminSecrets', 'emailWebhookStatus').catch(() => null);
        const secretIsUrl = /^https?:\/\//i.test(String(cfg.resendWebhookSecret || '').trim());
        const lastInboundAt = (whStatusDoc && whStatusDoc.lastInboundAt) || '';
        const lastWebhookAt = (whStatusDoc && whStatusDoc.lastWebhookAt) || '';
        const lastErr = (whStatusDoc && (whStatusDoc.lastDetailError || whStatusDoc.lastError)) || '';
        if (secretIsUrl) {
          checks.push({
            id: 'secret',
            label: 'Webhook Signing Secret (whsec_...)',
            status: 'error',
            detail: 'Invalid URL pasted inside Webhook Signing Secret.',
            fix: 'Clear Invalid Secret dabayein aur Resend Webhook se whsec_... key paste karein.'
          });
        } else if (!cfg.resendWebhookSecret) {
          checks.push({
            id: 'secret',
            label: 'Webhook Signing Secret (whsec_...)',
            status: 'warn',
            detail: 'Not Set yet. (Incoming emails without signature check may still work, but setting whsec_... is strongly recommended for security.)',
            fix: 'Resend → Webhooks → apna webhook open karke Signing Secret (whsec_...) copy karein aur yahan save karein.'
          });
        } else {
          checks.push({
            id: 'secret',
            label: 'Webhook Signing Secret (whsec_...)',
            status: 'ok',
            detail: `Saved (${maskSecretPreview(cfg.resendWebhookSecret)}).${lastInboundAt ? ' Last inbound: ' + lastInboundAt : (lastWebhookAt ? ' Last webhook: ' + lastWebhookAt + ' (no inbound yet)' : ' No webhook hit recorded yet.')}`,
            fix: lastErr ? `Last error: ${lastErr}` : ''
          });
        }

        const errorCount = checks.filter(c => c.status === 'error').length;
        const warnCount = checks.filter(c => c.status === 'warn').length;
        return sendJson(res, 200, {
          ok: true,
          domain,
          expectedWebhookUrl,
          receivingCount,
          mxRecords,
          checks,
          webhookStatus: whStatusDoc ? {
            lastWebhookAt,
            lastEventType: whStatusDoc.lastEventType || '',
            lastInboundAt,
            lastInboundFrom: whStatusDoc.lastInboundFrom || '',
            lastInboundSubject: whStatusDoc.lastInboundSubject || '',
            lastError: whStatusDoc.lastError || '',
            lastDetailError: whStatusDoc.lastDetailError || '',
            lastSignatureFailedAt: whStatusDoc.lastSignatureFailedAt || ''
          } : null,
          summary: errorCount > 0
            ? `${errorCount} critical issue${errorCount === 1 ? '' : 's'} blocking incoming emails.`
            : (warnCount > 0 ? `No blockers found, ${warnCount} warning${warnCount === 1 ? '' : 's'} to review.` : 'All email receive checks passed!')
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
