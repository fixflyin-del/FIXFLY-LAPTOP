'use strict';

const crypto = require('crypto');
const db = require('./_lib/db');
const { sendJson, sendError, parseQuery } = require('./_lib/http');
const { getResolvedNotificationConfig } = require('./_lib/notifications');

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    if (typeof req.rawBody === 'string') return resolve(req.rawBody);
    if (Buffer.isBuffer(req.rawBody)) return resolve(req.rawBody.toString('utf8'));
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return resolve(JSON.stringify(req.body));
    }
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function isUrlLikeSecret(val) {
  return /^https?:\/\//i.test(String(val || '').trim());
}

function verifySvixSignature(rawBody, headers, signingSecret) {
  const secretRaw = String(signingSecret || '').trim();
  if (!secretRaw || isUrlLikeSecret(secretRaw)) return true; // Skip when unset or accidentally pasted as a URL
  const svixId = String(headers['svix-id'] || headers['webhook-id'] || '').trim();
  const svixTimestamp = String(headers['svix-timestamp'] || headers['webhook-timestamp'] || '').trim();
  const svixSignature = String(headers['svix-signature'] || headers['webhook-signature'] || '').trim();
  if (!svixId || !svixTimestamp || !svixSignature) return false;

  const secretPart = secretRaw.startsWith('whsec_') ? secretRaw.slice(6) : secretRaw;
  let keyBuf;
  try {
    keyBuf = Buffer.from(secretPart, 'base64');
    if (!keyBuf.length) keyBuf = Buffer.from(secretRaw, 'utf8');
  } catch (e) {
    keyBuf = Buffer.from(secretRaw, 'utf8');
  }
  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', keyBuf).update(signedContent).digest('base64');
  const candidates = svixSignature.split(/\s+/).map(part => part.replace(/^v\d+,/, '').trim()).filter(Boolean);
  return candidates.some(sig => {
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) {
      return false;
    }
  });
}

function extractEmailAddress(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
}

function extractSenderName(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^"?([^"<]+)"?\s*<[^>]+>/);
  if (m && m[1].trim()) return m[1].trim();
  const addr = extractEmailAddress(s);
  return addr.split('@')[0] || 'Unknown Sender';
}

function stripHtmlForSnippet(html, text) {
  const raw = String(text || '').trim() || String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 180);
}

