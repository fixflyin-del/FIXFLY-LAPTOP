/* Fixfly Customer Platform Client (Firebase Google Auth, Fast Zero-Dropdown Booking, My Bookings, Invoices, Warranty Claims, AMC) */
(function () {
  'use strict';

  const CUSTOMER_TOKEN_KEY = 'fixfly_customer_token';
  const STATE = {
    customer: null,
    bookings: [],
    focusedBookingId: null,
    activeTab: 'new',
    loading: false,
    lookupError: '',
    tokenError: '',
    loadError: '',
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

  function getAuthHeaders(extra, options) {
    const omitContentType = Boolean(options && options.omitContentType);
    const headers = Object.assign(
      omitContentType ? { 'Accept': 'application/json' } : { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      extra || {}
    );
    const skipAuth = options && options.skipAuth;
    if (!skipAuth) {
      const rawTok = readCustomerToken();
      const tok = rawTok ? String(rawTok).trim().replace(/[\r\n]+/g, '') : '';
      if (tok && tok.length <= 2048) headers['Authorization'] = 'Bearer ' + tok;
    }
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

  function extractApiError(data, fallback) {
    if (!data) return fallback;
    const raw = data.error !== undefined ? data.error : data.message;
    if (!raw) return fallback;
    if (typeof raw === 'string') {
      const t = raw.trim();
      return (!t || t === '[object Object]') ? fallback : t;
    }
    if (typeof raw === 'object') {
      const msg = raw.message || raw.error || raw.detail || '';
      if (typeof msg === 'string' && msg.trim() && msg.trim() !== '[object Object]') return msg.trim();
      return fallback;
    }
    const s = String(raw).trim();
    return (!s || s === '[object Object]') ? fallback : s;
  }

  let edgeChallengePromise = null;
  let edgeSessionWarmed = false;

  function isSameOriginWeb() {
    return typeof window !== 'undefined' &&
      typeof document !== 'undefined' &&
      window.location &&
      (window.location.protocol === 'https:' || window.location.protocol === 'http:') &&
      window.location.hostname !== 'appassets.androidplatform.net';
  }

  function solveVercelChallengeInBrowser() {
    if (!isSameOriginWeb() || !document.body) return Promise.resolve(false);
    if (edgeChallengePromise) return edgeChallengePromise;

    edgeChallengePromise = new Promise(resolve => {
      let done = false;
      let frame = null;
      let pollTimer = null;
      let hardTimer = null;

      function finish(ok) {
        if (done) return;
        done = true;
        if (pollTimer) clearTimeout(pollTimer);
        if (hardTimer) clearTimeout(hardTimer);
        if (frame && frame.parentNode) {
          try { frame.parentNode.removeChild(frame); } catch (e) {}
        }
        if (ok) edgeSessionWarmed = true;
        edgeChallengePromise = null;
        resolve(ok);
      }

      try {
        frame = document.createElement('iframe');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0;left:-9999px;top:-9999px;';
        frame.src = '/api/health?ping=1&_vc=' + Date.now();
        document.body.appendChild(frame);
      } catch (e) {
        finish(false);
        return;
      }

      let checks = 0;
      async function probeClearance() {
        if (done) return;
        checks += 1;
        try {
          const r = await fetch('/api/health?ping=1&_vc_chk=' + Date.now(), {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: { 'Accept': 'application/json' }
          });
          if (r.ok) {
            const j = await r.json().catch(() => null);
            if (j && j.ok) {
              finish(true);
              return;
            }
          }
        } catch (e) {}
        if (!done && checks < 7) {
          pollTimer = setTimeout(probeClearance, 600);
        }
      }

      pollTimer = setTimeout(probeClearance, 650);
      hardTimer = setTimeout(() => finish(false), 4500);
    });

    return edgeChallengePromise;
  }

  function warmEdgeSessionSilently() {
    if (edgeSessionWarmed || !isSameOriginWeb()) return;
    fetch('/api/health?ping=1', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Accept': 'application/json' }
    }).then(r => {
      if (r.ok) {
        edgeSessionWarmed = true;
      } else if (r.status === 403 || r.status === 429) {
        solveVercelChallengeInBrowser().catch(() => {});
      }
    }).catch(() => {});
  }

  async function apiFetch(url, options) {
    const baseOpts = Object.assign({ credentials: 'include', cache: 'no-store' }, options || {});
    const timeoutMs = Number(baseOpts.timeoutMs || 18000);
    const skipAuth = Boolean(baseOpts.skipAuth);
    const omitContentType = Boolean(baseOpts.omitContentType);
    const maxAttempts = Number(baseOpts.maxAttempts || 2);
    delete baseOpts.timeoutMs;
    delete baseOpts.skipAuth;
    delete baseOpts.omitContentType;
    delete baseOpts.maxAttempts;

    const fullUrl = resolveApiUrl(url);
    let lastErr = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const opts = Object.assign({}, baseOpts);
      opts.headers = getAuthHeaders(baseOpts.headers, { skipAuth, omitContentType });

      let controller = null;
      let timer = null;
      if (typeof AbortController !== 'undefined' && !opts.signal && timeoutMs > 0) {
        controller = new AbortController();
        opts.signal = controller.signal;
        timer = setTimeout(() => {
          try { controller.abort(); } catch (e) {}
        }, timeoutMs);
      }

      try {
        const resp = await fetch(fullUrl, opts);
        if (timer) clearTimeout(timer);
        const text = await resp.text();
        let data = {};
        let isJson = false;
        if (text) {
          try {
            data = JSON.parse(text);
            isJson = Boolean(data && typeof data === 'object');
          } catch (e) {
            data = {};
          }
        }

        if (!resp.ok) {
          const mitigated = resp.headers && resp.headers.get ? resp.headers.get('x-vercel-mitigated') : '';
          const challengeObj = data && data.error && typeof data.error === 'object' && String(data.error.code || '').toLowerCase() === 'challenge';
          const isEdgeChallenge = Boolean(mitigated) || challengeObj || ((resp.status === 403 || resp.status === 429) && (!isJson || data.ok === undefined));

          if (isEdgeChallenge && attempt < maxAttempts) {
            await solveVercelChallengeInBrowser();
            await new Promise(r => setTimeout(r, 450));
            continue;
          }

          if (isEdgeChallenge) {
            throw new Error('Security check interrupted the request. Please refresh this page once and tap Confirm Booking again.');
          }

          throw new Error(extractApiError(data, 'Request failed (' + resp.status + ')'));
        }

        edgeSessionWarmed = true;
        return data;
      } catch (err) {
        if (timer) clearTimeout(timer);
        if (err && err.name === 'AbortError') {
          lastErr = new Error('Request timed out. Please tap Refresh to try again.');
        } else {
          lastErr = err;
        }
        const isNetErr = err && (err.name === 'TypeError' || /failed to fetch|load failed|networkerror/i.test(String(err.message || '')));
        if (isNetErr && attempt < maxAttempts) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr || new Error('Request failed. Please try again.');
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

  function isNewOrActiveStatus(status) {
    const s = String(status || '').trim();
    return s !== 'Completed' && s !== 'Cancelled';
  }

  function updateBottomNavBookingDot() {
    const dot = document.getElementById('bnav-booking-dot');
    if (!dot) return;
    const hasOpen = STATE.bookings.some(b => isNewOrActiveStatus(b.status));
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
    warmEdgeSessionSilently();

    modal.classList.remove('hidden');

    // Automatically fetch exact GPS address, city & pincode whenever user clicks Book Now
    autoDetectBookingLocation('modal', { force: false });
  }

  function setGeoStatus(scope, text, tone) {
    const el = document.getElementById(scope + '-geo-status');
    if (!el) return;
    const colorCls = tone === 'ok'
      ? 'text-emerald-700'
      : (tone === 'err' ? 'text-amber-700' : (tone === 'loading' ? 'text-brandBlue' : 'text-slate-500'));
    el.className = 'text-[10px] font-semibold flex items-center gap-1 truncate ' + colorCls;
    const icon = tone === 'ok' ? '✓' : (tone === 'err' ? '!' : (tone === 'loading' ? '◌' : '📍'));
    el.innerHTML = '<span>' + icon + '</span><span class="truncate">' + esc(text) + '</span>';
  }

  function bindAddressEditGuards(scope) {
    ['area', 'city', 'pincode'].forEach(suffix => {
      const el = document.getElementById(scope + '-cust-' + suffix);
      if (!el || el.dataset.editGuardBound === '1') return;
      el.dataset.editGuardBound = '1';
      el.addEventListener('input', () => {
        el.dataset.userEdited = el.value.trim() ? '1' : '';
        el.dataset.autoFilled = '';
      });
    });
  }

  function requestGpsPosition() {
    return new Promise((resolve, reject) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return reject(new Error('GPS not supported on this device.'));
      }
      const onFallbackErr = (err2) => reject(err2 || new Error('Unable to detect location.'));
      const onHighErr = (err1) => {
        // Permission denied — don't retry needlessly
        if (err1 && err1.code === 1) return reject(err1);
        navigator.geolocation.getCurrentPosition(resolve, onFallbackErr, {
          enableHighAccuracy: false,
          timeout: 7000,
          maximumAge: 60000
        });
      };
      navigator.geolocation.getCurrentPosition(resolve, onHighErr, {
        enableHighAccuracy: true,
        timeout: 6000,
        maximumAge: 15000
      });
    });
  }

  function extractIndianPincode(text) {
    const m = String(text || '').match(/\b([1-9]\d{5})\b/);
    return m ? m[1] : '';
  }

  async function reverseGeocodeCoords(lat, lng) {
    let addressLine = '';
    let city = '';
    let pincode = '';
    let provider = '';
    let googleError = '';

    // 1. Primary: Google Maps Geocoding API via secure server proxy (uses apiFetch so Vercel clearance cookies & 403 challenge retry work seamlessly)
    try {
      const gmPath = '/api/public?view=reverse_geocode&lat=' + encodeURIComponent(lat) + '&lng=' + encodeURIComponent(lng);
      const gm = await apiFetch(gmPath, {
        method: 'GET',
        skipAuth: true,
        omitContentType: true,
        timeoutMs: 9500,
        maxAttempts: 2
      });
      if (gm && gm.ok && gm.provider === 'google_maps') {
        addressLine = String(gm.addressLine || gm.formattedAddress || '').trim();
        city = String(gm.city || '').trim();
        const gmPin = String(gm.pincode || '').replace(/\D/g, '');
        if (/^[1-9]\d{5}$/.test(gmPin)) {
          pincode = gmPin;
        } else {
          pincode = extractIndianPincode(addressLine);
        }
        if (addressLine || city || pincode) provider = 'google_maps';
      } else if (gm && gm.configured && gm.error) {
        googleError = String(gm.error);
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[Fixfly GPS] Google Maps reverse_geocode failed:', gm.status || '', googleError);
        }
      }
    } catch (e) {
      googleError = (e && e.message) ? String(e.message) : '';
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[Fixfly GPS] Google Maps proxy error:', googleError);
      }
    }

    // 2. Fallback / Supplement: OpenStreetMap Nominatim (detailed Indian street/building/locality/postcode)
    if (!addressLine || !city || !pincode) {
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
        const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng) + '&addressdetails=1&zoom=18&accept-language=en';
        const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
        if (timer) clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const a = (data && data.address) || {};
          const rawPin = String(a.postcode || '').replace(/\D/g, '');
          if (!pincode && /^\d{6}$/.test(rawPin)) pincode = rawPin;
          const osmCity = String(a.city || a.town || a.village || a.city_district || a.state_district || a.county || '').trim();
          if (!city) city = osmCity;
          if (!addressLine) {
            const parts = [];
            const pushUnique = (val) => {
              const clean = String(val || '').trim();
              if (!clean) return;
              const lower = clean.toLowerCase();
              if (parts.some(p => p.toLowerCase() === lower || p.toLowerCase().includes(lower))) return;
              parts.push(clean);
            };
            pushUnique([a.house_number, a.building || a.amenity || a.shop || a.office].filter(Boolean).join(' '));
            pushUnique(a.road || a.street || a.residential || a.pedestrian);
            pushUnique(a.neighbourhood || a.suburb || a.quarter || a.locality);
            pushUnique(osmCity);
            pushUnique(a.state);
            if (pincode) pushUnique(pincode);
            addressLine = parts.join(', ');
            if (!addressLine && data && data.display_name) {
              addressLine = String(data.display_name).replace(/,\s*India$/i, '').trim();
            }
          }
        }
      } catch (e) {}
    }

    // 3. Fallback / Supplement: BigDataCloud (fast client-side reverse geocode, fills missing city/pincode)
    if (!addressLine || !city || !pincode) {
      try {
        const ctrl2 = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer2 = ctrl2 ? setTimeout(() => ctrl2.abort(), 6000) : null;
        const bdcUrl = 'https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + encodeURIComponent(lat) + '&longitude=' + encodeURIComponent(lng) + '&localityLanguage=en';
        const resp2 = await fetch(bdcUrl, { signal: ctrl2 ? ctrl2.signal : undefined });
        if (timer2) clearTimeout(timer2);
        if (resp2.ok) {
          const bdc = await resp2.json();
          const bdcPin = String(bdc.postcode || '').replace(/\D/g, '');
          if (!pincode && /^\d{6}$/.test(bdcPin)) pincode = bdcPin;
          if (!city) city = String(bdc.city || bdc.locality || bdc.principalSubdivision || '').trim();
          if (!addressLine) {
            const parts2 = [];
            const add2 = (v) => {
              const s = String(v || '').trim();
              if (s && !parts2.some(x => x.toLowerCase() === s.toLowerCase())) parts2.push(s);
            };
            add2(bdc.locality);
            add2(bdc.city);
            add2(bdc.principalSubdivision);
            if (pincode) add2(pincode);
            addressLine = parts2.join(', ');
          } else if (pincode && !addressLine.includes(pincode)) {
            addressLine = addressLine + ' - ' + pincode;
          }
        }
      } catch (e) {}
    }

    if (!pincode && addressLine) {
      pincode = extractIndianPincode(addressLine);
    }
    if (pincode && addressLine && !addressLine.includes(pincode)) {
      addressLine = addressLine + ' - ' + pincode;
    }

    return { addressLine: addressLine.replace(/[\r\n]+/g, ' ').trim(), city, pincode, provider, googleError };
  }

  let geoDetectRunning = {};
  async function autoDetectBookingLocation(scope, opts) {
    const p = scope === 'hero' ? 'hero' : 'modal';
    const force = Boolean(opts && opts.force);
    bindAddressEditGuards(p);

    const areaEl = document.getElementById(p + '-cust-area');
    const cityEl = document.getElementById(p + '-cust-city');
    const pinEl = document.getElementById(p + '-cust-pincode');
    const latEl = document.getElementById(p + '-cust-lat');
    const lngEl = document.getElementById(p + '-cust-lng');
    const btnEl = document.getElementById(p + '-geo-btn');

    if (!areaEl) return;
    const allAlreadyFilledByUser = areaEl.dataset.userEdited === '1' && areaEl.value.trim()
      && (!cityEl || cityEl.value.trim())
      && (!pinEl || pinEl.value.trim());
    if (!force && allAlreadyFilledByUser) {
      return;
    }
    if (geoDetectRunning[p]) return;
    geoDetectRunning[p] = true;

    setGeoStatus(p, 'Detecting exact GPS location...', 'loading');
    if (btnEl) { btnEl.disabled = true; btnEl.style.opacity = '0.65'; }

    try {
      const pos = await requestGpsPosition();
      const lat = pos && pos.coords ? pos.coords.latitude : null;
      const lng = pos && pos.coords ? pos.coords.longitude : null;
      if (lat == null || lng == null) throw new Error('GPS coordinates unavailable.');

      if (latEl) latEl.value = String(lat);
      if (lngEl) lngEl.value = String(lng);

      const resolved = await reverseGeocodeCoords(lat, lng);
      if (resolved.addressLine && (force || areaEl.dataset.userEdited !== '1' || !areaEl.value.trim())) {
        areaEl.value = resolved.addressLine;
        areaEl.dataset.autoFilled = '1';
        areaEl.dataset.userEdited = '';
      }
      if (cityEl && resolved.city && (force || cityEl.dataset.userEdited !== '1' || !cityEl.value.trim())) {
        cityEl.value = resolved.city;
        cityEl.dataset.autoFilled = '1';
        cityEl.dataset.userEdited = '';
      }
      if (pinEl && resolved.pincode && (force || pinEl.dataset.userEdited !== '1' || !pinEl.value.trim())) {
        pinEl.value = resolved.pincode;
        pinEl.dataset.autoFilled = '1';
        pinEl.dataset.userEdited = '';
      }

      const acc = pos.coords && pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;
      if (resolved.addressLine || resolved.city || resolved.pincode) {
        const badge = [resolved.city, resolved.pincode].filter(Boolean).join(' • ');
        const srcTag = resolved.provider === 'google_maps' ? ' via Google Maps' : '';
        setGeoStatus(p, 'Location auto-filled' + srcTag + (badge ? ' (' + badge + ')' : (acc ? ' (±' + acc + 'm)' : '')), 'ok');
      } else if (resolved.googleError) {
        setGeoStatus(p, 'GPS found — ' + resolved.googleError.slice(0, 56), 'err');
      } else {
        setGeoStatus(p, 'GPS pinned — please confirm address', 'err');
      }
    } catch (err) {
      const code = err && err.code;
      if (code === 1) {
        setGeoStatus(p, 'Allow location permission to auto-fill', 'err');
      } else if (code === 2) {
        setGeoStatus(p, 'Turn on device GPS & tap Re-detect GPS', 'err');
      } else if (code === 3) {
        setGeoStatus(p, 'GPS timed out — tap Re-detect GPS', 'err');
      } else {
        setGeoStatus(p, 'Could not auto-detect — tap Re-detect GPS', 'err');
      }
    } finally {
      geoDetectRunning[p] = false;
      if (btnEl) { btnEl.disabled = false; btnEl.style.opacity = '1'; }
    }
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

    const rawArea = ((document.getElementById(p + '-cust-area') || {}).value || '').replace(/[\r\n]+/g, ' ').trim();
    const rawCity = ((document.getElementById(p + '-cust-city') || {}).value || '').trim();
    const rawPin = ((document.getElementById(p + '-cust-pincode') || {}).value || '').replace(/\D/g, '').slice(0, 6);
    const rawLat = ((document.getElementById(p + '-cust-lat') || {}).value || '').trim();
    const rawLng = ((document.getElementById(p + '-cust-lng') || {}).value || '').trim();

    let combinedAddress = rawArea;
    if (rawCity && combinedAddress && !combinedAddress.toLowerCase().includes(rawCity.toLowerCase())) {
      combinedAddress += ', ' + rawCity;
    }
    if (rawPin && combinedAddress && !combinedAddress.includes(rawPin)) {
      combinedAddress += ' - ' + rawPin;
    }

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
      serviceAddress: combinedAddress,
      city: rawCity,
      pincode: rawPin,
      locationLat: rawLat ? Number(rawLat) : undefined,
      locationLng: rawLng ? Number(rawLng) : undefined,
      issueSummary: combinedIssue,
      whatsappOptIn: Boolean((document.getElementById(p + '-wa-optin') || { checked: true }).checked)
    };

    if (!payload.serviceAddress) {
      if (errEl) {
        errEl.textContent = 'Please enter your doorstep address (one line).';
        errEl.classList.remove('hidden');
      }
      const areaEl = document.getElementById(p + '-cust-area');
      if (areaEl) areaEl.focus();
      return;
    }

    bookingInFlight = true;
    const origLabel = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Confirming Booking...</span>';
    }

    try {
      const idemKey = 'cust_bkg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      payload.idempotencyKey = idemKey;
      const data = await apiFetch('/api/bookings', {
        method: 'POST',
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
      STATE.activeTab = 'new';
      updateBottomNavBookingDot();
      renderMyBookings();

      const confirmedBooking = data && data.booking;
      const confirmedCode = confirmedBooking ? String(confirmedBooking.bookingCode || confirmedBooking.id || '').trim() : '';
      if (confirmedBooking && confirmedCode && typeof window.fixflyTrackConversionEvent === 'function') {
        const rawRateEl = document.getElementById(p + '-service-price');
        const rawRateStr = rawRateEl ? String(rawRateEl.value || '').trim() : '';
        let numericValue;
        if (rawRateStr && !/%/.test(rawRateStr) && (/₹|\bRs\.?/i.test(rawRateStr) || /^\s*\d[\d,]*(?:\.\d+)?\s*$/.test(rawRateStr))) {
          const parsedMatch = rawRateStr.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
          if (parsedMatch) {
            const candidate = Number(parsedMatch[0]);
            if (Number.isFinite(candidate) && candidate > 0) numericValue = candidate;
          }
        }
        window.fixflyTrackConversionEvent('booking_form_submit', {
          booking_code: confirmedCode,
          booking_id: confirmedBooking.id || '',
          service_name: payload.serviceTitle,
          device_category: payload.deviceCategory,
          city: payload.city || '',
          booking_source: p,
          value: numericValue,
          currency: 'INR',
          meta_confirmed_booking: true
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
  let redeemInFlight = false;
  let loadInFlightPromise = null;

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

  // IMPORTANT: Pure DOM visibility helper — NEVER call window.navigate() here,
  // because navigate('my-bookings') invokes loadMyBookingsView() and caused infinite recursion!
  function ensureMyBookingsViewVisible() {
    const mbView = document.getElementById('view-my-bookings');
    if (mbView) {
      document.querySelectorAll('.spa-view').forEach(v => {
        if (v !== mbView) {
          v.classList.add('hidden');
          v.classList.remove('block');
        }
      });
      mbView.classList.remove('hidden');
      mbView.classList.add('block');
    }
    const nav = document.getElementById('fixfly-mobile-bottom-nav');
    if (nav) {
      nav.querySelectorAll('.fixfly-bnav-btn').forEach(btn => {
        const isMatch = btn.getAttribute('data-bnav') === 'my-bookings';
        btn.classList.toggle('is-active', isMatch);
        btn.setAttribute('aria-current', isMatch ? 'page' : 'false');
      });
    }
  }

  function pickTabForBooking(booking) {
    if (!booking) return 'new';
    if (booking.status === 'Completed') return 'completed';
    if (booking.status === 'Cancelled') return 'cancelled';
    return 'new';
  }

  function resolveTabForFocusedBooking(tokenHint) {
    const list = Array.isArray(STATE.bookings) ? STATE.bookings : [];
    let target = null;
    if (STATE.focusedBookingId) {
      target = list.find(b => b && b.id === STATE.focusedBookingId) || null;
    }
    if (!target && tokenHint && /^FF-\d{4}-\d+/i.test(tokenHint)) {
      const code = tokenHint.toUpperCase();
      target = list.find(b => b && String(b.bookingCode || '').toUpperCase() === code) || null;
      if (target) STATE.focusedBookingId = target.id;
    }
    STATE.activeTab = target ? pickTabForBooking(target) : 'new';
  }

  function scrollToFocusedBooking() {
    if (!STATE.focusedBookingId) return;
    setTimeout(() => {
      const card = document.getElementById('booking-card-' + STATE.focusedBookingId);
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
  }

  async function redeemUrlTokenIfPresent() {
    const token = extractUrlTrackToken();
    if (!token) return false;
    if (pendingRedeemPromise) return pendingRedeemPromise;
    if (redeemInFlight) return false;

    redeemInFlight = true;
    ensureMyBookingsViewVisible();
    STATE.loading = true;
    STATE.tokenError = '';
    STATE.loadError = '';
    renderMyBookings();

    const p = (async () => {
      try {
        const data = await apiFetch('/api/auth', {
          method: 'POST',
          body: JSON.stringify({ action: 'redeem_link', token })
        });
        if (data.token) {
          saveCustomerToken(data.token);
        }
        STATE.customer = data.customer || null;
        STATE.focusedBookingId = data.bookingId || null;

        let loadedList = Array.isArray(data.bookings) ? data.bookings : [];
        if (STATE.customer && loadedList.length === 0) {
          try {
            const bRes = await apiFetch('/api/bookings?scope=customer');
            if (Array.isArray(bRes.bookings) && bRes.bookings.length > 0) {
              loadedList = bRes.bookings;
            }
          } catch (e) {}
        }

        if (loadedList.length > 0) {
          STATE.bookings = mergeBookingsLists(loadedList, STATE.bookings);
          if (STATE.customer) saveCustomerCache(STATE.customer, STATE.bookings);
        }
        resolveTabForFocusedBooking(token);
        STATE.tokenError = '';
        STATE.loadError = '';
        STATE.loading = false;

        try {
          window.history.replaceState({ view: 'my-bookings' }, '', '/my-bookings');
        } catch (e) {}

        ensureMyBookingsViewVisible();
        updateBottomNavBookingDot();
        renderMyBookings();
        scrollToFocusedBooking();
        return true;
      } catch (err) {
        // Fallback: /t/FF-XXXX 302 redirect already sets the HttpOnly customer session cookie.
        // If POST redeem_link failed transiently, load directly via the active session cookie!
        try {
          const sessionRes = await apiFetch('/api/auth?scope=customer');
          if (sessionRes && sessionRes.authenticated && sessionRes.customer) {
            STATE.customer = sessionRes.customer;
            const bRes = await apiFetch('/api/bookings?scope=customer');
            const serverList = Array.isArray(bRes.bookings) ? bRes.bookings : [];
            if (serverList.length > 0) {
              STATE.bookings = mergeBookingsLists(serverList, STATE.bookings);
              saveCustomerCache(STATE.customer, STATE.bookings);
              resolveTabForFocusedBooking(token);
              STATE.tokenError = '';
              STATE.loadError = '';
              STATE.loading = false;
              try { window.history.replaceState({ view: 'my-bookings' }, '', '/my-bookings'); } catch (e) {}
              ensureMyBookingsViewVisible();
              updateBottomNavBookingDot();
              renderMyBookings();
              scrollToFocusedBooking();
              return true;
            }
          }
        } catch (fallbackErr) {}

        STATE.tokenError = (err && err.message) || 'Tracking link could not be loaded. Please enter your mobile number or email below.';
        STATE.loading = false;
        ensureMyBookingsViewVisible();
        renderMyBookings();
        return false;
      } finally {
        redeemInFlight = false;
        pendingRedeemPromise = null;
      }
    })();

    pendingRedeemPromise = p;
    return p;
  }

  async function loadMyBookingsData(opts) {
    const silent = Boolean(opts && opts.silent);
    const resetToNew = Boolean(opts && opts.resetTab);
    const isFresh = Boolean(opts && opts.fresh);

    if (extractUrlTrackToken() || pendingRedeemPromise) {
      const ok = await redeemUrlTokenIfPresent();
      if (ok && STATE.customer) {
        return;
      }
      if (!STATE.customer && STATE.tokenError) {
        return;
      }
    }

    if (loadInFlightPromise && !silent && !isFresh) {
      return loadInFlightPromise;
    }

    const runner = (async () => {
      if (resetToNew && !STATE.focusedBookingId) {
        STATE.activeTab = 'new';
      }

      const cached = readCustomerCache();
      if (!STATE.customer && cached && cached.customer && readCustomerToken()) {
        STATE.customer = cached.customer;
        STATE.bookings = mergeBookingsLists(STATE.bookings, cached.bookings);
      }

      if (!silent) {
        STATE.loadError = '';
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
          const bookingsUrl = isFresh
            ? ('/api/bookings?scope=customer&fresh=1&_ts=' + Date.now())
            : '/api/bookings?scope=customer';
          const bRes = await apiFetch(bookingsUrl);
          const serverList = Array.isArray(bRes.bookings) ? bRes.bookings : [];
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
          STATE.loadError = '';
        }
      } catch (err) {
        if (!STATE.customer && cached && cached.customer && readCustomerToken()) {
          STATE.customer = cached.customer;
          STATE.bookings = mergeBookingsLists(STATE.bookings, cached.bookings);
        } else if (!silent && !STATE.customer) {
          STATE.loadError = (err && err.message) || 'Could not load bookings right now. Please try again.';
        }
      } finally {
        STATE.loading = false;
        if (!['new', 'completed', 'cancelled'].includes(STATE.activeTab)) {
          STATE.activeTab = 'new';
        }
        updateBottomNavBookingDot();
        renderMyBookings();
        if (STATE.focusedBookingId) {
          scrollToFocusedBooking();
        }
      }
    })();

    if (!silent) {
      loadInFlightPromise = runner.finally(() => {
        loadInFlightPromise = null;
      });
      return loadInFlightPromise;
    }
    return runner;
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
        msgEl.textContent = 'Please enter your WhatsApp number, email ID, or Booking ID.';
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
        STATE.focusedBookingId = res.bookingId || null;
        const foundList = Array.isArray(res.bookings) ? res.bookings : [];
        STATE.bookings = mergeBookingsLists(foundList, []);
        if (STATE.customer) saveCustomerCache(STATE.customer, STATE.bookings);
        STATE.tokenError = '';
        STATE.loadError = '';
        if (/^FF-\d{4}-\d+/i.test(contact)) {
          resolveTabForFocusedBooking(contact);
        } else {
          STATE.activeTab = 'new';
        }
        updateBottomNavBookingDot();
        renderMyBookings();
        loadMyBookingsData({ silent: true }).catch(() => {});
      } else if (msgEl) {
        msgEl.className = 'p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold';
        msgEl.textContent = 'No bookings found for this WhatsApp number, email, or Booking ID.';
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
    STATE.activeTab = 'new';
    STATE.tokenError = '';
    STATE.loadError = '';
    updateBottomNavBookingDot();
    renderMyBookings();
  }

  const MB_TAB_ORDER = ['new', 'completed', 'cancelled'];
  let mbLastTabSwitchDir = 0;
  let mbPrevTabIndex = 0;
  let mbTabsStyleInjected = false;
  let mbSwipeInitialized = false;

  function ensureMyBookingsTabsStyle() {
    if (mbTabsStyleInjected || typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('mb-tabs-motion-style')) {
      mbTabsStyleInjected = true;
      return;
    }
    mbTabsStyleInjected = true;
    const style = document.createElement('style');
    style.id = 'mb-tabs-motion-style';
    style.textContent = [
      '@keyframes mbSlideFromRight { from { opacity: 0.35; transform: translate3d(26px,0,0); } to { opacity: 1; transform: translate3d(0,0,0); } }',
      '@keyframes mbSlideFromLeft { from { opacity: 0.35; transform: translate3d(-26px,0,0); } to { opacity: 1; transform: translate3d(0,0,0); } }',
      '.mb-panel-from-right { animation: mbSlideFromRight 0.24s cubic-bezier(0.22, 1, 0.36, 1) both; }',
      '.mb-panel-from-left { animation: mbSlideFromLeft 0.24s cubic-bezier(0.22, 1, 0.36, 1) both; }',
      '#mb-slider-pill { transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), background 0.24s ease, box-shadow 0.24s ease; will-change: transform; }',
      '.mb-seg-btn { -webkit-tap-highlight-color: transparent; }'
    ].join('\n');
    document.head.appendChild(style);
  }

  function setMyBookingsTab(tab, opts) {
    const normalized = (tab === 'completed' || tab === 'cancelled') ? tab : 'new';
    const current = MB_TAB_ORDER.includes(STATE.activeTab) ? STATE.activeTab : 'new';
    const oldIdx = MB_TAB_ORDER.indexOf(current);
    const newIdx = MB_TAB_ORDER.indexOf(normalized);
    if (oldIdx === newIdx && !(opts && opts.force)) return;
    mbPrevTabIndex = oldIdx;
    mbLastTabSwitchDir = newIdx > oldIdx ? 1 : (newIdx < oldIdx ? -1 : 0);
    STATE.activeTab = normalized;
    renderMyBookings();
  }

  function deviceIconEmoji(category) {
    const c = String(category || '').toLowerCase();
    if (c.includes('gaming')) return '🎮';
    if (c.includes('desktop') || c.includes('all-in-one')) return '🖥️';
    if (c.includes('mac')) return '🍎';
    if (c.includes('printer')) return '🖨️';
    return '💻';
  }

  function getBookingDisplayStatus(b, displayDate) {
    const rawStatus = String((b && b.status) || 'New').trim();
    const hasEngineer = Boolean(b && String(b.assignedEngineerName || '').trim());
    const engName = hasEngineer ? String(b.assignedEngineerName).trim() : '';

    if (rawStatus === 'Completed') {
      const doneDate = b && b.completedAt ? formatDate(b.completedAt) : '';
      return {
        label: 'Completed',
        headline: 'Service Completed',
        subtext: doneDate ? ('Completed on ' + doneDate + ' • Invoice & warranty ready below') : 'Your service is completed • Invoice & warranty ready below',
        accentBar: 'from-emerald-500 via-teal-500 to-emerald-400',
        pillClass: 'bg-gradient-to-r from-emerald-600 to-teal-500 text-white border-emerald-500/40 shadow-sm shadow-emerald-500/25',
        bannerClass: 'bg-gradient-to-r from-emerald-50 to-teal-50/80 border-emerald-200/90',
        dotClass: 'bg-emerald-500',
        pulse: false,
        titleClass: 'text-emerald-800',
        subClass: 'text-emerald-700/90'
      };
    }

    if (rawStatus === 'Cancelled') {
      return {
        label: 'Cancelled',
        headline: 'Booking Cancelled',
        subtext: (b && b.cancellationReason) ? ('Reason: ' + String(b.cancellationReason)) : 'This service request has been cancelled',
        accentBar: 'from-rose-500 via-red-500 to-rose-400',
        pillClass: 'bg-gradient-to-r from-rose-600 to-red-500 text-white border-rose-500/40 shadow-sm shadow-rose-500/25',
        bannerClass: 'bg-gradient-to-r from-rose-50 to-red-50/80 border-rose-200/90',
        dotClass: 'bg-rose-500',
        pulse: false,
        titleClass: 'text-rose-800',
        subClass: 'text-rose-700/90'
      };
    }

    if (rawStatus === 'Rescheduled') {
      const slotInfo = [displayDate, b && b.preferredTime].filter(Boolean).join(' • ');
      return {
        label: 'Rescheduled',
        headline: hasEngineer ? 'Rescheduled • Engineer Assigned' : 'Visit Rescheduled',
        subtext: hasEngineer
          ? (engName + ' will visit on ' + (slotInfo || 'your updated slot'))
          : ('Updated visit schedule: ' + (slotInfo || 'Pending confirmation')),
        accentBar: 'from-amber-500 via-orange-500 to-amber-400',
        pillClass: 'bg-gradient-to-r from-amber-500 to-orange-500 text-white border-amber-500/40 shadow-sm shadow-amber-500/25',
        bannerClass: 'bg-gradient-to-r from-amber-50 to-orange-50/80 border-amber-200/90',
        dotClass: 'bg-amber-500',
        pulse: true,
        titleClass: 'text-amber-900',
        subClass: 'text-amber-800/90'
      };
    }

    if (rawStatus === 'In Progress') {
      return {
        label: 'In Progress',
        headline: 'Work In Progress',
        subtext: hasEngineer ? (engName + ' is currently working on your device') : 'Our technician is working on your service request',
        accentBar: 'from-violet-600 via-indigo-500 to-brandBlue',
        pillClass: 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white border-indigo-500/40 shadow-sm shadow-indigo-500/25',
        bannerClass: 'bg-gradient-to-r from-violet-50 to-indigo-50/80 border-indigo-200/90',
        dotClass: 'bg-indigo-600',
        pulse: true,
        titleClass: 'text-indigo-900',
        subClass: 'text-indigo-800/90'
      };
    }

    if (hasEngineer) {
      return {
        label: 'Engineer Assigned',
        headline: 'Engineer Assigned',
        subtext: engName + ' has been assigned for your doorstep visit',
        accentBar: 'from-indigo-600 via-brandBlue to-[#1DA1F2]',
        pillClass: 'bg-gradient-to-r from-indigo-600 via-brandBlue to-[#1DA1F2] text-white border-blue-500/40 shadow-sm shadow-blue-500/30',
        bannerClass: 'bg-gradient-to-r from-indigo-50 via-blue-50/90 to-sky-50 border-blue-200/90',
        dotClass: 'bg-brandBlue',
        pulse: true,
        titleClass: 'text-indigo-900',
        subClass: 'text-brandBlue'
      };
    }

    if (rawStatus === 'Confirmed') {
      return {
        label: 'Confirmed',
        headline: 'Booking Confirmed',
        subtext: 'Confirmed • Assigning a nearby Fixfly engineer shortly',
        accentBar: 'from-brandBlue to-[#1DA1F2]',
        pillClass: 'bg-gradient-to-r from-brandBlue to-[#1DA1F2] text-white border-blue-500/40 shadow-sm shadow-blue-500/25',
        bannerClass: 'bg-gradient-to-r from-blue-50 to-sky-50/80 border-blue-200/90',
        dotClass: 'bg-brandBlue',
        pulse: true,
        titleClass: 'text-brandBlue',
        subClass: 'text-sky-800'
      };
    }

    return {
      label: rawStatus || 'New Booking',
      headline: 'New Booking Received',
      subtext: 'Request received • Our team is assigning an engineer shortly',
      accentBar: 'from-sky-500 via-brandBlue to-[#1DA1F2]',
      pillClass: 'bg-gradient-to-r from-sky-500 to-brandBlue text-white border-sky-500/40 shadow-sm shadow-sky-500/25',
      bannerClass: 'bg-gradient-to-r from-sky-50 to-blue-50/80 border-sky-200/90',
      dotClass: 'bg-sky-500',
      pulse: true,
      titleClass: 'text-sky-900',
      subClass: 'text-sky-700'
    };
  }

  function buildBookingSupportWhatsappUrl(b, statusLabel, displayDate) {
    const rawWa = String((STATE.publicSettings && STATE.publicSettings.whatsappNumber) || '919931354354').replace(/\D/g, '');
    const waDigits = rawWa.length === 10 ? ('91' + rawWa) : (rawWa || '919931354354');
    const custName = (STATE.customer && STATE.customer.name) || (b && b.customerName) || '';
    const deviceLabel = [b && b.deviceCategory, b && b.deviceModel].filter(Boolean).join(' - ') || ((b && b.serviceTitle) || 'Doorstep Repair');
    const lines = [
      'Hello Fixfly Support,',
      'I need support regarding my booking:',
      '• Booking ID: ' + ((b && (b.bookingCode || b.id)) || '-'),
      '• Status: ' + (statusLabel || (b && b.status) || 'New'),
      '• Device: ' + deviceLabel,
      '• Visit Date: ' + (displayDate || 'Flexible')
    ];
    if (b && b.assignedEngineerName) {
      lines.push('• Engineer: ' + String(b.assignedEngineerName).trim());
    }
    if (b && b.issueSummary) {
      lines.push('• Issue: ' + String(b.issueSummary).trim().slice(0, 140));
    }
    if (custName) {
      lines.push('• Customer: ' + String(custName).trim());
    }
    lines.push('Please assist me with this booking.');
    return 'https://wa.me/' + waDigits + '?text=' + encodeURIComponent(lines.join('\n'));
  }

  function statusAccentBarClass(status, booking) {
    return getBookingDisplayStatus(booking || { status }, '').accentBar;
  }

  function renderBookingCard(b) {
    const isCompleted = b.status === 'Completed';
    const isCancelled = b.status === 'Cancelled';
    const rescheduleEvents = (b.events || []).filter(e => e.type === 'rescheduled');
    const items = Array.isArray(b.items) ? b.items : [];
    const claims = Array.isArray(b.warrantyClaims) ? b.warrantyClaims : [];
    const displayDate = b.preferredDate ? formatDate(b.preferredDate) : (b.preferredDateLabel || 'Same Day / Earliest');
    const isFocused = Boolean(STATE.focusedBookingId && STATE.focusedBookingId === b.id);
    const workSectionClass = isFocused ? '' : 'hidden';
    const statusInfo = getBookingDisplayStatus(b, displayDate);
    const supportWaUrl = buildBookingSupportWhatsappUrl(b, statusInfo.headline || statusInfo.label, displayDate);

    const rescheduleHtml = rescheduleEvents.length > 0
      ? `<div class="mt-3 p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/90 space-y-2">
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">Reschedule History (${rescheduleEvents.length})</div>
          ${rescheduleEvents.map(ev => `
            <div class="text-xs text-amber-950/90 space-y-1 border-t border-amber-200/70 pt-2 first:border-0 first:pt-0 min-w-0">
              <div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>New Slot:</strong> ${esc(formatDate(ev.newDate))} • ${esc(ev.newTime)} <span class="text-amber-700">(Prev: ${esc(formatDate(ev.oldDate))} ${esc(ev.oldTime)})</span></div>
              <div class="break-words whitespace-pre-wrap" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Reason:</strong> ${esc(ev.reason)}</div>
              ${Array.isArray(ev.images) && ev.images.length > 0 ? `
                <div class="flex flex-wrap gap-2 pt-1.5">
                  ${ev.images.map((img, idx) => {
                    const imgSrc = resolveApiUrl(img.signedUrl || img.url);
                    const caption = img.fileName || ('Photo ' + (idx + 1));
                    return `
                      <button type="button" onclick="FixflyPlatform.openImageLightbox('${esc(imgSrc)}', '${esc(caption)}')" class="group relative block border border-amber-300 rounded-xl overflow-hidden bg-white shadow-xs hover:shadow-md transition cursor-pointer focus:outline-none">
                        <img src="${esc(imgSrc)}" alt="${esc(caption)}" loading="lazy" class="w-24 h-20 object-cover group-hover:scale-105 transition duration-200">
                        <span class="absolute bottom-1 right-1 bg-brandNavy/80 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-md">View</span>
                      </button>`;
                  }).join('')}
                </div>` : ''}
            </div>
          `).join('')}
        </div>`
      : '';

    const completedDetailsHtml = isCompleted
      ? `<div class="mt-3.5 pt-3.5 border-t border-slate-100 space-y-3">
          <div class="flex flex-wrap gap-2">
            ${b.invoice ? `<a href="${esc(resolveApiUrl(b.invoice.pdfUrl))}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition">📄 Invoice PDF</a>` : ''}
            <button type="button" onclick="FixflyPlatform.toggleSection('work-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition cursor-pointer">🔧 Work Details</button>
            <button type="button" onclick="FixflyPlatform.toggleSection('warranty-${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue text-xs font-bold transition cursor-pointer">🛡️ Warranty</button>
            ${b.hasEligibleWarranty ? `<button type="button" onclick="FixflyPlatform.openClaimModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition cursor-pointer">✓ Claim Warranty</button>` : ''}
          </div>

          <div id="work-${esc(b.id)}" class="${workSectionClass} p-3.5 rounded-2xl bg-slate-50 border border-slate-200/90 text-xs space-y-2.5 text-slate-700 overflow-hidden min-w-0">
            <div class="font-extrabold text-brandNavy">Work Performed &amp; Billing Summary</div>
            <div class="space-y-1 min-w-0">
              <div class="font-bold text-slate-800">Resolution Note:</div>
              <div class="p-2.5 rounded-xl bg-white border border-slate-200/80 text-slate-700 leading-relaxed break-words whitespace-pre-wrap max-w-full" style="overflow-wrap:anywhere;word-break:break-word;">${esc(b.resolutionNote || 'Completed')}</div>
            </div>
            <div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Technician:</strong> ${esc(b.assignedEngineerName || 'Fixfly Engineer')}${b.assignedEngineerPhoneShared ? ' (' + esc(b.assignedEngineerPhoneShared) + ')' : ''}</div>
            <div><strong>Completed On:</strong> ${esc(formatDate(b.completedAt))}</div>
            <div class="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200">
              <div class="min-w-0"><span class="text-slate-500 block text-[11px]">Grand Total</span><strong class="text-brandNavy">${esc(formatInr(b.grandTotal))}</strong></div>
              <div class="min-w-0"><span class="text-slate-500 block text-[11px]">Paid (${esc(b.paymentStatus)})</span><strong class="text-emerald-700">${esc(formatInr(b.amountPaid))}</strong></div>
              <div class="min-w-0"><span class="text-slate-500 block text-[11px]">Balance Due</span><strong class="${Number(b.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-brandNavy'}">${esc(formatInr(b.balanceDue))}</strong></div>
            </div>
          </div>

          <div id="warranty-${esc(b.id)}" class="${workSectionClass} p-3.5 rounded-2xl bg-blue-50/50 border border-blue-200/80 text-xs space-y-2.5 text-slate-700">
            <div class="font-extrabold text-brandNavy">Spare Parts &amp; Warranty Coverage</div>
            ${items.length === 0 ? '<div class="text-slate-500">No replacement spare parts were billed on this service.</div>' : `
              <div class="space-y-2">
                ${items.map(it => `
                  <div class="bg-white rounded-xl p-3 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div class="font-bold text-brandNavy">${esc(it.partName)} <span class="text-slate-500 font-normal">× ${esc(it.quantity)}</span></div>
                      <div class="text-[11px] text-slate-500">Rate: ${esc(formatInr(it.unitPrice))} • Total: <strong>${esc(formatInr(it.lineTotal))}</strong></div>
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
                    ${c.supportBookingCode ? `<div class="text-emerald-700 font-bold mt-1">🛡️ Support Booking: <span class="font-mono">${esc(c.supportBookingCode)}</span></div>` : ''}
                    ${c.adminDecisionNote ? `<div class="text-brandBlue font-medium mt-0.5">Fixfly Update: ${esc(c.adminDecisionNote)}</div>` : ''}
                  </div>
                  <span class="self-start sm:self-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${statusBadgeClass(c.status)}">${esc(c.status)}</span>
                </div>
              `).join('')}
            </div>` : ''}
        </div>`
      : '';

    const cancelledHtml = isCancelled
      ? `<div class="mt-3 p-3 rounded-2xl bg-rose-50/90 border border-rose-200 text-xs text-rose-800 space-y-1">
          <div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Reason:</strong> ${esc(b.cancellationReason || 'Cancelled')}</div>
          ${b.cancellationCustomerNote ? `<div class="break-words" style="overflow-wrap:anywhere;word-break:break-word;"><strong>Note:</strong> ${esc(b.cancellationCustomerNote)}</div>` : ''}
        </div>`
      : '';

    const rawEngPhone = String(b.assignedEngineerPhoneShared || '').trim();
    const engDigits = rawEngPhone.replace(/\D/g, '');
    const engTelHref = engDigits.length === 10 ? ('tel:+91' + engDigits) : (engDigits ? ('tel:+' + engDigits) : '');
    const engWaDigits = engDigits.length === 10 ? ('91' + engDigits) : engDigits;
    const custFirst = (STATE.customer && STATE.customer.name) || b.customerName || 'Fixfly Customer';
    const engWaText = 'Hello ' + (b.assignedEngineerName || 'Engineer') + ',\nI am ' + custFirst + ' regarding my Fixfly booking ' + (b.bookingCode || b.id || '') + ' (' + (b.deviceCategory || 'Device') + ', scheduled on ' + displayDate + ').';
    const engWaHref = engWaDigits ? ('https://wa.me/' + engWaDigits + '?text=' + encodeURIComponent(engWaText)) : '';
    const showEngineerActions = !isCompleted && !isCancelled && Boolean(b.assignedEngineerName) && Boolean(engDigits);

    const engineerActionsHtml = showEngineerActions
      ? `<div class="flex items-center gap-1.5 mt-2">
          <a href="${esc(engTelHref)}" data-engineer-call="${esc(b.bookingCode || b.id)}" aria-label="Call Engineer" class="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-brandBlue hover:bg-[#0665af] text-white text-[10px] sm:text-[11px] font-extrabold shadow-2xs active:scale-95 transition whitespace-nowrap">
            <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"/></svg>
            <span>Call</span>
          </a>
          <a href="${esc(engWaHref)}" target="_blank" rel="noopener" data-engineer-whatsapp="${esc(b.bookingCode || b.id)}" aria-label="WhatsApp Engineer" class="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1EB858] text-white text-[10px] sm:text-[11px] font-extrabold shadow-2xs active:scale-95 transition whitespace-nowrap">
            <svg class="w-3 h-3 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .14 5.35.14 11.92c0 2.1.55 4.15 1.59 5.96L0 24l6.29-1.65a11.87 11.87 0 0 0 5.77 1.47h.01c6.57 0 11.92-5.35 11.92-11.92 0-3.18-1.24-6.18-3.47-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.73.98 1-3.64-.24-.37a9.86 9.86 0 0 1-1.52-5.26c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.46-4.44 9.88-9.9 9.88zm5.43-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.48-1.75-1.65-2.05-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.21 5.09 4.5.71.31 1.27.49 1.7.63.71.23 1.36.2 1.88.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z"/></svg>
            <span>WhatsApp</span>
          </a>
        </div>`
      : '';

    const engineerText = b.assignedEngineerName
      ? esc(b.assignedEngineerName) + (b.assignedEngineerPhoneShared ? '<span class="block text-[11px] font-semibold text-slate-600 mt-0.5">' + esc(b.assignedEngineerPhoneShared) + '</span>' : '')
      : (isCancelled ? 'Not Assigned' : 'Assigning Engineer...');

    return `
      <div id="booking-card-${esc(b.id)}" class="bg-white rounded-3xl shadow-sm hover:shadow-md border ${isFocused ? 'border-2 border-brandBlue ring-4 ring-brandBlue/10' : 'border-slate-200/80'} transition overflow-hidden min-w-0">
        <div class="h-1.5 w-full bg-gradient-to-r ${statusInfo.accentBar}"></div>
        <div class="p-4 sm:p-5 space-y-3.5 min-w-0">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-mono text-xs font-extrabold text-brandNavy bg-slate-100/90 px-2.5 py-1 rounded-lg border border-slate-200/70">${esc(b.bookingCode)}</span>
              ${(b.isWarrantySupport || b.bookingType === 'Warranty Support') ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">🛡️ Warranty Support</span>` : ''}
              ${b.invoiceNumber ? `<span class="text-[11px] font-semibold text-slate-400">${esc(b.invoiceNumber)}</span>` : ''}
            </div>
            <span data-booking-status-pill class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold border ${statusInfo.pillClass}">
              <span class="w-1.5 h-1.5 rounded-full bg-white ${statusInfo.pulse ? 'animate-pulse' : ''}"></span>
              ${esc(statusInfo.label)}
            </span>
          </div>

          <div class="flex items-start gap-3 min-w-0">
            <div class="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-50 to-sky-100/80 border border-blue-100 flex items-center justify-center text-lg shrink-0">${deviceIconEmoji(b.deviceCategory)}</div>
            <div class="min-w-0 flex-1">
              <h3 class="text-[15px] sm:text-base font-extrabold text-brandNavy font-heading leading-snug break-words" style="overflow-wrap:anywhere;word-break:break-word;">${esc(b.deviceCategory)}${b.deviceModel ? ' • ' + esc(b.deviceModel) : ''}</h3>
              <div class="text-xs font-semibold text-slate-500 mt-0.5 break-words" style="overflow-wrap:anywhere;word-break:break-word;">${esc(b.serviceTitle || 'Doorstep Repair')}</div>
            </div>
          </div>

          <!-- Highlighted Live Booking Status Update Strip -->
          <div data-booking-status-banner class="rounded-2xl border px-3.5 py-2.5 flex items-start gap-2.5 min-w-0 ${statusInfo.bannerClass}">
            <span class="relative flex h-2.5 w-2.5 mt-1 shrink-0">
              ${statusInfo.pulse ? `<span class="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${statusInfo.dotClass}"></span>` : ''}
              <span class="relative inline-flex rounded-full h-2.5 w-2.5 ${statusInfo.dotClass}"></span>
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-xs font-extrabold leading-snug ${statusInfo.titleClass}">Status: ${esc(statusInfo.headline)}</div>
              <div class="text-[11px] font-semibold mt-0.5 leading-snug break-words ${statusInfo.subClass}" style="overflow-wrap:anywhere;word-break:break-word;">${esc(statusInfo.subtext)}</div>
            </div>
          </div>

          <div class="grid ${showEngineerActions ? 'grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] sm:grid-cols-2' : 'grid-cols-2'} gap-2.5">
            <div class="rounded-2xl bg-slate-50/90 border border-slate-100 px-3 py-2.5 min-w-0">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Visit Schedule</div>
              <div class="text-xs font-extrabold text-brandNavy mt-0.5 truncate">${esc(displayDate)}</div>
              ${b.preferredTime ? `<div class="text-[11px] text-slate-500 truncate">${esc(b.preferredTime)}</div>` : ''}
            </div>
            <div class="rounded-2xl bg-slate-50/90 border border-slate-100 px-2.5 sm:px-3 py-2.5 min-w-0">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Engineer</div>
              <div class="text-xs font-extrabold ${b.assignedEngineerName ? 'text-brandBlue' : 'text-slate-600'} mt-0.5 break-words" style="overflow-wrap:anywhere;word-break:break-word;">${engineerText}</div>
              ${engineerActionsHtml}
            </div>
          </div>

          <div class="rounded-2xl bg-slate-50/60 border border-slate-100 px-3.5 py-2.5 space-y-1.5 text-xs text-slate-600 min-w-0">
            <div class="break-words whitespace-pre-wrap" style="overflow-wrap:anywhere;word-break:break-word;"><strong class="text-slate-800">Issue:</strong> ${esc(b.issueSummary)}</div>
            ${b.serviceAddress ? `<div class="break-words text-slate-500" style="overflow-wrap:anywhere;word-break:break-word;"><strong class="text-slate-700">Address:</strong> ${esc(b.serviceAddress)}</div>` : ''}
          </div>

          ${rescheduleHtml}
          ${cancelledHtml}
          ${completedDetailsHtml}

          <!-- Direct Booking Support WhatsApp Button (Prefilled with Booking Details) -->
          <div class="pt-1">
            <a href="${esc(supportWaUrl)}" target="_blank" rel="noopener" data-booking-support-wa="${esc(b.bookingCode || b.id)}" class="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#25D366] to-[#1EB858] hover:from-[#20bd5a] hover:to-[#19a44d] text-white font-extrabold text-xs sm:text-[13px] shadow-sm shadow-emerald-500/25 active:scale-[0.98] transition">
              <svg class="w-4 h-4 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.49 0 .14 5.35.14 11.92c0 2.1.55 4.15 1.59 5.96L0 24l6.29-1.65a11.87 11.87 0 0 0 5.77 1.47h.01c6.57 0 11.92-5.35 11.92-11.92 0-3.18-1.24-6.18-3.47-8.42zM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.73.98 1-3.64-.24-.37a9.86 9.86 0 0 1-1.52-5.26c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.46-4.44 9.88-9.9 9.88zm5.43-7.4c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.48-1.75-1.65-2.05-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.21 5.09 4.5.71.31 1.27.49 1.7.63.71.23 1.36.2 1.88.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.42-.07-.12-.27-.2-.57-.35z"/></svg>
              <span>Booking Support on WhatsApp</span>
            </a>
          </div>
        </div>
      </div>`;
  }

  function renderMyBookings() {
    const root = document.getElementById('my-bookings-root');
    if (!root) return;

    if (STATE.loading) {
      root.innerHTML = `
        <div class="bg-white rounded-3xl p-10 text-center border border-slate-200/80 shadow-xs space-y-3 max-w-md mx-auto">
          <div class="w-8 h-8 border-[3px] border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
          <div class="text-sm text-slate-600 font-semibold">Loading your bookings...</div>
        </div>`;
      return;
    }

    if (!STATE.customer) {
      root.innerHTML = `
        <div class="max-w-md mx-auto">
          <div class="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200/90 shadow-sm space-y-4">
            <div class="text-center space-y-2">
              <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-50 to-sky-100 text-brandBlue flex items-center justify-center mx-auto fixfly-empty-anim border border-blue-100">
                <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
              </div>
              <p class="fixfly-empty-anim text-base font-extrabold text-brandNavy font-heading">Track Your Booking</p>
              <p class="text-xs text-slate-500">Enter your WhatsApp number, email, or Booking ID. <span class="sr-only">Not booked any service yet..</span></p>
            </div>
            ${STATE.tokenError ? `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">${esc(STATE.tokenError)}</div>` : ''}
            ${STATE.loadError ? `
              <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold flex items-center justify-between gap-2">
                <span>${esc(STATE.loadError)}</span>
                <button type="button" onclick="FixflyPlatform.loadMyBookingsData()" class="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold shrink-0 cursor-pointer">Retry</button>
              </div>` : ''}
            <form onsubmit="FixflyPlatform.trackBookingsDirect(event)" class="space-y-3">
              <input type="text" id="mb-track-contact" placeholder="Enter Your WhatsApp Number or Email ID" autocomplete="tel email" class="w-full text-xs sm:text-sm bg-slate-50 border border-slate-300 focus:border-brandBlue focus:bg-white focus:outline-none rounded-2xl px-4 py-3 text-slate-800 transition">
              <div id="mb-track-msg" class="hidden"></div>
              <button type="submit" id="mb-track-btn" class="w-full bg-gradient-to-r from-brandBlue to-brandSky hover:opacity-95 text-white font-extrabold text-xs sm:text-sm py-3 px-4 rounded-2xl shadow-sm transition cursor-pointer">
                View My Bookings
              </button>
            </form>
          </div>
        </div>`;
      return;
    }

    ensureMyBookingsTabsStyle();

    const activeTab = ['new', 'completed', 'cancelled'].includes(STATE.activeTab) ? STATE.activeTab : 'new';
    const newBookings = STATE.bookings.filter(b => isNewOrActiveStatus(b.status));
    const completed = STATE.bookings.filter(b => b.status === 'Completed');
    const cancelled = STATE.bookings.filter(b => b.status === 'Cancelled');
    const tabIndex = activeTab === 'completed' ? 1 : (activeTab === 'cancelled' ? 2 : 0);
    const startPillIndex = mbLastTabSwitchDir !== 0 ? mbPrevTabIndex : tabIndex;
    const panelAnimClass = mbLastTabSwitchDir > 0 ? 'mb-panel-from-right' : (mbLastTabSwitchDir < 0 ? 'mb-panel-from-left' : '');

    let shown = newBookings.slice();
    if (activeTab === 'completed') shown = completed.slice();
    if (activeTab === 'cancelled') shown = cancelled.slice();
    if (STATE.focusedBookingId) {
      shown.sort((a, b) => (a.id === STATE.focusedBookingId ? -1 : b.id === STATE.focusedBookingId ? 1 : 0));
    }

    const avatar = '<div class="w-9 h-9 rounded-full bg-gradient-to-br from-brandBlue to-brandSky text-white font-extrabold text-xs flex items-center justify-center shrink-0 shadow-xs">' + esc((STATE.customer.name || 'C').charAt(0).toUpperCase()) + '</div>';

    const emptyCopy = activeTab === 'completed'
      ? { icon: '✓', iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-100', title: 'No completed bookings yet', desc: 'Your finished repairs, invoices, and warranty cards will appear here.' }
      : (activeTab === 'cancelled'
        ? { icon: '✕', iconBg: 'bg-rose-50 text-rose-600 border-rose-100', title: 'No cancelled bookings', desc: 'You do not have any cancelled service requests.' }
        : { icon: '◷', iconBg: 'bg-blue-50 text-brandBlue border-blue-100', title: 'Not booked any service yet..', desc: 'No active booking right now. Swipe left to check Completed or Cancelled.' });

    const pillStyleMap = {
      new: 'background:linear-gradient(135deg,#0B2545 0%,#0E5EBF 58%,#0879D1 100%);box-shadow:0 5px 14px rgba(8,121,209,0.28);',
      completed: 'background:linear-gradient(135deg,#065F46 0%,#059669 60%,#0D9488 100%);box-shadow:0 5px 14px rgba(5,150,105,0.28);',
      cancelled: 'background:linear-gradient(135deg,#9F1239 0%,#E11D48 100%);box-shadow:0 5px 14px rgba(225,29,72,0.26);'
    };
    const dotColorMap = {
      new: 'bg-brandBlue',
      completed: 'bg-emerald-600',
      cancelled: 'bg-rose-600'
    };
    const pillCss = pillStyleMap[activeTab] || pillStyleMap.new;

    root.innerHTML = `
      <div class="space-y-4 max-w-2xl mx-auto">
        <!-- Professional Segmented Coloured Tabs with Swipe Support -->
        <div class="space-y-1.5" data-mb-swipe-zone="true">
          <div id="mb-slider-tabs" role="tablist" aria-label="Booking status filter" class="relative grid grid-cols-3 p-1 rounded-2xl bg-slate-100/95 border border-slate-200/90 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06),0_2px_10px_rgba(15,23,42,0.04)]">
            <div id="mb-slider-pill" class="pointer-events-none absolute top-1 bottom-1 left-1 rounded-xl" style="width:calc((100% - 8px) / 3); transform:translate3d(${startPillIndex * 100}%,0,0); ${pillCss}"></div>

            <button type="button" role="tab" aria-selected="${activeTab === 'new' ? 'true' : 'false'}" data-mb-tab="new" onclick="FixflyPlatform.setMyBookingsTab('new')" class="mb-seg-btn relative z-10 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 min-h-[48px] py-1.5 px-1.5 sm:px-2.5 rounded-xl transition-colors duration-200 cursor-pointer ${activeTab === 'new' ? 'text-white' : 'text-slate-600 hover:text-brandNavy'}">
              <span class="inline-flex items-center justify-center gap-1">
                <svg class="w-3.5 h-3.5 shrink-0 ${activeTab === 'new' ? 'text-sky-200' : 'text-brandBlue'}" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l2.5 2.5m6-2.5a8.5 8.5 0 11-17 0 8.5 8.5 0 0117 0z"/></svg>
                <span class="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-extrabold leading-none ${activeTab === 'new' ? 'bg-white/20 text-white border border-white/25' : 'bg-blue-100/90 text-blue-800'}">${newBookings.length}</span>
              </span>
              <span class="text-[11px] sm:text-xs font-bold tracking-tight leading-tight whitespace-nowrap">New Booking</span>
            </button>

            <button type="button" role="tab" aria-selected="${activeTab === 'completed' ? 'true' : 'false'}" data-mb-tab="completed" onclick="FixflyPlatform.setMyBookingsTab('completed')" class="mb-seg-btn relative z-10 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 min-h-[48px] py-1.5 px-1.5 sm:px-2.5 rounded-xl transition-colors duration-200 cursor-pointer ${activeTab === 'completed' ? 'text-white' : 'text-slate-600 hover:text-emerald-800'}">
              <span class="inline-flex items-center justify-center gap-1">
                <svg class="w-3.5 h-3.5 shrink-0 ${activeTab === 'completed' ? 'text-emerald-200' : 'text-emerald-600'}" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                <span class="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-extrabold leading-none ${activeTab === 'completed' ? 'bg-white/20 text-white border border-white/25' : 'bg-emerald-100/90 text-emerald-800'}">${completed.length}</span>
              </span>
              <span class="text-[11px] sm:text-xs font-bold tracking-tight leading-tight whitespace-nowrap">Completed</span>
            </button>

            <button type="button" role="tab" aria-selected="${activeTab === 'cancelled' ? 'true' : 'false'}" data-mb-tab="cancelled" onclick="FixflyPlatform.setMyBookingsTab('cancelled')" class="mb-seg-btn relative z-10 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 min-h-[48px] py-1.5 px-1.5 sm:px-2.5 rounded-xl transition-colors duration-200 cursor-pointer ${activeTab === 'cancelled' ? 'text-white' : 'text-slate-600 hover:text-rose-700'}">
              <span class="inline-flex items-center justify-center gap-1">
                <svg class="w-3.5 h-3.5 shrink-0 ${activeTab === 'cancelled' ? 'text-rose-200' : 'text-rose-600'}" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                <span class="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-extrabold leading-none ${activeTab === 'cancelled' ? 'bg-white/20 text-white border border-white/25' : 'bg-rose-100/90 text-rose-700'}">${cancelled.length}</span>
              </span>
              <span class="text-[11px] sm:text-xs font-bold tracking-tight leading-tight whitespace-nowrap">Cancelled</span>
            </button>
          </div>
          <div class="flex items-center justify-center gap-1.5 pt-0.5" aria-hidden="true">
            <span class="h-1 rounded-full transition-all duration-300 ${tabIndex === 0 ? 'w-5 ' + dotColorMap.new : 'w-1.5 bg-slate-300'}"></span>
            <span class="h-1 rounded-full transition-all duration-300 ${tabIndex === 1 ? 'w-5 ' + dotColorMap.completed : 'w-1.5 bg-slate-300'}"></span>
            <span class="h-1 rounded-full transition-all duration-300 ${tabIndex === 2 ? 'w-5 ' + dotColorMap.cancelled : 'w-1.5 bg-slate-300'}"></span>
            <span class="text-[10px] font-medium text-slate-400 ml-1 sm:hidden">Swipe left / right</span>
          </div>
        </div>

        <!-- Compact Customer Strip (No Duplicate Book Now Button) -->
        <div class="bg-white/95 rounded-2xl px-3.5 py-2.5 border border-slate-200/80 flex items-center justify-between gap-2.5 shadow-2xs">
          <div class="flex items-center gap-2.5 min-w-0">
            ${avatar}
            <div class="min-w-0">
              <div class="text-xs sm:text-sm font-extrabold text-brandNavy truncate">${esc(STATE.customer.name || 'Fixfly Customer')}</div>
              <div class="text-[11px] text-slate-500 truncate">${esc(STATE.customer.phoneDisplay || STATE.customer.email || '')}</div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="FixflyPlatform.loadMyBookingsData({ fresh: true })" title="Refresh bookings" aria-label="Refresh bookings" class="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center transition cursor-pointer">↻</button>
            <button type="button" onclick="FixflyPlatform.switchBookingLookup()" class="px-3 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold transition cursor-pointer">Switch</button>
          </div>
        </div>

        <div id="mb-cards-panel" class="${panelAnimClass}">
          ${shown.length === 0
            ? `<div class="bg-white rounded-3xl p-8 text-center border border-slate-200/80 shadow-xs space-y-2">
                 <div class="w-11 h-11 rounded-2xl border flex items-center justify-center text-base font-bold mx-auto ${emptyCopy.iconBg}">${emptyCopy.icon}</div>
                 <div class="text-sm font-extrabold text-brandNavy">${esc(emptyCopy.title)}</div>
                 <p class="text-xs text-slate-500 max-w-xs mx-auto">${esc(emptyCopy.desc)}</p>
               </div>`
            : `<div class="space-y-3.5">${shown.map(renderBookingCard).join('')}</div>`}
        </div>
      </div>`;

    if (mbLastTabSwitchDir !== 0) {
      mbPrevTabIndex = tabIndex;
      mbLastTabSwitchDir = 0;
      const pill = document.getElementById('mb-slider-pill');
      if (pill && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            pill.style.transform = 'translate3d(' + (tabIndex * 100) + '%,0,0)';
          });
        });
      }
    } else {
      mbPrevTabIndex = tabIndex;
    }
  }

  function initMyBookingsSwipe() {
    if (mbSwipeInitialized || typeof document === 'undefined') return;
    mbSwipeInitialized = true;

    let startX = 0;
    let startY = 0;
    let startTs = 0;
    let tracking = false;

    function isSwipeAllowed(target) {
      if (!STATE.customer) return false;
      const v = document.getElementById('view-my-bookings');
      if (!v || v.classList.contains('hidden')) return false;
      const modalIds = ['custom-booking-modal', 'fixfly-warranty-claim-modal', 'fixfly-image-lightbox'];
      if (modalIds.some(id => { const el = document.getElementById(id); return el && !el.classList.contains('hidden'); })) return false;
      if (!target || !v.contains(target)) return false;
      if (target.closest && target.closest('input, textarea, select, [data-no-swipe]')) return false;
      // Ignore horizontal-scroll sub-containers so we never hijack table/gallery scrolls
      let node = target;
      while (node && node !== v) {
        if (node.scrollWidth > node.clientWidth + 6) {
          const ov = window.getComputedStyle ? window.getComputedStyle(node).overflowX : '';
          if (ov === 'auto' || ov === 'scroll') return false;
        }
        node = node.parentElement;
      }
      return true;
    }

    document.addEventListener('touchstart', function (e) {
      tracking = false;
      if (!e.touches || e.touches.length !== 1) return;
      if (!isSwipeAllowed(e.target)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTs = Date.now();
      tracking = true;
    }, { passive: true });

    document.addEventListener('touchcancel', function () {
      tracking = false;
    }, { passive: true });

    document.addEventListener('touchend', function (e) {
      if (!tracking) return;
      tracking = false;
      if (!e.changedTouches || !e.changedTouches.length) return;
      const dt = Date.now() - startTs;
      if (dt > 750) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.35) return;

      const curIdx = MB_TAB_ORDER.indexOf(STATE.activeTab);
      const safeIdx = curIdx === -1 ? 0 : curIdx;
      const nextIdx = dx < 0 ? safeIdx + 1 : safeIdx - 1;
      if (nextIdx >= 0 && nextIdx < MB_TAB_ORDER.length) {
        setMyBookingsTab(MB_TAB_ORDER[nextIdx]);
      }
    }, { passive: true });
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
        STATE.activeTab = 'new';
      }
      closeClaimModal();
      await loadMyBookingsData();
      scrollToFocusedBooking();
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
      const CACHE_KEY = 'fixfly_public_settings_v1';
      let res = null;
      try {
        const cachedRaw = sessionStorage.getItem(CACHE_KEY);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (parsed && parsed.savedAt && (Date.now() - parsed.savedAt) < 600000 && parsed.data) {
            res = parsed.data;
          }
        }
      } catch (_) {}
      if (!res) {
        // Use credentials: 'omit' and no Authorization header so Vercel Edge CDN serves HIT (0 Firestore reads)
        const httpRes = await fetch(resolveApiUrl('/api/public'), { credentials: 'omit' });
        if (httpRes && httpRes.ok) {
          res = await httpRes.json().catch(() => null);
          if (res && res.settings) {
            try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), data: res })); } catch (_) {}
          }
        }
      }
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
    // Background 15s polling and focus auto-refetch intentionally disabled to keep
    // Firestore daily reads near zero. Customer bookings load on navigation and on manual refresh.
    if (livePollTimer) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  }

  let userPtrInitialized = false;
  function initUserPullToRefresh() {
    if (userPtrInitialized || typeof document === 'undefined' || !document.body) return;
    userPtrInitialized = true;

    let indicator = document.getElementById('user-ptr-indicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'user-ptr-indicator';
      indicator.setAttribute('aria-live', 'polite');
      indicator.style.cssText = 'position:fixed;top:0;left:50%;transform:translate(-50%,-72px);z-index:85;display:inline-flex;align-items:center;gap:8px;padding:8px 15px;border-radius:9999px;background:#0F2544;color:#ffffff;font-size:12px;font-weight:700;box-shadow:0 10px 26px rgba(15,37,68,0.28);pointer-events:none;opacity:0;transition:transform 0.18s ease,opacity 0.18s ease;white-space:nowrap;';
      indicator.innerHTML = '<span id="user-ptr-icon" style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;font-size:13px;transition:transform 0.16s ease;">↓</span><span id="user-ptr-label">Pull to refresh</span>';
      document.body.appendChild(indicator);
    }

    const THRESHOLD = 68;
    const MAX_PULL = 112;
    let startY = 0;
    let startX = 0;
    let pulling = false;
    let pullDist = 0;
    let refreshing = false;

    function isMyBookingsVisible() {
      const v = document.getElementById('view-my-bookings');
      return Boolean(v && !v.classList.contains('hidden'));
    }

    function isOverlayOpen() {
      const ids = ['custom-booking-modal', 'fixfly-warranty-claim-modal', 'fixfly-image-lightbox'];
      return ids.some(id => {
        const el = document.getElementById(id);
        return Boolean(el && !el.classList.contains('hidden'));
      });
    }

    function setVisual(y, text, spinning, ready) {
      const iconEl = document.getElementById('user-ptr-icon');
      const labelEl = document.getElementById('user-ptr-label');
      if (labelEl) labelEl.textContent = text;
      if (iconEl) {
        if (spinning) {
          iconEl.innerHTML = '<span class="animate-spin" style="display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,0.35);border-top-color:#38BDF8;border-radius:9999px;"></span>';
        } else {
          iconEl.textContent = '↓';
          iconEl.style.transform = ready ? 'rotate(180deg)' : 'rotate(0deg)';
        }
      }
      if (y <= 0 && !spinning) {
        indicator.style.opacity = '0';
        indicator.style.transform = 'translate(-50%,-72px)';
      } else {
        const topOffset = Math.min(76, Math.max(14, y));
        indicator.style.opacity = '1';
        indicator.style.transform = 'translate(-50%,' + topOffset + 'px)';
      }
    }

    function getScrollTop() {
      return window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    }

    document.addEventListener('touchstart', function (e) {
      if (refreshing || !e.touches || e.touches.length !== 1) return;
      if (!isMyBookingsVisible() || isOverlayOpen()) return;
      if (getScrollTop() > 2) return;
      const target = e.target;
      if (target && target.closest && target.closest('input, textarea, select, [data-no-ptr]')) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      pulling = true;
      pullDist = 0;
      indicator.style.transition = 'none';
    }, { passive: true });

    document.addEventListener('touchmove', function (e) {
      if (!pulling || refreshing || !e.touches || e.touches.length !== 1) return;
      if (getScrollTop() > 2) {
        pulling = false;
        pullDist = 0;
        indicator.style.transition = 'transform 0.18s ease,opacity 0.18s ease';
        setVisual(0, 'Pull to refresh', false, false);
        return;
      }
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (dy <= 6 || dx > dy * 1.15) {
        if (dy < -8) {
          pulling = false;
          pullDist = 0;
          setVisual(0, 'Pull to refresh', false, false);
        }
        return;
      }
      if (e.cancelable) e.preventDefault();
      pullDist = Math.min(MAX_PULL, dy * 0.55);
      const ready = pullDist >= THRESHOLD;
      setVisual(pullDist, ready ? 'Release to refresh' : 'Pull to refresh', false, ready);
    }, { passive: false });

    function handleRelease() {
      if (!pulling) return;
      pulling = false;
      indicator.style.transition = 'transform 0.18s ease,opacity 0.18s ease';
      if (pullDist >= THRESHOLD && !refreshing) {
        refreshing = true;
        pullDist = 0;
        setVisual(58, 'Refreshing bookings...', true, false);
        Promise.resolve(loadMyBookingsData({ fresh: true }))
          .catch(() => {})
          .finally(() => {
            setTimeout(() => {
              refreshing = false;
              setVisual(0, 'Pull to refresh', false, false);
            }, 260);
          });
      } else {
        pullDist = 0;
        setVisual(0, 'Pull to refresh', false, false);
      }
    }

    document.addEventListener('touchend', handleRelease, { passive: true });
    document.addEventListener('touchcancel', handleRelease, { passive: true });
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
    } else if (isMyBookingsPath && !hasTrackToken) {
      await loadMyBookingsData({ resetTab: true });
    } else if (!hasTrackToken && readCustomerToken()) {
      await loadMyBookingsData({ silent: true });
    }
    prefillBookingFormFromCustomer();
    startLiveBookingSync();
    initUserPullToRefresh();
    initMyBookingsSwipe();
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
    autoDetectBookingLocation,
    selectBookingDevice,
    toggleBookingIssue,
    selectBookingDateMode,
    resetHeroBookingForm,
    submitBookingForm,
    loadMyBookingsData,
    loadMyBookingsView: function () {
      if (!extractUrlTrackToken() && !pendingRedeemPromise) {
        STATE.focusedBookingId = null;
        STATE.activeTab = 'new';
      }
      return loadMyBookingsData({ resetTab: true });
    },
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
