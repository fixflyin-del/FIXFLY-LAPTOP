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

test('9. Reschedule stores up to 5 private images (rejects 6), preserves history, and blocks cross-customer access (403)', async () => {
  bookingRescheduleId = bookingA2Id;

  // Reject 6 images
  const tooMany = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'reschedule',
      bookingId: bookingRescheduleId,
      reason: 'Customer requested next day',
      newDate: '2026-12-08',
      newTime: '3:00 PM - 6:00 PM',
      images: [TINY_PNG_DATA_URL, TINY_PNG_DATA_URL, TINY_PNG_DATA_URL, TINY_PNG_DATA_URL, TINY_PNG_DATA_URL, TINY_PNG_DATA_URL]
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

    const custNewWa = notifView.data.logs.find(l => l.channel === 'whatsapp' && l.templateKey === 'newbooking' && l.bookingId === alertBooking.data.booking.id);
    assert.ok(custNewWa, 'Customer newbooking WhatsApp notification must be logged');
    const blockedAdminWa = notifView.data.logs.find(l => l.channel === 'whatsapp' && l.templateKey === 'admin_new_booking');
    assert.equal(blockedAdminWa, undefined, 'Unapproved admin_new_booking WhatsApp template must NOT be dispatched');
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

  // Authenticated admin create without explicit status must stay Draft (fail-closed)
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

  const listDraft = await reqJson('/api/blogs');
  assert.ok(!listDraft.data.articles.some(a => a.slug === 'test-vercel-firestore-blog'));
  assert.ok(listDraft.data.draftBlogs.some(a => a.slug === 'test-vercel-firestore-blog'));

  // Explicit publish moves the article into live articles
  const publishRes = await reqJson('/api/blogs', {
    method: 'POST',
    token: adminToken,
    body: {
      slug: 'test-vercel-firestore-blog',
      title: 'How to Keep Your Laptop Cool in Mumbai Summers',
      category: 'Hardware Care',
      excerpt: 'Thermal paste and dust cleaning tips from Fixfly engineers.',
      content: '<p>Regular thermal maintenance extends laptop lifespan significantly.</p>',
      date: 'Dec 04, 2026',
      published: true,
      status: 'published',
      updatedAt: Date.now() + 1000
    }
  });
  assert.equal(publishRes.status, 200);
  assert.equal(publishRes.data.ok, true);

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
  assert.ok(!list3.data.draftBlogs.some(a => a.slug === 'test-vercel-firestore-blog'));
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
  assert.ok(/<script src="\/fixfly-app\.js(\?v=[^"]+)?"><\/script>/.test(indexHtml), 'index.html must load /fixfly-app.js');
  assert.ok(indexHtml.includes('id="view-my-bookings"') && indexHtml.includes('id="my-bookings-root"'), 'index.html must include My Bookings view');
  assert.ok(indexHtml.includes('id="view-amc"') && indexHtml.includes('id="amc-enquiry-form"'), 'index.html must include AMC view');
  assert.ok(indexHtml.includes('id="modal-booking-form"'), 'index.html booking modal must be wired to FixflyPlatform');
  assert.ok(/<script src="\/fixfly-admin\.js(\?v=[^"]+)?"><\/script>/.test(adminHtml), 'admin.html must load /fixfly-admin.js');

  assert.ok(indexHtml.includes('id="hero-book-now-btn"'), 'Home Hero must feature top animated Book Now button');
  assert.ok(indexHtml.includes('id="fixfly-mobile-bottom-nav"'), 'Mobile Bottom Navigation bar must exist');
  const bnavStart = indexHtml.indexOf('id="fixfly-mobile-bottom-nav"');
  const bnavEnd = indexHtml.indexOf('</nav>', bnavStart);
  const bnavHtml = indexHtml.slice(bnavStart, bnavEnd);
  for (const label of ['Home', 'Service', 'Shop', 'My Booking', 'Support']) {
    assert.ok(bnavHtml.includes(`>${label}<`), `Mobile bottom nav must include "${label}"`);
  }
  assert.equal((bnavHtml.match(/data-bnav=/g) || []).length, 5, 'Mobile bottom nav must have exactly 5 options');

  // Verify Book Now popup has ZERO <select> dropdowns and has Today, Tomorrow, Custom Date
  const modalStart = indexHtml.indexOf('id="custom-booking-modal"');
  const modalEnd = indexHtml.indexOf('<!-- WRITE A REVIEW MODAL -->', modalStart);
  const modalHtml = indexHtml.slice(modalStart, modalEnd);
  assert.ok(!/<select\b/i.test(modalHtml), 'Book Now popup must NOT contain any <select> dropdown');
  for (const dLabel of ['Laptop', 'Desktop', 'All-in-One', 'Gaming PC', 'Today', 'Tomorrow', 'Custom Date', 'Confirm Booking']) {
    assert.ok(modalHtml.includes(dLabel), `Book Now popup must contain "${dLabel}"`);
  }

  // Verify My Booking animated empty state text, NO login/signup wall, and Book Now field rules (Name optional; Email, WhatsApp & Address mandatory)
  assert.ok(appJs.includes('Not booked any service yet..'), 'fixfly-app.js must show animated "Not booked any service yet.." empty state');
  assert.equal(indexHtml.includes('id="modal-google-auth-bar"'), false, 'Customer Book Now modal must NOT contain Google login/signup bar');
  assert.equal(appJs.includes('Sign in with Google'), false, 'Customer website must NOT require login/signup');
  const nameInputTag = (modalHtml.match(/<input[^>]*id="modal-cust-name"[^>]*>/i) || [''])[0];
  const emailInputTag = (modalHtml.match(/<input[^>]*id="modal-cust-email"[^>]*>/i) || [''])[0];
  const phoneInputTag = (modalHtml.match(/<input[^>]*id="modal-cust-phone"[^>]*>/i) || [''])[0];
  const addrInputTag = (modalHtml.match(/<input[^>]*id="modal-cust-area"[^>]*>/i) || [''])[0];
  assert.ok(nameInputTag && !/\brequired\b/i.test(nameInputTag), 'Customer Name field must be optional');
  assert.ok(emailInputTag && /\brequired\b/i.test(emailInputTag), 'Customer Email field must be mandatory');
  assert.ok(phoneInputTag && /\brequired\b/i.test(phoneInputTag), 'Customer WhatsApp field must be mandatory');
  assert.ok(addrInputTag && /\brequired\b/i.test(addrInputTag), 'Customer Address field must be mandatory');

  // Verify Admin Console clean header/drawer/FAB navigation & Android WebView OAuth user-agent fix
  assert.ok(adminHtml.includes('id="admin-burger-btn"') && adminHtml.includes('id="admin-mobile-drawer"') && adminHtml.includes('id="admin-fab-add-task"'), 'admin.html must have clean burger menu, drawer, and floating Add Task FAB');
  assert.ok(mainActivity.includes('accounts.google.com') && mainActivity.includes('replace("; wv", "")'), 'Android MainActivity must support Firebase Google OAuth in WebView');

  for (const rel of ['public/index.html', '404.html', 'my-bookings/index.html', 'amc/index.html', 'app/src/main/assets/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(/<script src="\/fixfly-app\.js(\?v=[^"]+)?"><\/script>/.test(html), `${rel} must be synced with /fixfly-app.js`);
  }

  // Verify vercel.json is valid for Vercel production deployment (no invalid @vercel/node runtime, explicit outputDirectory=".", no stale public/vercel.json)
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(vercelCfg.outputDirectory, '.', 'vercel.json must pin outputDirectory to "."');
  assert.ok(!vercelCfg.functions['api/*.js'].runtime, 'vercel.json must NOT set invalid runtime on built-in api/*.js functions');
  assert.ok(vercelCfg.functions['api/*.js'].includeFiles, 'vercel.json must bundle data/** and migrated_blogs.json for serverless functions');
  assert.ok(!fs.existsSync(path.join(ROOT, 'public', 'vercel.json')), 'Stale public/vercel.json must not exist');
});

test('16. Optional booking date, device alias normalization, unique Booking ID, and live Admin Console alerts lifecycle', async () => {
  // Booking with NO preferredDate (optional) and short device label "Desktop"
  const optRes = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Karan Deshmukh',
      customerPhone: '9819001122',
      customerEmail: 'karan@example.com',
      deviceCategory: 'Desktop',
      issueSummary: 'Not Turning On — No display signal on monitor',
      serviceAddress: 'Andheri East, Mumbai 400069',
      preferredDate: '',
      whatsappOptIn: true
    }
  });
  assert.equal(optRes.status, 201);
  assert.match(optRes.data.booking.bookingCode, /^FF-\d{4}-\d{4,}$/);
  assert.equal(optRes.data.booking.deviceCategory, 'Desktop PC');
  assert.equal(optRes.data.booking.preferredDate, '');
  assert.equal(optRes.data.booking.preferredDateLabel, 'Flexible / Earliest Available');

  // Booking with "All-in-One" device alias & OPTIONAL (blank) customerName must succeed
  const aioRes = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: '',
      customerPhone: '9819003344',
      customerEmail: 'meera@example.com',
      deviceCategory: 'All-in-One',
      issueSummary: 'Slow / Overheating',
      serviceAddress: 'Vashi, Navi Mumbai',
      preferredDate: '2026-12-20'
    }
  });
  assert.equal(aioRes.status, 201);
  assert.equal(aioRes.data.booking.deviceCategory, 'All-in-One PC');

  // Missing mandatory email on customer_web booking must fail with 400
  const missingEmailRes = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'No Email User',
      customerPhone: '9819005566',
      deviceCategory: 'Laptop',
      issueSummary: 'Keyboard not working',
      serviceAddress: 'Andheri West, Mumbai'
    }
  });
  assert.equal(missingEmailRes.status, 400);

  // Unauthenticated access to admin alerts must be rejected (401)
  const unauthAlerts = await reqJson('/api/admin?view=alerts');
  assert.equal(unauthAlerts.status, 401);

  // Authenticated admin receives unread alerts for the newly created bookings
  const alertsBefore = await reqJson('/api/admin?view=alerts', { token: adminToken });
  assert.equal(alertsBefore.status, 200);
  assert.ok(alertsBefore.data.unreadCount >= 2, 'Admin alerts must count unread new bookings');
  assert.ok(alertsBefore.data.alerts.some(a => a.bookingCode === optRes.data.booking.bookingCode && a.read === false));

  // Mark all notifications read
  const markRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'mark_notifications_read', ids: [] }
  });
  assert.equal(markRes.status, 200);
  assert.equal(markRes.data.ok, true);

  const alertsAfter = await reqJson('/api/admin?view=alerts', { token: adminToken });
  assert.equal(alertsAfter.status, 200);
  assert.equal(alertsAfter.data.unreadCount, 0);
});

test('17. Public API exposes Firebase Web Auth config strictly from server env vars (zero hardcoded keys)', async () => {
  const prevKey = process.env.FIREBASE_WEB_API_KEY;
  const prevProj = process.env.FIREBASE_WEB_PROJECT_ID;
  const prevAuthDom = process.env.FIREBASE_WEB_AUTH_DOMAIN;
  const prevAppId = process.env.FIREBASE_WEB_APP_ID;
  delete process.env.FIREBASE_WEB_API_KEY;
  delete process.env.FIREBASE_WEB_PROJECT_ID;
  delete process.env.FIREBASE_WEB_AUTH_DOMAIN;
  delete process.env.FIREBASE_WEB_APP_ID;

  try {
    const unsetRes = await reqJson('/api/public');
    assert.equal(unsetRes.status, 200);
    assert.equal(unsetRes.data.firebaseWebConfig, null, 'Must return null when Firebase Web Auth env vars are unset');

    process.env.FIREBASE_WEB_API_KEY = 'AIzaSyTestWebConfigOnly';
    process.env.FIREBASE_WEB_PROJECT_ID = 'fixfly-test-proj';
    process.env.FIREBASE_WEB_AUTH_DOMAIN = 'fixfly-test-proj.firebaseapp.com';
    process.env.FIREBASE_WEB_APP_ID = '1:123456:web:abcdef';

    const setRes = await reqJson('/api/public');
    assert.equal(setRes.status, 200);
    assert.deepEqual(setRes.data.firebaseWebConfig, {
      apiKey: 'AIzaSyTestWebConfigOnly',
      authDomain: 'fixfly-test-proj.firebaseapp.com',
      projectId: 'fixfly-test-proj',
      storageBucket: 'fixfly-test-proj.appspot.com',
      messagingSenderId: '',
      appId: '1:123456:web:abcdef'
    });
  } finally {
    if (prevKey === undefined) delete process.env.FIREBASE_WEB_API_KEY; else process.env.FIREBASE_WEB_API_KEY = prevKey;
    if (prevProj === undefined) delete process.env.FIREBASE_WEB_PROJECT_ID; else process.env.FIREBASE_WEB_PROJECT_ID = prevProj;
    if (prevAuthDom === undefined) delete process.env.FIREBASE_WEB_AUTH_DOMAIN; else process.env.FIREBASE_WEB_AUTH_DOMAIN = prevAuthDom;
    if (prevAppId === undefined) delete process.env.FIREBASE_WEB_APP_ID; else process.env.FIREBASE_WEB_APP_ID = prevAppId;
  }
});

test('18. Admin App all-optional task creation, pending filter, real notification statuses & clickable customer tracking link', async () => {
  // 1) Completely blank payload from Admin MUST succeed (all fields optional)
  const blankRes = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual'
    }
  });
  assert.equal(blankRes.status, 201, 'Admin manual task with all fields omitted must succeed');
  assert.match(blankRes.data.booking.bookingCode, /^FF-\d{4}-\d{4,}$/);
  assert.equal(blankRes.data.booking.customerName, 'Walk-in Customer');
  assert.equal(blankRes.data.booking.status, 'New');
  assert.ok(blankRes.data.trackingUrl && /\/t\/FF-\d{4}-\d+$/.test(blankRes.data.trackingUrl), 'Must generate short clickable customer tracking URL (/t/FF-...)');
  // Real honest notification status when no WhatsApp/Email provided — NEVER faked "sent"
  assert.equal(blankRes.data.notifications.whatsapp.status, 'skipped');
  assert.equal(blankRes.data.notifications.email.status, 'skipped');
  assert.equal(blankRes.data.booking.notificationSummary.whatsappStatus, 'skipped');
  assert.equal(blankRes.data.booking.notificationSummary.emailStatus, 'skipped');

  // Verify it appears in GET /api/bookings?status=pending and overview pendingTasks
  const pendingList = await reqJson('/api/bookings?status=pending', { token: adminToken });
  assert.equal(pendingList.status, 200);
  assert.ok(pendingList.data.bookings.some(b => b.id === blankRes.data.booking.id), 'Blank admin task must appear in Pending Tasks');

  const overview = await reqJson('/api/admin?view=overview', { token: adminToken });
  assert.equal(overview.status, 200);
  assert.equal(typeof overview.data.kpis.pendingTasks, 'number');
  assert.ok(overview.data.kpis.pendingTasks >= 1);

  // 2) Admin task with WhatsApp + Email + Device Model + Issue
  const fullTaskRes = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual',
      customerPhone: '9820112233',
      customerName: 'Sneha Kulkarni',
      customerEmail: 'sneha.k@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'MacBook Air M2',
      issueSummary: 'USB-C charging port loose and battery stuck at 1%'
    }
  });
  assert.equal(fullTaskRes.status, 201);
  const createdTask = fullTaskRes.data.booking;
  assert.equal(createdTask.deviceModel, 'MacBook Air M2');
  assert.ok(fullTaskRes.data.trackingUrl && fullTaskRes.data.trackingUrl.endsWith('/t/' + createdTask.bookingCode));
  // Without live SMTP/Resend or Meta credentials, status must be honest pending_config (NEVER fake "sent")
  assert.equal(fullTaskRes.data.notifications.whatsapp.status, 'pending_config');
  assert.equal(fullTaskRes.data.notifications.email.status, 'pending_config');
  assert.ok(fullTaskRes.data.notifications.whatsapp.fallbackUrl && fullTaskRes.data.notifications.whatsapp.fallbackUrl.includes('https://wa.me/919820112233'));

  // Verify notificationLogs store rich Email HTML CTA button + WhatsApp text with Booking ID, device model, issue & short tracking link
  const logs = await db.listCollection('notificationLogs', l => l.bookingId === createdTask.id);
  const emailLog = logs.find(l => l.channel === 'email');
  const waLog = logs.find(l => l.channel === 'whatsapp');
  assert.ok(emailLog, 'Email notification log must be persisted');
  assert.ok(emailLog.payload && emailLog.payload.html.includes(createdTask.bookingCode), 'Email HTML must contain Booking ID');
  assert.ok(emailLog.payload.html.includes('MacBook Air M2'), 'Email HTML must contain Device Model');
  assert.ok(emailLog.payload.html.includes(fullTaskRes.data.trackingUrl), 'Email HTML must contain clickable tracking URL button');
  assert.ok(waLog, 'WhatsApp notification log must be persisted');
  assert.ok(waLog.payload && waLog.payload.fallbackText.includes(createdTask.bookingCode), 'WhatsApp message must contain Booking ID');
  assert.ok(waLog.payload.fallbackText.includes(fullTaskRes.data.trackingUrl), 'WhatsApp message must contain short clickable tracking link');

  // Verify customer can click the short /t/FF-... tracking URL and view their Admin-created booking directly
  const parsedUrl = new URL(fullTaskRes.data.trackingUrl);
  const shortMatch = parsedUrl.pathname.match(/^\/t\/(FF-\d{4}-\d+)$/i);
  assert.ok(shortMatch, 'Tracking URL must use clean short /t/FF-... path');
  const redeemRes = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'redeem_link', token: shortMatch[1] }
  });
  assert.equal(redeemRes.status, 200);
  assert.ok(redeemRes.data.token, 'Redeem link must issue signed customer session token');

  const custView = await reqJson('/api/bookings?scope=customer', { token: redeemRes.data.token });
  assert.equal(custView.status, 200);
  assert.ok(custView.data.bookings.some(b => b.id === createdTask.id && b.deviceModel === 'MacBook Air M2'));
});

test('19. Redesigned Admin Panel UI/UX structure & synced assets across root, public/ and Android WebView assets', async () => {
  const rootHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const rootJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const pubHtml = fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8');
  const pubJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8');
  const apkHtml = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8');
  const apkJs = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8');

  // Verify exact parity across root, Vercel public/, and standalone Admin App WebView assets
  assert.equal(rootHtml, pubHtml, 'public/admin.html must match root admin.html');
  assert.equal(rootHtml, apkHtml, 'admin-app/src/main/assets/admin.html must match root admin.html');
  assert.equal(rootJs, pubJs, 'public/fixfly-admin.js must match root fixfly-admin.js');
  assert.equal(rootJs, apkJs, 'admin-app/src/main/assets/fixfly-admin.js must match root fixfly-admin.js');

  // Verify App-like Compact Mobile-first UI elements (clean header with burger + logo + wallet, floating round + Add Task FAB, NO home CTA, NO Tasks Dashboard text)
  assert.ok(rootHtml.includes('id="admin-bottom-nav"'), 'Admin Panel must include mobile bottom navigation');
  assert.ok(rootHtml.includes('id="admin-fab-add-task"'), 'Admin Panel must include floating round + Add Task FAB');
  assert.equal(rootHtml.includes('id="admin-header-add-btn"'), false, 'Header + button must be removed from top bar');
  assert.equal(rootHtml.includes('>Add New Task<'), false, 'Add button must be icon-only without Add New Task text');

  // Verify 3 compact task tabs & zero extra Add Task buttons or dashboard header copy on home
  assert.ok(rootJs.includes('id="task-tab-pending"'), 'Dashboard must render Pending tab');
  assert.ok(rootJs.includes('id="task-tab-completed"'), 'Dashboard must render Completed tab');
  assert.ok(rootJs.includes('id="task-tab-cancelled"'), 'Dashboard must render Cancelled tab');
  assert.equal(rootJs.includes('id="dashboard-add-task-btn"'), false, 'Home page Add New Task button must be removed');
  assert.equal(rootJs.includes('Tasks Dashboard'), false, 'Home page Tasks Dashboard heading text must be removed');
  assert.equal(rootJs.includes('Tap any card to view tasks or update status'), false, 'Home page subtitle text must be removed');
  assert.ok(rootJs.includes('id="nt-form"') && rootJs.includes('novalidate'), 'Add New Task form must use novalidate (all fields optional)');
  assert.ok(rootJs.includes('id="nt-phone"') && rootJs.includes('id="nt-name"') && rootJs.includes('id="nt-email"') && rootJs.includes('id="nt-device-model"') && rootJs.includes('id="nt-issue"'), 'Add New Task form must contain all 5 requested optional fields');
  assert.ok(rootJs.includes("location.protocol === 'file:'"), 'fixfly-admin.js must support Android WebView API_BASE resolution');

  // Verify backend Vercel read-only FS fix & Firestore undefined-property sanitizer
  const dbJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');
  assert.ok(dbJs.includes('os.tmpdir()') && dbJs.includes('stripUndefined') && dbJs.includes('ignoreUndefinedProperties'), 'db.js must use os.tmpdir() on Vercel and strip undefined values for Firestore');

  // Verify admin_manual task creation with X-Idempotency-Key returns clean JSON without undefined customerToken
  const idemTask = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': 'adm_test_idem_' + Date.now() },
    body: { action: 'create', source: 'admin_manual', customerName: 'Compact Test', deviceModel: 'Dell XPS' }
  });
  assert.equal(idemTask.status, 201, 'Admin task creation with X-Idempotency-Key must succeed');
  assert.equal('customerToken' in idemTask.data, false, 'admin_manual response must omit undefined customerToken');

  // Ensure zero `required` attributes exist inside openCreateBookingModal
  const modalStart = rootJs.indexOf('function openCreateBookingModal');
  const modalEnd = rootJs.indexOf('async function submitCreateBooking', modalStart);
  assert.ok(modalStart > -1 && modalEnd > modalStart);
  const modalSnippet = rootJs.slice(modalStart, modalEnd);
  // User explicitly required mandatory single-line Service Address across all forms
  assert.ok(modalSnippet.includes('id="nt-address" required'), 'Add New Task modal must mark single-line #nt-address as required');
  assert.ok(modalSnippet.includes('id="nt-email"') && !modalSnippet.includes('id="nt-email" required'), 'Optional email field must remain optional');
});

test('20. Passwordless Admin Panel (no ID/password gate), Vercel Node 22.x fix, /admin-portal routing & Live Preview local asset interception', async () => {
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const mainAct = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'MainActivity.kt'), 'utf8');

  // 1) Zero ID/Password login wall in Admin Panel HTML & JS
  assert.equal(adminHtml.includes('admin-auth-gate'), false, 'admin.html must not contain admin-auth-gate');
  assert.equal(adminHtml.includes('admin-header-signout'), false, 'admin.html must not contain Sign Out button');
  assert.equal(adminJs.includes('Fixfly Admin Login'), false, 'fixfly-admin.js must not render ID/password login screen');
  assert.equal(adminJs.includes('auth-password'), false, 'fixfly-admin.js must not render password input');
  assert.ok(adminJs.includes("'X-Fixfly-Admin': '1'"), 'fixfly-admin.js must send X-Fixfly-Admin header for direct passwordless access');

  // 2) Direct passwordless Admin session & API access work without login credentials
  const directAuth = await reqJson('/api/auth?scope=admin', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(directAuth.status, 200);
  assert.equal(directAuth.data.authenticated, true);
  assert.equal(directAuth.data.directAccess, true);
  assert.ok(directAuth.data.token);

  const directOverview = await reqJson('/api/admin?view=overview', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(directOverview.status, 200);
  assert.equal(directOverview.data.ok, true);

  // 3) Vercel build & routing fixes
  assert.equal(pkg.engines && pkg.engines.node, '22.x', 'package.json must use Vercel-supported Node 22.x');
  assert.equal(fs.existsSync(path.join(ROOT, 'admin-portal.html')), false, 'Stale admin-portal.html must be removed');
  assert.ok(vercelCfg.rewrites.some(r => r.source === '/admin-portal' && r.destination === '/admin.html'), 'vercel.json must route /admin-portal to /admin.html');

  // 4) Android Live Preview serves bundled local assets immediately
  assert.ok(mainAct.includes('shouldInterceptRequest') && mainAct.includes('interceptFixflyUserAsset'), 'MainActivity.kt must intercept local assets for instant Live Preview');
});

test('21. Pending counts consistency, multi-use direct View Task links, no-login booking lookup & private Admin integration setup', async () => {
  // 1) GET /api/bookings?status=pending returns real counts matching returned tasks (never 0 when tasks exist)
  const pendingRes = await reqJson('/api/bookings?status=pending', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(pendingRes.status, 200);
  assert.ok(pendingRes.data.counts && typeof pendingRes.data.counts.pending === 'number', 'GET /api/bookings must return counts object');
  assert.equal(pendingRes.data.counts.pending, pendingRes.data.bookings.length, 'counts.pending must match actual pending tasks list');
  assert.ok(pendingRes.data.counts.pending >= 1);

  // 2) Direct View Task tracking link (trk.*) can be clicked multiple times from WhatsApp/Email and returns exact bookingId
  const created = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Direct Link Tester',
      customerPhone: '9820445566',
      customerEmail: 'direct@example.com',
      deviceModel: 'HP Envy 15',
      issueSummary: 'Display hinge repair'
    }
  });
  assert.equal(created.status, 201);
  const trackUrl = new URL(created.data.trackingUrl);
  const shortCodeMatch = trackUrl.pathname.match(/^\/t\/(FF-\d{4}-\d+)$/i);
  assert.ok(shortCodeMatch, 'Auto notification tracking URL must use short /t/FF-... link');

  const click1 = await reqJson('/api/auth', { method: 'POST', body: { action: 'redeem_link', token: shortCodeMatch[1] } });
  assert.equal(click1.status, 200);
  assert.equal(click1.data.bookingId, created.data.booking.id);

  // Second click (e.g. after WhatsApp preview prefetch or reopening email) MUST still succeed
  const click2 = await reqJson('/api/auth', { method: 'POST', body: { action: 'redeem_link', token: shortCodeMatch[1] } });
  assert.equal(click2.status, 200);
  assert.equal(click2.data.bookingId, created.data.booking.id);

  // 3) No-login customer lookup (track_bookings) works by WhatsApp + Email
  const lookup = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'track_bookings', phone: '9820445566', email: 'direct@example.com' }
  });
  assert.equal(lookup.status, 200);
  assert.ok(lookup.data.token);

  // 4) Admin Settings Auto WhatsApp (Fast2SMS) & Email Setup saves privately in adminSecrets, updates readiness, and NEVER leaks in /api/public
  const saveInt = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'save_integrations',
      integrations: {
        resendApiKey: 're_test_private_secret_98765',
        emailFrom: 'Fixfly <info@fixfly.in>',
        fast2smsApiKey: 'f2s_test_private_wa_key_54321',
        fast2smsSenderNumber: '+919931354354'
      }
    }
  });
  assert.equal(saveInt.status, 200);
  assert.equal(saveInt.data.emailConfigured, true);
  assert.equal(saveInt.data.whatsappConfigured, true);
  assert.equal(saveInt.data.whatsappProvider, 'fast2sms');
  assert.ok(!JSON.stringify(saveInt.data).includes('re_test_private_secret_98765'), 'Raw Resend key must never be echoed back');
  assert.ok(!JSON.stringify(saveInt.data).includes('f2s_test_private_wa_key_54321'), 'Raw Fast2SMS API key must never be echoed back');

  const settingsRes = await reqJson('/api/admin?view=settings', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.data.readiness.email.status, 'configured');
  assert.equal(settingsRes.data.readiness.whatsapp.status, 'configured');
  assert.equal(settingsRes.data.readiness.whatsapp.provider, 'fast2sms');
  assert.equal(settingsRes.data.integrationConfig.hasResendApiKey, true);
  assert.equal(settingsRes.data.integrationConfig.hasFast2smsApiKey, true);
  assert.equal(settingsRes.data.integrationConfig.whatsappPhoneNumberId, undefined, 'Meta Phone Number ID field must be removed');
  assert.equal(settingsRes.data.integrationConfig.hasWhatsappAccessToken, undefined, 'Meta Access Token field must be removed');
  assert.ok(!JSON.stringify(settingsRes.data).includes('re_test_private_secret_98765'), 'Settings view must never leak raw Resend key');
  assert.ok(!JSON.stringify(settingsRes.data).includes('f2s_test_private_wa_key_54321'), 'Settings view must never leak raw Fast2SMS API key');

  const pubCheck = await reqJson('/api/public');
  assert.equal(pubCheck.status, 200);
  assert.ok(!JSON.stringify(pubCheck.data).includes('re_test_private_secret_98765'), 'Public API must never expose adminSecrets');
  assert.ok(!JSON.stringify(pubCheck.data).includes('f2s_test_private_wa_key_54321'), 'Public API must never expose adminSecrets');
});

test('22. Single-field My Booking lookup, resilient View Task link fallback, instant customer allBookings, compact Admin modal, 6-tab desktop header & unified API router', async () => {
  // 1) Admin creates a booking for phone 9076254354
  const adminCreated = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Rahmati Khatoon',
      customerPhone: '9076254354',
      customerEmail: 'rahmati@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'Lenovo ThinkPad',
      issueSummary: 'Display flickering on startup'
    }
  });
  assert.equal(adminCreated.status, 201);
  const adminBooking = adminCreated.data.booking;
  assert.ok(adminCreated.data.trackingUrl && adminCreated.data.trackingUrl.endsWith('/t/' + adminBooking.bookingCode));

  // 2) Single-field track_bookings lookup works with 10-digit phone, +91 formatted phone, email, and FF booking code
  for (const contactQuery of ['9076254354', '+91 9076254354', 'rahmati@example.com', adminBooking.bookingCode]) {
    const res = await reqJson('/api/auth', {
      method: 'POST',
      body: { action: 'track_bookings', contact: contactQuery }
    });
    assert.equal(res.status, 200, `Lookup with "${contactQuery}" must succeed`);
    assert.equal(res.data.found, true, `Lookup with "${contactQuery}" must find booking`);
    assert.ok(Array.isArray(res.data.bookings) && res.data.bookings.some(b => b.id === adminBooking.id), `Lookup with "${contactQuery}" must return adminBooking`);
    assert.ok(res.data.token, `Lookup with "${contactQuery}" must return signed session token`);
  }

  // 3) Customer books another service with same phone -> response immediately returns allBookings (both customer_web + admin_manual)
  const custCreated = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Rahmati Khatoon',
      customerPhone: '9076254354',
      customerEmail: 'rahmati@example.com',
      deviceCategory: 'Laptop',
      issueSummary: 'Battery backup low',
      serviceAddress: 'Andheri West, Mumbai'
    }
  });
  assert.equal(custCreated.status, 201);
  assert.ok(Array.isArray(custCreated.data.allBookings), 'customer_web booking create must return allBookings');
  assert.ok(custCreated.data.allBookings.some(b => b.id === custCreated.data.booking.id), 'allBookings must include newly booked task');
  assert.ok(custCreated.data.allBookings.some(b => b.id === adminBooking.id), 'allBookings must include earlier admin-created task for same phone');

  // 4) Resilient View Task trk. link: even if DB doc is missing (cold serverless container), HMAC-verified snapshot returns exact booking instead of 404
  const signedLink = auth.createDirectBookingTrackLink({ id: adminBooking.customerId, name: adminBooking.customerName, phoneDisplay: adminBooking.customerPhone, email: adminBooking.customerEmail }, adminBooking);
  const trkToken = signedLink.rawToken;
  await db.deleteDoc('bookings', adminBooking.id);
  const coldRedeem = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'redeem_link', token: trkToken }
  });
  assert.equal(coldRedeem.status, 200, 'View Task link must never fail with 404 on cold container');
  assert.equal(coldRedeem.data.ok, true);
  assert.equal(coldRedeem.data.bookingId, adminBooking.id);
  assert.ok(Array.isArray(coldRedeem.data.bookings) && coldRedeem.data.bookings.some(b => b.bookingCode === adminBooking.bookingCode), 'Cold redeem_link must return HMAC-verified booking snapshot');

  // 5) Static UI & router assertions
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.ok(appJs.includes('id="mb-track-contact"'), 'My Booking must use ONE single lookup input #mb-track-contact');
  assert.ok(appJs.includes('Enter Your WhatsApp Number or Email ID'), 'Single lookup input must have requested placeholder');
  assert.equal(appJs.includes('id="mb-track-phone"'), false, 'Old dual phone input must be removed');
  assert.equal(appJs.includes('id="mb-track-email"'), false, 'Old dual email input must be removed');

  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const detailStart = adminJs.indexOf('function openTaskDetailModal');
  const detailEnd = adminJs.indexOf('async function quickSetStatus', detailStart);
  assert.ok(detailStart > -1 && detailEnd > detailStart, 'openTaskDetailModal must exist');
  const detailSnippet = adminJs.slice(detailStart, detailEnd);
  assert.equal(detailSnippet.includes('Customer Notification Delivery'), false, 'Update Task modal must NOT show Customer Notification Delivery clutter');
  assert.equal(detailSnippet.includes('API Setup Pending'), false, 'Update Task modal must NOT show API Setup Pending clutter');
  assert.equal(detailSnippet.includes('Not Sent (No Contact)'), false, 'Update Task modal must NOT show Not Sent (No Contact) clutter');

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const navStart = indexHtml.indexOf('id="desktop-header-nav"');
  const navEnd = indexHtml.indexOf('</nav>', navStart);
  assert.ok(navStart > -1 && navEnd > navStart, '#desktop-header-nav must exist');
  const navHtml = indexHtml.slice(navStart, navEnd);
  for (const tab of ['>Home<', '>Services<', '>My Booking<', '>AMC<', '>Blog<', '>More<']) {
    assert.ok(navHtml.includes(tab), `Desktop header nav must include ${tab}`);
  }
  const topAnchors = navHtml.slice(0, navHtml.indexOf('<div class="relative group">')).match(/<a\s/g) || [];
  assert.equal(topAnchors.length, 5, 'Desktop header nav must have exactly 5 top-level links + 1 More dropdown = 6 tabs total');

  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  for (const ep of ['/api/auth', '/api/bookings', '/api/admin', '/api/cloudinary-config', '/t/:code']) {
    assert.ok(vercelCfg.rewrites.some(r => r.source === ep && r.destination.startsWith('/api/router?__route=')), `vercel.json must route ${ep} through extensionless /api/router`);
  }
  assert.equal(vercelCfg.rewrites.some(r => String(r.destination || '').includes('/api/router.js')), false, 'vercel.json must NEVER target /api/router.js (causes Vercel 404 NOT_FOUND)');
});

