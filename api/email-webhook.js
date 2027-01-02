'use strict';

const crypto = require('crypto');
const db = require('./_lib/db');
const { sendJson, sendError, parseQuery, readRawBody } = require('./_lib/http');
const { getResolvedNotificationConfig } = require('./_lib/notifications');

const SVIX_TOLERANCE_SECONDS = 300; // 5-minute replay window

function isUrlLikeSecret(val) {
  return /^https?:\/\//i.test(String(val || '').trim());
}

function verifySvixSignature(rawBody, headers, signingSecret, nowSec = Math.floor(Date.now() / 1000)) {
  const secretRaw = String(signingSecret || '').trim();
  if (!secretRaw || isUrlLikeSecret(secretRaw)) return { ok: true, skipped: true }; // Skip when unset or accidentally pasted as a URL
  const svixId = String(headers['svix-id'] || headers['webhook-id'] || '').trim();
  const svixTimestamp = String(headers['svix-timestamp'] || headers['webhook-timestamp'] || '').trim();
  const svixSignature = String(headers['svix-signature'] || headers['webhook-signature'] || '').trim();
  if (!svixId || !svixTimestamp || !svixSignature) {
    return { ok: false, reason: 'Missing svix-id, svix-timestamp, or svix-signature header.' };
  }

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > SVIX_TOLERANCE_SECONDS) {
    return { ok: false, reason: 'Webhook timestamp is expired or invalid.' };
  }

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
  const matched = candidates.some(sig => {
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) {
      return false;
    }
  });
  return matched ? { ok: true } : { ok: false, reason: 'Invalid webhook signature.' };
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

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function stripHtmlForSnippet(html, text) {
  const raw = String(text || '').trim() || htmlToPlainText(html);
  return raw.replace(/\s+/g, ' ').trim().slice(0, 180);
}

async function fetchFullResendReceivedEmail(emailId, apiKey) {
  if (!emailId || !apiKey) {
    return { data: null, error: apiKey ? 'Missing email_id' : 'Resend API key is not configured.' };
  }
  try {
    const resp = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });
    const raw = await resp.json().catch(() => null);
    if (!resp.ok) {
      const msg = (raw && (raw.message || raw.error)) || `HTTP ${resp.status}`;
      const hint = (resp.status === 401 || resp.status === 403)
        ? ' (Resend API Key needs Full Access — Sending-only key cannot read incoming email body)'
        : '';
      return { data: null, error: `${msg}${hint}`.slice(0, 300) };
    }
    if (!raw || typeof raw !== 'object') {
      return { data: null, error: 'Empty response from Resend receiving API.' };
    }
    const obj = (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : raw;
    return { data: obj, error: '' };
  } catch (e) {
    return { data: null, error: String((e && e.message) || 'Network error fetching incoming email body.').slice(0, 300) };
  }
}

async function recordWebhookStatus(patch) {
  try {
    await db.setDoc('adminSecrets', 'emailWebhookStatus', Object.assign({
      updatedAt: new Date().toISOString()
    }, patch || {}), true);
    if (typeof db.invalidateCollectionCache === 'function') {
      db.invalidateCollectionCache('adminSecrets', 'emailWebhookStatus');
    }
  } catch (e) {
    // Non-fatal telemetry write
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

    const rawBuf = await readRawBody(req);
    const rawBody = Buffer.isBuffer(rawBuf) ? rawBuf.toString('utf8') : String(rawBuf || '');
    let payload = {};
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch (e) {
      return sendError(res, 400, 'Invalid JSON webhook payload.');
    }

    const cfg = await getResolvedNotificationConfig();
    const now = new Date().toISOString();
    if (cfg.resendWebhookSecret) {
      if (isUrlLikeSecret(cfg.resendWebhookSecret)) {
        console.warn('[Fixfly Email Webhook] Ignoring invalid URL stored in resendWebhookSecret. Paste the whsec_... signing secret from Resend Webhooks.');
      } else {
        const sigCheck = verifySvixSignature(rawBody, req.headers || {}, cfg.resendWebhookSecret);
        if (!sigCheck.ok) {
          await recordWebhookStatus({
            lastWebhookAt: now,
            lastSignatureFailedAt: now,
            lastError: sigCheck.reason || 'Invalid webhook signature.'
          });
          return sendError(res, 401, sigCheck.reason || 'Invalid webhook signature.');
        }
      }
    }

    const q = parseQuery(req);
    const hintType = String(q.type || '').trim().toLowerCase();
    const eventType = String(payload.type || payload.event || '').trim().toLowerCase();
    const data = (payload.data && typeof payload.data === 'object') ? payload.data : payload;

    const isInbound = hintType === 'inbound'
      || eventType === 'email.received'
      || eventType === 'inbound'
      || (!eventType && Boolean(data.from && (data.subject || data.text || data.html)));

    if (isInbound) {
      const emailId = String(data.email_id || data.id || '').trim();
      let fullData = data;
      let detailFetchError = '';
      if (emailId && !data.html && !data.text) {
        const resDetail = await fetchFullResendReceivedEmail(emailId, cfg.resendApiKey);
        if (resDetail.data) {
          fullData = Object.assign({}, data, resDetail.data);
        } else if (resDetail.error) {
          detailFetchError = resDetail.error;
        }
      }

      const fromRaw = Array.isArray(fullData.from) ? fullData.from[0] : (fullData.from || fullData.sender || '');
      const toRaw = Array.isArray(fullData.to) ? fullData.to.join(', ') : String(fullData.to || cfg.emailFrom || 'info@fixfly.in');
      const subject = String(fullData.subject || '(No Subject)').trim();
      const textBody = String(fullData.text || '').trim();
      const htmlBody = String(fullData.html || '').trim();
      const readableFallback = textBody || htmlToPlainText(htmlBody);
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
        messageId: String(fullData.message_id || data.message_id || '').trim(),
        direction: 'inbound',
        folder: 'inbox',
        from: String(fromRaw || ''),
        fromName: extractSenderName(fromRaw),
        fromEmail: extractEmailAddress(fromRaw),
        to: toRaw,
        cc: Array.isArray(fullData.cc) ? fullData.cc.join(', ') : String(fullData.cc || ''),
        replyTo: Array.isArray(fullData.reply_to) ? fullData.reply_to.join(', ') : String(fullData.reply_to || ''),
        subject,
        snippet: stripHtmlForSnippet(htmlBody, textBody) || (detailFetchError ? 'Body could not be fetched — check Resend Full Access API key' : '(No message preview)'),
        text: textBody || readableFallback,
        html: htmlBody,
        attachments,
        detailFetchError,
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

      if (typeof db.invalidateCollectionCache === 'function') {
        db.invalidateCollectionCache('mailMessages');
        db.invalidateCollectionCache('adminNotifications');
      }

      await recordWebhookStatus({
        lastWebhookAt: now,
        lastEventType: eventType || 'email.received',
        lastMode: 'inbound',
        lastInboundAt: now,
        lastInboundFrom: extractEmailAddress(fromRaw),
        lastInboundSubject: subject.slice(0, 120),
        lastDetailError: detailFetchError || '',
        lastError: detailFetchError || ''
      });

      return sendJson(res, 200, {
        ok: true,
        mode: 'inbound',
        mailId: docId,
        mail: saved,
        detailWarning: detailFetchError || null
      });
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
        if (typeof db.invalidateCollectionCache === 'function') {
          db.invalidateCollectionCache('mailMessages');
        }
      }
    }

    await recordWebhookStatus({
      lastWebhookAt: now,
      lastEventType: eventType || 'outbound',
      lastMode: 'outbound',
      lastError: ''
    });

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
