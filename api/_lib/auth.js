'use strict';

const crypto = require('crypto');
const db = require('./db');
const { getAppBaseUrl } = require('./config');

const ADMIN_COOKIE_NAME = 'fixfly_admin_session';
const CUSTOMER_COOKIE_NAME = 'fixfly_customer_session';
const VENDOR_COOKIE_NAME = 'fixfly_vendor_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const VENDOR_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 3650; // 10 years (persistent stay-logged-in)
const MAX_COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 400; // 400 days (browser cookie max limit)
const ACCESS_LINK_TTL_MS = 1000 * 60 * 15; // 15 minutes

let ephemeralSecret = null;
function getSigningSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  if (process.env.FIREBASE_PRIVATE_KEY) {
    return crypto.createHash('sha256').update(process.env.FIREBASE_PRIVATE_KEY + ':fixfly-session').digest('hex');
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.createHash('sha256').update(process.cwd() + ':fixfly-dev-fallback-secret').digest('hex');
  }
  return ephemeralSecret;
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function signSessionToken(payloadObj, ttlMs = SESSION_TTL_MS) {
  const payload = Object.assign({}, payloadObj, {
    iat: Date.now(),
    exp: Date.now() + ttlMs
  });
  const encoded = b64urlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest();
  return `${encoded}.${b64urlEncode(sig)}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sigB64] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest();
  const actualSig = b64urlDecode(sigB64);
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }
  try {
    const data = JSON.parse(b64urlDecode(encoded).toString('utf8'));
    if (!data || typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return data;
  } catch (e) {
    return null;
  }
}

function hashPassword(password, saltHex = null) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const actualHex = crypto.scryptSync(String(password), salt, 32).toString('hex');
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const out = {};
  const header = (req && req.headers && req.headers.cookie) || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildCookieHeader(name, value, maxAgeSec, req) {
  const isSecure = Boolean(
    process.env.VERCEL ||
    (req && req.headers && req.headers['x-forwarded-proto'] === 'https')
  );
  const parts = [
    `${name}=${encodeURIComponent(value || '')}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function setSessionCookie(res, name, token, req, ttlMs = SESSION_TTL_MS) {
  const maxAgeSec = Math.min(Math.max(60, Math.floor(Number(ttlMs || SESSION_TTL_MS) / 1000)), MAX_COOKIE_MAX_AGE_SEC);
  const cookie = buildCookieHeader(name, token, maxAgeSec, req);
  const prev = res.getHeader ? res.getHeader('Set-Cookie') : null;
  if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookie]);
  else if (prev) res.setHeader('Set-Cookie', [prev, cookie]);
  else res.setHeader('Set-Cookie', cookie);
}

function clearSessionCookie(res, name, req) {
  const cookie = buildCookieHeader(name, '', 0, req);
  const prev = res.getHeader ? res.getHeader('Set-Cookie') : null;
  if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookie]);
  else if (prev) res.setHeader('Set-Cookie', [prev, cookie]);
  else res.setHeader('Set-Cookie', cookie);
}

function extractTokenFromReq(req, cookieName) {
  const authHeader = (req && req.headers && req.headers.authorization) || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req);
  if (cookies[cookieName]) return cookies[cookieName];
  return null;
}

function isPasswordlessAdminEnabled() {
  return String(process.env.ADMIN_REQUIRE_PASSWORD || '').toLowerCase() !== 'true';
}

function getDirectAdminIdentity() {
  return {
    scope: 'admin',
    adminId: 'direct_admin',
    id: 'direct_admin',
    email: String(process.env.ADMIN_EMAIL || 'admin@fixfly.in').trim().toLowerCase(),
    name: 'Fixfly Admin',
    role: 'super_admin'
  };
}

