'use strict';

const db = require('./_lib/db');
const { getIntegrationReadiness, FAST2SMS_WHATSAPP_ENDPOINT } = require('./_lib/config');
const { getResolvedNotificationConfig } = require('./_lib/notifications');
const { sendJson, sendError, parseQuery } = require('./_lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendError(res, 405, 'Method not allowed.');
  }
  const q = parseQuery(req);
  if (q.ping === '1' || q.challenge === '1') {
    return sendJson(res, 200, {
      ok: true,
      ping: true,
      service: 'fixfly-platform',
      timestamp: new Date().toISOString()
    });
  }
  const readiness = getIntegrationReadiness();
  const cfg = await getResolvedNotificationConfig();
  if (cfg.resendApiKey || (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass)) {
    readiness.email = {
      status: 'configured',
      provider: cfg.resendApiKey ? 'resend' : 'smtp',
      from: cfg.emailFrom
    };
  }
  if (cfg.fast2smsApiKey) {
    readiness.whatsapp = { status: 'configured', provider: 'fast2sms', endpoint: FAST2SMS_WHATSAPP_ENDPOINT };
    if (cfg.whatsappAdminRecipients) {
      readiness.whatsappAdminAlerts = { status: 'configured', provider: 'fast2sms' };
    }
  }
  const firestoreDiag = q.deep === '1'
    ? await db.verifyFirestoreConnection()
    : db.getFirestoreDiagnostics();
  if (firestoreDiag.active) {
    readiness.firebaseAdmin = { status: 'configured', mode: 'firestore', databaseId: firestoreDiag.databaseId };
  }

  return sendJson(res, 200, {
    ok: true,
    service: 'fixfly-platform',
    nonGstMode: true,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    firestoreActive: db.isFirestoreActive(),
    firestoreError: db.getFirestoreError() || null,
    firestore: firestoreDiag,
    readiness,
    timestamp: new Date().toISOString()
  });
};