test('23. Automatic customer emails fire on EVERY booking lifecycle event (create, status update, engineer assign, reschedule, complete, cancel) & Firestore diagnostics work', async () => {
  // Save a test engineer first
  const engRes = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'save_engineer', name: 'Amit Verma', phone: '9820998877', city: 'Mumbai' }
  });
  assert.equal(engRes.status, 200);
  const engineerId = engRes.data.engineer.id;

  // Create booking with customer email
  const bRes = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Auto Mail Tester',
      customerPhone: '9820123456',
      customerEmail: 'automail@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'Dell Latitude 5420',
      issueSummary: 'SSD upgrade & Windows install'
    }
  });
  assert.equal(bRes.status, 201);
  const bookingId = bRes.data.booking.id;

  // 1) Status update -> must dispatch booking_status_updated email
  const stRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'update_status', bookingId, status: 'Confirmed' }
  });
  assert.equal(stRes.status, 200);
  assert.ok(stRes.data.notifications && stRes.data.notifications.email, 'Status update must trigger email notification');
  assert.equal(stRes.data.notifications.email.templateKey, 'booking_status_updated');
  assert.equal(stRes.data.notifications.email.recipient, 'automail@example.com');

  // 2) Assign engineer -> must dispatch engineer_assigned email with engineer name in HTML
  const assignRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'update_status', bookingId, assignedEngineerId: engineerId }
  });
  assert.equal(assignRes.status, 200);
  assert.ok(assignRes.data.notifications && assignRes.data.notifications.email, 'Engineer assign must trigger email notification');
  assert.equal(assignRes.data.notifications.email.templateKey, 'engineer_assigned');
  assert.ok(assignRes.data.notifications.email.payload.html.includes('Amit Verma'), 'Engineer assigned email must include assigned engineer name');

  // 3) Reschedule -> must dispatch booking_rescheduled email
  const reschedRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'reschedule', bookingId, newDate: '2026-12-28', newTime: '02:00 PM - 04:00 PM', reason: 'Customer requested afternoon slot' }
  });
  assert.equal(reschedRes.status, 200);
  assert.equal(reschedRes.data.notifications.email.templateKey, 'booking_rescheduled');

  // 4) Complete -> must dispatch booking_completed email
  const compRes = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'complete',
      bookingId,
      resolutionNote: '512GB NVMe SSD installed and OS configured',
      serviceCharge: 699,
      amountPaid: 699,
      serviceWarrantyCode: '90_days'
    }
  });
  assert.equal(compRes.status, 200);
  assert.equal(compRes.data.notifications.email.templateKey, 'booking_completed');

  // 5) Firestore diagnostics endpoint & health payload
  const fsTest = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'test_firestore' }
  });
  assert.equal(fsTest.status, 200);
  assert.ok(fsTest.data.firestore && typeof fsTest.data.firestore.active === 'boolean');

  const health = await reqJson('/api/health');
  assert.equal(health.status, 200);
  assert.ok(health.data.firestore && typeof health.data.firestore.mode === 'string');
});

test('24. Short button-only Email/WhatsApp links, clean Update Task modal (no New/Confirmed/In Progress), and Desktop-only Sidebar with live AMC badge', async () => {
  // 1) Tracking link is short (/t/FF-...) and Email HTML is button-only (no ugly "Or open directly:" raw URL wall)
  const bRes = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Short Link User',
      customerPhone: '9820778899',
      customerEmail: 'shortlink@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'Asus ZenBook',
      issueSummary: 'Keyboard backlight not working'
    }
  });
  assert.equal(bRes.status, 201);
  const shortUrl = bRes.data.trackingUrl;
  assert.ok(shortUrl.length < 60, `Short tracking URL must stay under 60 chars (got ${shortUrl.length})`);
  assert.equal(shortUrl.includes('booking_token=trk.'), false, 'Customer tracking URL must NOT expose long trk. query blob');
  assert.match(shortUrl, /\/t\/FF-\d{4}-\d+$/);

  const emailHtml = bRes.data.notifications.email.payload.html;
  assert.equal(emailHtml.includes('Or open directly:'), false, 'Email HTML must be button-only without raw URL line');
  assert.ok(emailHtml.includes('href="' + shortUrl + '"'), 'Email CTA button must link to short /t/FF-... URL');

  // 2) Update Task modal has NO New / Confirmed / In Progress buttons
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const modalStart = adminJs.indexOf('function openTaskDetailModal');
  const modalEnd = adminJs.indexOf('async function quickSetStatus', modalStart);
  assert.ok(modalStart > -1 && modalEnd > modalStart);
  const modalHtml = adminJs.slice(modalStart, modalEnd);
  assert.equal(modalHtml.includes('quickSetStatus'), false, 'Update Task modal must NOT render New/Confirmed/In Progress buttons');
  assert.ok(modalHtml.includes('openCompleteModal') && modalHtml.includes('openRescheduleModal') && modalHtml.includes('openCancelModal'), 'Modal must keep Complete, Reschedule & Cancel');

  // 3) Desktop-only always-visible sidebar with icons & live AMC enquiry badge (mobile bottom nav untouched)
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(adminHtml.includes('id="admin-desktop-sidebar"') && adminHtml.includes('hidden md:flex'), 'admin.html must include desktop-only sidebar');
  assert.ok(adminHtml.includes('id="admin-bottom-nav"') && adminHtml.includes('md:hidden'), 'admin.html must preserve mobile-only bottom nav');
  for (const label of ['AMC Enquiries', 'Products', 'Software', 'Blogs', 'Services', 'Settings', 'Engineers & Staff', 'Reports & Logs']) {
    assert.ok(adminJs.includes(label), `Desktop sidebar must include ${label}`);
  }
  assert.ok(adminJs.includes('id="sidebar-amc-badge"'), 'Desktop sidebar must render live AMC enquiry badge #sidebar-amc-badge');

  // 4) Submitting a new AMC enquiry increments newAmcCount in both overview & alerts endpoints
  const beforeAlerts = await reqJson('/api/admin?view=alerts', { headers: { 'X-Fixfly-Admin': '1' } });
  const beforeCount = Number(beforeAlerts.data.newAmcCount || 0);

  const amcSubmit = await reqJson('/api/public', {
    method: 'POST',
    body: {
      action: 'amc_enquiry',
      name: 'Rajesh Mehta',
      companyName: 'Mehta Tech Pvt Ltd',
      phone: '9820554433',
      email: 'rajesh@mehtatech.in',
      city: 'Navi Mumbai',
      deviceCount: '25 Laptops & Desktops',
      notes: 'Annual office IT AMC quote needed'
    }
  });
  assert.equal(amcSubmit.status, 201);

  const afterAlerts = await reqJson('/api/admin?view=alerts', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(afterAlerts.status, 200);
  assert.equal(afterAlerts.data.newAmcCount, beforeCount + 1, 'Alerts API must increment newAmcCount for live sidebar badge');

  const afterOverview = await reqJson('/api/admin?view=overview', { headers: { 'X-Fixfly-Admin': '1' } });
  assert.equal(afterOverview.status, 200);
  assert.equal(afterOverview.data.newAmcCount, beforeCount + 1, 'Overview API must return live newAmcCount');
});

test('25. Cloudinary reschedule 2-image hosting, attractive animated Fixfly emails, and connected User + Admin Android APK launchers', async () => {
  // 1) /api/cloudinary-config endpoint is wired and returns existing Fixfly Cloudinary cloudName
  const cldCfg = await reqJson('/api/cloudinary-config');
  assert.equal(cldCfg.status, 200);
  assert.equal(cldCfg.data.configured, true);
  assert.equal(cldCfg.data.cloudName, 'muy6zdcd');

  // 2) Create a booking with customer email and reschedule it with 2 Cloudinary photo URLs
  const createRes = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Cloudinary Photo Tester',
      customerPhone: '9820667788',
      customerEmail: 'cldphoto@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'HP Victus 16',
      issueSummary: 'Keyboard replacement needed'
    }
  });
  assert.equal(createRes.status, 201);
  const bId = createRes.data.booking.id;

  const photo1 = 'https://res.cloudinary.com/muy6zdcd/image/upload/f_auto,q_auto/fixfly/reschedules/photo_one.jpg';
  const photo2 = 'https://res.cloudinary.com/muy6zdcd/image/upload/f_auto,q_auto/fixfly/reschedules/photo_two.jpg';
  const rsRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'reschedule',
      bookingId: bId,
      reason: 'Laptop pickup for keyboard replacement',
      newDate: '2026-12-10',
      newTime: '12:00 PM - 3:00 PM',
      images: [
        { url: photo1, publicId: 'fixfly/reschedules/photo_one', fileName: 'keyboard_front.jpg' },
        { url: photo2, publicId: 'fixfly/reschedules/photo_two', fileName: 'keyboard_back.jpg' }
      ]
    }
  });
  assert.equal(rsRes.status, 200);
  const rsEvent = rsRes.data.booking.events.find(e => e.type === 'rescheduled');
  assert.ok(rsEvent && rsEvent.images.length === 2, 'Reschedule event must preserve both Cloudinary photos');
  assert.equal(rsEvent.images[0].url, photo1);
  assert.equal(rsEvent.images[1].url, photo2);
  assert.equal(rsEvent.images[0].provider, 'cloudinary');

  // 3) Customer lookup receives the exact same permanent Cloudinary image URLs
  const custLookup = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'track_bookings', contact: '9820667788' }
  });
  assert.equal(custLookup.status, 200);
  const custBooking = custLookup.data.bookings.find(b => b.id === bId);
  const custRsEvt = custBooking && custBooking.events.find(e => e.type === 'rescheduled');
  assert.ok(custRsEvt && custRsEvt.images[0].url === photo1 && custRsEvt.images[1].url === photo2, 'Customer My Bookings must receive both Cloudinary reschedule photos');

  // 4) Reschedule customer email is attractive, professional, animated, button-only, and includes the 2 Cloudinary photos
  const emailHtml = rsRes.data.notifications.email.payload.html;
  assert.ok(emailHtml.includes('@keyframes fixflyShimmer') && emailHtml.includes('@keyframes fixflyPulse') && emailHtml.includes('@keyframes fixflyFloat'), 'Email HTML must include smooth CSS @keyframes animations');
  assert.ok(emailHtml.includes('https://fixfly.in/fixfly-logo.png'), 'Email header must include official Fixfly logo');
  assert.ok(emailHtml.includes('Booked') && emailHtml.includes('Assigned') && emailHtml.includes('Repairing') && emailHtml.includes('Completed'), 'Email must include 4-step service progress tracker');
  assert.ok(emailHtml.includes(photo1) && emailHtml.includes(photo2), 'Reschedule email must display both uploaded Cloudinary photos');
  assert.equal(emailHtml.includes('Or open directly:'), false, 'Email must remain button-only without raw URL line');

  // 5) Separate User App (:app) & Standalone Admin App (:admin-app) manifests, deep links & synced cloudinary-config.js
  const userManifest = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.ok(userManifest.includes('android:name=".MainActivity"'), 'User APK manifest must expose MainActivity');
  assert.equal(userManifest.includes('AdminLauncherActivity'), false, 'User APK must NOT attach AdminLauncherActivity');
  assert.ok(userManifest.includes('android:pathPrefix="/t/"'), 'User APK manifest must support /t/ tracking deep links');

  const adminManifest = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.ok(adminManifest.includes('android:name=".AdminMainActivity"'), 'Standalone Admin APK manifest must expose AdminMainActivity');
  assert.ok(adminManifest.includes('android:pathPrefix="/admin"'), 'Admin APK manifest must support /admin deep links');

  const mainKt = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'MainActivity.kt'), 'utf8');
  assert.ok(mainKt.includes('resolveLaunchUrl') && mainKt.includes('onNewIntent'), 'User MainActivity.kt must support deep links');

  const rootCld = fs.readFileSync(path.join(ROOT, 'cloudinary-config.js'), 'utf8');
  const pubCld = fs.readFileSync(path.join(ROOT, 'public', 'cloudinary-config.js'), 'utf8');
  const apkCld = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'cloudinary-config.js'), 'utf8');
  const adminApkCld = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'cloudinary-config.js'), 'utf8');
  assert.equal(rootCld, pubCld, 'public/cloudinary-config.js must match root');
  assert.equal(rootCld, apkCld, 'app/src/main/assets/cloudinary-config.js must match root');
  assert.equal(rootCld, adminApkCld, 'admin-app/src/main/assets/cloudinary-config.js must match root');
  assert.ok(rootCld.includes('appassets.androidplatform.net'), 'cloudinary-config.js must support Android WebView API_BASE');
});

test('26. Simplified auto-paid Complete Task, direct /t/ email link to My Bookings & corporate letterhead PDF invoice', async () => {
  // 1) Simplified Complete Task modal UI in fixfly-admin.js has removed unwanted fields
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  for (const removedId of ['id="ct-eng-phone"', 'id="ct-other"', 'id="ct-paid"', 'id="ct-method"', 'id="ct-pay-ref"', 'id="ct-internal"']) {
    assert.equal(adminJs.includes(removedId), false, `Complete Task modal must NOT contain ${removedId}`);
  }
  assert.ok(adminJs.includes('markPaidInFull: true'), 'Complete Task payload must default to paid in full');
  assert.ok(adminJs.includes('Pending Balance: ₹0'), 'Complete Task modal must show zero pending balance');

  // 2) Create a fresh booking and complete it via simplified payload (omitting amountPaid, otherCharges, paymentMethod, paymentReference, internalNotes)
  const created = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      customerName: 'Neha Deshmukh',
      customerPhone: '9820778899',
      customerEmail: 'neha.deshmukh@fixfly-test.in',
      deviceCategory: 'Laptop',
      deviceModel: 'Dell XPS 13',
      issueSummary: 'Keyboard and SSD upgrade',
      serviceName: 'Laptop Repair',
      serviceAddress: 'Flat 402, Pali Hill, Bandra West, Mumbai'
    }
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const bId = created.data.booking.id;
  const bNumber = created.data.booking.bookingCode;
  assert.ok(bNumber && bNumber.startsWith('FF-'), 'Created booking must have FF-... bookingCode');

  const completed = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'complete',
      bookingId: bId,
      engineerName: 'Amit Verma',
      resolutionNote: 'Installed 512GB NVMe SSD and replaced backlit keyboard.',
      serviceCharge: 1200,
      serviceWarrantyCode: '30_days',
      discount: 200,
      markPaidInFull: true,
      spares: [
        { partName: '512GB NVMe SSD', quantity: 1, unitPrice: 3500, warrantyCode: '1_year' },
        { partName: 'Dell Backlit Keyboard', quantity: 1, unitPrice: 1500, warrantyCode: '180_days' }
      ]
    }
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  const inv = completed.data.invoice;
  assert.ok(inv && inv.id, 'Completion must generate invoice');
  assert.equal(inv.grandTotal, 6000, '1200 + 3500 + 1500 - 200 = 6000');
  assert.equal(inv.otherCharges, 0, 'Other charges must default to 0');
  assert.equal(inv.amountPaid, 6000, 'Amount paid must automatically equal Grand Total');
  assert.equal(inv.balanceDue, 0, 'Pending balance must automatically be ₹0');
  assert.equal(inv.paymentStatus, 'Paid', 'Payment status must automatically be Paid');

  // 3) Email CTA button link (/t/FF-...) performs 302 redirect directly to /my-bookings?track=...#my-bookings AND sets HttpOnly session cookie
  const trackResp = await fetch(`${baseUrl}/t/${encodeURIComponent(bNumber)}`, {
    method: 'GET',
    redirect: 'manual'
  });
  assert.equal(trackResp.status, 302, 'GET /t/:code must redirect directly to My Bookings');
  const location = trackResp.headers.get('location') || '';
  assert.ok(location.startsWith(`/my-bookings?track=${encodeURIComponent(bNumber)}`), `Redirect target must open /my-bookings with track param, got: ${location}`);
  assert.ok(location.includes('#my-bookings'), 'Redirect target must include #my-bookings hash');
  const setCookie = trackResp.headers.get('set-cookie') || '';
  assert.ok(setCookie.includes('fixfly_customer_session='), 'GET /t/:code must immediately set customer session cookie');

  // Verify frontend routing guards in index.html & fixfly-app.js prevent Home fallback on ?track= / /t/
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.ok(indexHtml.includes("qTrack.get('track')") && indexHtml.includes("searchParams.get('track')") && indexHtml.includes("view-my-bookings"), 'index.html must immediately switch to My Bookings when ?track= is present');
  assert.ok(appJs.includes('ensureMyBookingsViewVisible') && appJs.includes('pendingRedeemPromise'), 'fixfly-app.js must deduplicate redeem and enforce My Bookings view');

  // 4) Upgraded PDF invoice embeds Fixfly corporate letterhead banner, crisp structure & ZERO GST terms
  assert.ok(
    fs.existsSync(path.join(ROOT, 'data', 'invoice-header.jpg')) || fs.existsSync(path.join(ROOT, 'data', 'invoice-header.png')),
    'Fixfly corporate letterhead asset must exist in /data/ for Vercel bundling'
  );
  const pdfResp = await fetch(`${baseUrl}/api/invoices?invoiceId=${encodeURIComponent(inv.id)}&format=pdf`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(pdfResp.status, 200);
  const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
  assert.ok(pdfBuf.subarray(0, 5).toString('ascii') === '%PDF-', 'Invoice response must be a valid PDF');
  const pdfLatin1 = pdfBuf.toString('latin1');
  assert.ok(pdfLatin1.includes('/Subtype /Image'), 'PDF invoice must embed the Fixfly corporate letterhead banner image');
  assert.ok(pdfLatin1.includes('SERVICE INVOICE'), 'PDF invoice must include SERVICE INVOICE header');
  assert.ok(pdfLatin1.includes('PAID IN FULL'), 'PDF invoice must include PAID IN FULL badge');
  assert.ok(pdfLatin1.includes('Customer Detail'), 'PDF invoice must include crisp Customer Detail section');
  assert.ok(pdfLatin1.includes('Name of Product / Service'), 'PDF invoice must include crisp items table columns');
  for (const forbidden of ['GSTIN', 'CGST', 'SGST', 'IGST', 'Tax Invoice', 'Taxable Value']) {
    assert.equal(pdfLatin1.includes(forbidden), false, `PDF invoice must remain strictly Non-GST (found ${forbidden})`);
  }

  // 5) Admin modal backdrop NEVER closes on outside click + cache-busted scripts + prerendered My Bookings + Resolution Note wrapping
  assert.equal(adminJs.includes('if (e.target === host) closeModal()'), false, 'Admin popups must NOT close when clicking outside the popup');
  assert.ok(adminJs.includes('host.onclick = null;'), 'Admin modal host must explicitly disable backdrop click-to-close');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(adminHtml.includes('/fixfly-admin.js?v='), 'admin.html must cache-bust fixfly-admin.js');
  assert.ok(indexHtml.includes('/fixfly-app.js?v='), 'index.html must cache-bust fixfly-app.js');
  const mbPrerendered = fs.readFileSync(path.join(ROOT, 'my-bookings', 'index.html'), 'utf8');
  assert.ok(mbPrerendered.includes('id="view-home" class="spa-view hidden"'), 'Prerendered my-bookings/index.html must hide view-home in static HTML');
  assert.ok(mbPrerendered.includes('id="view-my-bookings" class="spa-view block '), 'Prerendered my-bookings/index.html must show view-my-bookings in static HTML');
  assert.ok(appJs.includes('overflow-wrap:anywhere;word-break:break-word;'), 'Resolution Note and booking card text must wrap safely inside card borders');
});

test('27. Admin permanent delete (task, payment, user), one-time 9090 PIN lock & animated User splash screen with transparent Fixfly logo', async () => {
  // 1) Create a customer with 2 bookings, complete one so invoice + payment exist
  const b1Res = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      customerName: 'Delete Test User',
      customerPhone: '9820991122',
      customerEmail: 'delete.test@fixfly-test.in',
      deviceCategory: 'Laptop',
      deviceModel: 'Lenovo ThinkPad T14',
      issueSummary: 'Screen flicker & battery drain',
      serviceName: 'Laptop Repair',
      serviceAddress: 'Powai, Mumbai'
    }
  });
  assert.equal(b1Res.status, 201);
  const b1Id = b1Res.data.booking.id;
  const custId = b1Res.data.booking.customerId;
  assert.ok(custId, 'Booking must create/link a customerId');

  const compRes = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'complete',
      bookingId: b1Id,
      engineerName: 'Sandeep Joshi',
      resolutionNote: 'Replaced battery pack.',
      serviceCharge: 500,
      spares: [{ partName: 'ThinkPad Battery', quantity: 1, unitPrice: 2000, warrantyCode: '180_days' }],
      markPaidInFull: true
    }
  });
  assert.equal(compRes.status, 200);
  const invId = compRes.data.invoice.id;

  // Fetch payments to find the auto-recorded payment ID
  const payListBefore = await reqJson('/api/admin?view=payments', { token: adminToken });
  assert.equal(payListBefore.status, 200);
  const targetPay = (payListBefore.data.payments || []).find(p => p.invoiceId === invId);
  assert.ok(targetPay && targetPay.id, 'Completed task must have an auto-recorded payment');

  // 1a) Permanently delete payment & verify invoice balance recalculates to Unpaid
  const delPayRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'delete_payment', paymentId: targetPay.id }
  });
  assert.equal(delPayRes.status, 200, JSON.stringify(delPayRes.data));
  assert.equal(delPayRes.data.deletedPaymentId, targetPay.id);
  assert.equal(delPayRes.data.invoice.amountPaid, 0, 'Deleting the only payment must reset amountPaid to 0');
  assert.equal(delPayRes.data.invoice.balanceDue, 2500, 'Deleting payment must recalculate balanceDue');
  assert.equal(delPayRes.data.invoice.paymentStatus, 'Unpaid');

  const payListAfter = await reqJson('/api/admin?view=payments', { token: adminToken });
  assert.equal((payListAfter.data.payments || []).some(p => p.id === targetPay.id), false, 'Deleted payment must no longer exist');

  // 1b) Permanently delete booking b1 & verify cascading deletion of booking + invoice
  const delBookRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'delete_booking', bookingId: b1Id }
  });
  assert.equal(delBookRes.status, 200, JSON.stringify(delBookRes.data));
  assert.equal(delBookRes.data.deletedBookingId, b1Id);
  assert.equal(delBookRes.data.removedInvoices, 1);

  const b1Check = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(b1Id)}`, { token: adminToken });
  assert.equal(b1Check.status, 404, 'Deleted booking must return 404');

  // 1c) Create a second booking for the same customer, then permanently delete the customer
  const b2Res = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      customerName: 'Delete Test User',
      customerPhone: '9820991122',
      customerEmail: 'delete.test@fixfly-test.in',
      deviceCategory: 'MacBook',
      deviceModel: 'MacBook Air M2',
      issueSummary: 'Charging port check',
      serviceName: 'MacBook Repair',
      serviceAddress: 'Powai, Mumbai'
    }
  });
  assert.equal(b2Res.status, 201);
  const b2Id = b2Res.data.booking.id;

  const delCustRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'delete_customer', customerId: custId }
  });
  assert.equal(delCustRes.status, 200, JSON.stringify(delCustRes.data));
  assert.equal(delCustRes.data.deletedCustomerId, custId);
  assert.ok(delCustRes.data.deletedBookingsCount >= 1, 'Deleting customer must cascade delete linked bookings');

  const b2Check = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(b2Id)}`, { token: adminToken });
  assert.equal(b2Check.status, 404, 'Linked booking must be permanently removed when customer is deleted');

  const custListAfter = await reqJson('/api/admin?view=customers', { token: adminToken });
  assert.equal((custListAfter.data.customers || []).some(c => c.id === custId), false, 'Deleted customer must no longer appear in Customers list');

  // 2) Admin UI permanent delete controls + One-time 9090 PIN lock
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminJs.includes('openPermanentDeleteModal') && adminJs.includes('confirmPermanentDelete'), 'fixfly-admin.js must expose permanent delete confirmation flow');
  assert.ok(adminJs.includes("action: 'delete_booking'") && adminJs.includes("action: 'delete_payment'") && adminJs.includes("action: 'delete_customer'"), 'fixfly-admin.js must wire permanent delete for tasks, payments, and customers');

  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(adminHtml.includes('id="admin-pin-gate"') && adminHtml.includes("REQUIRED_PIN = '9090'"), 'admin.html must enforce 9090 PIN lock');
  assert.ok(adminHtml.includes('fixfly_admin_pin_session_v2') && adminHtml.includes('clearLegacyPermanentUnlock'), 'admin.html PIN unlock must use sessionStorage and purge legacy permanent bypass');

  // 3) Transparent Fixfly logo PNG exists with RGBA alpha channel across Web, public/, and Android APK assets
  for (const relLogo of ['fixfly-logo-transparent.png', path.join('public', 'fixfly-logo-transparent.png'), path.join('app', 'src', 'main', 'assets', 'fixfly-logo-transparent.png')]) {
    const absLogo = path.join(ROOT, relLogo);
    assert.ok(fs.existsSync(absLogo), `Transparent Fixfly logo missing at ${relLogo}`);
    const png = fs.readFileSync(absLogo);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${relLogo} must be a valid PNG`);
    const colorType = png[25]; // IHDR color type: 6 = RGBA (truecolor with alpha)
    assert.equal(colorType, 6, `${relLogo} must have alpha transparency (PNG color type 6, got ${colorType})`);
  }

  // 4) Animated professional splash screen synced to root, public/, and Android APK assets
  for (const relHtml of ['index.html', path.join('public', 'index.html'), path.join('app', 'src', 'main', 'assets', 'index.html')]) {
    const html = fs.readFileSync(path.join(ROOT, relHtml), 'utf8');
    assert.ok(html.includes('id="fixfly-splash-screen"'), `${relHtml} must include animated splash screen`);
    assert.ok(html.includes('/fixfly-logo-transparent.png'), `${relHtml} splash must use transparent Fixfly logo`);
    assert.ok(html.includes('Trusted Laptop Repair Service'), `${relHtml} splash must include Trusted Laptop Repair Service`);
    assert.ok(html.includes('ISO 9001 : 2015 Certified'), `${relHtml} splash must include ISO 9001 : 2015 Certified`);
    assert.ok(html.includes('4.7 Google Reviews'), `${relHtml} splash must include 4.7 Google Reviews`);
    assert.ok(html.includes('#EA4335') && html.includes('#4285F4') && html.includes('#FBBC05') && html.includes('#34A853'), `${relHtml} splash must include original 4-color Google logo SVG`);
    assert.ok(html.includes('Same Day Service &amp; Solutions'), `${relHtml} splash must include Same Day Service & Solutions`);
  }
});

test('28. Dedicated Payment & Profit tab, live Header Total Earning auto-sync, Engineer/Month/Year filters, task expense Net Profit & Admin AI Studio preview default', async () => {
  // 1) Baseline earning before completing 2 new tasks
  const beforePay = await reqJson('/api/admin?view=payments', { token: adminToken });
  assert.equal(beforePay.status, 200);
  const baseEarning = Number(beforePay.data.summary.totalEarning || 0);
  const baseProfit = Number(beforePay.data.summary.totalProfit || 0);

  // 2) Create & complete Task A (Engineer: Rajesh Kumar, Bill ₹3,000) and Task B (Engineer: Vikram Singh, Bill ₹5,000)
  const bA = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      customerName: 'Profit Customer A',
      customerPhone: '9820445511',
      customerEmail: 'profit.a@fixfly-test.in',
      deviceCategory: 'Laptop',
      deviceModel: 'HP Envy 15',
      issueSummary: 'SSD + RAM upgrade',
      serviceName: 'Laptop Repair',
      serviceAddress: 'Andheri, Mumbai'
    }
  });
  assert.equal(bA.status, 201, JSON.stringify(bA.data));
  const bAId = bA.data.booking.id;

  const compA = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'complete',
      bookingId: bAId,
      engineerName: 'Rajesh Kumar',
      resolutionNote: 'Upgraded NVMe SSD and cleaned fans.',
      serviceCharge: 1000,
      spares: [{ partName: 'NVMe SSD', quantity: 1, unitPrice: 2000, warrantyCode: '1_year' }],
      markPaidInFull: true
    }
  });
  assert.equal(compA.status, 200);

  const bB = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      customerName: 'Profit Customer B',
      customerPhone: '9820445522',
      customerEmail: 'profit.b@fixfly-test.in',
      deviceCategory: 'MacBook',
      deviceModel: 'MacBook Pro 14',
      issueSummary: 'Display hinge & battery',
      serviceName: 'MacBook Repair',
      serviceAddress: 'Bandra, Mumbai'
    }
  });
  assert.equal(bB.status, 201, JSON.stringify(bB.data));
  const bBId = bB.data.booking.id;

  const compB = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'complete',
      bookingId: bBId,
      engineerName: 'Vikram Singh',
      resolutionNote: 'Replaced battery and adjusted hinge.',
      serviceCharge: 1500,
      spares: [{ partName: 'MacBook Battery', quantity: 1, unitPrice: 3500, warrantyCode: '180_days' }],
      markPaidInFull: true
    }
  });
  assert.equal(compB.status, 200);

  // 3) Verify Total Earning auto-increments immediately by ₹8,000 in overview, alerts, and payments without manual payment entry
  const [ovAfter, alertsAfter, payAfter] = await Promise.all([
    reqJson('/api/admin?view=overview', { token: adminToken }),
    reqJson('/api/admin?view=alerts', { token: adminToken }),
    reqJson('/api/admin?view=payments', { token: adminToken })
  ]);
  assert.equal(ovAfter.data.kpis.completedTasksEarning, baseEarning + 8000, 'Overview KPI must auto-add completed task billing');
  assert.equal(alertsAfter.data.totalEarning, baseEarning + 8000, 'Alerts live sync must auto-add completed task billing');
  assert.equal(payAfter.data.summary.totalEarning, baseEarning + 8000, 'Payments view summary must auto-add completed task billing');

  const taskARec = payAfter.data.completedTasks.find(t => t.id === bAId);
  const taskBRec = payAfter.data.completedTasks.find(t => t.id === bBId);
  assert.ok(taskARec && taskARec.engineerName === 'Rajesh Kumar' && taskARec.billAmount === 3000);
  assert.ok(taskBRec && taskBRec.engineerName === 'Vikram Singh' && taskBRec.billAmount === 5000);
  assert.ok(taskARec.completedMonth >= 1 && taskARec.completedMonth <= 12 && taskARec.completedYear >= 2025);
  assert.ok(payAfter.data.availableEngineers.includes('Rajesh Kumar') && payAfter.data.availableEngineers.includes('Vikram Singh'));

  // 4) Add task expenses (₹1,200 on Task A, ₹2,300 on Task B) and verify per-task Net Profit & Total Profit update automatically
  const expA = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_task_expense', bookingId: bAId, expenseAmount: 1200, expenseNote: 'SSD purchase cost + travel' }
  });
  assert.equal(expA.status, 200);
  assert.equal(expA.data.netProfit, 1800, 'Task A Net Profit must be 3000 - 1200 = 1800');

  const expB = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_task_expense', bookingId: bBId, expenseAmount: 2300, expenseNote: 'MacBook battery wholesale cost' }
  });
  assert.equal(expB.status, 200);
  assert.equal(expB.data.netProfit, 2700, 'Task B Net Profit must be 5000 - 2300 = 2700');

  const payFinal = await reqJson('/api/admin?view=payments', { token: adminToken });
  assert.equal(payFinal.data.summary.totalEarning, baseEarning + 8000, 'Total Earning remains full billing amount');
  assert.equal(payFinal.data.summary.totalProfit, baseProfit + 4500, 'Total Profit must deduct total expenses (8000 - 3500 = 4500)');
  const updatedA = payFinal.data.completedTasks.find(t => t.id === bAId);
  assert.equal(updatedA.expenseAmount, 1200);
  assert.equal(updatedA.netProfit, 1800);
  assert.equal(updatedA.expenseNote, 'SSD purchase cost + travel');

  // 5) Verify UI wiring: Header Net Profit button (after subtracting all expenses), Desktop Sidebar Payment button, Mobile 5-tab bottom nav Payment tab, 2 top tabs, Engineer/Month/Year filters & direct inline Expense input
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminHtml.includes('id="admin-header-earning-btn"') && adminHtml.includes('id="admin-header-earning-val"'), 'Header must include live Net Profit wallet button');
  assert.ok(adminHtml.includes('>Wallet<'), 'Header pill label must be Wallet');
  assert.equal(adminHtml.includes('>Total Earning<'), false, 'Header pill label must no longer read Total Earning');
  assert.ok(adminJs.includes('valEl.textContent = formatInr(netProfitVal)'), 'Header pill must display final Net Profit after subtracting all expenses');
  assert.ok(adminHtml.includes("FixflyAdmin.switchOpsTab('payment')") && adminHtml.includes('data-anav="payment"'), 'Mobile bottom nav & header Net Profit button must route to Payment tab');
  assert.ok(adminJs.includes("id: 'payment'") && adminJs.includes('id="payment-tab-earning"') && adminJs.includes('id="payment-tab-profit"'), 'Desktop sidebar & Payment page must include Payment button and Total Earning / Total Profit tabs');
  assert.ok(adminJs.includes('id="pay-filter-engineer"') && adminJs.includes('id="pay-filter-month"') && adminJs.includes('id="pay-filter-year"'), 'Payment page must provide Engineer, Month, and Year filters');
  assert.ok(adminJs.includes('id="pay-inline-exp-') && adminJs.includes('handleInlineExpenseInput') && adminJs.includes('saveInlineTaskExpense') && adminJs.includes("action: 'save_task_expense'"), 'Payment task card must provide direct inline Expense input inside the Expense box');
  assert.equal(adminJs.includes('Edit Expense'), false, 'Payment task card must NOT have a separate Edit Expense button');
  assert.equal(adminJs.includes('+ Add Expense'), false, 'Payment task card must NOT have a separate Add Expense button');

  const mainKt = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'MainActivity.kt'), 'utf8');
  assert.equal(mainKt.includes('/admin.html'), false, 'User App (:app) must launch ONLY User App without attaching Admin Panel');
  const adminMainKt = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'), 'utf8');
  assert.ok(adminMainKt.includes('LIVE_ADMIN_URL') && adminMainKt.includes('https://fixfly.in') && adminMainKt.includes('/admin'), 'Standalone Admin App (:admin-app) must launch live Fixfly Admin Portal directly');
});

test('29. Fast2SMS WhatsApp API strict 6 approved templates, View My Booking URL button parameter, unapproved template blocking, duplicate prevention & secret redaction', async () => {
  const http = require('http');
  const notificationsLib = require('../api/_lib/notifications');
  const receivedCalls = [];
  let forceApiError = false;
  const testApiKey = 'f2s_live_mock_secret_key_99887766';

  const mockFast2SmsServer = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    const call = {
      method: req.method,
      pathname: parsedUrl.pathname,
      authHeader: req.headers['authorization'] || '',
      messageId: parsedUrl.searchParams.get('message_id') || '',
      numbers: parsedUrl.searchParams.get('numbers') || '',
      variablesValues: parsedUrl.searchParams.get('variables_values') || '',
      phoneNumberId: parsedUrl.searchParams.get('phone_number_id')
    };
    receivedCalls.push(call);

    res.setHeader('Content-Type', 'application/json');
    if (forceApiError) {
      res.statusCode = 400;
      res.end(JSON.stringify({
        status: false,
        message: `Template error echoing key ${testApiKey} should be redacted`
      }));
      return;
    }
    res.statusCode = 200;
    res.end(JSON.stringify({
      status: true,
      message: 'Message sent successfully',
      request_id: `f2s_req_${receivedCalls.length}`
    }));
  });

  await new Promise(resolve => mockFast2SmsServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockFast2SmsServer.address();
  const prevEndpointOverride = process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
  const prevFast2SmsEnv = process.env.FAST2SMS_API_KEY;
  process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mockAddr.port}/dev/whatsapp`;
  delete process.env.FAST2SMS_API_KEY;

  try {
    // 1) Save Fast2SMS credentials + ONLY the 6 approved templates (and confirm unapproved keys like payment_completed / booknow are stripped)
    const sixApprovedTemplates = {
      newbooking: { enabled: true, messageId: '60001', variables: ['customerName', 'bookingId', 'deviceModel', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
      engineer_assigned: { enabled: true, messageId: '60002', variables: ['customerName', 'bookingId', 'engineerName', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
      booking_cancelled: { enabled: true, messageId: '60003', variables: ['customerName', 'bookingId', 'reason'], buttonUrlParam: 'bookingTrackCode' },
      booking_rescheduled: { enabled: true, messageId: '60004', variables: ['customerName', 'bookingId', 'bookingDate', 'bookingTime'], buttonUrlParam: 'bookingTrackCode' },
      booking_completed: { enabled: true, messageId: '60005', variables: ['customerName', 'bookingId', 'paymentAmount'], buttonUrlParam: 'bookingTrackCode' },
      warranty_support_booking: { enabled: true, messageId: '60006', variables: ['customerName', 'bookingId', 'originalBookingId', 'deviceModel'], buttonUrlParam: 'bookingTrackCode' },
      // Attempt to inject unapproved legacy keys — MUST be rejected/stripped
      payment_completed: { enabled: true, messageId: '99991', variables: ['customerName'] },
      booknow: { enabled: true, messageId: '99992', variables: ['customerName'] },
      admin_new_booking: { enabled: true, messageId: '99993', variables: ['bookingId'] }
    };

    const saveRes = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          fast2smsApiKey: testApiKey,
          fast2smsSenderNumber: '+919931354354',
          whatsappTemplates: sixApprovedTemplates
        }
      }
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.data.whatsappConfigured, true);
    assert.equal(saveRes.data.configuredTemplatesCount, 6, 'Exactly 6 approved WhatsApp templates must be saved');

    // Verify GET settings exposes STRICTLY the 6 approved template keys and zero raw API key
    const getSet = await reqJson('/api/admin?view=settings', { token: adminToken });
    assert.equal(getSet.status, 200);
    const tplKeys = getSet.data.integrationConfig.whatsappTemplates.map(t => t.key);
    assert.deepEqual(tplKeys, [
      'newbooking',
      'engineer_assigned',
      'booking_cancelled',
      'booking_rescheduled',
      'booking_completed',
      'warranty_support_booking'
    ], 'Admin Settings must expose ONLY the 6 approved WhatsApp templates');
    assert.ok(Array.isArray(getSet.data.integrationConfig.whatsappButtonUrlParamOptions) && getSet.data.integrationConfig.whatsappButtonUrlParamOptions.length >= 4);
    assert.equal(getSet.data.integrationConfig.hasFast2smsApiKey, true);
    assert.ok(!JSON.stringify(getSet.data).includes(testApiKey), 'Settings API must NEVER leak Fast2SMS API key');

    // 2) Live Test WhatsApp sends via Fast2SMS with raw Authorization header (NO Bearer), exact message_id & View My Booking button suffix appended last
    const testWa = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'test_notification',
        channel: 'whatsapp',
        to: '+91 9820998877',
        templateKey: 'newbooking'
      }
    });
    assert.equal(testWa.status, 200);
    assert.equal(testWa.data.result.status, 'sent');
    assert.equal(testWa.data.result.provider, 'fast2sms');
    assert.equal(testWa.data.result.httpStatus, 200);
    assert.equal(testWa.data.result.buttonUrlParam, 'bookingTrackCode');
    const testBtnCode = testWa.data.result.buttonUrlParamValue;
    assert.match(String(testBtnCode || ''), /^FF-\d{4}-\d+$/, 'Test WA View My Booking button param must be a real FF-YYYY-XXXX booking code');
    assert.ok(String(testWa.data.result.buttonResolvedUrl || '').endsWith('/t/' + testBtnCode));

    const lastTestCall = receivedCalls[receivedCalls.length - 1];
    assert.equal(lastTestCall.authHeader, testApiKey, 'Fast2SMS requires raw API key in Authorization header (not Bearer)');
    assert.equal(lastTestCall.messageId, '60001');
    assert.equal(lastTestCall.numbers, '9820998877');
    assert.equal(lastTestCall.phoneNumberId, null);
    const testParts = lastTestCall.variablesValues.split('|');
    assert.equal(testParts[testParts.length - 1], testBtnCode, 'Dynamic View My Booking URL button parameter must be appended last in variables_values');

    // 3) Unapproved templates (payment_completed, booknow, invoice_generated, service_started, admin_new_booking, access_link, warranty_update) MUST NEVER hit Fast2SMS
    const callsBeforeBlocked = receivedCalls.length;
    for (const blockedKey of ['payment_completed', 'booknow', 'invoice_generated', 'service_started', 'admin_new_booking', 'access_link', 'warranty_update']) {
      const blockedRes = await notificationsLib.dispatchWhatsApp({
        templateKey: blockedKey,
        toPhoneE164: '+919820998877',
        variableContext: { customerName: 'Blocked Check', bookingId: 'FF-2026-9999', bookingTrackCode: 'FF-2026-9999', taskLink: 'https://fixfly.in/t/FF-2026-9999' },
        skipDedupe: true
      });
      assert.equal(blockedRes.status, 'skipped', `Template ${blockedKey} must be skipped`);
      assert.ok(String(blockedRes.reason || '').includes('6 approved templates'), `Template ${blockedKey} must cite the strict 6 approved templates restriction`);
    }
    assert.equal(receivedCalls.length, callsBeforeBlocked, 'Unapproved templates must NEVER call Fast2SMS');

    // 4) Missing required variable returns clear error without hitting Fast2SMS
    const beforeMissingCount = receivedCalls.length;
    const missingRes = await notificationsLib.dispatchWhatsApp({
      templateKey: 'newbooking',
      toPhoneE164: '+919820998877',
      variableContext: { customerName: 'Test Only' },
      skipDedupe: true
    });
    assert.equal(missingRes.status, 'failed');
    assert.ok(missingRes.error.includes('Missing required WhatsApp template variable'));
    assert.equal(receivedCalls.length, beforeMissingCount);

    // 5) Full lifecycle of normal booking events firing approved WhatsApp templates (newbooking, engineer_assigned, booking_rescheduled, booking_completed, booking_cancelled)
    const createCust = await reqJson('/api/bookings', {
      method: 'POST',
      body: {
        action: 'create',
        source: 'customer_web',
        customerName: 'Aarav Joshi',
        customerPhone: '9820112233',
        customerEmail: 'aarav.f2s@example.com',
        serviceAddress: 'Powai, Mumbai',
        deviceCategory: 'Laptop',
        deviceModel: 'Dell XPS 13',
        issueSummary: 'Keyboard keys unresponsive',
        preferredDate: '2026-12-28',
        preferredTime: '12:00 PM - 3:00 PM',
        whatsappOptIn: true
      }
    });
    assert.equal(createCust.status, 201);
    const b1 = createCust.data.booking;
    const expectedDirectUrl = createCust.data.trackingUrl;
    assert.ok(expectedDirectUrl.endsWith('/t/' + b1.bookingCode));

    const newBookingCall = receivedCalls.find(c => c.messageId === '60001' && c.numbers === '9820112233' && c.variablesValues.endsWith('|' + b1.bookingCode));
    assert.ok(newBookingCall, 'New Booking must trigger newbooking (60001) with View My Booking URL suffix last');
    assert.ok(!newBookingCall.variablesValues.includes('/my-bookings'), 'Must NEVER send generic /my-bookings URL');

    // Admin created task ALSO triggers approved `newbooking` (60001)
    const createAdm = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'create',
        source: 'admin_manual',
        customerName: 'Meera Nair',
        customerPhone: '9820334455',
        customerEmail: 'meera.f2s@example.com',
        deviceCategory: 'Laptop',
        deviceModel: 'Asus Zenbook',
        issueSummary: 'OS boot failure',
        preferredDate: '2026-12-29',
        preferredTime: '03:00 PM - 06:00 PM'
      }
    });
    assert.equal(createAdm.status, 201);
    const b2 = createAdm.data.booking;
    assert.ok(receivedCalls.some(c => c.messageId === '60001' && c.numbers === '9820334455' && c.variablesValues.endsWith('|' + b2.bookingCode)), 'Admin created task must fire approved newbooking with customer View My Booking suffix');

    // Engineer Assigned -> engineer_assigned (60002)
    const assignRes = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'update_status', bookingId: b1.id, status: 'In Progress', assignedEngineerName: 'Amit Verma' }
    });
    assert.equal(assignRes.status, 200);
    assert.ok(receivedCalls.some(c => c.messageId === '60002' && c.numbers === '9820112233' && c.variablesValues.includes('Amit Verma') && c.variablesValues.endsWith('|' + b1.bookingCode)), 'Assigning engineer must trigger engineer_assigned (60002) with View My Booking button suffix');

    // Booking Rescheduled -> booking_rescheduled (60004)
    const reschedRes = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'reschedule', bookingId: b1.id, newDate: '2026-12-30', newTime: '03:00 PM - 06:00 PM', reason: 'Part arrival' }
    });
    assert.equal(reschedRes.status, 200);
    assert.ok(receivedCalls.some(c => c.messageId === '60004' && c.numbers === '9820112233' && c.variablesValues.endsWith('|' + b1.bookingCode)), 'Reschedule must trigger booking_rescheduled (60004) with View My Booking button suffix');

    // Booking Completed -> booking_completed (60005) — and NO extra invoice_generated WhatsApp call
    const callsBeforeComp = receivedCalls.length;
    const compRes = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'complete',
        bookingId: b1.id,
        engineerName: 'Amit Verma',
        resolutionNote: 'Replaced keyboard assembly and tested all keys.',
        serviceCharge: 600,
        spares: [{ partName: 'Dell Backlit Keyboard', quantity: 1, unitPrice: 1800, warrantyCode: '180_days' }],
        amountPaid: 1000,
        markPaidInFull: false
      }
    });
    assert.equal(compRes.status, 200);
    const invId = compRes.data.invoice.id;
    const compWaCalls = receivedCalls.slice(callsBeforeComp);
    assert.equal(compWaCalls.length, 1, 'Completion must trigger ONLY booking_completed on WhatsApp (no invoice_generated)');
    assert.equal(compWaCalls[0].messageId, '60005');
    assert.ok(compWaCalls[0].variablesValues.endsWith('|' + b1.bookingCode));

    // Recording payment MUST NOT trigger any WhatsApp message (Email only; payment_completed is not in the 6 approved templates)
    const callsBeforePay = receivedCalls.length;
    const payRes = await reqJson('/api/invoices', {
      method: 'POST',
      token: adminToken,
      body: { invoiceId: invId, amount: 1400, method: 'UPI', status: 'Received' }
    });
    assert.equal(payRes.status, 201);
    assert.equal(receivedCalls.length, callsBeforePay, 'Recording payment must NOT trigger any unapproved WhatsApp template');

    // Booking Cancelled -> booking_cancelled (60003)
    const cancelRes = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'cancel', bookingId: b2.id, cancellationReason: 'Customer postponed visit' }
    });
    assert.equal(cancelRes.status, 200);
    assert.ok(receivedCalls.some(c => c.messageId === '60003' && c.numbers === '9820334455' && c.variablesValues.endsWith('|' + b2.bookingCode)), 'Cancel must trigger booking_cancelled (60003) with View My Booking button suffix');

    // 6) View My Booking Passwordless Direct Access Customer Isolation Test:
    // Customer A's /t/<b1.bookingCode> link opens ONLY Customer A's booking without login/OTP and NEVER exposes Customer B (b2)
    const trackRedirect = await fetch(`${baseUrl}/t/${encodeURIComponent(b1.bookingCode)}`, { redirect: 'manual' });
    assert.equal(trackRedirect.status, 302);
    assert.ok((trackRedirect.headers.get('location') || '').includes('/my-bookings?track=' + encodeURIComponent(b1.bookingCode)));
    const redeemCustA = await reqJson('/api/auth', {
      method: 'POST',
      body: { action: 'redeem_link', token: b1.bookingCode }
    });
    assert.equal(redeemCustA.status, 200);
    assert.equal(redeemCustA.data.bookingId, b1.id);
    assert.ok(redeemCustA.data.bookings.some(x => x.id === b1.id), 'Customer A must see their own booking');
    assert.equal(redeemCustA.data.bookings.some(x => x.id === b2.id), false, 'Customer A View My Booking link must NEVER expose Customer B bookings');

    // 7) Signed token mode (bookingAccessToken) preserves full trk.<hmac> without truncation
    const saveTokMode = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          whatsappTemplates: {
            newbooking: { enabled: true, messageId: '60001', variables: ['customerName', 'bookingId'], buttonUrlParam: 'bookingAccessToken' }
          }
        }
      }
    });
    assert.equal(saveTokMode.status, 200);
    const tokTest = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: { action: 'test_notification', channel: 'whatsapp', to: '9820998877', templateKey: 'newbooking' }
    });
    assert.equal(tokTest.status, 200);
    assert.equal(tokTest.data.result.status, 'sent');
    assert.ok(String(tokTest.data.result.buttonUrlParamValue || '').startsWith('trk.'), 'bookingAccessToken mode must send full signed trk. token');
    // Restore bookingTrackCode default
    await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          whatsappTemplates: {
            newbooking: { enabled: true, messageId: '60001', variables: ['customerName', 'bookingId', 'deviceModel', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' }
          }
        }
      }
    });

    // 8) Duplicate WhatsApp Prevention
    const callsBeforeDedupe = receivedCalls.length;
    const dedupeKey = `dedupe_test_${b1.id}:newbooking:9820112233:New`;
    const firstSend = await notificationsLib.dispatchWhatsApp({
      bookingId: b1.id,
      templateKey: 'newbooking',
      toPhoneE164: '+919820112233',
      variableContext: { customerName: 'Aarav Joshi', bookingId: b1.bookingCode, deviceModel: 'Dell XPS 13', bookingDate: '28 Dec 2026', bookingTrackCode: b1.bookingCode, taskLink: expectedDirectUrl },
      dedupeKey
    });
    assert.equal(firstSend.status, 'sent');
    assert.equal(receivedCalls.length, callsBeforeDedupe + 1);

    const dupSend = await notificationsLib.dispatchWhatsApp({
      bookingId: b1.id,
      templateKey: 'newbooking',
      toPhoneE164: '+919820112233',
      variableContext: { customerName: 'Aarav Joshi', bookingId: b1.bookingCode, deviceModel: 'Dell XPS 13', bookingDate: '28 Dec 2026', bookingTrackCode: b1.bookingCode, taskLink: expectedDirectUrl },
      dedupeKey
    });
    assert.equal(dupSend.status, 'duplicate_skipped');
    assert.equal(dupSend.skippedDuplicate, true);
    assert.equal(receivedCalls.length, callsBeforeDedupe + 1);

    // 9) Secret Redaction on Fast2SMS error responses
    forceApiError = true;
    const errTest = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: { action: 'test_notification', channel: 'whatsapp', to: '9820998877', templateKey: 'newbooking' }
    });
    assert.equal(errTest.status, 200);
    assert.equal(errTest.data.result.status, 'failed');
    assert.ok(!JSON.stringify(errTest.data).includes(testApiKey), 'Fast2SMS API key must be redacted from error response');
    assert.ok(errTest.data.result.error.includes('[REDACTED]'));

    // 10) Admin UI verification: Meta fields removed, Fast2SMS + 6 approved templates + buttonUrlParam selector + Test WA viewer present
    const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
    assert.ok(!adminJs.includes('int-wa-phone-id') && !adminJs.includes('int-wa-token'), 'Meta WhatsApp Cloud API inputs must be removed');
    assert.ok(adminJs.includes('int-fast2sms-key') && adminJs.includes('wa-tpl-msgid-') && adminJs.includes('wa-tpl-btnparam-') && adminJs.includes('setWaTemplateButtonParam'), 'Admin Settings must expose Fast2SMS 6-template mapping & View My Booking button parameter selector');
  } finally {
    if (prevEndpointOverride === undefined) delete process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
    else process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = prevEndpointOverride;
    if (prevFast2SmsEnv === undefined) delete process.env.FAST2SMS_API_KEY;
    else process.env.FAST2SMS_API_KEY = prevFast2SmsEnv;
    await new Promise(resolve => mockFast2SmsServer.close(resolve));
  }
});

