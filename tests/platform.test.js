'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const RUNTIME_DIR = path.join(ROOT, '.fixfly-runtime');

// Clean runtime test store before and after tests
function cleanRuntime() {
  if (fs.existsSync(RUNTIME_DIR)) {
    fs.rmSync(RUNTIME_DIR, { recursive: true, force: true });
  }
}

cleanRuntime();

const { server } = require('../server');
const db = require('../api/_lib/db');
const auth = require('../api/_lib/auth');

let baseUrl = '';
let adminToken = '';
let customerAToken = '';
let customerBToken = '';
let customerAId = '';
let bookingA1Id = '';
let bookingA2Id = '';
let bookingAdminManualId = '';
let bookingRescheduleId = '';
let bookingCancelId = '';
let invoiceA1Id = '';
let rescheduleImageUrl = '';
let claimId = '';

// Tiny valid 1x1 PNG data URL for image upload tests
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU68AAAAASUVORK5CYII=';

async function reqJson(urlPath, { method = 'GET', token = '', headers = {}, body } = {}) {
  const h = Object.assign({}, headers);
  if (token) h['Authorization'] = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resp = await fetch(baseUrl + urlPath, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  return { status: resp.status, headers: resp.headers, data };
}

test.before(async () => {
  await new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  cleanRuntime();
});

test('1. /api/health returns readiness status and strictly nonGstMode=true', async () => {
  const res = await reqJson('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.nonGstMode, true);
  assert.equal(res.data.currency, 'INR');
  assert.equal(res.data.timezone, 'Asia/Kolkata');
  assert.ok(res.data.readiness.email);
  assert.ok(res.data.readiness.whatsapp);
});

test('2. Unauthenticated access to bookings, invoices, warranty, admin, and files is blocked (401)', async () => {
  const [b, inv, w, adm, f] = await Promise.all([
    reqJson('/api/bookings'),
    reqJson('/api/invoices'),
    reqJson('/api/warranty'),
    reqJson('/api/admin?view=overview'),
    reqJson('/api/files?id=file_nonexistent')
  ]);
  assert.equal(b.status, 401);
  assert.equal(inv.status, 401);
  assert.equal(w.status, 401);
  assert.equal(adm.status, 401);
  assert.equal(f.status, 401);
});

test('3. Customer first-time booking creates customer & second booking deduplicates without duplicate customer', async () => {
  const r1 = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Aarav Sharma',
      customerPhone: '9876543210',
      customerEmail: 'aarav@example.com',
      deviceCategory: 'Laptop',
      serviceTitle: 'Laptop Repair & Diagnostics',
      issueSummary: 'Screen flickering and battery draining fast',
      serviceAddress: 'Flat 302, Sion West, Mumbai 400022',
      preferredDate: '2026-12-05',
      preferredTime: '12:00 PM - 3:00 PM',
      whatsappOptIn: true
    }
  });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.ok, true);
  assert.equal(r1.data.customer.created, true);
  assert.ok(r1.data.customerToken);
  customerAToken = r1.data.customerToken;
  customerAId = r1.data.customer.id;
  bookingA1Id = r1.data.booking.id;

  // Second booking with formatted phone (+91 9876543210) must reuse exact same customerId
  const r2 = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Aarav Sharma',
      customerPhone: '+91 9876543210',
      customerEmail: 'aarav@example.com',
      deviceCategory: 'Gaming PC',
      serviceTitle: 'Gaming PC Repair',
      issueSummary: 'GPU overheating under load',
      serviceAddress: 'Flat 302, Sion West, Mumbai 400022',
      preferredDate: '2026-12-06',
      preferredTime: '3:00 PM - 6:00 PM'
    }
  });
  assert.equal(r2.status, 201);
  assert.equal(r2.data.customer.created, false);
  assert.equal(r2.data.customer.id, customerAId);
  bookingA2Id = r2.data.booking.id;
});

