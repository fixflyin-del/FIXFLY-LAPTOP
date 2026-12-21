'use strict';

const db = require('./db');
const auth = require('./auth');
const {
  FAST2SMS_WHATSAPP_ENDPOINT,
  WHATSAPP_BUTTON_URL_PARAM_KEYS,
  WHATSAPP_TEMPLATE_SPECS,
  ALLOWED_WHATSAPP_TEMPLATE_KEYS,
  WHATSAPP_EVENT_TO_APPROVED_TEMPLATE,
  WHATSAPP_SUPPORTED_VARIABLE_KEYS,
  DEFAULT_PUBLIC_SETTINGS,
  formatInr,
  formatDisplayDate,
  normalizePhone,
  normalizeEmail,
  getAppBaseUrl
} = require('./config');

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

function resolveCanonicalTemplateKey(eventKey) {
  const raw = String(eventKey || '').trim();
  if (!raw) return null;
  return WHATSAPP_EVENT_TO_APPROVED_TEMPLATE[raw] || null;
}

function sanitizeTemplateMappingInput(rawMap) {
  const src = rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap) ? rawMap : {};
  const cleaned = {};
  for (const spec of WHATSAPP_TEMPLATE_SPECS) {
    const incoming = src[spec.key];
    if (!incoming || typeof incoming !== 'object') continue;
    const messageId = String(incoming.messageId == null ? '' : incoming.messageId).trim().slice(0, 80);
    const enabled = incoming.enabled !== false;
    const rawBtnParam = String(incoming.buttonUrlParam || '').trim();
    const buttonUrlParam = WHATSAPP_BUTTON_URL_PARAM_KEYS.has(rawBtnParam)
      ? rawBtnParam
      : (spec.defaultButtonUrlParam || 'bookingTrackCode');
    const variables = Array.isArray(incoming.variables)
      ? incoming.variables
          .map(v => String(v || '').trim())
          .filter(v => WHATSAPP_SUPPORTED_VARIABLE_KEYS.has(v))
          .slice(0, 12)
      : spec.defaultVariables.slice();
    cleaned[spec.key] = { enabled, messageId, variables, buttonUrlParam };
  }
  return cleaned;
}

function resolveWhatsappTemplates(savedTemplates) {
  const saved = savedTemplates && typeof savedTemplates === 'object' ? savedTemplates : {};
  const map = {};
  const list = [];
  for (const spec of WHATSAPP_TEMPLATE_SPECS) {
    const s = saved[spec.key] && typeof saved[spec.key] === 'object' ? saved[spec.key] : {};
    const envMsgId = spec.envVar ? String(process.env[spec.envVar] || '').trim() : '';
    const savedMsgId = String(s.messageId || '').trim();
    const messageId = savedMsgId || envMsgId || '';
    const enabled = s.enabled !== undefined ? Boolean(s.enabled) : true;
    const rawBtnParam = String(s.buttonUrlParam || '').trim();
    const buttonUrlParam = WHATSAPP_BUTTON_URL_PARAM_KEYS.has(rawBtnParam)
      ? rawBtnParam
      : (spec.defaultButtonUrlParam || 'bookingTrackCode');
    const variables = Array.isArray(s.variables)
      ? s.variables.map(v => String(v || '').trim()).filter(v => WHATSAPP_SUPPORTED_VARIABLE_KEYS.has(v))
      : spec.defaultVariables.slice();

    const item = {
      key: spec.key,
      label: spec.label,
      audience: spec.audience,
      description: spec.description,
      category: spec.category,
      buttonLabel: spec.buttonLabel || 'View My Booking',
      enabled,
      messageId,
      variables,
      defaultVariables: spec.defaultVariables.slice(),
      buttonUrlParam,
      defaultButtonUrlParam: spec.defaultButtonUrlParam || 'bookingTrackCode'
    };
    map[spec.key] = item;
    list.push(item);
  }
  return { map, list };
}

function sanitizeFast2smsParamValue(val, key = '') {
  const maxLen = (key === 'bookingAccessToken' || key === 'taskLink') ? 1800 : 260;
  return String(val == null ? '' : val)
    .replace(/\|+/g, ' - ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isGenericMyBookingsUrl(val) {
  const s = String(val || '').trim().toLowerCase().replace(/\/+$/, '');
  return s === '/my-bookings' || s === 'my-bookings' || /^https?:\/\/[^/]+\/my-bookings$/i.test(s);
}

function redactSecrets(value, secretKey) {
  const key = String(secretKey || '').trim();
  const redactString = (s) => {
    let out = String(s == null ? '' : s);
    if (key && key.length >= 6) {
      out = out.split(key).join('[REDACTED]');
    }
    return out;
  };
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map(v => redactSecrets(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(authorization|api[_-]?key|fast2smsApiKey|secret|token|password)$/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecrets(v, key);
      }
    }
    return out;
  }
  return value;
}

function resolveOrderedTemplateVariables(templateCfg, variableContext = {}, fallbackParams = []) {
  const bodyKeys = templateCfg && Array.isArray(templateCfg.variables)
    ? templateCfg.variables.slice()
    : [];

  const buttonKey = (templateCfg && WHATSAPP_BUTTON_URL_PARAM_KEYS.has(templateCfg.buttonUrlParam))
    ? templateCfg.buttonUrlParam
    : ((templateCfg && templateCfg.defaultButtonUrlParam) || 'bookingTrackCode');

  const hasDynamicButton = buttonKey !== 'none';

  // Official Fast2SMS variables_values ordering: Header -> Body -> Dynamic URL Button Suffix (always last).
  // When buttonKey === 'none', send ONLY the configured Body Variables (so static URL / no-button templates match Meta's exact parameter count).
  const effectiveKeys = bodyKeys.slice();
  const lastBodyKey = effectiveKeys.length > 0 ? effectiveKeys[effectiveKeys.length - 1] : '';
  const buttonAlreadyAtEnd = hasDynamicButton && (lastBodyKey === buttonKey || (WHATSAPP_BUTTON_URL_PARAM_KEYS.has(lastBodyKey) && lastBodyKey !== 'none'));
  if (hasDynamicButton && !buttonAlreadyAtEnd) {
    effectiveKeys.push(buttonKey);
  }
  const actualButtonKey = hasDynamicButton ? (buttonAlreadyAtEnd ? lastBodyKey : buttonKey) : 'none';

  if (effectiveKeys.length === 0) {
    if (Array.isArray(fallbackParams) && fallbackParams.length > 0) {
      const vals = fallbackParams.map(v => sanitizeFast2smsParamValue(v));
      return { ok: true, orderedKeys: [], bodyKeys: [], bodyValues: vals, buttonUrlParamKey: hasDynamicButton ? '' : 'none', buttonUrlParamValue: '', values: vals, variablesValuesStr: vals.join('|') };
    }
    return { ok: true, orderedKeys: [], bodyKeys: [], bodyValues: [], buttonUrlParamKey: hasDynamicButton ? '' : 'none', buttonUrlParamValue: '', values: [], variablesValuesStr: '' };
  }

  const missing = [];
  const values = [];
  for (const key of effectiveKeys) {
    const raw = variableContext && Object.prototype.hasOwnProperty.call(variableContext, key)
      ? variableContext[key]
      : '';
    const cleaned = sanitizeFast2smsParamValue(raw, key);
    if (!cleaned) {
      missing.push(key);
    } else {
      values.push(cleaned);
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      orderedKeys: effectiveKeys,
      missingVariables: missing,
      error: `Missing required WhatsApp template variable(s) for "${(templateCfg && (templateCfg.label || templateCfg.key)) || 'template'}": ${missing.join(', ')}.`
    };
  }

  if (!hasDynamicButton) {
    return {
      ok: true,
      orderedKeys: effectiveKeys,
      bodyKeys: effectiveKeys,
      bodyValues: values,
      buttonUrlParamKey: 'none',
      buttonUrlParamValue: '',
      values,
      variablesValuesStr: values.join('|')
    };
  }

  const buttonVal = values[values.length - 1] || '';
  if (!buttonVal || isGenericMyBookingsUrl(buttonVal)) {
    return {
      ok: false,
      orderedKeys: effectiveKeys,
      missingVariables: [actualButtonKey],
      error: 'View My Booking button requires a customer-specific Direct Booking Access link/code (generic /my-bookings URL is not permitted).'
    };
  }

  return {
    ok: true,
    orderedKeys: effectiveKeys,
    bodyKeys: effectiveKeys.slice(0, -1),
    bodyValues: values.slice(0, -1),
    buttonUrlParamKey: actualButtonKey,
    buttonUrlParamValue: buttonVal,
    values,
    variablesValuesStr: values.join('|')
  };
}

function getWhatsAppTemplateName(eventKey) {
  const canonical = resolveCanonicalTemplateKey(eventKey);
  const spec = WHATSAPP_TEMPLATE_SPECS.find(s => s.key === canonical);
  return spec ? spec.label : String(eventKey || '');
}

async function getResolvedNotificationConfig() {
  const saved = await db.getIntegrationSecrets();
  const resendApiKey = String(process.env.RESEND_API_KEY || saved.resendApiKey || '').trim();
  const smtpHost = String(process.env.SMTP_HOST || saved.smtpHost || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || saved.smtpPort || 465);
  const smtpSecure = String(process.env.SMTP_SECURE || (saved.smtpSecure != null ? String(saved.smtpSecure) : (smtpPort === 465 ? 'true' : 'false'))) !== 'false';
  const smtpUser = String(process.env.SMTP_USER || saved.smtpUser || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || saved.smtpPass || '').trim();
  const DEFAULT_EMAIL_FROM = 'Fixfly Innovations <info@fixfly.in>';
  const DEFAULT_ADMIN_ALERT_EMAIL = 'fixfly.in@gmail.com';
  const normalizeEmailFrom = (raw) => {
    const val = String(raw || '').trim();
    if (!val) return DEFAULT_EMAIL_FROM;
    if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(val)) {
      return `Fixfly Innovations <${val.toLowerCase()}>`;
    }
    return val;
  };
  const rawEmailFrom = String(process.env.EMAIL_FROM || saved.emailFrom || '').trim();
  const emailFrom = rawEmailFrom
    ? normalizeEmailFrom(rawEmailFrom)
    : (resendApiKey ? DEFAULT_EMAIL_FROM : (smtpUser && !smtpUser.toLowerCase().endsWith('@fixfly.in') ? normalizeEmailFrom(smtpUser) : DEFAULT_EMAIL_FROM));
  const emailReplyTo = String(process.env.EMAIL_REPLY_TO || saved.emailReplyTo || 'info@fixfly.in').trim() || 'info@fixfly.in';

  const fast2smsApiKey = String(process.env.FAST2SMS_API_KEY || saved.fast2smsApiKey || '').trim();
  const fast2smsSenderNumber = String(process.env.FAST2SMS_SENDER_NUMBER || saved.fast2smsSenderNumber || '').trim();
  const fast2smsPhoneNumberId = String(process.env.FAST2SMS_PHONE_NUMBER_ID || saved.fast2smsPhoneNumberId || '').trim();
  const fast2smsVendorOtpTemplateId = String(process.env.FAST2SMS_VENDOR_OTP_TEMPLATE_ID || saved.fast2smsVendorOtpTemplateId || '').trim();
  const whatsappAdminRecipients = String(process.env.WHATSAPP_ADMIN_RECIPIENTS || saved.whatsappAdminRecipients || '').trim();
  const rawAdminEmails = String(process.env.ADMIN_ALERT_EMAILS || saved.adminAlertEmails || DEFAULT_ADMIN_ALERT_EMAIL).trim();
  const adminEmailList = Array.from(new Set(
    [DEFAULT_ADMIN_ALERT_EMAIL].concat(
      rawAdminEmails.split(/[,\s;]+/).map(e => normalizeEmail(e)).filter(Boolean)
    )
  ));
  const adminAlertEmails = adminEmailList.join(', ');
  const { map: whatsappTemplatesMap, list: whatsappTemplatesList } = resolveWhatsappTemplates(saved.whatsappTemplates);

  const resendWebhookSecret = String(process.env.RESEND_WEBHOOK_SECRET || saved.resendWebhookSecret || '').trim();
  const resendInboundWebhookUrl = String(saved.resendInboundWebhookUrl || '').trim();
  const resendOutboundWebhookUrl = String(saved.resendOutboundWebhookUrl || '').trim();
  const publicSettings = await db.getPublicSettings().catch(() => DEFAULT_PUBLIC_SETTINGS);
  const biz = Object.assign({}, DEFAULT_PUBLIC_SETTINGS, publicSettings && typeof publicSettings === 'object' ? publicSettings : {});
  const defaultSignature = buildDefaultEmailSignature(biz);
  const savedSig = saved.emailSignature && typeof saved.emailSignature === 'object' ? saved.emailSignature : {};
  const pickSigVal = (key) => {
    const val = savedSig[key];
    return (val !== undefined && val !== null && String(val).trim() !== '') ? String(val).trim() : defaultSignature[key];
  };
  const logoRemoved = Boolean(savedSig.logoRemoved);
  const emailSignature = {
    enabled: savedSig.enabled !== false,
    layout: ['side-by-side', 'stacked', 'minimal'].includes(savedSig.layout) ? savedSig.layout : defaultSignature.layout,
    accentColor: /^#[0-9a-fA-F]{3,8}$/.test(String(savedSig.accentColor || '')) ? String(savedSig.accentColor) : defaultSignature.accentColor,
    logoRemoved,
    logoUrl: logoRemoved ? '' : pickSigVal('logoUrl'),
    businessName: pickSigVal('businessName'),
    roleTagline: pickSigVal('roleTagline'),
    phone: pickSigVal('phone'),
    supportPhone: pickSigVal('supportPhone'),
    email: pickSigVal('email'),
    website: pickSigVal('website'),
    city: pickSigVal('city'),
    address: pickSigVal('address')
  };

  return {
    resendApiKey,
    resendWebhookSecret,
    resendInboundWebhookUrl,
    resendOutboundWebhookUrl,
    emailSignature,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    emailFrom,
    emailReplyTo,
    fast2smsApiKey,
    fast2smsSenderNumber,
    fast2smsPhoneNumberId,
    fast2smsVendorOtpTemplateId,
    whatsappAdminRecipients,
    whatsappTemplatesMap,
    whatsappTemplatesList,
    adminAlertEmails
  };
}