function getAdminSession(req) {
  const token = extractTokenFromReq(req, ADMIN_COOKIE_NAME);
  const data = verifySessionToken(token);
  if (data && data.scope === 'admin') return data;

  if (isPasswordlessAdminEnabled() && req && req.headers && String(req.headers['x-fixfly-admin'] || '') === '1') {
    return getDirectAdminIdentity();
  }
  return null;
}

function getCustomerSession(req) {
  const token = extractTokenFromReq(req, CUSTOMER_COOKIE_NAME);
  const data = verifySessionToken(token);
  if (!data || data.scope !== 'customer' || !data.customerId) return null;
  return data;
}

function signVendorSessionToken(engineer, ttlMs = VENDOR_SESSION_TTL_MS) {
  const eng = engineer || {};
  return signSessionToken({
    scope: 'vendor',
    role: 'engineer',
    engineerId: String(eng.id || '').trim(),
    engineerName: String(eng.name || 'Fixfly Engineer').trim().slice(0, 80),
    loginId: String(eng.loginId || '').trim().slice(0, 32)
  }, ttlMs);
}

function getVendorSession(req) {
  const token = extractTokenFromReq(req, VENDOR_COOKIE_NAME);
  const data = verifySessionToken(token);
  if (!data || data.scope !== 'vendor' || data.role !== 'engineer' || !data.engineerId) return null;
  return data;
}

const VENDOR_DIRECT_LINK_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function signVendorTaskToken(engineer, bookingId, ttlMs = VENDOR_DIRECT_LINK_TTL_MS) {
  const eng = engineer || {};
  const engId = String(eng.id || '').trim();
  const bId = String(bookingId || '').trim();
  if (!engId || !bId) return '';
  const signed = signSessionToken({
    scope: 'vendor_task',
    engineerId: engId,
    bookingId: bId
  }, ttlMs);
  return `vt.${signed}`;
}

function createDirectVendorTaskLink(engineer, booking, req = null) {
  const eng = engineer || {};
  const isObj = booking && typeof booking === 'object';
  const bookingId = isObj ? String(booking.id || '').trim() : String(booking || '').trim();
  const bookingCode = isObj ? String(booking.bookingCode || '').trim() : '';
  const rawToken = signVendorTaskToken(eng, bookingId, VENDOR_DIRECT_LINK_TTL_MS);
  const baseUrl = getAppBaseUrl(req);
  const shortUrl = bookingCode
    ? `${baseUrl}/v/${encodeURIComponent(bookingCode)}`
    : `${baseUrl}/v/${encodeURIComponent(rawToken)}`;
  return {
    rawToken,
    shortCode: bookingCode || null,
    expiresAt: new Date(Date.now() + VENDOR_DIRECT_LINK_TTL_MS).toISOString(),
    url: shortUrl,
    tokenUrl: `${baseUrl}/v/${encodeURIComponent(rawToken)}`
  };
}