test('4. Phone lookup NEVER leaks bookings or raw token; single-use access link redeems once & blocks replay', async () => {
  const reqLink = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'request_link', phone: '9876543210' }
  });
  assert.equal(reqLink.status, 200);
  assert.equal(reqLink.data.bookings, undefined);
  assert.equal(reqLink.data.token, undefined);
  assert.equal(reqLink.data.rawToken, undefined);

  // Create a direct link via server helper to test single-use redemption + replay rejection
  const cust = await db.getDoc('customers', customerAId);
  const link = await auth.createCustomerAccessLink(cust, bookingA1Id);

  const redeem1 = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'redeem_link', token: link.rawToken }
  });
  assert.equal(redeem1.status, 200);
  assert.equal(redeem1.data.customer.id, customerAId);

  const redeemReplay = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'redeem_link', token: link.rawToken }
  });
  assert.equal(redeemReplay.status, 400);
});

test('5. Admin first-run claim, login, and rejection of secret-like keys in save_settings', async () => {
  const status1 = await reqJson('/api/auth?scope=admin');
  assert.equal(status1.status, 200);
  assert.equal(status1.data.authenticated, false);
  assert.equal(status1.data.setupStatus.requiresFirstRunClaim, true);

  const claim = await reqJson('/api/auth', {
    method: 'POST',
    body: {
      action: 'admin_claim',
      name: 'Fixfly Owner',
      email: 'owner@fixfly.in',
      password: 'StrongPassword123!'
    }
  });
  assert.equal(claim.status, 201);
  assert.ok(claim.data.token);
  adminToken = claim.data.token;

  // Second claim attempt must fail
  const claimAgain = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'admin_claim', name: 'Hacker', email: 'h@x.com', password: 'Password123!' }
  });
  assert.equal(claimAgain.status, 400);

  // Secret key rejection in save_settings
  const secretAttempt = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_settings',
      settings: { RESEND_API_KEY: 're_fake_secret', businessName: 'Fixfly' }
    }
  });
  assert.equal(secretAttempt.status, 400);

  // GST field rejection in save_settings
  const gstAttempt = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_settings',
      settings: { gstin: '27ABCDE1234F1Z5' }
    }
  });
  assert.equal(gstAttempt.status, 400);
});

test('6. Admin manual booking links to existing customer & keeps internal notes private from customer', async () => {
  const r = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Aarav Sharma',
      customerPhone: '9876543210',
      customerEmail: 'aarav@example.com',
      deviceCategory: 'All-in-One PC',
      issueSummary: 'SSD upgrade requested over helpline',
      serviceAddress: 'Flat 302, Sion West, Mumbai 400022',
      preferredDate: '2026-12-07',
      preferredTime: '9:00 AM - 12:00 PM',
      internalNotes: 'CONFIDENTIAL_MARGIN_NOTE_ADMIN_ONLY'
    }
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.customer.id, customerAId);
  assert.equal(r.data.customer.created, false);
  bookingAdminManualId = r.data.booking.id;

  // Customer view must NEVER see privateAdminNotes
  const custView = await reqJson(`/api/bookings?scope=customer&bookingId=${bookingAdminManualId}`, {
    token: customerAToken
  });
  assert.equal(custView.status, 200);
  assert.equal(custView.data.booking.privateAdminNotes, undefined);
  assert.ok(!JSON.stringify(custView.data).includes('CONFIDENTIAL_MARGIN_NOTE_ADMIN_ONLY'));
});

