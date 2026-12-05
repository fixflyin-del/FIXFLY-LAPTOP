'use strict';

const db = require('./db');
const { formatInr, formatDisplayDate, normalizePhone } = require('./config');

let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (e) {
  nodemailer = null;
}

function buildManualWhatsappUrl(phoneE164, text) {
  const digits = String(phoneE164 || '').replace(/\D+/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text || '')}`;
}

function getWhatsAppTemplateName(eventKey) {
  const map = {
    booking_confirmed: process.env.WHATSAPP_TPL_BOOKING_CONFIRMED || 'fixfly_booking_confirmed',
    booking_rescheduled: process.env.WHATSAPP_TPL_BOOKING_RESCHEDULED || 'fixfly_booking_rescheduled',
    booking_cancelled: process.env.WHATSAPP_TPL_BOOKING_CANCELLED || 'fixfly_booking_cancelled',
    booking_completed: process.env.WHATSAPP_TPL_BOOKING_COMPLETED || 'fixfly_booking_completed',
    warranty_claim_received: process.env.WHATSAPP_TPL_WARRANTY_CLAIM || 'fixfly_warranty_claim_received',
    warranty_claim_status: process.env.WHATSAPP_TPL_WARRANTY_STATUS || 'fixfly_warranty_claim_status',
    payment_update: process.env.WHATSAPP_TPL_PAYMENT_UPDATE || 'fixfly_payment_update',
    access_link: process.env.WHATSAPP_TPL_ACCESS_LINK || 'fixfly_booking_access_link',
    admin_new_booking: process.env.WHATSAPP_TPL_ADMIN_NEW_BOOKING || 'fixfly_admin_new_booking'
  };
  return map[eventKey] || 'fixfly_service_update';
}

async function sendEmailViaProvider({ to, subject, html, text, attachments = [] }) {
  const from = process.env.EMAIL_FROM || 'Fixfly Innovations <info@fixfly.in>';
  const replyTo = process.env.EMAIL_REPLY_TO || 'info@fixfly.in';

  if (process.env.RESEND_API_KEY) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        reply_to: replyTo,
        subject,
        html,
        text,
        attachments: attachments.map(a => ({
          filename: a.filename,
          content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : a.content
        }))
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || data.error || `Resend API error ${resp.status}`);
    return { provider: 'resend', providerMessageId: data.id || '' };
  }

  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && nodemailer) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || 'true') !== 'false',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    const info = await transporter.sendMail({
      from,
      to,
      replyTo,
      subject,
      text,
      html,
      attachments: attachments.map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType || 'application/pdf' }))
    });
    return { provider: 'smtp', providerMessageId: info.messageId || '' };
  }

  return { provider: 'unconfigured', pendingConfig: true };
}

async function sendWhatsAppViaProvider({ toPhoneE164, templateName, bodyParams = [], fallbackText = '' }) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const version = process.env.WHATSAPP_API_VERSION || 'v21.0';
  const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';
  const toDigits = String(toPhoneE164 || '').replace(/\D+/g, '');

  if (!phoneNumberId || !accessToken || !toDigits) {
    return {
      provider: 'whatsapp_cloud_api',
      pendingConfig: true,
      fallbackUrl: buildManualWhatsappUrl(toPhoneE164, fallbackText)
    };
  }

  const endpoint = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;
  const payload = {
    messaging_product: 'whatsapp',
    to: toDigits,
    type: 'template',
    template: {
      name: templateName,
      language: { code: lang },
      components: bodyParams.length > 0
        ? [{ type: 'body', parameters: bodyParams.map(p => ({ type: 'text', text: String(p || '-').slice(0, 200) })) }]
        : []
    }
  };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data.error && data.error.message) || `WhatsApp Cloud API error ${resp.status}`);
  }
  const msgId = data.messages && data.messages[0] ? data.messages[0].id : '';
  return { provider: 'whatsapp_cloud_api', providerMessageId: msgId };
}

async function dispatchEmail({ bookingId = null, customerId = null, templateKey, to, subject, html, text, attachments = [], logId = null }) {
  if (!to) {
    return { status: 'skipped', reason: 'No recipient email address.' };
  }
  const id = logId || db.newId('ntf');
  const existing = logId ? await db.getDoc('notificationLogs', logId) : null;
  const attempts = Number(existing ? existing.attempts : 0) + 1;

  let status = 'pending_config';
  let provider = 'unconfigured';
  let providerMessageId = '';
  let error = '';

  try {
    const res = await sendEmailViaProvider({ to, subject, html, text, attachments });
    provider = res.provider;
    if (res.pendingConfig) {
      status = 'pending_config';
      error = 'Email provider (RESEND_API_KEY or SMTP_HOST/USER/PASS) is not yet configured in Vercel Environment Variables.';
    } else {
      status = 'sent';
      providerMessageId = res.providerMessageId || '';
    }
  } catch (err) {
    status = 'failed';
    error = err.message || 'Email delivery failed.';
  }

  const record = await db.setDoc('notificationLogs', id, {
    channel: 'email',
    provider,
    templateKey,
    recipient: to,
    bookingId,
    customerId,
    subject,
    textPreview: String(text || '').slice(0, 500),
    payload: { to, subject, html, text },
    status,
    attempts,
    providerMessageId,
    error,
    updatedAt: new Date().toISOString(),
    createdAt: existing ? existing.createdAt : new Date().toISOString()
  });

  return record;
}

async function dispatchWhatsApp({ bookingId = null, customerId = null, templateKey, toPhoneE164, bodyParams = [], fallbackText = '', logId = null }) {
  if (!toPhoneE164) {
    return { status: 'skipped', reason: 'No recipient phone number.' };
  }
  const id = logId || db.newId('ntf');
  const existing = logId ? await db.getDoc('notificationLogs', logId) : null;
  const attempts = Number(existing ? existing.attempts : 0) + 1;
  const templateName = getWhatsAppTemplateName(templateKey);
  const fallbackUrl = buildManualWhatsappUrl(toPhoneE164, fallbackText);

  let status = 'pending_config';
  let provider = 'whatsapp_cloud_api';
  let providerMessageId = '';
  let error = '';

  try {
    const res = await sendWhatsAppViaProvider({ toPhoneE164, templateName, bodyParams, fallbackText });
    provider = res.provider;
    if (res.pendingConfig) {
      status = 'pending_config';
      error = 'WhatsApp Cloud API (WHATSAPP_PHONE_NUMBER_ID & WHATSAPP_ACCESS_TOKEN) is not yet configured in Vercel Environment Variables.';
    } else {
      status = 'sent';
      providerMessageId = res.providerMessageId || '';
    }
  } catch (err) {
    status = 'failed';
    error = err.message || 'WhatsApp Cloud API delivery failed.';
  }

  const record = await db.setDoc('notificationLogs', id, {
    channel: 'whatsapp',
    provider,
    templateKey,
    templateName,
    recipient: toPhoneE164,
    bookingId,
    customerId,
    textPreview: String(fallbackText || '').slice(0, 500),
    fallbackUrl,
    payload: { toPhoneE164, templateName, bodyParams, fallbackText },
    status,
    attempts,
    providerMessageId,
    error,
    updatedAt: new Date().toISOString(),
    createdAt: existing ? existing.createdAt : new Date().toISOString()
  });

  return record;
}

async function retryNotificationLog(logId) {
  const existing = await db.getDoc('notificationLogs', logId);
  if (!existing) throw new Error('Notification log not found.');
  if (existing.channel === 'email') {
    const p = existing.payload || {};
    return dispatchEmail({
      logId: existing.id,
      bookingId: existing.bookingId,
      customerId: existing.customerId,
      templateKey: existing.templateKey,
      to: p.to || existing.recipient,
      subject: p.subject || existing.subject || 'Fixfly Service Update',
      html: p.html || `<p>${existing.textPreview || ''}</p>`,
      text: p.text || existing.textPreview || ''
    });
  }
  if (existing.channel === 'whatsapp') {
    const p = existing.payload || {};
    return dispatchWhatsApp({
      logId: existing.id,
      bookingId: existing.bookingId,
      customerId: existing.customerId,
      templateKey: existing.templateKey,
      toPhoneE164: p.toPhoneE164 || existing.recipient,
      bodyParams: p.bodyParams || [],
      fallbackText: p.fallbackText || existing.textPreview || ''
    });
  }
  throw new Error('Unsupported notification channel.');
}

async function notifyBookingEvent(eventKey, { booking, customer, invoice = null, accessUrl = '', extraNote = '', pdfBuffer = null }) {
  const results = { email: null, whatsapp: null, adminEmail: null };
  const code = booking.bookingCode;
  const device = booking.deviceCategory;
  const slot = `${formatDisplayDate(booking.preferredDate)} (${booking.preferredTime || '-'})`;

  const copyMap = {
    booking_confirmed: {
      subject: `Booking Confirmed: ${code} — Fixfly Innovations`,
      text: `Hello ${customer.name}, your Fixfly booking ${code} for ${device} is confirmed for ${slot}. Track status securely: ${accessUrl || 'https://fixfly.in/my-bookings'} | Helpline: 9931354354`,
      params: [customer.name, code, device, slot]
    },
    booking_rescheduled: {
      subject: `Booking Rescheduled: ${code} — Fixfly Innovations`,
      text: `Hello ${customer.name}, your Fixfly booking ${code} has been rescheduled to ${slot}. Reason: ${extraNote || '-'}. View details: ${accessUrl || 'https://fixfly.in/my-bookings'}`,
      params: [customer.name, code, slot, extraNote || 'Schedule updated']
    },
    booking_cancelled: {
      subject: `Booking Cancelled: ${code} — Fixfly Innovations`,
      text: `Hello ${customer.name}, your Fixfly booking ${code} has been cancelled. Reason: ${extraNote || '-'}. Helpline: 9931354354.`,
      params: [customer.name, code, extraNote || 'Cancelled']
    },
    booking_completed: {
      subject: `Service Completed & Standard Invoice ${invoice ? invoice.invoiceNumber : ''} (${code}) — Fixfly`,
      text: `Hello ${customer.name}, your Fixfly repair ${code} is completed. Total: ${invoice ? formatInr(invoice.grandTotal) : '-'}. Paid: ${invoice ? formatInr(invoice.amountPaid) : '-'}. Balance: ${invoice ? formatInr(invoice.balanceDue) : '-'}. View invoice & warranty: ${accessUrl || 'https://fixfly.in/my-bookings'}`,
      params: [customer.name, code, invoice ? invoice.invoiceNumber : code, invoice ? formatInr(invoice.grandTotal) : '-']
    },
    payment_update: {
      subject: `Payment Update for Invoice ${invoice ? invoice.invoiceNumber : ''} — Fixfly Innovations`,
      text: `Hello ${customer.name}, payment update recorded for ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : '-'}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : '-'}.`,
      params: [customer.name, invoice ? invoice.invoiceNumber : code, invoice ? formatInr(invoice.amountPaid) : '-', invoice ? formatInr(invoice.balanceDue) : '-']
    }
  };

  const cfg = copyMap[eventKey] || {
    subject: `Fixfly Service Update: ${code}`,
    text: `Hello ${customer.name}, there is an update on booking ${code}. ${extraNote}`,
    params: [customer.name, code]
  };

  const attachments = (eventKey === 'booking_completed' && pdfBuffer && invoice)
    ? [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
    : [];

  if (customer.email) {
    results.email = await dispatchEmail({
      bookingId: booking.id,
      customerId: customer.id,
      templateKey: eventKey,
      to: customer.email,
      subject: cfg.subject,
      text: cfg.text,
      html: `<div style="font-family:sans-serif;color:#0f172a;line-height:1.6;"><h2 style="color:#072242;">Fixfly Innovations Pvt. Ltd.</h2><p>${cfg.text.replace(/\n/g, '<br>')}</p>${accessUrl ? `<p><a href="${accessUrl}" style="display:inline-block;padding:12px 18px;background:#0879D1;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:700;">View Booking / Task</a></p>` : ''}<p style="font-size:12px;color:#64748b;">Helpline: 9931354354 • Email: info@fixfly.in</p></div>`,
      attachments
    });
  }

  if (customer.phoneE164 && booking.whatsappOptIn !== false) {
    results.whatsapp = await dispatchWhatsApp({
      bookingId: booking.id,
      customerId: customer.id,
      templateKey: eventKey,
      toPhoneE164: customer.phoneE164,
      bodyParams: cfg.params,
      fallbackText: cfg.text
    });
  }

  const adminAlertTo = process.env.ADMIN_ALERT_EMAILS || '';
  if (eventKey === 'booking_confirmed' && adminAlertTo) {
    results.adminEmail = await dispatchEmail({
      bookingId: booking.id,
      customerId: customer.id,
      templateKey: 'admin_new_booking',
      to: adminAlertTo,
      subject: `[Admin Alert] New Booking ${code} — ${customer.name}`,
      text: `New booking ${code} from ${customer.name} (${customer.phoneDisplay}) for ${device}. Slot: ${slot}. Issue: ${booking.issueSummary}`,
      html: `<p>New booking <strong>${code}</strong> from ${customer.name} (${customer.phoneDisplay}) for ${device}. Slot: ${slot}.</p>`
    });
  }

  if (eventKey === 'booking_confirmed') {
    results.adminWhatsApp = await dispatchAdminWhatsAppAlerts({
      bookingId: booking.id,
      customerId: customer.id,
      bodyParams: [code, customer.name, customer.phoneDisplay || customer.phoneE164 || '-', `${device} (${slot})`],
      fallbackText: `[Fixfly Admin Alert] New Booking ${code}: ${customer.name} (${customer.phoneDisplay || customer.phoneE164}) • ${device} • ${slot} • Issue: ${booking.issueSummary}`
    });
  }

  return results;
}

async function dispatchAdminWhatsAppAlerts({ bookingId = null, customerId = null, bodyParams = [], fallbackText = '' }) {
  const rawList = String(process.env.WHATSAPP_ADMIN_RECIPIENTS || '').trim();
  if (!rawList) return [];
  const recipients = rawList
    .split(/[\s,;]+/)
    .map(p => normalizePhone(p).e164)
    .filter(Boolean);
  const unique = Array.from(new Set(recipients));
  const out = [];
  for (const phoneE164 of unique) {
    const rec = await dispatchWhatsApp({
      bookingId,
      customerId,
      templateKey: 'admin_new_booking',
      toPhoneE164: phoneE164,
      bodyParams,
      fallbackText
    });
    out.push(rec);
  }
  return out;
}

async function updateNotificationDeliveryStatus({ providerMessageId, deliveryStatus, timestampIso, error = '' }) {
  if (!providerMessageId) return null;
  const matches = await db.listCollection('notificationLogs', l => l.providerMessageId === providerMessageId);
  if (!matches.length) return null;
  const target = matches[0];
  const patch = {
    deliveryStatus,
    webhookUpdatedAt: timestampIso || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  if (deliveryStatus === 'delivered') patch.deliveredAt = timestampIso || new Date().toISOString();
  if (deliveryStatus === 'read') patch.readAt = timestampIso || new Date().toISOString();
  if (deliveryStatus === 'failed') {
    patch.status = 'failed';
    if (error) patch.error = error;
  }
  return db.setDoc('notificationLogs', target.id, patch, true);
}

module.exports = {
  buildManualWhatsappUrl,
  getWhatsAppTemplateName,
  dispatchEmail,
  dispatchWhatsApp,
  dispatchAdminWhatsAppAlerts,
  retryNotificationLog,
  notifyBookingEvent,
  updateNotificationDeliveryStatus
};