test('30. Warranty Claim creates brand-new Warranty Support Booking (preserving original booking), fires warranty_support_booking WhatsApp + full normal Support Booking lifecycle', async () => {
  const http = require('http');
  const receivedCalls = [];
  const testApiKey = 'f2s_warranty_lifecycle_secret_7788';

  const mockFast2SmsServer = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    receivedCalls.push({
      authHeader: req.headers['authorization'] || '',
      messageId: parsedUrl.searchParams.get('message_id') || '',
      numbers: parsedUrl.searchParams.get('numbers') || '',
      variablesValues: parsedUrl.searchParams.get('variables_values') || ''
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: true, message: 'OK', request_id: `f2s_wsb_${receivedCalls.length}` }));
  });

  await new Promise(resolve => mockFast2SmsServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockFast2SmsServer.address();
  const prevEndpointOverride = process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
  process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mockAddr.port}/dev/whatsapp`;

  try {
    // Configure all 6 approved templates
    await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          fast2smsApiKey: testApiKey,
          fast2smsSenderNumber: '+919931354354',
          whatsappTemplates: {
            newbooking: { enabled: true, messageId: '70001', variables: ['customerName', 'bookingId', 'deviceModel', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
            engineer_assigned: { enabled: true, messageId: '70002', variables: ['customerName', 'bookingId', 'engineerName', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
            booking_cancelled: { enabled: true, messageId: '70003', variables: ['customerName', 'bookingId', 'reason'], buttonUrlParam: 'bookingTrackCode' },
            booking_rescheduled: { enabled: true, messageId: '70004', variables: ['customerName', 'bookingId', 'bookingDate', 'bookingTime'], buttonUrlParam: 'bookingTrackCode' },
            booking_completed: { enabled: true, messageId: '70005', variables: ['customerName', 'bookingId', 'paymentAmount'], buttonUrlParam: 'bookingTrackCode' },
            warranty_support_booking: { enabled: true, messageId: '70006', variables: ['customerName', 'bookingId', 'originalBookingId', 'deviceModel'], buttonUrlParam: 'bookingTrackCode' }
          }
        }
      }
    });

    // 1) Create and complete original booking with warranty-covered spare part
    const origCreate = await reqJson('/api/bookings', {
      method: 'POST',
      body: {
        action: 'create',
        source: 'customer_web',
        customerName: 'Sonal Kulkarni',
        customerPhone: '9820556677',
        customerEmail: 'sonal.warranty@example.com',
        serviceAddress: 'Hiranandani, Powai, Mumbai',
        deviceCategory: 'Laptop',
        deviceModel: 'HP Spectre x360',
        issueSummary: 'SSD failure',
        preferredDate: '2026-12-20',
        preferredTime: '11:00 AM - 02:00 PM',
        whatsappOptIn: true
      }
    });
    assert.equal(origCreate.status, 201);
    const origBookingId = origCreate.data.booking.id;
    const origBookingCode = origCreate.data.booking.bookingCode;
    const custToken = origCreate.data.customerToken;

    const origComplete = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'complete',
        bookingId: origBookingId,
        engineerName: 'Rajesh Sharma',
        resolutionNote: 'Installed 1TB NVMe SSD with 1-year replacement warranty.',
        serviceCharge: 800,
        serviceWarrantyCode: '90_days',
        spares: [{ partName: '1TB NVMe SSD', quantity: 1, unitPrice: 5200, warrantyCode: '1_year' }],
        markPaidInFull: true
      }
    });
    assert.equal(origComplete.status, 200);
    const origInvoiceNumber = origComplete.data.invoice.invoiceNumber;
    const origItemId = origComplete.data.booking.items[0].id;
    const origCompletedAt = origComplete.data.booking.completedAt;

    // 2) Customer submits a Warranty Claim -> MUST create a brand-new Support Booking & fire warranty_support_booking (70006)
    const callsBeforeClaim = receivedCalls.length;
    const claimRes = await reqJson('/api/warranty', {
      method: 'POST',
      token: custToken,
      body: {
        bookingId: origBookingId,
        itemId: origItemId,
        claimReason: 'SSD not detected intermittently during boot'
      }
    });
    assert.equal(claimRes.status, 201, JSON.stringify(claimRes.data));
    const claim = claimRes.data.claim;
    const supportBooking = claimRes.data.supportBooking;
    assert.ok(supportBooking && supportBooking.id, 'Warranty claim must create a brand-new Support Booking');
    assert.notEqual(supportBooking.id, origBookingId, 'Support Booking must have a brand-new booking ID');
    assert.notEqual(supportBooking.bookingCode, origBookingCode, 'Support Booking must have a brand-new unique FF-YYYY-XXXX code');
    assert.equal(supportBooking.bookingType, 'Warranty Support');
    assert.equal(supportBooking.isWarrantySupport, true);
    assert.equal(supportBooking.originalBookingId, origBookingId);
    assert.equal(supportBooking.originalBookingCode, origBookingCode);
    assert.equal(supportBooking.warrantyClaimId, claim.id);
    assert.equal(supportBooking.status, 'New');
    assert.equal(claim.supportBookingId, supportBooking.id);
    assert.equal(claim.supportBookingCode, supportBooking.bookingCode);
    assert.ok(claimRes.data.trackingUrl.endsWith('/t/' + supportBooking.bookingCode), 'Tracking URL must point to the NEW Support Booking');

    // Verify warranty_support_booking WhatsApp (70006) fired with NEW Support Booking ID, originalBookingCode & NEW View My Booking button suffix
    const claimCalls = receivedCalls.slice(callsBeforeClaim);
    assert.equal(claimCalls.length, 1);
    assert.equal(claimCalls[0].messageId, '70006');
    assert.equal(claimCalls[0].numbers, '9820556677');
    assert.ok(claimCalls[0].variablesValues.includes(supportBooking.bookingCode), 'Must include new Support Booking code');
    assert.ok(claimCalls[0].variablesValues.includes(origBookingCode), 'Must include original Booking reference');
    assert.ok(claimCalls[0].variablesValues.endsWith('|' + supportBooking.bookingCode), 'View My Booking button must point to NEW Support Booking');

    // 3) Verify Original Booking is 100% PRESERVED (still Completed, same invoice, same completedAt, same warranty items)
    const origCheck = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(origBookingId)}`, { token: adminToken });
    assert.equal(origCheck.status, 200);
    assert.equal(origCheck.data.booking.status, 'Completed', 'Original booking must NOT be reopened');
    assert.equal(origCheck.data.booking.invoiceNumber, origInvoiceNumber, 'Original invoice must remain intact');
    assert.equal(origCheck.data.booking.completedAt, origCompletedAt, 'Original completion timestamp must remain intact');
    assert.equal(origCheck.data.booking.items.length, 1, 'Original warranty items must remain intact');

    // 4) Customer My Bookings & Passwordless Direct Link show BOTH original booking and new Warranty Support Booking
    const redeemSupport = await reqJson('/api/auth', {
      method: 'POST',
      body: { action: 'redeem_link', token: supportBooking.bookingCode }
    });
    assert.equal(redeemSupport.status, 200);
    assert.equal(redeemSupport.data.bookingId, supportBooking.id);
    assert.ok(redeemSupport.data.bookings.some(b => b.id === origBookingId && b.status === 'Completed'));
    assert.ok(redeemSupport.data.bookings.some(b => b.id === supportBooking.id && b.bookingType === 'Warranty Support'));

    // 5) Full normal lifecycle on the NEW Warranty Support Booking:
    // 5a) Assign Engineer -> triggers engineer_assigned (70002) with Support Booking View My Booking button
    const sAssign = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'update_status', bookingId: supportBooking.id, assignedEngineerName: 'Vikram Patel' }
    });
    assert.equal(sAssign.status, 200);
    assert.ok(receivedCalls.some(c => c.messageId === '70002' && c.variablesValues.includes('Vikram Patel') && c.variablesValues.endsWith('|' + supportBooking.bookingCode)), 'Support Booking engineer assignment must fire engineer_assigned');

    // 5b) Reschedule Support Booking -> triggers booking_rescheduled (70004)
    const sResched = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'reschedule', bookingId: supportBooking.id, newDate: '2026-12-26', newTime: '02:00 PM - 04:00 PM', reason: 'Replacement SSD dispatched from warehouse' }
    });
    assert.equal(sResched.status, 200);
    assert.ok(receivedCalls.some(c => c.messageId === '70004' && c.variablesValues.endsWith('|' + supportBooking.bookingCode)), 'Support Booking reschedule must fire booking_rescheduled');

    // 5c) Complete Support Booking -> triggers booking_completed (70005)
    const sComplete = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'complete',
        bookingId: supportBooking.id,
        engineerName: 'Vikram Patel',
        resolutionNote: 'Replaced defective 1TB NVMe SSD under active warranty at ₹0 cost.',
        serviceCharge: 0,
        markPaidInFull: true
      }
    });
    assert.equal(sComplete.status, 200);
    assert.equal(sComplete.data.booking.status, 'Completed');
    assert.ok(receivedCalls.some(c => c.messageId === '70005' && c.variablesValues.endsWith('|' + supportBooking.bookingCode)), 'Support Booking completion must fire booking_completed');

    // 6) Second Warranty Claim (service coverage) -> Cancel Support Booking -> triggers booking_cancelled (70003)
    const claim2Res = await reqJson('/api/warranty', {
      method: 'POST',
      token: custToken,
      body: {
        bookingId: origBookingId,
        itemId: 'service',
        claimReason: 'Follow-up check requested'
      }
    });
    assert.equal(claim2Res.status, 201);
    const supportBooking2 = claim2Res.data.supportBooking;
    assert.ok(supportBooking2 && supportBooking2.id !== supportBooking.id);

    const sCancel = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'cancel', bookingId: supportBooking2.id, cancellationReason: 'Issue resolved remotely via phone guidance' }
    });
    assert.equal(sCancel.status, 200);
    assert.equal(sCancel.data.booking.status, 'Cancelled');
    assert.ok(receivedCalls.some(c => c.messageId === '70003' && c.variablesValues.endsWith('|' + supportBooking2.bookingCode)), 'Support Booking cancel must fire booking_cancelled');
  } finally {
    if (prevEndpointOverride === undefined) delete process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
    else process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = prevEndpointOverride;
    await new Promise(resolve => mockFast2SmsServer.close(resolve));
  }
});

test('31. Simplified Book Now modal (no issue chips, optional single issue input), Desktop Hero real booking form, trust copy & synced assets', async () => {
  // 1) Backend accepts customer_web booking with empty/omitted issueSummary and defaults cleanly
  const noIssueRes = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerPhone: '9820776655',
      customerEmail: 'easybook@example.com',
      serviceAddress: 'Hiranandani Gardens, Powai, Mumbai',
      deviceCategory: 'Laptop',
      issueSummary: ''
    }
  });
  assert.equal(noIssueRes.status, 201, JSON.stringify(noIssueRes.data));
  assert.equal(noIssueRes.data.booking.issueSummary, 'Doorstep Inspection & Repair');
  assert.ok(noIssueRes.data.booking.bookingCode.startsWith('FF-'));

  // 2) Verify index.html, public/index.html, and Android WebView assets/index.html
  const rootHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const pubHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const apkHtml = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8');
  assert.equal(pubHtml, rootHtml, 'public/index.html must match root index.html');
  assert.equal(apkHtml, rootHtml, 'app/src/main/assets/index.html must match root index.html');

  const rootAppJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const pubAppJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8');
  const apkAppJs = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8');
  assert.equal(pubAppJs, rootAppJs, 'public/fixfly-app.js must match root fixfly-app.js');
  assert.equal(apkAppJs, rootAppJs, 'app/src/main/assets/fixfly-app.js must match root fixfly-app.js');

  // 3) Book Now modal: NO issue chips, single optional issue input, required trust copy
  const modalStart = rootHtml.indexOf('id="custom-booking-modal"');
  assert.ok(modalStart > -1, 'Book Now modal must exist');
  const modalSlice = rootHtml.slice(modalStart, modalStart + 12000);
  assert.equal(modalSlice.includes('id="modal-issue-chips"'), false, 'Book Now modal must NOT contain Select Issue chip buttons');
  assert.ok(modalSlice.includes('id="modal-fault-desc"'), 'Book Now modal must keep single optional issue input');
  assert.equal(modalSlice.includes('id="modal-fault-desc" required'), false, 'Optional issue input must not be required');
  assert.ok(modalSlice.includes('Free Doorstep Visit'), 'Book Now modal must show Free Doorstep Visit');
  assert.ok(modalSlice.includes('Same Day Visit &amp; Solution') && modalSlice.includes('No Fix No Fees'), 'Book Now modal must show Same Day Visit & Solution | No Fix No Fees');

  // 4) Desktop Hero: WhatsApp quick-dispatch form replaced with real booking form + trust copy
  assert.equal(rootHtml.includes('id="quick-dispatch-form"'), false, 'Legacy WhatsApp #quick-dispatch-form must be replaced');
  assert.equal(rootHtml.includes('Instant Repair Dispatch'), false, 'Legacy Instant Repair Dispatch card must be replaced');
  const heroStart = rootHtml.indexOf('id="hero-booking-card"');
  assert.ok(heroStart > -1, 'Desktop Hero must render #hero-booking-card');
  const heroSlice = rootHtml.slice(heroStart, heroStart + 12000);
  assert.ok(heroSlice.includes('id="hero-booking-form"'), 'Desktop Hero must render #hero-booking-form');
  assert.ok(heroSlice.includes("FixflyPlatform.submitBookingForm(event, 'hero')"), 'Desktop Hero form must submit directly to real booking backend');
  assert.ok(heroSlice.includes('id="hero-fault-desc"'), 'Desktop Hero form must include single optional issue field');
  assert.equal(heroSlice.includes('id="hero-issue-chips"'), false, 'Desktop Hero form must NOT include issue chip pills');
  assert.ok(heroSlice.includes('Free Doorstep Visit'), 'Desktop Hero booking card must show Free Doorstep Visit');
  assert.ok(heroSlice.includes('Same Day Visit &amp; Solution') && heroSlice.includes('No Fix No Fees'), 'Desktop Hero booking card must show Same Day Visit & Solution | No Fix No Fees');
  assert.ok(rootAppJs.includes('resetHeroBookingForm'), 'fixfly-app.js must export resetHeroBookingForm for hero confirmation card');
});

test('32. Superfast Admin tasks_bundle, zero auto-refresh polling, Firestore quota protection, fixfly.in@gmail.com New Task email & separate User/Admin Android apps', async () => {
  // 1) Creating a new booking automatically queues a "New Task Received" email to fixfly.in@gmail.com
  const created = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Quota Safe Tester',
      customerPhone: '9820441122',
      customerEmail: 'quotatester@example.com',
      serviceAddress: 'Powai, Mumbai',
      deviceCategory: 'Laptop',
      issueSummary: 'Power jack loose'
    }
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const createdBooking = created.data.booking;
  const adminEmailLog = created.data.notifications && created.data.notifications.adminEmail;
  assert.ok(adminEmailLog, 'Creating a new booking must trigger adminEmail notification');
  assert.ok(String(adminEmailLog.from || '').toLowerCase().includes('info@fixfly.in'), `Admin new task email must be sent from info@fixfly.in, got ${adminEmailLog.from}`);
  assert.ok(String(adminEmailLog.recipient || '').includes('fixfly.in@gmail.com'), 'Admin new task email must be sent to fixfly.in@gmail.com');
  assert.ok(createdBooking.notificationSummary && String(createdBooking.notificationSummary.adminEmailFrom || '').toLowerCase().includes('info@fixfly.in'), 'notificationSummary must record adminEmailFrom');
  assert.ok(createdBooking.notificationSummary && String(createdBooking.notificationSummary.adminEmailRecipient || '').includes('fixfly.in@gmail.com'), 'notificationSummary must record adminEmailRecipient');
  assert.ok(String(adminEmailLog.subject || '').includes('New Task Received'), 'Admin email subject must say New Task Received');
  assert.ok(String(adminEmailLog.payload && adminEmailLog.payload.html || '').includes('https://fixfly.in/admin'), 'Admin email HTML must link directly to Fixfly Admin Panel');

  // 2) Single-request ultra-fast GET /api/admin?view=tasks_bundle returns everything Admin needs in 1 call
  const bundle = await reqJson('/api/admin?view=tasks_bundle', {
    headers: { 'X-Fixfly-Admin': '1' }
  });
  assert.equal(bundle.status, 200, JSON.stringify(bundle.data));
  assert.equal(bundle.data.ok, true);
  assert.ok(Array.isArray(bundle.data.bookings) && bundle.data.bookings.some(b => b.id === createdBooking.id), 'tasks_bundle must include newly created booking');
  assert.ok(bundle.data.counts && Number(bundle.data.counts.pending) >= 1, 'tasks_bundle must include accurate pending count');
  assert.ok(Array.isArray(bundle.data.engineers), 'tasks_bundle must include engineers array');
  assert.ok(Array.isArray(bundle.data.alerts), 'tasks_bundle must include alerts array');
  assert.equal(typeof bundle.data.totalEarning, 'number', 'tasks_bundle must include totalEarning');
  assert.equal(typeof bundle.data.totalProfit, 'number', 'tasks_bundle must include totalProfit');

  // 3) Fast GET /api/bookings?lite=1 returns bookings + counts without N+1 subcollection scans
  const liteRes = await reqJson('/api/bookings?lite=1&bucket=pending', {
    headers: { 'X-Fixfly-Admin': '1' }
  });
  assert.equal(liteRes.status, 200, JSON.stringify(liteRes.data));
  assert.equal(liteRes.data.lite, true);
  assert.ok(Array.isArray(liteRes.data.bookings) && liteRes.data.bookings.some(b => b.id === createdBooking.id));

  // 4) Zero auto-refresh / zero background polling in admin.html & fixfly-admin.js + 60s Firestore cache
  const rootAdminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.equal(rootAdminHtml.includes('new MutationObserver'), false, 'admin.html must NOT attach a runaway MutationObserver');
  assert.ok(rootAdminHtml.includes('migrated_blogs.js') && rootAdminHtml.includes('defer'), 'admin.html must defer heavy legacy scripts');
  assert.ok(rootAdminHtml.includes('__fixflyInitLegacyCms'), 'admin.html must lazy-load legacy CMS kvdb calls only when CMS tab opens');

  const rootAdminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(rootAdminJs.includes('/api/admin?view=tasks_bundle'), 'fixfly-admin.js must bootstrap via single tasks_bundle endpoint');
  assert.ok(rootAdminJs.includes('AbortController'), 'fixfly-admin.js apiFetch must enforce request timeouts');
  assert.equal(rootAdminJs.includes('setInterval(pollAdminAlerts'), false, 'Auto-refresh polling interval must be disabled');
  assert.equal(rootAdminJs.includes("document.addEventListener('visibilitychange'"), false, 'Visibilitychange auto-refresh must be disabled');

  const dbJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');
  assert.ok(dbJs.includes('FIRESTORE_CACHE_TTL_MS = 180000') && dbJs.includes('FIRESTORE_QUOTA_EXCEEDED'), 'db.js must use 180s warm cache and friendly quota handling');

  // 5) Complete separation of User App (:app) and Standalone Admin App (:admin-app)
  const settingsGradle = fs.readFileSync(path.join(ROOT, 'settings.gradle.kts'), 'utf8');
  assert.ok(settingsGradle.includes('include(":app")') && settingsGradle.includes('include(":admin-app")'), 'settings.gradle.kts must include separate :app and :admin-app modules');

  const userManifest = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.equal(userManifest.includes('AdminLauncherActivity'), false, 'User App must NOT bundle AdminLauncherActivity');
  assert.equal(userManifest.includes('AdminNewTaskMonitorService'), false, 'User App must NOT bundle Admin background polling service');
  assert.equal(userManifest.includes('android:pathPrefix="/admin"'), false, 'User App must NOT intercept /admin deep links');
  assert.equal(fs.existsSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'admin.html')), false, 'User App assets must NOT bundle admin.html');
  assert.equal(fs.existsSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-admin.js')), false, 'User App assets must NOT bundle fixfly-admin.js');

  const adminBuildGradle = fs.readFileSync(path.join(ROOT, 'admin-app', 'build.gradle.kts'), 'utf8');
  assert.ok(adminBuildGradle.includes('applicationId = "com.flixfy.admin"'), 'Standalone Admin App must have separate applicationId com.flixfy.admin');
  const workflowYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-admin-apk.yml'), 'utf8');
  assert.ok(workflowYml.includes(':admin-app:assembleDebug'), 'GitHub Actions Admin APK workflow must build :admin-app:assembleDebug');

  // 6) Synced Web & Standalone Admin App assets match root
  for (const [rel, expected] of [
    ['public/admin.html', rootAdminHtml],
    ['admin-app/src/main/assets/admin.html', rootAdminHtml],
    ['public/fixfly-admin.js', rootAdminJs],
    ['admin-app/src/main/assets/fixfly-admin.js', rootAdminJs]
  ]) {
    assert.equal(fs.readFileSync(path.join(ROOT, rel), 'utf8'), expected, `${rel} must match root copy`);
  }
});

