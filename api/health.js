'use strict';

const db = require('./_lib/db');
const { getIntegrationReadiness } = require('./_lib/config');
const { sendJson, sendError } = require('./_lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendError(res, 405, 'Method not allowed.');
  }
  return sendJson(res, 200, {
    ok: true,
    service: 'fixfly-platform',
    nonGstMode: true,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    firestoreActive: db.isFirestoreActive(),
    firestoreError: db.getFirestoreError() || null,
    readiness: getIntegrationReadiness(),
    timestamp: new Date().toISOString()
  });
};