function extractCityFromAddress(addr) {
  const raw = String(addr || '').trim();
  if (!raw) return 'Mumbai, Maharashtra';
  if (/\bmumbai\b/i.test(raw)) return 'Mumbai, Maharashtra';
  if (/\bnavi\s*mumbai\b/i.test(raw)) return 'Navi Mumbai, Maharashtra';
  if (/\bthane\b/i.test(raw)) return 'Thane, Maharashtra';
  const parts = raw.split(',').map(p => p.replace(/[–-]\s*\d{6}\b/g, '').replace(/\b\d{6}\b/g, '').trim()).filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join(', ') : (parts[0] || '');
}

function buildDefaultEmailSignature(publicSettings) {
  const s = Object.assign({}, DEFAULT_PUBLIC_SETTINGS, publicSettings && typeof publicSettings === 'object' ? publicSettings : {});
  const address = String(s.registeredAddress || '').trim();
  return {
    enabled: true,
    layout: 'side-by-side',
    accentColor: '#0879D1',
    logoRemoved: false,
    logoUrl: '/fixfly-logo-transparent.png',
    businessName: String(s.businessName || 'Fixfly Innovations Pvt. Ltd.').trim(),
    roleTagline: 'We Fix – You Fly',
    phone: String(s.helplinePhone || '+91 9931354354').trim(),
    supportPhone: String(s.landlinePhone || '022-6964-7030').trim(),
    email: String(s.supportEmail || 'info@fixfly.in').trim(),
    website: 'fixfly.in',
    city: extractCityFromAddress(address),
    address
  };
}

function escapeSigHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildEmailSignatureHtml(sig, baseUrl = 'https://fixfly.in') {
  if (!sig || sig.enabled === false) return '';
  const layout = ['side-by-side', 'stacked', 'minimal'].includes(sig.layout) ? sig.layout : 'side-by-side';
  const color = /^#[0-9a-fA-F]{3,8}$/.test(String(sig.accentColor || '')) ? sig.accentColor : '#0879D1';
  const rawLogo = sig.logoRemoved ? '' : String(sig.logoUrl || '').trim();
  const logoSrc = rawLogo
    ? (/^https?:\/\//i.test(rawLogo) || rawLogo.startsWith('data:') ? rawLogo : `${String(baseUrl || 'https://fixfly.in').replace(/\/+$/, '')}${rawLogo.startsWith('/') ? '' : '/'}${rawLogo}`)
    : '';
  const name = escapeSigHtml(sig.businessName || 'Fixfly Innovations Pvt. Ltd.');
  const role = escapeSigHtml(sig.roleTagline || '');
  const phone = escapeSigHtml(sig.phone || '');
  const supportPhoneRaw = String(sig.supportPhone || '').trim();
  const supportPhone = (supportPhoneRaw && supportPhoneRaw !== String(sig.phone || '').trim()) ? escapeSigHtml(supportPhoneRaw) : '';
  const email = escapeSigHtml(sig.email || '');
  const website = escapeSigHtml(sig.website || '');
  const websiteHref = sig.website ? (/^https?:\/\//i.test(sig.website) ? sig.website : `https://${sig.website}`) : '';
  const cityRaw = String(sig.city || '').trim();
  const addrRaw = String(sig.address || '').trim();
  let locText = addrRaw;
  if (cityRaw) {
    const cityToken = cityRaw.split(',')[0].trim();
    if (!locText) locText = cityRaw;
    else if (cityToken && !locText.toLowerCase().includes(cityToken.toLowerCase())) locText = `${locText}, ${cityRaw}`;
  }
  const address = escapeSigHtml(locText);

  const contactBits = [];
  if (phone) contactBits.push(`<span style="color:#334155;">📞 ${phone}</span>`);
  if (supportPhone) contactBits.push(`<span style="color:#334155;">☎️ Support: ${supportPhone}</span>`);
  if (email) contactBits.push(`<a href="mailto:${email}" style="color:${color};text-decoration:none;">${email}</a>`);
  if (website) contactBits.push(`<a href="${escapeSigHtml(websiteHref)}" style="color:${color};text-decoration:none;">${website}</a>`);
  const contactLine = contactBits.length ? `<div style="font-size:12px;color:#475569;margin-top:4px;line-height:1.5;">${contactBits.join(' &nbsp;|&nbsp; ')}</div>` : '';
  const addressLine = address ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">📍 ${address}</div>` : '';

  if (layout === 'minimal') {
    return `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e8f0;font-family:'Segoe UI',Arial,sans-serif;">
      <div style="font-size:12px;color:#64748b;font-style:italic;margin-bottom:6px;">Thanks &amp; regards,</div>
      <div style="font-size:14px;font-weight:700;color:${color};">${name}${role ? ` <span style="font-weight:500;color:#64748b;font-size:12px;">• ${role}</span>` : ''}</div>
      ${contactLine}${addressLine}
    </div>`;
  }

  if (layout === 'stacked') {
    return `<div style="margin-top:20px;padding-top:12px;border-top:1px dashed #cbd5e1;font-family:'Segoe UI',Arial,sans-serif;">
      <div style="font-size:12px;color:#64748b;font-style:italic;margin-bottom:10px;">Thanks &amp; regards,</div>
      ${logoSrc ? `<img src="${escapeSigHtml(logoSrc)}" alt="${name}" style="max-height:46px;max-width:160px;object-fit:contain;display:block;margin-bottom:8px;border:0;" />` : ''}
      <div style="padding-left:10px;border-left:3px solid ${color};">
        <div style="font-size:15px;font-weight:700;color:${color};line-height:1.2;">${name}</div>
        ${role ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${role}</div>` : ''}
        ${contactLine}${addressLine}
      </div>
    </div>`;
  }

  return `<div style="margin-top:20px;padding-top:12px;border-top:1px dashed #cbd5e1;font-family:'Segoe UI',Arial,sans-serif;">
    <div style="font-size:12px;color:#64748b;font-style:italic;margin-bottom:10px;">Thanks &amp; regards,</div>
    <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
      <tr>
        ${logoSrc ? `<td style="padding-right:14px;vertical-align:middle;"><img src="${escapeSigHtml(logoSrc)}" alt="${name}" style="max-height:54px;max-width:140px;object-fit:contain;display:block;border:0;" /></td>` : ''}
        <td style="border-left:3px solid ${color};padding-left:14px;vertical-align:middle;">
          <div style="font-size:15px;font-weight:700;color:${color};line-height:1.25;">${name}</div>
          ${role ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${role}</div>` : ''}
          ${contactLine}${addressLine}
        </td>
      </tr>
    </table>
  </div>`;
}

async function sendEmailViaProvider({ to, subject, html, text, attachments = [], from = null, replyTo = null }) {
  const cfg = await getResolvedNotificationConfig();
  const rawFrom = String(from || cfg.emailFrom || 'Fixfly Innovations <info@fixfly.in>').trim();
  const effectiveFrom = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(rawFrom)
    ? `Fixfly Innovations <${rawFrom.toLowerCase()}>`
    : rawFrom;
  const effectiveReplyTo = String(replyTo || cfg.emailReplyTo || 'info@fixfly.in').trim();
  const toList = Array.from(new Set(
    (Array.isArray(to) ? to : String(to || '').split(/[,;]+/))
      .map(v => String(v || '').trim())
      .filter(Boolean)
  ));
  if (!toList.length) return { provider: 'unconfigured', pendingConfig: true, from: effectiveFrom };

  if (cfg.resendApiKey) {
    const resendPayload = {
      from: effectiveFrom,
      to: toList,
      subject,
      html,
      text
    };
    if (effectiveReplyTo) resendPayload.reply_to = effectiveReplyTo;
    if (Array.isArray(attachments) && attachments.length > 0) {
      resendPayload.attachments = attachments.map(a => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : a.content
      }));
    }
    const resendEndpoint = process.env.RESEND_API_ENDPOINT_OVERRIDE || 'https://api.resend.com/emails';
    const resp = await fetch(resendEndpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(resendPayload)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data.message || data.error || `Resend API error ${resp.status}`;
      console.error(`[Fixfly Email] Resend send failed (from=${effectiveFrom}, to=${toList.join(',')}): ${msg}`);
      throw new Error(msg);
    }
    return { provider: 'resend', providerMessageId: data.id || '', from: effectiveFrom };
  }

  if (cfg.smtpHost && cfg.smtpUser && cfg.smtpPass && nodemailer) {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      auth: { user: cfg.smtpUser, pass: cfg.smtpPass }
    });
    const info = await transporter.sendMail({
      from: effectiveFrom,
      to: toList.join(', '),
      replyTo: effectiveReplyTo,
      subject,
      text,
      html,
      attachments: attachments.map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType || 'application/pdf' }))
    });
    return { provider: 'smtp', providerMessageId: info.messageId || '', from: effectiveFrom };
  }

  return { provider: 'unconfigured', pendingConfig: true, from: effectiveFrom };
}

