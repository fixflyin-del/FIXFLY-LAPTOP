'use strict';

const { parseQuery, sendError } = require('./_lib/http');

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
  blogs: require('./blogs')
};

module.exports = async function routerHandler(req, res) {
  const q = parseQuery(req);
  let routeKey = String(q.__route || '').trim().toLowerCase();

  if (!routeKey) {
    const pathname = String(req.url || '/').split('?')[0].toLowerCase();
    if (pathname.startsWith('/api/blogs')) routeKey = 'blogs';
    else {
      const m = pathname.match(/^\/api\/([a-z0-9-]+)/);
      if (m) routeKey = m[1];
    }
  }

  const target = HANDLERS[routeKey];
  if (!target) {
    return sendError(res, 404, `Unknown API route: ${routeKey || req.url}`);
  }
  return target(req, res);
};
