'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { normalizePhone, normalizeEmail } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');
const { dispatchEmail } = require('./_lib/notifications');
const bookingsHandler = require('./bookings');

function extractDigits10(val) {
  const d = String(val || '').replace(/\D+/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const scope = String(q.scope || 'customer').toLowerCase();

      if (scope === 'admin') {
        const [session, setupStatus] = await Promise.all([
          Promise.resolve(auth.getAdminSession(req)),
          auth.getAdminSetupStatus()
        ]);
        const isDirectRequest = auth.isPasswordlessAdminEnabled() && String((req.headers && req.headers['x-fixfly-admin']) || '') === '1';
        if (isDirectRequest) {
          const directAdmin = session || auth.getDirectAdminIdentity();
          const directToken = auth.signSessionToken({
            scope: 'admin',
            adminId: directAdmin.adminId || directAdmin.id || 'direct_admin',
            email: directAdmin.email || 'admin@fixfly.in',
            name: directAdmin.name || 'Fixfly Admin',
            role: directAdmin.role || 'super_admin'
          });
          auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, directToken, req);
          return sendJson(res, 200, {
            ok: true,
            authenticated: true,
            directAccess: true,
            admin: {
              id: directAdmin.adminId || directAdmin.id || 'direct_admin',
              email: directAdmin.email || 'admin@fixfly.in',
              name: directAdmin.name || 'Fixfly Admin',
              role: directAdmin.role || 'super_admin'
            },
            token: directToken,
            setupStatus
          });
        }
        return sendJson(res, 200, {
          ok: true,
          authenticated: Boolean(session),
          directAccess: auth.isPasswordlessAdminEnabled(),
          admin: session
            ? { id: session.adminId, email: session.email, name: session.name, role: session.role }
            : null,
          setupStatus
        });
      }

      const custSession = auth.getCustomerSession(req);
      if (!custSession) {
        return sendJson(res, 200, { ok: true, authenticated: false, customer: null });
      }
      let customer = await db.getDoc('customers', custSession.customerId);
      if (!customer) {
        const sessDigits = extractDigits10(custSession.phoneE164 || custSession.phoneDisplay);
        const sessEmail = String(custSession.email || '').trim().toLowerCase();
        if (sessDigits || sessEmail) {
          const matched = await db.listCollection('customers', c => {
            if (sessDigits && extractDigits10(c.phoneE164 || c.phoneDisplay || c.phoneDigits10) === sessDigits) return true;
            if (sessEmail && c.email && String(c.email).toLowerCase() === sessEmail) return true;
            return false;
          });
          if (matched.length > 0) customer = matched[0];
        }
      }
      if (!customer) {
        customer = {
          id: custSession.customerId,
          name: custSession.customerName || 'Fixfly Customer',
          phoneDisplay: custSession.phoneDisplay || custSession.phoneE164 || '',
          phoneE164: custSession.phoneE164 || '',
          email: custSession.email || ''
        };
      }
      return sendJson(res, 200, { ok: true, authenticated: true, customer });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();

      if (action === 'admin_direct_session') {
        if (!auth.isPasswordlessAdminEnabled()) {
          return sendError(res, 403, 'Direct admin access is disabled by server policy.');
        }
        const admin = auth.getDirectAdminIdentity();
        const token = auth.signSessionToken({
          scope: 'admin',
          adminId: admin.id,
          email: admin.email,
          name: admin.name,
          role: admin.role
        });
        auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, token, req);
        return sendJson(res, 200, { ok: true, directAccess: true, admin, token });
      }

      if (action === 'admin_claim') {
        try {
          const admin = await auth.claimFirstAdmin({
            name: body.name,
            email: body.email,
            password: body.password
          });
          const token = auth.signSessionToken({
            scope: 'admin',
            adminId: admin.id,
            email: admin.email,
            name: admin.name,
            role: admin.role
          });
          auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, token, req);
          return sendJson(res, 201, { ok: true, admin, token });
        } catch (err) {
          return sendError(res, 400, err.message || 'Unable to claim first admin.');
        }
      }

      if (action === 'admin_login') {
        const admin = await auth.authenticateAdmin(body.email, body.password);
        if (!admin) {
          return sendError(res, 401, 'Invalid admin email or password.');
        }
        const token = auth.signSessionToken({
          scope: 'admin',
          adminId: admin.id,
          email: admin.email,
          name: admin.name,
          role: admin.role
        });
        auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, token, req);
        return sendJson(res, 200, { ok: true, admin, token });
      }

      if (action === 'admin_verify_pin') {
        const result = await auth.verifyAdminLoginPin(body.pin);
        if (!result.valid) {
          return sendError(res, 401, result.error || 'Incorrect Admin PIN.');
        }
        let token = null;
        if (auth.isPasswordlessAdminEnabled()) {
          const admin = auth.getDirectAdminIdentity();
          token = auth.signSessionToken({
            scope: 'admin',
            adminId: admin.id,
            email: admin.email,
            name: admin.name,
            role: admin.role
          });
          auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, token, req);
        }
        return sendJson(res, 200, {
          ok: true,
          valid: true,
          pinLength: result.pinLength,
          pinVersion: result.pinVersion,
          hasCustomPin: result.hasCustomPin,
          token
        });
      }

      if (action === 'request_link') {
        const phone = normalizePhone(body.phone);
        const email = normalizeEmail(body.email);
        if (!phone.e164 && !email) {
          return sendError(res, 400, 'Please enter your registered mobile/WhatsApp number or email address.');
        }

        // Lookup customer silently; NEVER disclose customer existence, bookings, or raw token in response
        const customers = await db.listCollection('customers', c => {
          if (phone.e164 && c.phoneE164 === phone.e164) return true;
          if (email && c.email && String(c.email).toLowerCase() === email) return true;
          return false;
        });

        if (customers.length > 0) {
          const customer = customers[0];
          const link = await auth.createCustomerAccessLink(customer, null, req);
          const msgText = `Fixfly Secure Access: Open your single-use link (valid 15 mins) to view your bookings, invoices & warranty: ${link.url}`;

          if (customer.email) {
            await dispatchEmail({
              customerId: customer.id,
              templateKey: 'access_link',
              to: customer.email,
              subject: 'Your Secure Fixfly Bookings Access Link (Valid 15 Minutes)',
              text: msgText,
              html: `<div style="font-family:sans-serif;color:#0f172a;line-height:1.6;"><h2 style="color:#072242;">Fixfly Innovations Pvt. Ltd.</h2><p>Use this single-use verification link (valid for 15 minutes) to view your Fixfly bookings, standard service invoices, and warranty details:</p><p><a href="${link.url}" style="display:inline-block;padding:10px 18px;background:#0679cc;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">Open My Bookings</a></p><p style="font-size:12px;color:#64748b;">If you did not request this link, you can safely ignore this email.</p></div>`
            });
          }
        }

        return sendJson(res, 200, {
          ok: true,
          message: 'If a matching Fixfly booking exists, a single-use 15-minute verification link has been sent to your registered Email.'
        });
      }

      if (action === 'redeem_link') {
        try {
          const { customer, bookingId, fallbackBooking } = await auth.redeemCustomerAccessLink(body.token);
          const token = auth.signCustomerSessionToken(customer);
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);

          const syntheticSession = {
            customerId: customer.id,
            phoneE164: customer.phoneE164 || '',
            phoneDisplay: customer.phoneDisplay || '',
            email: customer.email || ''
          };
          const queries = [];
          if (bookingId) {
            queries.push(db.getDoc('bookings', bookingId).then(d => (d ? [d] : [])));
          }
          if (syntheticSession.customerId) {
            queries.push(db.queryWhere('bookings', 'customerId', syntheticSession.customerId));
          }
          if (syntheticSession.phoneE164) {
            queries.push(db.queryWhere('bookings', 'customerPhoneE164', syntheticSession.phoneE164));
          }
          if (syntheticSession.email) {
            queries.push(db.queryWhere('bookings', 'customerEmail', String(syntheticSession.email).trim().toLowerCase()));
          }
          const querySets = await Promise.all(queries);
          const byId = new Map();
          for (const arr of querySets) {
            for (const b of (arr || [])) {
              if (!b || !b.id) continue;
              if ((bookingId && b.id === bookingId) || bookingsHandler.customerOwnsBooking(b, syntheticSession)) {
                byId.set(b.id, b);
              }
            }
          }
          const liveRows = Array.from(byId.values());
          liveRows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          let hydratedBookings = await Promise.all(
            liveRows.map(b => bookingsHandler.hydrateBooking(b, { includePrivateAdmin: false }))
          );
          if (fallbackBooking && !hydratedBookings.some(b => b.id === fallbackBooking.id)) {
            hydratedBookings.unshift(fallbackBooking);
          }
          return sendJson(res, 200, {
            ok: true,
            customer,
            bookingId,
            bookings: hydratedBookings,
            token
          });
        } catch (err) {
          return sendError(res, 400, err.message || 'Verification link is invalid or expired.');
        }
      }

      if (action === 'track_bookings') {
        const rawContact = String(body.contact || '').trim();
        let rawPhone = String(body.phone || '').trim();
        let rawEmail = String(body.email || '').trim();
        let bookingCode = String(body.bookingCode || '').trim().toUpperCase();

        if (rawContact) {
          if (rawContact.includes('@')) {
            rawEmail = rawContact;
          } else if (/^FF-\d{4}-\d+/i.test(rawContact)) {
            bookingCode = rawContact.toUpperCase();
          } else {
            rawPhone = rawContact;
          }
        }

        const phone = normalizePhone(rawPhone);
        const phoneDigits10 = phone.digits10 || extractDigits10(rawPhone);
        const email = normalizeEmail(rawEmail);

        if (!phoneDigits10 && !email && !bookingCode) {
          return sendError(res, 400, 'Please enter a valid 10-digit WhatsApp number or email address.');
        }

        const matchedBookingsMap = new Map();
        let matchedCustomer = null;
        let matchedBookingId = null;

        // 1) Search customers collection flexibly (last 10 digits or case-insensitive email)
        const matchedCustomers = await db.listCollection('customers', c => {
          const cDigits = extractDigits10(c.phoneE164 || c.phoneDisplay || c.phoneDigits10);
          const cEmail = String(c.email || '').trim().toLowerCase();
          if (phoneDigits10 && email) {
            return (cDigits && cDigits === phoneDigits10) || (cEmail && cEmail === email);
          }
          if (phoneDigits10 && cDigits && cDigits === phoneDigits10) return true;
          if (email && cEmail && cEmail === email) return true;
          return false;
        });
        const matchedCustomerIds = new Set(matchedCustomers.map(c => c.id));
        if (matchedCustomers.length > 0) matchedCustomer = matchedCustomers[0];

        // 2) Search bookings collection directly so bookings ALWAYS show even if customerId differs
        const directBookings = await db.listCollection('bookings', b => {
          if (bookingCode && String(b.bookingCode || '').toUpperCase() === bookingCode) return true;
          if (matchedCustomerIds.has(b.customerId)) return true;
          const bDigits = extractDigits10(b.customerPhoneE164 || b.customerPhone);
          const bEmail = String(b.customerEmail || '').trim().toLowerCase();
          if (phoneDigits10 && bDigits && bDigits === phoneDigits10) return true;
          if (email && bEmail && bEmail === email) return true;
          return false;
        });

        for (const b of directBookings) {
          matchedBookingsMap.set(b.id, b);
        }

        const allMatchedBookings = Array.from(matchedBookingsMap.values()).sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        );

        if (bookingCode && allMatchedBookings.length > 0) {
          const exact = allMatchedBookings.find(b => String(b.bookingCode || '').toUpperCase() === bookingCode);
          if (exact) matchedBookingId = exact.id;
        }

        if (!matchedCustomer && allMatchedBookings.length > 0) {
          const first = allMatchedBookings[0];
          matchedCustomer = (first.customerId ? await db.getDoc('customers', first.customerId) : null) || {
            id: first.customerId || db.newId('cust'),
            name: first.customerName || 'Fixfly Customer',
            phoneDisplay: first.customerPhone || phone.display || '',
            phoneE164: first.customerPhoneE164 || phone.e164 || '',
            email: first.customerEmail || email || '',
            address: first.serviceAddress || ''
          };
        }

        if (!matchedCustomer && allMatchedBookings.length === 0) {
          return sendJson(res, 200, { ok: true, found: false, customer: null, bookings: [] });
        }

        const hydratedBookings = await Promise.all(
          allMatchedBookings.map(b => bookingsHandler.hydrateBooking(b, { includePrivateAdmin: false }))
        );

        const token = auth.signCustomerSessionToken(matchedCustomer);
        auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
        return sendJson(res, 200, {
          ok: true,
          found: hydratedBookings.length > 0 || Boolean(matchedCustomer),
          customer: matchedCustomer,
          bookings: hydratedBookings,
          bookingId: matchedBookingId || (hydratedBookings[0] && hydratedBookings[0].id) || null,
          token
        });
      }

      if (action === 'firebase_login') {
        try {
          const decoded = await auth.verifyFirebaseIdToken(body.idToken);
          const email = normalizeEmail(decoded.email);
          const phone = normalizePhone(decoded.phone_number);

          // Check if Firebase user has admin custom claim or exists in adminUsers
          const isClaimAdmin = Boolean(decoded.admin === true || decoded.role === 'super_admin' || decoded.role === 'admin');
          const matchedAdmins = email
            ? await db.listCollection('adminUsers', a => a.active !== false && String(a.email || '').toLowerCase() === email)
            : [];
          if (isClaimAdmin || matchedAdmins.length > 0) {
            const adm = matchedAdmins[0] || {
              id: decoded.uid,
              email: email || `${decoded.uid}@fixfly.in`,
              name: decoded.name || 'Fixfly Admin',
              role: decoded.role || 'super_admin'
            };
            const token = auth.signSessionToken({
              scope: 'admin',
              adminId: adm.id,
              email: adm.email,
              name: adm.name,
              role: adm.role || 'super_admin'
            });
            auth.setSessionCookie(res, auth.ADMIN_COOKIE_NAME, token, req);
            return sendJson(res, 200, { ok: true, scope: 'admin', admin: adm, token });
          }

          // Otherwise link existing customer or create new Google-authenticated customer profile (1-click Login/Signup)
          const matchedCustomers = await db.listCollection('customers', c => {
            if (c.firebaseUid && c.firebaseUid === decoded.uid) return true;
            if (phone.e164 && c.phoneE164 === phone.e164) return true;
            if (email && c.email && String(c.email).toLowerCase() === email) return true;
            return false;
          });
          let customer = matchedCustomers[0] || null;
          let created = false;
          const nowIso = new Date().toISOString();

          if (customer) {
            const patch = { updatedAt: nowIso };
            if (customer.firebaseUid !== decoded.uid) patch.firebaseUid = decoded.uid;
            if (!customer.email && email) patch.email = email;
            if (!customer.name && decoded.name) patch.name = String(decoded.name).trim();
            if (decoded.picture && customer.photoUrl !== decoded.picture) patch.photoUrl = String(decoded.picture);
            if (!customer.authProvider) patch.authProvider = 'google';
            customer = await db.setDoc('customers', customer.id, patch, true);
          } else {
            const cid = db.newId('cust');
            customer = await db.setDoc('customers', cid, {
              firebaseUid: decoded.uid,
              name: String(decoded.name || (email ? email.split('@')[0] : 'Fixfly Customer')).trim(),
              email: email || '',
              photoUrl: String(decoded.picture || ''),
              phoneDisplay: phone.display || '',
              phoneE164: phone.e164 || '',
              phoneDigits10: phone.digits10 || '',
              address: '',
              authProvider: 'google',
              createdAt: nowIso,
              updatedAt: nowIso
            });
            created = true;
          }

          const token = auth.signSessionToken({ scope: 'customer', customerId: customer.id });
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
          return sendJson(res, 200, { ok: true, scope: 'customer', customer, created, token });
        } catch (err) {
          return sendError(res, 401, err.message || 'Firebase authentication failed.');
        }
      }

      if (action === 'logout') {
        const scope = String(body.scope || 'all').toLowerCase();
        if (scope === 'admin' || scope === 'all') {
          auth.clearSessionCookie(res, auth.ADMIN_COOKIE_NAME, req);
        }
        if (scope === 'customer' || scope === 'all') {
          auth.clearSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, req);
        }
        return sendJson(res, 200, { ok: true });
      }

      return sendError(res, 400, 'Unsupported authentication action.');
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Authentication request failed.');
  }
};