test('33. Fixfly Vendor: Engineer auth, strict PII isolation, 50% server earnings ledger, Admin billing edit, Admin reopen reversal & standalone :vendor-app', async () => {
  // 1) Admin creates two engineers using Phone Number as Login ID + Password
  const eng1Res = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'save_engineer',
      name: 'Arjun Verma',
      phone: '+91 98112 23344',
      password: '1234',
      city: 'Mumbai',
      specialty: 'MacBook & Motherboard Repair',
      active: true
    }
  });
  assert.equal(eng1Res.status, 200, JSON.stringify(eng1Res.data));
  assert.equal(eng1Res.data.engineer.loginId, '9811223344');
  assert.equal(eng1Res.data.engineer.hasCredentials, true);
  assert.equal('passwordHash' in eng1Res.data.engineer, false, 'Admin response must never expose passwordHash');
  const eng1 = eng1Res.data.engineer;

  const eng2Res = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'save_engineer',
      name: 'Karan Mehta',
      phone: '9822334455',
      password: '5678',
      city: 'Pune',
      specialty: 'Laptop Hardware',
      active: true
    }
  });
  assert.equal(eng2Res.status, 200, JSON.stringify(eng2Res.data));
  const eng2 = eng2Res.data.engineer;

  // Duplicate phone Login ID must be rejected with 409
  const dupEngRes = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'save_engineer',
      name: 'Duplicate Phone',
      phone: '9811223344',
      password: '9999',
      city: 'Mumbai'
    }
  });
  assert.equal(dupEngRes.status, 409);

  // 2) Engineer 1 login with normalized phone + 4-digit PIN; wrong PIN fails; vendor token rejected on /api/admin
  const badLogin = await reqJson('/api/vendor', {
    method: 'POST',
    body: { action: 'login', loginId: '9811223344', password: '0000' }
  });
  assert.equal(badLogin.status, 401);

  const login1 = await reqJson('/api/vendor', {
    method: 'POST',
    body: { action: 'login', loginId: '9811223344', password: '1234' }
  });
  assert.equal(login1.status, 200, JSON.stringify(login1.data));
  assert.ok(login1.data.token);
  const vendor1Token = login1.data.token;

  const login2 = await reqJson('/api/vendor', {
    method: 'POST',
    body: { action: 'login', loginId: '+91 98223 34455', password: '5678' }
  });
  assert.equal(login2.status, 200, JSON.stringify(login2.data));
  const vendor2Token = login2.data.token;

  // Vendor token must NEVER grant Admin access
  const escalatedAdmin = await reqJson('/api/admin?view=engineers', { token: vendor1Token });
  assert.equal(escalatedAdmin.status, 401, 'Vendor token must be rejected by Admin API');

  // 3) Create two tasks & assign Task A to Engineer 1 with Admin Assignment Note, Task B to Engineer 2
  const taskACreate = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Rohan Deshmukh',
      customerPhone: '9870011223',
      customerEmail: 'rohan.secret@example.com',
      serviceAddress: 'Flat 402, Bandra West, Mumbai',
      deviceCategory: 'Laptop',
      deviceModel: 'MacBook Pro M2',
      issueSummary: 'Screen flickering and battery drain',
      preferredDate: '2026-12-22',
      preferredTime: '12:00 PM - 02:00 PM'
    }
  });
  assert.equal(taskACreate.status, 201);
  const taskA = taskACreate.data.booking;

  const assignA = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'update_status',
      bookingId: taskA.id,
      assignedEngineerId: eng1.id,
      adminAssignmentNote: 'Carry M2 thermal paste and original charger tester'
    }
  });
  assert.equal(assignA.status, 200, JSON.stringify(assignA.data));

  // 4) Strict Data Isolation: Engineer 1 sees Task A with zero PII; Engineer 2 cannot see or access Task A
  const eng1NewTasks = await reqJson('/api/vendor?view=tasks&bucket=new', { token: vendor1Token });
  assert.equal(eng1NewTasks.status, 200);
  const projA = eng1NewTasks.data.tasks.find(t => t.id === taskA.id);
  assert.ok(projA, 'Engineer 1 must see assigned Task A in New Tasks');
  assert.equal(projA.customerName, 'Rohan Deshmukh');
  assert.equal(projA.adminAssignmentNote, 'Carry M2 thermal paste and original charger tester');
  assert.equal('customerEmail' in projA, false, 'Vendor task must NEVER expose customerEmail');
  assert.equal('customerPhone' in projA, false, 'Vendor task must NEVER expose customerPhone');
  assert.equal('customerPhoneE164' in projA, false, 'Vendor task must NEVER expose customerPhoneE164');
  assert.equal('whatsappFallbackUrl' in projA, false, 'Vendor task must NEVER expose WhatsApp link');
  assert.equal('privateAdmin' in projA, false, 'Vendor task must NEVER expose privateAdmin');

  const eng2SneakDetail = await reqJson(`/api/vendor?view=task&bookingId=${encodeURIComponent(taskA.id)}`, { token: vendor2Token });
  assert.equal(eng2SneakDetail.status, 404, 'Engineer 2 must NOT be able to view Engineer 1 task');

  const eng2SneakComplete = await reqJson('/api/vendor', {
    method: 'POST',
    token: vendor2Token,
    body: { action: 'complete', bookingId: taskA.id, serviceCharge: 500, sparePartsCharge: 0, collectionMode: 'Cash' }
  });
  assert.equal(eng2SneakComplete.status, 403, 'Engineer 2 must receive 403 trying to complete Engineer 1 task');

  // 5) Engineer 1 completes Task A: Service ₹1000 + Spare Parts ₹600 = ₹1600 -> Server 50% Earning = ₹800
  const completeRes = await reqJson('/api/vendor', {
    method: 'POST',
    token: vendor1Token,
    body: {
      action: 'complete',
      bookingId: taskA.id,
      serviceCharge: 1000,
      sparePartsCharge: 600,
      workNote: 'Display cable + battery calibrated',
      collectionMode: 'UPI'
    }
  });
  assert.equal(completeRes.status, 200, JSON.stringify(completeRes.data));
  assert.equal(completeRes.data.task.status, 'Completed');
  assert.equal(completeRes.data.task.finalBillingAmount, 1600);
  assert.equal(completeRes.data.task.engineerEarning, 800);
  assert.equal(completeRes.data.task.collectionMode, 'UPI');
  assert.equal(completeRes.data.task.paymentStatus, 'Collected');
  assert.equal(completeRes.data.earningsSummary.totalBillingAmount, 1600);
  assert.equal(completeRes.data.earningsSummary.totalEngineerEarning, 800);
  assert.equal(completeRes.data.earningsSummary.completedTasksCount, 1);

  // Engineer cannot re-complete or modify a completed task (duplicate prevention & immutability)
  const dupComplete = await reqJson('/api/vendor', {
    method: 'POST',
    token: vendor1Token,
    body: { action: 'complete', bookingId: taskA.id, serviceCharge: 9999, sparePartsCharge: 0, collectionMode: 'Cash' }
  });
  assert.equal(dupComplete.status, 400, 'Engineer must NOT be allowed to edit or duplicate-complete a completed task');

  // 6) Admin edits Completed Task A Billing Amount (₹1000 + ₹1000 = ₹2000) -> 50% share recalculates to ₹1000 automatically
  const editBillRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'update_billing',
      bookingId: taskA.id,
      serviceCharge: 1000,
      sparePartsCharge: 1000
    }
  });
  assert.equal(editBillRes.status, 200, JSON.stringify(editBillRes.data));
  const earnAfterEdit = await reqJson('/api/vendor?view=earnings', { token: vendor1Token });
  assert.equal(earnAfterEdit.status, 200);
  assert.equal(earnAfterEdit.data.totalBillingAmount, 2000);
  assert.equal(earnAfterEdit.data.totalEngineerEarning, 1000);
  assert.equal(earnAfterEdit.data.completedTasksCount, 1, 'Editing billing must NOT duplicate earning entry');

  // 7) Admin Reopens Completed Task A and reassigns to Engineer 2 -> reverses Engineer 1 earning to ₹0
  const reopenRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'reopen',
      bookingId: taskA.id,
      assignedEngineerId: eng2.id,
      reopenNote: 'Customer requested follow-up check'
    }
  });
  assert.equal(reopenRes.status, 200, JSON.stringify(reopenRes.data));
  assert.equal(reopenRes.data.earningReversed, true);
  assert.equal(reopenRes.data.booking.status, 'New');

  const eng1DashAfterReopen = await reqJson('/api/vendor?view=dashboard', { token: vendor1Token });
  assert.equal(eng1DashAfterReopen.status, 200);
  assert.equal(eng1DashAfterReopen.data.earningsSummary.totalEngineerEarning, 0, 'Reopened task must reverse Engineer 1 earning immediately');
  assert.equal(eng1DashAfterReopen.data.earningsSummary.completedTasksCount, 0);

  // Engineer 2 now sees the reopened task in New Tasks, reschedules it, and completes it for ₹1200 -> ₹600 earning
  const eng2New = await reqJson('/api/vendor?view=tasks&bucket=new', { token: vendor2Token });
  assert.ok(eng2New.data.tasks.some(t => t.id === taskA.id), 'Reassigned Engineer 2 must see reopened task in New Tasks');

  const reschedRes = await reqJson('/api/vendor', {
    method: 'PATCH',
    token: vendor2Token,
    body: { action: 'reschedule', bookingId: taskA.id, newDate: '2026-12-24', newTime: '04:00 PM - 06:00 PM', note: 'Evening slot requested' }
  });
  assert.equal(reschedRes.status, 200);
  assert.equal(reschedRes.data.task.status, 'Rescheduled');

  const eng2Complete = await reqJson('/api/vendor', {
    method: 'POST',
    token: vendor2Token,
    body: { action: 'complete', bookingId: taskA.id, serviceCharge: 800, sparePartsCharge: 400, collectionMode: 'Payment Pending' }
  });
  assert.equal(eng2Complete.status, 200);
  assert.equal(eng2Complete.data.task.finalBillingAmount, 1200);
  assert.equal(eng2Complete.data.task.engineerEarning, 600);
  assert.equal(eng2Complete.data.task.collectionMode, 'Payment Pending');
  assert.equal(eng2Complete.data.task.paymentStatus, 'Pending');

  // 8) Engineer Cancel Task requires mandatory reason
  const taskBCreate = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'create', source: 'admin_manual', customerName: 'Cancel Test', deviceModel: 'Lenovo ThinkPad' }
  });
  const taskB = taskBCreate.data.booking;
  await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'update_status', bookingId: taskB.id, assignedEngineerId: eng2.id }
  });

  const cancelNoReason = await reqJson('/api/vendor', {
    method: 'PATCH',
    token: vendor2Token,
    body: { action: 'cancel', bookingId: taskB.id, reason: '' }
  });
  assert.equal(cancelNoReason.status, 400, 'Cancel without reason must be rejected');

  const cancelOk = await reqJson('/api/vendor', {
    method: 'PATCH',
    token: vendor2Token,
    body: { action: 'cancel', bookingId: taskB.id, reason: 'Customer unavailable at doorstep' }
  });
  assert.equal(cancelOk.status, 200);
  assert.equal(cancelOk.data.task.status, 'Cancelled');

  // 9) Standalone :vendor-app architecture & firestore.rules verification
  const settingsGradle = fs.readFileSync(path.join(ROOT, 'settings.gradle.kts'), 'utf8');
  assert.ok(settingsGradle.includes('include(":vendor-app")'), 'settings.gradle.kts must include :vendor-app');
  const vendorGradle = fs.readFileSync(path.join(ROOT, 'vendor-app', 'build.gradle.kts'), 'utf8');
  assert.ok(vendorGradle.includes('applicationId = "com.flixfy.vendor"'), 'Fixfly Vendor must have separate applicationId com.flixfy.vendor');
  const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes('function isEngineer()') && rulesText.includes('match /engineerEarnings/{bookingId}'), 'firestore.rules must enforce engineer RBAC and engineerEarnings read isolation');
  const vendorWorkflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'build-vendor-apk.yml'), 'utf8');
  assert.ok(vendorWorkflow.includes(':vendor-app:assembleDebug'), 'Vendor APK workflow must build :vendor-app:assembleDebug');
});

test('34. Fixfly Vendor Vercel challenge transport & background task-assignment ring signal (/api/vendor?view=ping)', async () => {
  // 1) Unauthenticated ping must be rejected with 401
  const unauthPing = await reqJson('/api/vendor?view=ping');
  assert.equal(unauthPing.status, 401, 'Unauthenticated ping must return 401');

  // 2) Create engineer and sign in
  const saveEng = await reqJson('/api/admin', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'save_engineer',
      name: 'Ringing Alert Engineer',
      phone: '9076254354',
      password: '9076',
      city: 'Mumbai',
      specialty: 'MacBook & Laptop Repair',
      active: true
    }
  });
  assert.equal(saveEng.status, 200, JSON.stringify(saveEng.data));
  const eng = saveEng.data.engineer;

  const loginRes = await reqJson('/api/vendor', {
    method: 'POST',
    body: { action: 'login', loginId: '9076254354', password: '9076' }
  });
  assert.equal(loginRes.status, 200, JSON.stringify(loginRes.data));
  const vToken = loginRes.data.token;

  // 3) Create booking and assign engineer via Admin update_status -> emits PII-free alert signal
  const bCreate = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Arjun Kulkarni',
      customerPhone: '9820991122',
      customerEmail: 'arjun.private@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'Asus ROG Zephyrus',
      issueSummary: 'No display on boot'
    }
  });
  assert.equal(bCreate.status, 201);
  const task1 = bCreate.data.booking;

  const assignRes = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'update_status',
      bookingId: task1.id,
      status: 'Confirmed',
      assignedEngineerId: eng.id
    }
  });
  assert.equal(assignRes.status, 200);

  const ping1 = await reqJson('/api/vendor?view=ping', { token: vToken });
  assert.equal(ping1.status, 200, JSON.stringify(ping1.data));
  assert.ok(ping1.data.signal, 'Ping must return latest assignment signal');
  assert.equal(ping1.data.signal.latestTaskId, task1.id);
  assert.equal(ping1.data.signal.latestBookingCode, task1.bookingCode);
  assert.equal(ping1.data.signal.customerName, 'Arjun Kulkarni');
  assert.ok(Number(ping1.data.signal.signalVersion) > 0, 'signalVersion must be positive');
  assert.equal('customerEmail' in ping1.data.signal, false, 'Alert signal must NEVER leak customerEmail');
  assert.equal('customerPhone' in ping1.data.signal, false, 'Alert signal must NEVER leak customerPhone');

  // 4) Reopening a completed/cancelled task and assigning this engineer advances signalVersion monotonically
  await reqJson('/api/vendor', {
    method: 'POST',
    token: vToken,
    body: { action: 'complete', bookingId: task1.id, serviceCharge: 600, sparePartsCharge: 0, collectionMode: 'Cash' }
  });
  const reopenAssign = await reqJson('/api/bookings', {
    method: 'PATCH',
    headers: { 'X-Fixfly-Admin': '1' },
    body: { action: 'reopen', bookingId: task1.id, assignedEngineerId: eng.id, reopenNote: 'Re-check fan noise' }
  });
  assert.equal(reopenAssign.status, 200);

  const ping2 = await reqJson('/api/vendor?view=ping', { token: vToken });
  assert.equal(ping2.status, 200);
  assert.ok(
    ping2.data.signal.signalVersion > ping1.data.signal.signalVersion,
    'Reopening and assigning a task must advance signalVersion to trigger a new ring'
  );

  // 5) Verify :vendor-app Vercel challenge transport, background ringing service, manifest & rules
  const webTransportKt = fs.readFileSync(
    path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'data', 'VendorWebTransport.kt'),
    'utf8'
  );
  assert.ok(webTransportKt.includes('FixflyVendorBridge') && webTransportKt.includes('isVercelChallenge'), 'VendorWebTransport must solve Vercel challenge via headless WebView fetch bridge');

  const apiClientKt = fs.readFileSync(
    path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'data', 'VendorApiClient.kt'),
    'utf8'
  );
  assert.ok(apiClientKt.includes('webTransport.executeFetch') && apiClientKt.includes('/api/vendor?view=ping'), 'VendorApiClient must fall back to VendorWebTransport and support alert ping');

  const manifestXml = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.ok(manifestXml.includes('FOREGROUND_SERVICE_DATA_SYNC'), 'Manifest must declare FOREGROUND_SERVICE_DATA_SYNC');
  assert.ok(manifestXml.includes('android:foregroundServiceType="dataSync"'), 'VendorAlertMonitorService must declare foregroundServiceType="dataSync"');
  assert.ok(manifestXml.includes('VendorAlertMonitorService') && manifestXml.includes('VendorBootReceiver'), 'Manifest must register monitor service and boot receiver');

  const rulesText = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes('match /engineerAlertSignal/{engId}'), 'firestore.rules must secure engineerAlertSignal');
});

test('35. Fixfly Vendor Live WebView Portal (/vendor) & 100% Admin-Parity Complete / Reschedule / Cancel (Invoice + WhatsApp + Cloudinary + PII Isolation)', async () => {
  const http = require('http');
  const receivedCalls = [];
  const testApiKey = 'f2s_vendor_parity_secret_9900';

  const mockFast2SmsServer = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    receivedCalls.push({
      messageId: parsedUrl.searchParams.get('message_id') || '',
      numbers: parsedUrl.searchParams.get('numbers') || '',
      variablesValues: parsedUrl.searchParams.get('variables_values') || ''
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: true, message: 'OK', request_id: `f2s_vp_${receivedCalls.length}` }));
  });

  await new Promise(resolve => mockFast2SmsServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockFast2SmsServer.address();
  const prevEndpointOverride = process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
  process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mockAddr.port}/dev/whatsapp`;

  try {
    // 1) Verify /vendor route serves live vendor.html directly (not index.html) & synced public assets
    const vendorPageRes = await fetch(`${baseUrl}/vendor`);
    assert.equal(vendorPageRes.status, 200);
    const vendorPageHtml = await vendorPageRes.text();
    assert.ok(vendorPageHtml.includes('Fixfly Vendor') && vendorPageHtml.includes('/fixfly-vendor.js'), '/vendor must serve live vendor.html');
    assert.equal(
      fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8'),
      'vendor.html and public/vendor.html must stay 100% synced'
    );
    assert.equal(
      fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8'),
      'fixfly-vendor.js and public/fixfly-vendor.js must stay 100% synced'
    );
    const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
    assert.ok(vercelJson.includes('"/vendor"') && vercelJson.includes('"/fixfly-vendor.js"'), 'vercel.json must route /vendor and disable caching for fixfly-vendor.js');

    // 2) Configure Fast2SMS templates
    await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          fast2smsApiKey: testApiKey,
          fast2smsSenderNumber: '+919931354354',
          whatsappTemplates: {
            newbooking: { enabled: true, messageId: '80001', variables: ['customerName', 'bookingId', 'deviceModel', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
            engineer_assigned: { enabled: true, messageId: '80002', variables: ['customerName', 'bookingId', 'engineerName', 'bookingDate'], buttonUrlParam: 'bookingTrackCode' },
            booking_cancelled: { enabled: true, messageId: '80003', variables: ['customerName', 'bookingId', 'reason'], buttonUrlParam: 'bookingTrackCode' },
            booking_rescheduled: { enabled: true, messageId: '80004', variables: ['customerName', 'bookingId', 'bookingDate', 'bookingTime'], buttonUrlParam: 'bookingTrackCode' },
            booking_completed: { enabled: true, messageId: '80005', variables: ['customerName', 'bookingId', 'paymentAmount'], buttonUrlParam: 'bookingTrackCode' },
            warranty_support_booking: { enabled: true, messageId: '80006', variables: ['customerName', 'bookingId', 'originalBookingId', 'deviceModel'], buttonUrlParam: 'bookingTrackCode' }
          }
        }
      }
    });

    // 3) Create engineer & sign in
    const engSave = await reqJson('/api/admin', {
      method: 'POST',
      headers: { 'X-Fixfly-Admin': '1' },
      body: {
        action: 'save_engineer',
        name: 'Parity Test Engineer',
        phone: '9833112200',
        password: '4321',
        city: 'Mumbai',
        specialty: 'MacBook & Laptop Repair',
        active: true
      }
    });
    assert.equal(engSave.status, 200, JSON.stringify(engSave.data));
    const eng = engSave.data.engineer;

    const engLogin = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'login', loginId: '9833112200', password: '4321' }
    });
    assert.equal(engLogin.status, 200);
    const vToken = engLogin.data.token;

    // 4) Create Booking 1 & assign to engineer -> Complete via Admin-identical payload
    const b1Res = await reqJson('/api/bookings', {
      method: 'POST',
      body: {
        action: 'create',
        source: 'customer_web',
        customerName: 'Neha Sharma',
        customerPhone: '9820445566',
        customerEmail: 'neha.parity@example.com',
        serviceAddress: 'Andheri West, Mumbai',
        deviceCategory: 'Laptop',
        deviceModel: 'Lenovo Yoga 7i',
        issueSummary: 'SSD upgrade and fan servicing',
        preferredDate: '2026-12-27',
        preferredTime: '11:00 AM - 01:00 PM',
        whatsappOptIn: true
      }
    });
    assert.equal(b1Res.status, 201);
    const b1 = b1Res.data.booking;

    await reqJson('/api/bookings', {
      method: 'PATCH',
      headers: { 'X-Fixfly-Admin': '1' },
      body: { action: 'update_status', bookingId: b1.id, assignedEngineerId: eng.id }
    });

    const callsBeforeComplete = receivedCalls.length;
    const idemKey = `vendor_parity_complete_${b1.id}`;
    const vComplete = await reqJson('/api/vendor', {
      method: 'POST',
      token: vToken,
      headers: { 'X-Idempotency-Key': idemKey },
      body: {
        action: 'complete',
        bookingId: b1.id,
        resolutionNote: 'Replaced 512GB NVMe SSD, cleaned thermal module, applied fresh paste.',
        engineerName: 'Parity Test Engineer',
        spares: [
          { partName: '512GB NVMe SSD', quantity: 1, unitPrice: 3200, warrantyCode: '1_year' },
          { partName: 'Thermal Paste & Pads', quantity: 2, unitPrice: 300, warrantyCode: '90_days' }
        ],
        serviceCharge: 600,
        serviceWarrantyCode: '180_days',
        discount: 200,
        markPaidInFull: true,
        paymentMethod: 'Paid'
      }
    });
    assert.equal(vComplete.status, 200, JSON.stringify(vComplete.data));
    // Subtotal = 3200 + 600 + 600 = 4400; Discount = 200 -> Grand Total = 4200; 50% Earning = 2100
    assert.equal(vComplete.data.task.status, 'Completed');
    assert.equal(vComplete.data.task.finalBillingAmount, 4200);
    assert.equal(vComplete.data.task.discount, 200);
    assert.equal(vComplete.data.task.engineerEarning, 2100);
    assert.equal(vComplete.data.invoice.grandTotal, 4200);
    assert.equal(vComplete.data.invoice.paymentStatus, 'Paid');
    assert.equal(vComplete.data.invoice.itemsCount, 2);
    assert.equal(vComplete.data.invoice.serviceWarrantyLabel, '180 days');
    // Strict PII isolation on Vendor response
    const vCompleteRaw = JSON.stringify(vComplete.data);
    assert.equal(vCompleteRaw.includes('neha.parity@example.com'), false, 'Vendor complete response must NEVER leak customer email');
    assert.equal(vCompleteRaw.includes('9820445566'), false, 'Vendor complete response must NEVER leak customer phone');
    assert.equal('whatsappFallbackUrl' in (vComplete.data.notifications || {}), false);

    // Verify WhatsApp booking_completed (80005) fired identically to Admin
    const compWa = receivedCalls.slice(callsBeforeComplete);
    assert.equal(compWa.length, 1);
    assert.equal(compWa[0].messageId, '80005');
    assert.equal(compWa[0].numbers, '9820445566');
    assert.ok(compWa[0].variablesValues.endsWith('|' + b1.bookingCode), 'Vendor completion must send exact View My Booking button URL parameter');

    // Verify Admin view sees exact same invoice, spare items with warranties, and notificationSummary
    const adminCheckB1 = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(b1.id)}`, { token: adminToken });
    assert.equal(adminCheckB1.status, 200);
    assert.equal(adminCheckB1.data.booking.items.length, 2);
    assert.equal(adminCheckB1.data.booking.items[0].warrantyLabel, '1 year');
    assert.equal(adminCheckB1.data.booking.items[1].warrantyLabel, '90 days');
    assert.equal(adminCheckB1.data.booking.notificationSummary.whatsappStatus, 'sent');
    assert.ok(adminCheckB1.data.booking.invoice && adminCheckB1.data.booking.invoice.pdfUrl, 'Standard Service Invoice PDF must be generated identically to Admin');

    // Verify idempotent replay does not duplicate invoice or earning
    const replayRes = await reqJson('/api/vendor', {
      method: 'POST',
      token: vToken,
      headers: { 'X-Idempotency-Key': idemKey },
      body: { action: 'complete', bookingId: b1.id, resolutionNote: 'Replay', serviceCharge: 100 }
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.idempotentReplay, true);

    // 5) Create Booking 2 -> Reschedule with 2 Cloudinary Photos + internalNotes, then Cancel with customerNote + internalNotes
    const b2Res = await reqJson('/api/bookings', {
      method: 'POST',
      body: {
        action: 'create',
        source: 'customer_web',
        customerName: 'Vikram Nair',
        customerPhone: '9820778899',
        customerEmail: 'vikram.parity@example.com',
        serviceAddress: 'Juhu, Mumbai',
        deviceCategory: 'Laptop',
        deviceModel: 'HP Envy 15',
        issueSummary: 'Hinge repair',
        preferredDate: '2026-12-28',
        preferredTime: '02:00 PM - 05:00 PM',
        whatsappOptIn: true
      }
    });
    assert.equal(b2Res.status, 201);
    const b2 = b2Res.data.booking;

    await reqJson('/api/bookings', {
      method: 'PATCH',
      headers: { 'X-Fixfly-Admin': '1' },
      body: { action: 'update_status', bookingId: b2.id, assignedEngineerId: eng.id }
    });

    const callsBeforeResched = receivedCalls.length;
    const vResched = await reqJson('/api/vendor', {
      method: 'PATCH',
      token: vToken,
      body: {
        action: 'reschedule',
        bookingId: b2.id,
        reason: 'Customer requested next day after hinge part arrives',
        newDate: '2026-12-29',
        newTime: '03:00 PM - 06:00 PM',
        images: [
          { url: 'https://res.cloudinary.com/demo/image/upload/v1/fixfly/hinge_1.jpg', fileName: 'hinge_1.jpg' },
          { url: 'https://res.cloudinary.com/demo/image/upload/v1/fixfly/hinge_2.jpg', fileName: 'hinge_2.jpg' }
        ],
        internalNotes: 'Order HP Envy left hinge bracket from Lamington stock'
      }
    });
    assert.equal(vResched.status, 200, JSON.stringify(vResched.data));
    assert.equal(vResched.data.task.status, 'Rescheduled');
    assert.equal(vResched.data.imagesCount, 2);
    assert.equal(JSON.stringify(vResched.data).includes('vikram.parity@example.com'), false);

    const reschedWa = receivedCalls.slice(callsBeforeResched);
    assert.equal(reschedWa.length, 1);
    assert.equal(reschedWa[0].messageId, '80004');
    assert.ok(reschedWa[0].variablesValues.endsWith('|' + b2.bookingCode));

    const adminCheckB2Resched = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(b2.id)}`, { token: adminToken });
    const reschedEvent = adminCheckB2Resched.data.booking.events.find(e => e.type === 'rescheduled');
    assert.ok(reschedEvent && reschedEvent.images.length === 2, 'Reschedule event must preserve both Cloudinary photos');
    assert.ok(adminCheckB2Resched.data.booking.privateAdminNotes.some(n => n.note.includes('left hinge bracket')), 'Internal note must be saved privately for Admin');
    assert.equal(adminCheckB2Resched.data.booking.notificationSummary.whatsappStatus, 'sent');

    // Cancel Booking 2 with customerNote + internalNotes
    const callsBeforeCancel = receivedCalls.length;
    const vCancel = await reqJson('/api/vendor', {
      method: 'PATCH',
      token: vToken,
      body: {
        action: 'cancel',
        bookingId: b2.id,
        cancellationReason: 'Customer decided to buy a new laptop',
        customerNote: 'No visit charges applied. Feel free to book anytime.',
        internalNotes: 'Verified with customer at doorstep'
      }
    });
    assert.equal(vCancel.status, 200, JSON.stringify(vCancel.data));
    assert.equal(vCancel.data.task.status, 'Cancelled');
    assert.equal(vCancel.data.task.cancellationCustomerNote, 'No visit charges applied. Feel free to book anytime.');

    const cancelWa = receivedCalls.slice(callsBeforeCancel);
    assert.equal(cancelWa.length, 1);
    assert.equal(cancelWa[0].messageId, '80003');
    assert.ok(cancelWa[0].variablesValues.endsWith('|' + b2.bookingCode));

    const adminCheckB2Cancel = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(b2.id)}`, { token: adminToken });
    assert.equal(adminCheckB2Cancel.data.booking.cancellationCustomerNote, 'No visit charges applied. Feel free to book anytime.');
    assert.equal(adminCheckB2Cancel.data.booking.notificationSummary.whatsappStatus, 'sent');

    // 6) Verify Android :vendor-app VendorMainActivity.kt is Live WebView with native ring bridge & zero-permission Photo Picker
    const vendorMainKt = fs.readFileSync(
      path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'),
      'utf8'
    );
    assert.ok(vendorMainKt.includes('/vendor"') && vendorMainKt.includes('WebSettings.LOAD_NO_CACHE'), 'VendorMainActivity must load live /vendor with LOAD_NO_CACHE');
    assert.ok(vendorMainKt.includes('FixflyVendorNative') && vendorMainKt.includes('VendorAlertMonitorService.start'), 'VendorMainActivity must bridge live WebView session to background ringing service');
    assert.ok(vendorMainKt.includes('PickMultipleVisualMedia') && vendorMainKt.includes('onShowFileChooser'), 'VendorMainActivity must use zero-permission Android Photo Picker for reschedule photos');

    // 7) Verify Fixfly Vendor live portal UI layout (Home New Tasks cards, slim Total Earning card, 5-tab bottom bar, no header logout, no Home test ring, My Profile Sign Out)
    const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
    const publicVendorHtml = fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8');
    const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
    const publicVendorJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8');
    assert.equal(vendorHtml, publicVendorHtml, 'vendor.html and public/vendor.html must stay identical');
    assert.equal(vendorJs, publicVendorJs, 'fixfly-vendor.js and public/fixfly-vendor.js must stay identical');

    const tabLabels = ["label: 'New Task'", "label: 'Rescheduled'", "label: 'Completed'", "label: 'Earning'", "label: 'My Profile'"];
    let lastTabIdx = -1;
    for (const label of tabLabels) {
      const idx = vendorJs.indexOf(label);
      assert.ok(idx > lastTabIdx, `BOTTOM_TABS must include ${label} in exact order`);
      lastTabIdx = idx;
    }
    assert.ok(vendorJs.includes('function renderHomeNewTasksView()') && vendorJs.includes('function renderAttractiveTaskCard('), 'Home page must render live New Tasks list in attractive cards');
    assert.ok(vendorJs.includes('id="vd-earnings-card"') && vendorJs.includes('px-4 py-3'), 'Home page must render a slim Total Earning card');
    assert.equal(vendorJs.includes('vh-logout-btn'), false, 'Header must NOT contain Sign Out / Logout button');
    assert.equal(vendorJs.includes('vd-test-ring-btn'), false, 'Home page must NOT contain Test Ring card');
    assert.ok(vendorJs.includes('function renderProfileView()') && vendorJs.includes('id="vp-logout-btn"'), 'My Profile must contain the Sign Out button');
    assert.ok(vendorJs.includes('function renderNavSvgIcon(') && vendorJs.includes('data-nav-badge="'), 'Bottom bar must use professional SVG vector icons with live numeric count badges');
    assert.ok(vendorJs.includes('completed: Number(counts.completedTasks || 0)') && vendorJs.includes('rescheduled: Number(counts.rescheduledTasks || 0)'), 'Bottom bar must show live task counts on New Task, Rescheduled, and Completed');
    assert.ok(vendorJs.includes('pollAssignmentPingOnce') && vendorJs.includes('startWebRingtone') && vendorJs.includes('native.triggerTaskRing'), 'Vendor portal must poll /api/vendor?view=ping and trigger native/web ringtone on new Admin assignments');

    const vendorRingKt = fs.readFileSync(
      path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorRingManager.kt'),
      'utf8'
    );
    const vendorMonitorKt = fs.readFileSync(
      path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorAlertMonitorService.kt'),
      'utf8'
    );
    assert.ok(vendorMainKt.includes('fun triggerTaskRing(') && !vendorMainKt.includes('FixflyVendorApp/2.0'), 'VendorMainActivity must bridge triggerTaskRing and preserve default Chromium User-Agent for Vercel cookie parity');
    assert.ok(vendorRingKt.includes('claimSignalVersion') && vendorRingKt.includes('PARTIAL_WAKE_LOCK') && vendorRingKt.includes('candidateRingtoneUris'), 'VendorRingManager must deduplicate signal versions, acquire WakeLock, and iterate all fallback ringtone URIs');
    assert.ok(vendorMonitorKt.includes('triggerImmediateAlert') && vendorMonitorKt.includes('10_000L'), 'VendorAlertMonitorService must support immediate foreground trigger and 10s background polling');
  } finally {
    if (prevEndpointOverride === undefined) delete process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
    else process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = prevEndpointOverride;
    await new Promise(resolve => mockFast2SmsServer.close(resolve));
  }
});

