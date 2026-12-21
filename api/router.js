'use strict';

const { parseQuery, sendError, attachCorsContext, handleCorsPreflight } = require('./_lib/http');

const auth = require('./_lib/auth');

async function handleShortTrackRedirect(req, res, q) {
  const rawPathname = String(req.url || '/').split('?')[0];
  const pathMatch = rawPathname.match(/^\/t\/([^/?#]+)/i);
  const rawCode = String(q.code || q.track || q.booking_token || (pathMatch ? decodeURIComponent(pathMatch[1]) : ''))
    .trim()
    .replace(/^\/+|\/+$/g, '');

  if (rawCode) {
    try {
      const { customer } = await auth.redeemCustomerAccessLink(rawCode);
      if (customer) {
        const token = auth.signCustomerSessionToken(customer);
        auth.setSessionCookie(res, auth.CUSTOMER_COOKIE_NAME, token, req);
      }
    } catch (e) {
      // Still redirect cleanly to My Bookings so client-side lookup/fallback can handle it
    }
  }

  const dest = rawCode
    ? `/my-bookings?track=${encodeURIComponent(rawCode)}#my-bookings`
    : '/my-bookings#my-bookings';

  res.statusCode = 302;
  res.setHeader('Location', dest);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.end();
}

async function handleShortVendorTrackRedirect(req, res, q) {
  const rawPathname = String(req.url || '/').split('?')[0];
  const pathMatch = rawPathname.match(/^\/v\/([^/?#]+)/i);
  const rawCode = String(q.code || q.vt || (pathMatch ? decodeURIComponent(pathMatch[1]) : ''))
    .trim()
    .replace(/^\/+|\/+$/g, '');

  let dest = '/vendor?direct=1';
  if (rawCode) {
    try {
      const { engineer, bookingId } = await auth.redeemVendorAccessLink(rawCode);
      if (engineer && bookingId) {
        const token = auth.signVendorSessionToken(engineer, auth.VENDOR_DIRECT_LINK_TTL_MS);
        auth.setSessionCookie(res, auth.VENDOR_COOKIE_NAME, token, req, auth.VENDOR_DIRECT_LINK_TTL_MS);
        dest = `/vendor?task=${encodeURIComponent(bookingId)}&vtok=${encodeURIComponent(token)}&direct=1`;
      }
    } catch (e) {
      dest = '/vendor?direct=1&link_error=invalid';
    }
  }

  res.statusCode = 302;
  res.setHeader('Location', dest);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.end();
}

const HANDLERS = {
  auth: require('./auth'),
  bookings: require('./bookings'),
  invoices: require('./invoices'),
  warranty: require('./warranty'),
  admin: require('./admin'),
  public: require('./public'),
  'cloudinary-config': require('./public'),
  'cloudinary-sign': require('./public'),
  files: require('./files'),
  health: require('./health'),
  'whatsapp-webhook': require('./whatsapp-webhook'),
  'email-webhook': require('./email-webhook'),
  blogs: require('./blogs'),
  vendor: require('./vendor'),
  'service-page': require('./service-page'),
  track: handleShortTrackRedirect,
  'vendor-track': handleShortVendorTrackRedirect
};

module.exports = async function routerHandler(req, res) {
  attachCorsContext(req, res);
  if (req && req.method === 'OPTIONS') {
    return handleCorsPreflight(req, res);
  }

  const q = parseQuery(req);
  let routeKey = String(q.__route || '').trim().toLowerCase();

  if (!routeKey) {
    const pathname = String(req.url || '/').split('?')[0].toLowerCase();
    if (pathname.startsWith('/t/')) routeKey = 'track';
    else if (pathname.startsWith('/v/')) routeKey = 'vendor-track';
    else if (pathname.startsWith('/services/')) routeKey = 'service-page';
    else if (pathname.startsWith('/api/blogs')) routeKey = 'blogs';
    else {
      const m = pathname.match(/^\/api\/([a-z0-9-]+)/);
      if (m) routeKey = m[1];
    }
  }

  const target = HANDLERS[routeKey];
  if (!target) {
    return sendError(res, 404, `Unknown API route: ${routeKey || req.url}`);
  }
  return target(req, res, q);
};
