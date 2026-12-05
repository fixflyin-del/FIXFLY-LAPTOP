'use strict';

const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { normalizePhone, normalizeEmail } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');
const { dispatchEmail, dispatchWhatsApp } = require('./_lib/notifications');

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
      const customer = await db.getDoc('customers', custSession.customerId);
      if (!customer) {
        return sendJson(res, 200, { ok: true, authenticated: false, customer: null });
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

          if (customer.phoneE164) {
            await dispatchWhatsApp({
              customerId: customer.id,
              templateKey: 'access_link',
              toPhoneE164: customer.phoneE164,
              bodyParams: [customer.name || 'Customer', link.url],
              fallbackText: msgText
            });
          }
        }

        return sendJson(res, 200, {
          ok: true,
          message: 'If a matching Fixfly booking exists, a single-use 15-minute verification link has been sent via WhatsApp/Email.'
        });
      }

      if (action === 'redeem_link') {
        try {
          const { customer, bookingId } = await auth.redeemCustomerAccessLink(body.token);
          const token = auth.signSessionToken({
            scope: 'customer',
            customerId: customer.id
          });
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
          return sendJson(res, 200, { ok: true, customer, bookingId, token });
        } catch (err) {
          return sendError(res, 400, err.message || 'Verification link is invalid or expired.');
        }
      }

      if (action === 'track_bookings') {
        const phone = normalizePhone(body.phone);
        const email = normalizeEmail(body.email);
        const bookingCode = String(body.bookingCode || '').trim().toUpperCase();

        if (!phone.e164 && !email) {
          return sendError(res, 400, 'Please enter your WhatsApp number and email address to view your bookings.');
        }

        let matchedCustomer = null;
        let matchedBookingId = null;

        if (bookingCode) {
          const matches = await db.listCollection('bookings', b => {
            if (String(b.bookingCode || '').toUpperCase() !== bookingCode) return false;
            if (phone.e164 && b.customerPhoneE164 === phone.e164) return true;
            if (email && b.customerEmail && String(b.customerEmail).toLowerCase() === email) return true;
            return false;
          });
          if (matches.length > 0) {
            matchedBookingId = matches[0].id;
            matchedCustomer = await db.getDoc('customers', matches[0].customerId);
          }
        } else if (phone.e164 && email) {
          // Match customer by BOTH WhatsApp number + Email (or either when both exist on customer record)
          const customers = await db.listCollection('customers', c => {
            const phoneOk = c.phoneE164 === phone.e164;
            const emailOk = c.email && String(c.email).toLowerCase() === email;
            return phoneOk && emailOk;
          });
          if (customers.length > 0) matchedCustomer = customers[0];
        } else {
          // Single-factor phone OR email lookup if user provided one
          const customers = await db.listCollection('customers', c => {
            if (phone.e164 && c.phoneE164 === phone.e164) return true;
            if (email && c.email && String(c.email).toLowerCase() === email) return true;
            return false;
          });
          if (customers.length > 0) matchedCustomer = customers[0];
        }

        if (!matchedCustomer) {
          return sendJson(res, 200, { ok: true, found: false, customer: null, bookings: [] });
        }

        const token = auth.signSessionToken({
          scope: 'customer',
          customerId: matchedCustomer.id
        });
        auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
        return sendJson(res, 200, {
          ok: true,
          found: true,
          customer: matchedCustomer,
          bookingId: matchedBookingId,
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
    return sendError(res, 500, err.message || 'Authentication request failed.');
  }
};