test('36. Fixfly Vendor 10-Digit Fast2SMS WhatsApp OTP Login (Auto-Verify UI, Hashed Single-Use OTP, 10-Year Persistent Session & Native Token Restore)', async () => {
  const http = require('http');
  const otpCalls = [];
  const testApiKey = 'f2s_vendor_otp_secret_9911';
  const otpTemplateId = '910099';

  const mockFast2SmsServer = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url, 'http://127.0.0.1');
    otpCalls.push({
      authHeader: req.headers['authorization'] || '',
      messageId: parsedUrl.searchParams.get('message_id') || '',
      numbers: parsedUrl.searchParams.get('numbers') || '',
      variablesValues: parsedUrl.searchParams.get('variables_values') || ''
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: true, message: 'OTP Dispatched', request_id: `f2s_otp_${otpCalls.length}` }));
  });

  await new Promise(resolve => mockFast2SmsServer.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockFast2SmsServer.address();
  const prevEndpointOverride = process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
  const prevCooldownOverride = process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE;
  process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mockAddr.port}/dev/whatsapp`;
  process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE = '20000';

  try {
    // 1) Admin configures Fast2SMS API Key + Vendor Login WhatsApp OTP Template Message ID (without altering the 6 booking templates)
    const saveInt = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_integrations',
        integrations: {
          fast2smsApiKey: testApiKey,
          fast2smsVendorOtpTemplateId: otpTemplateId
        }
      }
    });
    assert.equal(saveInt.status, 200, JSON.stringify(saveInt.data));
    assert.equal(saveInt.data.vendorOtpConfigured, true);

    const getSettings = await reqJson('/api/admin?view=settings', { token: adminToken });
    assert.equal(getSettings.status, 200);
    assert.equal(getSettings.data.integrationConfig.fast2smsVendorOtpTemplateId, otpTemplateId);
    assert.equal(getSettings.data.integrationConfig.whatsappTemplates.length, 6, 'Existing 6 approved booking templates must stay untouched');

    // 2) Admin creates an active engineer with a 10-digit mobile number
    const engPhone = '9867554433';
    const engRes = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_engineer',
        name: 'Aarav WhatsApp OTP Engineer',
        phone: engPhone,
        loginId: engPhone,
        password: '7788',
        city: 'Mumbai',
        active: true
      }
    });
    assert.equal(engRes.status, 200, JSON.stringify(engRes.data));

    // 3) Reject non-10-digit phone numbers & unregistered 10-digit numbers
    const badShort = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'request_otp', phone: '98112' }
    });
    assert.equal(badShort.status, 400);

    const badPrefix = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'request_otp', phone: '+919811223344' }
    });
    assert.equal(badPrefix.status, 400, 'request_otp must require strict 10-digit phone number');

    const unregRes = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'request_otp', phone: '9999888877' }
    });
    assert.equal(unregRes.status, 404);

    // 4) Request WhatsApp OTP for registered 10-digit engineer
    const reqOtp = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'request_otp', phone: engPhone }
    });
    assert.equal(reqOtp.status, 200, JSON.stringify(reqOtp.data));
    assert.equal(reqOtp.data.ok, true);
    assert.equal(reqOtp.data.phone10, engPhone);
    assert.equal(reqOtp.data.otp, undefined, 'OTP must NEVER be leaked in HTTP response');
    assert.equal(otpCalls.length, 1);
    assert.equal(otpCalls[0].authHeader, testApiKey);
    assert.equal(otpCalls[0].messageId, otpTemplateId);
    assert.equal(otpCalls[0].numbers, engPhone);
    const deliveredOtp = otpCalls[0].variablesValues;
    assert.match(deliveredOtp, /^\d{6}$/, 'Fast2SMS must receive a 6-digit OTP');

    // 5) Resend cooldown enforced (429 within 20s)
    const fastResend = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'request_otp', phone: engPhone }
    });
    assert.equal(fastResend.status, 429);

    // 6) Wrong OTP rejected with remaining attempt counter
    const wrongOtp = deliveredOtp === '123456' ? '654321' : '123456';
    const badVerify = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'verify_otp', phone: engPhone, otp: wrongOtp }
    });
    assert.equal(badVerify.status, 401);
    assert.ok(String(badVerify.data.error || '').includes('remaining'), 'Wrong OTP must report remaining attempts');

    // 7) Correct 6-digit OTP verifies and returns a 10-year persistent token + long-lived cookie
    const goodVerify = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'verify_otp', phone: engPhone, otp: deliveredOtp }
    });
    assert.equal(goodVerify.status, 200, JSON.stringify(goodVerify.data));
    assert.equal(goodVerify.data.ok, true);
    assert.equal(goodVerify.data.sessionPersistent, true);
    assert.ok(goodVerify.data.token && goodVerify.data.token.includes('.'));
    assert.equal(goodVerify.data.engineer.loginId, engPhone);

    const authLib = require('../api/_lib/auth');
    const decoded = authLib.verifySessionToken(goodVerify.data.token);
    assert.ok(decoded && decoded.exp, 'Issued vendor token must decode cleanly');
    const daysValid = (decoded.exp - Date.now()) / (1000 * 60 * 60 * 24);
    assert.ok(daysValid > 3600, `Vendor session must stay logged in for ~10 years (got ${daysValid.toFixed(1)} days)`);

    // 8) Replaying the same OTP must be rejected (single-use)
    const replayVerify = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'verify_otp', phone: engPhone, otp: deliveredOtp }
    });
    assert.equal(replayVerify.status, 400);

    // 9) Verified token works immediately on /api/vendor?view=dashboard
    const dash = await reqJson('/api/vendor?view=dashboard', { token: goodVerify.data.token });
    assert.equal(dash.status, 200, JSON.stringify(dash.data));
    assert.equal(dash.data.engineer.name, 'Aarav WhatsApp OTP Engineer');

    // 10) Verify UI, synced files, Admin Settings field, and native Android persistent token bridge
    const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
    const publicVendorHtml = fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8');
    const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
    const publicVendorJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8');
    const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
    const publicAdminJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8');
    const androidAdminJs = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8');
    const vendorMainKt = fs.readFileSync(
      path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'),
      'utf8'
    );
    const vendorStoreKt = fs.readFileSync(
      path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'data', 'VendorSessionStore.kt'),
      'utf8'
    );

    assert.equal(vendorHtml, publicVendorHtml);
    assert.equal(vendorJs, publicVendorJs);
    assert.equal(adminJs, publicAdminJs);
    assert.equal(adminJs, androidAdminJs);

    assert.ok(vendorJs.includes('id="vl-phone-input"') && vendorJs.includes('maxlength="10"'), 'Vendor login must enforce strict 10-digit mobile number input');
    assert.ok(vendorJs.includes('submitVendorPinLogin') && vendorJs.includes('vl-pin-box') && vendorJs.includes('/^\\d{4}$/.test(fullPin)'), 'Vendor login must enforce 4-digit numeric PIN boxes and auto-submit on completion');
    assert.ok(vendorJs.includes('getStoredSessionToken') && vendorMainKt.includes('fun getStoredSessionToken()') && vendorStoreKt.includes('getTokenSync'), 'Native Android bridge must persist and restore vendor session token so engineers never get signed out automatically');
    assert.ok(adminJs.includes('int-fast2sms-vendor-otp-tpl') && adminJs.includes('fast2smsVendorOtpTemplateId'), 'Admin Settings must expose Fast2SMS Vendor Login OTP Template ID input');
  } finally {
    if (prevEndpointOverride === undefined) delete process.env.FAST2SMS_API_ENDPOINT_OVERRIDE;
    else process.env.FAST2SMS_API_ENDPOINT_OVERRIDE = prevEndpointOverride;
    if (prevCooldownOverride === undefined) delete process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE;
    else process.env.VENDOR_OTP_COOLDOWN_MS_OVERRIDE = prevCooldownOverride;
    await new Promise(resolve => mockFast2SmsServer.close(resolve));
  }
});

test('37. View My Booking infinite-loading fix (no recursive navigate loop), 3 slider tabs (New Booking, Completed, Cancelled), and clean clutter-free cards', async () => {
  // 1) Create a booking and verify /t/FF-... redirect sets session cookie and redeems cleanly both via POST redeem_link and via cookie fallback
  const createRes = await reqJson('/api/bookings', {
    method: 'POST',
    body: {
      action: 'create',
      source: 'customer_web',
      customerName: 'Rohan Email Clicker',
      customerPhone: '9820776655',
      customerEmail: 'rohan.clicker@example.com',
      deviceCategory: 'Laptop',
      deviceModel: 'MacBook Pro M2',
      issueSummary: 'Charging port loose',
      serviceAddress: 'Bandra West, Mumbai'
    }
  });
  assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
  const code = createRes.data.booking.bookingCode;
  assert.ok(code && code.startsWith('FF-'));

  const redir = await fetch(`${baseUrl}/t/${encodeURIComponent(code)}`, {
    method: 'GET',
    redirect: 'manual'
  });
  assert.equal(redir.status, 302);
  const loc = redir.headers.get('location') || '';
  assert.ok(loc.startsWith(`/my-bookings?track=${encodeURIComponent(code)}`));
  const setCookie = redir.headers.get('set-cookie') || '';
  const cookiePair = setCookie.split(';')[0];
  assert.ok(cookiePair.startsWith('fixfly_customer_session='), 'Short /t/ redirect must set HttpOnly customer session cookie');

  // Cookie fallback path (GET /api/auth?scope=customer & GET /api/bookings?scope=customer) must return the booking directly
  const sessRes = await fetch(`${baseUrl}/api/auth?scope=customer`, { headers: { Cookie: cookiePair } });
  const sessData = await sessRes.json();
  assert.equal(sessData.authenticated, true);
  assert.ok(sessData.customer && sessData.customer.name === 'Rohan Email Clicker');

  const listRes = await fetch(`${baseUrl}/api/bookings?scope=customer`, { headers: { Cookie: cookiePair } });
  const listData = await listRes.json();
  assert.ok(Array.isArray(listData.bookings) && listData.bookings.some(b => b.bookingCode === code));

  // Primary POST redeem_link path must also return hydrated bookings + customer token
  const redeemRes = await reqJson('/api/auth', {
    method: 'POST',
    body: { action: 'redeem_link', token: code }
  });
  assert.equal(redeemRes.status, 200, JSON.stringify(redeemRes.data));
  assert.ok(redeemRes.data.token && Array.isArray(redeemRes.data.bookings) && redeemRes.data.bookings.some(b => b.bookingCode === code));

  // 2) Verify fixfly-app.js prevents recursive navigate() loop (root cause of infinite buffering) and adds timeout + concurrency locks
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const ensureFnMatch = appJs.match(/function ensureMyBookingsViewVisible\(\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(ensureFnMatch, 'ensureMyBookingsViewVisible must exist in fixfly-app.js');
  assert.equal(
    ensureFnMatch[0].includes('window.navigate'),
    false,
    'ensureMyBookingsViewVisible must NEVER call window.navigate (prevents infinite recursion and HTTP flood)'
  );
  assert.ok(appJs.includes('redeemInFlight') && appJs.includes('loadInFlightPromise'), 'fixfly-app.js must guard against concurrent redeem/load races');
  assert.ok(appJs.includes('AbortController'), 'apiFetch must enforce timeout so My Bookings can never buffer forever');
  assert.equal(appJs.includes('focusSelectedBookingCard('), false, 'Undefined focusSelectedBookingCard call must be fixed');

  // 3) Verify 3 small slider tabs (New Booking, Completed, Cancelled), default activeTab = "new", and auto-tab resolution on direct link
  assert.ok(appJs.includes("activeTab: 'new'"), 'My Bookings must default to New Booking tab on open');
  assert.ok(appJs.includes('id="mb-slider-tabs"') && appJs.includes('id="mb-slider-pill"'), 'My Bookings must render 3-tab animated slider bar');
  assert.ok(appJs.includes('New Booking') && appJs.includes('Completed') && appJs.includes('Cancelled'), 'Slider bar must show New Booking, Completed, and Cancelled tabs');
  assert.ok(appJs.includes('resolveTabForFocusedBooking'), 'Direct /t/ links must auto-select the tab containing the clicked booking');

  // 4) Verify duplicate Book Now buttons/cards are removed from My Bookings view & all synced HTML/JS copies match
  for (const rel of ['index.html', 'my-bookings.html', 'my-bookings/index.html', 'public/index.html', 'app/src/main/assets/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const mbIdx = html.indexOf('id="view-my-bookings"');
    assert.ok(mbIdx > -1, `${rel} must contain #view-my-bookings`);
    const mbSlice = html.slice(mbIdx, mbIdx + 1200);
    assert.equal(mbSlice.includes('+ Book New Repair'), false, `${rel} My Bookings header must NOT contain duplicate "+ Book New Repair" button`);
    assert.ok(/\/fixfly-app\.js\?v=2026\d+[a-z]?/.test(html), `${rel} must load cache-busted /fixfly-app.js?v=...`);
  }
  assert.equal(appJs.includes('+ Book Now</button>'), false, 'My Bookings customer bar must NOT contain duplicate "+ Book Now" button');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'fixfly-app.js'), 'utf8'), appJs);
});

test('38. Permanent Firestore 50k/day quota drain fix: Edge CDN caching, zero-read ping auth, indexed queryWhere, tiered doc/subcollection cache, and zero duplicate/background polling', async () => {
  // 1) Public SEO endpoints (/api/public & /api/blogs) must emit Edge CDN Cache-Control with s-maxage
  const pubResp = await fetch(`${baseUrl}/api/public`);
  assert.equal(pubResp.status, 200);
  const pubCc = pubResp.headers.get('cache-control') || '';
  assert.ok(pubCc.includes('public') && /s-maxage=(30|900)/.test(pubCc), `GET /api/public must send CDN Cache-Control, got: ${pubCc}`);

  const blogsResp = await fetch(`${baseUrl}/api/blogs`);
  assert.equal(blogsResp.status, 200);
  const blogsCc = blogsResp.headers.get('cache-control') || '';
  assert.ok(blogsCc.includes('public') && blogsCc.includes('s-maxage=900'), `GET /api/blogs must send CDN Cache-Control, got: ${blogsCc}`);

  // 2) Vendor ping fast path must emit private max-age header and work with JWT without reading engineers doc
  const authLib = require('../api/_lib/auth');
  const fastPingToken = authLib.signVendorSessionToken({
    id: 'eng_jwt_fastpath_only',
    name: 'Fast Ping Engineer',
    loginId: '9988112233'
  });
  const fastPingResp = await fetch(`${baseUrl}/api/vendor?view=ping`, {
    headers: { Authorization: `Bearer ${fastPingToken}` }
  });
  assert.equal(fastPingResp.status, 200);
  const pingCc = fastPingResp.headers.get('cache-control') || '';
  assert.ok(pingCc.includes('private') && pingCc.includes('max-age=120'), `GET /api/vendor?view=ping must include private max-age=120, got: ${pingCc}`);
  const fastPingBody = await fastPingResp.json();
  assert.equal(fastPingBody.ok, true);
  assert.equal(fastPingBody.engineerId, 'eng_jwt_fastpath_only');

  // 3) Verify db.queryWhere works accurately in runtime
  const dbLib = require('../api/_lib/db');
  assert.equal(typeof dbLib.queryWhere, 'function', 'db.queryWhere must be exported');
  const qRes = await dbLib.queryWhere('bookings', 'customerEmail', 'rohan.clicker@example.com');
  assert.ok(Array.isArray(qRes) && qRes.some(b => b.customerName === 'Rohan Email Clicker'), 'db.queryWhere must return matching bookings');

  // 4) Verify db.js implements tiered TTLs, subcollection caching, doc caching for all collections, zero read-after-write, and quota circuit-breaker
  const dbJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');
  assert.ok(dbJs.includes('STATIC_CACHE_TTL_MS = 1800000'), 'Static collections must use 30-min TTL');
  assert.ok(dbJs.includes('OPERATIONAL_CACHE_TTL_MS = 300000'), 'Operational collections must use 5-min TTL');
  assert.ok(dbJs.includes('SIGNAL_CACHE_TTL_MS = 180000'), 'Signal collection must use 3-min TTL');
  assert.ok(dbJs.includes('QUOTA_COOLDOWN_MS') && dbJs.includes('isQuotaCooldownActive'), 'db.js must enforce quota cooldown circuit-breaker');
  assert.ok(dbJs.includes('subCollectionCache') && dbJs.includes('queryCache') && dbJs.includes('inFlightDocs'), 'db.js must cache docs, queries, and subcollections with in-flight dedupe');
  assert.ok(dbJs.includes('0 extra Firestore reads!'), 'setDoc/setSubDoc must avoid redundant read-after-write');

  // 5) Verify fixfly-app.js has ZERO background setInterval polling on My Bookings
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.equal(appJs.includes('setInterval('), false, 'fixfly-app.js must NOT contain any background setInterval polling');

  // 6) Verify fixfly-vendor.js skips duplicate JS polling when inside native APK, throttles browser ping to 3 min visible-only, and backs off on 429
  const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
  assert.ok(vendorJs.includes('if (getNativeBridge()) return;'), 'fixfly-vendor.js must skip duplicate JS setInterval when native Android service is active');
  assert.ok(vendorJs.includes('WEB_PING_INTERVAL_MS = 180000') && vendorJs.includes("document.visibilityState !== 'visible'"), 'Standalone browser ping must be visibility-gated at 3 min');
  assert.ok(vendorJs.includes('PING_QUOTA_BACKOFF_MS') && vendorJs.includes('err.status === 429'), 'fixfly-vendor.js must back off on HTTP 429');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8'), vendorJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8'), fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8'));

  // 7) Verify Android VendorAlertMonitorService uses adaptive 5-min daytime / 15-min night / 15-min 429 backoff
  const monitorKt = fs.readFileSync(
    path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorAlertMonitorService.kt'),
    'utf8'
  );
  assert.ok(monitorKt.includes('POLL_INTERVAL_MS = 300_000L'), 'VendorAlertMonitorService must use 5-min daytime polling');
  assert.ok(monitorKt.includes('NIGHT_POLL_INTERVAL_MS = 900_000L'), 'VendorAlertMonitorService must use 15-min quiet night polling');
  assert.ok(monitorKt.includes('QUOTA_BACKOFF_MS = 900_000L') && monitorKt.includes('apiErr.statusCode == 429'), 'VendorAlertMonitorService must back off 15 min on HTTP 429');

  // 8) Re-verification checks: vercel.json must NOT override /api/public or /api/blogs with no-cache,
  //    and frontend public fetches must omit credentials & cache-busters so Vercel Edge CDN serves HIT!
  assert.ok(/s-maxage=(30|900)/.test(pubResp.headers.get('cdn-cache-control') || ''), 'GET /api/public must emit CDN-Cache-Control');
  assert.ok((blogsResp.headers.get('cdn-cache-control') || '').includes('s-maxage=900'), 'GET /api/blogs must emit CDN-Cache-Control');
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const apiWildcard = (vercelCfg.headers || []).find(h => h.source === '/api/(.*)');
  assert.ok(apiWildcard && !(apiWildcard.headers || []).some(h => h.key.toLowerCase() === 'cache-control'), 'vercel.json /api/(.*) must NOT override Cache-Control on public CDN routes');
  assert.ok((vercelCfg.headers || []).some(h => h.source === '/api/public'), 'vercel.json must explicitly configure Edge CDN caching for /api/public');
  assert.ok((vercelCfg.headers || []).some(h => h.source === '/api/blogs'), 'vercel.json must explicitly configure Edge CDN caching for /api/blogs');

  assert.ok(appJs.includes("credentials: 'omit'") && appJs.includes('fixfly_public_settings_v1'), 'hydratePublicSettings must omit credentials and cache in sessionStorage');
  const blogStoreJs = fs.readFileSync(path.join(ROOT, 'blog-store.js'), 'utf8');
  assert.ok(blogStoreJs.includes("cache: 'default', credentials: 'omit'"), 'blog-store.js public GET /api/blogs must allow Edge CDN caching');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'blog-store.js'), 'utf8'), blogStoreJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'blog-store.js'), 'utf8'), blogStoreJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'blog-store.js'), 'utf8'), blogStoreJs);
  assert.ok(vendorJs.includes('MIN_PING_GAP_MS') && vendorJs.includes("document.visibilityState === 'visible' && state.token && !getNativeBridge()"), 'fixfly-vendor.js must throttle pings and skip visibilitychange ping inside native APK');
});

test('39. Permanent Admin APK-Web live sync, global CORS OPTIONS preflight 204, and non-stuck task loading error recovery', async () => {
  // 1) CORS preflight OPTIONS on ALL key API routes must return 204 with CORS headers (NEVER 401/405!)
  for (const ep of [
    '/api/admin?view=tasks_bundle',
    '/api/bookings',
    '/api/auth?scope=admin',
    '/api/invoices',
    '/api/vendor?view=ping'
  ]) {
    const optResp = await fetch(`${baseUrl}${ep}`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://appassets.androidplatform.net',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Content-Type, X-Fixfly-Admin, Authorization'
      }
    });
    assert.equal(optResp.status, 204, `OPTIONS ${ep} must return 204 No Content`);
    assert.equal(optResp.headers.get('access-control-allow-origin'), 'https://appassets.androidplatform.net', `OPTIONS ${ep} must allow Android WebView origin`);
    assert.equal(optResp.headers.get('access-control-allow-credentials'), 'true', `OPTIONS ${ep} must allow credentials`);
    assert.ok((optResp.headers.get('access-control-allow-headers') || '').includes('X-Fixfly-Admin'), `OPTIONS ${ep} must allow X-Fixfly-Admin header`);
  }

  // 2) Dynamic allowlisted origin reflection + untrusted origin rejection (never reflects evil origins!)
  const fixflyOriginResp = await fetch(`${baseUrl}/api/admin?view=tasks_bundle`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://www.fixfly.in' }
  });
  assert.equal(fixflyOriginResp.status, 204);
  assert.equal(fixflyOriginResp.headers.get('access-control-allow-origin'), 'https://www.fixfly.in');

  const evilOriginResp = await fetch(`${baseUrl}/api/admin?view=tasks_bundle`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil-attacker.example.com' }
  });
  assert.equal(evilOriginResp.status, 204);
  assert.notEqual(evilOriginResp.headers.get('access-control-allow-origin'), 'https://evil-attacker.example.com', 'Must NEVER reflect untrusted origins with Allow-Credentials');

  // 2b) Verify Vercel production api/router.js directly handles OPTIONS before auth
  const routerHandler = require('../api/router');
  const mockHeaders = {};
  let routerStatus = 0;
  let routerEnded = false;
  await routerHandler(
    { method: 'OPTIONS', url: '/api/router?__route=admin&view=tasks_bundle', headers: { origin: 'https://appassets.androidplatform.net' } },
    {
      setHeader(k, v) { mockHeaders[k.toLowerCase()] = v; },
      set statusCode(code) { routerStatus = code; },
      end() { routerEnded = true; }
    }
  );
  assert.equal(routerStatus, 204, 'Vercel api/router.js must directly return 204 on OPTIONS');
  assert.equal(routerEnded, true);
  assert.equal(mockHeaders['access-control-allow-origin'], 'https://appassets.androidplatform.net');
  assert.ok(String(mockHeaders['access-control-allow-headers'] || '').includes('X-Fixfly-Admin'));

  // 3) Admin APK loads live https://fixfly.in/admin directly (permanently synced with web, zero local-asset hijack, clean offline retry UI)
  const adminMainKt = fs.readFileSync(
    path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'),
    'utf8'
  );
  assert.ok(adminMainKt.includes('LIVE_ADMIN_ORIGIN = "https://fixfly.in"'), 'AdminMainActivity must target live https://fixfly.in');
  assert.ok(adminMainKt.includes('LIVE_ADMIN_URL = "$LIVE_ADMIN_ORIGIN/admin"'), 'AdminMainActivity must load live /admin portal');
  assert.equal(adminMainKt.includes('shouldInterceptRequest'), false, 'AdminMainActivity must NOT hijack live fixfly.in requests with stale local assets');
  assert.equal(adminMainKt.includes('file:///android_asset/admin.html'), false, 'AdminMainActivity must NOT fall back to broken file:///android_asset origin');
  assert.ok(adminMainKt.includes('setAcceptCookie(true)') && adminMainKt.includes('cookieManager.flush()'), 'AdminMainActivity must persist cookies (including one-time PIN unlock)');
  assert.ok(adminMainKt.includes('addRequestHeader("X-Fixfly-Admin", "1")'), 'AdminMainActivity PDF downloads must include X-Fixfly-Admin header');
  assert.ok(adminMainKt.includes('admin_retry_button') && adminMainKt.includes('Retry Connection'), 'AdminMainActivity must provide native offline retry button');

  // 4) fixfly-admin.js clears tasksSyncing on error so "Syncing live tasks..." NEVER gets stuck spinning, and syncs all copies
  const rootAdminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const rootAdminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(rootAdminJs.includes('STATE.tasksSyncing && !displaySyncNotice'), 'renderTasksHome must only spin while actively syncing with no error');
  assert.ok(rootAdminJs.includes('id="admin-tasks-error-card"') && rootAdminJs.includes('FixflyAdmin.retryTasksSync()'), 'renderTasksHome must render clean retry card on fetch failure');
  assert.ok(rootAdminJs.includes('Unable to connect to Fixfly server'), 'apiFetch must translate raw Failed to fetch errors to a friendly message');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), rootAdminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), rootAdminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), rootAdminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), rootAdminHtml);
});

test('40. User booking 403 Vercel challenge auto-recovery, zero-read health ping, body idempotencyKey & Admin Add New Task Service Address field', async () => {
  // 1) Zero-Firestore-read health ping returns 200 ok JSON immediately
  const pingRes = await fetch(`${baseUrl}/api/health?ping=1`);
  assert.equal(pingRes.status, 200);
  const pingJson = await pingRes.json();
  assert.equal(pingJson.ok, true);
  assert.equal(pingJson.ping, true);

  // 2) Customer web booking with idempotencyKey in JSON body succeeds and replays idempotently
  const idemKey = `cust_body_idem_${Date.now()}`;
  const custPayload = {
    action: 'create',
    source: 'customer_web',
    idempotencyKey: idemKey,
    serviceTitle: 'Doorstep Laptop & Computer Repair',
    customerName: 'Ali Shaikh',
    customerPhone: '9664972982',
    customerEmail: 'alishaikh.test@example.com',
    deviceCategory: 'Laptop',
    preferredDate: '2026-12-09',
    preferredTime: 'Flexible Slot',
    serviceAddress: '625 C wing Amboli Hill Pramukh Palace Mumbai',
    issueSummary: 'Diagnosis',
    whatsappOptIn: true
  };
  const b1 = await reqJson('/api/bookings', { method: 'POST', body: custPayload });
  assert.equal(b1.status, 201, 'Customer booking with body idempotencyKey must succeed');
  assert.equal(b1.data.ok, true);
  assert.equal(b1.data.booking.serviceAddress, custPayload.serviceAddress);

  const b1Replay = await reqJson('/api/bookings', { method: 'POST', body: custPayload });
  assert.equal(b1Replay.status, 201);
  assert.equal(b1Replay.data.idempotentReplay, true);
  assert.equal(b1Replay.data.booking.id, b1.data.booking.id, 'Retrying with same body idempotencyKey must never create duplicates');

  // 3) Admin manual task creation persists optional Service Address on booking & customer
  const adminAddr = 'Flat 602, Andheri West, Near Metro Station, Mumbai';
  const admCreate = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Rohan Mehta',
      customerPhone: '9820112233',
      customerEmail: 'rohan.addr@example.com',
      serviceAddress: adminAddr,
      deviceCategory: 'Laptop',
      deviceModel: 'HP Pavilion 15',
      issueSummary: 'Screen flickering'
    }
  });
  assert.equal(admCreate.status, 201);
  assert.equal(admCreate.data.booking.serviceAddress, adminAddr, 'Admin-created task must save serviceAddress');
  assert.equal(admCreate.data.customer.address, adminAddr, 'Admin-created task must also store customer address');

  // 4) Frontend verification: fixfly-app.js 403 challenge solver & warm-up + modal z-index + fixfly-admin.js nt-address field & synced copies
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.ok(appJs.includes('solveVercelChallengeInBrowser') && appJs.includes('warmEdgeSessionSilently'), 'fixfly-app.js must auto-recover from Vercel 403 Security Checkpoint');
  assert.ok(appJs.includes('x-vercel-mitigated') && appJs.includes('payload.idempotencyKey = idemKey'), 'fixfly-app.js must detect Vercel edge mitigation and send idempotencyKey in body');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="custom-booking-modal"') && indexHtml.includes('backdrop-blur-sm z-[60]'), 'Book Now modal must sit above floating WhatsApp button');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);

  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminJs.includes('id="nt-address"') && adminJs.includes("const ntAddressVal = ((document.getElementById('nt-address') || {}).value || '').replace(/[\\r\\n]+/g, ' ').trim();") && adminJs.includes('serviceAddress: ntAddressVal'), 'Admin Add New Task modal must include and submit single-line Service Address');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);

  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);
});

test('41. Admin closed/completed task transfers immediately to Completed tab (fresh=1 + local mutation guard) and mobile/app Pull-to-Refresh works across Admin & User portals', async () => {
  // 1) Create a new task, complete it, and verify fresh=1 tasks_bundle reflects Completed status & counts immediately
  const created = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Close Transfer Tester',
      customerPhone: '9820776655',
      customerEmail: 'closetransfer@example.com',
      serviceAddress: 'Malad West, Mumbai',
      deviceCategory: 'Laptop',
      deviceModel: 'Dell Inspiron 15',
      issueSummary: 'SSD upgrade'
    }
  });
  assert.equal(created.status, 201);
  const bookingId = created.data.booking.id;

  const beforeBundle = await reqJson('/api/admin?view=tasks_bundle&fresh=1', {
    headers: { 'X-Fixfly-Admin': '1' }
  });
  assert.equal(beforeBundle.status, 200);
  const beforeRow = beforeBundle.data.bookings.find(b => b.id === bookingId);
  assert.ok(beforeRow && beforeRow.status === 'New', 'Newly created task must start in Pending/New');
  const beforeCompletedCount = Number(beforeBundle.data.counts.completed || 0);

  const compRes = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1' },
    body: {
      action: 'complete',
      bookingId,
      resolutionNote: 'NVMe SSD installed & verified',
      serviceCharge: 599,
      amountPaid: 599,
      serviceWarrantyCode: '90_days'
    }
  });
  assert.equal(compRes.status, 200);
  assert.equal(compRes.data.booking.status, 'Completed');

  const afterBundle = await reqJson('/api/admin?view=tasks_bundle&fresh=1', {
    headers: { 'X-Fixfly-Admin': '1' }
  });
  assert.equal(afterBundle.status, 200);
  const afterRow = afterBundle.data.bookings.find(b => b.id === bookingId);
  assert.ok(afterRow && afterRow.status === 'Completed', 'Completed task must immediately appear with status Completed in fresh=1 tasks_bundle');
  assert.equal(Number(afterBundle.data.counts.completed || 0), beforeCompletedCount + 1, 'Completed tab count must increment immediately');

  // 2) Verify api/admin.js & api/bookings.js support fresh=1 cache bypass
  const adminApiJs = fs.readFileSync(path.join(ROOT, 'api', 'admin.js'), 'utf8');
  assert.ok(adminApiJs.includes("q.fresh === '1'") && adminApiJs.includes("db.listCollection('bookings', null, listOpts)"), 'api/admin.js must pass { fresh: true } when fresh=1');
  const bookingsApiJs = fs.readFileSync(path.join(ROOT, 'api', 'bookings.js'), 'utf8');
  assert.ok(bookingsApiJs.includes("q.fresh === '1'") && bookingsApiJs.includes('fresh: true'), 'api/bookings.js must bypass warm cache when fresh=1');

  // 3) Verify fixfly-admin.js instant local transfer, stale-overwrite guard, no-store fetch, Pull-to-Refresh & zero setInterval
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminJs.includes("cache: 'no-store'"), 'Admin apiFetch must disable browser HTTP caching');
  assert.ok(adminJs.includes('function applyLocalBookingMutation(') && adminJs.includes('STATE.recentMutations'), 'fixfly-admin.js must apply instant local booking mutations and protect against stale container overwrites');
  assert.ok(adminJs.includes("STATE.taskFilter = 'completed';") && adminJs.includes("await switchOpsTab('tasks', { fresh: true });"), 'submitCompleteTask must move immediately to Completed tab and sync fresh=1');
  assert.ok(adminJs.includes('function initAdminPullToRefresh()') && adminJs.includes('admin-ptr-indicator') && adminJs.includes('refreshCurrentTab({ fresh: true, fromPull: true })'), 'Admin portal must include mobile/app pull-to-refresh');
  assert.ok(adminJs.includes('if (e.cancelable) e.preventDefault();') && adminJs.includes('{ passive: false }'), 'Admin JS pull-to-refresh must use passive:false + preventDefault to avoid Android WebView touchcancel');
  const adminIntervals = adminJs.match(/setInterval\(/g) || [];
  assert.equal(adminIntervals.length, 1, 'fixfly-admin.js must only use setInterval for ringtone pulse, never background API polling');
  assert.ok(adminJs.includes('STATE.ringInterval = setInterval('), 'Single setInterval in fixfly-admin.js must be STATE.ringInterval');

  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(adminHtml.includes('overscroll-behavior-y: none'), 'admin.html must prevent native WebView elastic overscroll clash with pull-to-refresh');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);

  const adminMainKt = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'), 'utf8');
  assert.ok(adminMainKt.includes('class AdminPullToRefreshHostLayout') && adminMainKt.includes('FixflyAdminNative') && adminMainKt.includes('admin_native_ptr_pill'), 'Admin APK must include native Android pull-to-refresh host and JS bridge');

  // 4) Verify User My Bookings Pull-to-Refresh + fresh=1 support + synced copies + zero setInterval
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  assert.ok(appJs.includes('function initUserPullToRefresh()') && appJs.includes('user-ptr-indicator') && appJs.includes('/api/bookings?scope=customer&fresh=1&_ts='), 'fixfly-app.js must include My Bookings pull-to-refresh with fresh=1 live reload');
  assert.equal(appJs.includes('setInterval('), false, 'fixfly-app.js must preserve zero background setInterval polling');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'fixfly-app.js'), 'utf8'), appJs);
});