async function sendWhatsAppViaProvider({
  toPhoneE164,
  templateKey,
  variableContext = {},
  bodyParams = [],
  fallbackText = '',
  mediaUrl = '',
  documentFilename = ''
}) {
  const cfg = await getResolvedNotificationConfig();
  const canonicalKey = resolveCanonicalTemplateKey(templateKey);
  const fallbackUrl = buildManualWhatsappUrl(toPhoneE164, fallbackText);

  if (!canonicalKey || !ALLOWED_WHATSAPP_TEMPLATE_KEYS.has(canonicalKey)) {
    return {
      provider: 'fast2sms',
      unapprovedTemplate: true,
      canonicalKey: String(templateKey || ''),
      messageId: '',
      error: `WhatsApp template "${String(templateKey || '')}" is not in the 6 approved Fixfly templates.`,
      fallbackUrl
    };
  }

  const templateCfg = cfg.whatsappTemplatesMap[canonicalKey] || null;
  const norm = normalizePhone(toPhoneE164);
  const digits10 = norm.digits10 || '';

  if (!digits10 || digits10.length !== 10) {
    return {
      provider: 'fast2sms',
      validationError: true,
      canonicalKey,
      messageId: templateCfg ? templateCfg.messageId : '',
      error: 'Invalid recipient WhatsApp number. Enter a valid 10-digit Indian mobile number.',
      fallbackUrl
    };
  }

  if (templateCfg && templateCfg.enabled === false) {
    return {
      provider: 'fast2sms',
      disabled: true,
      canonicalKey,
      messageId: templateCfg.messageId || '',
      error: `WhatsApp template "${templateCfg.label}" is disabled in Admin Settings.`,
      fallbackUrl
    };
  }

  if (!cfg.fast2smsApiKey) {
    return {
      provider: 'fast2sms',
      pendingConfig: true,
      canonicalKey,
      messageId: templateCfg ? templateCfg.messageId : '',
      error: 'Fast2SMS API Key is not configured. Save it in Admin Settings -> Auto WhatsApp & Email Setup.',
      fallbackUrl
    };
  }

  const messageId = templateCfg ? String(templateCfg.messageId || '').trim() : '';
  if (!messageId) {
    return {
      provider: 'fast2sms',
      pendingConfig: true,
      canonicalKey,
      messageId: '',
      error: `Fast2SMS Message ID is not configured for "${templateCfg ? templateCfg.label : canonicalKey}". Add your approved Fast2SMS Message ID in Admin Settings -> WhatsApp Template Mapping.`,
      fallbackUrl
    };
  }

  const resolvedVars = resolveOrderedTemplateVariables(templateCfg, variableContext, bodyParams);
  if (!resolvedVars.ok) {
    return {
      provider: 'fast2sms',
      validationError: true,
      canonicalKey,
      messageId,
      missingVariables: resolvedVars.missingVariables || [],
      error: resolvedVars.error,
      fallbackUrl
    };
  }

  const buttonResolvedUrl = String(variableContext.taskLink || '').trim();
  const endpoint = String(process.env.FAST2SMS_API_ENDPOINT_OVERRIDE || FAST2SMS_WHATSAPP_ENDPOINT).trim();
  const qs = new URLSearchParams();
  qs.set('message_id', messageId);
  qs.set('numbers', digits10);
  if (resolvedVars.variablesValuesStr) {
    qs.set('variables_values', resolvedVars.variablesValuesStr);
  }
  // Optional WABA Phone Number ID ONLY if explicitly configured (never invented or required by default)
  if (cfg.fast2smsPhoneNumberId) {
    qs.set('phone_number_id', cfg.fast2smsPhoneNumberId);
  }
  if (mediaUrl) {
    qs.set('media_url', String(mediaUrl).trim());
    if (documentFilename) {
      qs.set('document_filename', String(documentFilename).trim());
    }
  }

  const requestUrl = `${endpoint}?${qs.toString()}`;
  const resp = await fetch(requestUrl, {
    method: 'GET',
    headers: {
      'Authorization': cfg.fast2smsApiKey,
      'Accept': 'application/json'
    }
  });

  const rawText = await resp.text().catch(() => '');
  let parsedData = {};
  try {
    parsedData = rawText ? JSON.parse(rawText) : {};
  } catch (e) {
    parsedData = { raw: rawText.slice(0, 400) };
  }

  const safeApiResponse = redactSecrets(parsedData, cfg.fast2smsApiKey);
  const apiSuccess = Boolean(resp.ok && (parsedData.status === true || parsedData.return === true));
  const requestId = String(parsedData.request_id || parsedData.message_id || '').trim();

  if (!apiSuccess) {
    const rawErr = Array.isArray(parsedData.message)
      ? parsedData.message.join('; ')
      : (parsedData.message || parsedData.error || `Fast2SMS WhatsApp API error (HTTP ${resp.status})`);
    return {
      provider: 'fast2sms',
      ok: false,
      httpStatus: resp.status,
      canonicalKey,
      messageId,
      phoneNumberIdUsed: cfg.fast2smsPhoneNumberId || '',
      providerMessageId: requestId,
      orderedKeys: resolvedVars.orderedKeys,
      variablesSent: resolvedVars.values,
      buttonUrlParamKey: resolvedVars.buttonUrlParamKey || '',
      buttonUrlParamValue: resolvedVars.buttonUrlParamValue || '',
      buttonResolvedUrl,
      apiResponse: safeApiResponse,
      error: redactSecrets(String(rawErr), cfg.fast2smsApiKey),
      fallbackUrl
    };
  }

  return {
    provider: 'fast2sms',
    ok: true,
    httpStatus: resp.status,
    canonicalKey,
    messageId,
    phoneNumberIdUsed: cfg.fast2smsPhoneNumberId || '',
    providerMessageId: requestId,
    orderedKeys: resolvedVars.orderedKeys,
    variablesSent: resolvedVars.values,
    buttonUrlParamKey: resolvedVars.buttonUrlParamKey || '',
    buttonUrlParamValue: resolvedVars.buttonUrlParamValue || '',
    buttonResolvedUrl,
    apiResponse: safeApiResponse,
    error: '',
    fallbackUrl
  };
}

/**
 * Send a 6-digit login OTP to an active Fixfly Vendor Engineer over Fast2SMS WhatsApp API.
 * Keeps customer booking's 6 approved templates untouched and never exposes API keys or OTPs.
 */
async function sendVendorLoginOtpWhatsapp({ phone10, otp }) {
  const digits10 = String(phone10 || '').replace(/\D+/g, '');
  const cleanOtp = String(otp || '').replace(/\D+/g, '');
  if (!/^\d{10}$/.test(digits10)) {
    return { ok: false, provider: 'fast2sms', error: 'Please enter a valid 10-digit mobile number.' };
  }
  if (!/^\d{6}$/.test(cleanOtp)) {
    return { ok: false, provider: 'fast2sms', error: 'Invalid OTP format.' };
  }

  const cfg = await getResolvedNotificationConfig();
  if (!cfg.fast2smsApiKey) {
    return {
      ok: false,
      provider: 'fast2sms',
      pendingConfig: true,
      error: 'Fast2SMS API Key is not configured yet. Please ask Fixfly Admin to add it in Admin Settings -> Fast2SMS WhatsApp API.'
    };
  }
  const messageId = String(cfg.fast2smsVendorOtpTemplateId || '').trim();
  if (!messageId) {
    return {
      ok: false,
      provider: 'fast2sms',
      pendingConfig: true,
      error: 'Vendor WhatsApp OTP Template Message ID is not configured yet. Please add it in Admin Settings -> Fast2SMS WhatsApp API.'
    };
  }

  const endpoint = String(process.env.FAST2SMS_API_ENDPOINT_OVERRIDE || FAST2SMS_WHATSAPP_ENDPOINT).trim();
  const qs = new URLSearchParams();
  qs.set('message_id', messageId);
  qs.set('numbers', digits10);
  qs.set('variables_values', cleanOtp);
  if (cfg.fast2smsPhoneNumberId) {
    qs.set('phone_number_id', cfg.fast2smsPhoneNumberId);
  }

  let resp;
  try {
    resp = await fetch(`${endpoint}?${qs.toString()}`, {
      method: 'GET',
      headers: {
        'Authorization': cfg.fast2smsApiKey,
        'Accept': 'application/json'
      }
    });
  } catch (err) {
    return {
      ok: false,
      provider: 'fast2sms',
      error: 'Could not connect to Fast2SMS WhatsApp service. Please try again.'
    };
  }

  const rawText = await resp.text().catch(() => '');
  let parsedData = {};
  try {
    parsedData = rawText ? JSON.parse(rawText) : {};
  } catch (_) {
    parsedData = { raw: rawText.slice(0, 300) };
  }

  const redactAll = (v) => {
    const step1 = redactSecrets(v, cfg.fast2smsApiKey);
    return redactSecrets(step1, cleanOtp);
  };
  const apiSuccess = Boolean(resp.ok && (parsedData.status === true || parsedData.return === true));
  const requestId = String(parsedData.request_id || parsedData.message_id || '').trim();

  if (!apiSuccess) {
    const rawErr = Array.isArray(parsedData.message)
      ? parsedData.message.join('; ')
      : (parsedData.message || parsedData.error || `Fast2SMS WhatsApp OTP delivery failed (HTTP ${resp.status})`);
    return {
      ok: false,
      provider: 'fast2sms',
      httpStatus: resp.status,
      providerMessageId: requestId,
      error: String(redactAll(String(rawErr)))
    };
  }

  return {
    ok: true,
    provider: 'fast2sms',
    httpStatus: resp.status,
    providerMessageId: requestId,
    error: ''
  };
}

async function dispatchEmail({ bookingId = null, customerId = null, templateKey, to, subject, html, text, attachments = [], logId = null, from = null, replyTo = null }) {
  if (!to) {
    return { status: 'skipped', reason: 'No recipient email address.' };
  }
  const id = logId || db.newId('ntf');
  const existing = logId ? await db.getDoc('notificationLogs', logId) : null;
  const attempts = Number(existing ? existing.attempts : 0) + 1;

  let status = 'pending_config';
  let provider = 'unconfigured';
  let providerMessageId = '';
  let senderFrom = String(from || '').trim() || 'Fixfly Innovations <info@fixfly.in>';
  let error = '';

  try {
    const res = await sendEmailViaProvider({ to, subject, html, text, attachments, from, replyTo });
    provider = res.provider;
    if (res.from) senderFrom = res.from;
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
    console.error(`[Fixfly Email] dispatchEmail failed (${templateKey}, to=${to}): ${error}`);
  }

  const record = await db.setDoc('notificationLogs', id, {
    channel: 'email',
    provider,
    templateKey,
    from: senderFrom,
    recipient: to,
    bookingId,
    customerId,
    subject,
    textPreview: String(text || '').slice(0, 500),
    payload: { from: senderFrom, replyTo: replyTo || 'info@fixfly.in', to, subject, html, text },
    status,
    attempts,
    providerMessageId,
    error,
    updatedAt: new Date().toISOString(),
    createdAt: existing ? existing.createdAt : new Date().toISOString()
  });

  return record;
}

