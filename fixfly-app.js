/* Fixfly Customer Platform Client (Bookings, Verified My Bookings, Standard Service Invoices, Warranty Claims, AMC) */
(function () {
  'use strict';

  const CUSTOMER_TOKEN_KEY = 'fixfly_customer_token';
  const STATE = {
    customer: null,
    bookings: [],
    activeTab: 'upcoming',
    loading: false,
    claimModalBooking: null,
    claimPhotos: [],
    publicSettings: null
  };

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInr(amount) {
    const n = Number(amount || 0);
    const safe = Number.isFinite(n) ? n : 0;
    return '₹' + safe.toLocaleString('en-IN', {
      minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function formatDate(str) {
    if (!str) return '—';
    const s = String(str);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const p = s.split('-').map(Number);
      return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12, 0, 0)).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    }
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s;
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }) + ' IST';
  }

  function getTodayYmd() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const y = parts.find(p => p.type === 'year').value;
    const m = parts.find(p => p.type === 'month').value;
    const d = parts.find(p => p.type === 'day').value;
    return y + '-' + m + '-' + d;
  }

  function getAuthHeaders(extra) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    try {
      const tok = sessionStorage.getItem(CUSTOMER_TOKEN_KEY);
      if (tok) headers['Authorization'] = 'Bearer ' + tok;
    } catch (e) {}
    return headers;
  }

  const API_BASE = (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:')
    ? 'https://fixfly.in'
    : '';

  function resolveApiUrl(url) {
    if (!url) return url;
    if (/^https?:\/\//i.test(url)) return url;
    return API_BASE + url;
  }

  async function apiFetch(url, options) {
    const opts = Object.assign({ credentials: 'include' }, options || {});
    opts.headers = getAuthHeaders(opts.headers);
    const resp = await fetch(resolveApiUrl(url), opts);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || ('Request failed (' + resp.status + ')'));
    }
    return data;
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file selected.'));
      if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
        return reject(new Error('Only JPG, PNG, or WEBP images are allowed.'));
      }
      if (file.size > 5 * 1024 * 1024) {
        return reject(new Error('Image size must be under 5 MB.'));
      }
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: reader.result, fileName: file.name || 'photo.jpg' });
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });
  }

  function statusBadgeClass(status) {
    const map = {
      'New': 'bg-sky-50 text-sky-700 border-sky-200',
      'Confirmed': 'bg-blue-50 text-brandBlue border-blue-200',
      'In Progress': 'bg-indigo-50 text-indigo-700 border-indigo-200',
      'Rescheduled': 'bg-amber-50 text-amber-800 border-amber-200',
      'Completed': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Cancelled': 'bg-rose-50 text-rose-700 border-rose-200',
      'Submitted': 'bg-sky-50 text-sky-700 border-sky-200',
      'Under Review': 'bg-amber-50 text-amber-800 border-amber-200',
      'Approved': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Rejected': 'bg-rose-50 text-rose-700 border-rose-200',
      'Resolved': 'bg-slate-100 text-slate-700 border-slate-300'
    };
    return map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  }

  // ==================== BOOKING MODAL ====================
  function openBookingModal(serviceName, servicePrice, serviceId, deviceCategory) {
    const modal = document.getElementById('custom-booking-modal');
    if (!modal) return;
    const form = document.getElementById('modal-booking-form');
    const resultEl = document.getElementById('modal-booking-result');
    const errEl = document.getElementById('modal-booking-error');
    if (form) form.classList.remove('hidden');
    if (resultEl) { resultEl.classList.add('hidden'); resultEl.innerHTML = ''; }
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }

    const titleEl = document.getElementById('modal-service-title');
    const badgeEl = document.getElementById('modal-service-badge');
    const nameIn = document.getElementById('modal-service-name');
    const priceIn = document.getElementById('modal-service-price');
    const idIn = document.getElementById('modal-service-id');
    const devSel = document.getElementById('modal-device-category');
    const dateIn = document.getElementById('modal-preferred-date');

    const svcTitle = serviceName || 'Doorstep Computer Repair';
    if (titleEl) titleEl.textContent = svcTitle;
    if (badgeEl) badgeEl.textContent = servicePrice ? ('Starting ' + servicePrice) : 'Doorstep Service Booking';
    if (nameIn) nameIn.value = svcTitle;
    if (priceIn) priceIn.value = servicePrice || '';
    if (idIn) idIn.value = serviceId || '';

    if (devSel) {
      let inferred = deviceCategory || '';
      if (!inferred) {
        const lower = svcTitle.toLowerCase();
        if (lower.includes('gaming')) inferred = 'Gaming PC';
        else if (lower.includes('all-in-one') || lower.includes('all in one')) inferred = 'All-in-One PC';
        else if (lower.includes('desktop') || lower.includes('workstation')) inferred = 'Desktop PC';
        else inferred = 'Laptop';
      }
      devSel.value = inferred;
    }

    if (dateIn) {
      const today = getTodayYmd();
      dateIn.min = today;
      if (!dateIn.value || dateIn.value < today) dateIn.value = today;
    }

    // Pre-fill customer profile if already signed in
    if (STATE.customer) {
      const cn = document.getElementById('modal-cust-name');
      const cp = document.getElementById('modal-cust-phone');
      const ce = document.getElementById('modal-cust-email');
      const ca = document.getElementById('modal-cust-area');
      if (cn && !cn.value) cn.value = STATE.customer.name || '';
      if (cp && !cp.value) cp.value = (STATE.customer.phoneDisplay || '').replace(/^\+91\s*/, '');
      if (ce && !ce.value) ce.value = STATE.customer.email || '';
      if (ca && !ca.value) ca.value = STATE.customer.address || '';
    }

    modal.classList.remove('hidden');
  }

  let bookingInFlight = false;
  async function submitBookingForm(event) {
    event.preventDefault();
    if (bookingInFlight) return;

    const btn = document.getElementById('modal-booking-submit-btn');
    const errEl = document.getElementById('modal-booking-error');
    const resultEl = document.getElementById('modal-booking-result');
    const form = document.getElementById('modal-booking-form');

    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }

    const payload = {
      action: 'create',
      source: 'customer_web',
      serviceId: (document.getElementById('modal-service-id') || {}).value || '',
      serviceTitle: (document.getElementById('modal-service-name') || {}).value || 'Doorstep Repair',
      customerName: ((document.getElementById('modal-cust-name') || {}).value || '').trim(),
      customerPhone: ((document.getElementById('modal-cust-phone') || {}).value || '').trim(),
      customerEmail: ((document.getElementById('modal-cust-email') || {}).value || '').trim(),
      deviceCategory: (document.getElementById('modal-device-category') || {}).value || 'Laptop',
      preferredDate: (document.getElementById('modal-preferred-date') || {}).value || getTodayYmd(),
      preferredTime: (document.getElementById('modal-preferred-slot') || {}).value || '12:00 PM - 3:00 PM',
      serviceAddress: ((document.getElementById('modal-cust-area') || {}).value || '').trim(),
      issueSummary: ((document.getElementById('modal-fault-desc') || {}).value || '').trim(),
      whatsappOptIn: Boolean((document.getElementById('modal-wa-optin') || { checked: true }).checked)
    };

    bookingInFlight = true;
    const origLabel = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Registering Booking...</span>';
    }

    try {
      const idemKey = 'cust_bkg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const data = await apiFetch('/api/bookings', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idemKey },
        body: JSON.stringify(payload)
      });

      if (data.customerToken) {
        try { sessionStorage.setItem(CUSTOMER_TOKEN_KEY, data.customerToken); } catch (e) {}
      }
      if (data.customer) STATE.customer = data.customer;

      if (typeof window.fixflyTrackConversionEvent === 'function') {
        window.fixflyTrackConversionEvent('booking_form_submit', {
          booking_code: data.booking && data.booking.bookingCode,
          service_name: payload.serviceTitle,
          device_category: payload.deviceCategory
        });
      }

      const b = data.booking || {};
      const waFallback = data.notifications && data.notifications.whatsapp && data.notifications.whatsapp.fallbackUrl;
      const emailSt = data.notifications && data.notifications.email ? data.notifications.email.status : 'skipped';
      const waSt = data.notifications && data.notifications.whatsapp ? data.notifications.whatsapp.status : 'skipped';

      if (form) {
        form.reset();
        form.classList.add('hidden');
      }
      if (resultEl) {
        resultEl.classList.remove('hidden');
        resultEl.innerHTML = `
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-3 text-left">
            <div class="flex items-center gap-2 text-emerald-800 font-extrabold text-sm">
              <span>✓</span>
              <span>Booking Registered Successfully</span>
            </div>
            <div class="bg-white rounded-xl p-3.5 border border-emerald-200/80 text-xs space-y-1.5 text-slate-700">
              <div><span class="text-slate-500">Booking ID:</span> <strong class="text-brandNavy font-mono">${esc(b.bookingCode)}</strong></div>
              <div><span class="text-slate-500">Device:</span> <strong>${esc(b.deviceCategory)}</strong> — ${esc(b.serviceTitle)}</div>
              <div><span class="text-slate-500">Scheduled Slot:</span> ${esc(formatDate(b.preferredDate))} • ${esc(b.preferredTime)}</div>
              <div><span class="text-slate-500">Status:</span> <span class="px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClass(b.status)}">${esc(b.status)}</span></div>
            </div>
            <div class="text-[11px] text-slate-600 space-y-0.5">
              <div>Email confirmation: <strong>${esc(emailSt === 'pending_config' ? 'Queued (email setup pending)' : emailSt)}</strong></div>
              <div>WhatsApp alert: <strong>${esc(waSt === 'pending_config' ? 'Manual chat available (API setup pending)' : waSt)}</strong></div>
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" onclick="closeCustomBookingModal(); navigate('my-bookings');" class="flex-1 bg-brandBlue hover:bg-[#0665af] text-white text-xs font-bold py-2.5 px-4 rounded-xl transition">
                Open My Bookings
              </button>
              ${waFallback ? `<a href="${esc(waFallback)}" target="_blank" rel="noopener" class="flex-1 text-center bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold py-2.5 px-4 rounded-xl transition">Chat on WhatsApp</a>` : ''}
            </div>
          </div>`;
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Could not submit booking. Please verify your details and try again.';
        errEl.classList.remove('hidden');
      }
    } finally {
      bookingInFlight = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origLabel || '<span>Confirm Doorstep Booking</span>';
      }
    }
  }

  // ==================== VERIFIED MY BOOKINGS ====================
  async function redeemUrlTokenIfPresent() {
    try {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('booking_token');
      if (!token) return false;

      const data = await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'redeem_link', token })
      });
      if (data.token) {
        try { sessionStorage.setItem(CUSTOMER_TOKEN_KEY, data.token); } catch (e) {}
      }
      STATE.customer = data.customer || null;

      // Remove one-time token from address bar immediately
      const cleanUrl = window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
      return true;
    } catch (err) {
      STATE.tokenError = err.message || 'Verification link is invalid or expired.';
      return false;
    }
  }

  async function loadMyBookingsData() {
    STATE.loading = true;
    renderMyBookings();
    try {
      const sessionRes = await apiFetch('/api/auth?scope=customer');
      if (!sessionRes.authenticated || !sessionRes.customer) {
        STATE.customer = null;
        STATE.bookings = [];
      } else {
        STATE.customer = sessionRes.customer;
        const bRes = await apiFetch('/api/bookings?scope=customer');
        STATE.bookings = Array.isArray(bRes.bookings) ? bRes.bookings : [];
      }
    } catch (err) {
      STATE.customer = null;
      STATE.bookings = [];
    } finally {
      STATE.loading = false;
      renderMyBookings();
    }
  }

  async function requestVerificationLink(event) {
    event.preventDefault();
    const phoneIn = document.getElementById('mb-verify-phone');
    const emailIn = document.getElementById('mb-verify-email');
    const msgEl = document.getElementById('mb-verify-msg');
    const btn = document.getElementById('mb-verify-btn');
    if (msgEl) { msgEl.classList.add('hidden'); msgEl.textContent = ''; }

    const phone = phoneIn ? phoneIn.value.trim() : '';
    const email = emailIn ? emailIn.value.trim() : '';
    if (!phone && !email) {
      if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold';
        msgEl.textContent = 'Enter your registered WhatsApp/mobile number or email address.';
      }
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Sending Secure Link...'; }
    try {
      const res = await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'request_link', phone, email })
      });
      if (msgEl) {
        msgEl.className = 'p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-brandNavy font-medium leading-relaxed';
        msgEl.textContent = res.message || 'If a matching booking exists, a single-use 15-minute access link has been dispatched.';
      }
    } catch (err) {
      if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold';
        msgEl.textContent = err.message || 'Unable to send verification link.';
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Send Single-Use Verification Link'; }
    }
  }

  async function logoutCustomer() {
    try {
      await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'logout', scope: 'customer' })
      });
    } catch (e) {}
    try { sessionStorage.removeItem(CUSTOMER_TOKEN_KEY); } catch (e) {}
    STATE.customer = null;
    STATE.bookings = [];
    renderMyBookings();
  }

  function setMyBookingsTab(tab) {
    STATE.activeTab = tab;
    renderMyBookings();
  }

  function renderBookingCard(b) {
    const isCompleted = b.status === 'Completed';
    const isCancelled = b.status === 'Cancelled';
    const rescheduleEvents = (b.events || []).filter(e => e.type === 'rescheduled');
    const items = Array.isArray(b.items) ? b.items : [];
    const claims = Array.isArray(b.warrantyClaims) ? b.warrantyClaims : [];

    const rescheduleHtml = rescheduleEvents.length > 0
      ? `<div class="mt-3 p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
          <div class="text-xs font-extrabold text-amber-900">Reschedule History (${rescheduleEvents.length})</div>
          ${rescheduleEvents.map(ev => `
            <div class="text-xs text-amber-950/90 space-y-1 border-t border-amber-200/70 pt-2 first:border-0 first:pt-0">
              <div><strong>New Slot:</strong> ${esc(formatDate(ev.newDate))} • ${esc(ev.newTime)} <span class="text-amber-700">(Previously: ${esc(formatDate(ev.oldDate))} ${esc(ev.oldTime)})</span></div>
              <div><strong>Reason:</strong> ${esc(ev.reason)}</div>
              ${Array.isArray(ev.images) && ev.images.length > 0 ? `
                <div class="flex flex-wrap gap-2 pt-1">
                  ${ev.images.map(img => `
                    <a href="${esc(img.url)}" target="_blank" rel="noopener" class="block border border-amber-300 rounded-xl overflow-hidden bg-white shadow-xs">
                      <img src="${esc(img.url)}" alt="${esc(img.fileName || 'Reschedule attachment')}" class="w-24 h-20 object-cover">
                    </a>
                  `).join('')}
                </div>` : ''}
            </div>
          `).join('')}
        </div>`
      : '';

    const completedDetailsHtml = isCompleted
      ? `<div class="mt-4 pt-4 border-t border-slate-200 space-y-3">
          <div class="flex flex-wrap gap-2">
            ${b.invoice ? `<a href="${esc(b.invoice.pdfUrl)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white text-xs font-bold transition">📄 View Invoice PDF</a>` : ''}
            <button type="button" onclick="FixflyPlatform.toggleSection('work-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition">🔧 View Work Details</button>
            <button type="button" onclick="FixflyPlatform.toggleSection('warranty-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue text-xs font-bold transition">🛡️ Spare Parts &amp; Warranty</button>
            ${b.hasEligibleWarranty ? `<button type="button" onclick="FixflyPlatform.openClaimModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition">✓ Claim Warranty</button>` : ''}
          </div>

          <div id="work-${esc(b.id)}" class="hidden p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2 text-slate-700">
            <div class="font-extrabold text-brandNavy">Work Performed &amp; Billing Summary</div>
            <div><strong>Resolution Note:</strong> ${esc(b.resolutionNote || 'Completed')}</div>
            <div><strong>Technician:</strong> ${esc(b.assignedEngineerName || 'Fixfly Engineer')}${b.assignedEngineerPhoneShared ? ' (' + esc(b.assignedEngineerPhoneShared) + ')' : ''}</div>
            <div><strong>Completed On:</strong> ${esc(formatDate(b.completedAt))}</div>
            <div class="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
              <div><span class="text-slate-500 block">Grand Total</span><strong>${esc(formatInr(b.grandTotal))}</strong></div>
              <div><span class="text-slate-500 block">Paid (${esc(b.paymentStatus)})</span><strong class="text-emerald-700">${esc(formatInr(b.amountPaid))}</strong></div>
              <div><span class="text-slate-500 block">Balance Due</span><strong class="${Number(b.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-brandNavy'}">${esc(formatInr(b.balanceDue))}</strong></div>
            </div>
          </div>

          <div id="warranty-${esc(b.id)}" class="hidden p-4 rounded-2xl bg-blue-50/50 border border-blue-200 text-xs space-y-2.5 text-slate-700">
            <div class="font-extrabold text-brandNavy">Spare Parts &amp; Individual Warranty Coverage</div>
            ${items.length === 0 ? '<div class="text-slate-500">No replacement spare parts were billed on this service.</div>' : `
              <div class="space-y-2">
                ${items.map(it => `
                  <div class="bg-white rounded-xl p-3 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div class="font-bold text-brandNavy">${esc(it.partName)} <span class="text-slate-500 font-normal">× ${esc(it.quantity)}</span></div>
                      <div class="text-[11px] text-slate-500">Rate: ${esc(formatInr(it.unitPrice))} • Line Total: <strong>${esc(formatInr(it.lineTotal))}</strong></div>
                    </div>
                    <div class="text-left sm:text-right">
                      <span class="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${it.warrantyValid ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}">
                        ${esc(it.warrantyLabel || 'No Warranty')} ${it.warrantyValid ? '• Active' : (it.warrantyCode && it.warrantyCode !== 'none' ? '• Expired' : '')}
                      </span>
                      ${it.warrantyExpiry ? `<div class="text-[11px] text-slate-500 mt-0.5">${esc(formatDate(it.warrantyStart))} → ${esc(formatDate(it.warrantyExpiry))}</div>` : ''}
                    </div>
                  </div>
                `).join('')}
              </div>`}
            <div class="bg-white rounded-xl p-3 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div class="font-bold text-brandNavy">Service / Labour Charge</div>
                <div class="text-[11px] text-slate-500">Amount: <strong>${esc(formatInr(b.serviceCharge))}</strong></div>
              </div>
              <div class="text-left sm:text-right">
                <span class="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${b.serviceWarrantyValid ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}">
                  ${esc(b.serviceWarrantyLabel || 'No Warranty')} ${b.serviceWarrantyValid ? '• Active' : ''}
                </span>
                ${b.serviceWarrantyExpiry ? `<div class="text-[11px] text-slate-500 mt-0.5">${esc(formatDate(b.serviceWarrantyStart))} → ${esc(formatDate(b.serviceWarrantyExpiry))}</div>` : ''}
              </div>
            </div>
          </div>

          ${claims.length > 0 ? `
            <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div class="text-xs font-extrabold text-brandNavy">Warranty Claims (${claims.length})</div>
              ${claims.map(c => `
                <div class="bg-white rounded-xl p-3 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div class="font-bold text-brandNavy">${esc(c.claimCode)} — ${esc(c.coveredItemName)}</div>
                    <div class="text-slate-600">${esc(c.claimReason)}</div>
                    ${c.adminDecisionNote ? `<div class="text-brandBlue font-medium mt-0.5">Fixfly Update: ${esc(c.adminDecisionNote)}</div>` : ''}
                  </div>
                  <span class="self-start sm:self-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${statusBadgeClass(c.status)}">${esc(c.status)}</span>
                </div>
              `).join('')}
            </div>` : ''}
        </div>`
      : '';

    const cancelledHtml = isCancelled
      ? `<div class="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
          <div><strong>Cancellation Reason:</strong> ${esc(b.cancellationReason || 'Cancelled')}</div>
          ${b.cancellationCustomerNote ? `<div><strong>Note:</strong> ${esc(b.cancellationCustomerNote)}</div>` : ''}
        </div>`
      : '';

    return `
      <div class="bg-white rounded-3xl p-5 sm:p-6 shadow-xs border border-slate-200 space-y-2">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono text-xs font-extrabold text-brandNavy bg-slate-100 px-2.5 py-1 rounded-lg">${esc(b.bookingCode)}</span>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClass(b.status)}">${esc(b.status)}</span>
              ${b.invoiceNumber ? `<span class="text-[11px] font-semibold text-slate-500">Invoice: ${esc(b.invoiceNumber)}</span>` : ''}
            </div>
            <h3 class="text-base sm:text-lg font-extrabold text-brandNavy font-heading mt-2">${esc(b.deviceCategory)} — ${esc(b.serviceTitle || 'Doorstep Repair')}</h3>
          </div>
          <div class="text-left sm:text-right text-xs text-slate-500">
            <div class="font-bold text-slate-700">${esc(formatDate(b.preferredDate))}</div>
            <div>${esc(b.preferredTime || '')}</div>
          </div>
        </div>
        <p class="text-xs sm:text-sm text-slate-600"><strong>Issue:</strong> ${esc(b.issueSummary)}</p>
        <p class="text-xs text-slate-500"><strong>Service Address:</strong> ${esc(b.serviceAddress)}</p>
        ${b.assignedEngineerName ? `<p class="text-xs text-slate-600"><strong>Assigned Engineer:</strong> ${esc(b.assignedEngineerName)}${b.assignedEngineerPhoneShared ? ' • ' + esc(b.assignedEngineerPhoneShared) : ''}</p>` : ''}
        ${rescheduleHtml}
        ${cancelledHtml}
        ${completedDetailsHtml}
      </div>`;
  }

  function renderMyBookings() {
    const root = document.getElementById('my-bookings-root');
    if (!root) return;

    if (STATE.loading) {
      root.innerHTML = `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500 font-semibold">Loading your verified bookings...</div>`;
      return;
    }

    if (!STATE.customer) {
      root.innerHTML = `
        <div class="bg-white rounded-3xl p-6 sm:p-8 shadow-sm border border-slate-200 max-w-xl mx-auto space-y-5">
          <div class="space-y-1">
            <div class="inline-flex items-center gap-1.5 text-xs font-bold text-brandBlue bg-blue-50 px-3 py-1 rounded-full border border-blue-200">🔒 Privacy-Protected Access</div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading mt-2">Verify to View Your Bookings</h2>
            <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
              To protect your address, invoices, and warranty records, Fixfly never exposes bookings from a phone number alone. Enter your registered WhatsApp/mobile number or email to receive a secure single-use verification link (valid 15 minutes).
            </p>
          </div>
          ${STATE.tokenError ? `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">${esc(STATE.tokenError)}</div>` : ''}
          <form onsubmit="FixflyPlatform.requestVerificationLink(event)" class="space-y-3.5">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Registered WhatsApp / Mobile Number</label>
              <input type="tel" id="mb-verify-phone" placeholder="10-digit mobile number" class="w-full text-sm bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-800">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Registered Email Address (Optional)</label>
              <input type="email" id="mb-verify-email" placeholder="name@example.com" class="w-full text-sm bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-800">
            </div>
            <div id="mb-verify-msg" class="hidden"></div>
            <button type="submit" id="mb-verify-btn" class="w-full bg-brandBlue hover:bg-[#0665af] text-white font-bold text-sm py-3 px-5 rounded-xl shadow transition">
              Send Single-Use Verification Link
            </button>
          </form>
          <div class="pt-3 border-t border-slate-100 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>New customer? Creating your first booking signs you in automatically.</span>
            <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Computer Repair', '₹199', 'laptop-repair', 'Laptop')" class="text-brandBlue font-bold hover:underline">Book Now →</button>
          </div>
        </div>`;
      return;
    }

    const upcoming = STATE.bookings.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status));
    const completed = STATE.bookings.filter(b => b.status === 'Completed');
    const cancelled = STATE.bookings.filter(b => b.status === 'Cancelled');

    let shown = upcoming;
    if (STATE.activeTab === 'completed') shown = completed;
    if (STATE.activeTab === 'cancelled') shown = cancelled;

    root.innerHTML = `
      <div class="space-y-5">
        <div class="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="text-xs text-slate-500">Verified Customer Session</div>
            <div class="text-base font-extrabold text-brandNavy">${esc(STATE.customer.name)} <span class="text-xs font-semibold text-slate-500">(${esc(STATE.customer.phoneDisplay || STATE.customer.email)})</span></div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="FixflyPlatform.loadMyBookingsData()" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">↻ Refresh</button>
            <button type="button" onclick="FixflyPlatform.logoutCustomer()" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 transition">Sign Out</button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <button type="button" onclick="FixflyPlatform.setMyBookingsTab('upcoming')" class="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${STATE.activeTab === 'upcoming' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            New / Upcoming Bookings (${upcoming.length})
          </button>
          <button type="button" onclick="FixflyPlatform.setMyBookingsTab('completed')" class="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${STATE.activeTab === 'completed' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            Completed Bookings (${completed.length})
          </button>
          ${cancelled.length > 0 ? `
            <button type="button" onclick="FixflyPlatform.setMyBookingsTab('cancelled')" class="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition ${STATE.activeTab === 'cancelled' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
              Cancelled (${cancelled.length})
            </button>` : ''}
        </div>

        ${shown.length === 0
          ? `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-3">
               <div class="text-sm font-bold text-slate-700">No bookings in this tab yet.</div>
               <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Computer Repair', '₹199', 'laptop-repair', 'Laptop')" class="px-5 py-2.5 rounded-xl bg-brandBlue text-white text-xs font-bold shadow">Book a Doorstep Repair</button>
             </div>`
          : `<div class="space-y-4">${shown.map(renderBookingCard).join('')}</div>`}
      </div>`;
  }

  function toggleSection(id) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden');
  }

  // ==================== WARRANTY CLAIM MODAL ====================
  function ensureClaimModalDom() {
    if (document.getElementById('fixfly-warranty-claim-modal')) return;
    const div = document.createElement('div');
    div.id = 'fixfly-warranty-claim-modal';
    div.className = 'fixed inset-0 bg-brandNavy/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 hidden overflow-y-auto';
    div.onclick = function (e) { if (e.target === div) closeClaimModal(); };
    div.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 relative my-6 space-y-4">
        <button type="button" onclick="FixflyPlatform.closeClaimModal()" class="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
        <div>
          <span class="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200">Active Warranty Coverage</span>
          <h3 class="text-xl font-extrabold text-brandNavy font-heading mt-2">Submit Warranty Claim</h3>
          <p id="wc-modal-subtitle" class="text-xs text-slate-500 mt-0.5"></p>
        </div>
        <form id="wc-claim-form" onsubmit="FixflyPlatform.submitWarrantyClaim(event)" class="space-y-3.5">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Select Covered Part / Service *</label>
            <select id="wc-item-select" required class="w-full text-xs sm:text-sm bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-slate-800"></select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Describe the Issue *</label>
            <textarea id="wc-reason" rows="3" required placeholder="Explain the issue noticed with the covered part..." class="w-full text-xs sm:text-sm bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-slate-800"></textarea>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Optional Photos (Max 2, JPG/PNG/WEBP up to 5 MB)</label>
            <input type="file" id="wc-photos-input" accept="image/jpeg,image/png,image/webp" multiple onchange="FixflyPlatform.handleClaimPhotosChange(this)" class="w-full text-xs text-slate-600">
            <div id="wc-photos-preview" class="flex flex-wrap gap-2 mt-2"></div>
          </div>
          <div id="wc-error" class="hidden p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold"></div>
          <button type="submit" id="wc-submit-btn" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm py-3 rounded-xl shadow transition">Submit Warranty Claim</button>
        </form>
      </div>`;
    document.body.appendChild(div);
  }

  function openClaimModal(bookingId) {
    const b = STATE.bookings.find(x => x.id === bookingId);
    if (!b) return;
    ensureClaimModalDom();
    STATE.claimModalBooking = b;
    STATE.claimPhotos = [];

    const sub = document.getElementById('wc-modal-subtitle');
    const sel = document.getElementById('wc-item-select');
    const err = document.getElementById('wc-error');
    const prev = document.getElementById('wc-photos-preview');
    const form = document.getElementById('wc-claim-form');
    if (form) form.reset();
    if (err) { err.classList.add('hidden'); err.textContent = ''; }
    if (prev) prev.innerHTML = '';
    if (sub) sub.textContent = 'Booking ' + b.bookingCode + ' • ' + b.deviceCategory;

    const options = [];
    (b.items || []).forEach(it => {
      if (it.warrantyValid) {
        options.push(`<option value="${esc(it.id)}">${esc(it.partName)} — ${esc(it.warrantyLabel)} (Valid till ${esc(formatDate(it.warrantyExpiry))})</option>`);
      }
    });
    if (b.serviceWarrantyValid) {
      options.push(`<option value="service">Service / Labour Coverage — ${esc(b.serviceWarrantyLabel)} (Valid till ${esc(formatDate(b.serviceWarrantyExpiry))})</option>`);
    }
    if (sel) sel.innerHTML = options.join('');
    document.getElementById('fixfly-warranty-claim-modal').classList.remove('hidden');
  }

  function closeClaimModal() {
    const el = document.getElementById('fixfly-warranty-claim-modal');
    if (el) el.classList.add('hidden');
    STATE.claimModalBooking = null;
    STATE.claimPhotos = [];
  }

  async function handleClaimPhotosChange(input) {
    const err = document.getElementById('wc-error');
    const prev = document.getElementById('wc-photos-preview');
    if (err) { err.classList.add('hidden'); err.textContent = ''; }
    STATE.claimPhotos = [];
    if (prev) prev.innerHTML = '';

    const files = Array.from(input.files || []);
    if (files.length > 2) {
      if (err) {
        err.textContent = 'Maximum 2 photos can be attached to a warranty claim.';
        err.classList.remove('hidden');
      }
      input.value = '';
      return;
    }

    try {
      for (const f of files) {
        const parsed = await fileToDataUrl(f);
        STATE.claimPhotos.push(parsed);
        if (prev) {
          prev.innerHTML += `<img src="${esc(parsed.dataUrl)}" alt="Preview" class="w-20 h-20 object-cover rounded-xl border border-slate-200">`;
        }
      }
    } catch (e) {
      if (err) {
        err.textContent = e.message;
        err.classList.remove('hidden');
      }
      STATE.claimPhotos = [];
      input.value = '';
    }
  }

  async function submitWarrantyClaim(event) {
    event.preventDefault();
    if (!STATE.claimModalBooking) return;
    const btn = document.getElementById('wc-submit-btn');
    const err = document.getElementById('wc-error');
    if (err) { err.classList.add('hidden'); err.textContent = ''; }

    const itemId = (document.getElementById('wc-item-select') || {}).value;
    const claimReason = ((document.getElementById('wc-reason') || {}).value || '').trim();
    if (btn) { btn.disabled = true; btn.textContent = 'Submitting Claim...'; }

    try {
      await apiFetch('/api/warranty', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: STATE.claimModalBooking.id,
          itemId,
          claimReason,
          photos: STATE.claimPhotos
        })
      });
      closeClaimModal();
      await loadMyBookingsData();
    } catch (e) {
      if (err) {
        err.textContent = e.message || 'Could not submit warranty claim.';
        err.classList.remove('hidden');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Submit Warranty Claim'; }
    }
  }

  // ==================== AMC ENQUIRY ====================
  async function submitAmcEnquiry(event) {
    event.preventDefault();
    const errEl = document.getElementById('amc-form-error');
    const okEl = document.getElementById('amc-form-success');
    const btn = document.getElementById('amc-submit-btn');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (okEl) { okEl.classList.add('hidden'); okEl.innerHTML = ''; }

    const checkedDevices = Array.from(document.querySelectorAll('input[name="amc-device-type"]:checked')).map(el => el.value);
    const notesRaw = ((document.getElementById('amc-notes') || {}).value || '').trim();
    const notes = (checkedDevices.length ? ('Devices: ' + checkedDevices.join(', ') + '. ') : '') + notesRaw;

    const payload = {
      action: 'amc_enquiry',
      name: ((document.getElementById('amc-name') || {}).value || '').trim(),
      companyName: ((document.getElementById('amc-company') || {}).value || '').trim(),
      phone: ((document.getElementById('amc-phone') || {}).value || '').trim(),
      email: ((document.getElementById('amc-email') || {}).value || '').trim(),
      city: ((document.getElementById('amc-city') || {}).value || '').trim(),
      deviceCount: ((document.getElementById('amc-count') || {}).value || '1') + ' Devices',
      notes
    };

    if (btn) { btn.disabled = true; btn.textContent = 'Submitting Enquiry...'; }
    try {
      const res = await apiFetch('/api/public', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const form = document.getElementById('amc-enquiry-form');
      if (form) form.reset();
      if (okEl) {
        okEl.classList.remove('hidden');
        okEl.innerHTML = `<div class="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
          ✓ Thank you! Your AMC enquiry (${esc(res.enquiry && res.enquiry.id)}) has been recorded. Our team will contact you with a customized proposal.
        </div>`;
      }
    } catch (e) {
      if (errEl) {
        errEl.textContent = e.message || 'Could not submit AMC enquiry.';
        errEl.classList.remove('hidden');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Submit AMC Enquiry'; }
    }
  }

  async function hydratePublicSettings() {
    try {
      const res = await apiFetch('/api/public');
      if (res && res.settings) {
        STATE.publicSettings = res.settings;
        const amcIntro = document.getElementById('amc-dynamic-intro');
        if (amcIntro && res.settings.amcIntro) {
          amcIntro.textContent = res.settings.amcIntro;
        }
      }
    } catch (e) {}
  }

  async function init() {
    hydratePublicSettings();
    const redeemed = await redeemUrlTokenIfPresent();
    if (redeemed && typeof window.navigate === 'function') {
      window.navigate('my-bookings', false);
    }
    if (window.location.pathname.toLowerCase().includes('my-bookings') || redeemed) {
      loadMyBookingsData();
    }
  }

  window.FixflyPlatform = {
    openBookingModal,
    submitBookingForm,
    loadMyBookingsData,
    loadMyBookingsView: loadMyBookingsData,
    loadAmcView: hydratePublicSettings,
    initMyBookings: loadMyBookingsData,
    requestVerificationLink,
    logoutCustomer,
    setMyBookingsTab,
    toggleSection,
    openClaimModal,
    closeClaimModal,
    handleClaimPhotosChange,
    submitWarrantyClaim,
    submitAmcEnquiry
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