test('42. Clean Admin Header (Burger + Transparent Logo + Wallet), Slide-out Drawer, Floating + FAB, and Direct One-Step Complete / Reschedule API & UI', async () => {
  // 1) Direct Complete in a single atomic request (no prior booking created)
  const directCompKey = 'dc-idem-' + Date.now();
  const directComp = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': directCompKey },
    body: {
      action: 'direct_complete',
      customerName: 'Rohan Direct Complete',
      customerPhone: '9820612345',
      customerEmail: 'rohan.direct@example.com',
      serviceAddress: 'Shop 12, Link Road, Goregaon West, Mumbai',
      deviceCategory: 'Laptop',
      deviceModel: 'MacBook Pro M1',
      issueSummary: 'Battery swollen & keyboard repair',
      engineerName: 'Amit Verma',
      resolutionNote: 'Replaced OEM battery and cleaned thermal fan.',
      serviceCharge: 600,
      discount: 100,
      serviceWarrantyCode: '90_days',
      paymentMethod: 'UPI',
      amountPaid: 3000,
      markPaidInFull: true,
      spares: [
        { partName: 'OEM MacBook Battery', quantity: 1, unitPrice: 2500, warrantyCode: '180_days' }
      ]
    }
  });
  assert.equal(directComp.status, 201, 'direct_complete must return 201');
  assert.equal(directComp.data.ok, true);
  assert.equal(directComp.data.booking.status, 'Completed', 'Direct complete booking must immediately have status Completed');
  assert.equal(directComp.data.booking.serviceAddress, 'Shop 12, Link Road, Goregaon West, Mumbai');
  assert.equal(directComp.data.booking.resolutionNote, 'Replaced OEM battery and cleaned thermal fan.');
  assert.ok(directComp.data.invoice && directComp.data.invoice.invoiceNumber, 'direct_complete must generate a Non-GST PDF invoice');
  assert.equal(directComp.data.invoice.grandTotal, 3000, 'Invoice total must be spares (2500) + service (600) - discount (100) = 3000');
  assert.equal(directComp.data.invoice.paymentStatus, 'Paid');
  assert.equal((directComp.data.booking.items || []).length, 1, 'direct_complete must save spare part item on booking');
  assert.equal(directComp.data.booking.items[0].partName, 'OEM MacBook Battery');
  assert.equal(directComp.data.booking.items[0].warrantyCode, '180_days');
  assert.equal(directComp.data.booking.items[0].warrantyLabel, '180 days');
  assert.ok(directComp.data.booking.items[0].warrantyExpiry, 'direct_complete spare item must have warrantyExpiry');
  assert.equal((directComp.data.invoice.items || []).length, 1, 'direct_complete invoice must snapshot spare part items');
  assert.equal(directComp.data.invoice.items[0].partName, 'OEM MacBook Battery');
  assert.equal(directComp.data.invoice.items[0].warrantyLabel, '180 days');
  assert.equal(directComp.data.invoice.serviceWarrantyCode, '90_days');
  assert.equal(directComp.data.invoice.serviceWarrantyLabel, '90 days');

  // Verify idempotency replay does not duplicate booking or invoice
  const directCompReplay = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': directCompKey },
    body: {
      action: 'direct_complete',
      customerName: 'Rohan Direct Complete',
      customerPhone: '9820612345'
    }
  });
  assert.equal(directCompReplay.status, 201);
  assert.equal(directCompReplay.data.idempotentReplay, true);
  assert.equal(directCompReplay.data.booking.id, directComp.data.booking.id);

  // Verify legacy Admin UI payload (items + unitCost + serviceCharge=0 + serviceWarrantyCode=30_days) also preserves spares & warranties in PDF
  const legacyComp = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': 'dc-legacy-' + Date.now() },
    body: {
      action: 'direct_complete',
      customerName: 'Kiran Spare Warranty',
      customerPhone: '9820611122',
      serviceAddress: 'Andheri East, Mumbai',
      deviceCategory: 'Laptop',
      resolutionNote: 'Installed 512GB NVMe SSD and verified boot.',
      serviceCharge: 0,
      discount: 0,
      serviceWarrantyCode: '30_days',
      paymentMethod: 'UPI',
      items: [
        { partName: '512GB NVMe SSD Crucial', quantity: 2, unitCost: 2200, warrantyCode: '1_year' }
      ]
    }
  });
  assert.equal(legacyComp.status, 201);
  assert.equal(legacyComp.data.invoice.sparesTotal, 4400, 'Legacy items + unitCost payload must compute sparesTotal (2 * 2200)');
  assert.equal(legacyComp.data.invoice.grandTotal, 4400);
  assert.equal(legacyComp.data.invoice.items[0].partName, '512GB NVMe SSD Crucial');
  assert.equal(legacyComp.data.invoice.items[0].quantity, 2);
  assert.equal(legacyComp.data.invoice.items[0].unitPrice, 2200);
  assert.equal(legacyComp.data.invoice.items[0].lineTotal, 4400);
  assert.equal(legacyComp.data.invoice.items[0].warrantyLabel, '1 year');

  // Verify generated invoice PDF includes both spare part details & warranty AND 30-day service warranty even with Rs. 0 service charge
  const { generateStandardInvoicePdfBuffer } = require('../api/_lib/pdf');
  const testPdfBuf = await generateStandardInvoicePdfBuffer({
    invoice: legacyComp.data.invoice,
    booking: legacyComp.data.booking,
    items: [],
    settings: {}
  });
  const testPdfStr = testPdfBuf.toString('latin1');
  assert.ok(testPdfStr.includes('512GB NVMe SSD Crucial'), 'Invoice PDF must include spare part name (via invoice.items fallback)');
  assert.ok(testPdfStr.includes('1 year'), 'Invoice PDF must include spare part warranty label');
  assert.ok(testPdfStr.includes('30 days'), 'Invoice PDF must include service warranty even when serviceCharge is 0');

  // Verify Admin JS Direct Complete submits spares + unitPrice + quantity + warrantyCode
  const adminJsCheck = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const qdFnStart = adminJsCheck.indexOf('async function submitQuickDirectAction');
  const qdFnEnd = adminJsCheck.indexOf('// ==================== 5. MORE HUB', qdFnStart);
  const qdFnBody = adminJsCheck.slice(qdFnStart, qdFnEnd);
  assert.ok(qdFnBody.includes("action: 'direct_complete'") && qdFnBody.includes('\n        spares,') && qdFnBody.includes('unitPrice:') && qdFnBody.includes('quantity:') && qdFnBody.includes('warrantyCode:'), 'submitQuickDirectAction must send spares with quantity, unitPrice, and warrantyCode');
  assert.ok(qdFnBody.includes('markPaidInFull: true'), 'submitQuickDirectAction must mark direct invoice paid in full');

  // 2) Direct Reschedule in a single atomic request (no prior booking created)
  const directReschedKey = 'dr-idem-' + Date.now();
  const directResched = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': directReschedKey },
    body: {
      action: 'direct_reschedule',
      customerName: 'Neha Direct Reschedule',
      customerPhone: '9820698765',
      customerEmail: 'neha.resched@example.com',
      serviceAddress: 'Bandra Kurla Complex, Mumbai',
      deviceCategory: 'Desktop / PC',
      deviceModel: 'Custom Workstation',
      issueSummary: 'PSU replacement needed',
      engineerName: 'Naresh Rao',
      reason: 'Customer requested next day morning visit after part delivery',
      newDate: '2026-12-28',
      newTime: '10:00 AM - 01:00 PM',
      images: [
        { fileName: 'psu_check.jpg', url: 'https://res.cloudinary.com/demo/image/upload/v1/fixfly/psu_check.jpg' }
      ]
    }
  });
  assert.equal(directResched.status, 201, 'direct_reschedule must return 201');
  assert.equal(directResched.data.ok, true);
  assert.equal(directResched.data.booking.status, 'Rescheduled', 'Direct reschedule booking must immediately have status Rescheduled');
  assert.equal(directResched.data.booking.rescheduleReason, 'Customer requested next day morning visit after part delivery');
  assert.equal(directResched.data.booking.preferredDate, '2026-12-28');
  assert.equal(directResched.data.booking.preferredTime, '10:00 AM - 01:00 PM');
  assert.equal(directResched.data.booking.serviceAddress, 'Bandra Kurla Complex, Mumbai');
  assert.equal((directResched.data.booking.rescheduleImages || []).length, 1);

  // Verify idempotency replay for direct_reschedule
  const directReschedReplay = await reqJson('/api/bookings', {
    method: 'POST',
    headers: { 'X-Fixfly-Admin': '1', 'X-Idempotency-Key': directReschedKey },
    body: {
      action: 'direct_reschedule',
      customerName: 'Neha Direct Reschedule',
      customerPhone: '9820698765',
      reason: 'Customer requested next day morning visit after part delivery',
      newDate: '2026-12-28',
      newTime: '10:00 AM - 01:00 PM'
    }
  });
  assert.equal(directReschedReplay.status, 201);
  assert.equal(directReschedReplay.data.idempotentReplay, true);
  assert.equal(directReschedReplay.data.booking.id, directResched.data.booking.id);

  // Verify both direct records appear immediately in fresh=1 tasks_bundle under their proper statuses
  const freshBundle = await reqJson('/api/admin?view=tasks_bundle&fresh=1', {
    headers: { 'X-Fixfly-Admin': '1' }
  });
  assert.equal(freshBundle.status, 200);
  assert.ok(freshBundle.data.bookings.some(b => b.id === directComp.data.booking.id && b.status === 'Completed'), 'Direct completed task must appear in Completed');
  assert.ok(freshBundle.data.bookings.some(b => b.id === directResched.data.booking.id && b.status === 'Rescheduled'), 'Direct rescheduled task must appear in Rescheduled');

  // 3) Static UI & synced asset verification for clean Header, Burger Drawer, Floating + FAB & Bottom-Right Direct Tab
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const headerBlock = (adminHtml.match(/<header[\s\S]*?<\/header>/) || [''])[0];
  assert.ok(headerBlock.includes('id="admin-burger-btn"'), 'Header must have left Burger Menu button');
  assert.ok(headerBlock.includes('<svg') && headerBlock.includes('Fix') && headerBlock.includes('Fly'), 'Header must include transparent inline SVG FixFly logo without background box');
  assert.ok(headerBlock.includes('id="admin-header-earning-btn"') && headerBlock.includes('Wallet'), 'Header must include Earning Wallet button');
  assert.equal(headerBlock.includes('id="admin-header-add-btn"'), false, 'Header must NOT have + Add Task button');
  assert.equal(headerBlock.includes('id="admin-alerts-btn"'), false, 'Header must NOT have Notification Bell icon');
  assert.equal(headerBlock.includes('Fixfly Admin'), false, 'Header must NOT display Fixfly Admin text');
  assert.equal(headerBlock.includes('>Site<'), false, 'Header must NOT display User Site link');

  assert.ok(adminHtml.includes('id="admin-mobile-drawer"') && adminHtml.includes('id="admin-drawer-content"'), 'admin.html must include slide-out Burger Menu Drawer');
  assert.ok(adminHtml.includes('id="admin-fab-add-task"'), 'admin.html must include floating round + Add Task FAB');
  const bottomNavBlock = (adminHtml.match(/<nav id="admin-bottom-nav"[\s\S]*?<\/nav>/) || [''])[0];
  assert.equal(bottomNavBlock.includes('data-anav="more"'), false, 'Bottom nav must remove More tab');
  assert.ok(bottomNavBlock.includes('data-anav="quick"') && bottomNavBlock.includes('Direct'), 'Bottom nav last tab must be Direct (data-anav="quick")');

  assert.ok(adminJs.includes('function renderQuickDirectTab(') && adminJs.includes('async function submitQuickDirectAction(') && adminJs.includes('function openMobileDrawer()'), 'fixfly-admin.js must implement Direct tab and Burger Drawer');
  assert.equal(adminJs.includes("switchOpsTab('more')"), false, 'fixfly-admin.js must not route subview back buttons to removed More tab');

  // Verify exact parity across root, Vercel public/, and standalone Admin APK WebView assets
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
});

test('43. Permanent Admin 403 Vercel Challenge Auto-Recovery, Sanitized Admin APK WebView User-Agent & Body Idempotency Keys', async () => {
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminMainKt = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'), 'utf8');

  // 1) Admin JS auto-detects and solves Vercel 403/429 edge challenges for GET & POST/PATCH/DELETE via /api/health?ping=1 iframe
  assert.ok(adminJs.includes('function solveVercelChallengeInBrowser()'), 'fixfly-admin.js must include solveVercelChallengeInBrowser');
  assert.ok(adminJs.includes("resp.headers.get('x-vercel-mitigated')") && adminJs.includes('isEdgeChallenge'), 'fixfly-admin.js apiFetch must detect Vercel 403/429 edge challenges');
  assert.ok(adminJs.includes('/api/health?ping=1&_vc='), 'fixfly-admin.js challenge solver must use zero-read /api/health?ping=1');
  assert.ok(adminJs.includes('FixflyAdminNative.flushCookies'), 'fixfly-admin.js must flush Android cookies after solving challenge');
  assert.ok(adminJs.includes("if (m !== 'GET' && m !== 'HEAD')") && adminJs.includes("base['Content-Type'] = 'application/json'"), 'GET requests must not attach unnecessary Content-Type JSON header');
  assert.equal(adminJs.includes("'X-Idempotency-Key'"), false, 'fixfly-admin.js should pass idempotencyKey in JSON body instead of custom X-Idempotency-Key header');

  // 2) Admin APK WebView strips "; wv" and "Version/x.x" from User-Agent (preventing Vercel Bot Protection 403) and exposes flushCookies()
  assert.ok(adminMainKt.includes('replace("; wv", "")') && adminMainKt.includes('Version/[0-9.]+'), 'AdminMainActivity.kt must sanitize WebView User-Agent to prevent Vercel 403 challenges');
  assert.ok(adminMainKt.includes('fun flushCookies()') && adminMainKt.includes('CookieManager.getInstance().flush()'), 'AdminMainActivity.kt must expose flushCookies() JS interface');

  // 3) Verify cache-buster & byte-for-byte parity across root, public/, and Admin APK assets
  assert.match(adminHtml, /\/fixfly-admin\.js\?v=20\d{6}[a-z0-9]*/, 'admin.html must cache-bust fixfly-admin.js');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);

  // 4) Zero background polling preserved
  const adminIntervals = adminJs.match(/setInterval\(/g) || [];
  assert.equal(adminIntervals.length, 1, 'fixfly-admin.js must keep strictly 1 setInterval (ringtone pulse only)');
});

test('44. Admin Portal Desktop PC Software PWA (Manifest, Real 192/512 PNG Icons, Network-First SW, One-Click Install UI & Synced Assets)', async () => {
  const manifestRaw = fs.readFileSync(path.join(ROOT, 'admin-manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.start_url, '/admin?source=pwa');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.name && manifest.short_name, 'Manifest must define name and short_name');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.some(i => i.sizes === '192x192' && i.src === '/admin-icon-192.png'), 'Manifest must include 192x192 PNG icon');
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.src === '/admin-icon-512.png'), 'Manifest must include 512x512 PNG icon');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin-manifest.json'), 'utf8'), manifestRaw, 'public/admin-manifest.json must match root');

  // Verify real PNG binary icons exist in root and public/
  for (const rel of ['admin-icon-192.png', 'admin-icon-512.png', 'public/admin-icon-192.png', 'public/admin-icon-512.png']) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.ok(buf.length > 500 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47, `${rel} must be a valid PNG file`);
  }

  // Verify admin-sw.js has fetch listener for PWA installability and strictly bypasses /api/
  const swJs = fs.readFileSync(path.join(ROOT, 'admin-sw.js'), 'utf8');
  assert.ok(swJs.includes("self.addEventListener('fetch'") && swJs.includes("url.pathname.startsWith('/api/')"), 'admin-sw.js must register fetch handler and never cache /api/*');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin-sw.js'), 'utf8'), swJs, 'public/admin-sw.js must match root');

  // Verify vercel.json sets manifest content-type header
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.ok((vercelCfg.headers || []).some(h => h.source === '/admin-manifest.json'), 'vercel.json must configure /admin-manifest.json header');

  // Verify admin.html & fixfly-admin.js wire manifest, early beforeinstallprompt capture, SW registration, and Desktop Install PC Software UI
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminHtml.includes('<link rel="manifest" href="/admin-manifest.json">'), 'admin.html must link /admin-manifest.json');
  assert.ok(adminHtml.includes('__FIXFLY_DEFERRED_PWA_PROMPT') && adminHtml.includes("addEventListener('beforeinstallprompt'"), 'admin.html must capture beforeinstallprompt early in head');
  assert.ok(adminHtml.includes('id="admin-header-pwa-btn"') && adminHtml.includes('FixflyAdmin.triggerPwaInstall()'), 'admin.html must include desktop-only Install PC App button');
  assert.ok(adminJs.includes('registerAdminServiceWorker();') && adminJs.includes('initAdminPwaInstall();'), 'bootAdminApp must register SW and initialize PWA installer');
  assert.ok(adminJs.includes('function buildDesktopSidebarPwaCardHtml()') && adminJs.includes('async function triggerPwaInstall()') && adminJs.includes('function openPwaInstallGuideModal()'), 'fixfly-admin.js must implement sidebar/header/drawer/settings PC Software install flow');
  assert.ok(adminJs.includes('function isNativeAndroidApk()'), 'PWA install UI must auto-hide inside native Android Admin APK');
});

test('45. Vendor 4-Digit Numeric PIN Login, Continuous Ring Until Task Accepted, Automatic Engineer Assignment Email + View Task Button & Admin WhatsApp Share Popup', async () => {
  const http = require('http');
  const sentEmails = [];
  const mockResendServer = http.createServer((req, res) => {
    let rawBody = '';
    req.on('data', chunk => { rawBody += chunk; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(rawBody || '{}'); } catch (_) {}
      sentEmails.push({
        authHeader: req.headers['authorization'] || '',
        payload: parsed
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: `resend_eng_${sentEmails.length}` }));
    });
  });

  await new Promise(resolve => mockResendServer.listen(0, '127.0.0.1', resolve));
  const resendAddr = mockResendServer.address();
  const prevResendEndpoint = process.env.RESEND_API_ENDPOINT_OVERRIDE;
  const prevResendKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_ENDPOINT_OVERRIDE = `http://127.0.0.1:${resendAddr.port}/emails`;
  process.env.RESEND_API_KEY = 're_test_engineer_assign_key';

  try {
    // 1) Admin save_engineer must reject non-numeric / non-4-digit PINs and accept strict 4-digit numeric PIN + email
    const badShortPin = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: { action: 'save_engineer', name: 'Bad Pin', phone: '9855112233', password: '123', email: 'eng45@example.com' }
    });
    assert.equal(badShortPin.status, 400, '3-digit PIN must be rejected');

    const badAlphaPin = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: { action: 'save_engineer', name: 'Alpha Pin', phone: '9855112233', password: '12a4', email: 'eng45@example.com' }
    });
    assert.equal(badAlphaPin.status, 400, 'Alphanumeric PIN must be rejected');

    const engPhone = '9855667788';
    const engPin = '4589';
    const engEmail = 'sandeep.engineer@example.com';
    const engRes = await reqJson('/api/admin', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'save_engineer',
        name: 'Sandeep Chauhan',
        phone: engPhone,
        password: engPin,
        email: engEmail,
        city: 'Mumbai',
        specialty: 'MacBook Logic Board',
        active: true
      }
    });
    assert.equal(engRes.status, 200, JSON.stringify(engRes.data));
    assert.equal(engRes.data.engineer.email, engEmail);
    assert.equal(engRes.data.engineer.loginId, engPhone);
    const eng = engRes.data.engineer;

    // 2) Vendor login enforces strict 4-digit numeric PIN
    const rejectNonNumericLogin = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'login', loginId: engPhone, pin: '45a9' }
    });
    assert.equal(rejectNonNumericLogin.status, 400, 'Login with non-numeric PIN must fail with 400');

    const wrongPinLogin = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'login', loginId: engPhone, pin: '0000' }
    });
    assert.equal(wrongPinLogin.status, 401, 'Wrong 4-digit PIN must return 401');

    const okPinLogin = await reqJson('/api/vendor', {
      method: 'POST',
      body: { action: 'login', loginId: engPhone, pin: engPin }
    });
    assert.equal(okPinLogin.status, 200, JSON.stringify(okPinLogin.data));
    assert.equal(okPinLogin.data.engineer.email, engEmail);
    const vToken = okPinLogin.data.token;

    // 3) Admin creates task & assigns engineer -> fires HTML email with "View Task" button, returns engineerNotification + whatsappUrl, and starts continuous ring queue
    const createRes = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'create',
        source: 'admin_manual',
        customerName: 'Pooja Malhotra',
        customerPhone: '9820123456',
        customerEmail: 'pooja.private@example.com',
        serviceAddress: 'Powai Hiranandani, Mumbai',
        deviceCategory: 'Laptop',
        deviceModel: 'MacBook Air M2',
        issueSummary: 'Liquid spill no power',
        preferredDate: '2026-12-30',
        preferredTime: '02:00 PM - 04:00 PM',
        assignedEngineerId: eng.id,
        adminAssignmentNote: 'Carry ultrasonic board cleaner'
      }
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
    const task = createRes.data.booking;
    const engNotif = createRes.data.engineerNotification;
    assert.ok(engNotif, 'Assigning engineer on create must return engineerNotification payload');
    assert.equal(engNotif.engineerEmail, engEmail);
    assert.equal(engNotif.emailStatus, 'sent', `Expected emailStatus sent, got ${JSON.stringify(engNotif)}`);
    assert.ok(engNotif.viewTaskUrl.includes(`/v/${encodeURIComponent(task.bookingCode)}`), `viewTaskUrl must use passwordless /v/{bookingCode} direct link, got ${engNotif.viewTaskUrl}`);
    assert.ok(engNotif.whatsappUrl.startsWith('https://wa.me/919855667788?text='), 'whatsappUrl must target engineer 91-prefixed WhatsApp with full details');
    assert.ok(engNotif.whatsappText.includes(task.bookingCode) && engNotif.whatsappText.includes('Pooja Malhotra') && engNotif.whatsappText.includes(engNotif.viewTaskUrl));

    const engEmailsForCreate = sentEmails.filter(e => Array.isArray(e.payload.to) && e.payload.to.includes(engEmail));
    assert.equal(engEmailsForCreate.length, 1, 'Automatic email must be dispatched to engineer email');
    const mailHtml = engEmailsForCreate[0].payload.html;
    assert.ok(mailHtml.includes(task.bookingCode) && mailHtml.includes('MacBook Air M2') && mailHtml.includes('Liquid spill no power'), 'Assignment email HTML must include full task details');
    assert.ok(mailHtml.includes('View Task') && mailHtml.includes(engNotif.viewTaskUrl), 'Assignment email HTML must include View Task CTA button linking to task');

    // 4) Continuous Ring Queue stays active (ringPending === true, pendingAcceptCount === 1) across ping & dashboard until accept_task is called
    const pingBeforeAccept = await reqJson('/api/vendor?view=ping', { token: vToken });
    assert.equal(pingBeforeAccept.status, 200);
    assert.equal(pingBeforeAccept.data.signal.ringPending, true, 'ringPending must be true until vendor accepts');
    assert.equal(pingBeforeAccept.data.signal.pendingAcceptCount, 1);
    assert.equal(pingBeforeAccept.data.signal.latestTaskId, task.id);

    const dashBeforeAccept = await reqJson('/api/vendor?view=dashboard', { token: vToken });
    assert.equal(dashBeforeAccept.status, 200);
    assert.equal(dashBeforeAccept.data.pendingAcceptCount, 1);
    assert.equal(dashBeforeAccept.data.pendingAcceptTasks.length, 1);
    assert.equal(dashBeforeAccept.data.pendingAcceptTasks[0].taskId, task.id);
    assert.equal('customerPhone' in dashBeforeAccept.data.pendingAcceptTasks[0], false, 'Pending ring queue must NOT leak customerPhone');
    assert.equal('customerEmail' in dashBeforeAccept.data.pendingAcceptTasks[0], false, 'Pending ring queue must NOT leak customerEmail');

    // 5) Vendor taps Accept Task -> clears ringPending & records vendorAcceptedAt + Confirmed status
    const acceptRes = await reqJson('/api/vendor', {
      method: 'POST',
      token: vToken,
      body: { action: 'accept_task', bookingId: task.id }
    });
    assert.equal(acceptRes.status, 200, JSON.stringify(acceptRes.data));
    assert.equal(acceptRes.data.ok, true);
    assert.equal(acceptRes.data.ringPending, false);
    assert.equal(acceptRes.data.pendingAcceptCount, 0);
    assert.equal(acceptRes.data.task.status, 'Confirmed');
    assert.ok(acceptRes.data.task.vendorAcceptedAt, 'vendorAcceptedAt must be set');
    assert.equal(acceptRes.data.task.needsAcceptance, false);

    const pingAfterAccept = await reqJson('/api/vendor?view=ping', { token: vToken });
    assert.equal(pingAfterAccept.status, 200);
    assert.equal(pingAfterAccept.data.signal.ringPending, false, 'ringPending must clear to false after vendor accepts');
    assert.equal(pingAfterAccept.data.signal.pendingAcceptCount, 0);

    // 6) Verify quick assign / update_status on an unassigned task also triggers Email + WhatsApp popup data + re-arms ringPending
    const b2Res = await reqJson('/api/bookings', {
      method: 'POST',
      token: adminToken,
      body: {
        action: 'create',
        source: 'admin_manual',
        customerName: 'Sameer Joshi',
        customerPhone: '9820654321',
        deviceCategory: 'Laptop',
        deviceModel: 'Dell XPS 13',
        issueSummary: 'Keyboard keys stuck'
      }
    });
    const b2 = b2Res.data.booking;
    const assignB2 = await reqJson('/api/bookings', {
      method: 'PATCH',
      token: adminToken,
      body: { action: 'update_status', bookingId: b2.id, assignedEngineerId: eng.id }
    });
    assert.equal(assignB2.status, 200, JSON.stringify(assignB2.data));
    assert.ok(assignB2.data.engineerNotification && assignB2.data.engineerNotification.emailStatus === 'sent', 'update_status assignment must auto-send engineer email');
    const pingReArmed = await reqJson('/api/vendor?view=ping', { token: vToken });
    assert.equal(pingReArmed.data.signal.ringPending, true, 'New assignment must immediately re-arm ringPending');
    assert.equal(pingReArmed.data.signal.pendingAcceptCount, 1);

    // Completing b2 directly clears it from ringPending
    await reqJson('/api/vendor', {
      method: 'POST',
      token: vToken,
      body: { action: 'complete', bookingId: b2.id, serviceCharge: 800, sparePartsCharge: 0, resolutionNote: 'Cleaned keyboard' }
    });
    const pingAfterComp = await reqJson('/api/vendor?view=ping', { token: vToken });
    assert.equal(pingAfterComp.data.signal.ringPending, false, 'Completing task must clear ringPending');

    // 7) Static & synced verification across Web & Android APK files
    const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
    const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
    const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
    const ringKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorRingManager.kt'), 'utf8');
    const serviceKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorAlertMonitorService.kt'), 'utf8');
    const mainKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'), 'utf8');

    assert.ok(adminJs.includes('id="eng-email"') && adminJs.includes('id="engineer-assigned-popup"') && adminJs.includes('id="eng-assign-whatsapp-btn"') && adminJs.includes('function openEngineerAssignedPopup('), 'Admin JS must include Engineer email input, Email has been sent popup, and WhatsApp send button');
    assert.ok(vendorHtml.includes('vl-pin-box') && vendorJs.includes('function acceptAssignedTask(') && vendorJs.includes('id="vr-banner-accept"'), 'Vendor web portal must render 4-digit PIN boxes and Accept Task ring stop controls');
    assert.ok(ringKt.includes('MAX_RING_DURATION_MS = 15_000L') && ringKt.includes('onAutoStop') && serviceKt.includes('ACTION_ACCEPT_TASK') && mainKt.includes('fun onTaskAccepted('), 'Vendor Android APK must cap ringtone at 15 seconds with auto-stop and native Accept Task action');

    assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
    assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
    assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8'), vendorJs);
    assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8'), vendorHtml);
  } finally {
    if (prevResendEndpoint === undefined) delete process.env.RESEND_API_ENDPOINT_OVERRIDE;
    else process.env.RESEND_API_ENDPOINT_OVERRIDE = prevResendEndpoint;
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    await new Promise(resolve => mockResendServer.close(resolve));
  }
});

test('46) Vendor 403 edge-challenge auto-recovery, all-page pull-to-refresh, & silent background task polling without persistent notification', async () => {
  const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
  const publicVendorJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8');
  const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
  const publicVendorHtml = fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'), 'utf8');
  const apiKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'data', 'VendorApiClient.kt'), 'utf8');
  const transportKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'data', 'VendorWebTransport.kt'), 'utf8');
  const pollKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorPollReceiver.kt'), 'utf8');
  const serviceKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorAlertMonitorService.kt'), 'utf8');
  const manifestXml = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');

  // 1) Web portal: challenge solver, friendly message (not "Refreshing secure connection"), all-page PTR, & byte-synced assets
  assert.ok(vendorJs.includes('function solveVercelChallengeInBrowser(') && vendorJs.includes('function warmEdgeSessionSilently('), 'fixfly-vendor.js must warm edge session & solve Vercel challenges silently');
  assert.ok(!vendorJs.includes('Refreshing secure connection'), 'fixfly-vendor.js must not display raw "Refreshing secure connection" error');
  assert.ok(vendorJs.includes('function initVendorPullToRefresh(') && vendorJs.includes('refreshCurrentView('), 'fixfly-vendor.js must support pull-to-refresh on all views');
  assert.ok(vendorJs.includes('isNativePullToRefreshAvailable') && vendorJs.includes('setPullBlocked('), 'fixfly-vendor.js must coordinate pull-to-refresh & modal blocking with native bridge');
  assert.equal(publicVendorJs, vendorJs, 'public/fixfly-vendor.js must stay byte-identical to fixfly-vendor.js');
  assert.equal(publicVendorHtml, vendorHtml, 'public/vendor.html must stay byte-identical to vendor.html');

  // 2) Android WebView & OkHttp UA sanitization (strips '; wv' and 'Version/...') + native pull-to-refresh host
  assert.ok(mainKt.includes('replace("; wv", "")') && mainKt.includes('Version/[0-9.]+'), 'VendorMainActivity WebView must strip ; wv & Version/... UA tokens');
  assert.ok(apiKt.includes('replace("; wv", "")') && transportKt.includes('replace("; wv", "")'), 'VendorApiClient and VendorWebTransport must strip ; wv UA token');
  assert.ok(mainKt.includes('class VendorPullToRefreshHostLayout(') && mainKt.includes('fun isNativePullToRefreshAvailable(): Boolean = true') && mainKt.includes('fun flushCookies()'), 'VendorMainActivity must wrap WebView in VendorPullToRefreshHostLayout and expose PTR/cookie bridge');

  // 3) Silent background polling via VendorPollReceiver; no permanent idle notification in VendorAlertMonitorService
  assert.ok(pollKt.includes('setAndAllowWhileIdle') && pollKt.includes('VendorAlertMonitorService.startAlertRing'), 'VendorPollReceiver must schedule silent background pings and ring only when task arrives');
  assert.ok(manifestXml.includes('android:name=".alert.VendorPollReceiver"'), 'Vendor AndroidManifest.xml must register VendorPollReceiver');
  assert.ok(serviceKt.includes('cancelLegacyIdleNotification') && serviceKt.includes('VendorPollReceiver.scheduleImmediate') && serviceKt.includes('ACTION_START_RING'), 'VendorAlertMonitorService must stay silent when idle and promote foreground notification only while ringing');
  assert.ok(mainKt.includes('stopActiveRingService('), 'VendorMainActivity must stop active ring foreground service once task is accepted/silenced');
});

test('47) Vercel Node.js 22 server.js default export is a request handler function, guards listen() with !process.env.VERCEL, handles /api/router, and safely parses Firebase env variants', () => {
  const serverMod = require('../server');
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');

  assert.equal(typeof serverMod, 'function', 'server.js default export must be a function for Vercel runtime');
  assert.ok(serverMod.server && typeof serverMod.server.listen === 'function', 'server.js must also expose .server http.Server instance for local/test usage');
  assert.ok(serverSrc.includes("'/api/router': require('./api/router')"), 'server.js must route /api/router when invoked via vercel.json rewrites');
  assert.ok(serverSrc.includes('require.main === module && !process.env.VERCEL'), 'server.js must guard server.listen() with !process.env.VERCEL');
  assert.ok(dbSrc.includes('parseServiceAccountFromEnv') && dbSrc.includes("replace(/\\\\n/g, '\\n')") && dbSrc.includes('FIREBASE_DATABASE_ID'), 'api/_lib/db.js must safely parse FIREBASE_SERVICE_ACCOUNT_JSON and FIREBASE_DATABASE_ID');
});

test('48) Firestore 5 NOT_FOUND auto-recovery switches databaseId safely, sanitizes FIREBASE_DATABASE_ID, and syncs Admin JS banner mapping', () => {
  const dbSrc = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const pubAdminJs = fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8');
  const apkAdminJs = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8');

  assert.ok(dbSrc.includes('function sanitizeDatabaseId(') && dbSrc.includes('function isDatabaseNotFoundError('), 'db.js must sanitize database ID and detect gRPC 5 NOT_FOUND');
  assert.ok(dbSrc.includes('async function runWithDbFallback(') && dbSrc.includes('function advanceFirestoreDatabase('), 'db.js must auto-switch databaseId on 5 NOT_FOUND with concurrency protection');
  assert.ok(adminJs.includes('Firebase database ID mismatch (FIREBASE_DATABASE_ID)'), 'fixfly-admin.js must translate raw 5 NOT_FOUND into an actionable message');
  assert.equal(pubAdminJs, adminJs, 'public/fixfly-admin.js must stay byte-identical to fixfly-admin.js');
  assert.equal(apkAdminJs, adminJs, 'admin-app assets fixfly-admin.js must stay byte-identical to fixfly-admin.js');
});

test('49) Passwordless vendor /v/:code direct link, Install App popup (no PWA wording), mandatory one-line address everywhere, and widespread real booking buttons', async () => {
  const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
  const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
  const vendorManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-manifest.json'), 'utf8'));
  const vendorSw = fs.readFileSync(path.join(ROOT, 'vendor-sw.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  const vendorManifestXml = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const vendorMainKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'), 'utf8');

  // 1) Passwordless vendor direct link auth + routing + PII isolation
  assert.ok(vercelJson.includes('"/v/:code"') && vercelJson.includes('vendor-track'), 'vercel.json must rewrite /v/:code to vendor-track');
  assert.ok(vendorManifestXml.includes('android:pathPrefix="/v/"') && vendorManifestXml.includes('android:autoVerify="true"'), 'Vendor APK must register verified App Links for /v/');
  assert.ok(vendorMainKt.includes('validDeepLinkUrl') && vendorMainKt.includes('deepLinkUrl'), 'VendorMainActivity must load incoming /v/ deep links directly');

  const engRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_engineer',
      name: 'Direct Link Eng',
      phone: '9876123400',
      password: '4321',
      city: 'Mumbai',
      email: 'direct.eng@fixfly.test',
      active: true
    }
  });
  assert.equal(engRes.status, 200, JSON.stringify(engRes.data));
  const eng = engRes.data.engineer;

  // Unassigned booking MUST be rejected for /v/:code
  const unassignedRes = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Unassigned Test',
      serviceAddress: 'Andheri West, Mumbai',
      deviceModel: 'HP 15'
    }
  });
  assert.equal(unassignedRes.status, 201);
  const unassignedCode = unassignedRes.data.booking.bookingCode;
  await assert.rejects(() => require('../api/_lib/auth').redeemVendorAccessLink(unassignedCode), /No engineer/i);

  // Assigned booking redeems cleanly with zero login and redirects with cookie + vtok
  const assignedRes = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Direct View Customer',
      customerPhone: '9811223344',
      customerEmail: 'secret.customer@example.com',
      serviceAddress: 'Bandra Kurla Complex, Mumbai',
      deviceCategory: 'Laptop',
      deviceModel: 'Dell Latitude',
      assignedEngineerId: eng.id
    }
  });
  assert.equal(assignedRes.status, 201);
  const assignedTask = assignedRes.data.booking;
  const redirectRes = await fetch(`${baseUrl}/v/${encodeURIComponent(assignedTask.bookingCode)}`, { redirect: 'manual' });
  assert.equal(redirectRes.status, 302, 'GET /v/:code must 302 redirect');
  const loc = redirectRes.headers.get('location') || '';
  assert.ok(loc.startsWith('/vendor?task=') && loc.includes('&vtok=') && loc.includes('&direct=1'), `Unexpected redirect location: ${loc}`);
  const setCookie = redirectRes.headers.get('set-cookie') || '';
  assert.ok(setCookie.includes('fixfly_vendor_session='), 'GET /v/:code must set vendor session cookie');

  // Verify the issued vtok opens the assigned booking with ZERO customer PII leaked
  const vtok = new URL('https://fixfly.in' + loc).searchParams.get('vtok');
  const taskView = await reqJson(`/api/vendor?view=task&bookingId=${encodeURIComponent(assignedTask.id)}`, { token: vtok });
  assert.equal(taskView.status, 200, JSON.stringify(taskView.data));
  assert.equal(taskView.data.task.id, assignedTask.id);
  assert.equal('customerPhone' in taskView.data.task, false, 'Vendor direct task must NOT leak customerPhone');
  assert.equal('customerEmail' in taskView.data.task, false, 'Vendor direct task must NOT leak customerEmail');

  // 2) Install App popup with ZERO "PWA" wording + manifest/SW
  assert.equal(vendorManifest.display, 'standalone');
  assert.equal(vendorManifest.scope, '/');
  assert.ok(vendorHtml.includes('/vendor-manifest.json'));
  assert.ok(vendorJs.includes('Install Fixfly Vendor App') && vendorJs.includes('Install App') && vendorJs.includes('registerVendorAppWorker'));
  assert.ok(!/\bpwa\b|progressive web app/i.test(vendorJs), 'fixfly-vendor.js must NOT mention PWA');
  assert.ok(!/\bpwa\b|progressive web app/i.test(vendorHtml), 'vendor.html must NOT mention PWA');
  assert.ok(vendorSw.includes("url.pathname.startsWith('/v/')"), 'vendor-sw.js must never cache /v/ redirects');

  // 3) Mandatory single-line address fields everywhere
  assert.ok(adminJs.includes('<input type="text" id="qd-address"') && !adminJs.includes('<textarea id="qd-address"'), 'Admin #qd-address must be a mandatory single-line text input');
  assert.ok(adminJs.includes('<input type="text" id="nt-address" required') && !adminJs.includes('<textarea id="nt-address"'), 'Admin #nt-address must be a mandatory single-line text input');
  assert.ok(appJs.includes('Please enter your doorstep address (one line).'), 'Customer submitBookingForm must enforce mandatory single-line address');
  assert.ok(indexHtml.includes('id="hero-cust-area"') && indexHtml.includes('id="modal-cust-area"') && indexHtml.includes('(One Line) *'), 'User web app hero and modal must have mandatory one-line address inputs');

  // 4) Widespread real booking buttons across User Web App
  const realBookMatches = (indexHtml.match(/openCustomBookingModal\(/g) || []).length;
  assert.ok(realBookMatches >= 12, `Expected >= 12 real openCustomBookingModal booking triggers across index.html, found ${realBookMatches}`);

  // 5) Byte-for-byte sync checks
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8'), vendorHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8'), vendorJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor-manifest.json'), 'utf8'), fs.readFileSync(path.join(ROOT, 'vendor-manifest.json'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor-sw.js'), 'utf8'), vendorSw);
});