async function redeemVendorAccessLink(rawCodeOrToken) {
  const raw = String(rawCodeOrToken || '').trim();
  if (!raw || raw.length < 6) {
    throw new Error('Invalid vendor task link.');
  }

  let liveBooking = null;
  let expectedEngineerId = null;

  if (raw.startsWith('vt.')) {
    const parsed = verifySessionToken(raw.slice(3));
    if (!parsed || parsed.scope !== 'vendor_task' || !parsed.bookingId || !parsed.engineerId) {
      throw new Error('Vendor task link is invalid or has expired.');
    }
    liveBooking = await db.getDoc('bookings', parsed.bookingId);
    expectedEngineerId = String(parsed.engineerId || '').trim();
  } else if (/^FF-\d{4}-\d+/i.test(raw)) {
    const targetCode = raw.toUpperCase();
    let matched = await db.queryWhere('bookings', 'bookingCode', targetCode);
    if (!matched.length) {
      matched = await db.listCollection('bookings', b => String(b.bookingCode || '').trim().toUpperCase() === targetCode);
    }
    if (!matched.length) {
      throw new Error('Booking not found for this vendor task link.');
    }
    liveBooking = matched[0];
  } else {
    throw new Error('Invalid vendor task link.');
  }

  if (!liveBooking) {
    throw new Error('Booking not found for this vendor task link.');
  }

  const assignedId = String(liveBooking.assignedEngineerId || '').trim();
  if (!assignedId) {
    throw new Error('No engineer is currently assigned to this booking.');
  }
  if (expectedEngineerId && assignedId !== expectedEngineerId) {
    throw new Error('This booking has been reassigned to another engineer.');
  }

  const eng = await db.getDoc('engineers', assignedId);
  if (!eng || eng.active === false) {
    throw new Error('Assigned engineer account is inactive or not found.');
  }

  return {
    engineer: {
      id: eng.id,
      name: String(eng.name || liveBooking.assignedEngineerName || 'Fixfly Engineer').trim(),
      phone: String(eng.phone || '').trim(),
      email: String(eng.email || '').trim().toLowerCase(),
      loginId: normalizeVendorLoginKey(eng.loginId || eng.phone || ''),
      city: String(eng.city || '').trim(),
      specialty: String(eng.specialty || 'Laptop & Desktop Repair').trim(),
      active: true
    },
    bookingId: liveBooking.id
  };
}


function normalizeVendorLoginKey(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const digits = str.replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length >= 10 && digits.length <= 15 && /^[\d+\-\s()]+$/.test(str)) return digits;
  return str.toLowerCase();
}

async function findActiveEngineerByPhone10(phoneRaw) {
  const digits = String(phoneRaw || '').replace(/\D+/g, '');
  const phone10 = digits.length === 12 && digits.startsWith('91')
    ? digits.slice(2)
    : (digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits);
  if (!/^\d{10}$/.test(phone10) || /^0{10}$/.test(phone10)) return null;

  const engineers = await db.listCollection('engineers', e => e && e.active !== false);
  for (const eng of engineers) {
    const loginKey = normalizeVendorLoginKey(eng.loginId || '');
    const phoneKey = normalizeVendorLoginKey(eng.phone || '');
    if (loginKey === phone10 || phoneKey === phone10) {
      return {
        id: eng.id,
        name: String(eng.name || 'Fixfly Engineer').trim(),
        phone: String(eng.phone || phone10).trim(),
        email: String(eng.email || '').trim().toLowerCase(),
        loginId: phone10,
        city: String(eng.city || '').trim(),
        specialty: String(eng.specialty || 'Laptop & Desktop Repair').trim(),
        active: eng.active !== false
      };
    }
  }
  return null;
}

async function authenticateEngineer(loginIdRaw, passwordRaw) {
  const normLogin = normalizeVendorLoginKey(loginIdRaw);
  const pwd = String(passwordRaw || '');
  if (!normLogin || !pwd) return null;

  const engineers = await db.listCollection('engineers', e => e && e.active !== false);
  for (const eng of engineers) {
    const storedLogin = normalizeVendorLoginKey(eng.loginId || eng.phone || '');
    if (!storedLogin || storedLogin !== normLogin) continue;
    if (eng.passwordHash && verifyPassword(pwd, eng.passwordHash)) {
      return {
        id: eng.id,
        name: String(eng.name || 'Fixfly Engineer').trim(),
        phone: String(eng.phone || '').trim(),
        email: String(eng.email || '').trim().toLowerCase(),
        loginId: storedLogin,
        city: String(eng.city || '').trim(),
        specialty: String(eng.specialty || 'Laptop & Desktop Repair').trim(),
        active: eng.active !== false
      };
    }
  }
  return null;
}

async function getAdminSetupStatus() {
  const admins = await db.listCollection('adminUsers', a => a.active !== false);
  const hasEnvAdmin = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.length >= 6);
  return {
    hasAdmins: admins.length > 0 || hasEnvAdmin,
    requiresFirstRunClaim: admins.length === 0 && !hasEnvAdmin
  };
}

