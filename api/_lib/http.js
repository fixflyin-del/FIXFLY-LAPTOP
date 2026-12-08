'use strict';

function setCommonHeaders(res, cacheControl = null) {
  const cc = cacheControl || 'no-cache, no-store, must-revalidate';
  res.setHeader('Cache-Control', cc);
  if (cacheControl && String(cacheControl).startsWith('public')) {
    res.setHeader('CDN-Cache-Control', cc);
    res.setHeader('Vercel-CDN-Cache-Control', cc);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', 'https://appassets.androidplatform.net');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Fixfly-Admin, X-Idempotency-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
}

function sendJson(res, statusCode, payload, options = null) {
  setCommonHeaders(res, options && options.cacheControl ? options.cacheControl : null);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendError(res, statusCode, message, details = null) {
  let msg = 'Request failed';
  if (typeof message === 'string' && message.trim()) {
    msg = message.trim();
  } else if (message && typeof message === 'object') {
    msg = String(message.message || message.error || message.code || 'Request failed');
  } else if (message) {
    msg = String(message);
  }
  const body = { ok: false, error: msg };
  if (details) body.details = details;
  return sendJson(res, statusCode, body);
}

function parseQuery(req) {
  const out = {};
  try {
    const u = new URL((req && req.url) || '/', 'http://localhost');
    for (const [k, v] of u.searchParams.entries()) {
      out[k] = v;
    }
  } catch (e) {}
  if (req && req.query && typeof req.query === 'object') {
    for (const [k, v] of Object.entries(req.query)) {
      if (v !== undefined && v !== null) {
        out[k] = Array.isArray(v) ? v[0] : String(v);
      }
    }
  }
  return out;
}

async function readJsonBody(req, maxBytes = 14 * 1024 * 1024) {
  if (req && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (req && typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  if (req && Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (req && Buffer.isBuffer(req.body)) return req.body;
  if (req && typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req && req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body), 'utf8');
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function getIdempotencyKey(req, body) {
  const h = req && req.headers && (req.headers['x-idempotency-key'] || req.headers['idempotency-key']);
  if (h && String(h).trim()) return String(h).trim();
  if (body && body.idempotencyKey && String(body.idempotencyKey).trim()) return String(body.idempotencyKey).trim();
  return null;
}

module.exports = {
  setCommonHeaders,
  sendJson,
  sendError,
  parseQuery,
  readJsonBody,
  readRawBody,
  getIdempotencyKey
};