test('50. Colorful Compact Complete/Reschedule/Cancel Forms, 2-5 Reschedule Proof Photos (Camera + Upload) & Vendor Safe Back Navigation', async () => {
  const bookingsApi = fs.readFileSync(path.join(ROOT, 'api', 'bookings.js'), 'utf8');
  const vendorApi = fs.readFileSync(path.join(ROOT, 'api', 'vendor.js'), 'utf8');
  const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
  const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const vendorKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'), 'utf8');
  const adminKt = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'), 'utf8');
  const vendorManifest = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const adminManifest = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');

  // 1) Backend max raised to 5 proof images on both bookings and vendor APIs
  assert.ok(bookingsApi.includes('rawImages.length > 5'), 'api/bookings.js must allow up to 5 reschedule images');
  assert.ok(vendorApi.includes('rawImages.length > 5'), 'api/vendor.js must allow up to 5 reschedule images');

  // 2) Portal version sync
  assert.ok(vendorApi.includes("VENDOR_PORTAL_VERSION = '20261220e'"));
  assert.ok(vendorJs.includes("VENDOR_PORTAL_VERSION = '20261220e'"));
  assert.ok(vendorHtml.includes('/fixfly-vendor.js?v=20261220e'));

  // 3) Vendor forms: colorful gradient banners, quick chips, camera + gallery 2-5 proof uploader
  assert.ok(vendorJs.includes('from-emerald-600 via-teal-600 to-cyan-600'), 'Vendor Complete modal must have emerald/teal gradient header');
  assert.ok(vendorJs.includes('from-amber-500 via-orange-500 to-rose-500'), 'Vendor Reschedule modal must have amber/orange gradient header');
  assert.ok(vendorJs.includes('from-rose-600 via-pink-600 to-orange-500'), 'Vendor Cancel modal must have rose/pink gradient header');
  assert.ok(vendorJs.includes('id="vr-camera-input"') && vendorJs.includes('capture="environment"') && vendorJs.includes('Take Photo'), 'Vendor Reschedule must include camera capture button');
  assert.ok(vendorJs.includes('selectedImages.length < 2') && vendorJs.includes('5 - selectedImages.length'), 'Vendor Reschedule must enforce 2 to 5 proof photos');

  // 4) Admin forms: colorful gradient banners, quick chips, camera + gallery 2-5 proof uploader (both Modal & Quick Direct)
  assert.ok(adminJs.includes('from-emerald-600 via-teal-600 to-cyan-600'), 'Admin Complete forms must have emerald/teal gradient header');
  assert.ok(adminJs.includes('from-amber-500 via-orange-500 to-rose-500'), 'Admin Reschedule forms must have amber/orange gradient header');
  assert.ok(adminJs.includes('from-rose-600 via-pink-600 to-orange-500'), 'Admin Cancel modal must have rose/pink gradient header');
  assert.ok(adminJs.includes('id="rs-camera-input"') && adminJs.includes('id="qd-rs-camera-input"'), 'Admin modal and Quick Direct reschedule must support camera capture');
  assert.ok(adminJs.includes('proofImgs.length < 2') && adminJs.includes('5 - STATE.rescheduleImages.length') && adminJs.includes('5 - STATE.quickRescheduleImages.length'), 'Admin reschedule forms must enforce 2 to 5 proof photos');
  assert.ok(adminJs.includes('removeRescheduleImage') && adminJs.includes('removeQuickRescheduleImage') && adminJs.includes('setRescheduleReasonChip') && adminJs.includes('setCancelReasonChip'), 'Admin helpers must be exported');

  // 5) Vendor back navigation guards (Install popup, modal, taskDetail, tabs, popstate, native double-back)
  assert.ok(vendorJs.includes("document.getElementById('vendor-install-app-modal')") && vendorJs.includes('removeInstallAppPopup()'), 'navigateBack must close Install App popup first');
  assert.ok(vendorJs.includes("window.addEventListener('popstate'") && vendorJs.includes("pushVendorBackGuard('taskDetail')") && vendorJs.includes("pushVendorBackGuard('modal')") && vendorJs.includes("pushVendorBackGuard('install')"), 'Vendor JS must guard history popstate across install popup, modals, and task details');
  assert.ok(vendorKt.includes('Press back again to exit Fixfly Vendor'), 'Vendor native BackHandler must require double-back before exiting');

  // 6) Native Android pickers raised to 5 + zero-permission camera capture via FileProvider
  assert.ok(vendorKt.includes('PickMultipleVisualMedia(5)') && vendorKt.includes('TakePicture()') && vendorKt.includes('isCaptureEnabled'), 'VendorMainActivity must support 5-photo picker and camera capture');
  assert.ok(adminKt.includes('PickMultipleVisualMedia(5)') && adminKt.includes('TakePicture()') && adminKt.includes('isCaptureEnabled'), 'AdminMainActivity must support 5-photo picker and camera capture');
  assert.ok(vendorManifest.includes('androidx.core.content.FileProvider') && adminManifest.includes('androidx.core.content.FileProvider'), 'Both manifests must register FileProvider');
});

test('51) Attractive Assignment Email, 15s Ringtone Cap, Quota Optimization, Plain Red Admin Note, Compact Vendor Task View & Full Engineer Edit Modal', async () => {
  const notifJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'notifications.js'), 'utf8');
  const bookingsApi = fs.readFileSync(path.join(ROOT, 'api', 'bookings.js'), 'utf8');
  const adminApi = fs.readFileSync(path.join(ROOT, 'api', 'admin.js'), 'utf8');
  const earningsJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'vendorEarnings.js'), 'utf8');
  const dbJs = fs.readFileSync(path.join(ROOT, 'api', '_lib', 'db.js'), 'utf8');
  const vendorApi = fs.readFileSync(path.join(ROOT, 'api', 'vendor.js'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const vendorJs = fs.readFileSync(path.join(ROOT, 'fixfly-vendor.js'), 'utf8');
  const vendorHtml = fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8');
  const ringKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorRingManager.kt'), 'utf8');
  const serviceKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorAlertMonitorService.kt'), 'utf8');
  const receiverKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'alert', 'VendorPollReceiver.kt'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'java', 'com', 'flixfy', 'vendor', 'VendorMainActivity.kt'), 'utf8');

  // 1) Attractive assignment email with View Task button & plain red overflow-safe note
  assert.ok(notifJs.includes('function renderPlainAdminNoteEmailHtml('), 'notifications.js must render plain admin notes for email');
  assert.ok(!notifJs.includes('function renderRichAdminNoteEmailHtml('), 'notifications.js must remove markdown rich note renderer');
  assert.ok(notifJs.includes('color:#DC2626;line-height:1.55;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;'), 'Email admin note must be red with strict overflow wrapping');
  assert.ok(notifJs.includes('View Task &amp; Open App') || notifJs.includes('View Task & Open App'), 'Assignment email must feature prominent View Task CTA');
  assert.ok(bookingsApi.includes('slice(0, 1500)'), 'bookings.js must allow up to 1500 chars for multi-line admin notes');

  // 2) Admin simple red note editor (no heading/bullet/bold toolbar or live preview)
  assert.ok(adminJs.includes('function renderAdminNoteBoxHtml(') && adminJs.includes('function renderSimpleAdminNoteInputHtml('), 'Admin JS must provide plain red note box and input');
  assert.ok(!adminJs.includes('insertAdminNoteSnippet') && !adminJs.includes('updateAdminNotePreview') && !adminJs.includes('renderRichAdminNoteHtml'), 'Admin JS must remove heading/bullet/preview note toolbar helpers');
  assert.ok(adminJs.includes("renderSimpleAdminNoteInputHtml('td-assign-note'") && adminJs.includes("renderSimpleAdminNoteInputHtml('reopen-assign-note'"), 'Both task assign and reopen forms must use the simple red note input');
  assert.ok(adminJs.includes('15s Ring Alert Sent'), 'Admin UI must reflect 15s alert instead of continuous ringing');

  // 3) Vendor compact single booking card, Call/WhatsApp buttons, single exact Location button, plain red Admin Note
  assert.ok(vendorJs.includes('function renderPlainAdminNoteText(') && !vendorJs.includes('renderRichAdminNoteHtml'), 'Vendor JS must use plain admin note renderer');
  assert.ok(vendorJs.includes('function buildCustomerLocationUrl(') && vendorJs.includes('function simplifyAddressForMapsSearch(') && vendorJs.includes('https://www.google.com/maps/search/?api=1&query='), 'Vendor JS must build exact Google Maps Location search URL with flat/wing stripping');
  assert.ok(vendorJs.includes('data-location-url=') && vendorJs.includes('data-map-location-btn="1"') && vendorJs.includes('id="vt-location-btn"'), 'Vendor task cards and detail view must show the single Location button');
  assert.ok(!vendorJs.includes('/maps/dir/') && !vendorJs.includes('data-map-directions-btn') && !vendorJs.includes('id="vt-directions-btn"') && !vendorJs.includes('>Directions<'), 'Vendor UI must have ONLY the Location button (no Directions button)');
  assert.ok(vendorJs.includes('FixflyVendorNative.openExternalUrl'), 'Vendor JS must invoke native openExternalUrl bridge for exact Android Maps launch');
  assert.ok(vendorJs.includes('id="vt-direct-call-btn"') && vendorJs.includes('id="vt-direct-wa-btn"') && vendorJs.includes('Call Customer') && vendorJs.includes('WhatsApp'), 'Vendor task detail must include direct Call and WhatsApp buttons');
  assert.ok(vendorJs.includes('from-[#0B1F3A] via-[#123A6F] to-[#087CD6]'), 'Vendor task detail must render compact hero header');
  assert.ok(vendorJs.includes('bg-rose-50 border border-rose-200 border-l-4 border-l-rose-600') && vendorJs.includes('text-rose-600 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]'), 'Vendor admin note must be red and wrap cleanly inside its border');
  assert.ok(earningsJs.includes('contactCallUrl') && earningsJs.includes('contactWhatsappUrl'), 'projectVendorTask must expose direct Call and WhatsApp URLs without leaking raw phone/email');

  // 3b) Admin single exact Location button across task cards, modal, assigned popup & confirmation card + native Maps launcher
  const adminMainKt = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'java', 'com', 'flixfy', 'admin', 'AdminMainActivity.kt'), 'utf8');
  const vendorManifestXml = fs.readFileSync(path.join(ROOT, 'vendor-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const adminManifestXml = fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  assert.ok(adminJs.includes('function buildCustomerLocationUrl(') && adminJs.includes('function simplifyAddressForMapsSearch(') && adminJs.includes('https://www.google.com/maps/search/?api=1&query='), 'Admin JS must build exact Google Maps Location search URL with flat/wing stripping');
  assert.ok(adminJs.includes('data-location-url=') && adminJs.includes('data-admin-location-btn="1"') && adminJs.includes('id="ad-location-btn"'), 'Admin task cards and detail modal must show the single Location button');
  assert.ok(!adminJs.includes('/maps/dir/') && !adminJs.includes('data-admin-directions-btn') && !adminJs.includes('id="ad-directions-btn"') && !adminJs.includes('🧭 Directions'), 'Admin UI must have ONLY the Location button (no Directions button)');
  assert.ok(adminJs.includes('FixflyAdminNative.openExternalUrl'), 'Admin JS must invoke native openExternalUrl bridge for exact Android Maps launch');
  assert.ok(mainKt.includes('openMapsOrExternalUrl') && mainKt.includes('com.google.android.apps.maps') && mainKt.includes('geo:0,0?q=') && !mainKt.includes('google.navigation:q='), 'VendorMainActivity must launch Google Maps Location pin with geo fallback');
  assert.ok(adminMainKt.includes('openMapsOrExternalUrl') && adminMainKt.includes('com.google.android.apps.maps') && adminMainKt.includes('geo:0,0?q=') && !adminMainKt.includes('google.navigation:q='), 'AdminMainActivity must launch Google Maps Location pin with geo fallback');
  assert.ok(vendorManifestXml.includes('com.google.android.apps.maps') && adminManifestXml.includes('com.google.android.apps.maps'), 'Both Android manifests must declare Google Maps package query visibility');

  // 4) Full Engineer Edit Modal & API fields in Admin
  for (const field of ['whatsappNumber', 'designation', 'experience', 'serviceArea', 'address', 'joinedDate', 'notes']) {
    assert.ok(adminApi.includes(field), `api/admin.js save_engineer must handle ${field}`);
  }
  for (const idToken of ['openEngineerModal', 'eng-designation', 'eng-whatsapp', 'eng-experience', 'eng-service-area', 'eng-address', 'eng-joined-date', 'eng-notes', 'generateRandomEngineerPin', 'openDeleteEngineerModal', 'filterEngineersList']) {
    assert.ok(adminJs.includes(idToken), `fixfly-admin.js must include ${idToken} for full engineer editing`);
  }

  // 5) Strict 15-second non-repeating ringtone on Web & Android
  assert.ok(vendorJs.includes('TASK_RING_DURATION_MS = 15000') && vendorJs.includes('lastRungWebSignalVersion'), 'Vendor web ringtone must stop after 15s and avoid re-ringing the same signal');
  assert.ok(ringKt.includes('MAX_RING_DURATION_MS = 15_000L') && ringKt.includes('persistentUntilAccepted: Boolean = false'), 'VendorRingManager must default to non-persistent 15s ringtone');
  assert.ok(!serviceKt.includes('persistentUntilAccepted = true') && !serviceKt.includes('!VendorRingManager.isRinging.value'), 'VendorAlertMonitorService must never loop continuously or re-ring after 15s stop');
  assert.ok(!receiverKt.includes('|| !VendorRingManager.isRinging.value'), 'VendorPollReceiver must only ring once per fresh signalVersion');
  assert.ok(mainKt.includes('durationMs = 15_000L'), 'VendorMainActivity testRing must use 15s duration');

  // 6) Free-tier quota optimizations (100+ users/vendors safe)
  assert.ok(dbJs.includes('STATIC_CACHE_TTL_MS = 1800000') && dbJs.includes('OPERATIONAL_CACHE_TTL_MS = 300000') && dbJs.includes('SIGNAL_CACHE_TTL_MS = 180000'), 'db.js cache TTLs must be tuned for Spark free quota');
  assert.ok(vendorApi.includes("cacheControl: 'private, max-age=120'"), 'Ping API must cache client-side for 120s');
  assert.ok(receiverKt.includes('POLL_INTERVAL_MS = 300_000L') && receiverKt.includes('NIGHT_POLL_INTERVAL_MS = 900_000L'), 'VendorPollReceiver must use 5m day / 15m night polling');
  assert.ok(vendorJs.includes('WEB_PING_INTERVAL_MS = 180000') && vendorJs.includes('MIN_PING_GAP_MS = 120000'), 'Vendor web ping must use 3m interval / 2m gap');

  // 7) Byte-for-byte asset sync & zero PWA wording in Vendor files
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor.html'), 'utf8'), vendorHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-vendor.js'), 'utf8'), vendorJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(/\bpwa\b/i.test(vendorHtml.replace(/<!--[\s\S]*?-->/g, '')), false, 'vendor.html must not mention PWA');
  assert.equal(/\bpwa\b/i.test(vendorJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), false, 'fixfly-vendor.js must not mention PWA');
});

test('52) Zero Independent text, Service Image Upload & 6 SEO Fields, Live Product/Software Sync + Unified Shop, AMC Delete, Compact Settings + Masked Keys, Resend Webhooks, Email Signature Builder & Business Mail Inbox', async () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const seoHelper = fs.readFileSync(path.join(ROOT, 'seo-helper.js'), 'utf8');
  const servicesHtml = fs.readFileSync(path.join(ROOT, 'services.html'), 'utf8');
  const aboutHtml = fs.readFileSync(path.join(ROOT, 'about.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');

  // 1) Zero "Independent" wording across user website & regenerated static pages
  assert.equal(/independent/i.test(indexHtml), false, 'index.html must contain zero Independent notices');
  assert.equal(/independent/i.test(seoHelper), false, 'seo-helper.js must contain zero Independent notices');
  assert.equal(/independent/i.test(servicesHtml), false, 'regenerated services.html must contain zero Independent notices');
  assert.equal(/independent/i.test(aboutHtml), false, 'regenerated about.html must contain zero Independent notices');

  // 2) Service Image Upload w/ % progress + recommended size + 6 SEO fields
  for (const tok of ['uploadServiceImage', '1200 × 800 px', 'svc-seo-title', 'svc-seo-slug', 'svc-meta-title', 'svc-meta-desc', 'svc-image-alt', 'svc-seo-url']) {
    assert.ok(adminJs.includes(tok), `fixfly-admin.js must include ${tok}`);
  }
  // Reuse authenticated top-level adminToken from test suite setup
  const svcRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_service',
      id: 'svc-seo-test',
      title: 'Thermal Paste Service',
      rate: '₹499',
      imageUrl: 'https://res.cloudinary.com/demo/image/upload/thermal.jpg',
      imageAlt: 'Laptop thermal paste replacement Mumbai',
      seoTitle: 'Thermal Paste Replacement Mumbai | Fixfly',
      seoSlug: 'thermal-paste-mumbai',
      metaTitle: 'Laptop Thermal Paste Service',
      metaDescription: 'Doorstep thermal paste replacement in Mumbai.',
      seoUrl: 'https://fixfly.in/services/thermal-paste-mumbai'
    }
  });
  assert.equal(svcRes.status, 200);
  assert.equal(svcRes.data.service.seoSlug, 'thermal-paste-mumbai');
  assert.equal(svcRes.data.service.imageAlt, 'Laptop thermal paste replacement Mumbai');

  // 3) Live Product & Software sync via /api/admin -> /api/public?fresh=1 + Unified Shop Page
  const prodRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_product',
      id: 'prod-live-test',
      title: 'Fixfly Pro Cooling Pad',
      price: '₹1,299',
      amazonUrl: 'https://www.amazon.in/dp/B0TEST1234',
      directBuyUrl: 'https://fixfly.in/direct-buy-cooling-pad',
      description: 'Dual fan laptop cooler'
    }
  });
  assert.equal(prodRes.status, 200);

  const swRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_software',
      id: 'sw-live-test',
      title: 'Office Setup Pro',
      price: 599,
      priceDisplay: '₹599',
      amazonUrl: 'https://www.amazon.in/dp/B0SWTEST',
      directBuyUrl: 'https://fixfly.in/direct-buy-office',
      description: 'Complete office suite installation'
    }
  });
  assert.equal(swRes.status, 200);

  const pubLive = await reqJson('/api/public?fresh=1');
  assert.equal(pubLive.status, 200);
  assert.ok(pubLive.data.products.some(p => p.id === 'prod-live-test' && p.directBuyUrl === 'https://fixfly.in/direct-buy-cooling-pad'), 'Live /api/public must return saved Firestore product');
  assert.ok(pubLive.data.software.some(s => s.id === 'sw-live-test' && s.amazonUrl === 'https://www.amazon.in/dp/B0SWTEST'), 'Live /api/public must return saved Firestore software');
  assert.ok(indexHtml.includes('id="shop-filter-pills"') && indexHtml.includes("setShopFilter('software')") && indexHtml.includes('⚡ Direct Buy') && indexHtml.includes('🛒 Amazon'), 'Unified Shop page must show All/Hardware/Software filters with Amazon and Direct Buy buttons');
  assert.ok(adminHtml.includes('postAdminCatalogAction') && adminHtml.includes('admin-prod-direct-url-input') && adminHtml.includes('sw-amazon-url') && adminHtml.includes('sw-direct-url'), 'admin.html must persist products/software to Firestore with Amazon & Direct Buy URLs');

  // Cleanup test catalog items
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_product', id: 'prod-live-test' } });
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_software', id: 'sw-live-test' } });
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_service', id: 'svc-seo-test' } });

  // 4) AMC Delete endpoint & UI
  assert.ok(adminJs.includes('openDeleteAmcModal') && adminJs.includes('deleteAmc'), 'AMC tab must include delete confirmation flow');
  const amcCreate = await reqJson('/api/public', {
    method: 'POST',
    body: { action: 'amc_enquiry', companyName: 'Test AMC Co', name: 'Amit', phone: '9876500011', email: 'amc@test.in', deviceCount: '5', city: 'Mumbai' }
  });
  assert.equal(amcCreate.status, 201);
  const amcDel = await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_amc', id: amcCreate.data.enquiry.id } });
  assert.equal(amcDel.status, 200);

  // 5) Compact Settings slider tabs, NO PWA card in Settings/Sidebar, Saved masked API previews & Signature Builder
  assert.ok(adminJs.includes('settings-slider-tabs') && adminJs.includes('buildSavedSecretPillHtml') && adminJs.includes('renderSignaturePreviewHtml') && adminJs.includes('saveEmailSignature'), 'Settings must feature slider tabs, masked secret badges, and Email Signature Builder');
  assert.ok(adminJs.includes("label: 'Banner & Review'") && adminJs.includes("id: 'mail'"), 'Sidebar must show Banner & Review and Email tab');
  assert.ok(/function buildSettingsPwaCardHtml\(\)\s*\{[\s\S]*?return\s*'';\s*\}/.test(adminJs) && !adminJs.includes('Install Fixfly Admin directly on Windows'), 'Settings PWA card must be removed');
  assert.ok(adminJs.includes('openMailSettings'), 'Mail Settings shortcut must use FixflyAdmin.openMailSettings()');

  const intSave = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_integrations',
      integrations: {
        resendApiKey: 're_test_1234567890abcdef',
        resendWebhookSecret: 'whsec_test_secret_9988',
        emailSignature: {
          enabled: true,
          layout: 'side-by-side',
          accentColor: '#10B981',
          businessName: 'Fixfly Innovations',
          roleTagline: 'Fast Doorstep Support',
          phone: '+91 9931354354',
          email: 'info@fixfly.in',
          website: 'fixfly.in',
          address: 'Mumbai'
        }
      }
    }
  });
  assert.equal(intSave.status, 200);
  assert.equal(intSave.data.hasResendApiKey, true);
  assert.ok(intSave.data.resendApiKeyMasked && intSave.data.resendApiKeyMasked.includes('••••') && !intSave.data.resendApiKeyMasked.includes('1234567890'), 'Resend API key must be masked in response');

  const settingsGet = await reqJson('/api/admin?view=settings', { token: adminToken });
  assert.equal(settingsGet.status, 200);
  assert.equal(settingsGet.data.integrationConfig.hasResendApiKey, true);
  assert.equal(settingsGet.data.integrationConfig.hasResendWebhookSecret, true);
  assert.equal(settingsGet.data.integrationConfig.emailSignature.accentColor, '#10B981');
  assert.ok(settingsGet.data.integrationConfig.resendInboundWebhookUrl.includes('/api/email-webhook?type=inbound'));
  assert.ok(settingsGet.data.integrationConfig.resendOutboundWebhookUrl.includes('/api/email-webhook?type=outbound'));

  // 6) Resend Inbound Webhook (Svix HMAC-SHA256 verified) + Business Mail Inbox/Draft/Flags/Delete
  const crypto = require('crypto');
  const rawWebhookBody = JSON.stringify({
    type: 'email.received',
    data: {
      email_id: 'em_in_001',
      from: 'Customer Name <cust@example.com>',
      to: ['info@fixfly.in'],
      subject: 'Need laptop screen quote',
      text: 'Hello Fixfly team, please share quote.'
    }
  });
  const svixId = 'msg_test_001';
  const svixTs = String(Math.floor(Date.now() / 1000));
  const secretBase64 = 'dGVzdF9zZWNyZXRfOTk4OA==';
  const whSecretB64 = 'whsec_' + secretBase64;
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'save_integrations', integrations: { resendWebhookSecret: whSecretB64 } } });
  const expectedSig = crypto.createHmac('sha256', Buffer.from(secretBase64, 'base64')).update(`${svixId}.${svixTs}.${rawWebhookBody}`).digest('base64');

  const hookResp = await fetch(`${baseUrl}/api/email-webhook?type=inbound`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': svixId,
      'svix-timestamp': svixTs,
      'svix-signature': `v1,${expectedSig}`
    },
    body: rawWebhookBody
  });
  assert.equal(hookResp.status, 200);

  const inboxRes = await reqJson('/api/admin?view=mail&folder=inbox', { token: adminToken });
  assert.equal(inboxRes.status, 200);
  const incoming = inboxRes.data.messages.find(m => m.subject === 'Need laptop screen quote');
  assert.ok(incoming, 'Inbound webhook email must appear in Business Mail Inbox');
  assert.ok(inboxRes.data.counts.unread >= 1, 'Unread badge count must increment');

  // Star, mark read, save draft, delete draft
  const flagRes = await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'update_email_flags', id: incoming.id, starred: true, read: true } });
  assert.equal(flagRes.status, 200);
  assert.equal(flagRes.data.mail.starred, true);
  assert.equal(flagRes.data.mail.read, true);

  const draftRes = await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'save_email_draft', to: 'cust@example.com', subject: 'Re: Quote', text: 'Draft reply body' } });
  assert.equal(draftRes.status, 200);
  assert.equal(draftRes.data.mail.folder, 'drafts');
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_email_permanent', id: draftRes.data.mail.id } });
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_email_permanent', id: incoming.id } });

  // 7) Byte-for-byte synced copies
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
});

test('53. Shop keeps only live Thermal Paste product (no demo items) and My Bookings uses sleek coloured segmented tabs with left/right swipe', () => {
  const prodsJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'amazon_products.json'), 'utf8'));
  assert.equal(prodsJson.length, 1, 'data/amazon_products.json must contain only the single Thermal Paste product');
  assert.equal(prodsJson[0].id, 'prod-1');
  assert.match(prodsJson[0].title, /Thermal Compound|Thermal Paste/i);

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');

  // Demo products removed from default arrays & sanitizer strips stale demo IDs
  const defProdMatch = indexHtml.match(/const DefaultProducts = \[[\s\S]*?\n    \];/);
  assert.ok(defProdMatch, 'DefaultProducts must exist in index.html');
  assert.equal(defProdMatch[0].includes('prod-2'), false, 'DefaultProducts must not include prod-2');
  assert.equal(defProdMatch[0].includes('prod-3'), false, 'DefaultProducts must not include prod-3');
  assert.ok(defProdMatch[0].includes('prod-1'), 'DefaultProducts must keep prod-1 thermal paste');
  assert.ok(indexHtml.includes("DEMO_IDS = new Set(['prod-2', 'prod-3'"), 'FixflySanitizer.products must filter out demo IDs');
  assert.ok(indexHtml.includes("DEMO_SW_IDS = new Set(['sw-win11-pro'"), 'Shop page must exclude demo software entries');

  const admDefProdMatch = adminHtml.match(/products: \[\s*\{[\s\S]*?\n      \]/);
  assert.ok(admDefProdMatch, 'admin default products must exist');
  assert.equal(admDefProdMatch[0].includes('prod-2'), false, 'admin.html must not re-seed prod-2');
  assert.equal(admDefProdMatch[0].includes('prod-3'), false, 'admin.html must not re-seed prod-3');

  // Sleek segmented My Bookings tabs + swipe handler + animations
  assert.ok(appJs.includes('id="mb-slider-tabs"') && appJs.includes('id="mb-slider-pill"'), 'My Bookings must render segmented slider tabs');
  assert.ok(appJs.includes('mb-seg-btn') && appJs.includes('id="mb-cards-panel"'), 'My Bookings must use refined segmented buttons and animated panel');
  assert.ok(appJs.includes('function initMyBookingsSwipe()') && appJs.includes('initMyBookingsSwipe();'), 'My Bookings must initialize left/right touch swipe');
  assert.ok(appJs.includes('mb-panel-from-right') && appJs.includes('mb-panel-from-left'), 'My Bookings swipe must animate panel transitions');
  assert.ok(appJs.includes('Swipe left / right'), 'My Bookings must show subtle mobile swipe hint');

  // Byte-for-byte sync check
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);
});

test('54. Minimal Email Settings (1 unified webhook + URL-secret guard), merged Products & Software tab, single-line Shop tabs with icons & GPS auto-fill on Book Now', async () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const webhookJs = fs.readFileSync(path.join(ROOT, 'api', 'email-webhook.js'), 'utf8');
  const mainKt = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'MainActivity.kt'), 'utf8');

  // 1) Minimal Email Settings + single Resend webhook + reject URL pasted as signing secret
  assert.ok(adminJs.includes('Single Resend Webhook URL') && adminJs.includes('int-single-webhook'), 'Email Settings must show one unified webhook URL');
  assert.equal(adminJs.includes('int-outbound-webhook'), false, 'Duplicate outbound webhook input must be removed from minimal Email Settings');
  assert.equal(adminJs.includes('int-smtp-host'), false, 'Cluttered SMTP fallback card must be removed from minimal Email Settings');
  assert.ok(adminJs.includes('clearInvalidWebhookSecret') && webhookJs.includes('isUrlLikeSecret'), 'URL-in-secret guard & 1-click clear must exist');

  const badSecretRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_integrations', integrations: { resendWebhookSecret: 'https://fixfly.in/api/email-webhook' } }
  });
  assert.equal(badSecretRes.status, 400, 'Saving a URL as resendWebhookSecret must be rejected with 400');

  const sGet = await reqJson('/api/admin?view=settings', { token: adminToken });
  assert.equal(sGet.status, 200);
  assert.ok(sGet.data.integrationConfig.resendWebhookUrl.includes('/api/email-webhook'), 'Settings must return unified resendWebhookUrl');

  // 2) Merged Products & Software sidebar tab + safe 2-step Cloudinary image retry (no Ryzen fallback overwrite)
  assert.ok(adminJs.includes("label: 'Products & Software'") && !adminJs.includes("id: 'cms:software'"), 'Products & Software must be merged into one sidebar tab');
  assert.ok(adminHtml.includes("sessionStorage.getItem('fixfly_admin_token') || localStorage.getItem('fixfly_admin_token')"), 'admin.html must check both sessionStorage & localStorage for admin token');
  assert.ok(indexHtml.includes('data-raw-src=') && indexHtml.includes('neutralPlaceholderSvg'), 'Shop product cards must retry raw image URL and never overwrite with Ryzen CPU photo');

  // 3) Shop single-line 3-column category tabs with icons
  assert.ok(indexHtml.includes('grid grid-cols-3') && indexHtml.includes('id="shop-filter-pills"'), 'Shop filter pills must use 3-column single-line grid');
  assert.ok(indexHtml.includes('<span>All</span>') && indexHtml.includes('<span>Hardware</span>') && indexHtml.includes('<span>Software</span>'), 'Shop tabs must use concise single-line labels with icons');

  // 4) Book Now GPS auto-fetch for Address, City, Pincode + Android runtime location permissions
  assert.ok(indexHtml.includes('id="modal-cust-city"') && indexHtml.includes('id="modal-cust-pincode"') && indexHtml.includes('id="hero-cust-city"') && indexHtml.includes('id="hero-cust-pincode"'), 'Booking forms must include City and Pincode fields');
  assert.ok(appJs.includes('async function autoDetectBookingLocation(') && appJs.includes("autoDetectBookingLocation('modal', { force: false })"), 'openBookingModal must auto-fetch exact GPS location');
  assert.ok(appJs.includes('nominatim.openstreetmap.org/reverse') && appJs.includes('api.bigdatacloud.net/data/reverse-geocode-client'), 'Reverse geocoding must include dual-provider fallback');
  assert.ok(mainKt.includes('locationPermissionLauncher') && mainKt.includes('Manifest.permission.ACCESS_FINE_LOCATION'), 'Android WebView must request runtime location permissions');
});test('55. Email Signature auto-fills tagline, city, full address, support number, phone, email, website & logo from Business Information and stays editable', async () => {
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminJs.includes('buildDefaultSignatureFromBusinessInfo') && adminJs.includes('resetSigFromBusinessInfo'), 'Admin UI must include Business Info auto-fill helpers and reset button');
  assert.ok(adminJs.includes('id="sig-field-supportPhone"') && adminJs.includes('id="sig-field-city"') && adminJs.includes('id="sig-field-address"'), 'Email Signature form must include Support Number, City & Full Address inputs');

  // Save a signature with blank fields — backend must auto-fill from Business Information
  const blankSave = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_email_signature',
      signature: { enabled: true, layout: 'side-by-side', businessName: '', roleTagline: '', phone: '', supportPhone: '', email: '', website: '', city: '', address: '', logoUrl: '', logoRemoved: false }
    }
  });
  assert.equal(blankSave.status, 200);
  const sig = blankSave.data.emailSignature;
  assert.equal(sig.businessName, 'Fixfly Innovations Pvt. Ltd.');
  assert.equal(sig.roleTagline, 'We Fix – You Fly');
  assert.equal(sig.phone, '+91 9931354354');
  assert.equal(sig.supportPhone, '022-6964-7030');
  assert.equal(sig.email, 'info@fixfly.in');
  assert.equal(sig.website, 'fixfly.in');
  assert.ok(sig.city.includes('Mumbai'), 'City must auto-derive from Business Address');
  assert.ok(sig.address.includes('Antop Hill') || sig.address.includes('Mumbai'), 'Full address must auto-fill from Business Settings');
  assert.equal(sig.logoUrl, '/fixfly-logo-transparent.png');

  // Admin edits custom values — overrides must stick while untouched fields keep defaults
  const editSave = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_email_signature',
      signature: { enabled: true, layout: 'stacked', roleTagline: 'Fast Doorstep IT Support', supportPhone: '022-9999-8888', logoRemoved: true }
    }
  });
  assert.equal(editSave.status, 200);
  const edited = editSave.data.emailSignature;
  assert.equal(edited.roleTagline, 'Fast Doorstep IT Support');
  assert.equal(edited.supportPhone, '022-9999-8888');
  assert.equal(edited.logoRemoved, true);
  assert.equal(edited.logoUrl, '');
  assert.equal(edited.businessName, 'Fixfly Innovations Pvt. Ltd.');

  // Reset back to default Business Info
  await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_email_signature', signature: { enabled: true, layout: 'side-by-side', logoRemoved: false } }
  });
});

test('56. Admin Login PIN (default 9090), server-side verification, Settings Security & PIN change flow & Lock Panel control', async () => {
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  assert.ok(adminHtml.includes("action: 'admin_verify_pin'") && adminHtml.includes('id="admin-pin-eye"') && adminHtml.includes('window.lockAdminPanel'), 'admin.html must verify PIN via backend, support Show/Hide toggle, and expose lockAdminPanel');
  assert.ok(adminJs.includes("id: 'security', label: 'Security & PIN'") && adminJs.includes('changeAdminPin') && adminJs.includes('lockAdminPanel'), 'Admin Settings must include Security & PIN tab with change & lock actions');

  // 1) Default PIN 9090 works, wrong PIN returns 401
  const wrongDefault = await reqJson('/api/auth', { method: 'POST', body: { action: 'admin_verify_pin', pin: '1234' } });
  assert.equal(wrongDefault.status, 401);

  const okDefault = await reqJson('/api/auth', { method: 'POST', body: { action: 'admin_verify_pin', pin: '9090' } });
  assert.equal(okDefault.status, 200);
  assert.equal(okDefault.data.valid, true);

  // 2) Settings reports default PIN active
  const sBefore = await reqJson('/api/admin?view=settings', { token: adminToken });
  assert.equal(sBefore.status, 200);
  assert.equal(sBefore.data.securityConfig.defaultPinActive, true);
  assert.equal(sBefore.data.securityConfig.hasCustomPin, false);

  // 3) Reject changing PIN with wrong currentPin or mismatched confirmPin
  const badCur = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'change_admin_pin', currentPin: '0000', newPin: '4829', confirmPin: '4829' }
  });
  assert.equal(badCur.status, 400);

  const badMatch = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'change_admin_pin', currentPin: '9090', newPin: '4829', confirmPin: '4820' }
  });
  assert.equal(badMatch.status, 400);

  // 4) Change PIN 9090 -> 482912 (6 digits)
  const changed = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'change_admin_pin', currentPin: '9090', newPin: '482912', confirmPin: '482912' }
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.securityConfig.hasCustomPin, true);
  assert.equal(changed.data.securityConfig.pinLength, 6);

  // Old PIN rejected, new PIN accepted
  const oldCheck = await reqJson('/api/auth', { method: 'POST', body: { action: 'admin_verify_pin', pin: '9090' } });
  assert.equal(oldCheck.status, 401);
  const newCheck = await reqJson('/api/auth', { method: 'POST', body: { action: 'admin_verify_pin', pin: '482912' } });
  assert.equal(newCheck.status, 200);
  assert.equal(newCheck.data.valid, true);
  assert.equal(newCheck.data.pinLength, 6);

  // Reset PIN back to 9090 so default state remains 9090
  const reset = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'change_admin_pin', currentPin: '482912', newPin: '9090', confirmPin: '9090' }
  });
  assert.equal(reset.status, 200);

  // 5) Verify header Lock button, sidebar Lock item & session-scoped PIN gate in synced admin assets
  assert.ok(adminHtml.includes('id="admin-header-lock-btn"'), 'Admin header must expose a visible Lock button');
  assert.ok(adminHtml.includes('fixfly_admin_pin_session_v2') && adminHtml.includes('clearLegacyPermanentUnlock'), 'Admin PIN gate must show on new sessions and clear legacy permanent bypass');
  assert.ok(adminJs.includes("id: 'lock-panel'") && adminJs.includes('Lock Panel (PIN)'), 'Admin sidebar/drawer must include Lock Panel (PIN)');
});

