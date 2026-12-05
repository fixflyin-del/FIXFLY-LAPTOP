'use strict';

const db = require('./db');
const { formatInr, formatDisplayDate, normalizePhone, normalizeEmail } = require('./config');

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

async function getResolvedNotificationConfig() {
  const saved = await db.getIntegrationSecrets();
  const resendApiKey = String(process.env.RESEND_API_KEY || saved.resendApiKey || '').trim();
  const smtpHost = String(process.env.SMTP_HOST || saved.smtpHost || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || saved.smtpPort || 465);
  const smtpSecure = String(process.env.SMTP_SECURE || (saved.smtpSecure != null ? String(saved.smtpSecure) : (smtpPort === 465 ? 'true' : 'false'))) !== 'false';
  const smtpUser = String(process.env.SMTP_USER || saved.smtpUser || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || saved.smtpPass || '').trim();
  const emailFrom = String(process.env.EMAIL_FROM || saved.emailFrom || (smtpUser ? `Fixfly Innovations <${smtpUser}>` : 'Fixfly Innovations <info@fixfly.in>')).trim();
  const emailReplyTo = String(process.env.EMAIL_REPLY_TO || saved.emailReplyTo || 'info@fixfly.in').trim();

  const whatsappPhoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || saved.whatsappPhoneNumberId || '').trim();
  const whatsappAccessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || saved.whatsappAccessToken || '').trim();
  const whatsappApiVersion = String(process.env.WHATSAPP_API_VERSION || saved.whatsappApiVersion || 'v21.0').trim();
  const whatsappTemplateLang = String(process.env.WHATSAPP_TEMPLATE_LANG || saved.whatsappTemplateLang || 'en').trim();
  const whatsappAdminRecipients = String(process.env.WHATSAPP_ADMIN_RECIPIENTS || saved.whatsappAdminRecipients || '').trim();
  const adminAlertEmails = String(process.env.ADMIN_ALERT_EMAILS || saved.adminAlertEmails || '').trim();

  return {
    resendApiKey,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    emailFrom,
    emailReplyTo,
    whatsappPhoneNumberId,
    whatsappAccessToken,
    whatsappApiVersion,
    whatsappTemplateLang,
    whatsappAdminRecipients,
    adminAlertEmails
  };
}

async function sendEmailViaProvider({ to, subject, html, text, attachments = [] }) {
  const cfg = await getResolvedNotificationConfig();
  const from = cfg.emailFrom;
  const replyTo = cfg.emailReplyTo;

  if (cfg.resendApiKey) {
    const resendPayload = {
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      text
    };
    if (replyTo) resendPayload.reply_to = replyTo;
    if (Array.isArray(attachments) && attachments.length > 0) {
      resendPayload.attachments = attachments.map(a => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : a.content
      }));
    }
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(resendPayload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.message || data.error || `Resend API error ${resp.status}`);
    return { provider: 'resend', providerMessageId: data.id || '' };
  }

  if (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass && nodemailer) {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass }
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
  const cfg = await getResolvedNotificationConfig();
  const phoneNumberId = cfg.whatsappPhoneNumberId;
  const accessToken = cfg.whatsappAccessToken;
  const version = cfg.whatsappApiVersion;
  const lang = cfg.whatsappTemplateLang;
  const toDigits = String(toPhoneE164 || '').replace(/\D+/g, '');

  if (!phoneNumberId || !accessToken || !toDigits) {
    return {
      provider: 'whatsapp_cloud_api',
      pendingConfig: true,
      fallbackUrl: buildManualWhatsappUrl(toPhoneE164, fallbackText)
    };
  }

  const endpoint = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;
  const templatePayload = {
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

  let resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(templatePayload)
  });
  let data = await resp.json().catch(() => ({}));

  // If custom Meta template isn't approved yet, automatically retry as a direct text message with preview_url link
  if (!resp.ok && fallbackText) {
    const textResp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'text',
        text: { preview_url: true, body: String(fallbackText).slice(0, 4000) }
      })
    });
    const textData = await textResp.json().catch(() => ({}));
    if (textResp.ok) {
      const msgId = textData.messages && textData.messages[0] ? textData.messages[0].id : '';
      return { provider: 'whatsapp_cloud_api', providerMessageId: msgId };
    }
  }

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

