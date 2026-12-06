/* Fixfly Customer Platform Client (Firebase Google Auth, Fast Zero-Dropdown Booking, My Bookings, Invoices, Warranty Claims, AMC) */
(function () {
  'use strict';

  const CUSTOMER_TOKEN_KEY = 'fixfly_customer_token';
  const STATE = {
    customer: null,
    bookings: [],
    focusedBookingId: null,
    activeTab: 'all',
    loading: false,
    lookupError: '',
    tokenError: '',
    claimModalBooking: null,
    claimPhotos: [],
    publicSettings: null,
    selectedDevice: 'Laptop',
    heroSelectedDevice: 'Laptop',
    selectedIssues: [],
    dateMode: '',
    heroDateMode: '',
    customDate: ''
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
    if (!str) return 'Flexible / Earliest Available';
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

  function getIstYmd(offsetDays) {
    const d = new Date(Date.now() + Number(offsetDays || 0) * 86400000);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year').value;
    const m = parts.find(p => p.type === 'month').value;
    const day = parts.find(p => p.type === 'day').value;
    return y + '-' + m + '-' + day;
  }

  function getTodayYmd() {
    return getIstYmd(0);
  }

  function getTomorrowYmd() {
    return getIstYmd(1);
  }

  const CUSTOMER_CACHE_KEY = 'fixfly_customer_cache_v1';
  let livePollTimer = null;

  function saveCustomerToken(tok) {
    if (!tok) return;
    try { localStorage.setItem(CUSTOMER_TOKEN_KEY, tok); } catch (e) {}
    try { sessionStorage.setItem(CUSTOMER_TOKEN_KEY, tok); } catch (e) {}
  }

  function readCustomerToken() {
    try {
      const s = sessionStorage.getItem(CUSTOMER_TOKEN_KEY);
      if (s) return s;
    } catch (e) {}
    try {
      const l = localStorage.getItem(CUSTOMER_TOKEN_KEY);
      if (l) return l;
    } catch (e) {}
    return '';
  }

  function clearCustomerToken() {
    try { localStorage.removeItem(CUSTOMER_TOKEN_KEY); } catch (e) {}
    try { sessionStorage.removeItem(CUSTOMER_TOKEN_KEY); } catch (e) {}
    try { localStorage.removeItem(CUSTOMER_CACHE_KEY); } catch (e) {}
  }

  function saveCustomerCache(customer, bookings) {
    try {
      if (!customer) return;
      const payload = {
        customer,
        bookings: Array.isArray(bookings) ? bookings.slice(0, 30) : [],
        savedAt: Date.now()
      };
      localStorage.setItem(CUSTOMER_CACHE_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function readCustomerCache() {
    try {
      const raw = localStorage.getItem(CUSTOMER_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.customer) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function mergeBookingsLists(primaryList, fallbackList) {
    const map = new Map();
    (Array.isArray(fallbackList) ? fallbackList : []).forEach(b => {
      if (b && b.id) map.set(b.id, b);
    });
    (Array.isArray(primaryList) ? primaryList : []).forEach(b => {
      if (b && b.id) map.set(b.id, b);
    });
    const list = Array.from(map.values());
    list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    if (STATE.focusedBookingId) {
      list.sort((a, b) => (a.id === STATE.focusedBookingId ? -1 : (b.id === STATE.focusedBookingId ? 1 : 0)));
    }
    return list;
  }

  function getAuthHeaders(extra) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    const tok = readCustomerToken();
    if (tok) headers['Authorization'] = 'Bearer ' + tok;
    return headers;
  }

  const API_BASE = (typeof window !== 'undefined' && window.location && (window.location.protocol === 'file:' || window.location.hostname === 'appassets.androidplatform.net'))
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

  function googleIconSvg(sizeClass) {
    return '<svg class="' + (sizeClass || 'w-5 h-5') + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>' +
      '<path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/>' +
      '<path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/>' +
      '<path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>' +
      '</svg>';
  }

  function updateBottomNavBookingDot() {
    const dot = document.getElementById('bnav-booking-dot');
    if (!dot) return;
    const hasOpen = STATE.bookings.some(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status));
    dot.classList.toggle('hidden', !hasOpen);
  }

  function prefillBookingFormFromCustomer() {
    if (!STATE.customer) return;
    for (const prefix of ['modal', 'hero']) {
      const cn = document.getElementById(prefix + '-cust-name');
      const cp = document.getElementById(prefix + '-cust-phone');
      const ce = document.getElementById(prefix + '-cust-email');
      const ca = document.getElementById(prefix + '-cust-area');
      if (cn && !cn.value && STATE.customer.name && STATE.customer.name !== 'Fixfly Customer') cn.value = STATE.customer.name;
      if (cp && !cp.value && STATE.customer.phoneDisplay) cp.value = String(STATE.customer.phoneDisplay).replace(/^\+91\s*/, '');
      if (ce && !ce.value && STATE.customer.email) ce.value = STATE.customer.email;
      if (ca && !ca.value && STATE.customer.address) ca.value = STATE.customer.address;
    }
  }

  // ==================== EASY REAL BOOKING FORM (MODAL + DESKTOP HERO) ====================
  function selectBookingDevice(device, scope) {
    const p = scope === 'hero' ? 'hero' : 'modal';
    const norm = device === 'Desktop' ? 'Desktop PC' : (device === 'All-in-One' ? 'All-in-One PC' : (device || 'Laptop'));
    if (p === 'hero') STATE.heroSelectedDevice = norm;
    else STATE.selectedDevice = norm;

    const input = document.getElementById(p + '-device-category');
    if (input) input.value = norm;

    const padCls = p === 'hero' ? 'py-2 px-1.5' : 'py-2.5 px-1.5';
    document.querySelectorAll('#' + p + '-device-chips .ff-device-chip').forEach(btn => {
      const active = btn.getAttribute('data-device') === norm;
      btn.className = 'ff-device-chip flex flex-col items-center justify-center gap-0.5 ' + padCls + ' rounded-2xl text-[11px] font-bold transition active:scale-95 cursor-pointer ' +
        (active
          ? 'border-2 border-brandBlue bg-blue-50/80 text-brandNavy shadow-2xs'
          : 'border border-slate-200 bg-slate-50/80 hover:border-brandBlue/50 text-slate-700');
    });
  }

  function syncIssueChipStyles() {
    // Issue chips removed for streamlined optional issue field; kept for backwards safety.
  }

  function toggleBookingIssue() {
    // No-op: single optional issue text field is used instead of chips.
  }

  function selectBookingDateMode(mode, scope) {
    const p = scope === 'hero' ? 'hero' : 'modal';
    const currentMode = p === 'hero' ? STATE.heroDateMode : STATE.dateMode;
    let nextMode;
    if (currentMode === mode && mode !== 'custom') {
      nextMode = '';
    } else if (currentMode === 'custom' && mode === 'custom') {
      nextMode = '';
    } else {
      nextMode = mode || '';
    }
    if (p === 'hero') STATE.heroDateMode = nextMode;
    else STATE.dateMode = nextMode;

    const modeIn = document.getElementById(p + '-date-mode');
    const customWrap = document.getElementById(p + '-custom-date-wrap');
    const dateIn = document.getElementById(p + '-preferred-date');
    const labelEl = document.getElementById(p + '-selected-date-label');

    if (modeIn) modeIn.value = nextMode;

    const today = getTodayYmd();
    const tomorrow = getTomorrowYmd();
    if (dateIn) dateIn.min = today;

    if (nextMode === 'today') {
      if (dateIn) dateIn.value = today;
      if (customWrap) customWrap.classList.add('hidden');
      if (labelEl) { labelEl.textContent = 'Today (' + formatDate(today) + ')'; labelEl.className = 'text-[11px] font-bold text-brandBlue'; }
    } else if (nextMode === 'tomorrow') {
      if (dateIn) dateIn.value = tomorrow;
      if (customWrap) customWrap.classList.add('hidden');
      if (labelEl) { labelEl.textContent = 'Tomorrow (' + formatDate(tomorrow) + ')'; labelEl.className = 'text-[11px] font-bold text-brandBlue'; }
    } else if (nextMode === 'custom') {
      if (customWrap) customWrap.classList.remove('hidden');
      if (dateIn) {
        if (!dateIn.value || dateIn.value < today) dateIn.value = today;
        dateIn.onchange = function () {
          if (labelEl) {
            labelEl.textContent = dateIn.value ? formatDate(dateIn.value) : 'Same Day / Earliest';
            labelEl.className = dateIn.value ? 'text-[11px] font-bold text-brandBlue' : 'text-[11px] font-semibold text-slate-400';
          }
        };
        if (labelEl) { labelEl.textContent = formatDate(dateIn.value); labelEl.className = 'text-[11px] font-bold text-brandBlue'; }
        try { dateIn.focus(); } catch (e) {}
      }
    } else {
      if (dateIn) dateIn.value = '';
      if (customWrap) customWrap.classList.add('hidden');
      if (labelEl) { labelEl.textContent = 'Same Day / Earliest'; labelEl.className = 'text-[11px] font-semibold text-slate-400'; }
    }

    const chipSize = p === 'hero' ? 'py-1.5 px-2 text-[11px]' : 'py-2 px-2.5 text-xs';
    document.querySelectorAll('#' + p + '-date-chips .ff-date-chip').forEach(btn => {
      const active = btn.getAttribute('data-date-mode') === nextMode;
      btn.className = 'ff-date-chip ' + chipSize + ' rounded-xl font-bold transition active:scale-95 cursor-pointer ' +
        (active
          ? 'border-2 border-brandBlue bg-blue-50 text-brandBlue shadow-2xs'
          : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-brandBlue');
    });
  }

  function resetHeroBookingForm() {
    const form = document.getElementById('hero-booking-form');
    const resultEl = document.getElementById('hero-booking-result');
    const errEl = document.getElementById('hero-booking-error');
    if (resultEl) { resultEl.classList.add('hidden'); resultEl.innerHTML = ''; }
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (form) {
      form.classList.remove('hidden');
      form.reset();
    }
    selectBookingDevice('Laptop', 'hero');
    STATE.heroDateMode = '';
    selectBookingDateMode('', 'hero');
    prefillBookingFormFromCustomer();
  }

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

    const svcTitle = serviceName || 'Doorstep Laptop & Computer Repair';
    if (titleEl) titleEl.textContent = svcTitle;
    if (badgeEl) {
      badgeEl.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse"></span><span>' +
        esc(servicePrice ? ('Free Doorstep Visit • ' + servicePrice) : 'Free Doorstep Visit') + '</span>';
    }
    if (nameIn) nameIn.value = svcTitle;
    if (priceIn) priceIn.value = servicePrice || '';
    if (idIn) idIn.value = serviceId || '';

    let inferred = deviceCategory || '';
    if (!inferred) {
      const lower = svcTitle.toLowerCase();
      if (lower.includes('gaming')) inferred = 'Gaming PC';
      else if (lower.includes('all-in-one') || lower.includes('all in one')) inferred = 'All-in-One PC';
      else if (lower.includes('desktop') || lower.includes('workstation')) inferred = 'Desktop PC';
      else inferred = 'Laptop';
    }
    selectBookingDevice(inferred, 'modal');

    STATE.selectedIssues = [];
    STATE.dateMode = '';
    selectBookingDateMode('', 'modal');

    prefillBookingFormFromCustomer();

    modal.classList.remove('hidden');
  }

  let bookingInFlight = false;
  async function submitBookingForm(event, scope) {
    event.preventDefault();
    if (bookingInFlight) return;

    const p = scope === 'hero' ? 'hero' : 'modal';
    const btn = document.getElementById(p + '-booking-submit-btn');
    const errEl = document.getElementById(p + '-booking-error');
    const resultEl = document.getElementById(p + '-booking-result');
    const form = document.getElementById(p + '-booking-form');

    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }

    const extraNote = ((document.getElementById(p + '-fault-desc') || {}).value || '').trim();
    const combinedIssue = extraNote || 'Doorstep Inspection & Repair';

    const activeDateMode = p === 'hero' ? STATE.heroDateMode : STATE.dateMode;
    let preferredDate = '';
    if (activeDateMode === 'today') preferredDate = getTodayYmd();
    else if (activeDateMode === 'tomorrow') preferredDate = getTomorrowYmd();
    else if (activeDateMode === 'custom') preferredDate = ((document.getElementById(p + '-preferred-date') || {}).value || '').trim();

    const payload = {
      action: 'create',
      source: 'customer_web',
      serviceId: (document.getElementById(p + '-service-id') || {}).value || '',
      serviceTitle: (document.getElementById(p + '-service-name') || {}).value || 'Doorstep Laptop & Computer Repair',
      customerName: ((document.getElementById(p + '-cust-name') || {}).value || '').trim(),
      customerPhone: ((document.getElementById(p + '-cust-phone') || {}).value || '').trim(),
      customerEmail: ((document.getElementById(p + '-cust-email') || {}).value || '').trim(),
      deviceCategory: (document.getElementById(p + '-device-category') || {}).value || (p === 'hero' ? STATE.heroSelectedDevice : STATE.selectedDevice) || 'Laptop',
      preferredDate: preferredDate,
      preferredTime: preferredDate ? 'Flexible Slot' : 'Earliest Available',
      serviceAddress: ((document.getElementById(p + '-cust-area') || {}).value || '').trim(),
      issueSummary: combinedIssue,
      whatsappOptIn: Boolean((document.getElementById(p + '-wa-optin') || { checked: true }).checked)
    };

    bookingInFlight = true;
    const origLabel = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Confirming Booking...</span>';
    }

    try {
      const idemKey = 'cust_bkg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const data = await apiFetch('/api/bookings', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idemKey },
        body: JSON.stringify(payload)
      });

      if (data.customerToken) {
        saveCustomerToken(data.customerToken);
      }
      if (data.customer) STATE.customer = data.customer;
      if (data.booking && data.booking.id) STATE.focusedBookingId = data.booking.id;

      // Immediately show the newly created booking + any existing bookings in My Bookings
      const returnedList = Array.isArray(data.allBookings) && data.allBookings.length > 0
        ? data.allBookings
        : (data.booking ? [data.booking] : []);
      STATE.bookings = mergeBookingsLists(returnedList, STATE.bookings);
      if (STATE.customer) {
        saveCustomerCache(STATE.customer, STATE.bookings);
      }
      updateBottomNavBookingDot();
      renderMyBookings();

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

      // Refresh live bookings silently in background
      loadMyBookingsData({ silent: true }).catch(() => {});

      if (form) {
        form.reset();
        form.classList.add('hidden');
      }
      if (resultEl) {
        const viewBtnAction = p === 'hero'
          ? `navigate('my-bookings');`
          : `closeCustomBookingModal(); navigate('my-bookings');`;
        resultEl.classList.remove('hidden');
        resultEl.innerHTML = `
          <div class="rounded-2xl bg-emerald-50/90 border border-emerald-200 p-4 sm:p-5 space-y-3 text-left">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-emerald-800 font-extrabold text-sm">
                <span class="w-6 h-6 rounded-full bg-emerald-600 text-white inline-flex items-center justify-center text-xs shadow-xs">✓</span>
                <span>Booking Confirmed!</span>
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-white text-emerald-700 border border-emerald-200">Free Doorstep Visit</span>
            </div>
            <div class="bg-white rounded-2xl p-3.5 border border-emerald-200/80 text-center space-y-0.5 shadow-2xs">
              <div class="text-[10px] font-bold uppercase tracking-widest text-slate-400">Your Booking ID</div>
              <div class="text-xl font-mono font-extrabold text-brandNavy tracking-wide">${esc(b.bookingCode)}</div>
              <div class="text-[11px] font-semibold text-emerald-700">Same Day Visit &amp; Solution • No Fix No Fees</div>
            </div>
            <div class="bg-white rounded-xl p-3 border border-emerald-200/70 text-xs space-y-1 text-slate-700">
              <div><span class="text-slate-500">Device:</span> <strong>${esc(b.deviceCategory)}</strong></div>
              <div><span class="text-slate-500">Issue:</span> ${esc(b.issueSummary)}</div>
              <div><span class="text-slate-500">Visit Date:</span> <strong>${esc(b.preferredDate ? formatDate(b.preferredDate) : (b.preferredDateLabel || 'Same Day / Earliest Available'))}</strong></div>
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" onclick="${viewBtnAction}" class="flex-1 bg-brandBlue hover:bg-[#0665af] text-white text-xs font-extrabold py-2.5 px-4 rounded-xl shadow transition cursor-pointer">
                View My Booking →
              </button>
              ${p === 'hero'
                ? `<button type="button" onclick="FixflyPlatform.resetHeroBookingForm()" class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-brandNavy border border-slate-200 text-xs font-bold transition cursor-pointer">Book Another</button>`
                : (waFallback ? `<a href="${esc(waFallback)}" target="_blank" rel="noopener" class="flex-1 text-center bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold py-2.5 px-4 rounded-xl transition">WhatsApp Chat</a>` : '')}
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
        btn.innerHTML = origLabel || '<span>Confirm Booking</span>';
      }
    }
  }

  // ==================== MY BOOKING (NO LOGIN/SIGNUP — DIRECT VIEW TASK & INSTANT TRACK) ====================
  let pendingRedeemPromise = null;

  function extractUrlTrackToken() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const shortMatch = (window.location.pathname || '').match(/^\/t\/([^/?#]+)/i);
      const hashMatch = (window.location.hash || '').match(/^#\/?t\/([^/?#]+)/i);
      return (
        params.get('booking_token') ||
        params.get('track') ||
        params.get('code') ||
        (shortMatch ? decodeURIComponent(shortMatch[1]) : '') ||
        (hashMatch ? decodeURIComponent(hashMatch[1]) : '') ||
        ''
      ).trim();
    } catch (e) {
      return '';
    }
  }

  function ensureMyBookingsViewVisible() {
    if (typeof window.navigate === 'function') {
      try {
        window.navigate('my-bookings', false);
      } catch (e) {}
    }
    const mbView = document.getElementById('view-my-bookings');
    if (mbView && mbView.classList.contains('hidden')) {
      document.querySelectorAll('.spa-view').forEach(v => {
        v.classList.add('hidden');
        v.classList.remove('block');
      });
      mbView.classList.remove('hidden');
      mbView.classList.add('block');
    }
  }

  function scrollToFocusedBooking() {
    if (!STATE.focusedBookingId) return;
    setTimeout(() => {
      const card = document.getElementById('booking-card-' + STATE.focusedBookingId);
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  }

  async function redeemUrlTokenIfPresent() {
    const token = extractUrlTrackToken();
    if (!token) return false;
    if (pendingRedeemPromise) return pendingRedeemPromise;

    pendingRedeemPromise = (async () => {
      try {
        ensureMyBookingsViewVisible();
        STATE.loading = true;
        renderMyBookings();

        const data = await apiFetch('/api/auth', {
          method: 'POST',
          body: JSON.stringify({ action: 'redeem_link', token })
        });
        if (data.token) {
          saveCustomerToken(data.token);
        }
        STATE.customer = data.customer || null;
        STATE.focusedBookingId = data.bookingId || null;
        STATE.activeTab = 'all';
        if (Array.isArray(data.bookings) && data.bookings.length > 0) {
          STATE.bookings = mergeBookingsLists(data.bookings, STATE.bookings);
          if (STATE.customer) saveCustomerCache(STATE.customer, STATE.bookings);
        }
        STATE.tokenError = '';
        STATE.loading = false;

        try {
          window.history.replaceState({ view: 'my-bookings' }, '', '/my-bookings');
        } catch (e) {}

        ensureMyBookingsViewVisible();
        renderMyBookings();
        scrollToFocusedBooking();
        return true;
      } catch (err) {
        STATE.tokenError = err.message || 'Tracking link is invalid or expired.';
        STATE.loading = false;
        ensureMyBookingsViewVisible();
        renderMyBookings();
        return false;
      } finally {
        pendingRedeemPromise = null;
      }
    })();

    return pendingRedeemPromise;
  }

  async function loadMyBookingsData(opts) {
    const silent = Boolean(opts && opts.silent);
    if (extractUrlTrackToken() || pendingRedeemPromise) {
      await redeemUrlTokenIfPresent();
      if (STATE.customer && STATE.bookings.length > 0 && !silent) {
        updateBottomNavBookingDot();
        renderMyBookings();
        scrollToFocusedBooking();
        return;
      }
    }

    const cached = readCustomerCache();
    if (!STATE.customer && cached && cached.customer && readCustomerToken()) {
      STATE.customer = cached.customer;
      STATE.bookings = mergeBookingsLists(STATE.bookings, cached.bookings);
    }

    if (!silent) {
      STATE.loading = !STATE.customer || STATE.bookings.length === 0;
      renderMyBookings();
    }

    try {
      const sessionRes = await apiFetch('/api/auth?scope=customer');
      if (!sessionRes.authenticated || !sessionRes.customer) {
        if (!readCustomerToken()) {
          STATE.customer = null;
          STATE.bookings = [];
        }
      } else {
        STATE.customer = sessionRes.customer;
        const bRes = await apiFetch('/api/bookings?scope=customer');
        const serverList = Array.isArray(bRes.bookings) ? bRes.bookings : [];
        // Keep any cached records belonging to this exact customer merged with live server data
        const cachedForSameCustomer = (cached && cached.customer && cached.customer.id === STATE.customer.id)
          ? cached.bookings
          : [];
        const prevForSameCustomer = STATE.bookings.filter(b =>
          b.customerId === STATE.customer.id ||
          (STATE.customer.phoneE164 && b.customerPhoneE164 === STATE.customer.phoneE164) ||
          (STATE.customer.email && b.customerEmail && String(b.customerEmail).toLowerCase() === String(STATE.customer.email).toLowerCase())
        );
        STATE.bookings = mergeBookingsLists(serverList, mergeBookingsLists(prevForSameCustomer, cachedForSameCustomer));
        saveCustomerCache(STATE.customer, STATE.bookings);
      }
    } catch (err) {
      // Preserve already loaded bookings during transient network hiccups
      if (!STATE.customer && cached && cached.customer && readCustomerToken()) {
        STATE.customer = cached.customer;
        STATE.bookings = mergeBookingsLists(STATE.bookings, cached.bookings);
      }
    } finally {
      STATE.loading = false;
      updateBottomNavBookingDot();
      renderMyBookings();
      scrollToFocusedBooking();
    }
  }

  async function trackBookingsDirect(event) {
    event.preventDefault();
    const contactIn = document.getElementById('mb-track-contact');
    const msgEl = document.getElementById('mb-track-msg');
    const btn = document.getElementById('mb-track-btn');
    if (msgEl) { msgEl.classList.add('hidden'); msgEl.textContent = ''; }

    const contact = contactIn ? contactIn.value.trim() : '';
    if (!contact) {
      if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold';
        msgEl.textContent = 'Please enter your WhatsApp number or email ID.';
      }
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Finding Bookings...'; }
    try {
      const res = await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'track_bookings', contact })
      });
      if (res.found && res.token) {
        saveCustomerToken(res.token);
        STATE.customer = res.customer || null;
        if (res.bookingId) STATE.focusedBookingId = res.bookingId;
        const foundList = Array.isArray(res.bookings) ? res.bookings : [];
        STATE.bookings = mergeBookingsLists(foundList, []);
        if (STATE.customer) saveCustomerCache(STATE.customer, STATE.bookings);
        STATE.tokenError = '';
        updateBottomNavBookingDot();
        renderMyBookings();
        // Also perform background sync
        loadMyBookingsData({ silent: true }).catch(() => {});
      } else if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold';
        msgEl.textContent = 'No bookings found for this WhatsApp number or email ID. Tap Book Now to schedule a service!';
      }
    } catch (err) {
      if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold';
        msgEl.textContent = err.message || 'Unable to find bookings.';
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'View My Bookings'; }
    }
  }

  async function switchBookingLookup() {
    try {
      await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'logout', scope: 'customer' })
      });
    } catch (e) {}
    clearCustomerToken();
    STATE.customer = null;
    STATE.bookings = [];
    STATE.focusedBookingId = null;
    updateBottomNavBookingDot();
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
    const displayDate = b.preferredDate ? formatDate(b.preferredDate) : (b.preferredDateLabel || 'Flexible / Earliest Available');

    const rescheduleHtml = rescheduleEvents.length > 0
      ? `<div class="mt-3 p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
          <div class="text-xs font-extrabold text-amber-900">Reschedule History (${rescheduleEvents.length})</div>
          ${rescheduleEvents.map(ev => `
            <div class="text-xs text-amber-950/90 space-y-1 border-t border-amber-200/70 pt-2 first:border-0 first:pt-0 min-w-0">
              <div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>New Slot:</strong> ${esc(formatDate(ev.newDate))} • ${esc(ev.newTime)} <span class="text-amber-700">(Previously: ${esc(formatDate(ev.oldDate))} ${esc(ev.oldTime)})</span></div>
              <div class="break-words whitespace-pre-wrap" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Reason:</strong> ${esc(ev.reason)}</div>
              ${Array.isArray(ev.images) && ev.images.length > 0 ? `
                <div class="flex flex-wrap gap-2.5 pt-1.5">
                  ${ev.images.map((img, idx) => {
                    const imgSrc = resolveApiUrl(img.signedUrl || img.url);
                    const caption = img.fileName || ('Photo ' + (idx + 1));
                    return `
                      <button type="button" onclick="FixflyPlatform.openImageLightbox('${esc(imgSrc)}', '${esc(caption)}')" class="group relative block border border-amber-300 rounded-xl overflow-hidden bg-white shadow-xs hover:shadow-md transition cursor-pointer focus:outline-none">
                        <img src="${esc(imgSrc)}" alt="${esc(caption)}" loading="lazy" class="w-28 h-24 object-cover group-hover:scale-105 transition duration-200">
                        <span class="absolute bottom-1 right-1 bg-brandNavy/80 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md">View</span>
                      </button>`;
                  }).join('')}
                </div>` : ''}
            </div>
          `).join('')}
        </div>`
      : '';

    const completedDetailsHtml = isCompleted
      ? `<div class="mt-4 pt-4 border-t border-slate-100 space-y-3">
          <div class="flex flex-wrap gap-2">
            ${b.invoice ? `<a href="${esc(resolveApiUrl(b.invoice.pdfUrl))}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white text-xs font-bold transition">📄 Invoice PDF</a>` : ''}
            <button type="button" onclick="FixflyPlatform.toggleSection('work-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition">🔧 Work Details</button>
            <button type="button" onclick="FixflyPlatform.toggleSection('warranty-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue text-xs font-bold transition">🛡️ Warranty</button>
            ${b.hasEligibleWarranty ? `<button type="button" onclick="FixflyPlatform.openClaimModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition">✓ Claim Warranty</button>` : ''}
          </div>

          <div id="work-${esc(b.id)}" class="hidden p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2.5 text-slate-700 overflow-hidden min-w-0">
            <div class="font-extrabold text-brandNavy">Work Performed &amp; Billing Summary</div>
            <div class="space-y-1 min-w-0">
              <div class="font-bold text-slate-800">Resolution Note:</div>
              <div class="p-2.5 rounded-xl bg-white border border-slate-200/80 text-slate-700 leading-relaxed break-words whitespace-pre-wrap max-w-full" style="overflow-wrap:anywhere;word-break:break-word;">${esc(b.resolutionNote || 'Completed')}</div>
            </div>
            <div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Technician:</strong> ${esc(b.assignedEngineerName || 'Fixfly Engineer')}${b.assignedEngineerPhoneShared ? ' (' + esc(b.assignedEngineerPhoneShared) + ')' : ''}</div>
            <div><strong>Completed On:</strong> ${esc(formatDate(b.completedAt))}</div>
            <div class="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
              <div class="min-w-0"><span class="text-slate-500 block">Grand Total</span><strong>${esc(formatInr(b.grandTotal))}</strong></div>
              <div class="min-w-0"><span class="text-slate-500 block">Paid (${esc(b.paymentStatus)})</span><strong class="text-emerald-700">${esc(formatInr(b.amountPaid))}</strong></div>
              <div class="min-w-0"><span class="text-slate-500 block">Balance Due</span><strong class="${Number(b.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-brandNavy'}">${esc(formatInr(b.balanceDue))}</strong></div>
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
                    ${c.supportBookingCode ? `<div class="text-emerald-700 font-bold mt-1">🛡️ Support Booking Created: <span class="font-mono">${esc(c.supportBookingCode)}</span></div>` : ''}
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

    const isFocused = Boolean(STATE.focusedBookingId && STATE.focusedBookingId === b.id);
    const workSectionClass = isFocused ? '' : 'hidden';

    return `
      <div id="booking-card-${esc(b.id)}" class="bg-white rounded-3xl p-4 sm:p-5 shadow-xs hover:shadow-md border ${isFocused ? 'border-2 border-brandBlue ring-4 ring-brandBlue/10' : 'border-slate-200/90'} transition space-y-2.5 overflow-hidden min-w-0">
        ${isFocused ? `<div class="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-brandBlue bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">✓ Selected Booking Details</div>` : ''}
        <div class="flex flex-wrap items-start justify-between gap-2 min-w-0">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono text-xs font-extrabold text-brandNavy bg-slate-100 px-2.5 py-1 rounded-lg">${esc(b.bookingCode)}</span>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClass(b.status)}">${esc(b.status)}</span>
              ${(b.isWarrantySupport || b.bookingType === 'Warranty Support') ? `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">🛡️ Warranty Support${b.originalBookingCode ? ' • Ref ' + esc(b.originalBookingCode) : ''}</span>` : ''}
              ${b.invoiceNumber ? `<span class="text-[11px] font-semibold text-slate-500">${esc(b.invoiceNumber)}</span>` : ''}
            </div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading mt-2 break-words" style="overflow-wrap:anywhere;word-break:break-word;">${esc(b.deviceCategory)}${b.deviceModel ? ' • ' + esc(b.deviceModel) : ''} <span class="text-slate-400 font-normal">•</span> ${esc(b.serviceTitle || 'Doorstep Repair')}</h3>
          </div>
          <div class="text-left sm:text-right text-xs text-slate-500 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-100 shrink-0">
            <div class="font-bold text-slate-700">${esc(displayDate)}</div>
            ${b.preferredTime ? `<div class="text-[11px]">${esc(b.preferredTime)}</div>` : ''}
          </div>
        </div>
        <p class="text-xs sm:text-sm text-slate-600 break-words whitespace-pre-wrap" style="overflow-wrap:anywhere;word-break:break-word;"><strong class="text-slate-800">Issue:</strong> ${esc(b.issueSummary)}</p>
        ${b.serviceAddress ? `<p class="text-xs text-slate-500 break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong class="text-slate-700">Address:</strong> ${esc(b.serviceAddress)}</p>` : ''}
        ${b.assignedEngineerName ? `<p class="text-xs text-brandBlue font-semibold break-words" style="overflow-wrap:anywhere;word-break:break-word;">Engineer: ${esc(b.assignedEngineerName)}${b.assignedEngineerPhoneShared ? ' • ' + esc(b.assignedEngineerPhoneShared) : ''}</p>` : ''}
        ${rescheduleHtml}
        ${cancelledHtml}
        ${completedDetailsHtml
          .replace('id="work-' + esc(b.id) + '" class="hidden ', 'id="work-' + esc(b.id) + '" class="' + workSectionClass + ' ')
          .replace('id="warranty-' + esc(b.id) + '" class="hidden ', 'id="warranty-' + esc(b.id) + '" class="' + workSectionClass + ' ')}
      </div>`;
  }

  function renderMyBookings() {
    const root = document.getElementById('my-bookings-root');
    if (!root) return;

    if (STATE.loading) {
      root.innerHTML = `
        <div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-3">
          <div class="w-8 h-8 border-2 border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
          <div class="text-sm text-slate-500 font-semibold">Loading your bookings...</div>
        </div>`;
      return;
    }

    if (!STATE.customer) {
      root.innerHTML = `
        <div class="space-y-5 max-w-md mx-auto">
          <div class="bg-white rounded-3xl p-8 text-center border border-slate-200 shadow-xs space-y-4">
            <div class="w-14 h-14 rounded-2xl bg-blue-50 text-brandBlue flex items-center justify-center mx-auto fixfly-empty-anim">
              <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
            </div>
            <div class="space-y-1">
              <p class="fixfly-empty-anim text-lg font-extrabold text-brandNavy font-heading">Not booked any service yet..</p>
              <p class="text-xs text-slate-500">Book a doorstep engineer in 30 seconds — no login or signup needed.</p>
            </div>
            ${STATE.tokenError ? `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold text-left">${esc(STATE.tokenError)}</div>` : ''}
            <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Laptop & Computer Repair', '₹249', 'laptop-repair', 'Laptop')" class="fixfly-book-cta w-full bg-gradient-to-r from-brandBlue to-brandSky text-white font-extrabold text-sm py-3.5 px-5 rounded-2xl shadow-md transition">
              Book Now →
            </button>
          </div>

          <div class="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
            <div class="text-xs font-extrabold text-brandNavy">Already booked? Track your booking</div>
            <form onsubmit="FixflyPlatform.trackBookingsDirect(event)" class="space-y-2.5">
              <input type="text" id="mb-track-contact" placeholder="Enter Your WhatsApp Number or Email ID" autocomplete="tel email" class="w-full text-xs sm:text-sm bg-slate-50 border border-slate-300 focus:border-brandBlue focus:outline-none rounded-xl px-3.5 py-3 text-slate-800">
              <div id="mb-track-msg" class="hidden"></div>
              <button type="submit" id="mb-track-btn" class="w-full bg-brandNavy hover:bg-slate-800 text-white font-bold text-xs py-3 px-4 rounded-xl transition cursor-pointer">
                View My Bookings
              </button>
            </form>
          </div>
        </div>`;
      return;
    }

    const totalCount = STATE.bookings.length;
    const upcoming = STATE.bookings.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status));
    const completed = STATE.bookings.filter(b => b.status === 'Completed');
    const cancelled = STATE.bookings.filter(b => b.status === 'Cancelled');

    const avatar = '<div class="w-10 h-10 rounded-full bg-brandBlue text-white font-extrabold text-sm flex items-center justify-center">' + esc((STATE.customer.name || 'C').charAt(0).toUpperCase()) + '</div>';

    if (totalCount === 0) {
      root.innerHTML = `
        <div class="space-y-5">
          <div class="bg-white rounded-2xl p-4 border border-slate-200 flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              ${avatar}
              <div class="min-w-0">
                <div class="text-sm font-extrabold text-brandNavy truncate">${esc(STATE.customer.name || 'Fixfly Customer')}</div>
                <div class="text-xs text-slate-500 truncate">${esc(STATE.customer.phoneDisplay || STATE.customer.email || '')}</div>
              </div>
            </div>
            <button type="button" onclick="FixflyPlatform.switchBookingLookup()" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex-shrink-0 transition">Change</button>
          </div>

          <div class="bg-white rounded-3xl p-10 sm:p-14 text-center border border-slate-200 shadow-xs space-y-5">
            <div class="w-16 h-16 rounded-2xl bg-blue-50 text-brandBlue flex items-center justify-center mx-auto fixfly-empty-anim">
              <svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
            </div>
            <div class="space-y-1.5">
              <p class="fixfly-empty-anim text-lg sm:text-xl font-extrabold text-brandNavy font-heading">Not booked any service yet..</p>
              <p class="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto">Book a doorstep technician in 30 seconds and track every update right here.</p>
            </div>
            <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Laptop & Computer Repair', '₹249', 'laptop-repair', 'Laptop')" class="fixfly-book-cta inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-2xl bg-gradient-to-r from-brandBlue to-brandSky text-white text-sm font-extrabold shadow-lg hover:shadow-xl active:scale-95 transition">
              <span>Book Now</span>
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 7l5 5m0 0l-5 5m5-5H6"/></svg>
            </button>
          </div>
        </div>`;
      return;
    }

    let shown = STATE.bookings.slice();
    if (STATE.activeTab === 'upcoming') shown = upcoming.slice();
    if (STATE.activeTab === 'completed') shown = completed.slice();
    if (STATE.activeTab === 'cancelled') shown = cancelled.slice();
    if (STATE.focusedBookingId) {
      shown.sort((a, b) => (a.id === STATE.focusedBookingId ? -1 : b.id === STATE.focusedBookingId ? 1 : 0));
    }

    root.innerHTML = `
      <div class="space-y-5">
        <div class="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            ${avatar}
            <div class="min-w-0">
              <div class="text-sm sm:text-base font-extrabold text-brandNavy truncate">${esc(STATE.customer.name || 'Fixfly Customer')}</div>
              <div class="text-xs text-slate-500 truncate">${esc(STATE.customer.phoneDisplay || STATE.customer.email || '')}</div>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Laptop & Computer Repair', '₹249', 'laptop-repair', 'Laptop')" class="px-3.5 py-2 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white text-xs font-bold shadow-xs transition">+ Book Now</button>
            <button type="button" onclick="FixflyPlatform.loadMyBookingsData()" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">↻</button>
            <button type="button" onclick="FixflyPlatform.switchBookingLookup()" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">Switch</button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          <button type="button" onclick="FixflyPlatform.setMyBookingsTab('all')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${STATE.activeTab === 'all' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            All (${totalCount})
          </button>
          <button type="button" onclick="FixflyPlatform.setMyBookingsTab('upcoming')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${STATE.activeTab === 'upcoming' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            Active (${upcoming.length})
          </button>
          <button type="button" onclick="FixflyPlatform.setMyBookingsTab('completed')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${STATE.activeTab === 'completed' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
            Completed (${completed.length})
          </button>
          ${cancelled.length > 0 ? `
            <button type="button" onclick="FixflyPlatform.setMyBookingsTab('cancelled')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${STATE.activeTab === 'cancelled' ? 'bg-brandBlue text-white shadow' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'}">
              Cancelled (${cancelled.length})
            </button>` : ''}
        </div>

        ${shown.length === 0
          ? `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-3">
               <div class="text-sm font-bold text-slate-700">No bookings in this filter.</div>
               <button type="button" onclick="FixflyPlatform.openBookingModal('Doorstep Laptop & Computer Repair', '₹249', 'laptop-repair', 'Laptop')" class="px-5 py-2.5 rounded-xl bg-brandBlue text-white text-xs font-bold shadow">Book Now</button>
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
      const res = await apiFetch('/api/warranty', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: STATE.claimModalBooking.id,
          itemId,
          claimReason,
          photos: STATE.claimPhotos
        })
      });
      if (res && res.supportBooking && res.supportBooking.id) {
        STATE.focusedBookingId = res.supportBooking.id;
      }
      closeClaimModal();
      await loadMyBookingsData();
      focusSelectedBookingCard();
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

  function startLiveBookingSync() {
    if (livePollTimer) return;
    livePollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!STATE.customer && !readCustomerToken()) return;
      const viewEl = document.getElementById('view-my-bookings');
      if (viewEl && !viewEl.classList.contains('hidden')) {
        loadMyBookingsData({ silent: true }).catch(() => {});
      }
    }, 15000);
    window.addEventListener('focus', () => {
      const viewEl = document.getElementById('view-my-bookings');
      if (viewEl && !viewEl.classList.contains('hidden') && (STATE.customer || readCustomerToken())) {
        loadMyBookingsData({ silent: true }).catch(() => {});
      }
    });
  }

  async function init() {
    const hasTrackToken = Boolean(extractUrlTrackToken());
    const isMyBookingsPath = (window.location.pathname || '').toLowerCase().includes('my-bookings')
      || (window.location.pathname || '').toLowerCase().startsWith('/t/')
      || (window.location.hash || '').toLowerCase().includes('my-bookings');

    // Run public settings in parallel without blocking tracking link redemption!
    hydratePublicSettings().catch(() => {});

    if (hasTrackToken || isMyBookingsPath) {
      ensureMyBookingsViewVisible();
    }

    const redeemed = hasTrackToken ? await redeemUrlTokenIfPresent() : false;
    if (redeemed) {
      ensureMyBookingsViewVisible();
      updateBottomNavBookingDot();
    } else if (isMyBookingsPath) {
      await loadMyBookingsData();
    } else if (readCustomerToken()) {
      await loadMyBookingsData({ silent: true });
    }
    prefillBookingFormFromCustomer();
    startLiveBookingSync();
  }

  function openImageLightbox(url, caption) {
    if (!url) return;
    let lb = document.getElementById('fixfly-image-lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'fixfly-image-lightbox';
      lb.className = 'fixed inset-0 z-[95] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4';
      lb.onclick = function (e) { if (e.target === lb) lb.classList.add('hidden'); };
      document.body.appendChild(lb);
    }
    lb.innerHTML = `
      <div class="relative max-w-2xl w-full bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200">
        <div class="flex items-center justify-between px-4 py-3 bg-brandNavy text-white">
          <span class="text-xs font-bold truncate">${esc(caption || 'Attachment Photo')}</span>
          <div class="flex items-center gap-2">
            <a href="${esc(url)}" target="_blank" rel="noopener" class="text-[11px] font-bold text-sky-300 hover:underline">Open Full ↗</a>
            <button type="button" onclick="document.getElementById('fixfly-image-lightbox').classList.add('hidden')" aria-label="Close" class="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold text-xs cursor-pointer">✕</button>
          </div>
        </div>
        <div class="bg-slate-900 flex items-center justify-center p-2 max-h-[78vh]">
          <img src="${esc(url)}" alt="${esc(caption || 'Photo')}" class="max-h-[74vh] max-w-full object-contain rounded-xl">
        </div>
      </div>`;
    lb.classList.remove('hidden');
  }

  window.FixflyPlatform = {
    openBookingModal,
    selectBookingDevice,
    toggleBookingIssue,
    selectBookingDateMode,
    resetHeroBookingForm,
    submitBookingForm,
    loadMyBookingsData,
    loadMyBookingsView: loadMyBookingsData,
    loadAmcView: hydratePublicSettings,
    initMyBookings: loadMyBookingsData,
    trackBookingsDirect,
    switchBookingLookup,
    setMyBookingsTab,
    toggleSection,
    openImageLightbox,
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