test('57. Google Maps API Key in Admin Settings, secure server-side reverse_geocode proxy & accurate Indian address/pincode parsing', async () => {
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');
  const { parseGoogleGeocodeResults } = require('../api/_lib/google-maps');

  assert.ok(adminJs.includes("id: 'maps', label: 'Google Maps'") && adminJs.includes('testGoogleMapsKey') && adminJs.includes('clearGoogleMapsKey'), 'Admin Settings must include Google Maps tab with test & remove controls');
  assert.ok(appJs.includes('/api/public?view=reverse_geocode'), 'Book Now GPS auto-fill must prioritize server-side Google Maps proxy');

  // 1) Unit test Indian Google Geocoding parser (postal_code on secondary result)
  const parsed = parseGoogleGeocodeResults([
    {
      formatted_address: 'Gala No. 1, Vishwakarma Apartment, Antop Hill, Sion, Mumbai, Maharashtra, India',
      address_components: [
        { long_name: 'Antop Hill', types: ['sublocality_level_1', 'sublocality'] },
        { long_name: 'Mumbai', types: ['locality'] },
        { long_name: 'Maharashtra', types: ['administrative_area_level_1'] }
      ]
    },
    {
      formatted_address: 'Sion, Mumbai, Maharashtra 400022, India',
      address_components: [
        { long_name: '400022', types: ['postal_code'] }
      ]
    }
  ]);
  assert.equal(parsed.city, 'Mumbai');
  assert.equal(parsed.pincode, '400022');
  assert.equal(parsed.state, 'Maharashtra');
  assert.ok(parsed.addressLine.includes('400022') && !parsed.addressLine.endsWith('India'));

  // 1b) Skip Plus Code primary result & extract 6-digit Indian pincode from formatted_address + strip Division/District
  const plusParsed = parseGoogleGeocodeResults([
    {
      types: ['plus_code'],
      formatted_address: '2VX7+G9Q, Pune Division, Maharashtra, India',
      address_components: [
        { long_name: 'Pune Division', types: ['administrative_area_level_2'] },
        { long_name: 'Maharashtra', types: ['administrative_area_level_1'] }
      ]
    },
    {
      types: ['street_address', 'premise'],
      formatted_address: '2VX7+G9Q, Flat 402, Baner Road, Pune, Maharashtra 411045, India',
      address_components: [
        { long_name: 'Baner', types: ['sublocality_level_1'] },
        { long_name: 'Pune', types: ['locality'] },
        { long_name: 'Maharashtra', types: ['administrative_area_level_1'] }
      ]
    }
  ]);
  assert.equal(plusParsed.city, 'Pune');
  assert.equal(plusParsed.pincode, '411045', 'Must extract 6-digit Indian pincode from formatted_address even if postal_code component is omitted');
  assert.ok(!plusParsed.addressLine.includes('2VX7+G9Q'), 'Must strip leading Plus Code from street address');
  const rgStart = appJs.indexOf('async function reverseGeocodeCoords');
  const rgEnd = appJs.indexOf('let geoDetectRunning', rgStart);
  const rgBody = appJs.slice(rgStart, rgEnd);
  assert.ok(rgBody.includes('apiFetch(gmPath') && !rgBody.includes("credentials: 'omit'"), 'reverseGeocodeCoords must use apiFetch (not credentials: omit) so Vercel cookies & 403 retry work');

  // 2) Public reverse_geocode proxy when no key set returns unconfigured cleanly
  const unconf = await reqJson('/api/public?view=reverse_geocode&lat=19.0368&lng=72.8632');
  assert.equal(unconf.status, 200);
  assert.equal(unconf.data.configured, false);

  // 3) Save key in Admin Settings -> masked preview returned, raw key never leaked
  const saveKey = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_integrations', integrations: { googleMapsApiKey: 'AIzaTestFakeKey1234567890' } }
  });
  assert.equal(saveKey.status, 200);

  const sAfter = await reqJson('/api/admin?view=settings', { token: adminToken });
  assert.equal(sAfter.status, 200);
  assert.equal(sAfter.data.integrationConfig.hasGoogleMapsApiKey, true);
  assert.ok(sAfter.data.integrationConfig.googleMapsApiKeyMasked.includes('AIz') && sAfter.data.integrationConfig.googleMapsApiKeyMasked.includes('7890'));
  assert.equal(JSON.stringify(sAfter.data).includes('AIzaTestFakeKey1234567890'), false, 'Raw Google Maps API key must never be exposed in GET settings response');
  assert.equal(sAfter.data.readiness.googleMaps.status, 'configured');

  // 4) Clear test key cleanly
  const cleared = await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'clear_google_maps_key' } });
  assert.equal(cleared.status, 200);
});

test('58. Individual service SEO URLs (/services/<seoSlug>) work for static and dynamic services, SSR, sitemap, and admin', async () => {
  // 1) Static core service SSR
  const res1 = await fetch(`${baseUrl}/services/laptop-repair`);
  assert.equal(res1.status, 200);
  const html1 = await res1.text();
  assert.ok(html1.includes('Laptop Repair &amp; Diagnostics'), 'SSR body must include service title');
  assert.ok(html1.includes('<link rel="canonical" href="https://fixfly.in/services/laptop-repair">'), 'Canonical URL must match service SEO URL');
  assert.ok(html1.includes('<meta name="robots" content="index, follow">'), 'Service page must be indexable');
  assert.ok(html1.includes('"@type":"Service"') && html1.includes('"@type":"BreadcrumbList"'), 'JSON-LD must include Service and BreadcrumbList');
  assert.ok(html1.includes('id="view-service-detail" class="spa-view block'), 'Service detail view must be visible in SSR HTML');

  // 2) Dynamic service saved in DB via Admin API immediately gets working SEO URL
  const customSlug = 'laptop-screen-replacement-test';
  const saved = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'save_service',
      title: 'Laptop Screen Replacement Test',
      category: 'laptop',
      rate: '₹2,999',
      description: 'Doorstep laptop LCD and LED display replacement.',
      inclusions: ['Display testing', 'Same-day visit'],
      imageUrl: 'https://example.com/screen.jpg',
      imageAlt: 'Laptop screen replacement doorstep technician',
      seoTitle: 'Laptop Screen Replacement in Mumbai',
      seoSlug: customSlug,
      metaTitle: 'Laptop Screen Replacement Mumbai | Fixfly',
      metaDescription: 'Fast doorstep laptop screen replacement with warranty in Mumbai.',
      seoUrl: `https://fixfly.in/services/${customSlug}`,
      active: true
    }
  });
  assert.equal(saved.status, 200);
  const createdId = saved.data.service.id;

  const dynRes = await fetch(`${baseUrl}/services/${customSlug}`);
  assert.equal(dynRes.status, 200);
  const dynHtml = await dynRes.text();
  assert.ok(dynHtml.includes('<title>Laptop Screen Replacement Mumbai | Fixfly</title>'), 'Dynamic service must serve custom metaTitle');
  assert.ok(dynHtml.includes('Fast doorstep laptop screen replacement with warranty in Mumbai.'), 'Dynamic service must serve custom metaDescription');
  assert.ok(dynHtml.includes(`https://fixfly.in/services/${customSlug}`), 'Dynamic service must include canonical seoUrl');
  assert.ok(dynHtml.includes('alt="Laptop screen replacement doorstep technician"'), 'Dynamic service must render custom imageAlt');
  assert.ok(dynHtml.includes('content="https://example.com/screen.jpg"'), 'Dynamic service must set og:image');

  // 3) Unknown service returns 404 with noindex
  const missing = await fetch(`${baseUrl}/services/non-existent-service-xyz-999`);
  assert.equal(missing.status, 404);
  const missingHtml = await missing.text();
  assert.ok(missingHtml.includes('noindex, follow'));

  // Cleanup created dynamic test service
  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_service', id: createdId } });

  // 4) Config, sitemap, pre-rendered HTML, client router & admin checks
  const sitemapXml = fs.readFileSync(path.join(process.cwd(), 'sitemap.xml'), 'utf8');
  assert.ok(sitemapXml.includes('<loc>https://fixfly.in/services/laptop-repair</loc>'));
  assert.ok(sitemapXml.includes('<loc>https://fixfly.in/services/macbook-repair</loc>'));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'services', 'laptop-repair.html')));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'services', 'laptop-repair', 'index.html')));

  const vercelJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'));
  assert.ok(vercelJson.functions['api/*.js'].includeFiles.includes('index.html'));
  assert.ok(vercelJson.rewrites.some(r => r.source === '/services/:slug' && r.destination.includes('service-page')));

  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('function openServicePage('));
  assert.ok(indexHtml.includes("pathLower.startsWith('services/')"));

  const adminJs = fs.readFileSync(path.join(process.cwd(), 'fixfly-admin.js'), 'utf8');
  assert.ok(adminJs.includes('Open live service SEO page') && adminJs.includes('FixflyAdmin.copyText'));
});

test('59. Blog Save-only draft workflow and automatic publish on row image upload', async () => {
  const draftSlug = 'test-draft-auto-publish-blog';
  const uploadedImgUrl = 'https://res.cloudinary.com/demo/image/upload/v1/fixfly/blog/auto-publish.jpg';

  // 1) Save blog as draft with NO image -> must NOT inject Unsplash fallback and must stay hidden from public articles
  const saveDraft = await reqJson('/api/blogs', {
    method: 'POST',
    token: adminToken,
    body: {
      slug: draftSlug,
      title: 'Draft Blog Waiting For Image Upload',
      category: 'Laptop Repair',
      image: '',
      excerpt: 'Saved as draft without an image.',
      content: '<p>Draft content waiting for banner image.</p>',
      published: false,
      status: 'draft',
      date: '2026-12-24'
    }
  });
  assert.equal(saveDraft.status, 200);
  assert.equal(saveDraft.data.ok, true);

  const afterDraft = await reqJson('/api/blogs');
  assert.equal(afterDraft.status, 200);
  const draftInCustom = afterDraft.data.customBlogs.find(a => a.slug === draftSlug);
  assert.ok(draftInCustom, 'Draft blog must be returned in customBlogs for admin list');
  assert.equal(draftInCustom.image, '', 'Draft blog must keep empty image (no Unsplash fallback)');
  assert.equal(draftInCustom.published, false, 'Draft blog must have published=false');
  assert.equal(draftInCustom.status, 'draft', 'Draft blog must have status=draft');
  assert.ok(afterDraft.data.draftBlogs.some(a => a.slug === draftSlug), 'Draft blog must appear in draftBlogs');
  assert.ok(!afterDraft.data.articles.some(a => a.slug === draftSlug), 'Draft blog must be hidden from public articles');

  // 2) Simulate row-level image upload completion -> auto-publish live
  const publishWithImg = await reqJson('/api/blogs', {
    method: 'POST',
    token: adminToken,
    body: {
      slug: draftSlug,
      origSlug: draftSlug,
      title: 'Draft Blog Waiting For Image Upload',
      category: 'Laptop Repair',
      image: uploadedImgUrl,
      excerpt: 'Saved as draft without an image.',
      content: '<p>Draft content waiting for banner image.</p>',
      published: true,
      status: 'published',
      publishedAt: Date.now(),
      updatedAt: Date.now(),
      date: '2026-12-24'
    }
  });
  assert.equal(publishWithImg.status, 200);

  const afterUpload = await reqJson('/api/blogs');
  const liveArt = afterUpload.data.articles.find(a => a.slug === draftSlug);
  assert.ok(liveArt, 'Blog with uploaded image must automatically appear in public articles');
  assert.equal(liveArt.image, uploadedImgUrl);
  assert.equal(liveArt.published, true);
  assert.equal(liveArt.status, 'published');
  assert.ok(!afterUpload.data.draftBlogs.some(a => a.slug === draftSlug), 'Published blog must leave draftBlogs');

  // Cleanup
  await reqJson('/api/blogs/delete', { method: 'POST', token: adminToken, body: { slug: draftSlug } });

  // 3) Static UI & synced asset checks
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(!adminHtml.includes('Save & Publish Article'), 'admin.html must NOT have direct Save & Publish button');
  assert.ok(adminHtml.includes('<span>💾 Save</span>'), 'admin.html must show Save-only button');
  assert.ok(!/id="admin-blog-image"[^>]*\brequired\b/.test(adminHtml), '#admin-blog-image must be optional (no required attr)');
  assert.ok(adminHtml.includes('async function handleBlogListImageUpload('), 'admin.html must have row-level image upload handler');
  assert.ok(adminHtml.includes('published: true') && adminHtml.includes("status: 'published'"), 'Row upload must auto-publish the article');
  assert.ok(adminHtml.includes('triggerBlogRowImageUpload('), 'Each row in admin blog list must provide Upload Image button');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);

  const blogStoreJs = fs.readFileSync(path.join(ROOT, 'blog-store.js'), 'utf8');
  assert.ok(blogStoreJs.includes('function isPublishedArticle(') && blogStoreJs.includes('filterPublishedArticles'));
  assert.ok(blogStoreJs.includes("cache: 'default', credentials: 'omit'"), 'Edge CDN caching fetch must remain intact');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'blog-store.js'), 'utf8'), blogStoreJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'blog-store.js'), 'utf8'), blogStoreJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'blog-store.js'), 'utf8'), blogStoreJs);

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('filterPublishedArticles'), 'Public index.html must hide draft blogs');
  assert.ok(!/id="admin-blog-image"[^>]*\brequired\b/.test(indexHtml), 'Embedded blog form image input must also be optional');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8'), indexHtml);
});

test('60. Meta Pixel 909455907565470 fires Lead conversion strictly on confirmed bookings with eventID deduplication', async () => {
  const vm = require('vm');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'fixfly-app.js'), 'utf8');

  // 1) Official Meta Pixel URLs & ID present in user web app and synced copies
  assert.ok(indexHtml.includes('https://connect.facebook.net/en_US/fbevents.js'), 'Must load official Meta Pixel script URL');
  assert.ok(indexHtml.includes("fbq('init', '909455907565470');"), 'Must initialize pixel 909455907565470');
  assert.ok(indexHtml.includes("fbq('track', 'PageView');"), 'Must track PageView on load');
  assert.ok(indexHtml.includes('https://www.facebook.com/tr?id=909455907565470&amp;ev=PageView&amp;noscript=1'), 'Must include valid noscript tracking pixel in body');
  assert.ok(!indexHtml.includes("'https://facebook.net'"), 'Must not leave truncated facebook.net URL');

  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8'), indexHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'fixfly-app.js'), 'utf8'), appJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'assets', 'public', 'fixfly-app.js'), 'utf8'), appJs);

  // Prerendered service SEO landing page also has Meta Pixel
  const laptopSvcHtml = fs.readFileSync(path.join(ROOT, 'services', 'laptop-repair.html'), 'utf8');
  assert.ok(laptopSvcHtml.includes('https://connect.facebook.net/en_US/fbevents.js'));
  assert.ok(laptopSvcHtml.includes("fbq('init', '909455907565470');"));

  // Admin & Vendor portals must NOT include customer Meta Pixel
  assert.ok(!fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8').includes('909455907565470'));
  assert.ok(!fs.readFileSync(path.join(ROOT, 'vendor.html'), 'utf8').includes('909455907565470'));

  // 2) fixfly-app.js gates conversion on confirmed booking + avoids parsing % discount labels as INR value
  assert.ok(appJs.includes('meta_confirmed_booking: true'), 'fixfly-app.js must flag server-confirmed bookings for Meta Pixel');
  assert.ok(appJs.includes('!/%/.test(rawRateStr)'), 'fixfly-app.js must ignore percentage discount text when parsing INR value');
  assert.ok(!indexHtml.includes("openCustomBookingModal(") || !/function openCustomBookingModal[\s\S]{0,600}fbq\(/.test(indexHtml), 'Opening Book Now modal must NOT fire Meta conversion');

  // 3) Sandbox-execute FIXFLY_CONVERSION_READINESS block to verify exact runtime behavior
  const match = indexHtml.match(/\/\* FIXFLY_CONVERSION_READINESS_START \*\/([\s\S]*?)\/\* FIXFLY_CONVERSION_READINESS_END \*\//);
  assert.ok(match && match[1], 'FIXFLY_CONVERSION_READINESS block must exist');

  const fbqCalls = [];
  const ss = new Map();
  const win = {
    dataLayer: [],
    location: { pathname: '/' },
    fbq: (...args) => fbqCalls.push(args),
    gtag: () => {}
  };
  const sandbox = {
    window: win,
    document: {
      title: 'Fixfly',
      querySelector: () => null,
      addEventListener: () => {}
    },
    sessionStorage: {
      getItem: k => (ss.has(k) ? ss.get(k) : null),
      setItem: (k, v) => ss.set(k, v)
    },
    AppState: { currentView: 'home' },
    Set, JSON, Array, Object, String, Number
  };
  vm.runInNewContext(match[1], sandbox);

  // Non-booking events must NOT fire fbq Lead
  win.fixflyTrackConversionEvent('phone_call_click', { phone_number: '9931354354' });
  win.fixflyTrackConversionEvent('whatsapp_click', { whatsapp_url: 'https://wa.me/919931354354' });
  win.fixflyTrackConversionEvent('form_submission', { form_id: 'quick-dispatch-form' });
  win.fixflyTrackConversionEvent('booking_form_submit', { booking_code: 'FX-UNCONFIRMED' });
  assert.equal(fbqCalls.length, 0, 'Non-booking and unconfirmed events must NOT trigger Meta Pixel Lead');

  // Server-confirmed booking fires Lead exactly once with eventID deduplication
  win.fixflyTrackConversionEvent('booking_form_submit', {
    booking_code: 'FX-2026-9991',
    service_name: 'Laptop Repair at Home',
    device_category: 'Laptop',
    value: 199,
    currency: 'INR',
    meta_confirmed_booking: true
  });
  win.fixflyTrackConversionEvent('booking_form_submit', {
    booking_code: 'FX-2026-9991',
    service_name: 'Laptop Repair at Home',
    device_category: 'Laptop',
    value: 199,
    currency: 'INR',
    meta_confirmed_booking: true
  });
  assert.equal(fbqCalls.length, 1, 'Duplicate booking_code must be deduplicated');
  assert.equal(fbqCalls[0][0], 'track');
  assert.equal(fbqCalls[0][1], 'Lead');
  assert.equal(fbqCalls[0][2].value, 199);
  assert.equal(fbqCalls[0][2].currency, 'INR');
  assert.equal(fbqCalls[0][3] && fbqCalls[0][3].eventID, 'FX-2026-9991');

  // Admin portal view suppresses Meta Pixel Lead
  sandbox.AppState.currentView = 'admin-portal';
  win.fixflyTrackConversionEvent('booking_form_submit', {
    booking_code: 'FX-2026-ADMIN',
    meta_confirmed_booking: true
  });
  assert.equal(fbqCalls.length, 1, 'Admin portal view must NOT trigger Meta Pixel Lead');
});

test('61. Admin Panel ultra-short English-only WhatsApp booking confirmation template and manual share popup', async () => {
  const vm = require('vm');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');

  // 1) Synced asset parity
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);

  // 2) All 4 admin touchpoints wired, English-only (NO Hinglish option anywhere!)
  assert.ok(adminJs.includes("FixflyAdmin.openBookingWhatsAppPopup('${esc(a.bookingId)}')"), 'Alerts dropdown must offer direct WA Confirm button');
  assert.ok(adminJs.includes('id="td-wa-confirm-btn"'), 'Task Detail Modal must have WhatsApp Confirmation button');
  assert.ok(adminJs.includes('💬 Share Attractive Booking Confirmation on WhatsApp'), 'Task Created modal must expose attractive confirmation share button');
  assert.ok(adminJs.includes('openBookingWhatsAppPopup,') && adminJs.includes('buildBookingConfirmationWhatsAppText,'), 'WhatsApp helpers must be exported on FixflyAdmin');
  assert.ok(!/hinglish/i.test(adminJs), 'Hinglish option must be completely removed from fixfly-admin.js');
  assert.ok(adminJs.includes('wa-confirm-msg-text') && adminJs.includes('updateWaConfirmSendLink()'), 'Popup must allow editing message before sending');

  // 3) Extract & run pure template + URL helpers in VM sandbox
  const startIdx = adminJs.indexOf('function normalizeCustomerWaDigits(booking)');
  const endIdx = adminJs.indexOf('function updateWaConfirmSendLink()');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'Template helper block must exist');
  const snippet = adminJs.slice(startIdx, endIdx);
  const sandbox = {
    STATE: {
      settings: {
        supportNumber: '9931354354'
      }
    },
    formatDeviceDisplay: b => `${b.deviceCategory || 'Laptop'} ${b.deviceModel || ''}`.trim(),
    formatDate: d => `28 Dec 2026`,
    encodeURIComponent,
    String,
    Array,
    Number
  };
  vm.runInNewContext(snippet, sandbox);

  const sampleBooking = {
    id: 'bkg_wa_1',
    bookingCode: 'FX-2026-7788',
    status: 'Confirmed',
    customerName: 'Rahul Verma',
    customerPhone: '98765 43210',
    deviceCategory: 'MacBook',
    deviceModel: 'Air M2',
    preferredDate: '2026-12-28',
    preferredTime: '11:00 AM',
    notificationSummary: { trackingUrl: 'https://fixfly.in/t/abc123' }
  };

  const msg = sandbox.buildBookingConfirmationWhatsAppText(sampleBooking);
  assert.ok(msg.includes('Booking Confirmed — Fixfly'));
  assert.ok(msg.includes('FX-2026-7788'));
  assert.ok(msg.includes('Rahul Verma'));
  assert.ok(msg.includes('MacBook Air M2'));
  assert.ok(msg.includes('28 Dec 2026 • 11:00 AM'));
  assert.ok(msg.includes('https://fixfly.in/t/abc123'));
  assert.ok(msg.includes('9931354354'));
  assert.ok(msg.split('\n').length <= 8, `Message must be ultra-short (<= 8 lines), got ${msg.split('\n').length}`);

  const waUrl = sandbox.buildBookingConfirmationWhatsAppUrl(sampleBooking, msg);
  assert.ok(waUrl.startsWith('https://wa.me/919876543210?text='), '10-digit Indian phone must get 91 prefix');
  assert.ok(decodeURIComponent(waUrl.split('?text=')[1]).includes('FX-2026-7788'));

  const noPhoneUrl = sandbox.buildBookingConfirmationWhatsAppUrl({ bookingCode: 'FX-NO-PHONE' }, 'Hi');
  assert.equal(noPhoneUrl, 'https://wa.me/?text=Hi');
});

test('62. Admin Panel can edit any task (Pending & Completed): name, phone, email, address, GPS reset, invoice sync & auth guard', async () => {
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');

  // 1) Synced asset parity & cache bust
  assert.match(adminHtml, /\/fixfly-admin\.js\?v=20\d{6}[a-z0-9]*/, 'admin.html must bump script version');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);

  // 2) UI wiring: card button, detail modal button outside canAct, exported handlers
  assert.ok(adminJs.includes('id="td-edit-task-btn"'), 'Task Detail modal must include Edit Task button');
  assert.ok(adminJs.includes("FixflyAdmin.openEditTaskModal('${esc(b.id)}')"), 'Task card & modal must wire openEditTaskModal');
  assert.ok(adminJs.includes('openEditTaskModal,') && adminJs.includes('submitEditTask,'), 'Edit task handlers must be exported on FixflyAdmin');
  const editBtnIdx = adminJs.indexOf('id="td-edit-task-btn"');
  const canActIdx = adminJs.indexOf('${canAct ? `', editBtnIdx - 600);
  assert.ok(editBtnIdx > 0 && (canActIdx === -1 || editBtnIdx < canActIdx), 'Edit Task button must stay visible for ALL statuses including Completed and Cancelled');

  // 3) Create a pending booking with initial GPS coords
  const created = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'create',
      source: 'admin_manual',
      customerName: 'Initial Name',
      customerPhone: '9876543210',
      customerEmail: 'old@example.com',
      serviceAddress: 'Old Flat 101, Dadar West, Mumbai',
      city: 'Mumbai',
      pincode: '400028',
      locationLat: 19.076,
      locationLng: 72.8777,
      deviceCategory: 'Laptop',
      deviceModel: 'Dell Inspiron 14',
      issueSummary: 'Battery issue',
      preferredDate: '2026-12-31',
      preferredTime: '11:00 AM'
    }
  });
  assert.equal(created.status, 201);
  const pendingId = created.data.booking.id;

  // 4) Unauthenticated edit_booking must return 401
  const unauth = await reqJson('/api/bookings', {
    method: 'PATCH',
    body: { action: 'edit_booking', bookingId: pendingId, customerName: 'Hacker' }
  });
  assert.equal(unauth.status, 401);

  // 5) Validation checks (empty name, bad phone, bad email, bad pincode)
  const badName = await reqJson('/api/bookings', {
    method: 'PATCH', token: adminToken,
    body: { action: 'edit_booking', bookingId: pendingId, customerName: '   ' }
  });
  assert.equal(badName.status, 400);
  const badPhone = await reqJson('/api/bookings', {
    method: 'PATCH', token: adminToken,
    body: { action: 'edit_booking', bookingId: pendingId, customerPhone: '123' }
  });
  assert.equal(badPhone.status, 400);
  const badEmail = await reqJson('/api/bookings', {
    method: 'PATCH', token: adminToken,
    body: { action: 'edit_booking', bookingId: pendingId, customerEmail: 'not-an-email' }
  });
  assert.equal(badEmail.status, 400);
  const badPin = await reqJson('/api/bookings', {
    method: 'PATCH', token: adminToken,
    body: { action: 'edit_booking', bookingId: pendingId, pincode: '4000' }
  });
  assert.equal(badPin.status, 400);

  // 6) Edit pending booking details including address -> stale GPS coords must clear
  const editedPending = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'edit_booking',
      bookingId: pendingId,
      customerName: 'Updated Customer',
      customerPhone: '9988776655',
      customerEmail: 'NEW@EXAMPLE.COM',
      serviceAddress: 'New Tower 502, Thane West',
      city: 'Thane',
      pincode: '400601',
      deviceCategory: 'MacBook',
      deviceModel: 'MacBook Air M3',
      serviceTitle: 'MacBook Expert at Home',
      issueSummary: 'Screen replacement needed',
      preferredDate: '2027-01-05',
      preferredTime: '4:00 PM - 6:00 PM',
      adminAssignmentNote: 'Call before arriving'
    }
  });
  assert.equal(editedPending.status, 200);
  const b1 = editedPending.data.booking;
  assert.equal(b1.customerName, 'Updated Customer');
  assert.equal(b1.customerPhoneE164, '+919988776655');
  assert.equal(b1.customerPhone, '+91 9988776655');
  assert.equal(b1.customerEmail, 'new@example.com');
  assert.equal(b1.serviceAddress, 'New Tower 502, Thane West');
  assert.equal(b1.city, 'Thane');
  assert.equal(b1.pincode, '400601');
  assert.equal(b1.locationLat, null, 'Stale GPS latitude must clear when address changes');
  assert.equal(b1.locationLng, null, 'Stale GPS longitude must clear when address changes');
  assert.equal(b1.deviceCategory, 'MacBook');
  assert.equal(b1.deviceModel, 'MacBook Air M3');
  assert.equal(b1.serviceTitle, 'MacBook Expert at Home');
  assert.equal(b1.issueSummary, 'Screen replacement needed');
  assert.equal(b1.preferredDate, '2027-01-05');
  assert.equal(b1.preferredTime, '4:00 PM - 6:00 PM');
  assert.equal(b1.adminAssignmentNote, 'Call before arriving');
  assert.ok((b1.events || []).some(e => e.type === 'edited'), 'Edit audit event must be recorded');

  // Verify persistence via GET
  const fetched = await reqJson(`/api/bookings?bookingId=${encodeURIComponent(pendingId)}`, { token: adminToken });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.booking.customerName, 'Updated Customer');
  assert.equal(fetched.data.booking.customerPhoneE164, '+919988776655');
  assert.equal(fetched.data.booking.serviceAddress, 'New Tower 502, Thane West');

  // 7) Direct-complete a booking, then edit it -> linked invoice customer snapshot updates & PDF cache clears
  const directDone = await reqJson('/api/bookings', {
    method: 'POST',
    token: adminToken,
    body: {
      action: 'direct_complete',
      customerName: 'Invoice Old Name',
      customerPhone: '9123456789',
      customerEmail: 'invold@example.com',
      serviceAddress: 'Old Invoice Addr, Pune',
      deviceCategory: 'Laptop',
      deviceModel: 'Lenovo ThinkPad',
      resolutionNote: 'Replaced SSD',
      serviceCharge: 500,
      spares: [{ partName: 'NVMe SSD 512GB', quantity: 1, unitPrice: 3000, warrantyCode: '1_year' }],
      paymentMethod: 'UPI',
      markPaidInFull: true
    }
  });
  assert.equal(directDone.status, 201);
  const completedId = directDone.data.booking.id;
  const invId = directDone.data.booking.invoiceId;
  assert.ok(invId, 'Direct completed task must have linked invoice');

  const editedCompleted = await reqJson('/api/bookings', {
    method: 'PATCH',
    token: adminToken,
    body: {
      action: 'edit_booking',
      bookingId: completedId,
      customerName: 'Invoice New Name',
      customerPhone: '9000011111',
      customerEmail: 'invnew@example.com',
      serviceAddress: 'New Invoice Addr, Baner, Pune'
    }
  });
  assert.equal(editedCompleted.status, 200, 'Completed tasks must remain editable');
  assert.equal(editedCompleted.data.booking.customerName, 'Invoice New Name');
  assert.equal(editedCompleted.data.booking.customerPhoneE164, '+919000011111');
  assert.equal(editedCompleted.data.booking.customerEmail, 'invnew@example.com');
  assert.equal(editedCompleted.data.booking.serviceAddress, 'New Invoice Addr, Baner, Pune');
  assert.equal(editedCompleted.data.booking.invoice.customerName, 'Invoice New Name');
  assert.equal(editedCompleted.data.booking.invoice.customerPhone, '+91 9000011111');
  assert.equal(editedCompleted.data.booking.invoice.customerEmail, 'invnew@example.com');
  assert.equal(editedCompleted.data.booking.invoice.serviceAddress, 'New Invoice Addr, Baner, Pune');
  assert.equal(editedCompleted.data.booking.invoice.pdfFileId, null, 'Invoice PDF cache must invalidate so regenerated PDF shows updated details');
});

test('63. Inbound email webhook hardening (HTML-only text, replay protection, telemetry) & receive diagnostics', async () => {
  const crypto = require('crypto');
  const adminJs = fs.readFileSync(path.join(ROOT, 'fixfly-admin.js'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  const webhookJs = fs.readFileSync(path.join(ROOT, 'api', 'email-webhook.js'), 'utf8');

  // 1) Synced asset parity & cache bust
  assert.ok(adminHtml.includes('/fixfly-admin.js?v=20270102mail'));
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'fixfly-admin.js'), 'utf8'), adminJs);
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'admin.html'), 'utf8'), adminHtml);
  assert.equal(fs.readFileSync(path.join(ROOT, 'admin-app', 'src', 'main', 'assets', 'admin.html'), 'utf8'), adminHtml);

  // 2) UI & webhook wiring checks
  assert.ok(adminJs.includes('diagnoseEmailReceive') && adminJs.includes('Check Receive Setup'));
  assert.ok(adminJs.includes('htmlToReadableText(selected.html)'));
  assert.ok(adminJs.includes('email-receive-diag-box') && adminJs.includes('mail-receive-diag-box'));
  assert.ok(webhookJs.includes('SVIX_TOLERANCE_SECONDS') && webhookJs.includes("invalidateCollectionCache('mailMessages')"));

  // 3) Save valid signing secret & test Svix replay protection (expired timestamp -> 401)
  const secretBase64 = 'dGVzdF9zZWNyZXRfNjMwMA==';
  const whSecret = 'whsec_' + secretBase64;
  await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'save_integrations', integrations: { resendWebhookSecret: whSecret } }
  });

  const sign = (id, ts, raw) => crypto.createHmac('sha256', Buffer.from(secretBase64, 'base64')).update(`${id}.${ts}.${raw}`).digest('base64');

  const oldRaw = JSON.stringify({ type: 'email.received', data: { email_id: 'em_old_replay', from: 'test@example.com', to: ['info@fixfly.in'], subject: 'Old', text: 'Replay test' } });
  const oldTs = String(Math.floor(Date.now() / 1000) - 900); // 15 min old
  const replayResp = await fetch(`${baseUrl}/api/email-webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': 'msg_replay_01',
      'svix-timestamp': oldTs,
      'svix-signature': `v1,${sign('msg_replay_01', oldTs, oldRaw)}`
    },
    body: oldRaw
  });
  assert.equal(replayResp.status, 401, 'Expired Svix timestamp must be rejected');

  // 4) Valid HTML-only inbound email converts cleanly to full readable text & saves telemetry
  const longHtml = '<div><p>Hello Fixfly Support,</p><p>' + 'A'.repeat(240) + '</p><p>Thanks &amp; regards,<br>Customer</p></div>';
  const htmlPayload = JSON.stringify({
    type: 'email.received',
    data: {
      email_id: 'em_html_only_63',
      from: 'HTML Sender <html@example.com>',
      to: ['info@fixfly.in'],
      subject: 'HTML-only incoming check',
      html: longHtml
    }
  });
  const nowTs = String(Math.floor(Date.now() / 1000));
  const okResp = await fetch(`${baseUrl}/api/email-webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': 'msg_html_63',
      'svix-timestamp': nowTs,
      'svix-signature': `v1,${sign('msg_html_63', nowTs, htmlPayload)}`
    },
    body: htmlPayload
  });
  assert.equal(okResp.status, 200);
  const okJson = await okResp.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.mode, 'inbound');

  const mailRes = await reqJson('/api/admin?view=mail&folder=inbox&fresh=1', { token: adminToken });
  assert.equal(mailRes.status, 200);
  const savedMail = mailRes.data.messages.find(m => m.subject === 'HTML-only incoming check');
  assert.ok(savedMail, 'HTML-only incoming email must appear in inbox');
  assert.ok(savedMail.text.includes('Hello Fixfly Support,') && savedMail.text.includes('A'.repeat(240)) && savedMail.text.includes('Thanks & regards,'), 'HTML-only email body must be preserved as full readable plain text');
  assert.ok(!savedMail.text.includes('<p>') && !savedMail.text.includes('<div>'), 'Converted text must not contain HTML tags');
  assert.ok(mailRes.data.emailWebhookStatus && mailRes.data.emailWebhookStatus.lastInboundAt, 'Webhook receipt telemetry must be returned to admin');

  await reqJson('/api/admin', { method: 'POST', token: adminToken, body: { action: 'delete_email_permanent', id: savedMail.id } });

  // 5) diagnose_email_receive requires admin auth and never leaks secrets
  const unauthDiag = await reqJson('/api/admin', { method: 'POST', body: { action: 'diagnose_email_receive' } });
  assert.equal(unauthDiag.status, 401);

  const diagRes = await reqJson('/api/admin', {
    method: 'POST',
    token: adminToken,
    body: { action: 'diagnose_email_receive' }
  });
  assert.equal(diagRes.status, 200);
  assert.equal(diagRes.data.ok, true);
  assert.ok(Array.isArray(diagRes.data.checks) && diagRes.data.checks.length >= 2);
  assert.ok(!JSON.stringify(diagRes.data).includes(secretBase64), 'Diagnostics must never expose raw webhook secret');
});



