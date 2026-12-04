'use strict';

const crypto = require('crypto');
const db = require('./_lib/db');
const { normalizePhone } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readRawBody } = require('./_lib/http');
const { updateNotificationDeliveryStatus } = require('./_lib/notifications');

function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyMetaSignature(rawBodyBuf, signatureHeader, appSecret) {
  if (!appSecret) return { verified: false, reason: 'WHATSAPP_APP_SECRET is not configured on server.' };
  const sig = String(signatureHeader || '').trim();
  if (!sig.startsWith('sha256=')) return { verified: false, reason: 'Missing or malformed X-Hub-Signature-256 header.' };
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBodyBuf).digest('hex');
  const ok = safeEqualString(sig.toLowerCase(), expected.toLowerCase());
  return { verified: ok, reason: ok ? '' : 'Invalid webhook signature.' };
}

module.exports = async function handler(req, res) {
  try {
    // 1. Meta Webhook Verification Handshake (GET)
    if (req.method === 'GET') {
      const q = parseQuery(req);
      const mode = String(q['hub.mode'] || '');
      const token = String(q['hub.verify_token'] || '');
      const challenge = String(q['hub.challenge'] || '');
      const expectedToken = String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '');

      if (!expectedToken) {
        return sendError(res, 503, 'WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured in server environment variables.');
      }
      if (mode === 'subscribe' && safeEqualString(token, expectedToken)) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(challenge);
        return;
      }
      return sendError(res, 403, 'WhatsApp webhook verification failed.');
    }

    // 2. Meta Webhook Event Delivery (POST: delivery receipts + incoming customer messages)
    if (req.method === 'POST') {
      const rawBuf = await readRawBody(req);
      const appSecret = String(process.env.WHATSAPP_APP_SECRET || '');
      const sigHeader = req.headers && (req.headers['x-hub-signature-256'] || req.headers['X-Hub-Signature-256']);

      if (appSecret) {
        const sigCheck = verifyMetaSignature(rawBuf, sigHeader, appSecret);
        if (!sigCheck.verified) {
          return sendError(res, 401, sigCheck.reason || 'Invalid WhatsApp webhook signature.');
        }
      } else if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
        return sendError(res, 503, 'WHATSAPP_APP_SECRET must be configured in production to accept webhook deliveries.');
      }

      let payload;
      try {
        payload = rawBuf.length ? JSON.parse(rawBuf.toString('utf8')) : {};
      } catch (e) {
        return sendError(res, 400, 'Invalid JSON webhook payload.');
      }

      const entries = Array.isArray(payload.entry) ? payload.entry : [];
      let statusesProcessed = 0;
      let messagesStored = 0;

      for (const entry of entries) {
        const changes = Array.isArray(entry.changes) ? entry.changes : [];
        for (const change of changes) {
          const val = (change && change.value) || {};

          // A. Delivery Status Receipts (sent, delivered, read, failed)
          const statuses = Array.isArray(val.statuses) ? val.statuses : [];
          for (const st of statuses) {
            const msgId = String(st.id || '').trim();
            const statusVal = String(st.status || '').trim().toLowerCase();
            if (!msgId || !statusVal) continue;
            const tsIso = st.timestamp
              ? new Date(Number(st.timestamp) * 1000).toISOString()
              : new Date().toISOString();
            const errMsg = Array.isArray(st.errors) && st.errors.length
              ? st.errors.map(e => `${e.code || ''} ${e.title || e.message || ''}`.trim()).join('; ')
              : '';
            const updated = await updateNotificationDeliveryStatus({
              providerMessageId: msgId,
              deliveryStatus: statusVal,
              timestampIso: tsIso,
              error: errMsg
            });
            if (updated) statusesProcessed++;
          }

          // B. Incoming Customer WhatsApp Messages
          const messages = Array.isArray(val.messages) ? val.messages : [];
          const contacts = Array.isArray(val.contacts) ? val.contacts : [];
          for (const msg of messages) {
            const waMessageId = String(msg.id || db.newId('wam')).trim();
            const fromNorm = normalizePhone(msg.from);
            const matchedContact = contacts.find(c => normalizePhone(c.wa_id).e164 === fromNorm.e164);
            const senderName = (matchedContact && matchedContact.profile && matchedContact.profile.name) || '';

            let customerId = null;
            if (fromNorm.e164) {
              const foundCust = await db.listCollection('customers', c => c.phoneE164 === fromNorm.e164);
              if (foundCust.length > 0) customerId = foundCust[0].id;
            }

            const msgType = String(msg.type || 'text');
            let bodyText = '';
            if (msgType === 'text' && msg.text) bodyText = String(msg.text.body || '');
            else if (msgType === 'button' && msg.button) bodyText = String(msg.button.text || msg.button.payload || '');
            else if (msgType === 'interactive' && msg.interactive) {
              const r = msg.interactive.button_reply || msg.interactive.list_reply || {};
              bodyText = String(r.title || r.id || '');
            } else if (msg[msgType] && msg[msgType].caption) {
              bodyText = String(msg[msgType].caption);
            } else {
              bodyText = `[${msgType} attachment]`;
            }

            const tsIso = msg.timestamp
              ? new Date(Number(msg.timestamp) * 1000).toISOString()
              : new Date().toISOString();

            await db.setDoc('whatsappMessages', waMessageId, {
              waMessageId,
              direction: 'inbound',
              fromE164: fromNorm.e164 || String(msg.from || ''),
              fromDisplay: fromNorm.display || String(msg.from || ''),
              senderName,
              customerId,
              type: msgType,
              body: bodyText.slice(0, 2000),
              receivedAt: tsIso,
              createdAt: new Date().toISOString()
            }, true);
            messagesStored++;
          }
        }
      }

      return sendJson(res, 200, {
        ok: true,
        statusesProcessed,
        messagesStored
      });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, 500, err.message || 'WhatsApp webhook processing failed.');
  }
};
