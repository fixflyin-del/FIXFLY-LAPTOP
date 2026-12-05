'use strict';

const db = require('./_lib/db');
const { WARRANTY_OPTIONS, normalizePhone, normalizeEmail, getFirebaseWebConfig } = require('./_lib/config');
const { sendJson, sendError, readJsonBody } = require('./_lib/http');
const { dispatchEmail } = require('./_lib/notifications');

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const [settings, allServices] = await Promise.all([
        db.getPublicSettings(),
        db.ensureSeedServices()
      ]);
      const services = allServices
        .filter(s => s.active !== false)
        .sort((a, b) => Number(a.sortOrder || 999) - Number(b.sortOrder || 999));

      return sendJson(res, 200, {
        ok: true,
        settings,
        services,
        warrantyOptions: WARRANTY_OPTIONS,
        firebaseWebConfig: getFirebaseWebConfig()
      });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.action !== 'amc_enquiry') {
        return sendError(res, 400, 'Unsupported public action.');
      }

      const name = String(body.name || '').trim();
      const phone = normalizePhone(body.phone);
      const email = normalizeEmail(body.email);
      const companyName = String(body.companyName || '').trim();
      const city = String(body.city || 'Mumbai').trim();
      const deviceCount = String(body.deviceCount || '1').trim();
      const notes = String(body.notes || '').trim();

      if (!name) return sendError(res, 400, 'Full name is required.');
      if (!phone.e164) return sendError(res, 400, 'Please enter a valid 10-digit mobile or WhatsApp number.');

      const id = db.newId('amc');
      const now = new Date().toISOString();
      const enquiry = await db.setDoc('amcEnquiries', id, {
        name,
        companyName,
        phone: phone.display,
        phoneE164: phone.e164,
        email,
        city,
        deviceCount,
        notes,
        status: 'New',
        adminNotes: '',
        createdAt: now,
        updatedAt: now
      });

      if (process.env.ADMIN_ALERT_EMAILS) {
        await dispatchEmail({
          templateKey: 'amc_enquiry_alert',
          to: process.env.ADMIN_ALERT_EMAILS,
          subject: `[AMC Enquiry] ${name}${companyName ? ' - ' + companyName : ''} (${deviceCount})`,
          text: `New AMC enquiry ${id} from ${name} (${phone.display}, ${email || 'no email'}) in ${city} for ${deviceCount}. Notes: ${notes}`,
          html: `<p>New AMC enquiry <strong>${id}</strong> from <strong>${name}</strong> (${phone.display}) in ${city} for ${deviceCount}.</p><p>${notes}</p>`
        });
      }

      return sendJson(res, 201, { ok: true, enquiry });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'Public request failed.');
  }
};