async function authenticateAdmin(email, password) {
  const normEmail = String(email || '').trim().toLowerCase();
  const pwd = String(password || '');
  if (!normEmail || !pwd) return null;

  // Check env-configured owner admin
  const envEmail = String(process.env.ADMIN_EMAIL || 'admin@fixfly.in').trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSCODE || '';
  if (envPass && normEmail === envEmail) {
    const a = Buffer.from(pwd);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { id: 'env_super_admin', email: envEmail, name: 'Fixfly Super Admin', role: 'super_admin' };
    }
  }

  // Check database adminUsers collection
  const admins = await db.listCollection('adminUsers', a => a.active !== false && String(a.email || '').toLowerCase() === normEmail);
  for (const adm of admins) {
    if (verifyPassword(pwd, adm.passwordHash)) {
      return { id: adm.id, email: adm.email, name: adm.name || 'Fixfly Admin', role: adm.role || 'super_admin' };
    }
  }
  return null;
}

async function claimFirstAdmin({ name, email, password }) {
  const status = await getAdminSetupStatus();
  if (!status.requiresFirstRunClaim) {
    throw new Error('Admin account is already configured. Please sign in.');
  }
  const normEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    throw new Error('Please enter a valid admin email address.');
  }
  if (!password || String(password).length < 8) {
    throw new Error('Admin password must be at least 8 characters long.');
  }
  const adminRec = await db.setDoc('adminUsers', db.newId('adm'), {
    name: String(name || 'Fixfly Owner').trim(),
    email: normEmail,
    role: 'super_admin',
    active: true,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });
  return { id: adminRec.id, email: adminRec.email, name: adminRec.name, role: adminRec.role };
}

const DIRECT_TRACK_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function signCustomerSessionToken(customer, ttlMs = SESSION_TTL_MS) {
  const c = customer || {};
  return signSessionToken({
    scope: 'customer',
    customerId: String(c.id || c.customerId || '').trim(),
    customerName: String(c.name || c.customerName || 'Fixfly Customer').trim().slice(0, 80),
    phoneDisplay: String(c.phoneDisplay || c.customerPhone || '').trim().slice(0, 30),
    phoneE164: String(c.phoneE164 || c.customerPhoneE164 || '').trim().slice(0, 24),
    email: String(c.email || c.customerEmail || '').trim().toLowerCase().slice(0, 120)
  }, ttlMs);
}

function createDirectBookingTrackLink(customer, bookingOrId = null, req = null) {
  const isObj = bookingOrId && typeof bookingOrId === 'object';
  const bookingId = isObj ? (bookingOrId.id || null) : (bookingOrId || null);
  const snap = isObj
    ? {
        id: String(bookingOrId.id || ''),
        bookingCode: String(bookingOrId.bookingCode || ''),
        status: String(bookingOrId.status || 'New'),
        customerId: String(bookingOrId.customerId || customer.id || ''),
        customerName: String(bookingOrId.customerName || customer.name || 'Fixfly Customer').slice(0, 80),
        customerPhone: String(bookingOrId.customerPhone || customer.phoneDisplay || '').slice(0, 30),
        customerPhoneE164: String(bookingOrId.customerPhoneE164 || customer.phoneE164 || '').slice(0, 24),
        customerEmail: String(bookingOrId.customerEmail || customer.email || '').slice(0, 120),
        deviceCategory: String(bookingOrId.deviceCategory || 'Laptop').slice(0, 50),
        deviceModel: String(bookingOrId.deviceModel || '').slice(0, 80),
        serviceTitle: String(bookingOrId.serviceTitle || 'Doorstep Repair').slice(0, 80),
        issueSummary: String(bookingOrId.issueSummary || '').slice(0, 220),
        serviceAddress: String(bookingOrId.serviceAddress || '').slice(0, 160),
        preferredDate: String(bookingOrId.preferredDate || ''),
        preferredDateLabel: String(bookingOrId.preferredDateLabel || 'Flexible / Earliest Available').slice(0, 60),
        preferredTime: String(bookingOrId.preferredTime || '').slice(0, 50),
        createdAt: String(bookingOrId.createdAt || new Date().toISOString())
      }
    : null;

  const bookingCode = bookingOrId && typeof bookingOrId === 'object'
    ? String(bookingOrId.bookingCode || '').trim()
    : '';
  const signed = signSessionToken({
    scope: 'direct_track',
    customerId: customer.id,
    bookingId: bookingId || null,
    phoneE164: String(customer.phoneE164 || '').trim(),
    email: String(customer.email || '').trim().toLowerCase(),
    name: String(customer.name || 'Fixfly Customer').trim().slice(0, 80),
    snap
  }, DIRECT_TRACK_TTL_MS);
  const rawToken = `trk.${signed}`;
  const baseUrl = getAppBaseUrl(req);
  const shortUrl = bookingCode
    ? `${baseUrl}/t/${encodeURIComponent(bookingCode)}`
    : `${baseUrl}/my-bookings`;
  return {
    rawToken,
    shortCode: bookingCode || null,
    expiresAt: new Date(Date.now() + DIRECT_TRACK_TTL_MS).toISOString(),
    url: shortUrl,
    tokenUrl: `${baseUrl}/my-bookings?booking_token=${encodeURIComponent(rawToken)}`
  };
}

