'use strict';

const auth = require('./_lib/auth');
const storage = require('./_lib/storage');
const { sendError, parseQuery } = require('./_lib/http');

module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'GET') {
      return sendError(res, 405, 'Method not allowed.');
    }

    const adminSession = auth.getAdminSession(req);
    const customerSession = auth.getCustomerSession(req);
    if (!adminSession && !customerSession) {
      return sendError(res, 401, 'Authentication required.');
    }

    const q = parseQuery(req);
    const fileId = String(q.id || '').trim();
    if (!fileId) return sendError(res, 400, 'Missing file id.');

    const found = await storage.readPrivateFile(fileId);
    if (!found || !found.meta || !found.buffer) {
      return sendError(res, 404, 'File not found.');
    }

    if (!adminSession) {
      if (!customerSession || found.meta.ownerCustomerId !== customerSession.customerId) {
        return sendError(res, 403, 'Access denied to this private file.');
      }
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', found.meta.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${found.meta.fileName || 'file'}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', found.buffer.length);
    res.end(found.buffer);
  } catch (err) {
    return sendError(res, 500, err.message || 'File download failed.');
  }
};