function escapeHtml(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildBrandedEmailHtml({ heading, customerName, code, deviceLabel, issueSummary, slotLabel, statusLabel, engineerName = '', bodyText, trackingUrl, ctaLabel }) {
  const safeUrl = trackingUrl || 'https://fixfly.in/my-bookings';
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:20px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="background:#10243E;padding:22px 26px;color:#ffffff;">
      <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#36BDF5;font-weight:700;">Fixfly Innovations Pvt. Ltd.</div>
      <h2 style="margin:6px 0 0;font-size:20px;font-weight:800;">${escapeHtml(heading)}</h2>
    </div>
    <div style="padding:24px 26px;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 14px;">Hello <strong>${escapeHtml(customerName || 'Customer')}</strong>,</p>
      <p style="margin:0 0 18px;color:#334155;">${escapeHtml(bodyText)}</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;padding:16px;margin-bottom:20px;font-size:13px;">
        <div style="margin-bottom:6px;"><span style="color:#64748b;">Booking ID:</span> <strong style="color:#10243E;font-family:monospace;">${escapeHtml(code)}</strong></div>
        <div style="margin-bottom:6px;"><span style="color:#64748b;">Device / Model:</span> <strong>${escapeHtml(deviceLabel || 'Computer / Laptop')}</strong></div>
        <div style="margin-bottom:6px;"><span style="color:#64748b;">Issue:</span> ${escapeHtml(issueSummary || 'Service Request')}</div>
        <div style="margin-bottom:6px;"><span style="color:#64748b;">Schedule:</span> ${escapeHtml(slotLabel || 'Flexible / Earliest Available')}</div>
        ${engineerName ? `<div style="margin-bottom:6px;"><span style="color:#64748b;">Assigned Engineer:</span> <strong style="color:#0f172a;">${escapeHtml(engineerName)}</strong></div>` : ''}
        <div><span style="color:#64748b;">Status:</span> <strong style="color:#0879D1;">${escapeHtml(statusLabel || 'Confirmed')}</strong></div>
      </div>
      <div style="text-align:center;margin:22px 0;">
        <a href="${escapeHtml(safeUrl)}" style="display:inline-block;background:#0879D1;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 26px;border-radius:12px;">
          ${escapeHtml(ctaLabel || 'View Booking Details & Live Status →')}
        </a>
      </div>
      <p style="margin:14px 0 0;font-size:12px;color:#64748b;">Or open directly: <a href="${escapeHtml(safeUrl)}" style="color:#0879D1;">${escapeHtml(safeUrl)}</a></p>
    </div>
    <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;font-size:12px;color:#64748b;">
      Fixfly Helpline: <strong>9931354354</strong> • Email: <strong>info@fixfly.in</strong> • We Fix – You Fly
    </div>
  </div>
</body>
</html>`;
}

async function notifyBookingEvent(eventKey, { booking, customer, invoice = null, accessUrl = '', extraNote = '', pdfBuffer = null }) {
  const results = {
    email: { channel: 'email', status: 'skipped', reason: 'No email address provided.' },
    whatsapp: { channel: 'whatsapp', status: 'skipped', reason: 'No WhatsApp number provided.' },
    adminEmail: null,
    adminWhatsApp: []
  };
  const code = booking.bookingCode;
  const deviceLabel = booking.deviceModel
    ? (booking.deviceCategory && booking.deviceCategory !== 'General Device'
        ? `${booking.deviceCategory} — ${booking.deviceModel}`
        : booking.deviceModel)
    : (booking.deviceCategory || 'Computer / Device');
  const issueText = booking.issueSummary || 'General service / inspection';
  const slot = booking.preferredDate
    ? `${formatDisplayDate(booking.preferredDate)}${booking.preferredTime ? ' (' + booking.preferredTime + ')' : ''}`
    : (booking.preferredDateLabel || 'Flexible / Earliest Available');
  const trackingUrl = accessUrl || 'https://fixfly.in/my-bookings';
  const custName = (customer && customer.name) || booking.customerName || 'Customer';

  const engLabel = booking.assignedEngineerName
    ? `${booking.assignedEngineerName}${booking.assignedEngineerPhoneShared ? ' (' + booking.assignedEngineerPhoneShared + ')' : ''}`
    : '';
  const statusNow = booking.status || 'Confirmed';

  const copyMap = {
    booking_confirmed: {
      heading: `Booking Registered (${code})`,
      subject: `Fixfly Booking ${code} — ${deviceLabel}`,
      bodyText: `Your Fixfly doorstep service task has been registered. You can track live status and view full booking details anytime using the button below.`,
      text: `Hello ${custName}, your Fixfly booking ${code} is registered.\nDevice: ${deviceLabel}\nIssue: ${issueText}\nSchedule: ${slot}\nView Booking Details & Live Status: ${trackingUrl}\nHelpline: 9931354354`,
      ctaLabel: 'View Booking Details & Status →',
      params: [custName, code, `${deviceLabel} | ${issueText}`.slice(0, 180), trackingUrl]
    },
    booking_status_updated: {
      heading: `Booking Status Updated: ${statusNow} (${code})`,
      subject: `Booking ${code} Status: ${statusNow} — Fixfly Innovations`,
      bodyText: `Your Fixfly service booking ${code} status is now "${statusNow}".${engLabel ? ' Assigned Engineer: ' + engLabel + '.' : ''}${extraNote ? ' ' + extraNote : ''} You can track live updates anytime below.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) status is now ${statusNow}.${engLabel ? ' Engineer: ' + engLabel + '.' : ''} View live status: ${trackingUrl}`,
      ctaLabel: 'View Live Booking Status →',
      params: [custName, code, statusNow, trackingUrl]
    },
    engineer_assigned: {
      heading: `Engineer Assigned (${code})`,
      subject: `Engineer Assigned for Booking ${code} — Fixfly Innovations`,
      bodyText: `${engLabel ? `Fixfly engineer ${engLabel} has been assigned to your doorstep booking ${code}.` : `Your Fixfly booking ${code} has been updated.`}${extraNote ? ' ' + extraNote : ''} View live booking details below.`,
      text: `Hello ${custName}, engineer ${engLabel || 'Fixfly Technician'} has been assigned to your Fixfly booking ${code} (${deviceLabel}). Status: ${statusNow}. View details: ${trackingUrl}`,
      ctaLabel: 'View Engineer & Booking Details →',
      params: [custName, code, engLabel || 'Fixfly Engineer', trackingUrl]
    },
    booking_rescheduled: {
      heading: `Booking Rescheduled (${code})`,
      subject: `Booking Rescheduled: ${code} — Fixfly Innovations`,
      bodyText: `Your Fixfly booking ${code} has been rescheduled to ${slot}. Reason: ${extraNote || 'Schedule updated'}.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) has been rescheduled to ${slot}. Reason: ${extraNote || '-'}. View details: ${trackingUrl}`,
      ctaLabel: 'View Updated Schedule →',
      params: [custName, code, slot, extraNote || 'Schedule updated']
    },
    booking_cancelled: {
      heading: `Booking Cancelled (${code})`,
      subject: `Booking Cancelled: ${code} — Fixfly Innovations`,
      bodyText: `Your Fixfly booking ${code} has been cancelled. Reason: ${extraNote || 'Cancelled'}.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) has been cancelled. Reason: ${extraNote || '-'}. View details: ${trackingUrl} | Helpline: 9931354354.`,
      ctaLabel: 'View Booking History →',
      params: [custName, code, extraNote || 'Cancelled']
    },
    booking_completed: {
      heading: `Service Completed & Invoice Ready (${code})`,
      subject: `Service Completed${invoice ? ` & Standard Invoice ${invoice.invoiceNumber}` : ''} (${code}) — Fixfly`,
      bodyText: invoice
        ? `Your Fixfly repair ${code} is completed. Total: ${formatInr(invoice.grandTotal)}, Paid: ${formatInr(invoice.amountPaid)}, Balance: ${formatInr(invoice.balanceDue)}.`
        : `Your Fixfly repair ${code} has been marked Completed. View details and warranty anytime using the button below.`,
      text: invoice
        ? `Hello ${custName}, your Fixfly repair ${code} (${deviceLabel}) is completed. Total: ${formatInr(invoice.grandTotal)}. Paid: ${formatInr(invoice.amountPaid)}. Balance: ${formatInr(invoice.balanceDue)}. View invoice & warranty: ${trackingUrl}`
        : `Hello ${custName}, your Fixfly repair ${code} (${deviceLabel}) is completed. View details: ${trackingUrl}`,
      ctaLabel: 'View Invoice & Warranty →',
      params: [custName, code, invoice ? invoice.invoiceNumber : code, invoice ? formatInr(invoice.grandTotal) : 'Completed']
    },
    payment_update: {
      heading: `Payment Update (${code})`,
      subject: `Payment Update for Invoice ${invoice ? invoice.invoiceNumber : ''} — Fixfly Innovations`,
      bodyText: `Payment update recorded for booking ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : '-'}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : '-'}.`,
      text: `Hello ${custName}, payment update recorded for ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : '-'}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : '-'}. View details: ${trackingUrl}`,
      ctaLabel: 'View Invoice & Receipt →',
      params: [custName, invoice ? invoice.invoiceNumber : code, invoice ? formatInr(invoice.amountPaid) : '-', invoice ? formatInr(invoice.balanceDue) : '-']
    }
  };

  const cfg = copyMap[eventKey] || {
    heading: `Fixfly Service Update (${code})`,
    subject: `Fixfly Service Update: ${code}`,
    bodyText: `There is an update on your booking ${code}. ${extraNote || ''}`.trim(),
    text: `Hello ${custName}, there is an update on booking ${code}. ${extraNote || ''} View status: ${trackingUrl}`,
    ctaLabel: 'View Booking Status →',
    params: [custName, code]
  };

  const attachments = (eventKey === 'booking_completed' && pdfBuffer && invoice)
    ? [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
    : [];

  const recipientEmail = normalizeEmail((customer && customer.email) || (booking && booking.customerEmail) || '');
  const recipientPhoneE164 = (customer && customer.phoneE164)
    || (booking && booking.customerPhoneE164)
    || normalizePhone((customer && customer.phoneDisplay) || (booking && booking.customerPhone) || '').e164
    || '';

  if (recipientEmail) {
    results.email = await dispatchEmail({
      bookingId: booking.id,
      customerId: (customer && customer.id) || booking.customerId || null,
      templateKey: eventKey,
      to: recipientEmail,
      subject: cfg.subject,
      text: cfg.text,
      html: buildBrandedEmailHtml({
        heading: cfg.heading,
        customerName: custName,
        code,
        deviceLabel,
        issueSummary: issueText,
        slotLabel: slot,
        statusLabel: statusNow,
        engineerName: engLabel,
        bodyText: cfg.bodyText,
        trackingUrl,
        ctaLabel: cfg.ctaLabel
      }),
      attachments
    });
  }

  if (recipientPhoneE164 && booking.whatsappOptIn !== false) {
    results.whatsapp = await dispatchWhatsApp({
      bookingId: booking.id,
      customerId: (customer && customer.id) || booking.customerId || null,
      templateKey: eventKey,
      toPhoneE164: recipientPhoneE164,
      bodyParams: cfg.params,
      fallbackText: cfg.text
    });
  }

  const resolvedNotifCfg = await getResolvedNotificationConfig();
  const adminAlertTo = resolvedNotifCfg.adminAlertEmails;
  if (eventKey === 'booking_confirmed' && adminAlertTo) {
    results.adminEmail = await dispatchEmail({
      bookingId: booking.id,
      customerId: customer.id,
      templateKey: 'admin_new_booking',
      to: adminAlertTo,
      subject: `[Admin Alert] New Booking ${code} — ${custName}`,
      text: `New booking ${code} from ${custName} (${customer.phoneDisplay || 'No phone'}) for ${deviceLabel}. Slot: ${slot}. Issue: ${issueText}`,
      html: `<p>New booking <strong>${escapeHtml(code)}</strong> from ${escapeHtml(custName)} (${escapeHtml(customer.phoneDisplay || 'No phone')}) for ${escapeHtml(deviceLabel)}. Slot: ${escapeHtml(slot)}.</p>`
    });
  }

  if (eventKey === 'booking_confirmed') {
    results.adminWhatsApp = await dispatchAdminWhatsAppAlerts({
      bookingId: booking.id,
      customerId: customer.id,
      bodyParams: [code, custName, customer.phoneDisplay || customer.phoneE164 || '-', `${deviceLabel} (${slot})`],
      fallbackText: `[Fixfly Admin Alert] New Booking ${code}: ${custName} (${customer.phoneDisplay || customer.phoneE164 || 'No phone'}) • ${deviceLabel} • ${slot} • Issue: ${issueText}`
    });
  }

  return results;
}

async function dispatchAdminWhatsAppAlerts({ bookingId = null, customerId = null, bodyParams = [], fallbackText = '' }) {
  const cfg = await getResolvedNotificationConfig();
  const rawList = String(cfg.whatsappAdminRecipients || '').trim();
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

async function sendTestNotification({ channel, to }) {
  if (channel === 'email') {
    return dispatchEmail({
      templateKey: 'admin_test',
      to: String(to || '').trim(),
      subject: 'Fixfly Automatic Email Test — Connected!',
      text: 'Your Fixfly automatic email notification system is working properly.',
      html: buildBrandedEmailHtml({
        heading: 'Automatic Email Connected',
        customerName: 'Fixfly Admin',
        code: 'FF-TEST-OK',
        deviceLabel: 'Fixfly Notification System',
        issueSummary: 'Test verification message',
        slotLabel: 'Live Now',
        statusLabel: 'Active',
        bodyText: 'Your automatic Fixfly email notification integration is configured and sending properly.',
        trackingUrl: 'https://fixfly.in/my-bookings',
        ctaLabel: 'Open Fixfly Portal →'
      })
    });
  }
  if (channel === 'whatsapp') {
    const phone = normalizePhone(to);
    if (!phone.e164) throw new Error('Enter a valid 10-digit WhatsApp number to send test message.');
    return dispatchWhatsApp({
      templateKey: 'booking_confirmed',
      toPhoneE164: phone.e164,
      bodyParams: ['Fixfly Admin', 'FF-TEST-OK', 'WhatsApp Auto Notification Test', 'https://fixfly.in/my-bookings'],
      fallbackText: 'Fixfly WhatsApp Auto-Notification Test: Your WhatsApp Cloud API integration is active! View portal: https://fixfly.in/my-bookings'
    });
  }
  throw new Error('Invalid test channel. Use email or whatsapp.');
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
  getResolvedNotificationConfig,
  dispatchEmail,
  dispatchWhatsApp,
  dispatchAdminWhatsAppAlerts,
  retryNotificationLog,
  notifyBookingEvent,
  sendTestNotification,
  updateNotificationDeliveryStatus
};