async function dispatchWhatsApp({
  bookingId = null,
  customerId = null,
  templateKey,
  toPhoneE164,
  variableContext = {},
  bodyParams = [],
  fallbackText = '',
  ctaUrl = '',
  ctaLabel = 'View Booking Status',
  dedupeKey = '',
  skipDedupe = false,
  logId = null
}) {
  if (!toPhoneE164) {
    return { status: 'skipped', reason: 'No recipient phone number.' };
  }

  const canonicalKey = resolveCanonicalTemplateKey(templateKey);
  if (!canonicalKey || !ALLOWED_WHATSAPP_TEMPLATE_KEYS.has(canonicalKey)) {
    return {
      channel: 'whatsapp',
      provider: 'fast2sms',
      templateKey: String(templateKey || ''),
      status: 'skipped',
      reason: 'WhatsApp notifications are strictly limited to the 6 approved templates.'
    };
  }

  const norm = normalizePhone(toPhoneE164);
  const recipientE164 = norm.e164 || String(toPhoneE164).trim();
  const recipientDigits10 = norm.digits10 || '';

  // Idempotent Duplicate Prevention: skip if same booking/event/recipient/state was already delivered
  if (dedupeKey && !skipDedupe && !logId) {
    const existingSent = await db.listCollection(
      'notificationLogs',
      l => l.channel === 'whatsapp' && l.dedupeKey === dedupeKey && l.status === 'sent'
    );
    if (existingSent.length > 0) {
      return {
        id: existingSent[0].id,
        channel: 'whatsapp',
        provider: 'fast2sms',
        templateKey: canonicalKey,
        recipient: recipientE164,
        dedupeKey,
        status: 'duplicate_skipped',
        skippedDuplicate: true,
        existingLogId: existingSent[0].id,
        providerMessageId: existingSent[0].providerMessageId || ''
      };
    }
  }

  const id = logId || db.newId('ntf');
  const existing = logId ? await db.getDoc('notificationLogs', logId) : null;
  const attempts = Number(existing ? existing.attempts : 0) + 1;
  const templateName = getWhatsAppTemplateName(canonicalKey);
  const fallbackUrl = buildManualWhatsappUrl(recipientE164, fallbackText);

  let status = 'pending_config';
  let provider = 'fast2sms';
  let providerMessageId = '';
  let messageId = '';
  let phoneNumberIdUsed = '';
  let httpStatus = null;
  let apiResponse = null;
  let orderedKeys = [];
  let variablesSent = [];
  let buttonUrlParamKey = '';
  let buttonUrlParamValue = '';
  let buttonResolvedUrl = String(ctaUrl || (variableContext && variableContext.taskLink) || '').trim();
  let error = '';

  try {
    const res = await sendWhatsAppViaProvider({
      toPhoneE164: recipientE164,
      templateKey: canonicalKey,
      variableContext,
      bodyParams,
      fallbackText
    });
    provider = res.provider || 'fast2sms';
    messageId = res.messageId || '';
    phoneNumberIdUsed = res.phoneNumberIdUsed || '';
    httpStatus = res.httpStatus || null;
    apiResponse = res.apiResponse || null;
    orderedKeys = Array.isArray(res.orderedKeys) ? res.orderedKeys : [];
    variablesSent = Array.isArray(res.variablesSent) ? res.variablesSent : [];
    buttonUrlParamKey = res.buttonUrlParamKey || '';
    buttonUrlParamValue = res.buttonUrlParamValue || '';
    if (res.buttonResolvedUrl) buttonResolvedUrl = res.buttonResolvedUrl;

    if (res.disabled) {
      status = 'disabled';
      error = res.error || 'Template is disabled.';
    } else if (res.pendingConfig) {
      status = 'pending_config';
      error = res.error || 'Fast2SMS WhatsApp API is not yet configured.';
    } else if (res.validationError) {
      status = 'failed';
      error = res.error || 'Template variable validation failed.';
    } else if (res.ok) {
      status = 'sent';
      providerMessageId = res.providerMessageId || '';
      error = '';
    } else {
      status = 'failed';
      providerMessageId = res.providerMessageId || '';
      error = res.error || 'Fast2SMS WhatsApp API delivery failed.';
    }
  } catch (err) {
    status = 'failed';
    const cfgForRedact = await getResolvedNotificationConfig().catch(() => ({ fast2smsApiKey: '' }));
    error = redactSecrets(err.message || 'Fast2SMS WhatsApp API delivery failed.', cfgForRedact.fast2smsApiKey);
  }

  const safeVariableContext = {};
  if (variableContext && typeof variableContext === 'object') {
    for (const [k, v] of Object.entries(variableContext)) {
      if (WHATSAPP_SUPPORTED_VARIABLE_KEYS.has(k)) {
        safeVariableContext[k] = sanitizeFast2smsParamValue(v, k);
      }
    }
  }

  const record = await db.setDoc('notificationLogs', id, {
    channel: 'whatsapp',
    provider,
    templateKey: canonicalKey,
    templateName,
    messageId,
    phoneNumberIdUsed,
    recipient: recipientE164,
    recipientDigits10,
    bookingId,
    customerId,
    dedupeKey: dedupeKey || '',
    orderedKeys,
    variablesSent,
    buttonUrlParam: buttonUrlParamKey,
    buttonUrlParamKey,
    buttonUrlParamValue,
    buttonResolvedUrl,
    httpStatus,
    apiResponse,
    textPreview: String(fallbackText || '').slice(0, 500),
    fallbackUrl,
    payload: {
      toPhoneE164: recipientE164,
      templateKey: canonicalKey,
      messageId,
      variableContext: safeVariableContext,
      bodyParams,
      fallbackText: String(fallbackText || '').slice(0, 500)
    },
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
      from: p.from || existing.from || null,
      replyTo: p.replyTo || null,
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
      templateKey: p.templateKey || existing.templateKey,
      toPhoneE164: p.toPhoneE164 || existing.recipient,
      variableContext: p.variableContext || {},
      bodyParams: p.bodyParams || [],
      fallbackText: p.fallbackText || existing.textPreview || '',
      dedupeKey: existing.dedupeKey || '',
      skipDedupe: true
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

function buildBrandedEmailHtml({ eventKey = 'booking_confirmed', heading, customerName, code, deviceLabel, issueSummary, slotLabel, statusLabel, engineerName = '', bodyText, trackingUrl, ctaLabel, rescheduleImages = [] }) {
  const safeUrl = trackingUrl || 'https://fixfly.in/my-bookings';
  const statusStr = String(statusLabel || 'Confirmed');
  const statusLower = statusStr.toLowerCase();

  const themeMap = {
    booking_confirmed: { accent: '#0879D1', accentEnd: '#36BDF5', badgeBg: '#E0F2FE', badgeText: '#0369A1', dot: '#0EA5E9', icon: '⚡', step: 1, tag: 'BOOKING REGISTERED' },
    admin_created_task: { accent: '#0879D1', accentEnd: '#36BDF5', badgeBg: '#E0F2FE', badgeText: '#0369A1', dot: '#0EA5E9', icon: '⚡', step: 1, tag: 'SERVICE TASK CREATED' },
    engineer_assigned: { accent: '#2563EB', accentEnd: '#38BDF8', badgeBg: '#DBEAFE', badgeText: '#1D4ED8', dot: '#3B82F6', icon: '👨‍🔧', step: 2, tag: 'ENGINEER ASSIGNED' },
    service_started: { accent: '#4F46E5', accentEnd: '#38BDF8', badgeBg: '#E0E7FF', badgeText: '#3730A3', dot: '#6366F1', icon: '🔧', step: 3, tag: 'REPAIR IN PROGRESS' },
    booking_status_updated: { accent: '#4F46E5', accentEnd: '#38BDF8', badgeBg: '#E0E7FF', badgeText: '#3730A3', dot: '#6366F1', icon: '🔄', step: statusLower.includes('progress') ? 3 : (statusLower.includes('confirm') ? 2 : 1), tag: 'LIVE STATUS UPDATE' },
    booking_rescheduled: { accent: '#D97706', accentEnd: '#F59E0B', badgeBg: '#FEF3C7', badgeText: '#92400E', dot: '#F59E0B', icon: '📅', step: 2, tag: 'SCHEDULE UPDATED' },
    booking_completed: { accent: '#059669', accentEnd: '#10B981', badgeBg: '#D1FAE5', badgeText: '#065F46', dot: '#10B981', icon: '✓', step: 4, tag: 'SERVICE COMPLETED' },
    invoice_generated: { accent: '#059669', accentEnd: '#10B981', badgeBg: '#D1FAE5', badgeText: '#065F46', dot: '#10B981', icon: '🧾', step: 4, tag: 'INVOICE GENERATED' },
    payment_completed: { accent: '#0D9488', accentEnd: '#14B8A6', badgeBg: '#CCFBF1', badgeText: '#115E59', dot: '#14B8A6', icon: '💳', step: 4, tag: 'PAYMENT RECEIPT' },
    payment_update: { accent: '#0D9488', accentEnd: '#14B8A6', badgeBg: '#CCFBF1', badgeText: '#115E59', dot: '#14B8A6', icon: '💳', step: 4, tag: 'PAYMENT RECEIPT' },
    warranty_update: { accent: '#0284C7', accentEnd: '#38BDF8', badgeBg: '#E0F2FE', badgeText: '#075985', dot: '#0EA5E9', icon: '🛡️', step: 4, tag: 'WARRANTY UPDATE' },
    warranty_support_booking: { accent: '#0284C7', accentEnd: '#38BDF8', badgeBg: '#E0F2FE', badgeText: '#075985', dot: '#0EA5E9', icon: '🛡️', step: 1, tag: 'WARRANTY SUPPORT BOOKED' },
    newbooking: { accent: '#0879D1', accentEnd: '#36BDF5', badgeBg: '#E0F2FE', badgeText: '#0369A1', dot: '#0EA5E9', icon: '⚡', step: 1, tag: 'BOOKING REGISTERED' },
    booking_cancelled: { accent: '#E11D48', accentEnd: '#FB7185', badgeBg: '#FFE4E6', badgeText: '#9F1239', dot: '#F43F5E', icon: '✕', step: 0, tag: 'BOOKING CANCELLED' }
  };
  const theme = themeMap[eventKey] || themeMap.booking_confirmed;

  const steps = ['Booked', 'Assigned', 'Repairing', 'Completed'];
  const progressHtml = theme.step > 0 ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:14px;padding:14px 10px;">
      <tr>
        ${steps.map((label, idx) => {
          const stepNum = idx + 1;
          const isDone = stepNum <= theme.step;
          const isCurrent = stepNum === theme.step;
          const circleBg = isDone ? theme.accent : '#E2E8F0';
          const circleColor = isDone ? '#FFFFFF' : '#94A3B8';
          const labelColor = isDone ? '#0F172A' : '#94A3B8';
          return `
            <td align="center" width="25%" style="vertical-align:top;padding:0 4px;">
              <div class="${isCurrent ? 'fixfly-float' : ''}" style="width:26px;height:26px;line-height:26px;border-radius:50%;background:${circleBg};color:${circleColor};font-size:11px;font-weight:800;margin:0 auto 6px;box-shadow:${isCurrent ? '0 0 0 4px rgba(8,121,209,0.18)' : 'none'};">
                ${isDone ? '✓' : stepNum}
              </div>
              <div style="font-size:10px;font-weight:${isDone ? '800' : '600'};color:${labelColor};letter-spacing:0.2px;">${label}</div>
            </td>`;
        }).join('')}
      </tr>
    </table>` : '';

  const cloudPhotos = (Array.isArray(rescheduleImages) ? rescheduleImages : [])
    .filter(img => img && img.url && /^https?:\/\//i.test(img.url))
    .slice(0, 2);

  const photosHtml = cloudPhotos.length > 0 ? `
    <div style="margin:0 0 22px;padding:14px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:14px;">
      <div style="font-size:11px;font-weight:800;color:#92400E;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:10px;">📸 Attached Update Photos (${cloudPhotos.length})</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          ${cloudPhotos.map(img => `
            <td width="${cloudPhotos.length === 1 ? '100%' : '50%'}" style="padding:0 6px 0 0;vertical-align:top;">
              <a href="${escapeHtml(img.url)}" target="_blank" rel="noopener" style="display:block;text-decoration:none;border-radius:12px;overflow:hidden;border:1px solid #FCD34D;background:#ffffff;">
                <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.fileName || 'Update photo')}" style="display:block;width:100%;max-height:150px;object-fit:cover;border:0;">
              </a>
            </td>`).join('')}
        </tr>
      </table>
    </div>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>${escapeHtml(heading)}</title>
  <style>
    @keyframes fixflyShimmer {
      0% { background-position: 0% 50%; }
      50% { background-position: 100% 50%; }
      100% { background-position: 0% 50%; }
    }
    @keyframes fixflyPulse {
      0%, 100% { transform: scale(1); opacity: 1; }
      50% { transform: scale(1.35); opacity: 0.6; }
    }
    @keyframes fixflyFloat {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-3px); }
    }
    @keyframes fixflyFadeUp {
      0% { opacity: 0; transform: translateY(10px); }
      100% { opacity: 1; transform: translateY(0px); }
    }
    .fixfly-accent-bar {
      background: linear-gradient(90deg, #36BDF5, #0879D1, #10B981, #36BDF5);
      background-size: 260% 100%;
      animation: fixflyShimmer 5s ease infinite;
    }
    .fixfly-pulse-dot {
      display: inline-block;
      animation: fixflyPulse 1.8s ease-in-out infinite;
    }
    .fixfly-float {
      animation: fixflyFloat 2.6s ease-in-out infinite;
    }
    .fixfly-card-in {
      animation: fixflyFadeUp 0.6s ease-out both;
    }
    .fixfly-cta-btn {
      background: linear-gradient(135deg, ${theme.accent} 0%, ${theme.accentEnd} 100%);
      background-size: 200% 100%;
      animation: fixflyShimmer 4s ease infinite;
    }
    @media only screen and (max-width: 600px) {
      .fixfly-wrap { margin: 8px auto !important; border-radius: 18px !important; }
      .fixfly-pad { padding: 20px 18px !important; }
      .fixfly-hero-title { font-size: 19px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:12px;background:#EEF3F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF3F9;">
    <tr>
      <td align="center">
        <table role="presentation" class="fixfly-wrap fixfly-card-in" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:16px auto;background:#FFFFFF;border-radius:24px;border:1px solid #DCE5F2;overflow:hidden;box-shadow:0 16px 40px rgba(16,36,62,0.10);">
          <!-- Animated Top Brand Ribbon -->
          <tr>
            <td class="fixfly-accent-bar" style="height:5px;background:linear-gradient(90deg,#36BDF5,#0879D1,#10B981);font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Premium Branded Gradient Hero Header -->
          <tr>
            <td class="fixfly-pad" style="background:linear-gradient(135deg,#0B192C 0%,#10243E 58%,#084C8D 100%);padding:24px 28px 26px;color:#FFFFFF;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="background:#FFFFFF;border-radius:12px;padding:5px 10px;">
                          <img src="https://fixfly.in/fixfly-logo.png" alt="Fixfly" height="28" style="display:block;height:28px;width:auto;border:0;">
                        </td>
                        <td style="padding-left:10px;">
                          <div style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:#36BDF5;text-transform:uppercase;">FIXFLY INNOVATIONS</div>
                          <div style="font-size:10px;color:#CBD5E1;margin-top:1px;">Doorstep Laptop &amp; PC Experts</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.22);border-radius:999px;padding:5px 12px;font-size:11px;font-weight:800;color:#FFFFFF;white-space:nowrap;">
                      <span class="fixfly-pulse-dot" style="width:7px;height:7px;border-radius:50%;background:${theme.dot};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(statusStr)}
                    </span>
                  </td>
                </tr>
              </table>

              <div style="margin-top:20px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.12);">
                <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#7DD3FC;text-transform:uppercase;margin-bottom:6px;">${theme.icon} &nbsp;${theme.tag}</div>
                <h1 class="fixfly-hero-title" style="margin:0;font-size:22px;line-height:1.3;font-weight:800;color:#FFFFFF;">${escapeHtml(heading)}</h1>
              </div>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td class="fixfly-pad" style="padding:26px 28px 24px;font-size:14px;line-height:1.65;color:#1E293B;">
              <p style="margin:0 0 10px;font-size:15px;">Hello <strong style="color:#0B192C;">${escapeHtml(customerName || 'Customer')}</strong>,</p>
              <p style="margin:0 0 20px;color:#475569;font-size:14px;">${escapeHtml(bodyText)}</p>

              <!-- 4-Step Visual Progress Stepper -->
              ${progressHtml}

              <!-- Structured Booking Details Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:16px;margin-bottom:22px;overflow:hidden;">
                <tr>
                  <td style="padding:12px 16px;background:#F1F5F9;border-bottom:1px solid #E2E8F0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="font-size:11px;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:0.7px;">Booking Summary</td>
                        <td align="right">
                          <span style="display:inline-block;background:#10243E;color:#FFFFFF;font-family:'SFMono-Regular',Consolas,monospace;font-size:12px;font-weight:800;padding:4px 10px;border-radius:8px;">${escapeHtml(code)}</span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;">
                      <tr>
                        <td style="padding:6px 0;color:#64748B;width:36%;vertical-align:top;">Device / Model</td>
                        <td style="padding:6px 0;color:#0F172A;font-weight:700;text-align:right;">${escapeHtml(deviceLabel || 'Computer / Laptop')}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;color:#64748B;border-top:1px solid #E2E8F0;vertical-align:top;">Issue Reported</td>
                        <td style="padding:6px 0;color:#334155;font-weight:600;text-align:right;border-top:1px solid #E2E8F0;">${escapeHtml(issueSummary || 'Service Request')}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;color:#64748B;border-top:1px solid #E2E8F0;vertical-align:top;">Schedule Slot</td>
                        <td style="padding:6px 0;color:#0F172A;font-weight:700;text-align:right;border-top:1px solid #E2E8F0;">${escapeHtml(slotLabel || 'Flexible / Earliest Available')}</td>
                      </tr>
                      ${engineerName ? `
                      <tr>
                        <td style="padding:6px 0;color:#64748B;border-top:1px solid #E2E8F0;vertical-align:top;">Assigned Engineer</td>
                        <td style="padding:6px 0;color:#0879D1;font-weight:800;text-align:right;border-top:1px solid #E2E8F0;">${escapeHtml(engineerName)}</td>
                      </tr>` : ''}
                      <tr>
                        <td style="padding:8px 0 2px;color:#64748B;border-top:1px solid #E2E8F0;vertical-align:middle;">Current Status</td>
                        <td style="padding:8px 0 2px;text-align:right;border-top:1px solid #E2E8F0;">
                          <span style="display:inline-block;background:${theme.badgeBg};color:${theme.badgeText};font-size:11px;font-weight:800;padding:4px 11px;border-radius:999px;">${escapeHtml(statusStr)}</span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Optional Reschedule Photos Strip -->
              ${photosHtml}

              <!-- Single Animated CTA Button (Clean, Zero Raw URL) -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 10px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(safeUrl)}" class="fixfly-cta-btn" style="display:inline-block;background:${theme.accent};color:#FFFFFF;text-decoration:none;font-weight:800;font-size:14px;letter-spacing:0.2px;padding:14px 32px;border-radius:14px;box-shadow:0 8px 20px rgba(8,121,209,0.28);">
                      ${escapeHtml(ctaLabel || 'View Booking Details & Live Status →')}
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- 3-Column Trust Strip -->
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:14px 20px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:11px;color:#475569;text-align:center;">
                <tr>
                  <td width="33%" style="font-weight:700;">⚡ Doorstep Experts</td>
                  <td width="34%" style="font-weight:700;border-left:1px solid #E2E8F0;border-right:1px solid #E2E8F0;">🛡️ Genuine Warranty</td>
                  <td width="33%" style="font-weight:700;">💬 Instant Support</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#0B192C;padding:18px 24px;text-align:center;color:#94A3B8;font-size:12px;line-height:1.6;">
              <div style="color:#FFFFFF;font-weight:800;font-size:13px;margin-bottom:4px;">Fixfly Innovations Pvt. Ltd. — <span style="color:#36BDF5;">We Fix, You Fly</span></div>
              <div>Helpline: <a href="tel:+919931354354" style="color:#E2E8F0;text-decoration:none;font-weight:700;">+91 99313 54354</a> &nbsp;•&nbsp; Email: <a href="mailto:info@fixfly.in" style="color:#E2E8F0;text-decoration:none;font-weight:700;">info@fixfly.in</a> &nbsp;•&nbsp; <a href="https://fixfly.in" style="color:#36BDF5;text-decoration:none;font-weight:700;">fixfly.in</a></div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function notifyBookingEvent(eventKey, {
  booking,
  customer,
  invoice = null,
  accessUrl = '',
  accessLink = null,
  invoiceLink = '',
  extraNote = '',
  pdfBuffer = null,
  rescheduleImages = [],
  warrantyClaim = null,
  req = null
}) {
  const results = {
    email: { channel: 'email', status: 'skipped', reason: 'No email address provided.' },
    whatsapp: { channel: 'whatsapp', status: 'skipped', reason: 'No WhatsApp number provided.' },
    adminEmail: null
  };

  const publicSettings = await db.getPublicSettings().catch(() => DEFAULT_PUBLIC_SETTINGS);
  const adminContact = String((publicSettings && publicSettings.helplinePhone) || DEFAULT_PUBLIC_SETTINGS.helplinePhone || '+91 9931354354').trim();

  const code = booking.bookingCode;
  const originalCode = booking.originalBookingCode || code;
  const bookingTypeLabel = booking.bookingType || (booking.isWarrantySupport ? 'Warranty Support' : 'Standard Service');
  const warrantyClaimCode = booking.warrantyClaimCode || (warrantyClaim && warrantyClaim.claimCode) || '-';
  const coveredItemName = booking.coveredItemName || (warrantyClaim && warrantyClaim.coveredItemName) || '-';
  const deviceLabel = booking.deviceModel
    ? (booking.deviceCategory && booking.deviceCategory !== 'General Device'
        ? `${booking.deviceCategory} — ${booking.deviceModel}`
        : booking.deviceModel)
    : (booking.deviceCategory || 'Computer / Device');
  const issueText = booking.issueSummary || 'General service / inspection';
  const dateLabel = booking.preferredDate
    ? formatDisplayDate(booking.preferredDate)
    : (booking.preferredDateLabel || 'Flexible / Earliest Available');
  const timeLabel = booking.preferredTime || 'Flexible Slot';
  const slot = booking.preferredDate
    ? `${dateLabel}${booking.preferredTime ? ' (' + booking.preferredTime + ')' : ''}`
    : dateLabel;

  // CRITICAL: Reuse exact existing Passwordless Direct Booking Access URL generation logic already used in Email
  const customerForLink = Object.assign({
    id: (customer && customer.id) || booking.customerId || '',
    name: (customer && customer.name) || booking.customerName || 'Fixfly Customer',
    phoneE164: (customer && customer.phoneE164) || booking.customerPhoneE164 || '',
    phoneDisplay: (customer && customer.phoneDisplay) || booking.customerPhone || '',
    email: (customer && customer.email) || booking.customerEmail || ''
  }, customer || {});
  const directLink = (accessLink && accessLink.url)
    ? accessLink
    : auth.createDirectBookingTrackLink(customerForLink, booking, req);
  const trackingUrl = accessUrl || directLink.url;
  const bookingTrackCode = directLink.shortCode || code || '';
  const bookingTrackPath = bookingTrackCode ? `t/${bookingTrackCode}` : '';
  const bookingAccessToken = directLink.rawToken || '';

  const resolvedInvoiceUrl = invoiceLink || trackingUrl;
  const custName = (customer && customer.name) || booking.customerName || 'Customer';
  const custPhoneDisplay = (customer && (customer.phoneDisplay || customer.phoneE164)) || booking.customerPhone || booking.customerPhoneE164 || '-';

  const engLabel = booking.assignedEngineerName
    ? `${booking.assignedEngineerName}${booking.assignedEngineerPhoneShared ? ' (' + booking.assignedEngineerPhoneShared + ')' : ''}`
    : 'Fixfly Engineer';
  const engPhone = booking.assignedEngineerPhoneShared || adminContact;
  const statusNow = booking.status || 'Confirmed';
  const paymentAmountStr = invoice
    ? formatInr(invoice.amountPaid > 0 ? invoice.amountPaid : invoice.grandTotal)
    : (booking.grandTotal ? formatInr(booking.grandTotal) : 'Rs. 0');
  const invoiceNumStr = (invoice && invoice.invoiceNumber) || booking.invoiceNumber || code;
  const reasonStr = extraNote || booking.cancellationReason || 'Booking updated';

  const variableContext = {
    customerName: custName,
    bookingId: code,
    originalBookingId: originalCode,
    bookingType: bookingTypeLabel,
    warrantyClaimCode,
    coveredItemName,
    deviceModel: deviceLabel,
    issue: issueText,
    bookingDate: dateLabel,
    bookingTime: timeLabel,
    engineerName: engLabel,
    engineerPhone: engPhone,
    status: statusNow,
    reason: reasonStr,
    paymentAmount: paymentAmountStr,
    invoiceNumber: invoiceNumStr,
    adminContact,
    customerPhone: custPhoneDisplay,
    bookingTrackCode,
    bookingTrackPath,
    bookingAccessToken,
    taskLink: trackingUrl
  };

  const copyMap = {
    newbooking: {
      heading: `Booking Registered (${code})`,
      subject: `Fixfly Booking ${code} — ${deviceLabel}`,
      bodyText: `Your Fixfly doorstep service task has been registered. You can track live status and view full booking details anytime using the button below.`,
      text: `Hello ${custName}, your Fixfly booking ${code} is registered.\nDevice: ${deviceLabel}\nIssue: ${issueText}\nSchedule: ${slot}\nView My Booking: ${trackingUrl}\nHelpline: ${adminContact}`,
      ctaLabel: 'View My Booking →'
    },
    booking_confirmed: {
      heading: `Booking Registered (${code})`,
      subject: `Fixfly Booking ${code} — ${deviceLabel}`,
      bodyText: `Your Fixfly doorstep service task has been registered. You can track live status and view full booking details anytime using the button below.`,
      text: `Hello ${custName}, your Fixfly booking ${code} is registered.\nDevice: ${deviceLabel}\nIssue: ${issueText}\nSchedule: ${slot}\nView My Booking: ${trackingUrl}\nHelpline: ${adminContact}`,
      ctaLabel: 'View My Booking →'
    },
    admin_created_task: {
      heading: `Service Task Created (${code})`,
      subject: `Fixfly Service Task ${code} — ${deviceLabel}`,
      bodyText: `Fixfly team has created a doorstep repair task for your device. You can track live status and view full booking details anytime using the button below.`,
      text: `Hello ${custName}, your Fixfly service task ${code} has been created.\nDevice: ${deviceLabel}\nIssue: ${issueText}\nSchedule: ${slot}\nView My Booking: ${trackingUrl}\nHelpline: ${adminContact}`,
      ctaLabel: 'View My Booking →'
    },
    warranty_support_booking: {
      heading: `Warranty Support Booking Confirmed (${code})`,
      subject: `Fixfly Warranty Support Booking ${code} (Ref: ${originalCode})`,
      bodyText: `Your warranty claim (${warrantyClaimCode}) has been logged and a dedicated Warranty Support Booking ${code} has been created (Original Booking: ${originalCode} • Covered Item: ${coveredItemName}). Track live status anytime below.`,
      text: `Hello ${custName}, your Fixfly Warranty Support Booking ${code} has been booked (Ref Original Booking: ${originalCode}, Item: ${coveredItemName}).\nDevice: ${deviceLabel}\nIssue: ${issueText}\nView My Booking: ${trackingUrl}\nHelpline: ${adminContact}`,
      ctaLabel: 'View My Booking →'
    },
    service_started: {
      heading: `Repair Service Started (${code})`,
      subject: `Repair In Progress: ${code} — Fixfly Innovations`,
      bodyText: `Your Fixfly repair booking ${code} is now In Progress.${booking.assignedEngineerName ? ' Assigned Engineer: ' + engLabel + '.' : ''}${extraNote ? ' ' + extraNote : ''} Track live progress anytime below.`,
      text: `Hello ${custName}, your Fixfly repair ${code} (${deviceLabel}) has started (In Progress). Engineer: ${engLabel}. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    booking_status_updated: {
      heading: `Booking Status Updated: ${statusNow} (${code})`,
      subject: `Booking ${code} Status: ${statusNow} — Fixfly Innovations`,
      bodyText: `Your Fixfly service booking ${code} status is now "${statusNow}".${booking.assignedEngineerName ? ' Assigned Engineer: ' + engLabel + '.' : ''}${extraNote ? ' ' + extraNote : ''} You can track live updates anytime below.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) status is now ${statusNow}.${booking.assignedEngineerName ? ' Engineer: ' + engLabel + '.' : ''} View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    engineer_assigned: {
      heading: `Engineer Assigned (${code})`,
      subject: `Engineer Assigned for Booking ${code} — Fixfly Innovations`,
      bodyText: `${booking.assignedEngineerName ? `Fixfly engineer ${engLabel} has been assigned to your doorstep booking ${code}.` : `Your Fixfly booking ${code} has been updated.`}${extraNote ? ' ' + extraNote : ''} View live booking details below.`,
      text: `Hello ${custName}, engineer ${engLabel} has been assigned to your Fixfly booking ${code} (${deviceLabel}). Status: ${statusNow}. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    booking_rescheduled: {
      heading: `Booking Rescheduled (${code})`,
      subject: `Booking Rescheduled: ${code} — Fixfly Innovations`,
      bodyText: `Your Fixfly booking ${code} has been rescheduled to ${slot}. Reason: ${extraNote || 'Schedule updated'}.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) has been rescheduled to ${slot}. Reason: ${extraNote || '-'}. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    booking_cancelled: {
      heading: `Booking Cancelled (${code})`,
      subject: `Booking Cancelled: ${code} — Fixfly Innovations`,
      bodyText: `Your Fixfly booking ${code} has been cancelled. Reason: ${extraNote || 'Cancelled'}.`,
      text: `Hello ${custName}, your Fixfly booking ${code} (${deviceLabel}) has been cancelled. Reason: ${extraNote || '-'}. View My Booking: ${trackingUrl} | Helpline: ${adminContact}.`,
      ctaLabel: 'View My Booking →'
    },
    booking_completed: {
      heading: `Service Completed & Invoice Ready (${code})`,
      subject: `Service Completed${invoice ? ` & Standard Invoice ${invoice.invoiceNumber}` : ''} (${code}) — Fixfly`,
      bodyText: invoice
        ? `Your Fixfly repair ${code} is completed. Total: ${formatInr(invoice.grandTotal)}, Paid: ${formatInr(invoice.amountPaid)}, Balance: ${formatInr(invoice.balanceDue)}.`
        : `Your Fixfly repair ${code} has been marked Completed. View details and warranty anytime using the button below.`,
      text: invoice
        ? `Hello ${custName}, your Fixfly repair ${code} (${deviceLabel}) is completed. Total: ${formatInr(invoice.grandTotal)}. Paid: ${formatInr(invoice.amountPaid)}. Balance: ${formatInr(invoice.balanceDue)}. View My Booking: ${trackingUrl}`
        : `Hello ${custName}, your Fixfly repair ${code} (${deviceLabel}) is completed. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    payment_completed: {
      heading: `Payment Confirmed (${code})`,
      subject: `Payment Update for Invoice ${invoice ? invoice.invoiceNumber : code} — Fixfly Innovations`,
      bodyText: `Payment update recorded for booking ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : paymentAmountStr}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : 'Rs. 0'}.`,
      text: `Hello ${custName}, payment recorded for ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : paymentAmountStr}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : 'Rs. 0'}. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    },
    payment_update: {
      heading: `Payment Update (${code})`,
      subject: `Payment Update for Invoice ${invoice ? invoice.invoiceNumber : code} — Fixfly Innovations`,
      bodyText: `Payment update recorded for booking ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : paymentAmountStr}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : 'Rs. 0'}.`,
      text: `Hello ${custName}, payment update recorded for ${code}. Paid: ${invoice ? formatInr(invoice.amountPaid) : paymentAmountStr}, Balance Due: ${invoice ? formatInr(invoice.balanceDue) : 'Rs. 0'}. View My Booking: ${trackingUrl}`,
      ctaLabel: 'View My Booking →'
    }
  };

  const cfg = copyMap[eventKey] || {
    heading: `Fixfly Service Update (${code})`,
    subject: `Fixfly Service Update: ${code}`,
    bodyText: `There is an update on your booking ${code}. ${extraNote || ''}`.trim(),
    text: `Hello ${custName}, there is an update on booking ${code}. ${extraNote || ''} View My Booking: ${trackingUrl}`,
    ctaLabel: 'View My Booking →'
  };

  const attachments = (eventKey === 'booking_completed' && pdfBuffer && invoice)
    ? [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
    : [];

  const recipientEmail = normalizeEmail((customer && customer.email) || (booking && booking.customerEmail) || '');
  const recipientPhoneE164 = (customer && customer.phoneE164)
    || (booking && booking.customerPhoneE164)
    || normalizePhone((customer && customer.phoneDisplay) || (booking && booking.customerPhone) || '').e164
    || '';
  const recipientDigits10 = normalizePhone(recipientPhoneE164).digits10 || '';

  if (recipientEmail) {
    results.email = await dispatchEmail({
      bookingId: booking.id,
      customerId: (customer && customer.id) || booking.customerId || null,
      templateKey: eventKey,
      to: recipientEmail,
      subject: cfg.subject,
      text: cfg.text,
      html: buildBrandedEmailHtml({
        eventKey,
        heading: cfg.heading,
        customerName: custName,
        code,
        deviceLabel,
        issueSummary: issueText,
        slotLabel: slot,
        statusLabel: statusNow,
        engineerName: booking.assignedEngineerName ? engLabel : '',
        bodyText: cfg.bodyText,
        trackingUrl,
        ctaLabel: cfg.ctaLabel,
        rescheduleImages
      }),
      attachments
    });
  }

  // STRICT 6-TEMPLATE WHATSAPP DISPATCH: Only send WhatsApp if event maps to one of the 6 approved templates.
  const approvedWhatsappTemplate = resolveCanonicalTemplateKey(eventKey);
  const stateSig = approvedWhatsappTemplate === 'booking_rescheduled'
    ? `${booking.preferredDate || ''}_${booking.preferredTime || ''}`
    : approvedWhatsappTemplate === 'engineer_assigned'
      ? `${booking.assignedEngineerId || ''}_${booking.assignedEngineerName || ''}`
      : approvedWhatsappTemplate === 'warranty_support_booking'
        ? `${booking.warrantyClaimId || booking.id}`
        : `${statusNow}`;

  if (recipientPhoneE164 && booking.whatsappOptIn !== false) {
    if (approvedWhatsappTemplate && ALLOWED_WHATSAPP_TEMPLATE_KEYS.has(approvedWhatsappTemplate)) {
      results.whatsapp = await dispatchWhatsApp({
        bookingId: booking.id,
        customerId: (customer && customer.id) || booking.customerId || null,
        templateKey: approvedWhatsappTemplate,
        toPhoneE164: recipientPhoneE164,
        variableContext,
        fallbackText: cfg.text,
        ctaUrl: trackingUrl,
        ctaLabel: 'View My Booking',
        dedupeKey: `${booking.id}:${approvedWhatsappTemplate}:${recipientDigits10}:${stateSig}`
      });
    } else {
      results.whatsapp = {
        channel: 'whatsapp',
        provider: 'fast2sms',
        templateKey: eventKey,
        status: 'skipped',
        reason: 'WhatsApp notifications are strictly limited to the 6 approved templates.'
      };
    }
  }

  const resolvedNotifCfg = await getResolvedNotificationConfig();
  const adminAlertTo = resolvedNotifCfg.adminAlertEmails || 'fixfly.in@gmail.com';
  const adminAlertFrom = (resolvedNotifCfg.emailFrom && resolvedNotifCfg.emailFrom.toLowerCase().includes('info@fixfly.in'))
    ? resolvedNotifCfg.emailFrom
    : 'Fixfly Innovations <info@fixfly.in>';
  if ((eventKey === 'booking_confirmed' || eventKey === 'admin_created_task' || eventKey === 'newbooking' || eventKey === 'warranty_support_booking') && adminAlertTo) {
    const alertLabel = eventKey === 'warranty_support_booking' ? 'New Warranty Support Task Received' : 'New Task Received';
    const addressDisplay = String(booking.serviceAddress || '').trim() || 'Not provided';
    const emailDisplay = recipientEmail || 'Not provided';
    const adminBodyText = `${alertLabel}! Customer ${custName} (${custPhoneDisplay}${recipientEmail ? ', ' + recipientEmail : ''}) booked a service for ${deviceLabel}. Address: ${addressDisplay}. Issue: ${issueText}.`;
    results.adminEmail = await dispatchEmail({
      bookingId: booking.id,
      customerId: (customer && customer.id) || booking.customerId || null,
      templateKey: 'admin_new_booking',
      from: adminAlertFrom,
      replyTo: 'info@fixfly.in',
      to: adminAlertTo,
      subject: `New Task Received: ${code} — ${custName} (${deviceLabel})`,
      text: `${alertLabel}: ${code}${booking.originalBookingCode ? ` (Ref: ${booking.originalBookingCode})` : ''}\nCustomer: ${custName}\nPhone: ${custPhoneDisplay}\nEmail: ${emailDisplay}\nAddress: ${addressDisplay}\nDevice: ${deviceLabel}\nIssue: ${issueText}\nSlot: ${slot}\nOpen Admin Panel: https://fixfly.in/admin`,
      html: buildBrandedEmailHtml({
        eventKey,
        heading: `${alertLabel} (${code})`,
        customerName: 'Fixfly Admin Team',
        code,
        deviceLabel,
        issueSummary: `${issueText} | Customer: ${custName} (${custPhoneDisplay}) | Address: ${addressDisplay}`,
        slotLabel: slot,
        statusLabel: statusNow,
        bodyText: adminBodyText,
        trackingUrl: 'https://fixfly.in/admin',
        ctaLabel: 'Open Fixfly Admin Panel →'
      })
    });
  }

  return results;
}