async function fetchFullResendReceivedEmail(emailId, apiKey) {
  if (!emailId || !apiKey) return null;
  try {
    const resp = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });
    if (!resp.ok) return null;
    const raw = await resp.json().catch(() => null);
    if (!raw || typeof raw !== 'object') return null;
    return (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : raw;
  } catch (e) {
    return null;
  }
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const q = parseQuery(req);
      return sendJson(res, 200, {
        ok: true,
        service: 'fixfly-email-webhook',
        mode: String(q.type || 'both'),
        timestamp: new Date().toISOString()
      });
    }

    if (req.method !== 'POST') {
      return sendError(res, 405, 'Method not allowed.');
    }

    const rawBody = await readRawBody(req);
    let payload = {};
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch (e) {
      return sendError(res, 400, 'Invalid JSON webhook payload.');
    }

    const cfg = await getResolvedNotificationConfig();
    if (cfg.resendWebhookSecret) {
      if (isUrlLikeSecret(cfg.resendWebhookSecret)) {
        console.warn('[Fixfly Email Webhook] Ignoring invalid URL stored in resendWebhookSecret. Paste the whsec_... signing secret from Resend Webhooks.');
      } else {
        const valid = verifySvixSignature(rawBody, req.headers || {}, cfg.resendWebhookSecret);
        if (!valid) {
          return sendError(res, 401, 'Invalid webhook signature.');
        }
      }
    }

    const q = parseQuery(req);
    const hintType = String(q.type || '').trim().toLowerCase();
    const eventType = String(payload.type || payload.event || '').trim().toLowerCase();
    const data = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
    const now = new Date().toISOString();

    const isInbound = hintType === 'inbound'
      || eventType === 'email.received'
      || eventType === 'inbound'
      || (!eventType && Boolean(data.from && (data.subject || data.text || data.html)));

    if (isInbound) {
      const emailId = String(data.email_id || data.id || '').trim();
      let fullData = data;
      if (emailId && !data.html && !data.text && cfg.resendApiKey) {
        const fetched = await fetchFullResendReceivedEmail(emailId, cfg.resendApiKey);
        if (fetched) fullData = Object.assign({}, data, fetched);
      }

      const fromRaw = Array.isArray(fullData.from) ? fullData.from[0] : (fullData.from || fullData.sender || '');
      const toRaw = Array.isArray(fullData.to) ? fullData.to.join(', ') : String(fullData.to || cfg.emailFrom || 'info@fixfly.in');
      const subject = String(fullData.subject || '(No Subject)').trim();
      const textBody = String(fullData.text || '').trim();
      const htmlBody = String(fullData.html || '').trim();
      const attachments = Array.isArray(fullData.attachments)
        ? fullData.attachments.map(a => ({
            filename: String(a.filename || a.name || 'attachment'),
            contentType: String(a.content_type || a.contentType || 'application/octet-stream'),
            size: Number(a.size || 0) || 0,
            id: String(a.id || '')
          }))
        : [];

      const docId = emailId ? `in_${emailId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)}` : db.newId('mail');
      const saved = await db.setDoc('mailMessages', docId, {
        id: docId,
        providerMessageId: emailId,
        direction: 'inbound',
        folder: 'inbox',
        from: String(fromRaw || ''),
        fromName: extractSenderName(fromRaw),
        fromEmail: extractEmailAddress(fromRaw),
        to: toRaw,
        cc: Array.isArray(fullData.cc) ? fullData.cc.join(', ') : String(fullData.cc || ''),
        subject,
        snippet: stripHtmlForSnippet(htmlBody, textBody) || '(No message preview)',
        text: textBody,
        html: htmlBody,
        attachments,
        read: false,
        starred: false,
        deliveryStatus: 'received',
        threadKey: subject.replace(/^(re|fwd?):\s*/i, '').trim().toLowerCase() || docId,
        receivedAt: String(fullData.created_at || now),
        createdAt: String(fullData.created_at || now),
        updatedAt: now
      }, true);

      await db.setDoc('adminNotifications', db.newId('an'), {
        type: 'incoming_email',
        title: `New Email: ${subject.slice(0, 60)}`,
        message: `From ${extractSenderName(fromRaw)} (${extractEmailAddress(fromRaw)})`,
        mailId: docId,
        read: false,
        createdAt: now
      }, true);

      return sendJson(res, 200, { ok: true, mode: 'inbound', mailId: docId, mail: saved });
    }

    // Outbound delivery webhook events (email.sent, email.delivered, email.opened, email.bounced, email.complained, email.delivery_delayed)
    const providerId = String(data.email_id || data.id || '').trim();
    const statusMap = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.opened': 'opened',
      'email.clicked': 'clicked',
      'email.bounced': 'bounced',
      'email.complained': 'complained',
      'email.delivery_delayed': 'delayed'
    };
    const nextStatus = statusMap[eventType] || (eventType.replace(/^email\./, '') || 'updated');

    let matchedId = '';
    if (providerId) {
      const all = await db.listCollection('mailMessages', m => m && m.providerMessageId === providerId);
      if (all.length > 0) {
        const msg = all[0];
        matchedId = msg.id;
        await db.setDoc('mailMessages', msg.id, {
          deliveryStatus: nextStatus,
          lastWebhookEvent: eventType || 'outbound',
          lastWebhookAt: now,
          updatedAt: now
        }, true);
      }
    }

    return sendJson(res, 200, {
      ok: true,
      mode: 'outbound',
      event: eventType || 'outbound',
      providerMessageId: providerId,
      deliveryStatus: nextStatus,
      matchedMailId: matchedId || null
    });
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Email webhook processing failed.');
  }
};