test('7. Complete Task enforces strict 5 warranty options, generates NON-GST PDF, and is double-click idempotent', async () => {
  // Invalid warranty duration must be rejected (400)
  const badWarranty = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'complete',
      bookingId: bookingA1Id,
      resolutionNote: 'Replaced battery and display cable.',
      engineerName: 'Rohan Tech',
      spares: [{ partName: 'OEM Battery', quantity: 1, unitPrice: 3200, warrantyCode: '60_days' }],
      serviceCharge: 499,
      amountPaid: 3699,
      paymentMethod: 'UPI'
    }
  });
  assert.equal(badWarranty.status, 400);

  // Valid completion with multiple spares using strict approved durations
  const idemKey = 'test_complete_a1_unique';
  const payload = {
    action: 'complete',
    bookingId: bookingA1Id,
    resolutionNote: 'Replaced laptop battery and 512GB NVMe SSD, tested thermals and boot.',
    engineerName: 'Rohan Tech',
    engineerPhone: '+91 9811112222',
    shareEngineerPhone: true,
    spares: [
      { partName: '512GB NVMe SSD', quantity: 1, unitPrice: 3500, warrantyCode: '1_year' },
      { partName: '4-Cell OEM Battery', quantity: 1, unitPrice: 2800, warrantyCode: '180_days' }
    ],
    serviceCharge: 499,
    serviceWarrantyCode: '30_days',
    otherCharges: 0,
    discount: 299,
    amountPaid: 5000,
    paymentMethod: 'UPI',
    paymentReference: 'UTR123456789',
    internalNotes: 'INTERNAL_PART_COST_SECRET'
  };

  const c1 = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    headers: { 'X-Idempotency-Key': idemKey },
    body: payload
  });
  assert.equal(c1.status, 200);
  assert.equal(c1.data.booking.status, 'Completed');
  assert.equal(c1.data.invoice.subtotal, 6799);
  assert.equal(c1.data.invoice.grandTotal, 6500);
  assert.equal(c1.data.invoice.amountPaid, 5000);
  assert.equal(c1.data.invoice.balanceDue, 1500);
  assert.equal(c1.data.invoice.paymentStatus, 'Partially Paid');
  invoiceA1Id = c1.data.invoice.id;

  // Double-click replay with same idempotency key returns identical invoice without duplicating
  const c2 = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    headers: { 'X-Idempotency-Key': idemKey },
    body: payload
  });
  assert.equal(c2.status, 200);
  assert.equal(c2.data.idempotentReplay, true);
  assert.equal(c2.data.invoice.id, invoiceA1Id);

  const allInvoices = await db.listCollection('invoices');
  assert.equal(allInvoices.filter(i => i.bookingId === bookingA1Id).length, 1);

  // Download PDF as Customer A and verify valid PDF + ZERO GST/Tax strings
  const pdfResp = await fetch(`${baseUrl}/api/invoices?invoiceId=${encodeURIComponent(invoiceA1Id)}&format=pdf`, {
    headers: { Authorization: `Bearer ${customerAToken}` }
  });
  assert.equal(pdfResp.status, 200);
  assert.equal(pdfResp.headers.get('content-type'), 'application/pdf');
  const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  const pdfText = pdfBuf.toString('latin1');
  assert.ok(!/\bGST\b/i.test(pdfText), 'PDF must not contain GST wording');
  assert.ok(!/CGST|SGST|IGST|GSTIN|Tax Invoice/i.test(pdfText), 'PDF must not contain any tax/GST labels');
  assert.ok(!pdfText.includes('INTERNAL_PART_COST_SECRET'), 'PDF must not expose internal admin notes');
});

test('8. Warranty Claims enforce server-side expiry, allow valid claims, and require audit reason for expired override', async () => {
  const bRes = await reqJson(`/api/bookings?scope=customer&bookingId=${bookingA1Id}`, { token: customerAToken });
  const ssdItem = bRes.data.booking.items.find(i => i.partName.includes('NVMe SSD'));
  assert.ok(ssdItem && ssdItem.warrantyValid);

  // Valid warranty claim by customer with 1 photo
  const wc1 = await reqJson('/api/warranty', {
    method: 'POST',
    token: customerAToken,
    body: {
      bookingId: bookingA1Id,
      itemId: ssdItem.id,
      claimReason: 'SSD drive intermittently disconnects on boot',
      photos: [{ dataUrl: TINY_PNG_DATA_URL, fileName: 'bios_err.png' }]
    }
  });
  assert.equal(wc1.status, 201);
  assert.equal(wc1.data.claim.status, 'Submitted');
  claimId = wc1.data.claim.id;

  // Manually backdate battery item warranty expiry to test server-side expired rejection
  const batItem = bRes.data.booking.items.find(i => i.partName.includes('Battery'));
  await db.setSubDoc('bookings', bookingA1Id, 'items', batItem.id, { warrantyExpiry: '2020-01-01' }, true);

  const expiredClaim = await reqJson('/api/warranty', {
    method: 'POST',
    token: customerAToken,
    body: {
      bookingId: bookingA1Id,
      itemId: batItem.id,
      claimReason: 'Battery swollen after expiry'
    }
  });
  assert.equal(expiredClaim.status, 400);

  // Admin override without audit reason must fail
  const badOverride = await reqJson('/api/warranty', {
    method: 'POST',
    token: adminToken,
    body: {
      actor: 'admin',
      bookingId: bookingA1Id,
      itemId: batItem.id,
      claimReason: 'Goodwill battery check',
      expiredOverride: true,
      expiredOverrideReason: ''
    }
  });
  assert.equal(badOverride.status, 400);

  // Admin override with audit reason succeeds
  const goodOverride = await reqJson('/api/warranty', {
    method: 'POST',
    token: adminToken,
    body: {
      actor: 'admin',
      bookingId: bookingA1Id,
      itemId: batItem.id,
      claimReason: 'Goodwill battery replacement check',
      expiredOverride: true,
      expiredOverrideReason: 'Owner approved 7-day goodwill extension for repeat customer'
    }
  });
  assert.equal(goodOverride.status, 201);
  assert.equal(goodOverride.data.claim.expiredOverride, true);

  // Admin updates claim status
  const patchClaim = await reqJson('/api/warranty', {
    method: 'PATCH',
    token: adminToken,
    body: {
      claimId,
      status: 'Approved',
      adminDecisionNote: 'Technician scheduled for free SSD replacement.',
      internalNotes: 'RMA_BATCH_44'
    }
  });
  assert.equal(patchClaim.status, 200);
  assert.equal(patchClaim.data.claim.status, 'Approved');
});