function verifyDirectTrackToken(rawToken) {
  const raw = String(rawToken || '').trim();
  if (!raw.startsWith('trk.')) return null;
  const data = verifySessionToken(raw.slice(4));
  if (!data || data.scope !== 'direct_track' || !data.customerId) return null;
  return data;
}

async function createCustomerAccessLink(customer, bookingId = null, req = null) {
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + ACCESS_LINK_TTL_MS).toISOString();

  await db.setDoc('accessTokens', tokenHash, {
    customerId: customer.id,
    bookingId: bookingId || null,
    expiresAt,
    usedAt: null,
    createdAt: new Date().toISOString()
  });

  const baseUrl = getAppBaseUrl(req);
  return {
    rawToken,
    tokenHash,
    expiresAt,
    url: `${baseUrl}/my-bookings?booking_token=${encodeURIComponent(rawToken)}`
  };
}

async function redeemCustomerAccessLink(rawToken) {
  const raw = String(rawToken || '').trim();
  if (!raw || raw.length < 6) {
    throw new Error('Invalid verification token.');
  }

  // Short clean tracking link: /t/FF-2026-0001
  if (/^FF-\d{4}-\d+/i.test(raw)) {
    const targetCode = raw.toUpperCase();
    let matched = await db.queryWhere('bookings', 'bookingCode', targetCode);
    if (!matched.length) {
      matched = await db.listCollection('bookings', b => String(b.bookingCode || '').trim().toUpperCase() === targetCode);
    }
    if (!matched.length) {
      throw new Error('Booking not found for this tracking code.');
    }
    const liveBooking = matched[0];
    const dbCust = liveBooking.customerId ? await db.getDoc('customers', liveBooking.customerId) : null;
    const customer = Object.assign({
      id: liveBooking.customerId || db.newId('cust'),
      name: liveBooking.customerName || 'Fixfly Customer',
      phoneDisplay: liveBooking.customerPhone || '',
      phoneE164: liveBooking.customerPhoneE164 || '',
      email: liveBooking.customerEmail || '',
      address: liveBooking.serviceAddress || ''
    }, dbCust || {}, {
      email: (dbCust && dbCust.email) || liveBooking.customerEmail || '',
      phoneE164: (dbCust && dbCust.phoneE164) || liveBooking.customerPhoneE164 || '',
      phoneDisplay: (dbCust && dbCust.phoneDisplay) || liveBooking.customerPhone || ''
    });
    return {
      customer,
      bookingId: liveBooking.id,
      fallbackBooking: null
    };
  }

  if (raw.length < 16) {
    throw new Error('Invalid verification token.');
  }

  // Multi-use 30-day direct booking tracking link (legacy trk.* tokens)
  if (raw.startsWith('trk.')) {
    const parsed = verifyDirectTrackToken(raw);
    if (!parsed) {
      throw new Error('Tracking link is invalid or has expired.');
    }

    let customer = await db.getDoc('customers', parsed.customerId);
    const liveBooking = parsed.bookingId ? await db.getDoc('bookings', parsed.bookingId) : null;

    if (!customer && liveBooking) {
      customer = {
        id: liveBooking.customerId || parsed.customerId,
        name: liveBooking.customerName || parsed.name || 'Fixfly Customer',
        phoneDisplay: liveBooking.customerPhone || '',
        phoneE164: liveBooking.customerPhoneE164 || parsed.phoneE164 || '',
        email: liveBooking.customerEmail || parsed.email || '',
        address: liveBooking.serviceAddress || ''
      };
    }

    if (!customer && (parsed.phoneE164 || parsed.email)) {
      const matched = await db.listCollection('customers', c => {
        if (parsed.phoneE164 && c.phoneE164 === parsed.phoneE164) return true;
        if (parsed.email && c.email && String(c.email).toLowerCase() === parsed.email) return true;
        return false;
      });
      if (matched.length > 0) customer = matched[0];
    }

    if (!customer) {
      const snap = parsed.snap || null;
      customer = {
        id: parsed.customerId,
        name: (snap && snap.customerName) || parsed.name || 'Fixfly Customer',
        phoneDisplay: (snap && snap.customerPhone) || parsed.phoneE164 || '',
        phoneE164: (snap && snap.customerPhoneE164) || parsed.phoneE164 || '',
        email: (snap && snap.customerEmail) || parsed.email || '',
        address: (snap && snap.serviceAddress) || ''
      };
    }

    return {
      customer,
      bookingId: (liveBooking && liveBooking.id) || parsed.bookingId || null,
      fallbackBooking: !liveBooking && parsed.snap ? Object.assign({ events: [], items: [], warrantyClaims: [] }, parsed.snap) : null
    };
  }

  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  const rec = await db.getDoc('accessTokens', tokenHash);
  if (!rec) {
    throw new Error('Verification link is invalid or has expired.');
  }
  if (rec.usedAt) {
    throw new Error('This single-use verification link has already been redeemed. Please request a fresh link.');
  }
  if (new Date(rec.expiresAt).getTime() < Date.now()) {
    throw new Error('Verification link has expired. Please request a fresh link.');
  }

  // Mark consumed immediately (single-use)
  await db.setDoc('accessTokens', tokenHash, { usedAt: new Date().toISOString() }, true);

  const customer = await db.getDoc('customers', rec.customerId);
  if (!customer) {
    throw new Error('Customer record not found.');
  }
  return { customer, bookingId: rec.bookingId || null };
}