async function sendTestNotification({ channel, to, templateKey = 'newbooking', sampleVariables = {}, req = null }) {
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
    if (!phone.e164 || !phone.digits10) {
      throw new Error('Enter a valid 10-digit WhatsApp mobile number to send test message.');
    }
    const canonicalKey = resolveCanonicalTemplateKey(templateKey || 'newbooking');
    if (!canonicalKey || !ALLOWED_WHATSAPP_TEMPLATE_KEYS.has(canonicalKey)) {
      throw new Error(`Template "${templateKey}" is not permitted. Allowed templates: newbooking, engineer_assigned, booking_cancelled, booking_rescheduled, booking_completed, warranty_support_booking.`);
    }
    const publicSettings = await db.getPublicSettings().catch(() => DEFAULT_PUBLIC_SETTINGS);
    const adminContact = String((publicSettings && publicSettings.helplinePhone) || '+91 9931354354').trim();

    // Reuse an existing real booking if present so the test View My Booking link is live & clickable;
    // otherwise generate a proper Direct Booking Access link using auth.createDirectBookingTrackLink (never generic /my-bookings).
    const existingBookings = await db.listCollection('bookings').catch(() => []);
    existingBookings.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const sampleBooking = existingBookings[0] || {
      id: 'bkg_test_sample',
      bookingCode: 'FF-2026-0001',
      customerId: 'cust_test_sample',
      customerName: 'Fixfly Test User',
      customerPhone: phone.display || phone.e164,
      customerPhoneE164: phone.e164,
      customerEmail: 'info@fixfly.in',
      deviceCategory: 'Laptop',
      deviceModel: 'HP Pavilion 15',
      issueSummary: 'Screen & Service Check',
      status: 'Confirmed'
    };
    const sampleCustomer = {
      id: sampleBooking.customerId || 'cust_test_sample',
      name: sampleBooking.customerName || 'Fixfly Test User',
      phoneE164: sampleBooking.customerPhoneE164 || phone.e164,
      phoneDisplay: sampleBooking.customerPhone || phone.display || phone.e164,
      email: sampleBooking.customerEmail || 'info@fixfly.in'
    };
    const sampleDirectLink = auth.createDirectBookingTrackLink(sampleCustomer, sampleBooking, req);
    const sampleCode = sampleBooking.bookingCode || 'FF-2026-0001';

    const defaultSamples = {
      customerName: sampleCustomer.name || 'Fixfly Test User',
      bookingId: sampleCode,
      originalBookingId: sampleBooking.originalBookingCode || sampleCode,
      bookingType: canonicalKey === 'warranty_support_booking' ? 'Warranty Support' : 'Standard Service',
      warrantyClaimCode: sampleBooking.warrantyClaimCode || 'FF-WC-2026-0001',
      coveredItemName: sampleBooking.coveredItemName || 'Laptop Battery',
      deviceModel: sampleBooking.deviceModel ? `${sampleBooking.deviceCategory || 'Laptop'} — ${sampleBooking.deviceModel}` : (sampleBooking.deviceCategory || 'Laptop — HP Pavilion 15'),
      issue: sampleBooking.issueSummary || 'Screen & Service Check',
      bookingDate: formatDisplayDate(sampleBooking.preferredDate || new Date().toISOString().slice(0, 10)),
      bookingTime: sampleBooking.preferredTime || '12:00 PM - 3:00 PM',
      engineerName: sampleBooking.assignedEngineerName || 'Fixfly Engineer',
      engineerPhone: sampleBooking.assignedEngineerPhoneShared || adminContact,
      status: sampleBooking.status || 'Confirmed',
      reason: 'Scheduled test verification',
      paymentAmount: sampleBooking.grandTotal ? formatInr(sampleBooking.grandTotal) : 'Rs. 1,499',
      invoiceNumber: sampleBooking.invoiceNumber || 'FF-INV-2026-0001',
      adminContact,
      customerPhone: phone.display || phone.e164,
      bookingTrackCode: sampleDirectLink.shortCode || sampleCode,
      bookingTrackPath: `t/${sampleDirectLink.shortCode || sampleCode}`,
      bookingAccessToken: sampleDirectLink.rawToken || '',
      taskLink: sampleDirectLink.url
    };
    const mergedContext = Object.assign({}, defaultSamples, sampleVariables && typeof sampleVariables === 'object' ? sampleVariables : {});

    return dispatchWhatsApp({
      templateKey: canonicalKey,
      toPhoneE164: phone.e164,
      variableContext: mergedContext,
      ctaUrl: mergedContext.taskLink,
      ctaLabel: 'View My Booking',
      fallbackText: `Fixfly Fast2SMS WhatsApp Test (${canonicalKey}) — Booking ${mergedContext.bookingId}: ${mergedContext.taskLink}`,
      skipDedupe: true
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

function renderPlainAdminNoteEmailHtml(rawNote) {
  const clean = String(rawNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!clean) return '';
  return `<div style="margin:0;font-size:13px;font-weight:700;color:#DC2626;line-height:1.55;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(clean)}</div>`;
}

function buildEngineerAssignmentEmailHtml({
  engineerName = 'Engineer',
  code = '',
  customerName = 'Customer',
  deviceLabel = 'Laptop / Computer',
  issueSummary = 'Service / Inspection',
  slotLabel = 'Flexible / Earliest Available',
  serviceAddress = '',
  adminNote = '',
  viewTaskUrl = 'https://fixfly.in/vendor'
}) {
  const safeUrl = viewTaskUrl || 'https://fixfly.in/vendor';
  const renderedAdminNote = renderPlainAdminNoteEmailHtml(adminNote);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <title>New Task Assigned: ${escapeHtml(code)}</title>
  <style>
    @keyframes fixflyShimmer {
      0% { background-position: 0% 50%; }
      50% { background-position: 100% 50%; }
      100% { background-position: 0% 50%; }
    }
    .fixfly-accent-bar {
      background: linear-gradient(90deg, #06B6D4, #2563EB, #7C3AED, #10B981, #06B6D4);
      background-size: 300% 100%;
      animation: fixflyShimmer 5s ease infinite;
    }
    @media only screen and (max-width: 600px) {
      .fixfly-wrap { margin: 6px auto !important; border-radius: 20px !important; }
      .fixfly-pad { padding: 20px 16px !important; }
      .fixfly-title { font-size: 21px !important; }
      .fixfly-cta { display: block !important; padding: 15px 20px !important; font-size: 15px !important; }
      .fixfly-step-cell { display: block !important; width: 100% !important; padding: 6px 0 !important; border-right: 0 !important; }
    }
  </style>
</head>
<body style="margin:0;padding:12px;background:#EAF1FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EAF1FA;">
    <tr>
      <td align="center">
        <table role="presentation" class="fixfly-wrap" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:14px auto;background:#FFFFFF;border-radius:26px;border:1px solid #D5E2F2;overflow:hidden;box-shadow:0 20px 48px rgba(11,31,58,0.14);">
          <tr>
            <td class="fixfly-accent-bar" style="height:6px;background:linear-gradient(90deg,#06B6D4,#2563EB,#7C3AED,#10B981);font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td class="fixfly-pad" style="background:linear-gradient(135deg,#071629 0%,#0E2A4D 52%,#0B57A4 85%,#0284C7 100%);padding:26px 28px 28px;color:#FFFFFF;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="background:#FFFFFF;border-radius:14px;padding:6px 11px;box-shadow:0 6px 16px rgba(0,0,0,0.22);">
                          <img src="https://fixfly.in/fixfly-logo.png" alt="Fixfly" height="28" style="display:block;height:28px;width:auto;border:0;">
                        </td>
                        <td style="padding-left:12px;">
                          <div style="font-size:11px;font-weight:900;letter-spacing:1.4px;color:#67E8F9;text-transform:uppercase;">FIXFLY DISPATCH</div>
                          <div style="font-size:10.5px;color:#CBD5E1;margin-top:2px;font-weight:600;">Official Engineer Assignment</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background:linear-gradient(135deg,#10B981,#059669);border:1px solid rgba(167,243,208,0.65);border-radius:999px;padding:6px 13px;font-size:11px;font-weight:800;color:#FFFFFF;white-space:nowrap;">
                      ● NEW TASK
                    </span>
                  </td>
                </tr>
              </table>

              <div style="margin-top:22px;padding-top:20px;border-top:1px solid rgba(255,255,255,0.14);">
                <div style="display:inline-block;background:rgba(56,189,248,0.18);border:1px solid rgba(125,211,252,0.40);border-radius:999px;padding:4px 11px;font-size:10.5px;font-weight:800;letter-spacing:1px;color:#BAE6FD;text-transform:uppercase;margin-bottom:10px;">
                  🛠️ &nbsp;ACTION REQUIRED • SERVICE VISIT
                </div>
                <h1 class="fixfly-title" style="margin:0 0 8px;font-size:24px;line-height:1.25;font-weight:900;color:#FFFFFF;">New Task Assigned to You</h1>
                <p style="margin:0;font-size:13.5px;line-height:1.5;color:#E0F2FE;">
                  Booking <strong style="color:#FFFFFF;font-family:'SFMono-Regular',Consolas,monospace;background:rgba(255,255,255,0.16);padding:2px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.22);">${escapeHtml(code)}</strong> is ready in your Fixfly Vendor App. Tap <strong>View Task</strong> below to open details &amp; accept immediately.
                </p>
              </div>
            </td>
          </tr>
          <tr>
            <td class="fixfly-pad" style="padding:24px 28px 22px;font-size:14px;line-height:1.6;color:#1E293B;">
              <p style="margin:0 0 18px;font-size:15px;color:#334155;">
                Hello <strong style="color:#0B1F3A;">${escapeHtml(engineerName || 'Engineer')}</strong>, a new doorstep repair job has been assigned to you:
              </p>

              <!-- Primary CTA Above the Fold -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;background:linear-gradient(135deg,#EFF6FF 0%,#ECFEFF 100%);border:1px solid #BAE6FD;border-radius:18px;">
                <tr>
                  <td align="center" style="padding:18px 18px 16px;">
                    <a href="${escapeHtml(safeUrl)}" class="fixfly-cta" style="display:inline-block;background:linear-gradient(135deg,#0879D1 0%,#2563EB 55%,#4F46E5 100%);color:#FFFFFF;text-decoration:none;font-weight:900;font-size:15px;letter-spacing:0.25px;padding:15px 38px;border-radius:14px;box-shadow:0 10px 24px rgba(37,99,235,0.34);border:1px solid rgba(255,255,255,0.25);">
                      🚀 &nbsp;View Task &amp; Open App &rarr;
                    </a>
                    <div style="margin-top:9px;font-size:11.5px;color:#475569;font-weight:600;">
                      No login needed &bull; Opens Fixfly Vendor App directly (or prompts instant install)
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Customer & Device Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:14px;">
                <tr>
                  <td style="background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #2563EB;border-radius:14px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;">
                      <tr>
                        <td style="padding:5px 0;color:#64748B;width:36%;font-weight:600;">👤 Customer</td>
                        <td style="padding:5px 0;color:#0B1F3A;font-weight:800;text-align:right;font-size:13.5px;word-break:break-word;">${escapeHtml(customerName || 'Customer')}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;color:#64748B;border-top:1px dashed #CBD5E1;font-weight:600;">💻 Device / Model</td>
                        <td style="padding:6px 0;color:#0369A1;font-weight:800;text-align:right;border-top:1px dashed #CBD5E1;word-break:break-word;">${escapeHtml(deviceLabel)}</td>
                      </tr>
                      <tr>
                        <td style="padding:6px 0;color:#64748B;border-top:1px dashed #CBD5E1;font-weight:600;vertical-align:top;">🛠️ Issue Reported</td>
                        <td style="padding:6px 0;color:#B45309;font-weight:700;text-align:right;border-top:1px dashed #CBD5E1;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(issueSummary)}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Schedule & Address Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:16px;">
                <tr>
                  <td style="background:#F0FDF4;border:1px solid #BBF7D0;border-left:4px solid #059669;border-radius:14px;padding:14px 16px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;">
                      <tr>
                        <td style="padding:4px 0;color:#065F46;width:36%;font-weight:700;">🕒 Visit Schedule</td>
                        <td style="padding:4px 0;color:#064E3B;font-weight:800;text-align:right;">${escapeHtml(slotLabel)}</td>
                      </tr>
                      ${serviceAddress ? `
                      <tr>
                        <td style="padding:6px 0 2px;color:#065F46;border-top:1px dashed #86EFAC;font-weight:700;vertical-align:top;">📍 Service Address</td>
                        <td style="padding:6px 0 2px;color:#0F172A;font-weight:700;text-align:right;border-top:1px dashed #86EFAC;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(serviceAddress)}</td>
                      </tr>` : ''}
                    </table>
                  </td>
                </tr>
              </table>

              ${renderedAdminNote ? `
              <!-- Admin Note Card (Red Highlight, Overflow-Safe) -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid #FECDD3;border-left:4px solid #DC2626;border-radius:14px;overflow:hidden;table-layout:fixed;">
                <tr>
                  <td style="background:#FFF1F2;padding:12px 15px;word-break:break-word;overflow-wrap:anywhere;">
                    <div style="font-size:10px;font-weight:900;color:#BE123C;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">📌 Admin Note</div>
                    ${renderedAdminNote}
                  </td>
                </tr>
              </table>` : ''}

              <!-- Compact 3-Step Vendor Guide -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:14px;margin:0 0 18px;">
                <tr>
                  <td class="fixfly-step-cell" width="33.3%" align="center" style="padding:12px 8px;border-right:1px solid #E2E8F0;">
                    <div style="font-size:16px;margin-bottom:2px;">1️⃣</div>
                    <div style="font-size:11px;font-weight:800;color:#0B1F3A;">Tap View Task</div>
                    <div style="font-size:10px;color:#64748B;">Direct secure link</div>
                  </td>
                  <td class="fixfly-step-cell" width="33.3%" align="center" style="padding:12px 8px;border-right:1px solid #E2E8F0;">
                    <div style="font-size:16px;margin-bottom:2px;">2️⃣</div>
                    <div style="font-size:11px;font-weight:800;color:#0B1F3A;">Open Vendor App</div>
                    <div style="font-size:10px;color:#64748B;">Or install in 1 tap</div>
                  </td>
                  <td class="fixfly-step-cell" width="33.3%" align="center" style="padding:12px 8px;">
                    <div style="font-size:16px;margin-bottom:2px;">3️⃣</div>
                    <div style="font-size:11px;font-weight:800;color:#0B1F3A;">Accept &amp; Close</div>
                    <div style="font-size:10px;color:#64748B;">Update bill / proof</div>
                  </td>
                </tr>
              </table>

              <div style="text-align:center;font-size:11px;color:#64748B;line-height:1.5;">
                Button not opening? Copy &amp; paste this direct link:<br>
                <a href="${escapeHtml(safeUrl)}" style="color:#0879D1;font-weight:700;word-break:break-all;text-decoration:underline;">${escapeHtml(safeUrl)}</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#071629;padding:18px 24px;text-align:center;color:#94A3B8;font-size:11.5px;line-height:1.6;">
              <div style="color:#FFFFFF;font-weight:800;font-size:13px;margin-bottom:4px;">Fixfly Innovations Pvt. Ltd. — <span style="color:#38BDF5;">Vendor Dispatch Desk</span></div>
              <div>Support: <a href="tel:+919931354354" style="color:#E2E8F0;text-decoration:none;font-weight:700;">+91 99313 54354</a> &nbsp;•&nbsp; <a href="https://fixfly.in/vendor" style="color:#38BDF5;text-decoration:none;font-weight:700;">Vendor Portal</a></div>
              <div style="margin-top:6px;font-size:10px;color:#64748B;">This email was sent automatically from info@fixfly.in when a task was assigned to your engineer profile.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildEngineerWhatsappSharePayload({ booking, engineer, adminNote = '', viewTaskUrl = '' }) {
  const b = booking || {};
  const eng = engineer || {};
  const engName = String(eng.name || b.assignedEngineerName || 'Engineer').trim();
  const code = String(b.bookingCode || '').trim();
  const deviceLabel = [b.deviceCategory, b.deviceModel].filter(Boolean).join(' — ') || 'Computer / Laptop';
  const issueText = String(b.issueSummary || 'General service / inspection').trim();
  const dateLabel = b.preferredDate
    ? formatDisplayDate(b.preferredDate)
    : (b.preferredDateLabel || 'Flexible / Earliest Available');
  const slotLabel = b.preferredTime ? `${dateLabel} (${b.preferredTime})` : dateLabel;
  const address = String(b.serviceAddress || 'As on task card').trim();
  const noteStr = String(adminNote || b.adminAssignmentNote || '').trim();
  const link = viewTaskUrl || (code
    ? `https://fixfly.in/v/${encodeURIComponent(code)}`
    : (b.id ? `https://fixfly.in/vendor?task=${encodeURIComponent(b.id)}&direct=1` : 'https://fixfly.in/vendor'));

  const lines = [
    `*Fixfly New Task Assigned* 🛠️`,
    `Hello *${engName}*, a new service task has been assigned to you:`,
    ``,
    `*Booking ID:* ${code}`,
    `*Customer:* ${b.customerName || 'Customer'}`,
    `*Device:* ${deviceLabel}`,
    `*Issue:* ${issueText}`,
    `*Schedule:* ${slotLabel}`,
    `*Address:* ${address}`
  ];
  if (noteStr) lines.push(`*Admin Note:* ${noteStr}`);
  lines.push(``);
  lines.push(`👉 *View & Close Task (No Login):*`);
  lines.push(link);

  const whatsappText = lines.join('\n');
  const phoneNorm = normalizePhone(eng.phone || eng.loginId || b.assignedEngineerPhoneShared || '');
  const whatsappUrl = phoneNorm.e164
    ? buildManualWhatsappUrl(phoneNorm.e164, whatsappText)
    : `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  return {
    engineerPhone: String(eng.phone || eng.loginId || '').trim(),
    engineerPhoneE164: phoneNorm.e164 || '',
    whatsappText,
    whatsappUrl
  };
}

async function sendEngineerAssignmentEmail({ booking, engineer, adminNote = '', req = null }) {
  const b = booking || {};
  const eng = engineer || {};
  const baseUrl = String(req ? getAppBaseUrl(req) : 'https://fixfly.in').replace(/\/$/, '');
  const code = String(b.bookingCode || '').trim();
  const viewTaskUrl = code
    ? `${baseUrl}/v/${encodeURIComponent(code)}`
    : `${baseUrl}/vendor${b.id ? `?task=${encodeURIComponent(b.id)}&direct=1` : ''}`;
  const engEmail = normalizeEmail(eng.email || '');
  const waShare = buildEngineerWhatsappSharePayload({
    booking: b,
    engineer: eng,
    adminNote,
    viewTaskUrl
  });

  const deviceLabel = [b.deviceCategory, b.deviceModel].filter(Boolean).join(' — ') || 'Computer / Laptop';
  const dateLabel = b.preferredDate
    ? formatDisplayDate(b.preferredDate)
    : (b.preferredDateLabel || 'Flexible / Earliest Available');
  const slotLabel = b.preferredTime ? `${dateLabel} (${b.preferredTime})` : dateLabel;
  const issueSummary = String(b.issueSummary || 'General service / inspection').trim();
  const noteStr = String(adminNote || b.adminAssignmentNote || '').trim();

  if (!engEmail) {
    return Object.assign({
      status: 'skipped',
      reason: 'Engineer email address is not set in Engineers & Staff.',
      to: '',
      viewTaskUrl
    }, waShare);
  }

  const subject = `New Task Assigned: ${code} — ${deviceLabel} | Fixfly Vendor`;
  const text = [
    `Hello ${eng.name || 'Engineer'},`,
    `You have been assigned Fixfly task ${code}.`,
    `Customer: ${b.customerName || 'Customer'}`,
    `Device: ${deviceLabel}`,
    `Issue: ${issueSummary}`,
    `Schedule: ${slotLabel}`,
    b.serviceAddress ? `Address: ${b.serviceAddress}` : '',
    noteStr ? `Admin Note: ${noteStr}` : '',
    `View & Accept Task: ${viewTaskUrl}`
  ].filter(Boolean).join('\n');

  const html = buildEngineerAssignmentEmailHtml({
    engineerName: eng.name || 'Engineer',
    code,
    customerName: b.customerName || 'Customer',
    deviceLabel,
    issueSummary,
    slotLabel,
    serviceAddress: b.serviceAddress || '',
    adminNote: noteStr,
    viewTaskUrl
  });

  const emailRes = await dispatchEmail({
    bookingId: b.id || null,
    templateKey: 'engineer_task_assigned',
    to: engEmail,
    subject,
    html,
    text
  });

  return Object.assign({
    status: emailRes.status,
    error: emailRes.error || emailRes.reason || '',
    reason: emailRes.reason || '',
    to: engEmail,
    subject,
    messageId: emailRes.providerMessageId || '',
    viewTaskUrl
  }, waShare);
}

module.exports = {
  buildManualWhatsappUrl,
  resolveCanonicalTemplateKey,
  sanitizeTemplateMappingInput,
  resolveWhatsappTemplates,
  resolveOrderedTemplateVariables,
  redactSecrets,
  getWhatsAppTemplateName,
  getResolvedNotificationConfig,
  dispatchEmail,
  dispatchWhatsApp,
  sendVendorLoginOtpWhatsapp,
  retryNotificationLog,
  notifyBookingEvent,
  sendTestNotification,
  updateNotificationDeliveryStatus,
  buildEngineerAssignmentEmailHtml,
  buildEngineerWhatsappSharePayload,
  sendEngineerAssignmentEmail,
  buildEmailSignatureHtml,
  sendEmailViaProvider
};
