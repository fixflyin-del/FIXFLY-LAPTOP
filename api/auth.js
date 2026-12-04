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
        return sendJson(res, 200, {
          ok: true,
          authenticated: Boolean(session),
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

          // Otherwise link/sign-in matching customer
          const matchedCustomers = await db.listCollection('customers', c => {
            if (c.firebaseUid && c.firebaseUid === decoded.uid) return true;
            if (phone.e164 && c.phoneE164 === phone.e164) return true;
            if (email && c.email && String(c.email).toLowerCase() === email) return true;
            return false;
          });
          let customer = matchedCustomers[0] || null;
          if (customer && customer.firebaseUid !== decoded.uid) {
            customer = await db.setDoc('customers', customer.id, { firebaseUid: decoded.uid, updatedAt: new Date().toISOString() }, true);
          }
          if (!customer) {
            return sendError(res, 404, 'No Fixfly account matches this Firebase user yet. Create a booking first.');
          }
          const token = auth.signSessionToken({ scope: 'customer', customerId: customer.id });
          auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
          return sendJson(res, 200, { ok: true, scope: 'customer', customer, token });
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
