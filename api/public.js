'use strict';

const crypto = require('crypto');
const db = require('./_lib/db');
const storage = require('./_lib/storage');
const { WARRANTY_OPTIONS, normalizePhone, normalizeEmail, getFirebaseWebConfig } = require('./_lib/config');
const { sendJson, sendError, readJsonBody, parseQuery } = require('./_lib/http');
const { dispatchEmail } = require('./_lib/notifications');
const { reverseGeocodeWithGoogleMaps } = require('./_lib/google-maps');

module.exports = async function handler(req, res) {
  try {
    const q = parseQuery(req);
    const pathname = String(req.url || '').split('?')[0].toLowerCase();
    const routeHint = String(q.__route || '').toLowerCase();

    if (routeHint === 'cloudinary-config' || pathname === '/api/cloudinary-config') {
      if (req.method !== 'GET') return sendError(res, 405, 'Method not allowed.');
      const cfg = storage.getCloudinaryConfig();
      return sendJson(res, 200, {
        ok: true,
        configured: cfg.configured,
        mode: cfg.mode,
        cloudName: cfg.cloudName,
        uploadPreset: cfg.uploadPreset,
        folder: cfg.folder
      });
    }

    if (routeHint === 'cloudinary-sign' || pathname === '/api/cloudinary-sign') {
      if (req.method !== 'POST') return sendError(res, 405, 'Method not allowed.');
      const cfg = storage.getCloudinaryConfig();
      if (!cfg.cloudName || !cfg.apiKey || !cfg.apiSecret) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Signed Cloudinary credentials are not set; using unsigned upload preset.'
        });
      }
      const body = await readJsonBody(req);
      const folder = String((body && body.folder) || cfg.folder || 'fixfly').replace(/[^a-zA-Z0-9/_-]/g, '') || 'fixfly';
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = crypto.createHash('sha1').update(`folder=${folder}&timestamp=${timestamp}${cfg.apiSecret}`).digest('hex');
      return sendJson(res, 200, {
        ok: true,
        cloudName: cfg.cloudName,
        apiKey: cfg.apiKey,
        timestamp,
        folder,
        signature
      });
    }

    if (req.method === 'GET' && String(q.view || '').toLowerCase() === 'reverse_geocode') {
      const result = await reverseGeocodeWithGoogleMaps(q.lat, q.lng);
      return sendJson(res, 200, result, { cacheControl: 'no-store' });
    }

    if (req.method === 'GET') {
      const isFresh = q.fresh === '1' || q.fresh === 'true';
      const listOpts = isFresh ? { fresh: true } : null;
      const [settings, allServices, allProducts, allSoftware] = await Promise.all([
        db.getPublicSettings(),
        db.ensureSeedServices(),
        db.ensureSeedProducts(listOpts),
        db.ensureSeedSoftware(listOpts)
      ]);
      const services = allServices
        .filter(s => s.active !== false)
        .sort((a, b) => Number(a.sortOrder || 999) - Number(b.sortOrder || 999));
      const products = allProducts
        .filter(p => p && p.active !== false)
        .sort((a, b) => {
          const ao = Number(a.sortOrder || 999);
          const bo = Number(b.sortOrder || 999);
          if (ao !== bo) return ao - bo;
          return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
        });
      const software = allSoftware
        .filter(s => s && s.active !== false)
        .sort((a, b) => {
          const ao = Number(a.sortOrder || 999);
          const bo = Number(b.sortOrder || 999);
          if (ao !== bo) return ao - bo;
          return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
        });

      return sendJson(res, 200, {
        ok: true,
        settings,
        services,
        products,
        software,
        warrantyOptions: WARRANTY_OPTIONS,
        firebaseWebConfig: getFirebaseWebConfig()
      }, { cacheControl: isFresh ? 'no-store' : 'public, s-maxage=30, stale-while-revalidate=120' });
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
    return sendError(res, err.statusCode || 500, err.message || 'Public request failed.');
  }
};