const DOWNLOAD_TOKEN_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

function signDownloadToken({ invoiceId = null, fileId = null, customerId = null, actor = 'customer' }, ttlMs = DOWNLOAD_TOKEN_TTL_MS) {
  return signSessionToken({
    scope: 'download',
    invoiceId: invoiceId || null,
    fileId: fileId || null,
    customerId: customerId || null,
    actor
  }, ttlMs);
}

function verifyDownloadToken(token) {
  const data = verifySessionToken(token);
  if (!data || data.scope !== 'download') return null;
  return data;
}

async function verifyFirebaseIdToken(idToken) {
  const raw = String(idToken || '').trim();
  if (!raw) throw new Error('Missing Firebase ID token.');
  const authAdmin = db.getAuthAdmin();
  if (!authAdmin) {
    throw new Error('Firebase Admin SDK is not configured on the server yet.');
  }
  return authAdmin.verifyIdToken(raw, true);
}

const DEFAULT_ADMIN_LOGIN_PIN = '9090';

async function getAdminPinMeta() {
  const saved = await db.getIntegrationSecrets().catch(() => ({}));
  const hasCustomPin = Boolean(saved && saved.adminLoginPinHash);
  const pinLength = Math.max(4, Math.min(6, Number((saved && saved.adminLoginPinLength) || 4) || 4));
  const pinVersion = String((saved && saved.adminLoginPinVersion) || (hasCustomPin ? 'custom_1' : 'default_9090'));
  const updatedAt = String((saved && saved.adminLoginPinUpdatedAt) || '');
  return { hasCustomPin, defaultPinActive: !hasCustomPin, pinLength, pinVersion, updatedAt };
}