test('9. Reschedule stores up to 2 private images (rejects 3), preserves history, and blocks cross-customer access (403)', async () => {
  bookingRescheduleId = bookingA2Id;

  // Reject 3 images
  const tooMany = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'reschedule',
      bookingId: bookingRescheduleId,
      reason: 'Customer requested next day',
      newDate: '2026-12-08',
      newTime: '3:00 PM - 6:00 PM',
      images: [TINY_PNG_DATA_URL, TINY_PNG_DATA_URL, TINY_PNG_DATA_URL]
    }
  });
  assert.equal(tooMany.status, 400);

  // Valid reschedule with 2 private images
  const rs = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'reschedule',
      bookingId: bookingRescheduleId,
      reason: 'Awaiting GPU thermal pad stock',
      newDate: '2026-12-08',
      newTime: '3:00 PM - 6:00 PM',
      images: [
        { dataUrl: TINY_PNG_DATA_URL, fileName: 'gpu_check_1.png' },
        { dataUrl: TINY_PNG_DATA_URL, fileName: 'gpu_check_2.png' }
      ]
    }
  });
  assert.equal(rs.status, 200);
  assert.equal(rs.data.booking.status, 'Rescheduled');
  assert.equal(rs.data.booking.previousDate, '2026-12-06');
  const rsEvt = rs.data.booking.events.find(e => e.type === 'rescheduled');
  assert.equal(rsEvt.images.length, 2);
  rescheduleImageUrl = rsEvt.images[0].url;

  // Owning Customer A can read the private image
  const imgA = await fetch(baseUrl + rescheduleImageUrl, {
    headers: { Authorization: `Bearer ${customerAToken}` }
  });
  assert.equal(imgA.status, 200);
  assert.equal(imgA.headers.get('content-type'), 'image/png');

  // Create Customer B to verify strict cross-customer isolation (403 on booking, invoice PDF, and private image)
  const bCust = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Priya Nair',
      customerPhone: '9123456789',
      customerEmail: 'priya@example.com',
      deviceCategory: 'Desktop PC',
      issueSummary: 'SMPS not powering on',
      serviceAddress: 'Powai, Mumbai 400076',
      preferredDate: '2026-12-09',
      preferredTime: '9:00 AM - 12:00 PM'
    }
  });
  assert.equal(bCust.status, 201);
  customerBToken = bCust.data.customerToken;

  const crossBooking = await reqJson(`/api/bookings?scope=customer&bookingId=${bookingA1Id}`, { token: customerBToken });
  assert.equal(crossBooking.status, 403);

  const crossInvoice = await fetch(`${baseUrl}/api/invoices?invoiceId=${encodeURIComponent(invoiceA1Id)}&format=pdf`, {
    headers: { Authorization: `Bearer ${customerBToken}` }
  });
  assert.equal(crossInvoice.status, 403);

  const crossImage = await fetch(baseUrl + rescheduleImageUrl, {
    headers: { Authorization: `Bearer ${customerBToken}` }
  });
  assert.equal(crossImage.status, 403);
});

