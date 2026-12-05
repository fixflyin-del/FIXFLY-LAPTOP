'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

const WARRANTY_OPTIONS = [
  { code: 'none', label: 'No Warranty', days: 0, years: 0 },
  { code: '30_days', label: '30 days', days: 30, years: 0 },
  { code: '90_days', label: '90 days', days: 90, years: 0 },
  { code: '180_days', label: '180 days', days: 180, years: 0 },
  { code: '1_year', label: '1 year', days: 0, years: 1 },
  { code: '5_years', label: '5 years', days: 0, years: 5 }
];

const WARRANTY_BY_CODE = Object.fromEntries(WARRANTY_OPTIONS.map(o => [o.code, o]));

const BOOKING_STATUSES = ['New', 'Confirmed', 'In Progress', 'Rescheduled', 'Completed', 'Cancelled'];
const OPEN_STATUSES = ['New', 'Confirmed', 'In Progress'];
const DEVICE_CATEGORIES = ['Laptop', 'Desktop PC', 'All-in-One PC', 'Gaming PC'];
const PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other', 'Unpaid'];
const PAYMENT_RECORD_STATUSES = ['Received', 'Pending', 'Refunded'];
const WARRANTY_CLAIM_STATUSES = ['Submitted', 'Under Review', 'Approved', 'Rejected', 'Resolved'];
const AMC_STATUSES = ['New', 'Contacted', 'Quoted', 'Active', 'Closed'];

const DEFAULT_PUBLIC_SETTINGS = {
  businessName: 'Fixfly Innovations Pvt. Ltd.',
  helplinePhone: '+91 9931354354',
  landlinePhone: '022-6964-7030',
  whatsappNumber: '919931354354',
  supportEmail: 'info@fixfly.in',
  registeredAddress: 'Gala No. 1, Vishwakarma Apartment, Near Shiv Temple, Kokari Agar, Antop Hill, Sion, Mumbai – 400022',
  workingHours: 'Monday – Sunday, 9:00 AM – 9:30 PM IST',
  invoicePrefix: 'FF-INV',
  invoiceFooterTerms: 'This is a standard service invoice issued in INR (₹) by Fixfly Innovations Pvt. Ltd. Warranty applies strictly to the specific replacement spare parts or services listed above for the printed validity period. Physical damage, liquid ingress, burn marks, or third-party tampering void warranty coverage.',
  topOfferBanner: 'Doorstep Laptop, Desktop, All-in-One & Gaming PC Repair • Book Online or Call 9931354354',
  amcIntro: 'Fixfly Innovations Pvt. Ltd. offers customized Annual Maintenance Contracts (AMC) for offices, startups, schools, and home users covering Laptops, Desktop PCs, All-in-One PCs, and Gaming PCs. Submit an enquiry below to receive a tailored maintenance quotation from our team.',
  currency: 'INR',
  timezone: 'Asia/Kolkata'
};

const ALLOWED_PUBLIC_SETTING_KEYS = new Set(Object.keys(DEFAULT_PUBLIC_SETTINGS));

const FORBIDDEN_SETTING_PATTERN = /(secret|password|passcode|token|api[_-]?key|private[_-]?key|smtp|resend|whatsapp[_-]?access|firebase|cloudinary[_-]?api|salt|gst|cgst|sgst|igst|tax)/i;

function getAppBaseUrl(req) {
  if (process.env.APP_BASE_URL) {
    return process.env.APP_BASE_URL.replace(/\/+$/, '');
  }
  if (req && req.headers && req.headers.host) {
    const proto = req.headers['x-forwarded-proto'] || (req.headers.host.includes('localhost') || req.headers.host.startsWith('127.') ? 'http' : 'https');
    return `${proto}://${req.headers.host}`;
  }
  return 'https://fixfly.in';
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return { e164: '', digits10: '', display: '' };
  let d10 = digits;
  if (digits.length === 12 && digits.startsWith('91')) d10 = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) d10 = digits.slice(1);
  if (d10.length === 10) {
    return { e164: `+91${d10}`, digits10: d10, display: `+91 ${d10}` };
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return { e164: `+${digits}`, digits10: digits.slice(-10), display: `+${digits}` };
  }
  return { e164: '', digits10: '', display: '' };
}

function normalizeEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

function getTodayIstYmd(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  const d = parts.find(p => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

function computeWarrantyDates(warrantyCode, startYmd = getTodayIstYmd()) {
  const opt = WARRANTY_BY_CODE[warrantyCode];
  if (!opt) {
    throw new Error(`Invalid warranty option "${warrantyCode}". Allowed values: No Warranty, 30 days, 90 days, 180 days, 1 year, 5 years.`);
  }
  if (opt.code === 'none') {
    return { warrantyCode: 'none', warrantyLabel: 'No Warranty', warrantyStart: null, warrantyExpiry: null };
  }
  const [y, m, d] = startYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (opt.years > 0) dt.setUTCFullYear(dt.getUTCFullYear() + opt.years);
  else if (opt.days > 0) dt.setUTCDate(dt.getUTCDate() + opt.days);
  const expY = dt.getUTCFullYear();
  const expM = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const expD = String(dt.getUTCDate()).padStart(2, '0');
  return {
    warrantyCode: opt.code,
    warrantyLabel: opt.label,
    warrantyStart: startYmd,
    warrantyExpiry: `${expY}-${expM}-${expD}`
  };
}

function isWarrantyActive(warrantyCode, warrantyExpiry, todayYmd = getTodayIstYmd()) {
  if (!warrantyCode || warrantyCode === 'none' || !warrantyExpiry) return false;
  return String(warrantyExpiry) >= String(todayYmd);
}

function roundMoney(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatInr(amount) {
  const safe = roundMoney(amount);
  return 'Rs. ' + safe.toLocaleString('en-IN', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
}

function formatDisplayDate(isoOrYmd) {
  if (!isoOrYmd) return '-';
  const s = String(isoOrYmd);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  return dt.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }) + ' IST';
}

const WHATSAPP_TEMPLATE_SPECS = [
  { key: 'booking_confirmed', envVar: 'WHATSAPP_TPL_BOOKING_CONFIRMED', defaultName: 'fixfly_booking_confirmed', category: 'UTILITY', params: ['customerName', 'bookingCode', 'deviceCategory', 'slot'] },
  { key: 'booking_rescheduled', envVar: 'WHATSAPP_TPL_BOOKING_RESCHEDULED', defaultName: 'fixfly_booking_rescheduled', category: 'UTILITY', params: ['customerName', 'bookingCode', 'newSlot', 'reason'] },
  { key: 'booking_cancelled', envVar: 'WHATSAPP_TPL_BOOKING_CANCELLED', defaultName: 'fixfly_booking_cancelled', category: 'UTILITY', params: ['customerName', 'bookingCode', 'cancellationReason'] },
  { key: 'booking_completed', envVar: 'WHATSAPP_TPL_BOOKING_COMPLETED', defaultName: 'fixfly_booking_completed', category: 'UTILITY', params: ['customerName', 'bookingCode', 'invoiceNumber', 'grandTotalInr'] },
  { key: 'warranty_claim_received', envVar: 'WHATSAPP_TPL_WARRANTY_CLAIM', defaultName: 'fixfly_warranty_claim_received', category: 'UTILITY', params: ['customerName', 'claimCode', 'coveredItemName'] },
  { key: 'warranty_claim_status', envVar: 'WHATSAPP_TPL_WARRANTY_STATUS', defaultName: 'fixfly_warranty_claim_status', category: 'UTILITY', params: ['customerName', 'claimCode', 'claimStatus'] },
  { key: 'payment_update', envVar: 'WHATSAPP_TPL_PAYMENT_UPDATE', defaultName: 'fixfly_payment_update', category: 'UTILITY', params: ['customerName', 'invoiceNumber', 'amountPaidInr', 'balanceDueInr'] },
  { key: 'access_link', envVar: 'WHATSAPP_TPL_ACCESS_LINK', defaultName: 'fixfly_booking_access_link', category: 'AUTHENTICATION', params: ['customerName', 'singleUseAccessUrl'] },
  { key: 'admin_new_booking', envVar: 'WHATSAPP_TPL_ADMIN_NEW_BOOKING', defaultName: 'fixfly_admin_new_booking', category: 'UTILITY', params: ['bookingCode', 'customerName', 'customerPhone', 'deviceAndSlot'] }
];

function getFirebaseWebConfig() {
  const apiKey = String(process.env.FIREBASE_WEB_API_KEY || '').trim();
  const projectId = String(process.env.FIREBASE_WEB_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || '').trim();
  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    authDomain: String(process.env.FIREBASE_WEB_AUTH_DOMAIN || `${projectId}.firebaseapp.com`).trim(),
    projectId,
    storageBucket: String(process.env.FIREBASE_WEB_STORAGE_BUCKET || process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.appspot.com`).trim(),
    messagingSenderId: String(process.env.FIREBASE_WEB_MESSAGING_SENDER_ID || '').trim(),
    appId: String(process.env.FIREBASE_WEB_APP_ID || '').trim()
  };
}

function getIntegrationReadiness() {
  const hasFirebaseJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const hasFirebaseParts = Boolean(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
  const firebaseConfigured = hasFirebaseJson || hasFirebaseParts;
  const firebaseWebConfigured = Boolean(getFirebaseWebConfig());
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET || '';
  const emailProvider = process.env.RESEND_API_KEY
    ? 'resend'
    : (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS ? 'smtp' : 'unconfigured');
  const whatsappConfigured = Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN);
  const whatsappWebhookConfigured = Boolean(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET);
  const whatsappAdminConfigured = Boolean(whatsappConfigured && process.env.WHATSAPP_ADMIN_RECIPIENTS);
  const cloudinarySigned = Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

  return {
    firebaseAdmin: { status: firebaseConfigured ? 'configured' : 'pending_config', mode: firebaseConfigured ? 'firestore' : 'local_fallback' },
    firebaseWebAuth: { status: firebaseWebConfigured ? 'configured' : 'pending_config', provider: 'google' },
    firebaseStorage: { status: (firebaseConfigured && storageBucket) ? 'configured' : 'pending_config', mode: (firebaseConfigured && storageBucket) ? 'gcs_bucket' : 'local_fallback' },
    email: { status: emailProvider !== 'unconfigured' ? 'configured' : 'pending_config', provider: emailProvider, from: process.env.EMAIL_FROM || 'Fixfly Innovations <info@fixfly.in>' },
    whatsapp: { status: whatsappConfigured ? 'configured' : 'pending_config', apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0' },
    whatsappWebhook: { status: whatsappWebhookConfigured ? 'configured' : 'pending_config', endpoint: '/api/whatsapp-webhook' },
    whatsappAdminAlerts: { status: whatsappAdminConfigured ? 'configured' : 'pending_config' },
    cloudinary: { status: cloudinarySigned ? 'configured_signed' : 'pending_config' },
    sessionSecurity: { status: process.env.SESSION_SECRET ? 'configured' : 'pending_config' }
  };
}

function readLocalSeedServices() {
  try {
    const p = path.join(ROOT_DIR, 'data', 'services.json');
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

module.exports = {
  ROOT_DIR,
  WARRANTY_OPTIONS,
  WARRANTY_BY_CODE,
  BOOKING_STATUSES,
  OPEN_STATUSES,
  DEVICE_CATEGORIES,
  PAYMENT_METHODS,
  PAYMENT_RECORD_STATUSES,
  WARRANTY_CLAIM_STATUSES,
  AMC_STATUSES,
  DEFAULT_PUBLIC_SETTINGS,
  ALLOWED_PUBLIC_SETTING_KEYS,
  FORBIDDEN_SETTING_PATTERN,
  WHATSAPP_TEMPLATE_SPECS,
  getAppBaseUrl,
  normalizePhone,
  normalizeEmail,
  getTodayIstYmd,
  computeWarrantyDates,
  isWarrantyActive,
  roundMoney,
  formatInr,
  formatDisplayDate,
  getFirebaseWebConfig,
  getIntegrationReadiness,
  readLocalSeedServices
};