async function verifyAdminLoginPin(pin) {
  const digits = String(pin || '').replace(/\D/g, '');
  if (!/^\d{4,6}$/.test(digits)) {
    return { valid: false, error: 'Please enter a valid 4 to 6 digit Admin PIN.' };
  }
  const saved = await db.getIntegrationSecrets().catch(() => ({}));
  const hash = saved && saved.adminLoginPinHash ? String(saved.adminLoginPinHash) : '';
  const meta = await getAdminPinMeta();
  if (hash) {
    const ok = verifyPassword(digits, hash);
    return ok ? { valid: true, ...meta } : { valid: false, error: 'Incorrect Admin PIN. Please try again.' };
  }
  const a = Buffer.from(digits);
  const b = Buffer.from(DEFAULT_ADMIN_LOGIN_PIN);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  return ok ? { valid: true, ...meta } : { valid: false, error: 'Incorrect Admin PIN. Please try again.' };
}

async function updateAdminLoginPin({ currentPin, newPin }) {
  const check = await verifyAdminLoginPin(currentPin);
  if (!check.valid) {
    throw new Error('Current Admin PIN is incorrect.');
  }
  const nextDigits = String(newPin || '').replace(/\D/g, '');
  if (!/^\d{4,6}$/.test(nextDigits)) {
    throw new Error('New PIN must be 4 to 6 digits (numbers only).');
  }
  const pinVersion = String(Date.now());
  const updatedAt = new Date().toISOString();
  await db.saveIntegrationSecrets({
    adminLoginPinHash: hashPassword(nextDigits),
    adminLoginPinLength: nextDigits.length,
    adminLoginPinVersion: pinVersion,
    adminLoginPinUpdatedAt: updatedAt
  });
  return {
    hasCustomPin: true,
    defaultPinActive: false,
    pinLength: nextDigits.length,
    pinVersion,
    updatedAt,
    persistedToCloud: db.isFirestoreActive()
  };
}

module.exports = {
  ADMIN_COOKIE_NAME,
  CUSTOMER_COOKIE_NAME,
  VENDOR_COOKIE_NAME,
  VENDOR_SESSION_TTL_MS,
  VENDOR_DIRECT_LINK_TTL_MS,
  signSessionToken,
  signCustomerSessionToken,
  signVendorSessionToken,
  signVendorTaskToken,
  createDirectVendorTaskLink,
  redeemVendorAccessLink,
  verifySessionToken,
  signDownloadToken,
  verifyDownloadToken,
  verifyFirebaseIdToken,
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  getAdminSession,
  isPasswordlessAdminEnabled,
  getDirectAdminIdentity,
  getCustomerSession,
  getVendorSession,
  normalizeVendorLoginKey,
  findActiveEngineerByPhone10,
  authenticateEngineer,
  getAdminSetupStatus,
  authenticateAdmin,
  claimFirstAdmin,
  createDirectBookingTrackLink,
  verifyDirectTrackToken,
  createCustomerAccessLink,
  redeemCustomerAccessLink,
  DEFAULT_ADMIN_LOGIN_PIN,
  getAdminPinMeta,
  verifyAdminLoginPin,
  updateAdminLoginPin
};