test('10. Cancellation preserves record without deleting & Overview excludes Cancelled from revenue; Payments, AMC & Notification retries work', async () => {
  bookingCancelId = bookingAdminManualId;
  const cn = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'cancel',
      bookingId: bookingCancelId,
      cancellationReason: 'Customer travelling out of city',
      customerNote: 'Call 9931354354 anytime to rebook.'
    }
  });
  assert.equal(cn.status, 200);
  assert.equal(cn.data.booking.status, 'Cancelled');

  // Record remaining payment (₹1500) on Invoice A1 -> invoice becomes Paid
  const payRes = await reqJson('/api/invoices', {
    method: 'POST',
    token: adminToken,
    body: {
      invoiceId: invoiceA1Id,
      amount: 1500,
      method: 'Cash',
      status: 'Received',
      referenceNo: 'CASH-RECEIPT-01'
    }
  });
  assert.equal(payRes.status, 201);
  assert.equal(payRes.data.invoice.paymentStatus, 'Paid');
  assert.equal(payRes.data.invoice.balanceDue, 0);

  // Overview KPIs check
  const ov = await reqJson('/api/admin?view=overview', { token: adminToken });
  assert.equal(ov.status, 200);
  assert.equal(ov.data.kpis.completedBookings, 1);
  assert.equal(ov.data.kpis.cancelledBookings, 1);
  assert.equal(ov.data.kpis.rescheduledBookings, 1);
  assert.equal(ov.data.kpis.totalBilled, 6500);
  assert.equal(ov.data.kpis.amountReceived, 6500);
  assert.equal(ov.data.kpis.pendingBalance, 0);

  // AMC enquiry submission & admin update
  const amcCreate = await reqJson('/api/public', {
    method: 'POST',
    body: {
      action: 'amc_enquiry',
      name: 'Vikram Joshi',
      companyName: 'Apex Studio',
      phone: '9820112233',
      email: 'vikram@apex.in',
      city: 'Mumbai',
      deviceCount: '12 Devices',
      notes: 'Quarterly thermal cleaning + support'
    }
  });
  assert.equal(amcCreate.status, 201);
  const amcUpd = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'update_amc',
      id: amcCreate.data.enquiry.id,
      status: 'Quoted',
      adminNotes: 'Sent tailored annual proposal.'
    }
  });
  assert.equal(amcUpd.status, 200);
  assert.equal(amcUpd.data.enquiry.status, 'Quoted');

  // Notification logs visible & safely retryable
  const nLogs = await reqJson('/api/admin?view=notifications', { token: adminToken });
  assert.equal(nLogs.status, 200);
  assert.ok(nLogs.data.logs.length > 0);
  const firstLog = nLogs.data.logs[0];
  const retryRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'retry_notification', logId: firstLog.id }
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.data.log.attempts, Number(firstLog.attempts || 1) + 1);
});

test('11. Static security, ZERO-GST, SEO, Analytics & 51 Blogs preservation checks', async () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const payu = fs.readFileSync(path.join(ROOT, 'data', 'payu_config.json'), 'utf8');
  const blogs = JSON.parse(fs.readFileSync(path.join(ROOT, 'migrated_blogs.json'), 'utf8'));

  // Zero GST mentions in customer website
  assert.ok(!/\bGST\b/i.test(indexHtml), 'index.html must not contain GST wording');

  // Analytics & Google verification preserved
  assert.ok(indexHtml.includes('GTM-MZJM9QHX'), 'GTM container preserved');
  assert.ok(indexHtml.includes('G-E35CEKDLNJ'), 'GA4 measurement ID preserved');
  assert.ok(fs.existsSync(path.join(ROOT, 'google8cf17aea95349100.html')), 'Google Search Console file preserved');
  assert.ok(fs.existsSync(path.join(ROOT, 'robots.txt')), 'robots.txt preserved');
  assert.ok(fs.existsSync(path.join(ROOT, 'sitemap.xml')), 'sitemap.xml preserved');

  // All 51 blogs preserved
  assert.ok(Array.isArray(blogs) && blogs.length >= 51, `Expected >= 51 blogs, got ${blogs.length}`);

  // No secrets leaked in client files or payu_config.json
  for (const [name, content] of [['index.html', indexHtml], ['admin.html', adminHtml], ['fixfly-app.js', appJs], ['fixfly-admin.js', adminJs], ['payu_config.json', payu]]) {
    assert.ok(!/BEGIN PRIVATE KEY|eCwWELxi|RESEND_API_KEY\s*[:=]\s*['"]re_/i.test(content), `Potential secret found in ${name}`);
  }
});

test('12. Signed short-lived invoice PDF download works for Android without cookies and rejects tampering', async () => {
  const bRes = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(bookingA1Id)}`, { token: customerAToken });
  assert.equal(bRes.status, 200);
  const signedPdfUrl = bRes.data.booking.invoice && bRes.data.booking.invoice.pdfUrl;
  assert.ok(signedPdfUrl && signedPdfUrl.includes('dl='), 'Hydrated invoice.pdfUrl must include short-lived signed dl token');

  // External downloader (Android DownloadManager / PDF viewer) without cookies or Authorization header
  const pdfResp = await fetch(baseUrl + signedPdfUrl);
  assert.equal(pdfResp.status, 200);
  assert.ok((pdfResp.headers.get('content-type') || '').includes('application/pdf'));
  const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
  assert.ok(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-', 'Signed download must return valid PDF bytes');

  // Tampered dl token must be rejected
  const tamperedUrl = signedPdfUrl.replace(/dl=[^&]+/, 'dl=invalid.tampered.token');
  const badResp = await fetch(baseUrl + tamperedUrl);
  assert.equal(badResp.status, 401);

  // Scoped dl token for a different invoice ID must be rejected
  const wrongScopeUrl = signedPdfUrl.replace(encodeURIComponent(invoiceA1Id), 'inv_wrong_target_123');
  const wrongScopeResp = await fetch(baseUrl + wrongScopeUrl);
  assert.ok(wrongScopeResp.status === 401 || wrongScopeResp.status === 403);
});

test('13. Official WhatsApp Cloud API Webhook (GET verify, HMAC-SHA256 POST, delivery status, inbound message) & Admin Booking Alerts', async () => {
  const prevVerify = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  const prevSecret = process.env.WHATSAPP_APP_SECRET;
  const prevAdminRecip = process.env.WHATSAPP_ADMIN_RECIPIENTS;
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'test_fixfly_verify_token';
  process.env.WHATSAPP_APP_SECRET = 'test_fixfly_meta_app_secret';
  process.env.WHATSAPP_ADMIN_RECIPIENTS = '+919931354354';

  try {
    // GET webhook verification succeeds on exact token
    const okVerify = await fetch(`${baseUrl}/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=test_fixfly_verify_token&hub.challenge=challenge_xyz_999`);
    assert.equal(okVerify.status, 200);
    assert.equal(await okVerify.text(), 'challenge_xyz_999');

    // GET webhook verification rejects wrong token
    const badVerify = await fetch(`${baseUrl}/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=challenge_xyz_999`);
    assert.equal(badVerify.status, 403);

    // Seed a notificationLog with providerMessageId to test delivery status update
    await db.setDoc('notificationLogs', 'nlog_wa_webhook_test', {
      id: 'nlog_wa_webhook_test',
      channel: 'whatsapp',
      eventType: 'booking_confirmed',
      recipient: '+919876543210',
      customerId: customerAId,
      bookingId: bookingA1Id,
      status: 'sent',
      deliveryStatus: 'sent',
      provider: 'whatsapp_cloud_api',
      providerMessageId: 'wamid.test_fixfly_12345',
      attempts: 1,
      createdAt: new Date().toISOString()
    });

    const webhookPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WABA_TEST',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            statuses: [{
              id: 'wamid.test_fixfly_12345',
              status: 'delivered',
              timestamp: String(Math.floor(Date.now() / 1000)),
              recipient_id: '919876543210'
            }],
            contacts: [{ wa_id: '919876543210', profile: { name: 'Rohan Mehta' } }],
            messages: [{
              id: 'wamid.inbound_fixfly_987',
              from: '919876543210',
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Please arrive around 4 PM today.' }
            }]
          }
        }]
      }]
    });

    // POST without valid HMAC signature is rejected (401)
    const unsignedResp = await fetch(`${baseUrl}/api/whatsapp-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000' },
      body: webhookPayload
    });
    assert.equal(unsignedResp.status, 401);

    // POST with valid HMAC-SHA256 signature updates delivery status & records inbound customer message
    const sig = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(Buffer.from(webhookPayload, 'utf8')).digest('hex');
    const signedResp = await fetch(`${baseUrl}/api/whatsapp-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
      body: webhookPayload
    });
    assert.equal(signedResp.status, 200);
    const signedJson = await signedResp.json();
    assert.equal(signedJson.ok, true);
    assert.equal(signedJson.statusesProcessed, 1);
    assert.equal(signedJson.messagesStored, 1);

    const updatedLog = await db.getDoc('notificationLogs', 'nlog_wa_webhook_test');
    assert.equal(updatedLog.deliveryStatus, 'delivered');

    // Verify creating a booking triggers admin WhatsApp alert log to WHATSAPP_ADMIN_RECIPIENTS
    const alertBooking = await reqJson('/api/bookings', {
      method: 'POST',
      body: {
        action: 'create',
        source: 'customer_web',
        customerName: 'Sneha Kulkarni',
        customerPhone: '9820778899',
        customerEmail: 'sneha@example.com',
        serviceAddress: 'Dadar West, Mumbai',
        deviceCategory: 'Laptop',
        serviceTitle: 'Battery Replacement',
        issueSummary: 'Apple MacBook Air M2 battery drains rapidly',
        preferredDate: '2026-12-26',
        preferredTime: '11:00 AM - 01:00 PM',
        whatsappOptIn: true
      }
    });
    assert.equal(alertBooking.status, 201);

    // Admin Notifications view exposes updated delivery logs, inbound WA messages, and admin WA alert log
    const notifView = await reqJson('/api/admin?view=notifications', { token: adminToken });
    assert.equal(notifView.status, 200);
    assert.ok(Array.isArray(notifView.data.whatsappMessages));
    const inbound = notifView.data.whatsappMessages.find(m => m.waMessageId === 'wamid.inbound_fixfly_987');
    assert.ok(inbound, 'Inbound WhatsApp message must be stored and returned to Admin Console');
    assert.equal(inbound.customerId, customerAId);
    assert.equal(inbound.body, 'Please arrive around 4 PM today.');

    const adminWaAlert = notifView.data.logs.find(l => l.channel === 'whatsapp' && l.templateKey === 'admin_new_booking' && l.recipient === '+919931354354');
    assert.ok(adminWaAlert, 'Admin WhatsApp booking alert must be dispatched & logged');
  } finally {
    if (prevVerify === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN; else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = prevVerify;
    if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET; else process.env.WHATSAPP_APP_SECRET = prevSecret;
    if (prevAdminRecip === undefined) delete process.env.WHATSAPP_ADMIN_RECIPIENTS; else process.env.WHATSAPP_ADMIN_RECIPIENTS = prevAdminRecip;
  }
});

test('14. Vercel & Firestore-compatible Blog CMS API enforces admin auth and CRUD persistence', async () => {
  const list1 = await reqJson('/api/blogs');
  assert.equal(list1.status, 200);
  assert.equal(list1.data.ok, true);
  assert.equal(list1.data.persistedToCloud, true);
  assert.ok(Array.isArray(list1.data.articles) && list1.data.articles.length >= 51);

  // Unauthenticated writes & deletes must fail with 401
  const unauthPost = await reqJson('/api/blogs', {
    method: 'POST',
    body: { slug: 'unauth-blog', title: 'Should Fail', content: 'Blocked' }
  });
  assert.equal(unauthPost.status, 401);

  const unauthDel = await reqJson('/api/blogs/delete', {
    method: 'POST',
    body: { slug: 'unauth-blog' }
  });
  assert.equal(unauthDel.status, 401);

  // Authenticated admin create
  const createRes = await reqJson('/api/blogs', {
    method: 'POST',
    token: adminToken,
    body: {
      slug: 'test-vercel-firestore-blog',
      title: 'How to Keep Your Laptop Cool in Mumbai Summers',
      category: 'Hardware Care',
      excerpt: 'Thermal paste and dust cleaning tips from Fixfly engineers.',
      content: '<p>Regular thermal maintenance extends laptop lifespan significantly.</p>',
      date: 'Dec 04, 2026'
    }
  });
  assert.equal(createRes.status, 200);
  assert.equal(createRes.data.ok, true);
  assert.equal(createRes.data.persistedToCloud, true);

  const list2 = await reqJson('/api/blogs');
  assert.ok(list2.data.articles.some(a => a.slug === 'test-vercel-firestore-blog'));

  // Authenticated admin delete
  const delRes = await reqJson('/api/blogs/delete', {
    method: 'POST',
    token: adminToken,
    body: { slug: 'test-vercel-firestore-blog' }
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.ok, true);

  const list3 = await reqJson('/api/blogs');
  assert.ok(!list3.data.articles.some(a => a.slug === 'test-vercel-firestore-blog'));
});

test('15. Zero mock/sample customer data and Android multi-image + authenticated download parity checks', async () => {
  const ordersRaw = fs.readFileSync(path.join(ROOT, 'data', 'orders.json'), 'utf8');
  const customersRaw = fs.readFileSync(path.join(ROOT, 'data', 'customers.json'), 'utf8');
  assert.deepEqual(JSON.parse(ordersRaw), []);
  assert.deepEqual(JSON.parse(customersRaw), []);
  assert.ok(!/Sample Booking|Aakash Sharma/i.test(ordersRaw + customersRaw));

  const mainActivity = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'MainActivity.kt'), 'utf8');
  assert.ok(mainActivity.includes('PickMultipleVisualMedia(2)'), 'Android must support up to 2 images via Photo Picker');
  assert.ok(mainActivity.includes('DownloadManager.Request'), 'Android must support DownloadManager invoice PDF downloads');
  assert.ok(mainActivity.includes('CookieManager.getInstance()'), 'Android must attach session cookies on downloads');

  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.ok(appJs.includes("window.location.protocol === 'file:'"), 'fixfly-app.js must route file:// offline WebView calls to live API_BASE');

  // Verify index.html & admin.html are actually wired to fixfly-app.js / fixfly-admin.js and synced everywhere
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(indexHtml.includes('<script src="/fixfly-app.js"></script>'), 'index.html must load /fixfly-app.js');
  assert.ok(indexHtml.includes('id="view-my-bookings"') && indexHtml.includes('id="my-bookings-root"'), 'index.html must include My Bookings view');
  assert.ok(indexHtml.includes('id="view-amc"') && indexHtml.includes('id="amc-enquiry-form"'), 'index.html must include AMC view');
  assert.ok(indexHtml.includes('id="modal-booking-form"'), 'index.html booking modal must be wired to FixflyPlatform');
  assert.ok(adminHtml.includes('<script src="/fixfly-admin.js"></script>'), 'admin.html must load /fixfly-admin.js');

  for (const rel of ['public/index.html', '404.html', 'my-bookings/index.html', 'amc/index.html', 'app/src/main/assets/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(html.includes('<script src="/fixfly-app.js"></script>'), `${rel} must be synced with /fixfly-app.js`);
  }

  // Verify vercel.json is valid for Vercel production deployment (no invalid @vercel/node runtime, explicit outputDirectory=".", no stale public/vercel.json)
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(vercelCfg.outputDirectory, '.', 'vercel.json must pin outputDirectory to "."');
  assert.ok(!vercelCfg.functions['api/*.js'].runtime, 'vercel.json must NOT set invalid runtime on built-in api/*.js functions');
  assert.ok(vercelCfg.functions['api/*.js'].includeFiles, 'vercel.json must bundle data/** and migrated_blogs.json for serverless functions');
  assert.ok(!fs.existsSync(path.join(ROOT, 'public', 'vercel.json')), 'Stale public/vercel.json must not exist');
});

