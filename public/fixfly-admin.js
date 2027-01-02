/* Fixfly App-Like Mobile-First Admin Panel (Home 3 Task Cards, All-Optional Add Task, Real Notifications, Billing & More Hub) */
(function () {
  'use strict';

  const ADMIN_TOKEN_KEY = 'fixfly_admin_token';

  const PRIMARY_NAV = [
    { id: 'tasks', label: 'Tasks' },
    { id: 'customers', label: 'Customers' },
    { id: 'billing', label: 'Billing' },
    { id: 'more', label: 'More' }
  ];

  // Strict 5 approved warranty durations (+ explicit No Warranty)
  const WARRANTY_SELECT_OPTIONS = [
    { code: 'none', label: 'No Warranty' },
    { code: '30_days', label: '30 days' },
    { code: '90_days', label: '90 days' },
    { code: '180_days', label: '180 days' },
    { code: '1_year', label: '1 year' },
    { code: '5_years', label: '5 years' }
  ];

  const STATE = {
    admin: null,
    setupStatus: null,
    activeTab: 'tasks',
    taskFilter: 'pending', // 'pending' | 'completed' | 'cancelled'
    billingSubTab: 'invoices', // 'invoices' | 'payments'
    bookings: [],
    allBookings: [],
    hydratedBookingsById: {},
    tasksLoadedOnce: false,
    tasksSyncing: false,
    lastTasksSyncError: '',
    tabReqSeq: 0,
    lastTasksDigest: '',
    engineers: [],
    services: [],
    invoices: [],
    payments: [],
    outstandingInvoices: [],
    customers: [],
    amcEnquiries: [],
    warrantyClaims: [],
    notificationLogs: [],
    whatsappMessages: [],
    overview: null,
    taskCounts: null,
    reports: null,
    settings: null,
    readiness: null,
    integrationConfig: null,
    searchQuery: '',
    reportFilters: { dateFrom: '', dateTo: '', status: '' },
    modalBooking: null,
    modalInvoice: null,
    modalClaim: null,
    newTaskDeviceType: '',
    completeSpares: [],
    completeIdemKey: null,
    completeSubmitting: false,
    rescheduleImages: [],
    quickMode: 'complete', // 'complete' | 'reschedule'
    quickDeviceType: 'Laptop',
    quickSpares: [],
    quickRescheduleImages: [],
    quickSubmitting: false,
    quickIdemKey: null,
    alerts: [],
    unreadAlertsCount: 0,
    newAmcCount: 0,
    totalEarning: 0,
    totalExpense: 0,
    totalProfit: 0,
    paymentSubTab: 'earning', // 'earning' | 'profit'
    paymentCompletedTasks: [],
    paymentAvailableEngineers: [],
    paymentAvailableYears: [],
    paymentFilters: { engineer: '', month: '', year: '' },
    modalExpenseTask: null,
    activeCmsSubTab: 'software',
    seenAlertIds: {},
    seenBookingIds: {},
    alertsInitialized: false,
    alertsTimer: null,
    alertsPollInFlight: false,
    ringEnabled: true,
    ringAudioCtx: null,
    ringInterval: null,
    ringStopTimer: null,
    ringingNow: false,
    lastRingBookingId: '',
    pwaDeferredPrompt: null,
    pwaInstalled: false,
    activeSettingsTab: 'general',
    mailFolder: 'inbox',
    mailMessages: [],
    mailCounts: { inbox: 0, unread: 0, starred: 0, sent: 0, drafts: 0, spam: 0, trash: 0 },
    mailSearch: '',
    mailUnreadOnly: false,
    selectedMailId: '',
    mailSenderEmail: 'info@fixfly.in',
    mailSenderFrom: 'Fixfly Innovations <info@fixfly.in>',
    mailResendConfigured: false,
    emailSignatureDraft: null,
    securityConfig: null,
    settingsDraft: {}
  };

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderAdminNoteBoxHtml(rawNote, label = 'Admin Note') {
    const clean = String(rawNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!clean) return '';
    return `
      <div class="rounded-xl bg-rose-50 border border-rose-200 border-l-4 border-l-rose-600 px-3 py-2.5 overflow-hidden min-w-0">
        <div class="text-[10px] font-extrabold uppercase tracking-wider text-rose-700 mb-1">📌 ${esc(label)}</div>
        <p class="text-xs font-bold text-rose-600 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">${esc(clean)}</p>
      </div>`;
  }

  function renderSimpleAdminNoteInputHtml(inputId, initialValue, placeholder) {
    const val = String(initialValue || '');
    return `
      <div class="space-y-1">
        <label for="${esc(inputId)}" class="block text-[11px] font-extrabold text-rose-700">📌 Admin Note for Engineer <span class="text-slate-400 font-normal">(Shown in Red)</span></label>
        <textarea id="${esc(inputId)}" rows="3" maxlength="1500" placeholder="${esc(placeholder || 'Write instructions for engineer...')}" class="w-full bg-rose-50/40 focus:bg-white border border-rose-200 focus:border-rose-500 rounded-xl px-3 py-2 text-xs font-semibold leading-relaxed text-rose-700 placeholder:text-rose-300 outline-none resize-y break-words [overflow-wrap:anywhere] transition">${esc(val)}</textarea>
      </div>`;
  }

  function cleanAddressForMaps(raw) {
    return String(raw || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,;-]+|[\s,;-]+$/g, '')
      .trim();
  }

  function extractCoordsFromMapsUrl(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!u) return '';
    const patterns = [
      /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i,
      /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i,
      /[?&](?:q|query|destination|daddr|ll)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i
    ];
    for (const re of patterns) {
      const m = u.match(re);
      if (m) {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          return `${lat},${lng}`;
        }
      }
    }
    return '';
  }

  function simplifyAddressForMapsSearch(rawAddr) {
    const cleaned = cleanAddressForMaps(rawAddr);
    if (!cleaned) return '';
    // Strip leading indoor apartment/flat/room/wing codes (e.g. "1404, B-3 Anandam, cloud city Kharghar" -> "Anandam, cloud city Kharghar")
    // so Google Maps lands on the exact building/society pin instead of failing on flat numbers.
    let refined = cleaned
      .replace(/^(?:(?:flat|room|house|home|office|shop|unit|apt|apartment|suite|cabin|floor|flr|gala|chawl)(?:\s+no\.?|\s*#)?\s*[A-Za-z0-9\/-]+(?:\s*,\s*|\s+))+/i, '')
      .replace(/^(?:\d{1,4}[A-Za-z]?(?:\/\d{1,4}[A-Za-z]?)?\s*,\s*)+/i, '')
      .replace(/^(?:(?:wing|block|tower)\s+[A-Za-z0-9-]+|[A-Za-z]-\d{1,3}[A-Za-z]?|\d{1,3}-[A-Za-z])\s*,?\s+/i, '')
      .replace(/\s*,\s*,+/g, ', ')
      .replace(/^[\s,;-]+|[\s,;-]+$/g, '')
      .trim();

    const words = refined.split(/\s+/).filter(Boolean);
    if (refined.length >= 10 && words.length >= 2) {
      return refined;
    }
    return cleaned;
  }

  function buildCustomerLocationUrl(booking) {
    const b = booking || {};
    const isHttpsUrl = (u) => /^https:\/\/[^\s]+$/i.test(u);
    const isGoogleMapsShortUrl = (u) => isHttpsUrl(u) && /(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(u);
    const rawAddr = String(b.serviceAddress || b.customerAddress || '').trim();
    const rawMapLink = String(b.customerMapUrl || b.locationUrl || b.mapUrl || '').trim();

    const lat = Number(b.latitude != null ? b.latitude : b.lat);
    const lng = Number(b.longitude != null ? b.longitude : b.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
    }

    const linkCoords = extractCoordsFromMapsUrl(rawMapLink) || extractCoordsFromMapsUrl(rawAddr);
    if (linkCoords) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(linkCoords)}`;
    }

    if (isGoogleMapsShortUrl(rawMapLink)) return rawMapLink;
    if (isGoogleMapsShortUrl(rawAddr)) return rawAddr;

    let searchAddr = simplifyAddressForMapsSearch(rawAddr);
    if (!searchAddr) return '';
    const lowerAddr = searchAddr.toLowerCase();
    const extras = [b.area, b.landmark, b.city || b.customerCity, b.pincode]
      .map(cleanAddressForMaps)
      .filter(part => part && !lowerAddr.includes(part.toLowerCase()));
    if (extras.length) {
      searchAddr = `${searchAddr}, ${extras.join(', ')}`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchAddr)}`;
  }

  function installAdminLocationClickGuard() {
    if (window.__fixflyAdminLocGuardInstalled) return;
    window.__fixflyAdminLocGuardInstalled = true;
    document.addEventListener('click', (ev) => {
      const link = ev.target && ev.target.closest ? ev.target.closest('a[data-location-url]') : null;
      if (!link) return;
      ev.stopPropagation();
      const url = String(link.getAttribute('data-location-url') || '').trim();
      if (!url) return;
      try {
        if (window.FixflyAdminNative && typeof window.FixflyAdminNative.openExternalUrl === 'function') {
          if (window.FixflyAdminNative.openExternalUrl(url)) {
            ev.preventDefault();
            return;
          }
        }
      } catch (_) {}
    }, true);
  }
  installAdminLocationClickGuard();

  function formatInr(amount) {
    const n = Number(amount || 0);
    const safe = Number.isFinite(n) ? n : 0;
    return '₹' + safe.toLocaleString('en-IN', {
      minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function formatDate(str) {
    if (!str) return 'Flexible Date';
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
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  }

  function getTodayYmd() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    return parts.find(p => p.type === 'year').value + '-' +
      parts.find(p => p.type === 'month').value + '-' +
      parts.find(p => p.type === 'day').value;
  }

  function formatDeviceDisplay(b) {
    if (!b) return 'General Device';
    const model = String(b.deviceModel || '').trim();
    const cat = String(b.deviceCategory || '').trim();
    if (model && cat && cat !== 'General Device' && cat !== 'Computer / Device') {
      return cat + ' • ' + model;
    }
    return model || cat || 'General Device';
  }

  function notifStatusMeta(status) {
    const s = String(status || 'skipped').toLowerCase();
    if (s === 'sent' || s === 'delivered' || s === 'read') {
      return { label: 'Sent ✓', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    }
    if (s === 'pending_config') {
      return { label: 'API Setup Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
    if (s === 'failed') {
      return { label: 'Failed', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    }
    return { label: 'Not Sent (No Contact)', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }

  function readAdminToken() {
    try {
      const s = sessionStorage.getItem(ADMIN_TOKEN_KEY);
      if (s) return s;
    } catch (e) {}
    try {
      const l = localStorage.getItem(ADMIN_TOKEN_KEY);
      if (l) return l;
    } catch (e) {}
    return '';
  }

  function saveAdminToken(tok) {
    if (!tok) return;
    try { sessionStorage.setItem(ADMIN_TOKEN_KEY, tok); } catch (e) {}
    try { localStorage.setItem(ADMIN_TOKEN_KEY, tok); } catch (e) {}
  }

  function getHeaders(extra, method) {
    const m = String(method || 'GET').toUpperCase();
    const base = { 'Accept': 'application/json', 'X-Fixfly-Admin': '1' };
    if (m !== 'GET' && m !== 'HEAD') {
      base['Content-Type'] = 'application/json';
    }
    const h = Object.assign(base, extra || {});
    const tok = readAdminToken();
    if (tok) h['Authorization'] = 'Bearer ' + tok;
    return h;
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

  const API_BASE = (typeof window !== 'undefined' && window.location && (window.location.protocol === 'file:' || window.location.hostname === 'appassets.androidplatform.net'))
    ? 'https://fixfly.in'
    : '';

  function resolveApiUrl(url) {
    if (!url) return url;
    if (/^https?:\/\//i.test(url)) return url;
    return API_BASE + url;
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
        if (ok) {
          edgeSessionWarmed = true;
          try {
            if (window.FixflyAdminNative && typeof window.FixflyAdminNative.flushCookies === 'function') {
              window.FixflyAdminNative.flushCookies();
            }
          } catch (_) {}
        }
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
        if (!done && checks < 10) {
          pollTimer = setTimeout(probeClearance, 550);
        }
      }

      pollTimer = setTimeout(probeClearance, 600);
      hardTimer = setTimeout(() => finish(false), 6200);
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
    const method = String(baseOpts.method || 'GET').toUpperCase();
    const timeoutMs = Number(baseOpts.timeoutMs || 15000);
    const maxAttempts = Number(baseOpts.maxAttempts || 3);
    const fullUrl = resolveApiUrl(url);

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let ctrl = null;
      let timer = null;
      try {
        const fetchOpts = Object.assign({}, baseOpts);
        delete fetchOpts.timeoutMs;
        delete fetchOpts.maxAttempts;
        fetchOpts.headers = getHeaders(baseOpts.headers, method);

        if (typeof AbortController !== 'undefined' && !fetchOpts.signal) {
          ctrl = new AbortController();
          fetchOpts.signal = ctrl.signal;
          timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, timeoutMs);
        }
        const resp = await fetch(fullUrl, fetchOpts);
        if (timer) clearTimeout(timer);

        const rawText = await resp.text();
        let data = {};
        let isJson = false;
        if (rawText) {
          try {
            data = JSON.parse(rawText);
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
            await new Promise(r => setTimeout(r, 380));
            continue;
          }

          if (isEdgeChallenge) {
            const challengeErr = new Error('Connection security check interrupted sync. Pull down or tap Retry to refresh.');
            challengeErr.status = resp.status;
            challengeErr.isEdgeChallenge = true;
            throw challengeErr;
          }

          const errMsg = extractApiError(data, 'Request failed (' + resp.status + ')');
          const err = new Error(errMsg);
          err.status = resp.status;
          const isQuota = resp.status === 429 || /resource_exhausted|quota exceeded/i.test(errMsg);
          if (attempt < maxAttempts && method === 'GET' && !isQuota && resp.status >= 500) {
            lastErr = err;
            await new Promise(r => setTimeout(r, 350));
            continue;
          }
          throw err;
        }
        edgeSessionWarmed = true;
        return data;
      } catch (err) {
        if (timer) clearTimeout(timer);
        if (err && (err.isEdgeChallenge || (err.status && err.status < 500))) {
          throw err;
        }
        const rawMsg = String((err && err.message) || '');
        const isAbort = err && (err.name === 'AbortError' || rawMsg.toLowerCase().includes('abort'));
        const isNetworkFail = !err || err.name === 'TypeError' || /failed to fetch|load failed|networkerror|network request failed/i.test(rawMsg);
        if (isAbort) {
          lastErr = new Error('Server took too long to respond. Tap Retry.');
        } else if (isNetworkFail) {
          lastErr = new Error('Unable to connect to Fixfly server. Check internet connection and tap Retry.');
        } else {
          lastErr = err;
        }
        if (attempt < maxAttempts && (method === 'GET' || isNetworkFail)) {
          await new Promise(r => setTimeout(r, 550));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr || new Error('Request failed.');
  }

  function badgeClass(status) {
    const map = {
      'New': 'bg-sky-50 text-sky-700 border-sky-200',
      'Confirmed': 'bg-blue-50 text-brandBlue border-blue-200',
      'In Progress': 'bg-indigo-50 text-indigo-700 border-indigo-200',
      'Rescheduled': 'bg-amber-50 text-amber-800 border-amber-200',
      'Completed': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Cancelled': 'bg-rose-50 text-rose-700 border-rose-200',
      'Paid': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Partially Paid': 'bg-amber-50 text-amber-800 border-amber-200',
      'Unpaid': 'bg-rose-50 text-rose-700 border-rose-200',
      'Received': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Pending': 'bg-amber-50 text-amber-800 border-amber-200',
      'Refunded': 'bg-slate-100 text-slate-700 border-slate-300',
      'Submitted': 'bg-sky-50 text-sky-700 border-sky-200',
      'Under Review': 'bg-amber-50 text-amber-800 border-amber-200',
      'Approved': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'Rejected': 'bg-rose-50 text-rose-700 border-rose-200',
      'Resolved': 'bg-slate-100 text-slate-700 border-slate-300',
      'sent': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'configured': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'configured_signed': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      'pending_config': 'bg-amber-50 text-amber-800 border-amber-200',
      'failed': 'bg-rose-50 text-rose-700 border-rose-200'
    };
    return map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  }

  function showToast(message, isError) {
    let el = document.getElementById('fixfly-admin-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fixfly-admin-toast';
      el.className = 'fixed bottom-24 md:bottom-6 right-4 left-4 sm:left-auto z-[90] max-w-sm px-4 py-3 rounded-2xl shadow-xl text-xs font-bold border transition';
      document.body.appendChild(el);
    }
    el.className = 'fixed bottom-24 md:bottom-6 right-4 left-4 sm:left-auto z-[90] max-w-sm px-4 py-3 rounded-2xl shadow-xl text-xs font-bold border transition ' +
      (isError ? 'bg-rose-600 text-white border-rose-700' : 'bg-brandNavy text-white border-slate-700');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 4200);
  }

  function copyText(text, label) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast((label || 'Link') + ' copied!')).catch(() => showToast('Copy failed', true));
    } else {
      showToast('Copy not supported on this device', true);
    }
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file selected.'));
      if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
        return reject(new Error('Only JPG, PNG, or WEBP images are allowed.'));
      }
      if (file.size > 5 * 1024 * 1024) {
        return reject(new Error('Each image must be under 5 MB.'));
      }
      const reader = new FileReader();
      reader.onload = () => resolve({ dataUrl: reader.result, fileName: file.name || 'image.jpg' });
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });
  }

  // ==================== INSTANT LOCAL CACHE + NEW TASK RING ENGINE ====================
  const TASKS_CACHE_KEY = 'fixfly_admin_tasks_cache_v1';
  const RING_PREF_KEY = 'fixfly_admin_ring_enabled_v1';
  const SEEN_ALERTS_KEY = 'fixfly_admin_seen_alerts_v1';

  function loadRingPrefs() {
    try {
      const v = localStorage.getItem(RING_PREF_KEY);
      if (v === 'false') STATE.ringEnabled = false;
      else STATE.ringEnabled = true;
    } catch (e) { STATE.ringEnabled = true; }
    try {
      const savedSeen = JSON.parse(localStorage.getItem(SEEN_ALERTS_KEY) || '{}');
      if (savedSeen && typeof savedSeen === 'object') {
        STATE.seenAlertIds = Object.assign({}, savedSeen);
      }
    } catch (e) {}
    updateRingHeaderUi();
  }

  function persistSeenAlerts() {
    try {
      const keys = Object.keys(STATE.seenAlertIds || {});
      const trimmed = {};
      keys.slice(-150).forEach(k => { trimmed[k] = true; });
      localStorage.setItem(SEEN_ALERTS_KEY, JSON.stringify(trimmed));
    } catch (e) {}
  }

  function updateRingHeaderUi() {
    const btn = document.getElementById('admin-ring-btn');
    const icon = document.getElementById('admin-ring-icon');
    const label = document.getElementById('admin-ring-label');
    if (!btn) return;
    if (STATE.ringingNow) {
      btn.className = 'h-10 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl bg-rose-500 text-white border border-rose-300 text-[11px] font-extrabold transition animate-pulse cursor-pointer flex-shrink-0';
      if (icon) icon.textContent = '🔔';
      if (label) label.textContent = 'Stop Ring';
    } else if (STATE.ringEnabled) {
      btn.className = 'h-10 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 text-[11px] font-extrabold transition active:scale-95 cursor-pointer flex-shrink-0';
      if (icon) icon.textContent = '🔊';
      if (label) label.textContent = 'Ring ON';
    } else {
      btn.className = 'h-10 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 border border-white/15 text-[11px] font-bold transition active:scale-95 cursor-pointer flex-shrink-0';
      if (icon) icon.textContent = '🔇';
      if (label) label.textContent = 'Ring OFF';
    }
  }

  function unlockAudioContext() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!STATE.ringAudioCtx) {
        STATE.ringAudioCtx = new AC();
      }
      if (STATE.ringAudioCtx.state === 'suspended') {
        STATE.ringAudioCtx.resume().catch(() => {});
      }
      return STATE.ringAudioCtx;
    } catch (e) {
      return null;
    }
  }

  function playSingleRingBurst() {
    try {
      const ctx = unlockAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      // Loud, crisp incoming-order dual-tone telephone ring chime
      const notes = [
        { t: 0.00, f1: 880, f2: 1174.66, d: 0.14 },
        { t: 0.16, f1: 1046.5, f2: 1318.51, d: 0.14 },
        { t: 0.34, f1: 880, f2: 1174.66, d: 0.14 },
        { t: 0.50, f1: 1174.66, f2: 1567.98, d: 0.22 }
      ];
      notes.forEach(n => {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = 'triangle';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(n.f1, now + n.t);
        osc2.frequency.setValueAtTime(n.f2, now + n.t);
        gain.gain.setValueAtTime(0.001, now + n.t);
        gain.gain.exponentialRampToValueAtTime(0.32, now + n.t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);
        osc1.start(now + n.t);
        osc2.start(now + n.t);
        osc1.stop(now + n.t + n.d + 0.02);
        osc2.stop(now + n.t + n.d + 0.02);
      });
    } catch (e) {}
    try {
      if (navigator.vibrate) navigator.vibrate([320, 140, 320]);
    } catch (e) {}
  }

  function stopNewTaskRing() {
    if (STATE.ringInterval) {
      clearInterval(STATE.ringInterval);
      STATE.ringInterval = null;
    }
    if (STATE.ringStopTimer) {
      clearTimeout(STATE.ringStopTimer);
      STATE.ringStopTimer = null;
    }
    STATE.ringingNow = false;
    const banner = document.getElementById('admin-new-task-ring-banner');
    if (banner) banner.classList.add('hidden');
    updateRingHeaderUi();
    try {
      if (window.FixflyAndroidBridge && typeof window.FixflyAndroidBridge.stopRingtone === 'function') {
        window.FixflyAndroidBridge.stopRingtone();
      }
    } catch (e) {}
  }

  function showBrowserSystemNotification(title, body, bookingId) {
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const opts = {
        body: body || 'Open Fixfly Admin to assign an engineer.',
        icon: '/fixfly-logo.png',
        badge: '/fixfly-logo.png',
        tag: 'fixfly-new-task-' + (bookingId || 'latest'),
        renotify: true,
        requireInteraction: true,
        vibrate: [400, 200, 400, 200, 500],
        data: { url: '/admin', bookingId: bookingId || '' }
      };
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then(reg => {
          if (reg && typeof reg.showNotification === 'function') {
            reg.showNotification(title, opts);
          } else {
            new Notification(title, opts);
          }
        }).catch(() => {
          try { new Notification(title, opts); } catch (e) {}
        });
      } else {
        new Notification(title, opts);
      }
    } catch (e) {}
  }

  function playNewTaskRing(alertInfo, forcePlay) {
    if (!forcePlay && !STATE.ringEnabled) return;
    stopNewTaskRing();

    const code = (alertInfo && alertInfo.bookingCode) || 'NEW TASK';
    const cust = (alertInfo && alertInfo.customerName) || 'Customer';
    const dev = (alertInfo && (alertInfo.deviceModel || alertInfo.deviceCategory)) || 'Doorstep Repair';
    const issue = (alertInfo && alertInfo.issueSummary) || 'New booking received';
    STATE.lastRingBookingId = (alertInfo && alertInfo.bookingId) || '';
    STATE.ringingNow = true;
    updateRingHeaderUi();

    const banner = document.getElementById('admin-new-task-ring-banner');
    const titleEl = document.getElementById('admin-ring-banner-title');
    const subEl = document.getElementById('admin-ring-banner-sub');
    if (titleEl) titleEl.textContent = '🔔 New Task: ' + code + ' — ' + cust;
    if (subEl) subEl.textContent = dev + ' • ' + issue;
    if (banner) banner.classList.remove('hidden');

    // Trigger Android native phone ringtone + heads-up notification if inside APK
    let usedNativeRing = false;
    try {
      if (window.FixflyAndroidBridge && typeof window.FixflyAndroidBridge.triggerNewTaskRing === 'function') {
        window.FixflyAndroidBridge.triggerNewTaskRing(code, cust, dev + ' — ' + issue);
        usedNativeRing = true;
      }
    } catch (e) {}

    // Play crisp Web Audio incoming ring pattern (loops 8 times = ~11s unless stopped earlier)
    if (!usedNativeRing) {
      playSingleRingBurst();
      let bursts = 1;
      STATE.ringInterval = setInterval(() => {
        bursts += 1;
        playSingleRingBurst();
        if (bursts >= 8) {
          if (STATE.ringInterval) {
            clearInterval(STATE.ringInterval);
            STATE.ringInterval = null;
          }
          STATE.ringingNow = false;
          updateRingHeaderUi();
        }
      }, 1350);
    }

    STATE.ringStopTimer = setTimeout(() => {
      STATE.ringingNow = false;
      updateRingHeaderUi();
    }, 12000);

    showBrowserSystemNotification('🔔 New Fixfly Task: ' + code, cust + ' • ' + dev + ' (' + issue + ')', STATE.lastRingBookingId);
  }

  function silenceRingAndViewTasks() {
    const targetId = STATE.lastRingBookingId;
    stopNewTaskRing();
    STATE.taskFilter = 'pending';
    if (STATE.activeTab !== 'tasks') {
      switchOpsTab('tasks').then(() => {
        if (targetId && STATE.allBookings.some(b => b.id === targetId)) {
          openTaskDetailModal(targetId);
        }
      });
    } else {
      applyLocalTasksFilterAndRender();
      if (targetId && STATE.allBookings.some(b => b.id === targetId)) {
        openTaskDetailModal(targetId);
      }
    }
  }

  function testNewTaskRing() {
    unlockAudioContext();
    requestWebNotificationPermission();
    playNewTaskRing({
      bookingCode: 'TEST-RING',
      customerName: 'Ring Alert Active',
      deviceModel: 'New Task Alert',
      issueSummary: 'Automatic ring works even in background'
    }, true);
    showToast('🔊 New Task Ring tested! Auto-ring is active.');
  }

  function toggleOrTestRingAlert() {
    if (STATE.ringingNow) {
      stopNewTaskRing();
      showToast('Ring silenced.');
      return;
    }
    unlockAudioContext();
    requestWebNotificationPermission();
    STATE.ringEnabled = !STATE.ringEnabled;
    try { localStorage.setItem(RING_PREF_KEY, STATE.ringEnabled ? 'true' : 'false'); } catch (e) {}
    updateRingHeaderUi();
    try {
      if (window.FixflyAndroidBridge && typeof window.FixflyAndroidBridge.setBackgroundMonitorEnabled === 'function') {
        window.FixflyAndroidBridge.setBackgroundMonitorEnabled(STATE.ringEnabled);
      }
    } catch (e) {}
    if (STATE.ringEnabled) {
      playSingleRingBurst();
      showToast('🔊 Auto New-Task Ring ON (works in foreground & background)');
    } else {
      showToast('🔇 New-Task Ring Muted');
    }
  }

  function requestWebNotificationPermission() {
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    } catch (e) {}
  }

  function registerAdminServiceWorker() {
    try {
      if (window.location && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
          window.location.hostname !== 'appassets.androidplatform.net' &&
          'serviceWorker' in navigator) {
        navigator.serviceWorker.register('/admin-sw.js').catch(() => {});
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event && event.data && event.data.type === 'FIXFLY_STOP_RING_AND_OPEN') {
            silenceRingAndViewTasks();
          }
        });
      }
    } catch (e) {}
  }

  function computeBookingsDigest(bookings, counts) {
    if (!Array.isArray(bookings)) return '';
    const c = counts || {};
    const head = bookings.slice(0, 20).map(b => `${b.id}:${b.status}:${b.updatedAt || b.createdAt || ''}:${b.assignedEngineerId || ''}:${b.invoiceNumber || ''}`).join('|');
    return `${bookings.length}:${c.pending || 0}:${c.completed || 0}:${c.cancelled || 0}:${head}`;
  }

  function filterBookingsLocally(allList, filter, query) {
    const list = Array.isArray(allList) ? allList : [];
    const f = String(filter || 'pending').toLowerCase();
    let out = list;
    if (f === 'pending') {
      out = out.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status));
    } else if (f === 'completed') {
      out = out.filter(b => b.status === 'Completed');
    } else if (f === 'cancelled') {
      out = out.filter(b => b.status === 'Cancelled');
    }
    const q = String(query || '').trim().toLowerCase();
    if (q) {
      out = out.filter(b =>
        [b.bookingCode, b.bookingType, b.originalBookingCode, b.warrantyClaimCode, b.customerName, b.customerPhone, b.customerEmail, b.deviceCategory, b.deviceModel, b.serviceTitle, b.issueSummary, b.serviceAddress, b.invoiceNumber]
          .some(v => String(v || '').toLowerCase().includes(q))
      );
    }
    return out;
  }

  function applyLocalTasksFilterAndRender(syncNotice) {
    STATE.bookings = filterBookingsLocally(STATE.allBookings, STATE.taskFilter, STATE.searchQuery);
    renderDesktopSidebar();
    renderTasksHome(syncNotice);
  }

  function loadCachedTasksBundle() {
    try {
      const raw = localStorage.getItem(TASKS_CACHE_KEY);
      if (!raw) return false;
      const cached = JSON.parse(raw);
      if (!cached || !Array.isArray(cached.bookings)) return false;
      STATE.allBookings = cached.bookings;
      STATE.taskCounts = cached.counts || {
        pending: cached.bookings.filter(b => ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status)).length,
        completed: cached.bookings.filter(b => b.status === 'Completed').length,
        cancelled: cached.bookings.filter(b => b.status === 'Cancelled').length,
        total: cached.bookings.length
      };
      if (Array.isArray(cached.engineers)) STATE.engineers = cached.engineers;
      if (typeof cached.newAmcCount === 'number') STATE.newAmcCount = cached.newAmcCount;
      if (typeof cached.totalProfit === 'number' || typeof cached.totalEarning === 'number') {
        updateHeaderEarningBadge(cached.totalEarning, cached.totalProfit);
      }
      STATE.bookings = filterBookingsLocally(STATE.allBookings, STATE.taskFilter, STATE.searchQuery);
      STATE.tasksLoadedOnce = true;
      STATE.lastTasksDigest = computeBookingsDigest(STATE.allBookings, STATE.taskCounts);
      return true;
    } catch (e) {
      return false;
    }
  }

  function saveCachedTasksBundle(bundle) {
    try {
      if (!bundle || !Array.isArray(bundle.bookings)) return;
      // Store compact task summary fields only so localStorage stays tiny & instant (<150KB)
      const compactBookings = bundle.bookings.slice(0, 250).map(b => ({
        id: b.id,
        bookingCode: b.bookingCode,
        bookingType: b.bookingType,
        isWarrantySupport: b.isWarrantySupport,
        originalBookingCode: b.originalBookingCode,
        warrantyClaimCode: b.warrantyClaimCode,
        coveredItemName: b.coveredItemName,
        status: b.status,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        customerPhoneE164: b.customerPhoneE164,
        customerEmail: b.customerEmail,
        deviceCategory: b.deviceCategory,
        deviceModel: b.deviceModel,
        serviceTitle: b.serviceTitle,
        issueSummary: b.issueSummary,
        serviceAddress: b.serviceAddress,
        preferredDate: b.preferredDate,
        preferredTime: b.preferredTime,
        assignedEngineerId: b.assignedEngineerId,
        assignedEngineerName: b.assignedEngineerName,
        invoiceId: b.invoiceId,
        invoiceNumber: b.invoiceNumber,
        grandTotal: b.grandTotal,
        amountPaid: b.amountPaid,
        balanceDue: b.balanceDue,
        resolutionNote: b.resolutionNote,
        cancellationReason: b.cancellationReason,
        notificationSummary: b.notificationSummary,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt
      }));
      localStorage.setItem(TASKS_CACHE_KEY, JSON.stringify({
        bookings: compactBookings,
        counts: bundle.counts,
        engineers: bundle.engineers || [],
        newAmcCount: bundle.newAmcCount || 0,
        totalEarning: bundle.totalEarning || 0,
        totalProfit: bundle.totalProfit || 0,
        savedAt: Date.now()
      }));
    } catch (e) {}
  }

  function applyTasksBundle(bundle, opts) {
    const options = opts || {};
    if (!bundle || !Array.isArray(bundle.bookings)) return;

    const prevBookingIds = STATE.seenBookingIds;
    const hadBaseline = STATE.alertsInitialized;
    const newBookingsArrived = [];

    bundle.bookings.forEach(b => {
      if (hadBaseline && !prevBookingIds[b.id] && ['New', 'Confirmed'].includes(b.status)) {
        newBookingsArrived.push(b);
      }
      STATE.seenBookingIds[b.id] = true;
    });

    const incomingAlerts = Array.isArray(bundle.alerts) ? bundle.alerts : [];
    const newUnreadAlerts = [];
    incomingAlerts.forEach(a => {
      if (hadBaseline && !a.read && !STATE.seenAlertIds[a.id]) {
        newUnreadAlerts.push(a);
      }
      STATE.seenAlertIds[a.id] = true;
    });
    if (incomingAlerts.length > 0) persistSeenAlerts();
    STATE.alertsInitialized = true;

    const nowMs = Date.now();
    const recentMap = STATE.recentMutations || {};
    let mergedBookings = bundle.bookings.slice();
    let reconciled = false;

    Object.keys(recentMap).forEach(bid => {
      const entry = recentMap[bid];
      if (!entry || (nowMs - entry.at) > 90000) {
        delete recentMap[bid];
        return;
      }
      if (entry.deleted) {
        const idx = mergedBookings.findIndex(x => x && x.id === bid);
        if (idx >= 0) {
          mergedBookings.splice(idx, 1);
          reconciled = true;
        }
        return;
      }
      if (entry.booking) {
        const idx = mergedBookings.findIndex(x => x && x.id === bid);
        const incoming = idx >= 0 ? mergedBookings[idx] : null;
        const incomingUpdated = incoming ? String(incoming.updatedAt || '') : '';
        const localUpdated = String(entry.booking.updatedAt || '');
        const serverIsNewer = Boolean(incoming && incomingUpdated && localUpdated && incomingUpdated > localUpdated);
        if (serverIsNewer) {
          delete recentMap[bid];
        } else if (!incoming || incoming.status !== entry.booking.status || (localUpdated && incomingUpdated < localUpdated)) {
          if (idx >= 0) {
            mergedBookings[idx] = Object.assign({}, incoming, entry.booking);
          } else {
            mergedBookings.unshift(entry.booking);
          }
          reconciled = true;
        }
      }
    });

    STATE.allBookings = mergedBookings;
    STATE.taskCounts = reconciled ? recomputeTaskCountsFromList(mergedBookings) : (bundle.counts || recomputeTaskCountsFromList(mergedBookings));
    if (Array.isArray(bundle.engineers)) STATE.engineers = bundle.engineers;
    if (bundle.kpis) {
      STATE.overview = Object.assign({}, STATE.overview || {}, {
        kpis: Object.assign({}, bundle.kpis, reconciled ? {
          pendingTasks: STATE.taskCounts.pending,
          completedBookings: STATE.taskCounts.completed,
          cancelledBookings: STATE.taskCounts.cancelled
        } : {}),
        newAmcCount: bundle.newAmcCount
      });
    }
    if (typeof bundle.newAmcCount === 'number') STATE.newAmcCount = bundle.newAmcCount;
    if (typeof bundle.totalEarning === 'number') {
      updateHeaderEarningBadge(bundle.totalEarning, bundle.totalProfit);
    }
    if (Array.isArray(bundle.alerts)) {
      STATE.alerts = bundle.alerts;
      STATE.unreadAlertsCount = Number(bundle.unreadAlertsCount || 0);
      renderAlertsUi();
    }
    STATE.tasksLoadedOnce = true;
    STATE.lastTasksSyncError = '';
    saveCachedTasksBundle(Object.assign({}, bundle, { bookings: STATE.allBookings, counts: STATE.taskCounts }));

    const nextDigest = computeBookingsDigest(STATE.allBookings, STATE.taskCounts);
    const changed = nextDigest !== STATE.lastTasksDigest;
    STATE.lastTasksDigest = nextDigest;

    if (STATE.activeTab === 'tasks' && (options.forceRender || changed)) {
      // Preserve active search input focus/cursor if user is typing during background sync
      const searchEl = document.getElementById('ops-booking-search');
      const hadSearchFocus = searchEl && document.activeElement === searchEl;
      if (!hadSearchFocus) {
        applyLocalTasksFilterAndRender();
      } else {
        STATE.bookings = filterBookingsLocally(STATE.allBookings, STATE.taskFilter, STATE.searchQuery);
      }
    } else if (changed) {
      renderDesktopSidebar();
    }

    // Ring loudly if a brand-new task arrived!
    const triggerAlert = newUnreadAlerts[0] || (newBookingsArrived[0] ? {
      bookingId: newBookingsArrived[0].id,
      bookingCode: newBookingsArrived[0].bookingCode,
      customerName: newBookingsArrived[0].customerName,
      deviceModel: newBookingsArrived[0].deviceModel || newBookingsArrived[0].deviceCategory,
      issueSummary: newBookingsArrived[0].issueSummary
    } : null);
    if (triggerAlert) {
      showToast('🔔 New Booking ' + (triggerAlert.bookingCode || '') + ' — ' + (triggerAlert.customerName || 'Customer'));
      playNewTaskRing(triggerAlert, false);
    }
  }

  function recomputeTaskCountsFromList(list) {
    const arr = Array.isArray(list) ? list : [];
    let pending = 0;
    let completed = 0;
    let cancelled = 0;
    for (let i = 0; i < arr.length; i++) {
      const st = arr[i] && arr[i].status;
      if (st === 'Completed') completed += 1;
      else if (st === 'Cancelled') cancelled += 1;
      else if (['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(st)) pending += 1;
    }
    return { pending, completed, cancelled, total: arr.length };
  }

  function applyLocalBookingMutation(opts) {
    const o = opts || {};
    if (!STATE.recentMutations) STATE.recentMutations = {};
    const list = Array.isArray(STATE.allBookings) ? STATE.allBookings.slice() : [];
    if (o.removeBookingId) {
      const idx = list.findIndex(x => x && x.id === o.removeBookingId);
      if (idx >= 0) list.splice(idx, 1);
      STATE.recentMutations[o.removeBookingId] = { deleted: true, at: Date.now() };
    }
    if (o.upsertBooking && o.upsertBooking.id) {
      const b = Object.assign({}, o.upsertBooking, {
        updatedAt: o.upsertBooking.updatedAt || new Date().toISOString()
      });
      const idx = list.findIndex(x => x && x.id === b.id);
      if (idx >= 0) {
        list[idx] = Object.assign({}, list[idx], b);
      } else {
        list.unshift(b);
      }
      STATE.recentMutations[b.id] = { booking: list[idx >= 0 ? idx : 0], at: Date.now() };
    }
    STATE.allBookings = list;
    STATE.taskCounts = recomputeTaskCountsFromList(list);
    if (STATE.overview && STATE.overview.kpis) {
      STATE.overview.kpis.pendingTasks = STATE.taskCounts.pending;
      STATE.overview.kpis.completedBookings = STATE.taskCounts.completed;
      STATE.overview.kpis.cancelledBookings = STATE.taskCounts.cancelled;
    }
    STATE.tasksLoadedOnce = true;
    STATE.lastTasksDigest = computeBookingsDigest(STATE.allBookings, STATE.taskCounts);
    saveCachedTasksBundle({
      bookings: STATE.allBookings,
      counts: STATE.taskCounts,
      engineers: STATE.engineers,
      newAmcCount: STATE.newAmcCount,
      totalEarning: STATE.totalEarning,
      totalProfit: STATE.totalProfit
    });
    if (STATE.activeTab === 'tasks') {
      applyLocalTasksFilterAndRender();
    } else {
      renderDesktopSidebar();
    }
  }

  async function refreshTasksBundle(options) {
    const opts = options || {};
    if (STATE.tasksSyncing && !opts.force) return;
    STATE.tasksSyncing = true;
    STATE.lastTasksSyncError = '';
    try {
      const url = opts.fresh
        ? ('/api/admin?view=tasks_bundle&fresh=1&_ts=' + Date.now())
        : '/api/admin?view=tasks_bundle';
      const bundle = await apiFetch(url, { timeoutMs: 14000 });
      STATE.tasksSyncing = false;
      STATE.lastTasksSyncError = '';
      applyTasksBundle(bundle, { forceRender: Boolean(opts.forceRender) });
      return bundle;
    } catch (err) {
      STATE.tasksSyncing = false;
      STATE.lastTasksSyncError = (err && err.message) ? String(err.message) : 'Unable to sync tasks right now.';
      if (STATE.activeTab === 'tasks' && !opts.silent) {
        applyLocalTasksFilterAndRender(STATE.lastTasksSyncError);
      }
      throw err;
    } finally {
      STATE.tasksSyncing = false;
    }
  }

  async function retryTasksSync() {
    STATE.activeTab = 'tasks';
    STATE.lastTasksSyncError = '';
    STATE.tasksSyncing = true;
    renderNavState();
    if (STATE.tasksLoadedOnce) {
      applyLocalTasksFilterAndRender();
    } else {
      renderTasksHome();
    }
    try {
      await solveVercelChallengeInBrowser().catch(() => false);
      await refreshTasksBundle({ force: true, forceRender: true, silent: false, fresh: true });
    } catch (e) {
      // Error state is already rendered cleanly by refreshTasksBundle
    }
  }

  async function refreshCurrentTab(options) {
    const opts = Object.assign({ fresh: true }, options || {});
    const tabId = STATE.activeTab || 'tasks';
    if (tabId === 'cms') {
      if (typeof window.switchTab === 'function') window.switchTab(STATE.activeCmsSubTab);
      return;
    }
    if (tabId === 'tasks') {
      await refreshTasksBundle({ force: true, forceRender: true, silent: false, fresh: Boolean(opts.fresh) });
      return;
    }
    await switchOpsTab(tabId, { fresh: Boolean(opts.fresh) });
  }

  let ptrInitialized = false;
  function initAdminPullToRefresh() {
    if (ptrInitialized || typeof window === 'undefined' || typeof document === 'undefined' || !document.body) return;
    ptrInitialized = true;

    // When running inside the updated Admin Android APK with native pull-to-refresh,
    // defer touch handling to the native Material 3 pull-to-refresh container to avoid duplicate spinners.
    if (window.FixflyAdminNative && typeof window.FixflyAdminNative.isNativePullToRefreshAvailable === 'function') {
      try {
        if (window.FixflyAdminNative.isNativePullToRefreshAvailable()) {
          if (typeof window.FixflyAdminNative.setPullBlocked === 'function') {
            window.FixflyAdminNative.setPullBlocked(false);
          }
          return;
        }
      } catch (_) {}
    }

    let indicator = document.getElementById('admin-ptr-indicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'admin-ptr-indicator';
      indicator.setAttribute('aria-live', 'polite');
      indicator.style.cssText = 'position:fixed;top:0;left:50%;transform:translate(-50%,-72px);z-index:95;display:inline-flex;align-items:center;gap:8px;padding:9px 16px;border-radius:9999px;background:#10243E;color:#ffffff;border:1px solid rgba(56,189,248,0.35);font-size:12px;font-weight:800;box-shadow:0 12px 28px rgba(16,36,62,0.32);pointer-events:none;opacity:0;transition:transform 0.18s ease,opacity 0.18s ease;white-space:nowrap;';
      indicator.innerHTML = '<span id="admin-ptr-icon" style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;font-size:14px;color:#36BDF5;transition:transform 0.15s ease;">↓</span><span id="admin-ptr-text">Pull to refresh</span>';
      document.body.appendChild(indicator);
    }

    const THRESHOLD = 54;
    const MAX_PULL = 110;
    let startY = 0;
    let startX = 0;
    let pulling = false;
    let triggered = false;
    let refreshing = false;

    function getScrollTop() {
      return window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    }

    function isPullBlocked(target) {
      if (refreshing) return true;
      const pinGate = document.getElementById('admin-pin-gate');
      if (pinGate && !pinGate.classList.contains('hidden') && pinGate.style.display !== 'none') {
        try {
          if (window.getComputedStyle(pinGate).display !== 'none') return true;
        } catch (_) {
          return true;
        }
      }
      const modalHost = document.getElementById('fixfly-ops-modal-host');
      if (modalHost && !modalHost.classList.contains('hidden')) return true;
      const drawer = document.getElementById('admin-mobile-drawer');
      if (drawer && !drawer.classList.contains('hidden')) return true;
      if (getScrollTop() > 2) return true;
      let node = target;
      while (node && node !== document.body && node !== document.documentElement) {
        const tag = node.tagName ? node.tagName.toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (node.scrollTop && node.scrollTop > 2) return true;
        node = node.parentNode;
      }
      return false;
    }

    function updateIndicator(pullPx, mode) {
      const icon = document.getElementById('admin-ptr-icon');
      const text = document.getElementById('admin-ptr-text');
      if (!indicator || !icon || !text) return;
      if (mode === 'hide') {
        indicator.style.transition = 'transform 0.18s ease,opacity 0.18s ease';
        indicator.style.opacity = '0';
        indicator.style.transform = 'translate(-50%,-72px)';
        return;
      }
      if (mode === 'loading') {
        indicator.style.transition = 'transform 0.18s ease,opacity 0.18s ease';
        indicator.style.opacity = '1';
        indicator.style.transform = 'translate(-50%,68px)';
        icon.innerHTML = '<span class="animate-spin" style="display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,0.35);border-top-color:#36BDF5;border-radius:9999px;"></span>';
        icon.style.transform = 'rotate(0deg)';
        text.textContent = 'Refreshing live data...';
        return;
      }
      const progress = Math.min(1, pullPx / THRESHOLD);
      const topOffset = Math.min(108, Math.max(22, Math.round(22 + pullPx * 0.85)));
      indicator.style.transition = 'none';
      indicator.style.opacity = String(Math.max(0.25, progress));
      indicator.style.transform = 'translate(-50%,' + topOffset + 'px)';
      icon.textContent = '↓';
      icon.style.transform = pullPx >= THRESHOLD ? 'rotate(180deg)' : 'rotate(0deg)';
      text.textContent = pullPx >= THRESHOLD ? 'Release to refresh' : 'Pull to refresh';
    }

    document.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      if (isPullBlocked(e.target)) {
        pulling = false;
        return;
      }
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      pulling = true;
      triggered = false;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!pulling || refreshing || !e.touches || e.touches.length !== 1) return;
      if (getScrollTop() > 2) {
        pulling = false;
        triggered = false;
        updateIndicator(0, 'hide');
        return;
      }
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (dy <= 6 || dx > dy * 1.15) {
        if (dy < -8) {
          pulling = false;
          triggered = false;
          updateIndicator(0, 'hide');
        }
        return;
      }
      // Prevent Android WebView / mobile Chrome overscroll glow from firing touchcancel and hijacking the pull gesture
      if (e.cancelable) e.preventDefault();
      const damped = Math.min(MAX_PULL, (dy - 6) * 0.62);
      if (damped >= THRESHOLD && !triggered) {
        triggered = true;
        try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      } else if (damped < THRESHOLD) {
        triggered = false;
      }
      updateIndicator(damped, 'pull');
    }, { passive: false });

    async function finishPull() {
      if (!pulling) return;
      pulling = false;
      if (!triggered) {
        updateIndicator(0, 'hide');
        return;
      }
      triggered = false;
      refreshing = true;
      updateIndicator(THRESHOLD, 'loading');
      try {
        await refreshCurrentTab({ fresh: true, fromPull: true });
        showToast('Live data refreshed ✓');
      } catch (err) {
        showToast((err && err.message) || 'Could not refresh right now.', true);
      } finally {
        refreshing = false;
        setTimeout(() => updateIndicator(0, 'hide'), 220);
      }
    }

    document.addEventListener('touchend', finishPull, { passive: true });
    document.addEventListener('touchcancel', () => {
      if (triggered && !refreshing) {
        finishPull();
        return;
      }
      pulling = false;
      triggered = false;
      if (!refreshing) updateIndicator(0, 'hide');
    }, { passive: true });
  }

  // ==================== DIRECT OPEN ADMIN BOOT (MANUAL REFRESH ONLY — ZERO AUTO-POLLING) ====================
  async function bootAdminApp() {
    STATE.admin = { id: 'direct_admin', email: 'admin@fixfly.in', name: 'Fixfly Admin', role: 'super_admin' };

    const ops = document.getElementById('fixfly-ops-admin');
    const alertsWrap = document.getElementById('admin-alerts-wrap');
    const bottomNav = document.getElementById('admin-bottom-nav');
    if (ops) ops.classList.remove('hidden');
    if (alertsWrap) alertsWrap.classList.remove('hidden');
    if (bottomNav) bottomNav.classList.remove('hidden');

    initAdminPullToRefresh();
    registerAdminServiceWorker();
    initAdminPwaInstall();
    loadCachedTasksBundle();
    renderNavState();
    STATE.tasksSyncing = true;
    // Paint Tasks immediately (either instant 0ms cached tasks or clean compact loading card!)
    renderTasksHome();

    // Fetch single superfast tasks_bundle ONCE on open (auto-recovers from any Vercel 403 checkpoint!)
    await refreshTasksBundle({ force: true, forceRender: true, silent: false, fresh: true }).catch(() => {});

    // Refresh session cookie/token quietly AFTER main tasks sync succeeds (avoids cold-start parallel 403 race)
    apiFetch('/api/auth?scope=admin', { timeoutMs: 10000 }).then(res => {
      if (res && res.token) saveAdminToken(res.token);
      if (res && res.admin) STATE.admin = res.admin;
    }).catch(() => {});
  }

  // ==================== LIVE BOOKING NOTIFICATIONS & BACKGROUND AUTO-SYNC ====================
  function renderAlertsUi() {
    const badge = document.getElementById('admin-alerts-badge');
    const list = document.getElementById('admin-alerts-list');
    if (badge) {
      if (STATE.unreadAlertsCount > 0) {
        badge.textContent = STATE.unreadAlertsCount > 99 ? '99+' : String(STATE.unreadAlertsCount);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
    if (!list) return;
    if (!STATE.alerts.length) {
      list.innerHTML = '<div class="p-4 text-center text-slate-400">No booking alerts yet.</div>';
      return;
    }
    list.innerHTML = STATE.alerts.map(a => `
      <div class="p-3.5 ${a.read ? 'bg-white' : 'bg-blue-50/70'} hover:bg-slate-50 transition space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono font-extrabold text-brandNavy">${esc(a.bookingCode || 'NEW')}</span>
          <span class="text-[10px] text-slate-400">${esc(formatDate(a.createdAt))}</span>
        </div>
        <div class="font-bold text-slate-800">${esc(a.customerName)} • <span class="text-brandBlue">${esc(a.deviceModel || a.deviceCategory)}</span></div>
        <div class="text-[11px] text-slate-600 line-clamp-2">${esc(a.issueSummary)}</div>
        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-[10px] text-slate-500">WhatsApp: <strong>${esc(a.whatsappAdminStatus || 'pending_config')}</strong></span>
          <div class="flex items-center gap-2">
            ${a.bookingId ? `<button type="button" onclick="event.stopPropagation(); FixflyAdmin.openBookingWhatsAppPopup('${esc(a.bookingId)}')" class="px-2 py-1 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white text-[10px] font-extrabold cursor-pointer transition">💬 WA Confirm</button>` : ''}
            <button type="button" onclick="FixflyAdmin.openBookingFromAlert('${esc(a.id)}', '${esc(a.bookingId || '')}')" class="text-[11px] font-bold text-brandBlue hover:underline cursor-pointer">Open Task →</button>
          </div>
        </div>
      </div>`).join('');
  }

  async function pollAdminAlerts() {
    if (!STATE.admin || STATE.alertsPollInFlight) return;
    STATE.alertsPollInFlight = true;
    try {
      // When viewing Tasks tab (and no modal open), refresh full tasks_bundle silently in 1 fast call
      const host = document.getElementById('fixfly-ops-modal-host');
      const modalOpen = Boolean(host && !host.classList.contains('hidden'));
      if (STATE.activeTab === 'tasks' && !modalOpen && document.visibilityState === 'visible') {
        await refreshTasksBundle({ silent: true });
        return;
      }

      // Otherwise run lightweight alerts check (even when tab is in background -> triggers ring + notification!)
      const res = await apiFetch('/api/admin?view=alerts', { timeoutMs: 10000 });
      const incoming = Array.isArray(res.alerts) ? res.alerts : [];
      let newestUnread = null;
      if (STATE.alertsInitialized) {
        incoming.forEach(a => {
          if (!a.read && !STATE.seenAlertIds[a.id]) {
            if (!newestUnread) newestUnread = a;
          }
        });
      }
      incoming.forEach(a => { STATE.seenAlertIds[a.id] = true; });
      if (incoming.length > 0) persistSeenAlerts();
      STATE.alertsInitialized = true;
      STATE.alerts = incoming;
      STATE.unreadAlertsCount = Number(res.unreadCount || 0);
      if (typeof res.newAmcCount === 'number') {
        STATE.newAmcCount = res.newAmcCount;
        renderDesktopSidebar();
      }
      if (typeof res.totalEarning === 'number') {
        updateHeaderEarningBadge(res.totalEarning, res.totalProfit);
      }
      renderAlertsUi();

      if (newestUnread) {
        showToast('🔔 New Booking ' + (newestUnread.bookingCode || '') + ' — ' + (newestUnread.customerName || 'Customer'));
        playNewTaskRing(newestUnread, false);
        // Also refresh cached tasks quietly so when admin switches back it's already there
        refreshTasksBundle({ silent: true }).catch(() => {});
      }
    } catch (e) {
      // Silent network hiccup — NEVER wipe current tasks or show intrusive error
    } finally {
      STATE.alertsPollInFlight = false;
    }
  }

  function updateHeaderEarningBadge(totalEarning, totalProfit) {
    if (typeof totalEarning === 'number' && Number.isFinite(totalEarning)) {
      STATE.totalEarning = totalEarning;
    }
    if (typeof totalProfit === 'number' && Number.isFinite(totalProfit)) {
      STATE.totalProfit = totalProfit;
    }
    const netProfitVal = Number.isFinite(STATE.totalProfit)
      ? STATE.totalProfit
      : Math.round(((STATE.totalEarning || 0) - (STATE.totalExpense || 0)) * 100) / 100;
    const valEl = document.getElementById('admin-header-earning-val');
    if (valEl) {
      valEl.textContent = formatInr(netProfitVal);
      valEl.classList.toggle('text-rose-200', netProfitVal < 0);
      valEl.classList.toggle('text-white', netProfitVal >= 0);
    }
  }

  function startAlertsPolling() {
    // Auto-refresh polling is intentionally disabled to protect Firebase Firestore read quota.
    // New booking alerts are emailed directly to fixfly.in@gmail.com; tap Refresh to sync manually.
    stopAlertsPolling();
  }

  function stopAlertsPolling() {
    if (STATE.alertsTimer) {
      clearInterval(STATE.alertsTimer);
      STATE.alertsTimer = null;
    }
  }

  function toggleAlertsDropdown() {
    const dd = document.getElementById('admin-alerts-dropdown');
    if (!dd) return;
    dd.classList.toggle('hidden');
    if (!dd.classList.contains('hidden')) {
      pollAdminAlerts();
    }
  }

  async function markAllAlertsRead() {
    stopNewTaskRing();
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'mark_notifications_read', ids: [] })
      });
      STATE.alerts = STATE.alerts.map(a => Object.assign({}, a, { read: true }));
      STATE.unreadAlertsCount = 0;
      renderAlertsUi();
    } catch (e) { showToast(e.message, true); }
  }

  async function openBookingFromAlert(alertId, bookingId) {
    stopNewTaskRing();
    const dd = document.getElementById('admin-alerts-dropdown');
    if (dd) dd.classList.add('hidden');
    apiFetch('/api/admin', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark_notifications_read', ids: [alertId] })
    }).catch(() => {});
    STATE.taskFilter = 'pending';
    await switchOpsTab('tasks');
    if (bookingId && STATE.allBookings.some(b => b.id === bookingId)) {
      openTaskDetailModal(bookingId);
    }
  }

  // ==================== APP NAVIGATION (DESKTOP SIDEBAR + MOBILE 4-TAB BAR) ====================
  const DESKTOP_SIDEBAR_GROUPS = [
    {
      title: 'Operations',
      items: [
        {
          id: 'tasks',
          label: 'Tasks',
          action: "FixflyAdmin.switchOpsTab('tasks')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>'
        },
        {
          id: 'customers',
          label: 'Customers',
          action: "FixflyAdmin.switchOpsTab('customers')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"/></svg>'
        },
        {
          id: 'payment',
          label: 'Payment',
          action: "FixflyAdmin.switchOpsTab('payment')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"/></svg>'
        },
        {
          id: 'billing',
          label: 'Billing & Invoices',
          action: "FixflyAdmin.switchOpsTab('billing')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>'
        },
        {
          id: 'quick',
          label: 'Direct Complete / Reschedule',
          action: "FixflyAdmin.switchOpsTab('quick')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>'
        },
        {
          id: 'amc',
          label: 'AMC Enquiries',
          action: "FixflyAdmin.switchOpsTab('amc')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"/></svg>'
        },
        {
          id: 'engineers',
          label: 'Engineers & Staff',
          action: "FixflyAdmin.switchOpsTab('engineers')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>'
        },
        {
          id: 'mail',
          label: 'Email',
          action: "FixflyAdmin.switchOpsTab('mail')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>'
        },
        {
          id: 'reports',
          label: 'Reports & Logs',
          action: "FixflyAdmin.switchOpsTab('reports')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>'
        }
      ]
    },
    {
      title: 'Website & Catalog',
      items: [
        {
          id: 'services',
          label: 'Services',
          action: "FixflyAdmin.switchOpsTab('services')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg>'
        },
        {
          id: 'cms:products',
          label: 'Products & Software',
          action: "FixflyAdmin.openCmsTab('products')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg>'
        },
        {
          id: 'cms:blog',
          label: 'Blogs',
          action: "FixflyAdmin.openCmsTab('blog')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>'
        },
        {
          id: 'cms:reviews',
          label: 'Banner & Review',
          action: "FixflyAdmin.openCmsTab('reviews')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/></svg>'
        }
      ]
    },
    {
      title: 'System',
      items: [
        {
          id: 'settings',
          label: 'Settings',
          action: "FixflyAdmin.switchOpsTab('settings')",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"/></svg>'
        },
        {
          id: 'lock-panel',
          label: 'Lock Panel (PIN)',
          action: "FixflyAdmin.lockAdminPanel()",
          icon: '<svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>'
        }
      ]
    }
  ];

  function getPrimaryNavKey(tabId) {
    if (['tasks', 'overview', 'open', 'rescheduled', 'completed', 'cancelled'].includes(tabId)) return 'tasks';
    if (tabId === 'customers') return 'customers';
    if (tabId === 'payment' || tabId === 'payments') return 'payment';
    if (['billing', 'invoices'].includes(tabId)) return 'billing';
    if (tabId === 'quick') return 'quick';
    return '';
  }

  function renderMobileDrawer() {
    const body = document.getElementById('admin-drawer-content');
    const dot = document.getElementById('admin-burger-amc-dot');
    const amcBadgeCount = Number(STATE.newAmcCount || 0);
    if (dot) dot.classList.toggle('hidden', amcBadgeCount <= 0);
    if (!body) return;

    const cmsNavSub = (STATE.activeCmsSubTab === 'software') ? 'products' : (STATE.activeCmsSubTab || 'products');
    const currentKey = STATE.activeTab === 'cms'
      ? ('cms:' + cmsNavSub)
      : STATE.activeTab;

    const groupsHtml = DESKTOP_SIDEBAR_GROUPS.map(group => `
      <div class="mb-3 last:mb-0">
        <div class="px-3 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">${esc(group.title)}</div>
        <div class="space-y-1">
          ${group.items.map(item => {
            const isActive = currentKey === item.id;
            const badgeHtml = (item.id === 'amc' && amcBadgeCount > 0)
              ? `<span class="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold inline-flex items-center justify-center">${amcBadgeCount > 99 ? '99+' : amcBadgeCount}</span>`
              : '';
            return `
              <button type="button" onclick="FixflyAdmin.closeMobileDrawer(); ${item.action}" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${isActive ? 'bg-brandNavy text-white shadow-xs' : 'text-slate-700 hover:bg-slate-100'}">
                <span class="${isActive ? 'text-sky-300' : 'text-slate-400'}">${item.icon}</span>
                <span class="truncate">${esc(item.label)}</span>
                ${badgeHtml}
              </button>`;
          }).join('')}
        </div>
      </div>`).join('');

    const pwaDrawerHtml = (!isNativeAndroidApk() && !isPwaStandalone())
      ? `<button type="button" id="admin-drawer-pwa-btn" onclick="FixflyAdmin.closeMobileDrawer(); FixflyAdmin.triggerPwaInstall()" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-extrabold text-brandNavy bg-sky-50 hover:bg-sky-100 border border-sky-200 transition cursor-pointer">
           <svg class="w-4 h-4 text-brandBlue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>
           <span>Install PC / Desktop App</span>
           <span class="ml-auto text-[10px] font-extrabold text-brandBlue bg-white px-2 py-0.5 rounded-full border border-sky-200">PWA</span>
         </button>`
      : '';

    body.innerHTML = groupsHtml + `
      <div class="pt-2 mt-2 border-t border-slate-100 space-y-1.5">
        ${pwaDrawerHtml}
        <a href="/" target="_blank" rel="noopener" onclick="FixflyAdmin.closeMobileDrawer()" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold text-brandBlue hover:bg-blue-50 transition">
          <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
          <span>Open Live Website</span>
        </a>
      </div>`;
  }

  // ==================== DESKTOP / PC SOFTWARE PWA INSTALLER ====================
  function isNativeAndroidApk() {
    if (typeof window === 'undefined') return false;
    if (window.FixflyAdminNative && typeof window.FixflyAdminNative.isNativePullToRefreshAvailable === 'function') return true;
    if (window.location && (window.location.protocol === 'file:' || window.location.hostname === 'appassets.androidplatform.net')) return true;
    return false;
  }

  function isPwaStandalone() {
    if (STATE.pwaInstalled) return true;
    if (typeof window === 'undefined') return false;
    try {
      if (window.__FIXFLY_PWA_INSTALLED) return true;
      if (window.matchMedia && (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: window-controls-overlay)').matches
      )) return true;
      if (window.navigator && window.navigator.standalone === true) return true;
    } catch (_) {}
    return false;
  }

  function syncPwaInstallUi() {
    const headerBtn = document.getElementById('admin-header-pwa-btn');
    const headerLabel = document.getElementById('admin-header-pwa-label');
    const nativeApk = isNativeAndroidApk();
    const installed = isPwaStandalone();

    if (headerBtn) {
      if (nativeApk || installed) {
        headerBtn.classList.add('md:hidden');
        headerBtn.classList.remove('md:inline-flex');
      } else {
        headerBtn.classList.remove('md:hidden');
        headerBtn.classList.add('md:inline-flex');
        if (headerLabel) {
          headerLabel.textContent = STATE.pwaDeferredPrompt ? 'Install PC Software' : 'Install PC App';
        }
      }
    }
    renderDesktopSidebar();
    if (STATE.activeTab === 'settings') {
      const stEl = document.getElementById('settings-pwa-card');
      if (stEl) stEl.outerHTML = buildSettingsPwaCardHtml();
    }
  }

  let pwaListenersAttached = false;
  function initAdminPwaInstall() {
    if (typeof window === 'undefined') return;
    if (window.__FIXFLY_DEFERRED_PWA_PROMPT) {
      STATE.pwaDeferredPrompt = window.__FIXFLY_DEFERRED_PWA_PROMPT;
    }
    if (window.__FIXFLY_PWA_INSTALLED || isPwaStandalone()) {
      STATE.pwaInstalled = true;
    }
    if (!pwaListenersAttached) {
      pwaListenersAttached = true;
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        window.__FIXFLY_DEFERRED_PWA_PROMPT = e;
        STATE.pwaDeferredPrompt = e;
        syncPwaInstallUi();
      });
      window.addEventListener('fixfly:pwa-prompt-ready', () => {
        if (window.__FIXFLY_DEFERRED_PWA_PROMPT) {
          STATE.pwaDeferredPrompt = window.__FIXFLY_DEFERRED_PWA_PROMPT;
        }
        syncPwaInstallUi();
      });
      window.addEventListener('appinstalled', () => {
        STATE.pwaDeferredPrompt = null;
        window.__FIXFLY_DEFERRED_PWA_PROMPT = null;
        STATE.pwaInstalled = true;
        window.__FIXFLY_PWA_INSTALLED = true;
        showToast('Fixfly Admin PC Software installed! Launch it anytime from Desktop / Start Menu.');
        syncPwaInstallUi();
      });
      window.addEventListener('fixfly:pwa-installed', () => {
        STATE.pwaDeferredPrompt = null;
        STATE.pwaInstalled = true;
        syncPwaInstallUi();
      });
    }
    syncPwaInstallUi();
  }

  function buildDesktopSidebarPwaCardHtml() {
    if (isNativeAndroidApk()) return '';
    if (isPwaStandalone()) {
      return `
        <div id="admin-pwa-install-card" class="mt-4 pt-3 border-t border-slate-100">
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex items-center gap-2.5 text-emerald-800">
            <span class="w-7 h-7 rounded-xl bg-emerald-600 text-white inline-flex items-center justify-center flex-shrink-0 text-xs font-extrabold">✓</span>
            <div class="min-w-0">
              <div class="text-[11px] font-extrabold leading-tight">PC Software Active</div>
              <div class="text-[10px] text-emerald-700 leading-tight mt-0.5">Running in standalone app mode</div>
            </div>
          </div>
        </div>`;
    }
    const readyDirect = Boolean(STATE.pwaDeferredPrompt);
    return `
      <div id="admin-pwa-install-card" class="mt-4 pt-3 border-t border-slate-100">
        <div class="rounded-2xl bg-gradient-to-br from-brandNavy via-[#132E50] to-[#0B4A80] text-white p-3.5 shadow-sm border border-sky-400/20 space-y-2.5">
          <div class="flex items-start gap-2.5">
            <span class="w-8 h-8 rounded-xl bg-sky-400/20 text-brandSky inline-flex items-center justify-center flex-shrink-0">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>
            </span>
            <div class="min-w-0">
              <div class="text-xs font-extrabold font-heading leading-tight">PC Desktop Software</div>
              <div class="text-[10px] text-sky-200/90 leading-snug mt-0.5">${readyDirect ? '1-click install on Windows / Mac' : 'Install as standalone PC app (PWA)'}</div>
            </div>
          </div>
          <button type="button" id="admin-pwa-install-btn" onclick="FixflyAdmin.triggerPwaInstall()" class="w-full py-2 px-3 rounded-xl bg-brandSky hover:bg-sky-300 text-brandNavy font-extrabold text-[11px] transition active:scale-[0.98] cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-xs">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3"/></svg>
            <span>${readyDirect ? 'Install PC Software' : 'Install on PC'}</span>
          </button>
        </div>
      </div>`;
  }

  function buildSettingsPwaCardHtml() {
    // Removed per user request — PC Desktop Software (PWA) card hidden from Settings.
    return '';
  }

  function openPwaInstallGuideModal() {
    const adminUrl = (typeof window !== 'undefined' && window.location && window.location.origin && /^https?:/i.test(window.location.origin))
      ? (window.location.origin + '/admin')
      : 'https://fixfly.in/admin';
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <img src="/admin-icon-192.png" alt="Fixfly Admin Icon" class="w-12 h-12 rounded-2xl border border-slate-200 shadow-xs object-contain bg-white p-1 flex-shrink-0">
            <div>
              <h3 class="text-base font-extrabold text-brandNavy font-heading">Install Fixfly Admin PC Software</h3>
              <p class="text-[11px] text-slate-500 mt-0.5">Desktop shortcut, taskbar icon &amp; dedicated app window</p>
            </div>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold cursor-pointer">✕</button>
        </div>

        <div class="space-y-2.5 text-xs text-slate-700">
          <div class="bg-blue-50/80 border border-blue-200 rounded-2xl p-3.5 space-y-1.5">
            <div class="font-extrabold text-brandNavy">Google Chrome / Microsoft Edge (Windows &amp; Mac)</div>
            <ol class="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed text-slate-700">
              <li>Look at the right side of the browser address bar and click the <strong>Install icon (⊕ / 💻)</strong>.</li>
              <li>Or click the top-right browser menu (<strong>⋮</strong>) → <strong>Cast, save, and share</strong> → <strong>Install Fixfly Admin Software</strong>.</li>
              <li>Click <strong>Install</strong> — Fixfly Admin will open as a standalone PC desktop app!</li>
            </ol>
          </div>
          <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1">
            <div class="font-extrabold text-brandNavy text-[11px]">Safari (macOS Sonoma+)</div>
            <p class="text-[11px] text-slate-600">Click <strong>File</strong> in the top menu bar → <strong>Add to Dock…</strong> → <strong>Add</strong>.</p>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button type="button" onclick="FixflyAdmin.copyText('${esc(adminUrl)}', 'Admin Portal URL copied')" class="py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy font-extrabold text-xs transition cursor-pointer">📋 Copy URL</button>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="py-2.5 rounded-xl bg-brandNavy hover:bg-slate-800 text-white font-extrabold text-xs transition cursor-pointer">Got It</button>
        </div>
      </div>`);
  }

  async function triggerPwaInstall() {
    if (isPwaStandalone()) {
      showToast('Fixfly Admin PC Software is already installed!');
      return;
    }
    const promptEvt = STATE.pwaDeferredPrompt || (typeof window !== 'undefined' ? window.__FIXFLY_DEFERRED_PWA_PROMPT : null);
    if (promptEvt && typeof promptEvt.prompt === 'function') {
      try {
        promptEvt.prompt();
        const choice = await promptEvt.userChoice;
        STATE.pwaDeferredPrompt = null;
        if (typeof window !== 'undefined') window.__FIXFLY_DEFERRED_PWA_PROMPT = null;
        if (choice && choice.outcome === 'accepted') {
          STATE.pwaInstalled = true;
          showToast('Installing Fixfly Admin PC Software...');
        } else {
          showToast('Install cancelled. You can install anytime from the sidebar.');
        }
        syncPwaInstallUi();
        return;
      } catch (e) {
        // Fall back to step-by-step desktop install guide modal
      }
    }
    openPwaInstallGuideModal();
  }

  function openMobileDrawer() {
    renderMobileDrawer();
    const drawer = document.getElementById('admin-mobile-drawer');
    if (drawer) {
      drawer.classList.remove('hidden');
      drawer.setAttribute('aria-hidden', 'false');
    }
    try {
      if (window.FixflyAdminNative && typeof window.FixflyAdminNative.setPullBlocked === 'function') {
        window.FixflyAdminNative.setPullBlocked(true);
      }
    } catch (_) {}
  }

  function closeMobileDrawer() {
    const drawer = document.getElementById('admin-mobile-drawer');
    if (drawer) {
      drawer.classList.add('hidden');
      drawer.setAttribute('aria-hidden', 'true');
    }
    try {
      if (window.FixflyAdminNative && typeof window.FixflyAdminNative.setPullBlocked === 'function') {
        window.FixflyAdminNative.setPullBlocked(false);
      }
    } catch (_) {}
  }

  function toggleMobileDrawer() {
    const drawer = document.getElementById('admin-mobile-drawer');
    if (!drawer || drawer.classList.contains('hidden')) {
      openMobileDrawer();
    } else {
      closeMobileDrawer();
    }
  }

  function renderDesktopSidebar() {
    const sidebar = document.getElementById('admin-desktop-sidebar');
    renderMobileDrawer();
    if (!sidebar) return;

    const currentKey = STATE.activeTab === 'cms'
      ? ('cms:' + (STATE.activeCmsSubTab || 'software'))
      : STATE.activeTab;

    const pendingCount = (STATE.taskCounts && typeof STATE.taskCounts.pending === 'number')
      ? STATE.taskCounts.pending
      : Number((STATE.overview && STATE.overview.kpis && STATE.overview.kpis.pendingTasks) || 0);
    const amcBadgeCount = Number(STATE.newAmcCount || 0);

    sidebar.innerHTML = DESKTOP_SIDEBAR_GROUPS.map(group => `
      <div class="mb-4 last:mb-0">
        <div class="px-3 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">${esc(group.title)}</div>
        <div class="space-y-1">
          ${group.items.map(item => {
            const isActive = currentKey === item.id;
            let badgeHtml = '';
            if (item.id === 'amc' && amcBadgeCount > 0) {
              badgeHtml = `<span id="sidebar-amc-badge" class="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow-xs">${amcBadgeCount > 99 ? '99+' : amcBadgeCount}</span>`;
            } else if (item.id === 'mail' && Number(STATE.mailCounts && STATE.mailCounts.unread || 0) > 0) {
              const mailUnread = Number(STATE.mailCounts.unread || 0);
              badgeHtml = `<span id="sidebar-mail-badge" class="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-500 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow-xs">${mailUnread > 99 ? '99+' : mailUnread}</span>`;
            } else if (item.id === 'tasks' && pendingCount > 0) {
              badgeHtml = `<span class="ml-auto min-w-[20px] h-5 px-1.5 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-blue-50 text-brandBlue'} text-[10px] font-extrabold inline-flex items-center justify-center">${pendingCount > 99 ? '99+' : pendingCount}</span>`;
            }
            return `
              <button type="button" data-sidebar-id="${esc(item.id)}" onclick="${item.action}" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${isActive ? 'bg-brandNavy text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100 hover:text-brandNavy'}">
                <span class="${isActive ? 'text-sky-300' : 'text-slate-400'}">${item.icon}</span>
                <span class="truncate">${esc(item.label)}</span>
                ${badgeHtml}
              </button>`;
          }).join('')}
        </div>
      </div>`).join('');
  }

  function renderNavState() {
    const activePrimary = getPrimaryNavKey(STATE.activeTab);

    // Desktop always-visible left sidebar + mobile burger drawer
    renderDesktopSidebar();

    // Mobile bottom bar
    const bnav = document.getElementById('admin-bottom-nav');
    if (bnav) {
      bnav.querySelectorAll('.admin-bnav-btn').forEach(btn => {
        const match = btn.getAttribute('data-anav') === activePrimary;
        btn.classList.toggle('is-active', match);
        btn.setAttribute('aria-current', match ? 'page' : 'false');
      });
    }

    // Floating Add Task FAB (hide on Quick Direct form tab so it never covers Submit button)
    const fab = document.getElementById('admin-fab-add-task');
    if (fab) {
      fab.classList.toggle('hidden', STATE.activeTab === 'quick');
    }
  }

  function openCmsTab(subTab) {
    const cleanSub = subTab || 'software';
    STATE.activeCmsSubTab = cleanSub;
    STATE.activeTab = 'cms';
    renderNavState();

    const cmsTitleMap = {
      blog: 'Blogs Manager',
      reviews: 'Banner & Review Setup',
      products: 'Products & Software',
      software: 'Products & Software'
    };

    const content = document.getElementById('ops-admin-content');
    const cms = document.getElementById('legacy-cms-container');
    const isCatalogCombined = cleanSub === 'products' || cleanSub === 'software';
    const catalogSubBar = isCatalogCombined ? `
      <div class="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl p-2 border border-slate-200/90 shadow-xs mb-1">
        <div class="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 gap-1">
          <button type="button" onclick="FixflyAdmin.openCmsTab('products')" class="px-4 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer whitespace-nowrap ${cleanSub === 'products' ? 'bg-gradient-to-r from-[#0A2540] to-blue-700 text-white shadow-sm' : 'text-slate-600 hover:text-brandNavy'}">🛠️ Products &amp; Hardware</button>
          <button type="button" onclick="FixflyAdmin.openCmsTab('software')" class="px-4 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer whitespace-nowrap ${cleanSub === 'software' ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm' : 'text-slate-600 hover:text-indigo-800'}">💿 Software Packages</button>
        </div>
        <span class="hidden sm:inline-flex text-[11px] font-bold text-slate-500 px-2">Both sync live to User Shop page</span>
      </div>` : '';

    if (content) {
      content.classList.remove('hidden');
      content.innerHTML = `
        <div class="md:hidden flex items-center justify-between bg-white rounded-2xl p-3.5 border border-slate-200 mb-2">
          <button type="button" onclick="FixflyAdmin.openMobileDrawer()" class="inline-flex items-center gap-1.5 text-xs font-extrabold text-brandBlue">☰ Menu</button>
          <span class="text-xs font-extrabold text-brandNavy">${esc(cmsTitleMap[cleanSub] || 'Website CMS')}</span>
        </div>
        ${catalogSubBar}`;
    }
    if (cms) {
      cms.classList.remove('hidden');
      // Show ONLY the selected section cleanly — hide the cluttered cross-section CMS tab bar for Blogs / Banner & Review / Products / Software
      const legacyTabBar = cms.querySelector('#tab-btn-software') ? cms.querySelector('#tab-btn-software').parentElement : null;
      if (legacyTabBar) legacyTabBar.classList.add('hidden');
      const legacyHero = cms.querySelector('h1') ? cms.querySelector('h1').closest('div.bg-white') : null;
      if (legacyHero && ['blog', 'reviews', 'products', 'software'].includes(cleanSub)) {
        legacyHero.classList.add('hidden');
      } else if (legacyHero) {
        legacyHero.classList.remove('hidden');
      }
    }
    if (typeof window.__fixflyInitLegacyCms === 'function') {
      window.__fixflyInitLegacyCms();
    }
    if (typeof window.switchTab === 'function') {
      window.switchTab(cleanSub);
    }
  }

  async function selectTaskFilter(filter) {
    STATE.taskFilter = filter; // 'pending' | 'completed' | 'cancelled'
    STATE.activeTab = 'tasks';
    renderNavState();
    const cms = document.getElementById('legacy-cms-container');
    if (cms) cms.classList.add('hidden');
    // 0ms INSTANT local filter when tasks are already loaded (ZERO spinner flash, zero stale overwrite, zero extra Firestore reads!)
    if (STATE.tasksLoadedOnce) {
      applyLocalTasksFilterAndRender();
      return;
    }
    await switchOpsTab('tasks', { fresh: true });
  }

  async function switchOpsTab(tabId, options) {
    const opts = options || {};
    const freshQs = opts.fresh ? ('&fresh=1&_ts=' + Date.now()) : '';
    // Map legacy aliases seamlessly to the clean app layout
    if (tabId === 'overview' || tabId === 'open' || tabId === 'rescheduled') {
      STATE.taskFilter = 'pending';
      tabId = 'tasks';
    } else if (tabId === 'completed') {
      STATE.taskFilter = 'completed';
      tabId = 'tasks';
    } else if (tabId === 'cancelled') {
      STATE.taskFilter = 'cancelled';
      tabId = 'tasks';
    } else if (tabId === 'invoices') {
      STATE.billingSubTab = 'invoices';
      tabId = 'billing';
    } else if (tabId === 'payments') {
      tabId = 'payment';
    }

    if (tabId === 'cms') {
      openCmsTab(STATE.activeCmsSubTab || 'software');
      return;
    }

    const reqSeq = ++STATE.tabReqSeq;
    STATE.activeTab = tabId;
    renderNavState();

    const content = document.getElementById('ops-admin-content');
    const cms = document.getElementById('legacy-cms-container');
    if (cms) cms.classList.add('hidden');
    if (content) content.classList.remove('hidden');

    // For Tasks: NEVER flash a full-screen spinner if we already have cached tasks — render immediately & sync in background!
    if (tabId === 'tasks') {
      STATE.lastTasksSyncError = '';
      if (STATE.tasksLoadedOnce) {
        applyLocalTasksFilterAndRender();
        try {
          await refreshTasksBundle({ force: true, forceRender: true, silent: true, fresh: Boolean(opts.fresh) });
        } catch (err) {
          if (reqSeq === STATE.tabReqSeq) applyLocalTasksFilterAndRender(err.message);
        }
        return;
      }
      STATE.tasksSyncing = true;
      renderTasksHome();
      try {
        await refreshTasksBundle({ force: true, forceRender: true, fresh: Boolean(opts.fresh) });
      } catch (err) {
        if (reqSeq === STATE.tabReqSeq) applyLocalTasksFilterAndRender(err.message);
      }
      return;
    }

    if (content) {
      content.innerHTML = `
        <div class="bg-white rounded-3xl p-8 text-center border border-slate-200 space-y-2">
          <div class="w-6 h-6 border-2 border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
          <div class="text-xs text-slate-500 font-semibold">Loading...</div>
        </div>`;
    }

    try {
      if (tabId === 'customers') {
        const res = await apiFetch('/api/admin?view=customers' + (STATE.searchQuery ? '&q=' + encodeURIComponent(STATE.searchQuery) : '') + freshQs);
        if (reqSeq !== STATE.tabReqSeq) return;
        STATE.customers = res.customers || [];
        renderCustomersTab();
      } else if (tabId === 'payment') {
        const payRes = await apiFetch('/api/admin?view=payments' + freshQs);
        STATE.payments = payRes.payments || [];
        STATE.outstandingInvoices = payRes.outstandingInvoices || [];
        STATE.paymentCompletedTasks = payRes.completedTasks || [];
        STATE.paymentAvailableEngineers = payRes.availableEngineers || [];
        STATE.paymentAvailableYears = payRes.availableYears || [];
        if (payRes.summary) {
          STATE.totalExpense = Number(payRes.summary.totalExpense || 0);
          updateHeaderEarningBadge(Number(payRes.summary.totalEarning || 0), Number(payRes.summary.totalProfit || 0));
        }
        renderPaymentPage();
      } else if (tabId === 'billing') {
        const [invRes, payRes] = await Promise.all([
          apiFetch('/api/invoices' + (opts.fresh ? ('?fresh=1&_ts=' + Date.now()) : '')),
          apiFetch('/api/admin?view=payments' + freshQs)
        ]);
        STATE.invoices = invRes.invoices || [];
        STATE.payments = payRes.payments || [];
        STATE.outstandingInvoices = payRes.outstandingInvoices || [];
        if (payRes.summary) {
          updateHeaderEarningBadge(Number(payRes.summary.totalEarning || 0), Number(payRes.summary.totalProfit || 0));
        }
        renderBillingTab();
      } else if (tabId === 'quick') {
        if (!Array.isArray(STATE.engineers) || STATE.engineers.length === 0) {
          try {
            const engRes = await apiFetch('/api/admin?view=engineers');
            STATE.engineers = engRes.engineers || [];
          } catch (_) {}
        }
        if (!STATE.quickIdemKey) {
          STATE.quickIdemKey = 'qd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        }
        renderQuickDirectTab();
      } else if (tabId === 'more') {
        STATE.overview = await apiFetch('/api/admin?view=overview' + freshQs);
        if (STATE.overview && typeof STATE.overview.newAmcCount === 'number') {
          STATE.newAmcCount = STATE.overview.newAmcCount;
          renderDesktopSidebar();
        }
        if (STATE.overview && STATE.overview.kpis && typeof STATE.overview.kpis.completedTasksEarning === 'number') {
          updateHeaderEarningBadge(STATE.overview.kpis.completedTasksEarning, STATE.overview.kpis.completedTasksProfit);
        }
        renderMoreHub();
      } else if (tabId === 'services') {
        const res = await apiFetch('/api/admin?view=services' + freshQs);
        STATE.services = res.services || [];
        renderServicesTab();
      } else if (tabId === 'engineers') {
        const res = await apiFetch('/api/admin?view=engineers' + freshQs);
        STATE.engineers = res.engineers || [];
        renderEngineersTab();
      } else if (tabId === 'amc') {
        const res = await apiFetch('/api/admin?view=amc' + freshQs);
        STATE.amcEnquiries = res.enquiries || [];
        STATE.newAmcCount = STATE.amcEnquiries.filter(q => (q.status || 'New') === 'New').length;
        renderDesktopSidebar();
        renderAmcTab();
      } else if (tabId === 'reports') {
        const qs = new URLSearchParams({ view: 'reports' });
        if (STATE.reportFilters.dateFrom) qs.set('dateFrom', STATE.reportFilters.dateFrom);
        if (STATE.reportFilters.dateTo) qs.set('dateTo', STATE.reportFilters.dateTo);
        if (opts.fresh) { qs.set('fresh', '1'); qs.set('_ts', String(Date.now())); }
        const [rRes, wRes, nRes] = await Promise.all([
          apiFetch('/api/admin?' + qs.toString()),
          apiFetch('/api/warranty'),
          apiFetch('/api/admin?view=notifications' + freshQs)
        ]);
        STATE.reports = rRes;
        STATE.warrantyClaims = wRes.claims || [];
        STATE.notificationLogs = nRes.logs || [];
        STATE.whatsappMessages = nRes.whatsappMessages || [];
        renderReportsAndWarrantyTab();
      } else if (tabId === 'mail') {
        await loadMailFolder(STATE.mailFolder || 'inbox', { fresh: Boolean(opts.fresh) });
      } else if (tabId === 'settings') {
        const res = await apiFetch('/api/admin?view=settings' + freshQs);
        STATE.settings = res.settings || {};
        STATE.readiness = res.readiness || {};
        STATE.integrationConfig = res.integrationConfig || {};
        STATE.securityConfig = res.securityConfig || { hasCustomPin: false, defaultPinActive: true, pinLength: 4 };
        STATE.waTemplatesDraft = null;
        STATE.emailSignatureDraft = mergeSignatureWithDefaults(STATE.integrationConfig.emailSignature, STATE.settings);
        renderSettingsTab();
      }
    } catch (err) {
      if (tabId === 'tasks') {
        STATE.tasksSyncing = false;
        STATE.lastTasksSyncError = (err && err.message) ? String(err.message) : 'Unable to sync tasks right now.';
        renderTasksHome(STATE.lastTasksSyncError);
      } else if (content) {
        content.innerHTML = `<div class="bg-amber-50 border border-amber-200 rounded-3xl p-5 text-xs sm:text-sm text-amber-900 font-semibold space-y-3">
          <div>Sync error: ${esc(err && err.message ? err.message : 'Unable to connect to Fixfly server.')}</div>
          <button type="button" onclick="FixflyAdmin.switchOpsTab('${esc(tabId)}')" class="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold transition cursor-pointer">↻ Retry</button>
        </div>`;
      }
    }
  }

  // ==================== 1. ADMIN HOME DASHBOARD (3 BIG TASK CARDS + ADD NEW TASK) ====================
  function renderTasksHome(syncNotice) {
    const el = document.getElementById('ops-admin-content');
    if (!el) return;
    const k = (STATE.overview && STATE.overview.kpis) || {};
    const tc = STATE.taskCounts || null;
    const rawPending = tc && typeof tc.pending === 'number'
      ? tc.pending
      : (k.pendingTasks != null ? k.pendingTasks : ((k.openBookings || 0) + (k.rescheduledBookings || 0)));
    const rawCompleted = tc && typeof tc.completed === 'number' ? tc.completed : (k.completedBookings || 0);
    const rawCancelled = tc && typeof tc.cancelled === 'number' ? tc.cancelled : (k.cancelledBookings || 0);

    const noSearch = !String(STATE.searchQuery || '').trim();
    const pendingCount = (noSearch && STATE.taskFilter === 'pending') ? Math.max(rawPending, STATE.bookings.length) : rawPending;
    const completedCount = (noSearch && STATE.taskFilter === 'completed') ? Math.max(rawCompleted, STATE.bookings.length) : rawCompleted;
    const cancelledCount = (noSearch && STATE.taskFilter === 'cancelled') ? Math.max(rawCancelled, STATE.bookings.length) : rawCancelled;

    const filterTitles = {
      pending: 'Pending Tasks',
      completed: 'Completed Tasks',
      cancelled: 'Cancelled Tasks'
    };

    const cardsHtml = STATE.bookings.map(b => {
      const deviceText = formatDeviceDisplay(b);
      const ns = b.notificationSummary || null;
      const waMeta = ns ? notifStatusMeta(ns.whatsappStatus) : null;
      const emMeta = ns ? notifStatusMeta(ns.emailStatus) : null;
      const waDigits = String(b.customerPhoneE164 || b.customerPhone || '').replace(/\D+/g, '');
      const locationUrl = buildCustomerLocationUrl(b);

      return `
        <div onclick="FixflyAdmin.openTaskDetailModal('${esc(b.id)}')" class="admin-task-card bg-white rounded-3xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs hover:shadow-md hover:border-brandBlue/40 cursor-pointer space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-[11px] font-extrabold text-brandNavy bg-slate-100 px-2.5 py-1 rounded-lg">${esc(b.bookingCode)}</span>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${badgeClass(b.status)}">${esc(b.status)}</span>
              ${(b.isWarrantySupport || b.bookingType === 'Warranty Support') ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">🛡️ Warranty Support${b.originalBookingCode ? ' • Ref ' + esc(b.originalBookingCode) : ''}</span>` : ''}
            </div>
            <span class="text-[11px] font-semibold text-slate-400 whitespace-nowrap">${esc(formatDate(b.preferredDate || b.createdAt))}</span>
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <div class="text-base font-extrabold text-brandNavy font-heading truncate">${esc(b.customerName || 'Walk-in Customer')}</div>
              ${b.invoiceNumber ? `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 flex-shrink-0">${esc(b.invoiceNumber)}</span>` : ''}
            </div>

            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <div class="inline-flex items-center gap-1.5 font-bold ${b.customerPhone ? 'text-emerald-700' : 'text-slate-400'}">
                <span>📱</span>
                <span>${esc(b.customerPhone || 'No WhatsApp')}</span>
              </div>
              <div class="inline-flex items-center gap-1.5 font-bold text-brandBlue">
                <span>💻</span>
                <span>${esc(deviceText)}</span>
              </div>
            </div>

            ${b.serviceAddress ? `<div class="text-[11px] text-slate-600 line-clamp-1 flex items-center gap-1.5"><span class="flex-shrink-0">📍</span><span class="truncate">${esc(b.serviceAddress)}</span></div>` : ''}
            ${locationUrl ? `
              <div class="pt-0.5" onclick="event.stopPropagation()">
                <a href="${esc(locationUrl)}" data-location-url="${esc(locationUrl)}" data-admin-location-btn="1" target="_blank" rel="noopener" class="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-[11px] font-extrabold shadow-2xs transition">📍 Location</a>
              </div>
            ` : ''}

            <p class="text-xs text-slate-600 line-clamp-2 bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
              <span class="font-bold text-slate-700">Issue:</span> ${esc(b.issueSummary || 'General service / inspection')}
            </p>
          </div>

          ${(b.assignedEngineerName || (ns && (ns.whatsappStatus === 'sent' || ns.emailStatus === 'sent'))) ? `
            <div class="flex flex-wrap items-center gap-1.5 text-[10px]" onclick="event.stopPropagation()">
              ${b.assignedEngineerName ? (
                b.vendorAcceptedAt
                  ? `<span class="px-2 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ ${esc(b.assignedEngineerName)} Accepted</span>`
                  : ((b.status !== 'Completed' && b.status !== 'Cancelled')
                      ? `<span class="px-2 py-0.5 rounded-full font-bold bg-amber-50 text-amber-800 border border-amber-200">🔔 ${esc(b.assignedEngineerName)} • 15s Alert Sent • Pending Accept</span>`
                      : `<span class="px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-700 border border-slate-200">👷 ${esc(b.assignedEngineerName)}</span>`)
              ) : ''}
              ${ns && ns.whatsappStatus === 'sent' ? `<span class="px-2 py-0.5 rounded-full font-bold border ${waMeta.cls}">WA: Sent</span>` : ''}
              ${ns && ns.emailStatus === 'sent' ? `<span class="px-2 py-0.5 rounded-full font-bold border ${emMeta.cls}">Email: Sent</span>` : ''}
            </div>` : ''}

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100" onclick="event.stopPropagation()">
            <div class="flex items-center gap-1.5">
              ${waDigits ? `
                <a href="tel:+${esc(waDigits)}" class="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy text-xs font-bold transition">📞 Call</a>
                <button type="button" onclick="FixflyAdmin.openBookingWhatsAppPopup('${esc(b.id)}')" class="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition cursor-pointer" title="Send attractive WhatsApp booking confirmation">💬 WA</button>
              ` : `
                <button type="button" onclick="FixflyAdmin.openBookingWhatsAppPopup('${esc(b.id)}')" class="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition cursor-pointer" title="Copy or share WhatsApp booking confirmation">💬 WA</button>
              `}
              <button type="button" onclick="FixflyAdmin.openEditTaskModal('${esc(b.id)}')" title="Edit Task Details" aria-label="Edit Task Details" class="px-2.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue border border-blue-200 text-xs font-bold transition cursor-pointer">✏️</button>
              <button type="button" onclick="FixflyAdmin.openPermanentDeleteModal('booking', '${esc(b.id)}', '${esc(b.bookingCode || 'Task')}', '${esc((b.customerName || 'Walk-in Customer') + ' • ' + deviceText)}')" title="Delete Task Permanently" aria-label="Delete Task Permanently" class="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-bold transition cursor-pointer">🗑</button>
            </div>
            <button type="button" onclick="FixflyAdmin.openTaskDetailModal('${esc(b.id)}')" class="px-4 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white text-xs font-extrabold transition cursor-pointer">
              Update Task →
            </button>
          </div>
        </div>`;
    }).join('');

    const rawNotice = syncNotice || STATE.lastTasksSyncError || '';
    const displaySyncNotice = rawNotice && /resource_exhausted|quota exceeded/i.test(String(rawNotice))
      ? 'Firebase daily free read quota reached — your old tasks are 100% safe! Auto-refresh is now OFF so this stops happening. Quota resets at 12:30 PM IST (or upgrade Firebase to Blaze).'
      : (rawNotice && /\b5\s+not_found\b/i.test(String(rawNotice))
          ? 'Firebase database ID mismatch (FIREBASE_DATABASE_ID). Verify it in Vercel → Settings → Environment Variables and redeploy.'
          : rawNotice);

    el.innerHTML = `
      <div class="space-y-3">
        ${displaySyncNotice ? `<div class="bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span><strong>Sync:</strong> ${esc(displaySyncNotice)}</span>
          <button type="button" onclick="FixflyAdmin.retryTasksSync()" class="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold flex-shrink-0 cursor-pointer">Retry</button>
        </div>` : ''}

        <!-- 3 COMPACT TASK TABS (Pending / Completed / Cancelled) -->
        <div id="admin-home-task-cards" class="grid grid-cols-3 gap-2 sm:gap-3">
          <button type="button" id="task-tab-pending" onclick="FixflyAdmin.selectTaskFilter('pending')" class="text-left rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 border-2 transition active:scale-[0.98] cursor-pointer ${STATE.taskFilter === 'pending' ? 'bg-blue-50/90 border-brandBlue shadow-xs ring-2 ring-brandBlue/15' : 'bg-white border-slate-200 hover:border-brandBlue/40'}">
            <div class="flex items-center justify-between gap-1">
              <span class="w-7 h-7 rounded-xl ${STATE.taskFilter === 'pending' ? 'bg-brandBlue text-white' : 'bg-blue-50 text-brandBlue'} flex items-center justify-center flex-shrink-0">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              </span>
              <span class="text-lg sm:text-xl font-extrabold font-heading text-brandNavy leading-none">${pendingCount}</span>
            </div>
            <div class="text-[11px] sm:text-xs font-extrabold text-slate-700 mt-1.5 leading-tight truncate">Pending</div>
          </button>

          <button type="button" id="task-tab-completed" onclick="FixflyAdmin.selectTaskFilter('completed')" class="text-left rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 border-2 transition active:scale-[0.98] cursor-pointer ${STATE.taskFilter === 'completed' ? 'bg-emerald-50/90 border-emerald-600 shadow-xs ring-2 ring-emerald-600/15' : 'bg-white border-slate-200 hover:border-emerald-400'}">
            <div class="flex items-center justify-between gap-1">
              <span class="w-7 h-7 rounded-xl ${STATE.taskFilter === 'completed' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-600'} flex items-center justify-center flex-shrink-0">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M5 13l4 4L19 7"/></svg>
              </span>
              <span class="text-lg sm:text-xl font-extrabold font-heading text-emerald-700 leading-none">${completedCount}</span>
            </div>
            <div class="text-[11px] sm:text-xs font-extrabold text-slate-700 mt-1.5 leading-tight truncate">Completed</div>
          </button>

          <button type="button" id="task-tab-cancelled" onclick="FixflyAdmin.selectTaskFilter('cancelled')" class="text-left rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 border-2 transition active:scale-[0.98] cursor-pointer ${STATE.taskFilter === 'cancelled' ? 'bg-rose-50/90 border-rose-500 shadow-xs ring-2 ring-rose-500/15' : 'bg-white border-slate-200 hover:border-rose-300'}">
            <div class="flex items-center justify-between gap-1">
              <span class="w-7 h-7 rounded-xl ${STATE.taskFilter === 'cancelled' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-600'} flex items-center justify-center flex-shrink-0">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M6 18L18 6M6 6l12 12"/></svg>
              </span>
              <span class="text-lg sm:text-xl font-extrabold font-heading text-rose-700 leading-none">${cancelledCount}</span>
            </div>
            <div class="text-[11px] sm:text-xs font-extrabold text-slate-700 mt-1.5 leading-tight truncate">Cancelled</div>
          </button>
        </div>

        <!-- Compact Search Bar -->
        <div class="flex items-center gap-2">
          <div class="relative flex-1">
            <svg class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
            <input type="search" id="ops-booking-search" value="${esc(STATE.searchQuery)}" placeholder="Search name, phone, model, ID..." oninput="FixflyAdmin.handleSearchInput(this.value, 'tasks')" class="w-full text-xs sm:text-sm bg-white border border-slate-200 focus:border-brandBlue rounded-xl pl-9 pr-3 py-2.5 text-slate-800 focus:outline-none">
          </div>
          <button type="button" onclick="FixflyAdmin.retryTasksSync()" aria-label="Refresh Tasks" class="w-10 h-10 inline-flex items-center justify-center rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 transition cursor-pointer flex-shrink-0">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
          </button>
        </div>

        ${STATE.bookings.length === 0
          ? (STATE.tasksSyncing && !displaySyncNotice
              ? `<div class="bg-white rounded-2xl p-6 text-center border border-slate-200 space-y-2">
                   <div class="w-5 h-5 border-2 border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
                   <div class="text-xs font-semibold text-slate-500">Syncing live tasks...</div>
                 </div>`
              : (displaySyncNotice
                  ? `<div id="admin-tasks-error-card" class="bg-white rounded-2xl p-6 text-center border border-amber-200 space-y-3">
                       <div class="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto text-base font-extrabold">!</div>
                       <div class="text-sm font-extrabold text-brandNavy">Could not load tasks</div>
                       <div class="text-xs text-slate-500 max-w-xs mx-auto">${esc(displaySyncNotice)}</div>
                       <button type="button" onclick="FixflyAdmin.retryTasksSync()" class="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white text-xs font-extrabold shadow-xs transition active:scale-95 cursor-pointer">
                         ↻ Retry Sync
                       </button>
                     </div>`
                  : `<div class="bg-white rounded-2xl p-6 text-center border border-slate-200">
                       <div class="text-xs font-semibold text-slate-500">No ${esc(filterTitles[STATE.taskFilter].toLowerCase())} right now.</div>
                     </div>`))
          : `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${cardsHtml}</div>`}
      </div>`;
  }

  let searchDebounce = null;
  function handleSearchInput(val, tabId) {
    STATE.searchQuery = val;
    if (tabId === 'tasks' && STATE.tasksLoadedOnce) {
      // Instant 0ms local search without losing focus or calling server
      const inputEl = document.getElementById('ops-booking-search');
      const selStart = inputEl ? inputEl.selectionStart : null;
      applyLocalTasksFilterAndRender();
      const newEl = document.getElementById('ops-booking-search');
      if (newEl) {
        newEl.focus();
        if (selStart != null) {
          try { newEl.setSelectionRange(selStart, selStart); } catch (e) {}
        }
      }
      return;
    }
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => switchOpsTab(tabId), 260);
  }

  // ==================== TASK DETAIL & COMPACT QUICK ACTION SHEET ====================
  function openTaskDetailModal(bookingId, skipRemoteHydrate) {
    const baseBooking = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!baseBooking) return;
    const b = baseBooking;
    STATE.modalBooking = b;
    const canAct = ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status);
    const deviceText = formatDeviceDisplay(b);
    const ns = b.notificationSummary || {};
    const reschedEvents = (b.events || []).filter(e => e.type === 'rescheduled');
    const items = Array.isArray(b.items) ? b.items : [];
    const engOpts = STATE.engineers.map(e => `<option value="${esc(e.id)}" ${b.assignedEngineerId === e.id ? 'selected' : ''}>${esc(e.name)} (${esc(e.city)})</option>`).join('');

    // On-demand single-booking hydration (fetches reschedule photos, invoice PDF link, spare items in ~120ms)
    if (!skipRemoteHydrate && !Array.isArray(b.events)) {
      apiFetch('/api/bookings?bookingId=' + encodeURIComponent(bookingId), { timeoutMs: 10000 }).then(res => {
        if (!res || !res.booking) return;
        STATE.hydratedBookingsById[bookingId] = res.booking;
        if (STATE.modalBooking && STATE.modalBooking.id === bookingId) {
          const host = document.getElementById('fixfly-ops-modal-host');
          if (host && !host.classList.contains('hidden')) {
            openTaskDetailModal(bookingId, true);
          }
        }
      }).catch(() => {});
    }

    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-5 shadow-2xl border border-slate-200 space-y-3">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-[11px] font-extrabold text-brandNavy bg-slate-100 px-2 py-0.5 rounded-md">${esc(b.bookingCode)}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeClass(b.status)}">${esc(b.status)}</span>
              ${(b.isWarrantySupport || b.bookingType === 'Warranty Support') ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">🛡️ Warranty Support</span>` : ''}
            </div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading mt-1 truncate">${esc(b.customerName || 'Walk-in Customer')}</h3>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold">✕</button>
        </div>

        <div class="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 text-xs space-y-1.5 text-slate-700">
          ${(b.isWarrantySupport || b.bookingType === 'Warranty Support') ? `<div class="flex justify-between gap-2 pb-1 border-b border-emerald-200/80 text-emerald-900"><span>Booking Type</span><strong>🛡️ Warranty Support${b.originalBookingCode ? ' (Ref: ' + esc(b.originalBookingCode) + ')' : ''}</strong></div>` : ''}
          ${b.warrantyClaimCode ? `<div class="flex justify-between gap-2"><span class="text-slate-500">Warranty Claim</span><strong class="font-mono text-emerald-700">${esc(b.warrantyClaimCode)}${b.coveredItemName ? ' • ' + esc(b.coveredItemName) : ''}</strong></div>` : ''}
          ${b.customerPhone ? `<div class="flex justify-between gap-2"><span class="text-slate-500">WhatsApp</span><strong class="text-brandNavy">${esc(b.customerPhone)}</strong></div>` : ''}
          ${b.customerEmail ? `<div class="flex justify-between gap-2"><span class="text-slate-500">Email</span><strong class="text-brandNavy truncate">${esc(b.customerEmail)}</strong></div>` : ''}
          <div class="flex justify-between gap-2"><span class="text-slate-500">Device</span><strong class="text-brandBlue">${esc(deviceText)}</strong></div>
          ${b.preferredDate ? `<div class="flex justify-between gap-2"><span class="text-slate-500">Date</span><strong>${esc(formatDate(b.preferredDate))}</strong></div>` : ''}
          ${(() => {
            const detailLocUrl = buildCustomerLocationUrl(b);
            if (!b.serviceAddress && !detailLocUrl) return '';
            return `<div class="pt-1.5 border-t border-slate-200/70 space-y-2">
              ${b.serviceAddress ? `<div class="break-words [overflow-wrap:anywhere]"><span class="text-slate-500">Address:</span> <strong class="text-slate-800">📍 ${esc(b.serviceAddress)}</strong></div>` : ''}
              ${detailLocUrl ? `
                <a href="${esc(detailLocUrl)}" data-location-url="${esc(detailLocUrl)}" id="ad-location-btn" target="_blank" rel="noopener" class="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition">📍 Location</a>` : ''}
            </div>`;
          })()}
          <div class="pt-1 border-t border-slate-200/70 break-words [overflow-wrap:anywhere]"><span class="text-slate-500">Issue:</span> ${esc(b.issueSummary || 'General service / inspection')}</div>
        </div>

        ${b.adminAssignmentNote ? renderAdminNoteBoxHtml(b.adminAssignmentNote, 'Current Engineer Note') : ''}

        <div class="flex flex-wrap gap-2">
          <button type="button" id="td-wa-confirm-btn" onclick="FixflyAdmin.openBookingWhatsAppPopup('${esc(b.id)}')" class="flex-1 min-w-[160px] text-center py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-xs shadow-xs cursor-pointer transition">💬 WhatsApp Confirmation</button>
          <button type="button" id="td-edit-task-btn" onclick="FixflyAdmin.openEditTaskModal('${esc(b.id)}')" class="py-2.5 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue border border-blue-200 font-extrabold text-xs cursor-pointer transition">✏️ Edit Task</button>
          ${ns.trackingUrl ? `<button type="button" onclick="FixflyAdmin.copyText('${esc(ns.trackingUrl)}', 'Status link')" class="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy font-bold text-xs cursor-pointer">🔗 Copy Link</button>` : ''}
        </div>

        ${canAct ? `
          <div class="space-y-2 text-xs">
            <div class="grid grid-cols-3 gap-1.5">
              <button type="button" onclick="FixflyAdmin.openCompleteModal('${esc(b.id)}')" class="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold active:scale-95 transition">✓ Complete</button>
              <button type="button" onclick="FixflyAdmin.openRescheduleModal('${esc(b.id)}')" class="py-2.5 px-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold active:scale-95 transition">📅 Reschedule</button>
              <button type="button" onclick="FixflyAdmin.openCancelModal('${esc(b.id)}')" class="py-2.5 px-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold active:scale-95 transition">✕ Cancel</button>
            </div>

            <div class="space-y-2 pt-1.5 border-t border-slate-100">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] font-bold text-slate-600">Assign Engineer (Auto-Email + 15s Ring)</span>
                <div class="flex flex-wrap items-center gap-1.5">
                  ${b.assignedEngineerId ? (
                    b.vendorAcceptedAt
                      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Accepted by Engineer</span>`
                      : `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">🔔 15s Ring Alert Sent • Pending Accept</span>`
                  ) : ''}
                  ${b.assignedEngineerId ? `<button type="button" onclick="FixflyAdmin.openEngineerModal('${esc(b.assignedEngineerId)}')" class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-pointer">✏️ Edit Engineer</button>` : ''}
                </div>
              </div>
              <div class="flex gap-1.5">
                <select id="td-eng-id" class="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs min-w-0">
                  <option value="">Assign Engineer (Optional)</option>
                  ${engOpts}
                </select>
                <button type="button" id="td-assign-save-btn" onclick="FixflyAdmin.quickAssignEngineer('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white font-bold text-xs cursor-pointer shrink-0">Assign &amp; Notify</button>
              </div>
              ${renderSimpleAdminNoteInputHtml('td-assign-note', b.adminAssignmentNote || '', 'Write instructions for engineer (optional)...')}
            </div>
          </div>` : ''}

        ${b.status === 'Completed' ? `
          <div class="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs space-y-2">
            <div><strong>Work Done:</strong> ${esc(b.resolutionNote)}</div>
            <div class="flex flex-wrap gap-3">
              <span>Total: <strong>${esc(formatInr(b.grandTotal))}</strong></span>
              <span>Paid: <strong class="text-emerald-700">${esc(formatInr(b.amountPaid))}</strong></span>
              <span>Balance: <strong class="${Number(b.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-brandNavy'}">${esc(formatInr(b.balanceDue))}</strong></span>
            </div>
            ${b.assignedEngineerId ? `
              <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/70 text-[11px]">
                <span>Engineer 50% Share (${esc(b.assignedEngineerName || 'Engineer')}): <strong class="text-brandNavy">${esc(formatInr(Number(b.engineerEarningAmount != null ? b.engineerEarningAmount : ((Number(b.grandTotal || 0)) * 0.5))))}</strong></span>
                <span class="px-2 py-0.5 rounded-full bg-white border border-emerald-200 font-bold text-emerald-800">${esc(b.engineerCollectionMode || b.paymentMethod || 'Recorded')}</span>
              </div>` : ''}
            ${items.length > 0 ? `<div class="pt-1 border-t border-emerald-200/70 space-y-0.5">${items.map(it => `<div>• ${esc(it.partName)} × ${esc(it.quantity)} (${esc(formatInr(it.lineTotal))}) — <strong>${esc(it.warrantyLabel)}</strong></div>`).join('')}</div>` : ''}
            <div class="flex flex-wrap gap-2 pt-1">
              ${b.invoice ? `<a href="${esc(resolveApiUrl(b.invoice.pdfUrl))}" target="_blank" rel="noopener" class="flex-1 text-center py-2 px-2 rounded-xl bg-brandNavy text-white font-bold">📄 Invoice PDF</a>` : ''}
              ${b.invoice ? `<button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(b.invoice.id)}', '${esc(b.invoice.invoiceNumber)}', ${Number(b.invoice.balanceDue || 0)})" class="flex-1 py-2 px-2 rounded-xl bg-brandBlue text-white font-bold">💳 Payment</button>` : ''}
            </div>
            <div class="grid grid-cols-2 gap-2 pt-0.5">
              <button type="button" onclick="FixflyAdmin.openEditBillingModal('${esc(b.id)}')" class="py-2 px-2 rounded-xl bg-white hover:bg-slate-50 text-brandNavy border border-slate-300 font-bold">✏️ Edit Billing</button>
              <button type="button" onclick="FixflyAdmin.openReopenModal('${esc(b.id)}')" class="py-2 px-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold">🔄 Reopen Task</button>
            </div>
          </div>` : ''}

        ${b.status === 'Cancelled' ? `
          <div class="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
            <div><strong>Reason:</strong> ${esc(b.cancellationReason || 'Cancelled')}</div>
            ${b.cancellationCustomerNote ? `<div><strong>Note:</strong> ${esc(b.cancellationCustomerNote)}</div>` : ''}
            <button type="button" onclick="FixflyAdmin.openReopenModal('${esc(b.id)}')" class="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold">🔄 Reopen Cancelled Task</button>
          </div>` : ''}

        ${reschedEvents.length > 0 ? `
          <div class="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs space-y-1.5">
            <div class="font-extrabold text-amber-900">Reschedule History (${reschedEvents.length})</div>
            ${reschedEvents.map(ev => `
              <div class="border-t border-amber-200/70 pt-1.5 first:border-0 first:pt-0 space-y-1.5">
                <div><strong>${esc(formatDate(ev.newDate))} ${esc(ev.newTime)}</strong> — ${esc(ev.reason)}</div>
                ${Array.isArray(ev.images) && ev.images.length > 0 ? `
                  <div class="flex flex-wrap gap-2">
                    ${ev.images.map(img => {
                      const imgUrl = resolveApiUrl(img.signedUrl || img.url);
                      return `<a href="${esc(imgUrl)}" target="_blank" rel="noopener" class="block border border-amber-300 rounded-xl overflow-hidden bg-white shadow-2xs">
                        <img src="${esc(imgUrl)}" alt="${esc(img.fileName || 'Photo')}" class="w-16 h-14 object-cover">
                      </a>`;
                    }).join('')}
                  </div>` : ''}
              </div>`).join('')}
          </div>` : ''}

        <div class="pt-2 border-t border-slate-100 flex justify-end">
          <button type="button" onclick="FixflyAdmin.openPermanentDeleteModal('booking', '${esc(b.id)}', '${esc(b.bookingCode || 'Task')}', '${esc((b.customerName || 'Customer') + ' • ' + deviceText)}')" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-extrabold transition cursor-pointer">
            <span>🗑 Delete Task Permanently</span>
          </button>
        </div>
      </div>`);
  }

  async function quickSetStatus(bookingId, newStatus) {
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_status', bookingId, status: newStatus })
      });
      const mailSt = res.notifications && res.notifications.email && res.notifications.email.status;
      const mailNote = mailSt === 'sent' ? ' • Auto Email sent ✓' : (mailSt === 'failed' ? ' • Email failed' : '');
      showToast('Status updated to ' + newStatus + mailNote);
      delete STATE.hydratedBookingsById[bookingId];
      if (newStatus === 'Completed') STATE.taskFilter = 'completed';
      else if (newStatus === 'Cancelled') STATE.taskFilter = 'cancelled';
      if (res && res.booking) applyLocalBookingMutation({ upsertBooking: res.booking });
      closeModal();
      await switchOpsTab('tasks', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  function openEngineerAssignedPopup(booking, engNotif) {
    const b = booking || {};
    const n = engNotif || {};
    const isSent = n.emailStatus === 'sent';
    const isPendingCfg = n.emailStatus === 'pending_config';
    const emailBannerCls = isSent
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : (isPendingCfg ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-900');
    const emailHeading = isSent
      ? 'Email has been sent!'
      : (isPendingCfg
          ? 'Email provider not configured'
          : (n.emailStatus === 'skipped' ? 'Engineer email not set' : 'Email could not be sent'));
    const emailSubtext = isSent
      ? ('Assignment email with full task details & "View Task" button sent to ' + (n.engineerEmail || 'engineer') + '.')
      : (n.emailError || 'Add engineer email in Engineers & Staff to enable automatic emails.');
    const deviceText = formatDeviceDisplay(b);

    openModalShell(`
      <div id="engineer-assigned-popup" class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <span class="w-10 h-10 rounded-2xl bg-emerald-600 text-white inline-flex items-center justify-center text-lg font-extrabold flex-shrink-0 shadow-xs">✓</span>
            <div>
              <h3 class="text-base font-extrabold text-brandNavy font-heading">Task Assigned Successfully</h3>
              <p class="text-xs text-slate-500 mt-0.5">${esc(b.bookingCode || '')} • ${esc(n.engineerName || b.assignedEngineerName || 'Engineer')}</p>
            </div>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 font-bold">✕</button>
        </div>

        <div id="eng-assign-email-status" class="rounded-2xl border p-3.5 space-y-1.5 text-xs ${emailBannerCls}">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 font-extrabold text-sm">
              <span>${isSent ? '📧' : '⚠️'}</span>
              <span>${esc(emailHeading)}</span>
            </div>
            ${(!isSent && n.emailStatus === 'skipped' && b.assignedEngineerId)
              ? `<button type="button" onclick="FixflyAdmin.openEngineerModal('${esc(b.assignedEngineerId)}')" class="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 text-[10px] font-extrabold cursor-pointer shrink-0">✏️ Add Email</button>`
              : ''}
          </div>
          <div class="text-[11px] leading-relaxed opacity-90">${esc(emailSubtext)}</div>
        </div>

        <div class="rounded-2xl bg-amber-50/80 border border-amber-200 px-3.5 py-2.5 text-[11px] text-amber-900 font-semibold flex items-center gap-2">
          <span>🔔</span>
          <span>A 15-second ring alert was queued for <strong>${esc(n.engineerName || 'Engineer')}</strong>'s Vendor app, plus a styled email with the direct View Task button.</span>
        </div>

        <div class="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 text-xs space-y-1 text-slate-700">
          <div class="flex justify-between gap-2"><span class="text-slate-500">Customer</span><strong class="text-brandNavy">${esc(b.customerName || 'Customer')}</strong></div>
          <div class="flex justify-between gap-2"><span class="text-slate-500">Device</span><strong class="text-brandBlue">${esc(deviceText)}</strong></div>
          ${b.preferredDate ? `<div class="flex justify-between gap-2"><span class="text-slate-500">Schedule</span><strong>${esc(formatDate(b.preferredDate))}${b.preferredTime ? ' • ' + esc(b.preferredTime) : ''}</strong></div>` : ''}
          ${(() => {
            const assignLocUrl = buildCustomerLocationUrl(b);
            if (!b.serviceAddress && !assignLocUrl) return '';
            return `<div class="pt-1.5 border-t border-slate-200/70 space-y-2">
              ${b.serviceAddress ? `<div class="break-words [overflow-wrap:anywhere]"><span class="text-slate-500">Address:</span> ${esc(b.serviceAddress)}</div>` : ''}
              ${assignLocUrl ? `
                <a href="${esc(assignLocUrl)}" data-location-url="${esc(assignLocUrl)}" target="_blank" rel="noopener" class="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition">📍 Location</a>` : ''}
            </div>`;
          })()}
          <div class="pt-1 border-t border-slate-200/70"><span class="text-slate-500">Issue:</span> ${esc(b.issueSummary || 'General service')}</div>
        </div>

        <div class="space-y-2 pt-1">
          ${n.whatsappUrl ? `
            <a id="eng-assign-whatsapp-btn" href="${esc(n.whatsappUrl)}" target="_blank" rel="noopener" class="w-full py-3.5 px-4 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.98]">
              <span>💬 Send Task Details on WhatsApp</span>
            </a>` : ''}
          <div class="grid grid-cols-2 gap-2">
            ${n.whatsappText ? `<button type="button" onclick="FixflyAdmin.copyText(${JSON.stringify(String(n.whatsappText || ''))}, 'Task details')" class="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy font-bold text-xs cursor-pointer">📋 Copy Details</button>` : ''}
            <button type="button" onclick="FixflyAdmin.closeModal()" class="${n.whatsappText ? '' : 'col-span-2 '}py-2.5 px-3 rounded-xl bg-brandNavy hover:bg-slate-800 text-white font-extrabold text-xs cursor-pointer">Done</button>
          </div>
        </div>
      </div>`);
  }

  // ==================== ATTRACTIVE WHATSAPP BOOKING CONFIRMATION TEMPLATE & SHARE POPUP ====================
  function normalizeCustomerWaDigits(booking) {
    const b = booking || {};
    const raw = String(b.customerPhoneE164 || b.customerPhone || '').replace(/\D+/g, '');
    if (!raw) return '';
    if (raw.length === 10) return '91' + raw;
    if (raw.length === 11 && raw.startsWith('0')) return '91' + raw.slice(1);
    if (raw.length >= 11 && raw.length <= 15) return raw;
    return raw;
  }

  function buildBookingConfirmationWhatsAppText(booking) {
    const b = booking || {};
    const s = STATE.settings || {};
    const supportPhone = String(s.supportNumber || s.phone || '9931354354').trim();
    const customerName = String(b.customerName || 'Customer').trim();
    const bookingCode = String(b.bookingCode || b.id || 'FX-PENDING').trim();
    const deviceText = formatDeviceDisplay(b);
    const visitDate = b.preferredDate ? formatDate(b.preferredDate) : 'Same Day';
    const visitTime = b.preferredTime && !/flexible|earliest/i.test(String(b.preferredTime))
      ? (' • ' + String(b.preferredTime).trim())
      : '';
    const trackUrl = String((b.notificationSummary && b.notificationSummary.trackingUrl) || b.trackingUrl || '').trim();

    const lines = [
      `✅ *Booking Confirmed — Fixfly*`,
      '',
      `Hi *${customerName}*, your booking is confirmed!`,
      `🆔 *${bookingCode}* | 💻 ${deviceText}`,
      `📅 ${visitDate}${visitTime}`
    ];
    if (trackUrl) lines.push(`🔗 Track: ${trackUrl}`);
    lines.push(`📞 Help: ${supportPhone}`);
    return lines.join('\n');
  }

  function buildBookingConfirmationWhatsAppUrl(booking, customText) {
    const waDigits = normalizeCustomerWaDigits(booking);
    const text = customText != null ? String(customText) : buildBookingConfirmationWhatsAppText(booking);
    return waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  function updateWaConfirmSendLink() {
    const ta = document.getElementById('wa-confirm-msg-text');
    const link = document.getElementById('wa-confirm-send-link');
    const booking = STATE.waConfirmBooking;
    if (!ta || !link || !booking) return;
    const url = buildBookingConfirmationWhatsAppUrl(booking, ta.value);
    link.setAttribute('href', url);
    link.setAttribute('data-wa-url', url);
  }

  function copyWaConfirmMessage() {
    const ta = document.getElementById('wa-confirm-msg-text');
    if (!ta) return;
    copyText(ta.value, 'WhatsApp confirmation message');
  }

  function openWaConfirmExternal(ev) {
    const link = document.getElementById('wa-confirm-send-link');
    const url = link ? String(link.getAttribute('data-wa-url') || link.getAttribute('href') || '').trim() : '';
    if (!url) return;
    try {
      if (window.FixflyAdminNative && typeof window.FixflyAdminNative.openExternalUrl === 'function') {
        if (window.FixflyAdminNative.openExternalUrl(url)) {
          if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
          return;
        }
      }
    } catch (_) {}
  }

  async function openBookingWhatsAppPopup(bookingId) {
    stopNewTaskRing();
    const dd = document.getElementById('admin-alerts-dropdown');
    if (dd) dd.classList.add('hidden');

    let b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);

    if (!b && bookingId) {
      try {
        const res = await apiFetch('/api/bookings?bookingId=' + encodeURIComponent(bookingId), { timeoutMs: 10000 });
        if (res && res.booking) {
          STATE.hydratedBookingsById[bookingId] = res.booking;
          b = res.booking;
        }
      } catch (e) {}
    }
    if (!b) {
      showToast('Booking details could not be loaded yet. Please refresh tasks.', true);
      return;
    }

    STATE.waConfirmBooking = b;

    const waDigits = normalizeCustomerWaDigits(b);
    const msgText = buildBookingConfirmationWhatsAppText(b);
    const waUrl = buildBookingConfirmationWhatsAppUrl(b, msgText);
    const trackUrl = String((b.notificationSummary && b.notificationSummary.trackingUrl) || b.trackingUrl || '').trim();

    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 overflow-hidden">
        <div class="bg-gradient-to-r from-[#128C7E] via-[#1ea958] to-[#25D366] text-white px-4 py-3.5 sm:px-5 flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-9 h-9 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center text-lg flex-shrink-0">💬</span>
            <div class="min-w-0">
              <div class="text-sm font-extrabold font-heading leading-tight truncate">WhatsApp Confirmation</div>
              <div class="text-[11px] text-emerald-50 font-semibold truncate">${esc(b.bookingCode || '')} • ${esc(b.customerName || 'Customer')}</div>
            </div>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white font-bold flex items-center justify-center flex-shrink-0 cursor-pointer">✕</button>
        </div>

        <div class="p-4 sm:p-5 space-y-3">
          <div class="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl px-3 py-2 text-xs">
            <span class="font-bold text-emerald-900">To: ${esc(b.customerName || 'Customer')}</span>
            <span class="font-mono font-extrabold ${waDigits ? 'text-emerald-700' : 'text-amber-700'}">${waDigits ? '+' + esc(waDigits) : 'Select contact in WA'}</span>
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <label for="wa-confirm-msg-text" class="font-bold text-slate-700">Message Preview (Editable)</label>
              <span class="text-slate-400">Short &amp; English</span>
            </div>
            <textarea id="wa-confirm-msg-text" rows="7" oninput="FixflyAdmin.updateWaConfirmSendLink()" class="w-full text-xs leading-relaxed font-sans bg-[#ECE5DD]/45 border border-emerald-200 focus:border-emerald-500 rounded-2xl p-3 text-slate-800 outline-none resize-y">${esc(msgText)}</textarea>
          </div>

          <a id="wa-confirm-send-link" href="${esc(waUrl)}" data-wa-url="${esc(waUrl)}" onclick="FixflyAdmin.openWaConfirmExternal(event)" target="_blank" rel="noopener" class="w-full py-3.5 px-4 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.98]">
            <span>💬 Send Confirmation on WhatsApp</span>
          </a>

          <div class="grid ${trackUrl ? 'grid-cols-3' : 'grid-cols-2'} gap-2">
            <button type="button" onclick="FixflyAdmin.copyWaConfirmMessage()" class="py-2.5 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy font-bold text-xs cursor-pointer">📋 Copy Msg</button>
            ${trackUrl ? `<button type="button" onclick="FixflyAdmin.copyText('${esc(trackUrl)}', 'Tracking link')" class="py-2.5 px-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue font-bold text-xs cursor-pointer">🔗 Track Link</button>` : ''}
            <button type="button" onclick="FixflyAdmin.closeModal()" class="py-2.5 px-2.5 rounded-xl bg-brandNavy hover:bg-slate-800 text-white font-extrabold text-xs cursor-pointer">Done</button>
          </div>
        </div>
      </div>`);
  }

  async function quickAssignEngineer(bookingId) {
    const sel = document.getElementById('td-eng-id');
    const noteEl = document.getElementById('td-assign-note');
    const btn = document.getElementById('td-assign-save-btn');
    const engId = sel ? sel.value : '';
    const adminAssignmentNote = noteEl ? noteEl.value.trim() : undefined;
    if (btn) { btn.disabled = true; btn.textContent = 'Assigning...'; }
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_status', bookingId, assignedEngineerId: engId, adminAssignmentNote })
      });
      delete STATE.hydratedBookingsById[bookingId];
      if (res && res.booking) applyLocalBookingMutation({ upsertBooking: res.booking });
      switchOpsTab('tasks', { fresh: true }).catch(() => {});
      if (engId && res && res.engineerNotification) {
        openEngineerAssignedPopup(res.booking, res.engineerNotification);
        if (res.engineerNotification.emailStatus === 'sent') {
          showToast('Assigned! Email has been sent to engineer.');
        } else {
          showToast('Task assigned to ' + (res.engineerNotification.engineerName || 'Engineer') + '.');
        }
      } else {
        showToast('Engineer assignment & note saved.');
        closeModal();
      }
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Assign & Notify'; }
      showToast(e.message, true);
    }
  }

  function openReopenModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    const engOpts = STATE.engineers.map(e =>
      `<option value="${esc(e.id)}" ${b.assignedEngineerId === e.id ? 'selected' : ''}>${esc(e.name)} (${esc(e.city || 'Active')})</option>`
    ).join('');
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading">🔄 Reopen Task</h3>
            <p class="text-xs text-slate-500 mt-0.5">${esc(b.bookingCode)} • ${esc(b.customerName)}</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 font-bold">✕</button>
        </div>
        ${b.status === 'Completed' ? `
          <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <strong>Earning Reversal Notice:</strong> Reopening this completed task will move it back to <strong>New Tasks</strong> and automatically reverse the engineer's previous 50% earning entry until completed again. Prior history & payment records stay preserved.
          </div>` : ''}
        <form onsubmit="FixflyAdmin.submitReopenTask(event, '${esc(b.id)}')" class="space-y-3 text-xs">
          <div>
            <label class="block font-bold text-slate-700 mb-1">Assign / Reassign Engineer</label>
            <select id="reopen-eng-id" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5">
              <option value="">Unassigned</option>
              ${engOpts}
            </select>
          </div>
          <div>
            ${renderSimpleAdminNoteInputHtml('reopen-assign-note', b.adminAssignmentNote || '', 'Instructions for engineer (optional)...')}
          </div>
          <div>
            <label class="block font-bold text-slate-700 mb-1">Reopen Reason</label>
            <textarea id="reopen-reason" rows="2" placeholder="e.g., Customer requested re-visit / billing correction" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea>
          </div>
          <div class="flex gap-2 pt-1">
            <button type="button" onclick="FixflyAdmin.closeModal()" class="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold">Cancel</button>
            <button type="submit" class="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold">Confirm Reopen</button>
          </div>
        </form>
      </div>`);
  }

  async function submitReopenTask(event, bookingId) {
    event.preventDefault();
    const assignedEngineerId = document.getElementById('reopen-eng-id').value;
    const adminAssignmentNote = document.getElementById('reopen-assign-note').value.trim();
    const reopenNote = document.getElementById('reopen-reason').value.trim();
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'reopen',
          bookingId,
          assignedEngineerId,
          adminAssignmentNote,
          reopenNote
        })
      });
      delete STATE.hydratedBookingsById[bookingId];
      STATE.taskFilter = 'pending';
      if (res && res.booking) applyLocalBookingMutation({ upsertBooking: res.booking });
      if (assignedEngineerId && res && res.engineerNotification) {
        openEngineerAssignedPopup(res.booking, res.engineerNotification);
      } else {
        closeModal();
      }
      showToast(res.earningReversed
        ? 'Task reopened to New & prior engineer earning reversed.'
        : 'Task reopened and moved to New Tasks.');
      await switchOpsTab(STATE.activeTab === 'payment' ? 'payment' : 'tasks', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  function openEditBillingModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    const svc = Number(b.serviceCharge != null ? b.serviceCharge : (b.grandTotal || 0));
    const spares = Number(b.sparePartsCharge != null ? b.sparePartsCharge : 0);
    const total = Number(b.grandTotal || (svc + spares));
    const share = Math.round(total * 50) / 100;
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 shadow-2xl border border-slate-200 space-y-4">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading">✏️ Edit Completed Billing</h3>
            <p class="text-xs text-slate-500 mt-0.5">${esc(b.bookingCode)} • ${esc(b.customerName)}</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitEditBilling(event, '${esc(b.id)}')" class="space-y-3 text-xs">
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block font-bold text-slate-700 mb-1">Service Charge (₹)</label>
              <input type="number" id="eb-service" min="0" step="1" value="${esc(svc)}" oninput="FixflyAdmin.updateEditBillingPreview()" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold">
            </div>
            <div>
              <label class="block font-bold text-slate-700 mb-1">Spare Parts (₹)</label>
              <input type="number" id="eb-spares" min="0" step="1" value="${esc(spares)}" oninput="FixflyAdmin.updateEditBillingPreview()" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 font-bold">
            </div>
          </div>
          <div id="eb-preview" class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between">
            <div>
              <div class="text-[10px] font-bold uppercase text-slate-500">Final Billing Amount</div>
              <div class="text-base font-extrabold text-brandNavy">${esc(formatInr(total))}</div>
            </div>
            <div class="text-right">
              <div class="text-[10px] font-bold uppercase text-emerald-700">Engineer 50% Share</div>
              <div class="text-base font-extrabold text-emerald-700">${esc(formatInr(share))}</div>
            </div>
          </div>
          <div class="flex gap-2 pt-1">
            <button type="button" onclick="FixflyAdmin.closeModal()" class="flex-1 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold">Cancel</button>
            <button type="submit" class="flex-1 py-2.5 rounded-xl bg-brandBlue text-white font-extrabold">Save Billing</button>
          </div>
        </form>
      </div>`);
  }

  function updateEditBillingPreview() {
    const svc = Math.max(0, Number(document.getElementById('eb-service')?.value || 0));
    const spares = Math.max(0, Number(document.getElementById('eb-spares')?.value || 0));
    const total = Math.round((svc + spares) * 100) / 100;
    const share = Math.round((total * 0.5) * 100) / 100;
    const box = document.getElementById('eb-preview');
    if (box) {
      box.innerHTML = `
        <div>
          <div class="text-[10px] font-bold uppercase text-slate-500">Final Billing Amount</div>
          <div class="text-base font-extrabold text-brandNavy">${esc(formatInr(total))}</div>
        </div>
        <div class="text-right">
          <div class="text-[10px] font-bold uppercase text-emerald-700">Engineer 50% Share</div>
          <div class="text-base font-extrabold text-emerald-700">${esc(formatInr(share))}</div>
        </div>`;
    }
  }

  async function submitEditBilling(event, bookingId) {
    event.preventDefault();
    const serviceCharge = Math.max(0, Number(document.getElementById('eb-service').value || 0));
    const sparePartsCharge = Math.max(0, Number(document.getElementById('eb-spares').value || 0));
    try {
      await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'update_billing',
          bookingId,
          serviceCharge,
          sparePartsCharge
        })
      });
      delete STATE.hydratedBookingsById[bookingId];
      closeModal();
      showToast('Billing updated & engineer 50% earning recalculated.');
      await switchOpsTab(STATE.currentTab === 'payments' ? 'payments' : 'tasks');
    } catch (e) { showToast(e.message, true); }
  }

  function openEditTaskModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    const baseCats = ['Laptop', 'Desktop PC', 'All-in-One PC', 'Gaming PC', 'MacBook', 'Printer', 'Other'];
    const curCat = String(b.deviceCategory || '').trim();
    const catOptions = (curCat && !baseCats.includes(curCat) ? [curCat].concat(baseCats) : baseCats)
      .map(cat => `<option value="${esc(cat)}" ${curCat === cat ? 'selected' : ''}>${esc(cat)}</option>`)
      .join('');
    const curPhone = String(b.customerPhone || b.customerPhoneE164 || '').trim();
    const hasInv = Boolean(b.invoiceId || b.invoice);

    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-[11px] font-extrabold text-brandNavy bg-slate-100 px-2 py-0.5 rounded-md">${esc(b.bookingCode || 'Task')}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeClass(b.status)}">${esc(b.status || 'New')}</span>
            </div>
            <h3 class="text-lg font-extrabold text-brandNavy font-heading mt-1">✏️ Edit Task Details</h3>
            <p class="text-[11px] text-slate-500">Update name, mobile, email, address, device, issue, or slot for any task.${hasInv ? ' Linked invoice details update automatically.' : ''}</p>
          </div>
          <button type="button" onclick="FixflyAdmin.openTaskDetailModal('${esc(b.id)}', true)" aria-label="Close" class="p-2 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold">✕</button>
        </div>

        <form id="et-form" onsubmit="FixflyAdmin.submitEditTask(event, '${esc(b.id)}')" novalidate class="space-y-3 text-xs">
          <div>
            <label for="et-name" class="block font-bold text-slate-700 mb-1">Customer Name *</label>
            <input type="text" id="et-name" required value="${esc(b.customerName || '')}" placeholder="Customer full name" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label for="et-phone" class="block font-bold text-slate-700 mb-1">Mobile / WhatsApp</label>
              <input type="tel" id="et-phone" value="${esc(curPhone)}" placeholder="e.g. 9876543210" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
            <div>
              <label for="et-email" class="block font-bold text-slate-700 mb-1">Email</label>
              <input type="email" id="et-email" value="${esc(b.customerEmail || '')}" placeholder="customer@example.com" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
          </div>

          <div>
            <label for="et-address" class="block font-bold text-slate-700 mb-1">Service Address</label>
            <textarea id="et-address" rows="2" placeholder="Flat / Building, Street, Area, Landmark" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">${esc(b.serviceAddress || '')}</textarea>
            <p class="text-[10px] text-slate-400 mt-0.5">If you change the address, the Location button automatically switches to the new address.</p>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label for="et-city" class="block font-bold text-slate-700 mb-1">City</label>
              <input type="text" id="et-city" value="${esc(b.city || '')}" placeholder="e.g. Mumbai" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
            <div>
              <label for="et-pincode" class="block font-bold text-slate-700 mb-1">Pincode</label>
              <input type="text" id="et-pincode" inputmode="numeric" maxlength="6" value="${esc(b.pincode || '')}" placeholder="6-digit pincode" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label for="et-device-category" class="block font-bold text-slate-700 mb-1">Device Category</label>
              <select id="et-device-category" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
                <option value="">Select Category</option>
                ${catOptions}
              </select>
            </div>
            <div>
              <label for="et-device-model" class="block font-bold text-slate-700 mb-1">Device Model</label>
              <input type="text" id="et-device-model" value="${esc(b.deviceModel || '')}" placeholder="e.g. HP Pavilion 15" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
          </div>

          <div>
            <label for="et-service-title" class="block font-bold text-slate-700 mb-1">Service Title</label>
            <input type="text" id="et-service-title" value="${esc(b.serviceTitle || '')}" placeholder="e.g. Laptop Repair at Home" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
          </div>

          <div>
            <label for="et-issue" class="block font-bold text-slate-700 mb-1">Issue / Problem Description</label>
            <textarea id="et-issue" rows="2" placeholder="Describe the issue..." class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">${esc(b.issueSummary || '')}</textarea>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label for="et-date" class="block font-bold text-slate-700 mb-1">Preferred Date</label>
              <input type="date" id="et-date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(String(b.preferredDate || '')) ? b.preferredDate : '')}" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
            <div>
              <label for="et-time" class="block font-bold text-slate-700 mb-1">Preferred Time Slot</label>
              <input type="text" id="et-time" value="${esc(b.preferredTime || '')}" placeholder="e.g. 2:00 PM - 4:00 PM" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">
            </div>
          </div>

          <div>
            <label for="et-admin-note" class="block font-bold text-slate-700 mb-1">Engineer / Admin Note</label>
            <textarea id="et-admin-note" rows="2" placeholder="Optional note for engineer..." class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-xl px-3.5 py-2.5 text-slate-800 focus:outline-none">${esc(b.adminAssignmentNote || '')}</textarea>
          </div>

          <div id="et-error" class="hidden p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold"></div>

          <div class="flex gap-2 pt-1">
            <button type="button" onclick="FixflyAdmin.openTaskDetailModal('${esc(b.id)}', true)" class="flex-1 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer">Cancel</button>
            <button type="submit" id="et-submit-btn" class="flex-1 py-3 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white font-extrabold shadow-md cursor-pointer transition">Save Changes</button>
          </div>
        </form>
      </div>`);
  }

  async function submitEditTask(event, bookingId) {
    event.preventDefault();
    const errEl = document.getElementById('et-error');
    const btn = document.getElementById('et-submit-btn');
    const showErr = (msg) => {
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Save Changes';
      }
    };
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

    const customerName = String((document.getElementById('et-name') || {}).value || '').trim();
    const customerPhone = String((document.getElementById('et-phone') || {}).value || '').trim();
    const customerEmail = String((document.getElementById('et-email') || {}).value || '').trim();
    const serviceAddress = String((document.getElementById('et-address') || {}).value || '').replace(/[\r\n]+/g, ' ').trim();
    const city = String((document.getElementById('et-city') || {}).value || '').trim();
    const pincode = String((document.getElementById('et-pincode') || {}).value || '').replace(/\D/g, '');
    const deviceCategory = String((document.getElementById('et-device-category') || {}).value || '').trim();
    const deviceModel = String((document.getElementById('et-device-model') || {}).value || '').trim();
    const serviceTitle = String((document.getElementById('et-service-title') || {}).value || '').trim();
    const issueSummary = String((document.getElementById('et-issue') || {}).value || '').trim();
    const preferredDate = String((document.getElementById('et-date') || {}).value || '').trim();
    const preferredTime = String((document.getElementById('et-time') || {}).value || '').trim();
    const adminAssignmentNote = String((document.getElementById('et-admin-note') || {}).value || '').trim();

    if (!customerName) return showErr('Customer name is required.');
    if (pincode && pincode.length !== 6) return showErr('Pincode must be 6 digits.');

    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'edit_booking',
          bookingId,
          customerName,
          customerPhone,
          customerEmail,
          serviceAddress,
          city,
          pincode,
          deviceCategory,
          deviceModel,
          serviceTitle,
          issueSummary,
          preferredDate,
          preferredTime,
          adminAssignmentNote
        })
      });
      if (res && res.booking) {
        STATE.hydratedBookingsById[bookingId] = res.booking;
        applyLocalBookingMutation({ upsertBooking: res.booking });
        showToast(res.booking.invoiceId ? 'Task details updated & invoice synced ✓' : 'Task details updated ✓');
        openTaskDetailModal(bookingId, true);
      } else {
        delete STATE.hydratedBookingsById[bookingId];
        showToast('Task details updated ✓');
        closeModal();
      }
    } catch (e) {
      showErr((e && e.message) ? e.message : 'Could not update task details.');
    }
  }

  // ==================== 2. CUSTOMERS TAB ====================
  function renderCustomersTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h1 class="text-xl font-extrabold text-brandNavy font-heading">Customers (${STATE.customers.length})</h1>
          <input type="search" value="${esc(STATE.searchQuery)}" placeholder="Search customer name, WhatsApp, email..." oninput="FixflyAdmin.handleSearchInput(this.value, 'customers')" class="text-xs bg-white border border-slate-200 rounded-2xl px-4 py-2.5 w-full sm:w-64">
        </div>
        ${STATE.customers.length === 0
          ? '<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500">No customers yet.</div>'
          : `<div class="space-y-3">${STATE.customers.map(c => `
              <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 space-y-2">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div class="text-base font-extrabold text-brandNavy">${esc(c.name)}</div>
                    <div class="text-xs text-slate-600">${esc(c.phoneDisplay || 'No WhatsApp')} ${c.email ? '• ' + esc(c.email) : ''}</div>
                    ${c.address ? `<div class="text-[11px] text-slate-500 mt-0.5">${esc(c.address)}</div>` : ''}
                  </div>
                  <div class="text-left sm:text-right text-xs space-y-1">
                    <div>Tasks: <strong>${esc(c.bookingCount)}</strong></div>
                    <div>Billed: <strong>${esc(formatInr(c.totalBilled))}</strong> • Paid: <strong class="text-emerald-700">${esc(formatInr(c.totalPaid))}</strong></div>
                    <div class="pt-1">
                      <button type="button" onclick="FixflyAdmin.openPermanentDeleteModal('customer', '${esc(c.id)}', '${esc(c.name || 'Customer')}', '${esc((c.phoneDisplay || c.email || '') + ' (' + (c.bookingCount || 0) + ' tasks)')}')" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer">
                        <span>🗑 Delete User</span>
                      </button>
                    </div>
                  </div>
                </div>
                ${(c.bookings || []).length > 0 ? `
                  <div class="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                    ${c.bookings.map(b => `
                      <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-200">
                        <strong class="font-mono">${esc(b.bookingCode)}</strong>
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeClass(b.status)}">${esc(b.status)}</span>
                      </span>`).join('')}
                  </div>` : ''}
              </div>`).join('')}</div>`}
      </div>`;
  }

  // ==================== 2B. DEDICATED PAYMENT & PROFIT PAGE ====================
  const MONTH_OPTIONS = [
    { v: '1', label: 'January' },
    { v: '2', label: 'February' },
    { v: '3', label: 'March' },
    { v: '4', label: 'April' },
    { v: '5', label: 'May' },
    { v: '6', label: 'June' },
    { v: '7', label: 'July' },
    { v: '8', label: 'August' },
    { v: '9', label: 'September' },
    { v: '10', label: 'October' },
    { v: '11', label: 'November' },
    { v: '12', label: 'December' }
  ];

  function setPaymentSubTab(sub) {
    STATE.paymentSubTab = sub === 'profit' ? 'profit' : 'earning';
    renderPaymentPage();
  }

  function setPaymentFilter(field, val) {
    STATE.paymentFilters[field] = String(val || '').trim();
    renderPaymentPage();
  }

  function resetPaymentFilters() {
    STATE.paymentFilters = { engineer: '', month: '', year: '' };
    renderPaymentPage();
  }

  function renderPaymentPage() {
    const el = document.getElementById('ops-admin-content');
    if (!el) return;

    const allTasks = Array.isArray(STATE.paymentCompletedTasks) ? STATE.paymentCompletedTasks : [];
    const fEng = STATE.paymentFilters.engineer || '';
    const fMonth = STATE.paymentFilters.month || '';
    const fYear = STATE.paymentFilters.year || '';
    const hasFilter = Boolean(fEng || fMonth || fYear);

    const filtered = allTasks.filter(t => {
      if (fEng && String(t.engineerName || '').toLowerCase() !== fEng.toLowerCase()) return false;
      if (fMonth && String(t.completedMonth || '') !== fMonth) return false;
      if (fYear && String(t.completedYear || '') !== fYear) return false;
      return true;
    });

    const filteredEarning = Math.round(filtered.reduce((s, t) => s + Number(t.billAmount || 0), 0) * 100) / 100;
    const filteredExpense = Math.round(filtered.reduce((s, t) => s + Number(t.expenseAmount || 0), 0) * 100) / 100;
    const filteredProfit = Math.round((filteredEarning - filteredExpense) * 100) / 100;

    const engOptionsList = Array.from(new Set([
      ...(STATE.paymentAvailableEngineers || []),
      ...allTasks.map(t => t.engineerName).filter(Boolean)
    ])).sort((a, b) => a.localeCompare(b));

    const yearOptionsList = Array.from(new Set([
      ...(STATE.paymentAvailableYears || []),
      ...allTasks.map(t => t.completedYear).filter(Boolean)
    ])).sort((a, b) => Number(b) - Number(a));

    const isProfitMode = STATE.paymentSubTab === 'profit';

    const cardsHtml = filtered.map(t => {
      const deviceText = formatDeviceDisplay(t);
      const profitPositive = Number(t.netProfit || 0) >= 0;
      const expNum = Math.max(0, Number(t.expenseAmount || 0) || 0);
      return `
        <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-[11px] font-extrabold text-brandNavy bg-slate-100 px-2.5 py-0.5 rounded-lg">${esc(t.bookingCode || 'TASK')}</span>
              ${t.invoiceNumber ? `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">${esc(t.invoiceNumber)}</span>` : ''}
              <span class="text-[10px] font-bold text-brandBlue bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-lg">👨‍🔧 ${esc(t.engineerName || 'Unassigned')}</span>
            </div>
            <span class="text-[11px] font-semibold text-slate-400">${esc(formatDate(t.completedAt))}</span>
          </div>

          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm sm:text-base font-extrabold text-brandNavy font-heading truncate">${esc(t.customerName)}</div>
              <div class="text-xs text-slate-500 mt-0.5">💻 ${esc(deviceText)}${t.customerPhone ? ' • 📱 ' + esc(t.customerPhone) : ''}</div>
            </div>
            <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 flex-shrink-0">✓ Completed &amp; Billed</span>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <div class="rounded-2xl p-2.5 sm:p-3 border ${!isProfitMode ? 'bg-blue-50/80 border-brandBlue/40' : 'bg-slate-50 border-slate-200/80'}">
              <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Bill Amount</div>
              <div class="text-sm sm:text-base font-extrabold text-brandNavy font-heading mt-0.5">${esc(formatInr(t.billAmount))}</div>
            </div>
            <div class="rounded-2xl p-2.5 sm:p-3 border bg-amber-50/75 border-amber-300/90 focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-200 transition">
              <div class="flex items-center justify-between gap-1">
                <label for="pay-inline-exp-${esc(t.id)}" class="text-[10px] font-bold uppercase tracking-wider text-amber-800 cursor-pointer">Expense</label>
                <span id="pay-inline-exp-status-${esc(t.id)}" class="text-[9px] font-extrabold text-amber-600 leading-none"></span>
              </div>
              <div class="flex items-center gap-0.5 mt-0.5">
                <span class="text-sm sm:text-base font-extrabold text-amber-800 font-heading select-none">₹</span>
                <input
                  type="number"
                  id="pay-inline-exp-${esc(t.id)}"
                  inputmode="decimal"
                  min="0"
                  step="any"
                  value="${esc(expNum)}"
                  data-saved-val="${esc(expNum)}"
                  placeholder="0"
                  aria-label="Expense amount for ${esc(t.bookingCode || 'task')}"
                  onfocus="this.select()"
                  oninput="FixflyAdmin.handleInlineExpenseInput('${esc(t.id)}', this.value)"
                  onblur="FixflyAdmin.saveInlineTaskExpense('${esc(t.id)}')"
                  onkeydown="if (event.key === 'Enter') { event.preventDefault(); this.blur(); }"
                  class="w-full min-w-0 bg-transparent text-sm sm:text-base font-extrabold text-amber-900 font-heading focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                >
              </div>
            </div>
            <div id="pay-card-profit-box-${esc(t.id)}" class="rounded-2xl p-2.5 sm:p-3 border ${isProfitMode ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-200' : (profitPositive ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50 border-rose-200')}">
              <div id="pay-card-profit-lbl-${esc(t.id)}" class="text-[10px] font-bold uppercase tracking-wider ${profitPositive ? 'text-emerald-700' : 'text-rose-700'}">Net Profit</div>
              <div id="pay-card-profit-val-${esc(t.id)}" class="text-sm sm:text-base font-extrabold font-heading mt-0.5 ${profitPositive ? 'text-emerald-700' : 'text-rose-700'}">${esc(formatInr(t.netProfit))}</div>
            </div>
          </div>

          ${t.expenseNote ? `<div class="text-[11px] text-amber-900 bg-amber-50/60 border border-amber-200/70 rounded-xl px-3 py-1.5"><strong>Expense Note:</strong> ${esc(t.expenseNote)}</div>` : ''}

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div class="flex items-center gap-1.5">
              ${t.pdfUrl ? `<a href="${esc(resolveApiUrl(t.pdfUrl))}" target="_blank" rel="noopener" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy text-xs font-bold transition">📄 Invoice</a>` : ''}
              <button type="button" onclick="FixflyAdmin.openPermanentDeleteModal('booking', '${esc(t.id)}', '${esc(t.bookingCode || 'Task')}', '${esc(t.customerName + ' • ' + formatInr(t.billAmount))}')" title="Delete Task Permanently" aria-label="Delete Task Permanently" class="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-bold transition cursor-pointer">🗑</button>
            </div>
            <span class="text-[10px] font-semibold text-slate-400">Tap Expense box to edit • Auto-saves</span>
          </div>
        </div>`;
    }).join('');

    el.innerHTML = `
      <div class="space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 class="text-xl font-extrabold text-brandNavy font-heading">Payment &amp; Profit</h1>
            <p class="text-xs text-slate-500">Auto-synced from all completed bookings • Type expense directly inside any task card to update Net Profit</p>
          </div>
          <button type="button" onclick="FixflyAdmin.switchOpsTab('payment')" class="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-brandNavy transition cursor-pointer">↻ Refresh</button>
        </div>

        <!-- TOP 2 PAYMENT TAB BUTTONS: TOTAL EARNING & TOTAL PROFIT -->
        <div id="payment-summary-tabs" class="grid grid-cols-2 gap-2.5 sm:gap-3">
          <button type="button" id="payment-tab-earning" onclick="FixflyAdmin.setPaymentSubTab('earning')" class="text-left rounded-3xl p-3.5 sm:p-5 border-2 transition active:scale-[0.985] cursor-pointer ${!isProfitMode ? 'bg-gradient-to-br from-brandNavy to-[#16365E] text-white border-brandBlue shadow-lg shadow-blue-900/15' : 'bg-white text-brandNavy border-slate-200 hover:border-brandBlue/50'}">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] sm:text-xs font-extrabold uppercase tracking-wider ${!isProfitMode ? 'text-sky-300' : 'text-brandBlue'}">Total Earning</span>
              <span class="w-8 h-8 rounded-xl ${!isProfitMode ? 'bg-white/15 text-white' : 'bg-blue-50 text-brandBlue'} inline-flex items-center justify-center text-sm flex-shrink-0">💰</span>
            </div>
            <div id="payment-total-earning-val" class="text-xl sm:text-2xl font-extrabold font-heading mt-1.5 leading-tight">${esc(formatInr(filteredEarning))}</div>
            <div class="text-[11px] font-semibold mt-1 ${!isProfitMode ? 'text-slate-200' : 'text-slate-500'}">${filtered.length} Completed ${filtered.length === 1 ? 'Task' : 'Tasks'}${hasFilter ? ' (Filtered)' : ' Billed'}</div>
          </button>

          <button type="button" id="payment-tab-profit" onclick="FixflyAdmin.setPaymentSubTab('profit')" class="text-left rounded-3xl p-3.5 sm:p-5 border-2 transition active:scale-[0.985] cursor-pointer ${isProfitMode ? 'bg-gradient-to-br from-emerald-600 to-teal-700 text-white border-emerald-400 shadow-lg shadow-emerald-900/15' : 'bg-white text-brandNavy border-slate-200 hover:border-emerald-400'}">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] sm:text-xs font-extrabold uppercase tracking-wider ${isProfitMode ? 'text-emerald-100' : 'text-emerald-700'}">Total Profit</span>
              <span class="w-8 h-8 rounded-xl ${isProfitMode ? 'bg-white/15 text-white' : 'bg-emerald-50 text-emerald-700'} inline-flex items-center justify-center text-sm flex-shrink-0">📈</span>
            </div>
            <div id="payment-total-profit-val" class="text-xl sm:text-2xl font-extrabold font-heading mt-1.5 leading-tight ${!isProfitMode && filteredProfit < 0 ? 'text-rose-600' : ''}">${esc(formatInr(filteredProfit))}</div>
            <div id="payment-total-expense-sub" class="text-[11px] font-semibold mt-1 ${isProfitMode ? 'text-emerald-50' : 'text-slate-500'}">After ${esc(formatInr(filteredExpense))} Expense</div>
          </button>
        </div>

        <!-- FILTERS: ENGINEER NAME + MONTH + YEAR -->
        <div class="bg-white rounded-2xl p-3 sm:p-3.5 border border-slate-200 space-y-2">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label for="pay-filter-engineer" class="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">Engineer</label>
              <select id="pay-filter-engineer" onchange="FixflyAdmin.setPaymentFilter('engineer', this.value)" class="w-full text-xs font-bold bg-slate-50 border border-slate-200 focus:border-brandBlue rounded-xl px-3 py-2.5 text-brandNavy focus:outline-none">
                <option value="">All Engineers</option>
                ${engOptionsList.map(name => `<option value="${esc(name)}" ${fEng.toLowerCase() === name.toLowerCase() ? 'selected' : ''}>${esc(name)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label for="pay-filter-month" class="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">Month</label>
              <select id="pay-filter-month" onchange="FixflyAdmin.setPaymentFilter('month', this.value)" class="w-full text-xs font-bold bg-slate-50 border border-slate-200 focus:border-brandBlue rounded-xl px-3 py-2.5 text-brandNavy focus:outline-none">
                <option value="">All Months</option>
                ${MONTH_OPTIONS.map(m => `<option value="${m.v}" ${fMonth === m.v ? 'selected' : ''}>${m.label}</option>`).join('')}
              </select>
            </div>
            <div>
              <label for="pay-filter-year" class="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">Year</label>
              <select id="pay-filter-year" onchange="FixflyAdmin.setPaymentFilter('year', this.value)" class="w-full text-xs font-bold bg-slate-50 border border-slate-200 focus:border-brandBlue rounded-xl px-3 py-2.5 text-brandNavy focus:outline-none">
                <option value="">All Years</option>
                ${yearOptionsList.map(yr => `<option value="${esc(yr)}" ${fYear === String(yr) ? 'selected' : ''}>${esc(yr)}</option>`).join('')}
              </select>
            </div>
          </div>
          ${hasFilter ? `
            <div class="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
              <span class="font-semibold text-slate-500">Showing <strong>${filtered.length}</strong> of ${allTasks.length} completed tasks</span>
              <button type="button" onclick="FixflyAdmin.resetPaymentFilters()" class="font-extrabold text-brandBlue hover:underline cursor-pointer">Reset Filters</button>
            </div>` : ''}
        </div>

        <!-- COMPLETED BOOKINGS LIST -->
        ${filtered.length === 0
          ? `<div class="bg-white rounded-3xl p-8 text-center border border-slate-200 space-y-2">
               <div class="text-2xl">💼</div>
               <div class="text-sm font-extrabold text-brandNavy">${allTasks.length === 0 ? 'No completed tasks yet' : 'No completed tasks match selected filters'}</div>
               <div class="text-xs text-slate-500">${allTasks.length === 0 ? 'Whenever you mark a task as Complete, its invoice billing amount automatically appears here.' : 'Try selecting another Engineer, Month, or Year.'}</div>
             </div>`
          : `<div class="grid grid-cols-1 lg:grid-cols-2 gap-3">${cardsHtml}</div>`}
      </div>`;
  }

  const INLINE_EXPENSE_TIMERS = {};

  function syncPaymentTotalsAndHeader() {
    const allTasks = Array.isArray(STATE.paymentCompletedTasks) ? STATE.paymentCompletedTasks : [];
    const totalEarning = Math.round(allTasks.reduce((s, t) => s + Number(t.billAmount || 0), 0) * 100) / 100;
    const totalExpense = Math.round(allTasks.reduce((s, t) => s + Math.max(0, Number(t.expenseAmount || 0) || 0), 0) * 100) / 100;
    const totalProfit = Math.round((totalEarning - totalExpense) * 100) / 100;

    STATE.totalExpense = totalExpense;
    updateHeaderEarningBadge(totalEarning, totalProfit);

    // Also keep localStorage cached tasks bundle net profit synced
    try {
      const raw = localStorage.getItem(TASKS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          parsed.totalEarning = totalEarning;
          parsed.totalProfit = totalProfit;
          localStorage.setItem(TASKS_CACHE_KEY, JSON.stringify(parsed));
        }
      }
    } catch (e) {}

    // Recompute filtered summary card values live
    const fEng = String(STATE.paymentFilterEngineer || '').trim();
    const fMonth = String(STATE.paymentFilterMonth || '').trim();
    const fYear = String(STATE.paymentFilterYear || '').trim();
    const filtered = allTasks.filter(t => {
      if (fEng && String(t.engineerName || '').toLowerCase() !== fEng.toLowerCase()) return false;
      if (fMonth && String(t.completedMonth || '') !== fMonth) return false;
      if (fYear && String(t.completedYear || '') !== fYear) return false;
      return true;
    });
    const filteredEarning = Math.round(filtered.reduce((s, t) => s + Number(t.billAmount || 0), 0) * 100) / 100;
    const filteredExpense = Math.round(filtered.reduce((s, t) => s + Math.max(0, Number(t.expenseAmount || 0) || 0), 0) * 100) / 100;
    const filteredProfit = Math.round((filteredEarning - filteredExpense) * 100) / 100;

    const profitValEl = document.getElementById('payment-total-profit-val');
    if (profitValEl) {
      profitValEl.textContent = formatInr(filteredProfit);
      const isProfitMode = STATE.paymentSubTab === 'profit';
      profitValEl.classList.toggle('text-rose-600', !isProfitMode && filteredProfit < 0);
    }
    const expSubEl = document.getElementById('payment-total-expense-sub');
    if (expSubEl) {
      expSubEl.textContent = 'After ' + formatInr(filteredExpense) + ' Expense';
    }
  }

  function updateInlineCardProfitDom(task) {
    if (!task || !task.id) return;
    const net = Math.round((Number(task.billAmount || 0) - Math.max(0, Number(task.expenseAmount || 0) || 0)) * 100) / 100;
    task.netProfit = net;
    const pos = net >= 0;
    const isProfitMode = STATE.paymentSubTab === 'profit';
    const box = document.getElementById('pay-card-profit-box-' + task.id);
    const lbl = document.getElementById('pay-card-profit-lbl-' + task.id);
    const val = document.getElementById('pay-card-profit-val-' + task.id);
    if (val) {
      val.textContent = formatInr(net);
      val.className = 'text-sm sm:text-base font-extrabold font-heading mt-0.5 ' + (pos ? 'text-emerald-700' : 'text-rose-700');
    }
    if (lbl) {
      lbl.className = 'text-[10px] font-bold uppercase tracking-wider ' + (pos ? 'text-emerald-700' : 'text-rose-700');
    }
    if (box) {
      box.className = 'rounded-2xl p-2.5 sm:p-3 border ' + (
        isProfitMode
          ? (pos ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-200' : 'bg-rose-50 border-rose-400 ring-1 ring-rose-200')
          : (pos ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50 border-rose-200')
      );
    }
  }

  function handleInlineExpenseInput(bookingId, rawValue) {
    const task = (STATE.paymentCompletedTasks || []).find(t => t.id === bookingId);
    if (!task) return;
    const parsed = Math.max(0, Math.round((Number(rawValue) || 0) * 100) / 100);
    task.expenseAmount = parsed;
    updateInlineCardProfitDom(task);
    syncPaymentTotalsAndHeader();

    const st = document.getElementById('pay-inline-exp-status-' + bookingId);
    if (st) {
      st.textContent = 'Unsaved';
      st.className = 'text-[9px] font-extrabold text-amber-600 leading-none';
    }

    if (INLINE_EXPENSE_TIMERS[bookingId]) {
      clearTimeout(INLINE_EXPENSE_TIMERS[bookingId]);
    }
    INLINE_EXPENSE_TIMERS[bookingId] = setTimeout(() => {
      delete INLINE_EXPENSE_TIMERS[bookingId];
      saveInlineTaskExpense(bookingId);
    }, 900);
  }

  async function saveInlineTaskExpense(bookingId) {
    if (INLINE_EXPENSE_TIMERS[bookingId]) {
      clearTimeout(INLINE_EXPENSE_TIMERS[bookingId]);
      delete INLINE_EXPENSE_TIMERS[bookingId];
    }
    const task = (STATE.paymentCompletedTasks || []).find(t => t.id === bookingId);
    const inp = document.getElementById('pay-inline-exp-' + bookingId);
    const st = document.getElementById('pay-inline-exp-status-' + bookingId);
    if (!task || !inp) return;

    const expVal = Math.max(0, Math.round((Number(inp.value) || 0) * 100) / 100);
    const prevSaved = Math.max(0, Math.round((Number(inp.dataset.savedVal) || 0) * 100) / 100);

    // Normalize blank input to 0 visually on blur
    if (String(inp.value).trim() === '') {
      inp.value = '0';
    }

    task.expenseAmount = expVal;
    updateInlineCardProfitDom(task);
    syncPaymentTotalsAndHeader();

    if (expVal === prevSaved) {
      if (st && st.textContent === 'Unsaved') st.textContent = '';
      return;
    }

    if (st) {
      st.textContent = 'Saving...';
      st.className = 'text-[9px] font-extrabold text-brandBlue leading-none';
    }

    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_task_expense',
          bookingId: task.id,
          expenseAmount: expVal,
          expenseNote: task.expenseNote || ''
        })
      });
      const confirmedExp = Math.max(0, Number(res.expenseAmount != null ? res.expenseAmount : expVal) || 0);
      task.expenseAmount = confirmedExp;
      task.netProfit = Number(res.netProfit != null ? res.netProfit : Math.round((Number(task.billAmount || 0) - confirmedExp) * 100) / 100);
      inp.dataset.savedVal = String(confirmedExp);
      updateInlineCardProfitDom(task);
      syncPaymentTotalsAndHeader();

      if (st) {
        st.textContent = '✓ Saved';
        st.className = 'text-[9px] font-extrabold text-emerald-600 leading-none';
        setTimeout(() => {
          const cur = document.getElementById('pay-inline-exp-status-' + bookingId);
          if (cur && cur.textContent === '✓ Saved') cur.textContent = '';
        }, 2000);
      }
    } catch (e) {
      task.expenseAmount = prevSaved;
      inp.value = String(prevSaved);
      updateInlineCardProfitDom(task);
      syncPaymentTotalsAndHeader();
      if (st) {
        st.textContent = 'Error';
        st.className = 'text-[9px] font-extrabold text-rose-600 leading-none';
      }
      showToast(e.message || 'Failed to save expense', true);
    }
  }

  function openTaskExpenseModal(bookingId) {
    const task = (STATE.paymentCompletedTasks || []).find(t => t.id === bookingId);
    if (!task) return;
    STATE.modalExpenseTask = task;

    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading">Task Expense &amp; Net Profit</h3>
            <p class="text-xs text-slate-500 mt-0.5">${esc(task.bookingCode)} • ${esc(task.customerName)} (${esc(task.engineerName)})</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold">✕</button>
        </div>

        <form onsubmit="FixflyAdmin.submitTaskExpense(event)" class="space-y-3 text-xs">
          <div class="bg-blue-50/70 border border-blue-200 rounded-2xl p-3 flex items-center justify-between">
            <span class="font-bold text-slate-600">Total Bill Amount</span>
            <span class="text-base font-extrabold text-brandNavy font-heading">${esc(formatInr(task.billAmount))}</span>
          </div>

          <div>
            <label for="exp-amount" class="block font-bold text-slate-700 mb-1">Total Expense (₹) *</label>
            <input type="number" id="exp-amount" min="0" step="0.01" required value="${esc(task.expenseAmount || 0)}" oninput="FixflyAdmin.updateExpenseLivePreview()" placeholder="Enter spare cost, technician payout, travel..." class="w-full bg-slate-50 border border-slate-300 focus:border-brandBlue rounded-xl px-3.5 py-2.5 text-sm font-extrabold text-brandNavy focus:outline-none">
          </div>

          <div>
            <label for="exp-note" class="block font-bold text-slate-700 mb-1">Expense Note (Optional)</label>
            <input type="text" id="exp-note" value="${esc(task.expenseNote || '')}" placeholder="e.g. SSD cost ₹1200 + Engineer travel ₹200" class="w-full bg-slate-50 border border-slate-300 focus:border-brandBlue rounded-xl px-3.5 py-2.5 text-xs text-slate-800 focus:outline-none">
          </div>

          <div id="exp-live-profit-box" class="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center justify-between">
            <span class="font-bold text-emerald-800">Net Profit (Bill − Expense)</span>
            <span id="exp-live-profit-val" class="text-base font-extrabold text-emerald-700 font-heading">${esc(formatInr(task.netProfit))}</span>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-1">
            <button type="button" onclick="FixflyAdmin.closeModal()" class="py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold cursor-pointer">Cancel</button>
            <button type="submit" id="exp-submit-btn" class="py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold shadow-md cursor-pointer">Save Expense</button>
          </div>
        </form>
      </div>`);
  }

  function updateExpenseLivePreview() {
    const task = STATE.modalExpenseTask;
    if (!task) return;
    const inp = document.getElementById('exp-amount');
    const valEl = document.getElementById('exp-live-profit-val');
    const box = document.getElementById('exp-live-profit-box');
    const exp = Math.max(0, Number((inp && inp.value) || 0) || 0);
    const net = Math.round((Number(task.billAmount || 0) - exp) * 100) / 100;
    if (valEl) {
      valEl.textContent = formatInr(net);
      valEl.className = 'text-base font-extrabold font-heading ' + (net >= 0 ? 'text-emerald-700' : 'text-rose-700');
    }
    if (box) {
      box.className = 'rounded-2xl p-3 flex items-center justify-between border ' + (net >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200');
    }
  }

  async function submitTaskExpense(event) {
    event.preventDefault();
    const task = STATE.modalExpenseTask;
    if (!task) return;
    const btn = document.getElementById('exp-submit-btn');
    const expVal = Math.max(0, Number((document.getElementById('exp-amount') || {}).value || 0));
    const noteVal = String((document.getElementById('exp-note') || {}).value || '').trim();
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_task_expense',
          bookingId: task.id,
          expenseAmount: expVal,
          expenseNote: noteVal
        })
      });
      closeModal();
      showToast('Expense saved! Net Profit: ' + formatInr(res.netProfit));
      await switchOpsTab('payment');
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Save Expense'; }
      showToast(e.message || 'Failed to save expense', true);
    }
  }

  // ==================== 3. BILLING TAB (INVOICES + PAYMENTS) ====================
  function setBillingSubTab(sub) {
    STATE.billingSubTab = sub;
    renderBillingTab();
  }

  function renderBillingTab() {
    const el = document.getElementById('ops-admin-content');
    const isInv = STATE.billingSubTab !== 'payments';

    el.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="text-xl font-extrabold text-brandNavy font-heading">Billing &amp; Invoices</h1>
          <div class="flex bg-white p-1 rounded-2xl border border-slate-200 text-xs font-bold">
            <button type="button" onclick="FixflyAdmin.setBillingSubTab('invoices')" class="px-4 py-2 rounded-xl transition ${isInv ? 'bg-brandBlue text-white shadow-xs' : 'text-slate-600'}">Invoices (${STATE.invoices.length})</button>
            <button type="button" onclick="FixflyAdmin.setBillingSubTab('payments')" class="px-4 py-2 rounded-xl transition ${!isInv ? 'bg-brandBlue text-white shadow-xs' : 'text-slate-600'}">Payments (${STATE.payments.length})</button>
          </div>
        </div>

        ${isInv ? `
          ${STATE.invoices.length === 0
            ? '<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500">No invoices yet. Complete a pending task to generate a Standard Service Invoice PDF.</div>'
            : `<div class="space-y-3">${STATE.invoices.map(inv => `
                <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div class="space-y-1">
                    <div class="flex items-center gap-2">
                      <span class="font-mono font-extrabold text-brandNavy">${esc(inv.invoiceNumber)}</span>
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(inv.paymentStatus)}">${esc(inv.paymentStatus)}</span>
                    </div>
                    <div class="font-bold text-slate-800">${esc(inv.customerName)} <span class="font-mono text-slate-400">(${esc(inv.bookingCode)})</span></div>
                    <div class="text-slate-600">Total: <strong>${esc(formatInr(inv.grandTotal))}</strong> • Paid: <strong class="text-emerald-700">${esc(formatInr(inv.amountPaid))}</strong> • Balance: <strong class="${Number(inv.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-slate-600'}">${esc(formatInr(inv.balanceDue))}</strong></div>
                  </div>
                  <div class="flex gap-2">
                    <a href="${esc(inv.pdfUrl)}" target="_blank" rel="noopener" class="px-4 py-2.5 rounded-xl bg-brandNavy text-white font-bold">📄 PDF</a>
                    <button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(inv.id)}', '${esc(inv.invoiceNumber)}', ${Number(inv.balanceDue || 0)})" class="px-4 py-2.5 rounded-xl bg-blue-50 text-brandBlue border border-blue-200 font-bold">💳 Pay</button>
                  </div>
                </div>`).join('')}</div>`}
        ` : `
          <div class="space-y-4">
            ${STATE.outstandingInvoices.length > 0 ? `
              <div class="bg-white rounded-3xl p-4 sm:p-5 border border-amber-200 space-y-2.5">
                <div class="text-sm font-extrabold text-amber-900">Outstanding Balances (${STATE.outstandingInvoices.length})</div>
                ${STATE.outstandingInvoices.map(inv => `
                  <div class="p-3 rounded-2xl bg-amber-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div class="font-bold text-brandNavy">${esc(inv.invoiceNumber)} • ${esc(inv.customerName)}</div>
                      <div class="text-slate-600">Balance Due: <strong class="text-rose-700">${esc(formatInr(inv.balanceDue))}</strong></div>
                    </div>
                    <button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(inv.id)}', '${esc(inv.invoiceNumber)}', ${Number(inv.balanceDue || 0)})" class="px-3.5 py-2 rounded-xl bg-brandBlue text-white font-bold">Record Payment</button>
                  </div>`).join('')}
              </div>` : ''}

            <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 space-y-2.5">
              <div class="text-sm font-extrabold text-brandNavy">Payment Ledger (${STATE.payments.length})</div>
              ${STATE.payments.length === 0
                ? '<div class="text-xs text-slate-500 py-3">No payments logged yet.</div>'
                : `<div class="divide-y divide-slate-100 text-xs">${STATE.payments.map(p => `
                    <div class="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div class="font-bold text-brandNavy">${esc(p.customerName)} <span class="font-mono text-slate-400">(${esc(p.invoiceNumber || p.bookingCode)})</span></div>
                        <div class="text-[11px] text-slate-500">${esc(formatDate(p.paidAt || p.createdAt))} • ${esc(p.method)} ${p.referenceNo ? '• ' + esc(p.referenceNo) : ''}</div>
                      </div>
                      <div class="flex items-center gap-2.5">
                        <div class="text-right">
                          <div class="font-extrabold text-emerald-700">${esc(formatInr(p.amount))}</div>
                          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(p.status)}">${esc(p.status)}</span>
                        </div>
                        <button type="button" onclick="FixflyAdmin.openPermanentDeleteModal('payment', '${esc(p.id)}', '${esc(formatInr(p.amount) + ' Payment')}', '${esc((p.customerName || 'Customer') + ' • ' + (p.invoiceNumber || p.bookingCode || ''))}')" title="Delete Payment Permanently" aria-label="Delete Payment Permanently" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition cursor-pointer">🗑</button>
                      </div>
                    </div>`).join('')}</div>`}
            </div>
          </div>`}
      </div>`;
  }

  // ==================== 4. QUICK DIRECT COMPLETE / DIRECT RESCHEDULE (NO PRE-BOOKING NEEDED) ====================
  function setQuickDirectMode(mode) {
    STATE.quickMode = mode === 'reschedule' ? 'reschedule' : 'complete';
    STATE.quickIdemKey = 'qd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    // Preserve typed customer fields while toggling mode
    const draft = {
      name: ((document.getElementById('qd-name') || {}).value || ''),
      phone: ((document.getElementById('qd-phone') || {}).value || ''),
      email: ((document.getElementById('qd-email') || {}).value || ''),
      address: ((document.getElementById('qd-address') || {}).value || ''),
      model: ((document.getElementById('qd-model') || {}).value || ''),
      issue: ((document.getElementById('qd-issue') || {}).value || ''),
      engineerId: ((document.getElementById('qd-engineer') || {}).value || '')
    };
    renderQuickDirectTab(draft);
  }

  function selectQuickDevice(device) {
    STATE.quickDeviceType = device || 'Laptop';
    document.querySelectorAll('.qd-device-chip').forEach(btn => {
      const active = btn.getAttribute('data-device') === STATE.quickDeviceType;
      btn.className = 'qd-device-chip px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ' +
        (active ? 'bg-brandNavy text-white border-brandNavy shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300');
    });
  }

  function renderQuickSparesList() {
    const container = document.getElementById('qd-spares-list');
    if (!container) return;
    if (!STATE.quickSpares.length) {
      container.innerHTML = '<div class="text-[11px] text-slate-400 py-1">No spare parts added yet. Tap <strong>+ Add Spare</strong> if any part was replaced.</div>';
      updateQuickLiveSummary();
      return;
    }
    container.innerHTML = STATE.quickSpares.map((row, idx) => {
      const unitVal = row.unitPrice !== undefined ? row.unitPrice : (row.unitCost !== undefined ? row.unitCost : '');
      const qtyVal = row.quantity !== undefined && row.quantity !== '' ? row.quantity : 1;
      const wCode = row.warrantyCode || 'none';
      return `
      <div class="grid grid-cols-12 gap-1.5 items-end bg-slate-50 p-2 rounded-xl border border-slate-200">
        <div class="col-span-12 sm:col-span-4">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Part Name</label>
          <input type="text" placeholder="e.g. 512GB SSD / Battery" value="${esc(row.partName)}" oninput="FixflyAdmin.updateQuickSpare(${idx}, 'partName', this.value)" class="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 focus:border-emerald-500 focus:outline-none">
        </div>
        <div class="col-span-3 sm:col-span-2">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Qty</label>
          <input type="number" min="1" step="1" placeholder="1" value="${esc(qtyVal)}" oninput="FixflyAdmin.updateQuickSpare(${idx}, 'quantity', this.value)" class="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold focus:border-emerald-500 focus:outline-none">
        </div>
        <div class="col-span-4 sm:col-span-2">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Unit (₹)</label>
          <input type="number" min="0" step="0.01" placeholder="Price ₹" value="${esc(unitVal)}" oninput="FixflyAdmin.updateQuickSpare(${idx}, 'unitPrice', this.value)" class="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 font-bold focus:border-emerald-500 focus:outline-none">
        </div>
        <div class="col-span-4 sm:col-span-3">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Warranty</label>
          <select onchange="FixflyAdmin.updateQuickSpare(${idx}, 'warrantyCode', this.value)" class="w-full text-[11px] bg-white border border-slate-300 rounded-lg px-1.5 py-1.5 focus:border-emerald-500 focus:outline-none">
            ${WARRANTY_SELECT_OPTIONS.map(o => `<option value="${o.code}" ${wCode === o.code ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select>
        </div>
        <div class="col-span-1 text-right">
          <button type="button" onclick="FixflyAdmin.removeQuickSpare(${idx})" aria-label="Remove spare" class="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-xs inline-flex items-center justify-center cursor-pointer">✕</button>
        </div>
      </div>`;
    }).join('');
    updateQuickLiveSummary();
  }

  function addQuickSpareRow() {
    STATE.quickSpares.push({ partName: '', quantity: 1, unitPrice: '', warrantyCode: '90_days' });
    renderQuickSparesList();
  }

  function updateQuickSpare(idx, field, val) {
    if (!STATE.quickSpares[idx]) return;
    STATE.quickSpares[idx][field] = val;
    if (field === 'unitPrice') delete STATE.quickSpares[idx].unitCost;
    updateQuickLiveSummary();
  }

  function removeQuickSpare(idx) {
    STATE.quickSpares.splice(idx, 1);
    renderQuickSparesList();
  }

  function updateQuickLiveSummary() {
    const el = document.getElementById('qd-live-summary');
    if (!el) return;
    const svc = Math.max(0, Number((document.getElementById('qd-service-charge') || {}).value || 0) || 0);
    const disc = Math.max(0, Number((document.getElementById('qd-discount') || {}).value || 0) || 0);
    const spares = Math.round(STATE.quickSpares.reduce((sum, r) => {
      if (!r || !String(r.partName || '').trim()) return sum;
      const q = Math.max(1, Math.round(Number(r.quantity || 1) || 1));
      const rawPrice = r.unitPrice !== undefined && r.unitPrice !== '' ? r.unitPrice : r.unitCost;
      const p = Math.max(0, Number(rawPrice || 0) || 0);
      return sum + (q * p);
    }, 0) * 100) / 100;
    const grand = Math.round(Math.max(0, svc + spares - disc) * 100) / 100;
    el.innerHTML = `
      <div class="flex items-center justify-between text-xs text-slate-600">
        <span>Spares (${esc(formatInr(spares))}) + Service (${esc(formatInr(svc))})${disc > 0 ? ' - Disc (' + esc(formatInr(disc)) + ')' : ''}</span>
        <span class="text-base font-extrabold text-emerald-700 font-heading">${esc(formatInr(grand))}</span>
      </div>`;
  }

  function renderQuickRescheduleProofGrid() {
    const prev = document.getElementById('qd-rs-preview');
    const countPill = document.getElementById('qd-rs-photo-count-pill');
    const imgs = Array.isArray(STATE.quickRescheduleImages) ? STATE.quickRescheduleImages : [];
    const n = imgs.length;
    if (countPill) {
      if (n >= 2) {
        countPill.className = 'px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold shrink-0';
        countPill.textContent = `${n}/5 • Ready ✓`;
      } else {
        countPill.className = 'px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0';
        countPill.textContent = `${n}/5 • Min 2`;
      }
    }
    if (prev) {
      prev.innerHTML = imgs.map((img, i) => `
        <div class="relative aspect-square rounded-xl overflow-hidden border-2 ${img.url ? 'border-emerald-400' : 'border-sky-300'} bg-white shadow-2xs">
          <img src="${esc(img.url || img.dataUrl)}" alt="Proof ${i + 1}" class="w-full h-full object-cover">
          <span class="absolute bottom-0.5 left-0.5 px-1 rounded bg-slate-900/75 text-white text-[9px] font-extrabold">${i + 1}</span>
          <button type="button" onclick="FixflyAdmin.removeQuickRescheduleImage(${i})" class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow cursor-pointer" aria-label="Remove proof photo ${i + 1}">×</button>
        </div>
      `).join('');
    }
  }

  function removeQuickRescheduleImage(idx) {
    if (!Array.isArray(STATE.quickRescheduleImages)) return;
    STATE.quickRescheduleImages.splice(idx, 1);
    renderQuickRescheduleProofGrid();
    const statusEl = document.getElementById('qd-rs-upload-status');
    const n = STATE.quickRescheduleImages.length;
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.className = n >= 2
        ? 'text-[10.5px] font-bold text-emerald-700'
        : 'text-[10.5px] font-semibold text-rose-700';
      statusEl.textContent = n >= 2
        ? `✓ ${n} proof photos ready (max 5).`
        : `Add ${2 - n} more proof photo(s) to continue (2 to 5 required).`;
    }
  }

  function setQuickRescheduleReasonChip(text) {
    const el = document.getElementById('qd-rs-reason');
    if (el) { el.value = String(text || ''); el.focus(); }
  }

  async function handleQuickRescheduleFiles(input) {
    const err = document.getElementById('qd-error');
    const statusEl = document.getElementById('qd-rs-upload-status');
    const submitBtn = document.getElementById('qd-submit-btn');
    if (err) err.classList.add('hidden');
    if (!Array.isArray(STATE.quickRescheduleImages)) STATE.quickRescheduleImages = [];

    const rawFiles = Array.from((input && input.files) || []);
    if (!rawFiles.length) return;
    const remaining = Math.max(0, 5 - STATE.quickRescheduleImages.length);
    if (remaining <= 0) {
      if (err) { err.textContent = 'Maximum 5 proof photos allowed.'; err.classList.remove('hidden'); }
      if (input) input.value = '';
      return;
    }
    const files = rawFiles.slice(0, remaining);
    if (rawFiles.length > remaining && statusEl) {
      showToast(`Only first ${remaining} photo(s) added (max 5 total).`);
    }

    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) {
      statusEl.className = 'text-[10.5px] font-bold text-indigo-700';
      statusEl.textContent = `Uploading ${files.length} proof photo(s)...`;
    }
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f.size > 6 * 1024 * 1024) {
          showToast(`${f.name} exceeds 6MB limit and was skipped.`, true);
          continue;
        }
        let uploaded = null;
        if (window.FixflyCloudinary && typeof window.FixflyCloudinary.uploadImage === 'function') {
          try {
            const res = await window.FixflyCloudinary.uploadImage(f, { folder: 'fixfly/reschedules' });
            if (res && (res.optimizedUrl || res.url)) {
              uploaded = {
                url: res.optimizedUrl || res.url,
                publicId: res.publicId || '',
                fileName: res.fileName || f.name || `proof_${STATE.quickRescheduleImages.length + 1}.jpg`
              };
            }
          } catch (_) {
            uploaded = null;
          }
        }
        if (uploaded && uploaded.url) {
          STATE.quickRescheduleImages.push(uploaded);
        } else {
          const parsed = await fileToDataUrl(f);
          STATE.quickRescheduleImages.push(parsed);
        }
        renderQuickRescheduleProofGrid();
      }
      renderQuickRescheduleProofGrid();
      const n = STATE.quickRescheduleImages.length;
      if (statusEl) {
        if (n >= 2) {
          statusEl.className = 'text-[10.5px] font-bold text-emerald-700';
          statusEl.textContent = `✓ ${n} proof photos attached & ready.`;
        } else {
          statusEl.className = 'text-[10.5px] font-bold text-rose-700';
          statusEl.textContent = `Please add ${2 - n} more photo(s) (minimum 2 required).`;
        }
      }
    } catch (e) {
      if (err) { err.textContent = e.message || 'Image upload failed.'; err.classList.remove('hidden'); }
    } finally {
      if (input) input.value = '';
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function renderQuickDirectTab(draft) {
    const el = document.getElementById('ops-admin-content');
    if (!el) return;
    const d = draft || {};
    const isComplete = STATE.quickMode !== 'reschedule';
    const devices = ['Laptop', 'MacBook', 'Desktop', 'All-in-One', 'Gaming PC'];
    const engList = Array.isArray(STATE.engineers) ? STATE.engineers : [];

    el.innerHTML = `
      <div class="space-y-3.5 pb-10">
        <!-- Header + Mode Switcher -->
        <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-2xs space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-base sm:text-lg font-extrabold text-brandNavy font-heading">Direct One-Step Action</h2>
              <p class="text-[11px] sm:text-xs text-slate-500">Complete &amp; bill or reschedule directly without creating a booking first.</p>
            </div>
            <span class="w-9 h-9 rounded-2xl ${isComplete ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'} inline-flex items-center justify-center flex-shrink-0">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 border border-slate-200/80">
            <button type="button" id="qd-tab-complete" onclick="FixflyAdmin.setQuickDirectMode('complete')" class="py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5 ${isComplete ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:text-brandNavy'}">
              <span>✓</span><span>Direct Complete</span>
            </button>
            <button type="button" id="qd-tab-reschedule" onclick="FixflyAdmin.setQuickDirectMode('reschedule')" class="py-2.5 px-3 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5 ${!isComplete ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-600 hover:text-brandNavy'}">
              <span>🗓</span><span>Direct Reschedule</span>
            </button>
          </div>
        </div>

        <form id="qd-direct-form" onsubmit="FixflyAdmin.submitQuickDirectAction(event)" class="space-y-3.5 text-xs">
          <!-- Customer & Device Card -->
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-2xs space-y-3">
            <div class="text-xs font-extrabold uppercase tracking-wider text-brandBlue">1. Customer &amp; Device Details</div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="block font-bold text-slate-700 mb-1">Customer Name *</label>
                <input type="text" id="qd-name" value="${esc(d.name || '')}" required placeholder="e.g. Rahul Sharma" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy font-semibold focus:bg-white focus:border-brandBlue focus:outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">WhatsApp Number</label>
                <input type="tel" id="qd-phone" value="${esc(d.phone || '')}" placeholder="10-digit mobile number" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy font-semibold focus:bg-white focus:border-brandBlue focus:outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Email ID</label>
                <input type="email" id="qd-email" value="${esc(d.email || '')}" placeholder="customer@email.com" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy focus:bg-white focus:border-brandBlue focus:outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Engineer (Optional)</label>
                <select id="qd-engineer" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy font-semibold focus:bg-white focus:border-brandBlue focus:outline-none">
                  <option value="">-- Select Engineer --</option>
                  ${engList.map(eng => `<option value="${esc(eng.id)}" ${d.engineerId === eng.id ? 'selected' : ''}>${esc(eng.name)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div>
              <label for="qd-address" class="block font-bold text-slate-700 mb-1">Service Address *</label>
              <input type="text" id="qd-address" value="${esc(d.address || '')}" required placeholder="Flat / Building, Area, Landmark, City *" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy focus:bg-white focus:border-brandBlue focus:outline-none">
            </div>

            <div>
              <label class="block font-bold text-slate-700 mb-1.5">Device Type</label>
              <div class="flex flex-wrap gap-1.5">
                ${devices.map(dev => `
                  <button type="button" data-device="${esc(dev)}" onclick="FixflyAdmin.selectQuickDevice('${esc(dev)}')" class="qd-device-chip px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${STATE.quickDeviceType === dev ? 'bg-brandNavy text-white border-brandNavy shadow-xs' : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'}">${esc(dev)}</button>
                `).join('')}
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="block font-bold text-slate-700 mb-1">Device Model (Optional)</label>
                <input type="text" id="qd-model" value="${esc(d.model || '')}" placeholder="e.g. HP Pavilion 15 / MacBook Air" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy focus:bg-white focus:border-brandBlue focus:outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Issue / Service Summary</label>
                <input type="text" id="qd-issue" value="${esc(d.issue || '')}" placeholder="e.g. Screen replacement / SSD upgrade" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-brandNavy focus:bg-white focus:border-brandBlue focus:outline-none">
              </div>
            </div>
          </div>

          ${isComplete ? `
            <!-- Direct Complete & Billing Card -->
            <div class="bg-white rounded-3xl overflow-hidden border border-emerald-200/90 shadow-sm">
              <div class="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 px-4 py-3 text-white flex items-center justify-between gap-2">
                <div>
                  <div class="text-[11px] font-extrabold uppercase tracking-wider text-emerald-50">2. Direct Complete &amp; Paid Invoice</div>
                  <div class="text-[10.5px] text-emerald-100">Add spare parts, charges &amp; resolution summary</div>
                </div>
                <button type="button" onclick="FixflyAdmin.addQuickSpareRow()" class="px-3 py-1.5 rounded-xl bg-white/20 hover:bg-white/30 text-white border border-white/30 font-extrabold text-[11px] cursor-pointer transition">+ Add Spare</button>
              </div>
              <div class="p-4 space-y-3">
                <div id="qd-spares-list" class="space-y-2"></div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Service Charge (₹)</label>
                    <input type="number" id="qd-service-charge" min="0" step="1" value="0" oninput="FixflyAdmin.updateQuickLiveSummary()" class="w-full bg-white border border-emerald-200 rounded-xl px-3 py-2 font-extrabold text-emerald-900 focus:border-emerald-500 focus:outline-none">
                  </div>
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Service Warranty</label>
                    <select id="qd-service-warranty" class="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-semibold text-brandNavy">
                      ${WARRANTY_SELECT_OPTIONS.map(o => `<option value="${o.code}" ${o.code === '30_days' ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Discount (₹)</label>
                    <input type="number" id="qd-discount" min="0" step="1" value="0" oninput="FixflyAdmin.updateQuickLiveSummary()" class="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-extrabold text-amber-800 focus:border-amber-500 focus:outline-none">
                  </div>
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Payment Mode</label>
                    <select id="qd-payment-method" class="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-2 font-semibold text-brandNavy">
                      <option value="UPI">UPI (Paid)</option>
                      <option value="Cash">Cash (Paid)</option>
                      <option value="Bank Transfer">Bank Transfer (Paid)</option>
                      <option value="Card">Card (Paid)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label class="block text-[10.5px] font-extrabold text-emerald-900 mb-1">Billing Resolution Note (Work Performed) *</label>
                  <textarea id="qd-resolution" rows="2" required placeholder="e.g. Installed 512GB NVMe SSD, thermal paste applied &amp; tested OK." class="w-full bg-emerald-50/35 border border-emerald-200 rounded-xl px-3 py-2 text-brandNavy focus:bg-white focus:border-emerald-500 focus:outline-none"></textarea>
                </div>

                <div id="qd-live-summary" class="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200"></div>
              </div>
            </div>
          ` : `
            <!-- Direct Reschedule Card -->
            <div class="bg-white rounded-3xl overflow-hidden border border-amber-200/90 shadow-sm">
              <div class="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-4 py-3 text-white flex items-center justify-between gap-2">
                <div>
                  <div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-50">2. Reschedule Schedule &amp; Proof Photos</div>
                  <div class="text-[10.5px] text-amber-100">Customer receives updated Email &amp; WhatsApp with proof photos</div>
                </div>
                <span class="w-8 h-8 rounded-xl bg-white/20 border border-white/25 inline-flex items-center justify-center text-sm shrink-0">🕒</span>
              </div>

              <div class="p-4 space-y-3">
                <div class="space-y-1.5">
                  <label class="block text-[11px] font-extrabold text-amber-900">Reschedule Reason *</label>
                  <div class="flex flex-wrap gap-1.5">
                    ${['Spare part ordered', 'Customer requested next slot', 'Device inspection needed'].map(r => `<button type="button" onclick="FixflyAdmin.setQuickRescheduleReasonChip('${esc(r)}')" class="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10.5px] font-bold cursor-pointer transition">${esc(r)}</button>`).join('')}
                  </div>
                  <textarea id="qd-rs-reason" rows="2" required placeholder="e.g. Spare part ordered / Customer requested next slot..." class="w-full bg-amber-50/35 border border-amber-200 rounded-xl px-3 py-2 text-brandNavy focus:bg-white focus:border-amber-500 focus:outline-none"></textarea>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">New Visit Date *</label>
                    <input type="date" id="qd-rs-date" min="${esc(getTodayYmd())}" value="${esc(getTodayYmd())}" required class="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold text-brandNavy focus:border-amber-500 focus:outline-none">
                  </div>
                  <div>
                    <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Time Slot *</label>
                    <input type="text" id="qd-rs-time" value="12:00 PM - 3:00 PM" required class="w-full bg-white border border-amber-200 rounded-xl px-3 py-2 font-bold text-brandNavy focus:border-amber-500 focus:outline-none">
                  </div>
                </div>

                <div class="rounded-2xl border-2 border-dashed border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-sky-50/60 to-amber-50/50 p-3 space-y-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <div>
                      <p class="text-[11px] font-extrabold text-brandNavy">📸 Proof Photos (2 to 5 Required)</p>
                      <p class="text-[10px] text-slate-500">Capture live photo or upload from gallery</p>
                    </div>
                    <span id="qd-rs-photo-count-pill" class="px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0">0/5 • Min 2</span>
                  </div>

                  <input type="file" id="qd-rs-camera-input" accept="image/*" capture="environment" onchange="FixflyAdmin.handleQuickRescheduleFiles(this)" class="hidden">
                  <input type="file" id="qd-rs-images" accept="image/jpeg,image/png,image/webp,image/*" multiple onchange="FixflyAdmin.handleQuickRescheduleFiles(this)" class="hidden">

                  <div class="grid grid-cols-2 gap-2">
                    <button type="button" onclick="document.getElementById('qd-rs-camera-input').click()" class="py-2.5 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-extrabold text-[11px] shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition">
                      <span>📷</span><span>Take Photo</span>
                    </button>
                    <button type="button" onclick="document.getElementById('qd-rs-images').click()" class="py-2.5 px-3 rounded-xl bg-white hover:bg-sky-50 text-brandBlue border border-sky-300 font-extrabold text-[11px] shadow-2xs inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition">
                      <span>🖼️</span><span>Upload Photos</span>
                    </button>
                  </div>

                  <div id="qd-rs-preview" class="grid grid-cols-5 gap-1.5"></div>
                  <div id="qd-rs-upload-status" class="text-[10.5px] font-semibold text-slate-600">Add 2 to 5 clear proof images to continue.</div>
                </div>
              </div>
            </div>
          `}

          <div id="qd-error" class="hidden p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 font-bold text-xs"></div>

          <button type="submit" id="qd-submit-btn" class="w-full py-3.5 rounded-2xl font-extrabold text-sm text-white shadow-lg transition active:scale-[0.98] cursor-pointer ${isComplete ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-105 shadow-emerald-600/25' : 'bg-gradient-to-r from-amber-500 to-orange-600 hover:brightness-105 shadow-amber-500/25'}">
            ${isComplete ? '✓ Complete Task & Generate Paid Invoice' : '🗓 Save Direct Reschedule & Notify Customer'}
          </button>
        </form>
      </div>`;

    if (isComplete) renderQuickSparesList();
    else renderQuickRescheduleProofGrid();
  }

  async function submitQuickDirectAction(event) {
    event.preventDefault();
    if (STATE.quickSubmitting) return;
    const errEl = document.getElementById('qd-error');
    const btn = document.getElementById('qd-submit-btn');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }

    const isComplete = STATE.quickMode !== 'reschedule';
    const baseFields = {
      customerName: ((document.getElementById('qd-name') || {}).value || '').trim(),
      customerPhone: ((document.getElementById('qd-phone') || {}).value || '').trim(),
      customerEmail: ((document.getElementById('qd-email') || {}).value || '').trim(),
      serviceAddress: ((document.getElementById('qd-address') || {}).value || '').replace(/[\r\n]+/g, ' ').trim(),
      deviceCategory: STATE.quickDeviceType || 'Laptop',
      deviceModel: ((document.getElementById('qd-model') || {}).value || '').trim(),
      issueSummary: ((document.getElementById('qd-issue') || {}).value || '').trim(),
      assignedEngineerId: ((document.getElementById('qd-engineer') || {}).value || '').trim()
    };

    if (!baseFields.customerName) {
      if (errEl) { errEl.textContent = 'Please enter customer name.'; errEl.classList.remove('hidden'); }
      return;
    }
    if (!baseFields.serviceAddress) {
      if (errEl) { errEl.textContent = 'Please enter service address (one line).'; errEl.classList.remove('hidden'); }
      const addrIn = document.getElementById('qd-address');
      if (addrIn) addrIn.focus();
      return;
    }

    let payload;
    if (isComplete) {
      const invalidSpareRow = STATE.quickSpares.find(r => {
        if (!r) return false;
        const name = String(r.partName || '').trim();
        const rawPrice = r.unitPrice !== undefined && r.unitPrice !== '' ? r.unitPrice : r.unitCost;
        const priceNum = Number(rawPrice || 0);
        return !name && priceNum > 0;
      });
      if (invalidSpareRow) {
        if (errEl) { errEl.textContent = 'Please enter a part name for each spare part row with a price (or remove the blank row).'; errEl.classList.remove('hidden'); }
        return;
      }
      const spares = STATE.quickSpares
        .filter(r => r && String(r.partName || '').trim())
        .map(r => {
          const rawPrice = r.unitPrice !== undefined && r.unitPrice !== '' ? r.unitPrice : r.unitCost;
          return {
            partName: String(r.partName).trim(),
            quantity: Math.max(1, Math.round(Number(r.quantity || 1) || 1)),
            unitPrice: Math.max(0, Math.round((Number(rawPrice || 0) || 0) * 100) / 100),
            warrantyCode: r.warrantyCode || 'none'
          };
        });
      const serviceCharge = Math.max(0, Number((document.getElementById('qd-service-charge') || {}).value || 0) || 0);
      const discount = Math.max(0, Number((document.getElementById('qd-discount') || {}).value || 0) || 0);
      const sparesSum = Math.round(spares.reduce((s, it) => s + (it.quantity * it.unitPrice), 0) * 100) / 100;
      const grandTotal = Math.round(Math.max(0, serviceCharge + sparesSum - discount) * 100) / 100;
      const resolutionNote = ((document.getElementById('qd-resolution') || {}).value || '').trim();
      if (!resolutionNote) {
        if (errEl) { errEl.textContent = 'Resolution note (work performed) is required.'; errEl.classList.remove('hidden'); }
        return;
      }
      payload = Object.assign({}, baseFields, {
        action: 'direct_complete',
        spares,
        serviceCharge,
        otherCharges: 0,
        discount,
        amountPaid: grandTotal,
        markPaidInFull: true,
        paymentMethod: ((document.getElementById('qd-payment-method') || {}).value || 'UPI'),
        serviceWarrantyCode: ((document.getElementById('qd-service-warranty') || {}).value || 'none'),
        resolutionNote
      });
    } else {
      const reason = ((document.getElementById('qd-rs-reason') || {}).value || '').trim();
      const newDate = ((document.getElementById('qd-rs-date') || {}).value || '').trim();
      const newTime = ((document.getElementById('qd-rs-time') || {}).value || '').trim();
      const proofImgs = Array.isArray(STATE.quickRescheduleImages) ? STATE.quickRescheduleImages : [];
      if (!reason || !newDate || !newTime) {
        if (errEl) { errEl.textContent = 'Reschedule reason, new date, and time slot are required.'; errEl.classList.remove('hidden'); }
        return;
      }
      if (proofImgs.length < 2) {
        if (errEl) { errEl.textContent = `Minimum 2 proof photos required (${proofImgs.length}/5 added).`; errEl.classList.remove('hidden'); }
        showToast('Please capture or upload 2 to 5 proof photos.', true);
        return;
      }
      if (proofImgs.length > 5) {
        if (errEl) { errEl.textContent = 'Maximum 5 proof photos allowed.'; errEl.classList.remove('hidden'); }
        return;
      }
      payload = Object.assign({}, baseFields, {
        action: 'direct_reschedule',
        reason,
        newDate,
        newTime,
        images: proofImgs
      });
    }

    STATE.quickSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = isComplete ? 'Completing & Generating Invoice...' : 'Saving Direct Reschedule...';
    }

    try {
      payload.idempotencyKey = STATE.quickIdemKey || ('qd_' + Date.now());
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (res && res.booking) {
        applyLocalBookingMutation({ upsertBooking: res.booking });
      }
      STATE.quickSpares = [];
      STATE.quickRescheduleImages = [];
      STATE.quickIdemKey = 'qd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

      if (isComplete) {
        STATE.taskFilter = 'completed';
        showToast('Direct task completed! Invoice ' + ((res.invoice && res.invoice.invoiceNumber) || '') + ' created.');
      } else {
        STATE.taskFilter = 'pending';
        showToast('Direct reschedule saved (' + ((res.booking && res.booking.bookingCode) || '') + ') & customer notified!');
      }
      await switchOpsTab('tasks', { fresh: true });
    } catch (e) {
      if (errEl) {
        errEl.textContent = e.message || 'Action failed. Please try again.';
        errEl.classList.remove('hidden');
      }
    } finally {
      STATE.quickSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = isComplete ? '✓ Complete Task & Generate Paid Invoice' : '🗓 Save Direct Reschedule & Notify Customer';
      }
    }
  }

  // ==================== 5. MORE HUB (CLEAN APP MENU FOR ALL EXTRA TOOLS) ====================
  function renderMoreHub() {
    const el = document.getElementById('ops-admin-content');
    const k = (STATE.overview && STATE.overview.kpis) || {};
    const tiles = [
      { id: 'reports', icon: '📊', title: 'Reports, Warranty & Logs', desc: 'Revenue, warranty claims & WA/Email delivery logs' },
      { id: 'engineers', icon: '👨‍🔧', title: 'Engineers & Staff', desc: 'Manage doorstep technicians' },
      { id: 'services', icon: '🛠️', title: 'Repair Services', desc: 'Catalog rates & categories' },
      { id: 'amc', icon: '🏢', title: 'AMC Enquiries', desc: 'Office & bulk maintenance requests' },
      { id: 'settings', icon: '⚙️', title: 'Settings & Integrations', desc: 'Business details & API status' },
      { id: 'cms', icon: '🌐', title: 'Website CMS & Blogs', desc: 'Software, banners, reviews & 51+ blogs' }
    ];

    el.innerHTML = `
      <div class="space-y-4">
        <div class="bg-brandNavy text-white rounded-3xl p-5 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <div class="text-[10px] uppercase tracking-wider text-sky-300 font-bold">Total Billed</div>
            <div class="text-lg sm:text-xl font-extrabold font-heading mt-0.5">${esc(formatInr(k.totalBilled || 0))}</div>
          </div>
          <div>
            <div class="text-[10px] uppercase tracking-wider text-emerald-300 font-bold">Received</div>
            <div class="text-lg sm:text-xl font-extrabold font-heading mt-0.5">${esc(formatInr(k.amountReceived || 0))}</div>
          </div>
          <div>
            <div class="text-[10px] uppercase tracking-wider text-amber-300 font-bold">Pending</div>
            <div class="text-lg sm:text-xl font-extrabold font-heading mt-0.5">${esc(formatInr(k.pendingBalance || 0))}</div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${tiles.map(t => `
            <button type="button" onclick="FixflyAdmin.switchOpsTab('${t.id}')" class="admin-task-card text-left bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 hover:border-brandBlue shadow-2xs flex items-center gap-4 cursor-pointer">
              <div class="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-2xl flex-shrink-0">${t.icon}</div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="text-sm font-extrabold text-brandNavy">${esc(t.title)}</span>
                  ${(t.id === 'amc' && STATE.newAmcCount > 0) ? `<span class="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold inline-flex items-center justify-center">${STATE.newAmcCount > 99 ? '99+' : STATE.newAmcCount}</span>` : ''}
                </div>
                <div class="text-xs text-slate-500 mt-0.5">${esc(t.desc)}</div>
              </div>
              <span class="text-slate-400 font-bold">→</span>
            </button>`).join('')}
        </div>
      </div>`;
  }

  function backToMoreBar(title) {
    return `
      <div class="md:hidden flex items-center justify-between bg-white rounded-2xl p-3.5 border border-slate-200">
        <button type="button" onclick="FixflyAdmin.openMobileDrawer()" class="inline-flex items-center gap-1.5 text-xs font-extrabold text-brandBlue cursor-pointer">☰ Menu</button>
        <span class="text-xs font-extrabold text-brandNavy">${esc(title)}</span>
      </div>`;
  }

  // ==================== MORE SUBVIEWS (SERVICES, ENGINEERS, AMC, REPORTS, SETTINGS) ====================
  function slugifyServiceSeo(raw) {
    return String(raw || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 90);
  }

  function onServiceTitleInput(val) {
    const slugEl = document.getElementById('svc-seo-slug');
    const urlEl = document.getElementById('svc-seo-url');
    const metaTitleEl = document.getElementById('svc-meta-title');
    if (slugEl && !slugEl.dataset.manualEdit) {
      const slug = slugifyServiceSeo(val);
      slugEl.value = slug;
      if (urlEl && !urlEl.dataset.manualEdit) {
        urlEl.value = slug ? ('https://fixfly.in/services/' + slug) : '';
      }
    }
    if (metaTitleEl && !metaTitleEl.dataset.manualEdit && val) {
      metaTitleEl.value = String(val).trim() + ' | Fixfly Innovations';
    }
  }

  function onServiceSlugInput(val) {
    const slugEl = document.getElementById('svc-seo-slug');
    const urlEl = document.getElementById('svc-seo-url');
    if (slugEl) slugEl.dataset.manualEdit = '1';
    const clean = slugifyServiceSeo(val);
    if (urlEl && !urlEl.dataset.manualEdit) {
      urlEl.value = clean ? ('https://fixfly.in/services/' + clean) : '';
    }
  }

  function updateServiceImagePreview(url) {
    const wrap = document.getElementById('svc-image-preview-wrap');
    const img = document.getElementById('svc-image-preview-img');
    const clean = String(url || '').trim();
    if (!wrap || !img) return;
    if (!clean) {
      wrap.classList.add('hidden');
      img.removeAttribute('src');
      return;
    }
    img.src = clean;
    wrap.classList.remove('hidden');
  }

  async function uploadServiceImage(fileInput) {
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) return;
    const progressWrap = document.getElementById('svc-upload-progress-wrap');
    const progressBar = document.getElementById('svc-upload-progress-bar');
    const progressPct = document.getElementById('svc-upload-progress-pct');
    const progressLabel = document.getElementById('svc-upload-progress-label');
    const btn = document.getElementById('svc-image-upload-btn');
    const urlInput = document.getElementById('svc-image-url');

    if (file.size > 5 * 1024 * 1024) {
      showToast('Image too large. Max 2 MB recommended (5 MB hard limit).', true);
      fileInput.value = '';
      return;
    }

    const setProgress = (pct, label, tone) => {
      if (progressWrap) progressWrap.classList.remove('hidden');
      const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      if (progressBar) {
        progressBar.style.width = clamped + '%';
        progressBar.className = 'h-full rounded-full transition-all duration-150 ' + (
          tone === 'error' ? 'bg-rose-500' : tone === 'done' ? 'bg-emerald-500' : 'bg-gradient-to-r from-brandBlue to-indigo-500'
        );
      }
      if (progressPct) progressPct.textContent = clamped + '%';
      if (progressLabel) progressLabel.textContent = label || ('Uploading... ' + clamped + '%');
      if (btn && tone !== 'done' && tone !== 'error') {
        btn.disabled = true;
        btn.innerHTML = '<span>⏳ Uploading ' + clamped + '%</span>';
      }
    };

    if (!window.FixflyCloudinary || typeof window.FixflyCloudinary.uploadImage !== 'function') {
      showToast('Cloudinary uploader not available right now.', true);
      fileInput.value = '';
      return;
    }

    setProgress(5, 'Preparing upload...');
    try {
      const result = await window.FixflyCloudinary.uploadImage(file, {
        folder: 'fixfly/services',
        onProgress: (pct) => setProgress(pct, 'Uploading service image...')
      });
      const uploadedUrl = (result && (result.optimizedUrl || result.url)) || '';
      if (uploadedUrl && urlInput) {
        urlInput.value = uploadedUrl;
        updateServiceImagePreview(uploadedUrl);
      }
      setProgress(100, 'Upload complete ✓', 'done');
      showToast('Service image uploaded (100%) ✓');
    } catch (e) {
      setProgress(100, (e && e.message) ? e.message : 'Upload failed', 'error');
      showToast((e && e.message) || 'Image upload failed.', true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>📤 Upload Image</span>';
      }
      fileInput.value = '';
    }
  }

  function resetServiceForm() {
    const form = document.getElementById('ops-service-form');
    if (form) form.reset();
    ['svc-id', 'svc-seo-slug', 'svc-seo-url', 'svc-meta-title'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.value = ''; delete el.dataset.manualEdit; }
    });
    updateServiceImagePreview('');
    const pw = document.getElementById('svc-upload-progress-wrap');
    if (pw) pw.classList.add('hidden');
  }

  function renderServicesTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="space-y-4">
        ${backToMoreBar('Repair Services Catalog')}
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="lg:col-span-5 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h2 class="text-base font-extrabold text-brandNavy font-heading">Add / Edit Service</h2>
                <p class="text-[11px] text-slate-500">Image upload, pricing &amp; dedicated SEO fields</p>
              </div>
              <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-blue-50 text-brandBlue border border-blue-200">Catalog</span>
            </div>
            <form id="ops-service-form" onsubmit="FixflyAdmin.saveService(event)" class="space-y-3 text-xs">
              <input type="hidden" id="svc-id">
              <div><label class="block font-bold text-slate-700 mb-1">Service Title *</label><input type="text" id="svc-title" oninput="FixflyAdmin.onServiceTitleInput(this.value)" required placeholder="e.g. Laptop Screen Replacement" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 focus:bg-white focus:border-brandBlue focus:outline-none"></div>
              <div class="grid grid-cols-2 gap-2">
                <div><label class="block font-bold text-slate-700 mb-1">Category</label>
                  <select id="svc-category" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
                    <option value="laptop">Laptop</option><option value="macbook">MacBook</option><option value="desktop">Desktop PC</option><option value="all-in-one">All-in-One PC</option><option value="gaming-pc">Gaming PC</option><option value="cleaning">Deep Cleaning</option><option value="motherboard">Motherboard</option>
                  </select>
                </div>
                <div><label class="block font-bold text-slate-700 mb-1">Starting Rate</label><input type="text" id="svc-rate" placeholder="₹199" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-bold text-brandBlue"></div>
              </div>

              <!-- Service Image Upload with Live Progress % -->
              <div class="p-3 rounded-2xl bg-gradient-to-br from-blue-50/70 to-indigo-50/50 border border-blue-200/80 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <label class="font-extrabold text-brandNavy">Service Image</label>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-indigo-700 border border-indigo-200">1200 × 800 px • 3:2 • Max 2 MB</span>
                </div>
                <div class="flex items-center gap-2">
                  <input type="url" id="svc-image-url" oninput="FixflyAdmin.updateServiceImagePreview(this.value)" placeholder="Upload image or paste URL..." class="flex-1 min-w-0 bg-white border border-slate-300 rounded-xl px-3 py-2 text-[11px]">
                  <input type="file" id="svc-image-file" accept="image/png,image/jpeg,image/webp" class="hidden" onchange="FixflyAdmin.uploadServiceImage(this)">
                  <button type="button" id="svc-image-upload-btn" onclick="document.getElementById('svc-image-file').click()" class="px-3.5 py-2 rounded-xl bg-gradient-to-r from-brandBlue to-indigo-600 hover:from-[#0665af] hover:to-indigo-700 text-white font-extrabold text-[11px] shadow-xs whitespace-nowrap cursor-pointer">📤 Upload Image</button>
                </div>
                <div id="svc-upload-progress-wrap" class="hidden space-y-1">
                  <div class="flex items-center justify-between text-[10px] font-bold text-brandNavy">
                    <span id="svc-upload-progress-label">Uploading...</span>
                    <span id="svc-upload-progress-pct" class="font-mono text-brandBlue">0%</span>
                  </div>
                  <div class="w-full h-2 bg-white rounded-full overflow-hidden border border-blue-200">
                    <div id="svc-upload-progress-bar" class="h-full rounded-full bg-gradient-to-r from-brandBlue to-indigo-500 transition-all duration-150" style="width:0%"></div>
                  </div>
                </div>
                <div id="svc-image-preview-wrap" class="hidden flex items-center gap-2.5 p-2 bg-white rounded-xl border border-slate-200">
                  <img id="svc-image-preview-img" src="" alt="Service preview" class="w-20 h-14 rounded-lg object-cover border border-slate-200 flex-shrink-0">
                  <div class="flex-1 min-w-0 text-[10px] text-slate-500 font-semibold">Image linked &amp; ready for service page</div>
                  <button type="button" onclick="document.getElementById('svc-image-url').value=''; FixflyAdmin.updateServiceImagePreview('');" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 font-bold text-[10px] cursor-pointer">Remove</button>
                </div>
                <p class="text-[10px] text-slate-500">Perfect size: <strong>1200 × 800 px</strong> (3:2 Landscape, JPG/PNG/WebP, max 2 MB) for sharp mobile &amp; desktop cards.</p>
              </div>

              <div><label class="block font-bold text-slate-700 mb-1">Description</label><textarea id="svc-desc" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
              <div><label class="block font-bold text-slate-700 mb-1">Inclusions (1 per line)</label><textarea id="svc-inclusions" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>

              <!-- Dedicated Per-Service SEO Settings -->
              <div class="p-3 rounded-2xl bg-emerald-50/50 border border-emerald-200 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-extrabold text-emerald-950">🔍 Per-Service SEO Configuration</span>
                  <span class="text-[10px] font-bold text-emerald-700">Google Ready</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">SEO Title</label><input type="text" id="svc-seo-title" placeholder="Doorstep Laptop Repair in Mumbai" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px]"></div>
                  <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">SEO Slug</label><input type="text" id="svc-seo-slug" oninput="FixflyAdmin.onServiceSlugInput(this.value)" placeholder="laptop-screen-replacement" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px] font-mono"></div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">Meta Title</label><input type="text" id="svc-meta-title" oninput="this.dataset.manualEdit='1'" placeholder="Laptop Screen Replacement | Fixfly" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px]"></div>
                  <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">Image Alt Text</label><input type="text" id="svc-image-alt" placeholder="Technician replacing laptop screen at doorstep" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px]"></div>
                </div>
                <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">Meta Description</label><textarea id="svc-meta-description" rows="2" placeholder="150–160 chars summary for Google search results..." class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px]"></textarea></div>
                <div><label class="block text-[10px] font-bold text-slate-700 mb-0.5">SEO URL</label><input type="text" id="svc-seo-url" oninput="this.dataset.manualEdit='1'" placeholder="https://fixfly.in/services/laptop-screen-replacement" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-brandBlue"></div>
              </div>

              <label class="flex items-center gap-2 font-semibold"><input type="checkbox" id="svc-active" checked class="accent-brandBlue"> Active on booking catalog</label>
              <div class="flex gap-2">
                <button type="submit" class="flex-1 bg-gradient-to-r from-brandBlue to-indigo-600 hover:from-[#0665af] hover:to-indigo-700 text-white font-extrabold py-2.5 rounded-xl shadow-sm cursor-pointer">💾 Save Service</button>
                <button type="button" onclick="FixflyAdmin.resetServiceForm()" class="px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer">Reset</button>
              </div>
            </form>
          </div>

          <div class="lg:col-span-7 bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-extrabold text-brandNavy font-heading">Services Catalog (${STATE.services.length})</h2>
              <span class="text-[11px] text-slate-500 font-semibold">Click Edit to update image or SEO</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${STATE.services.map(s => {
                const thumb = s.imageUrl || s.image || '';
                const hasSeo = Boolean(s.metaTitle || s.seoTitle || s.metaDescription || s.seoSlug);
                return `
                <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-brandBlue/50 hover:shadow-xs transition flex flex-col justify-between gap-2.5 text-xs">
                  <div class="flex items-start gap-3">
                    ${thumb
                      ? `<img src="${esc(thumb)}" alt="${esc(s.imageAlt || s.title)}" class="w-16 h-12 rounded-xl object-cover border border-slate-200 flex-shrink-0 bg-white">`
                      : `<div class="w-16 h-12 rounded-xl bg-blue-50 border border-blue-200 text-brandBlue flex items-center justify-center font-bold text-lg flex-shrink-0">🛠</div>`}
                    <div class="min-w-0 flex-1">
                      <div class="font-extrabold text-brandNavy leading-snug break-words">${esc(s.title)}</div>
                      <div class="flex flex-wrap items-center gap-1.5 mt-1">
                        <span class="text-brandBlue font-extrabold">${esc(s.rate)}</span>
                        <span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-white border border-slate-200 text-slate-600">${esc(s.category)}</span>
                        ${hasSeo ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800">SEO ✓</span>` : `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800">SEO Pending</span>`}
                      </div>
                      ${(() => {
                        const rawSlug = String(s.seoSlug || s.id || '').trim().replace(/^\/+|\/+$/g, '');
                        const fullUrl = s.seoUrl && /^https?:\/\//i.test(String(s.seoUrl).trim())
                          ? String(s.seoUrl).trim()
                          : ('https://fixfly.in/services/' + rawSlug);
                        return `<div class="flex items-center gap-1.5 mt-1 min-w-0">
                          <a href="${esc(fullUrl)}" target="_blank" rel="noopener" class="text-[10px] text-brandBlue hover:underline font-mono truncate flex-1" title="Open live service SEO page">${esc(fullUrl)} ↗</a>
                          <button type="button" onclick="event.stopPropagation(); FixflyAdmin.copyText('${esc(fullUrl)}')" class="px-1.5 py-0.5 rounded bg-white hover:bg-blue-50 border border-slate-200 text-[9px] font-bold text-slate-600 cursor-pointer flex-shrink-0">Copy</button>
                        </div>`;
                      })()}
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 pt-2 border-t border-slate-200/80">
                    <button type="button" onclick="FixflyAdmin.editService('${esc(s.id)}')" class="flex-1 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-brandBlue border border-slate-300 font-bold cursor-pointer">✏️ Edit</button>
                    <button type="button" onclick="FixflyAdmin.deleteService('${esc(s.id)}')" class="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold cursor-pointer">🗑 Delete</button>
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      </div>`;
  }

  function editService(id) {
    const s = STATE.services.find(x => x.id === id);
    if (!s) return;
    document.getElementById('svc-id').value = s.id;
    document.getElementById('svc-title').value = s.title || '';
    document.getElementById('svc-category').value = s.category || 'laptop';
    document.getElementById('svc-rate').value = s.rate || '';
    document.getElementById('svc-desc').value = s.description || '';
    document.getElementById('svc-inclusions').value = (s.inclusions || []).join('\n');
    const imgUrl = s.imageUrl || s.image || '';
    const imgEl = document.getElementById('svc-image-url');
    if (imgEl) imgEl.value = imgUrl;
    updateServiceImagePreview(imgUrl);

    const seoTitleEl = document.getElementById('svc-seo-title');
    const seoSlugEl = document.getElementById('svc-seo-slug');
    const metaTitleEl = document.getElementById('svc-meta-title');
    const metaDescEl = document.getElementById('svc-meta-description');
    const altEl = document.getElementById('svc-image-alt');
    const urlEl = document.getElementById('svc-seo-url');
    if (seoTitleEl) seoTitleEl.value = s.seoTitle || '';
    if (seoSlugEl) { seoSlugEl.value = s.seoSlug || s.id || ''; seoSlugEl.dataset.manualEdit = '1'; }
    if (metaTitleEl) { metaTitleEl.value = s.metaTitle || ''; if (s.metaTitle) metaTitleEl.dataset.manualEdit = '1'; }
    if (metaDescEl) metaDescEl.value = s.metaDescription || '';
    if (altEl) altEl.value = s.imageAlt || '';
    if (urlEl) { urlEl.value = s.seoUrl || ('https://fixfly.in/services/' + (s.seoSlug || s.id)); if (s.seoUrl) urlEl.dataset.manualEdit = '1'; }

    document.getElementById('svc-active').checked = s.active !== false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveService(event) {
    event.preventDefault();
    try {
      const title = document.getElementById('svc-title').value.trim();
      const rawSlug = ((document.getElementById('svc-seo-slug') || {}).value || '').trim();
      const seoSlug = slugifyServiceSeo(rawSlug || title);
      const imgUrl = ((document.getElementById('svc-image-url') || {}).value || '').trim();
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_service',
          id: document.getElementById('svc-id').value.trim() || undefined,
          title,
          category: document.getElementById('svc-category').value,
          rate: document.getElementById('svc-rate').value.trim(),
          description: document.getElementById('svc-desc').value.trim(),
          inclusions: document.getElementById('svc-inclusions').value,
          imageUrl: imgUrl,
          image: imgUrl,
          imageAlt: ((document.getElementById('svc-image-alt') || {}).value || '').trim(),
          seoTitle: ((document.getElementById('svc-seo-title') || {}).value || '').trim(),
          seoSlug,
          metaTitle: ((document.getElementById('svc-meta-title') || {}).value || '').trim(),
          metaDescription: ((document.getElementById('svc-meta-description') || {}).value || '').trim(),
          seoUrl: ((document.getElementById('svc-seo-url') || {}).value || '').trim() || ('https://fixfly.in/services/' + seoSlug),
          active: document.getElementById('svc-active').checked
        })
      });
      showToast('Service & SEO saved ✓');
      await switchOpsTab('services', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  async function deleteService(id) {
    if (!confirm('Delete this service from the catalog?')) return;
    try {
      await apiFetch('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'delete_service', id }) });
      showToast('Service deleted.');
      await switchOpsTab('services', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  function sanitizeEngPhone10(raw) {
    let digits = String(raw || '').replace(/\D+/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits.slice(0, 10);
  }

  function engInitials(name) {
    const parts = String(name || 'FE').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'FE';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : (parts[0][1] || ''))).toUpperCase();
  }

  function renderEngineerCardHtml(e) {
    const loginDigits = sanitizeEngPhone10(e.loginId || e.phone || '');
    const waDigits = sanitizeEngPhone10(e.whatsappNumber || loginDigits);
    const hasEmail = Boolean(String(e.email || '').trim());
    const isActive = e.active !== false;
    return `
      <div data-eng-card="${esc(e.id)}" data-eng-search="${esc([e.name, e.phone, e.loginId, e.whatsappNumber, e.email, e.city, e.specialty, e.designation, e.serviceArea].filter(Boolean).join(' ').toLowerCase())}" class="bg-white rounded-3xl p-4 border ${isActive ? 'border-slate-200/90' : 'border-slate-200 opacity-85'} border-l-4 ${isActive ? (hasEmail ? 'border-l-brandBlue' : 'border-l-amber-500') : 'border-l-slate-400'} shadow-[0_6px_18px_rgba(11,31,58,0.05)] hover:shadow-md transition space-y-3 overflow-hidden">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-3 min-w-0">
            <div class="w-11 h-11 rounded-2xl ${isActive ? 'bg-gradient-to-br from-[#0B1F3A] via-[#123A6F] to-[#087CD6]' : 'bg-slate-400'} text-white font-extrabold text-sm flex items-center justify-center shrink-0 shadow-xs font-heading">${esc(engInitials(e.name))}</div>
            <div class="min-w-0 space-y-0.5">
              <div class="flex flex-wrap items-center gap-1.5">
                <h3 class="text-sm font-extrabold text-brandNavy font-heading break-words [overflow-wrap:anywhere]">${esc(e.name || 'Engineer')}</h3>
                ${isActive
                  ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">● Active</span>'
                  : '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-600 border border-slate-300">Inactive</span>'}
              </div>
              <p class="text-[11px] font-semibold text-slate-500 break-words [overflow-wrap:anywhere]">
                ${e.designation ? `${esc(e.designation)} • ` : ''}${esc(e.city || 'Mumbai')}${e.experience ? ` • ${esc(e.experience)}` : ''}
              </p>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${e.hasCredentials ? 'bg-blue-50 text-brandBlue border border-blue-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}">
            ${e.hasCredentials ? '🔑 PIN Ready' : '⚠️ Set PIN'}
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          <div class="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2 space-y-0.5 min-w-0">
            <span class="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">Mobile / Login ID</span>
            <p class="font-mono font-extrabold text-brandNavy truncate">${esc(loginDigits || e.phone || 'Not set')}</p>
            ${waDigits && waDigits !== loginDigits ? `<p class="text-[10px] text-emerald-700 font-semibold font-mono truncate">WA: ${esc(waDigits)}</p>` : ''}
          </div>
          <div class="rounded-xl ${hasEmail ? 'bg-emerald-50/70 border border-emerald-200/80' : 'bg-amber-50/80 border border-amber-200'} px-3 py-2 space-y-0.5 min-w-0">
            <span class="text-[9px] font-extrabold uppercase tracking-wider ${hasEmail ? 'text-emerald-700' : 'text-amber-700'} block">Task Alert Email</span>
            ${hasEmail
              ? `<p class="font-bold text-emerald-950 break-words [overflow-wrap:anywhere]">📧 ${esc(e.email)}</p>`
              : `<button type="button" onclick="FixflyAdmin.openEngineerModal('${esc(e.id)}')" class="text-left font-extrabold text-amber-900 hover:underline cursor-pointer">⚠️ Missing — Click to add email</button>`}
          </div>
        </div>

        <div class="flex flex-wrap gap-1.5 text-[10px]">
          <span class="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200/80 text-indigo-800 font-bold break-words [overflow-wrap:anywhere]">🛠 ${esc(e.specialty || 'Laptop & Desktop Repair')}</span>
          ${e.serviceArea ? `<span class="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200/80 text-brandBlue font-bold break-words [overflow-wrap:anywhere]">🗺 ${esc(e.serviceArea)}</span>` : ''}
          ${e.joinedDate ? `<span class="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 font-bold">📅 Joined ${esc(formatDate(e.joinedDate))}</span>` : ''}
        </div>

        ${(e.address || e.notes) ? `
          <div class="space-y-1.5 text-[11px]">
            ${e.address ? `<div class="rounded-xl bg-slate-50 border border-slate-200/70 px-3 py-2 text-slate-700 break-words [overflow-wrap:anywhere]"><strong class="text-slate-500">Address:</strong> ${esc(e.address)}</div>` : ''}
            ${e.notes ? `<div class="rounded-xl bg-indigo-50/50 border border-indigo-100 px-3 py-2 text-indigo-950 break-words [overflow-wrap:anywhere]"><strong class="text-indigo-700">Note:</strong> ${esc(e.notes)}</div>` : ''}
          </div>` : ''}

        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div class="flex items-center gap-1.5">
            ${loginDigits ? `<a href="tel:+91${esc(loginDigits)}" class="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy text-[11px] font-bold transition">📞 Call</a>` : ''}
            ${waDigits ? `<a href="https://wa.me/91${esc(waDigits)}" target="_blank" rel="noopener" class="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition">💬 WA</a>` : ''}
            <button type="button" onclick="FixflyAdmin.toggleEngineerActiveQuick('${esc(e.id)}')" class="px-2.5 py-2 rounded-xl ${isActive ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200' : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'} text-[11px] font-bold cursor-pointer transition">${isActive ? 'Disable' : 'Activate'}</button>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" onclick="FixflyAdmin.openEngineerModal('${esc(e.id)}')" class="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#0B1F3A] to-[#087CD6] hover:opacity-95 text-white text-[11px] font-extrabold shadow-xs cursor-pointer transition active:scale-95">✏️ Edit Details</button>
            <button type="button" onclick="FixflyAdmin.openDeleteEngineerModal('${esc(e.id)}')" aria-label="Delete Engineer" class="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-bold cursor-pointer transition">🗑</button>
          </div>
        </div>
      </div>`;
  }

  function renderEngineersTab() {
    const el = document.getElementById('ops-admin-content');
    const list = STATE.engineers || [];
    const activeCount = list.filter(e => e.active !== false).length;
    const emailReadyCount = list.filter(e => Boolean(String(e.email || '').trim())).length;
    const pinReadyCount = list.filter(e => Boolean(e.hasCredentials)).length;
    const missingEmailCount = list.length - emailReadyCount;

    el.innerHTML = `
      <div class="space-y-4">
        ${backToMoreBar('Engineers & Staff')}

        <!-- Summary Hero Header -->
        <div class="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0B1F3A] via-[#123A6F] to-[#087CD6] text-white p-5 shadow-lg space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="space-y-0.5 min-w-0">
              <p class="text-[10px] font-extrabold uppercase tracking-[0.16em] text-sky-200">Fixfly Vendor Team</p>
              <h2 class="text-xl font-extrabold font-heading">Engineers &amp; Staff (${list.length})</h2>
              <p class="text-[11px] text-sky-100/90">Manage full profile, email alerts, mobile Login ID, 4-digit PIN, skills &amp; status.</p>
            </div>
            <button type="button" id="eng-add-new-btn" onclick="FixflyAdmin.openEngineerModal('')" class="px-4 py-2.5 rounded-2xl bg-white hover:bg-sky-50 text-brandNavy font-extrabold text-xs shadow-md cursor-pointer transition active:scale-95 shrink-0">+ Add Engineer</button>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div class="rounded-2xl bg-white/12 border border-white/15 px-3 py-2">
              <span class="text-[10px] text-sky-200 font-bold block">Total Team</span>
              <strong class="text-lg font-extrabold font-heading">${list.length}</strong>
            </div>
            <div class="rounded-2xl bg-emerald-400/20 border border-emerald-300/25 px-3 py-2">
              <span class="text-[10px] text-emerald-100 font-bold block">Active</span>
              <strong class="text-lg font-extrabold font-heading">${activeCount}</strong>
            </div>
            <div class="rounded-2xl ${missingEmailCount > 0 ? 'bg-amber-400/25 border-amber-300/35' : 'bg-white/12 border-white/15'} px-3 py-2">
              <span class="text-[10px] text-sky-100 font-bold block">Email Ready</span>
              <strong class="text-lg font-extrabold font-heading">${emailReadyCount}/${list.length}</strong>
            </div>
            <div class="rounded-2xl bg-white/12 border border-white/15 px-3 py-2">
              <span class="text-[10px] text-sky-200 font-bold block">PIN Set</span>
              <strong class="text-lg font-extrabold font-heading">${pinReadyCount}/${list.length}</strong>
            </div>
          </div>
        </div>

        <!-- Live Search Bar -->
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative flex-1 min-w-[200px]">
            <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">🔍</span>
            <input type="search" id="eng-search-input" oninput="FixflyAdmin.filterEngineersList(this.value)" placeholder="Search engineer name, mobile, email, city, area..." class="w-full bg-white border border-slate-200 focus:border-brandBlue rounded-2xl pl-9 pr-3 py-2.5 text-xs outline-none shadow-2xs">
          </div>
        </div>

        ${list.length === 0
          ? `<div class="bg-white rounded-3xl p-8 border border-slate-200 text-center space-y-3">
               <div class="text-3xl">👷</div>
               <h3 class="text-base font-extrabold text-brandNavy font-heading">No Engineers Added Yet</h3>
               <p class="text-xs text-slate-500">Add your first technician with email and 4-digit PIN to start assigning tasks.</p>
               <button type="button" onclick="FixflyAdmin.openEngineerModal('')" class="px-5 py-2.5 rounded-2xl bg-brandBlue text-white text-xs font-extrabold cursor-pointer">+ Add First Engineer</button>
             </div>`
          : `<div id="eng-cards-grid" class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">${list.map(renderEngineerCardHtml).join('')}</div>
             <div id="eng-search-empty" class="hidden bg-white rounded-3xl p-6 border border-slate-200 text-center text-xs text-slate-500">No engineers match your search.</div>`}
      </div>`;
  }

  function filterEngineersList(rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    const cards = Array.from(document.querySelectorAll('[data-eng-card]'));
    let visible = 0;
    for (const card of cards) {
      const hay = String(card.getAttribute('data-eng-search') || '');
      const show = !q || hay.includes(q);
      card.classList.toggle('hidden', !show);
      if (show) visible += 1;
    }
    const emptyEl = document.getElementById('eng-search-empty');
    if (emptyEl) emptyEl.classList.toggle('hidden', visible > 0);
  }

  function openEngineerModal(id) {
    const e = id ? (STATE.engineers || []).find(x => x.id === id) : null;
    const isEdit = Boolean(e);
    const loginDigits = e ? sanitizeEngPhone10(e.phone || e.loginId || '') : '';
    const waDigits = e ? sanitizeEngPhone10(e.whatsappNumber || '') : '';
    const activeChecked = e ? (e.active !== false) : true;

    openModalShell(`
      <div id="engineer-edit-modal" class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <!-- Colorful Gradient Header -->
        <div class="bg-gradient-to-r from-[#0B1F3A] via-[#123A6F] to-[#087CD6] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <p class="text-[10px] font-extrabold uppercase tracking-[0.14em] text-sky-200">${isEdit ? 'Edit Technician Profile' : 'New Technician Profile'}</p>
            <h3 class="text-base sm:text-lg font-extrabold font-heading truncate">${isEdit ? `✏️ ${esc(e.name || 'Edit Engineer')}` : '➕ Add New Engineer'}</h3>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold flex items-center justify-center shrink-0 cursor-pointer">✕</button>
        </div>

        <form id="ops-eng-form" onsubmit="FixflyAdmin.saveEngineer(event)" class="flex flex-col flex-1 min-h-0">
          <input type="hidden" id="eng-id" value="${esc(e ? e.id : '')}">
          <div class="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 text-xs">

            <!-- Section 1: Identity & Contact -->
            <div class="rounded-2xl border border-blue-100 bg-blue-50/40 p-3.5 space-y-3">
              <div class="text-[10px] font-extrabold uppercase tracking-wider text-brandBlue flex items-center gap-1.5">
                <span>👤</span><span>Basic &amp; Contact Details</span>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Full Name *</label>
                  <input type="text" id="eng-name" required value="${esc(e ? (e.name || '') : '')}" placeholder="e.g. Rahul Sharma" class="w-full bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none">
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Designation / Role</label>
                  <input type="text" id="eng-designation" value="${esc(e ? (e.designation || '') : '')}" placeholder="e.g. Senior Laptop Engineer" class="w-full bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none">
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Mobile / Login ID * <span class="text-slate-400 font-normal">(10 digits)</span></label>
                  <input type="tel" id="eng-phone" inputmode="numeric" required value="${esc(loginDigits)}" oninput="this.value=this.value.replace(/\\D+/g,'').replace(/^91(?=.{10})/,'').replace(/^0(?=.{10})/,'').slice(0,10)" placeholder="9876543210" class="w-full bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 font-mono font-bold text-brandNavy outline-none">
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Alternate WhatsApp <span class="text-slate-400 font-normal">(Optional)</span></label>
                  <input type="tel" id="eng-whatsapp" inputmode="numeric" value="${esc(waDigits)}" oninput="this.value=this.value.replace(/\\D+/g,'').replace(/^91(?=.{10})/,'').replace(/^0(?=.{10})/,'').slice(0,10)" placeholder="Same as mobile if blank" class="w-full bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 font-mono outline-none">
                </div>
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <label class="font-bold text-slate-700">Engineer Email <span class="text-emerald-700 font-semibold">(Auto task assignment alerts)</span></label>
                  ${isEdit && e.email ? `<button type="button" onclick="const el=document.getElementById('eng-email'); if(el){el.value=''; el.focus();}" class="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer">Clear</button>` : ''}
                </div>
                <input type="email" id="eng-email" value="${esc(e ? (e.email || '') : '')}" placeholder="engineer@gmail.com" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 font-semibold outline-none">
                <p class="text-[10px] text-slate-500 mt-1">Task assignment template + "View Task" button email is sent directly to this address.</p>
              </div>
            </div>

            <!-- Section 2: Login Security (4-Digit PIN) -->
            <div class="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5"><span>🔐</span><span>Vendor App 4-Digit Login PIN</span></span>
                <div class="flex items-center gap-1.5">
                  <button type="button" onclick="FixflyAdmin.generateRandomEngineerPin()" class="px-2 py-1 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-indigo-700 text-[10px] font-extrabold cursor-pointer">🎲 Random PIN</button>
                  <button type="button" onclick="FixflyAdmin.toggleEngineerPinVisibility()" id="eng-pin-eye-btn" class="px-2 py-1 rounded-lg bg-white border border-indigo-200 hover:bg-indigo-100 text-slate-700 text-[10px] font-extrabold cursor-pointer">👁 Show</button>
                </div>
              </div>
              <input type="password" id="eng-password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="new-password" oninput="this.value=this.value.replace(/\\D+/g,'').slice(0,4)" placeholder="${isEdit && e.hasCredentials ? '•••• (leave blank to keep current)' : 'Enter 4 digits e.g. 4589'}" class="w-full bg-white border border-indigo-300 focus:border-indigo-500 rounded-xl px-3 py-2.5 font-mono text-sm tracking-[0.4em] font-extrabold text-brandNavy outline-none">
              <p id="eng-pwd-hint" class="text-[10px] text-indigo-900/80">${isEdit && e.hasCredentials ? 'Leave blank to keep existing 4-digit PIN. Enter 4 new digits to reset it.' : 'Required for new engineers • exactly 4 numeric digits (0-9).'}</p>
            </div>

            <!-- Section 3: Location, Skills & Experience -->
            <div class="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-3">
              <div class="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                <span>🗺️</span><span>Work Area, Skills &amp; Profile</span>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">City</label>
                  <input type="text" id="eng-city" value="${esc(e ? (e.city || '') : '')}" placeholder="Mumbai / Navi Mumbai" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 outline-none">
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Experience</label>
                  <input type="text" id="eng-experience" value="${esc(e ? (e.experience || '') : '')}" placeholder="e.g. 5 Years" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 outline-none">
                </div>
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Specialty / Skills</label>
                <input type="text" id="eng-spec" value="${esc(e ? (e.specialty || '') : '')}" placeholder="Laptop, MacBook, Chip-Level & Gaming PC" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Service Areas / Pincodes</label>
                <input type="text" id="eng-service-area" value="${esc(e ? (e.serviceArea || '') : '')}" placeholder="e.g. Kharghar, Kamothe, Panvel, Taloja" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 outline-none">
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Base / Full Address</label>
                <input type="text" id="eng-address" value="${esc(e ? (e.address || '') : '')}" placeholder="Flat / Shop, Area, Landmark, City" class="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 outline-none">
              </div>
            </div>

            <!-- Section 4: Status & Admin Notes -->
            <div class="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <label class="flex items-center gap-2.5 font-extrabold text-brandNavy bg-white border border-slate-200 rounded-xl px-3 py-2.5 cursor-pointer">
                  <input type="checkbox" id="eng-active" ${activeChecked ? 'checked' : ''} class="w-4 h-4 accent-emerald-600">
                  <span>Active Technician</span>
                </label>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Joining Date</label>
                  <input type="date" id="eng-joined-date" value="${esc(e ? (e.joinedDate || '') : '')}" class="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 outline-none">
                </div>
              </div>
              <div>
                <label class="block font-bold text-slate-700 mb-1">Internal Admin Notes <span class="text-slate-400 font-normal">(Private — hidden from Vendor)</span></label>
                <textarea id="eng-notes" rows="2" maxlength="1000" placeholder="ID proof verified, tool kit issued, preferred shift..." class="w-full bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none resize-y break-words [overflow-wrap:anywhere]">${esc(e ? (e.notes || '') : '')}</textarea>
              </div>
            </div>
          </div>

          <!-- Sticky Footer Actions -->
          <div class="px-4 sm:px-5 py-3.5 bg-white border-t border-slate-200 flex gap-2.5 shrink-0">
            <button type="button" onclick="FixflyAdmin.closeModal()" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer">Cancel</button>
            <button type="submit" id="eng-save-submit-btn" class="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#0B1F3A] to-[#087CD6] hover:opacity-95 text-white font-extrabold text-xs shadow-md cursor-pointer transition active:scale-[0.98]">${isEdit ? '💾 Save All Changes' : '➕ Create Engineer Profile'}</button>
          </div>
        </form>
      </div>`);
  }

  function generateRandomEngineerPin() {
    const el = document.getElementById('eng-password');
    if (!el) return;
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    el.type = 'text';
    el.value = pin;
    const btn = document.getElementById('eng-pin-eye-btn');
    if (btn) btn.textContent = '🙈 Hide';
    showToast(`Generated 4-digit PIN: ${pin} — share with engineer after saving.`);
  }

  function toggleEngineerPinVisibility() {
    const el = document.getElementById('eng-password');
    const btn = document.getElementById('eng-pin-eye-btn');
    if (!el) return;
    const showing = el.type === 'text';
    el.type = showing ? 'password' : 'text';
    if (btn) btn.textContent = showing ? '👁 Show' : '🙈 Hide';
  }

  function editEngineer(id) {
    openEngineerModal(id);
  }

  async function saveEngineer(event) {
    event.preventDefault();
    const id = (document.getElementById('eng-id')?.value || '').trim() || undefined;
    const name = (document.getElementById('eng-name')?.value || '').trim();
    const phone = sanitizeEngPhone10(document.getElementById('eng-phone')?.value || '');
    const whatsappRaw = (document.getElementById('eng-whatsapp')?.value || '').trim();
    const whatsappNumber = whatsappRaw ? sanitizeEngPhone10(whatsappRaw) : '';
    const rawPin = (document.getElementById('eng-password')?.value || '').trim();
    const email = (document.getElementById('eng-email')?.value || '').trim();
    const city = (document.getElementById('eng-city')?.value || '').trim();
    const specialty = (document.getElementById('eng-spec')?.value || '').trim();
    const designation = (document.getElementById('eng-designation')?.value || '').trim();
    const experience = (document.getElementById('eng-experience')?.value || '').trim();
    const serviceArea = (document.getElementById('eng-service-area')?.value || '').trim();
    const address = (document.getElementById('eng-address')?.value || '').trim();
    const joinedDate = (document.getElementById('eng-joined-date')?.value || '').trim();
    const notes = (document.getElementById('eng-notes')?.value || '').trim();
    const active = document.getElementById('eng-active') ? document.getElementById('eng-active').checked : true;

    if (!name) {
      showToast('Engineer name is required.', true);
      return;
    }
    if (phone.length < 10) {
      showToast('Enter a valid 10-digit mobile number for Vendor Login ID.', true);
      return;
    }
    if (whatsappRaw && whatsappNumber.length < 10) {
      showToast('Alternate WhatsApp number must be 10 digits (or leave blank).', true);
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast('Please enter a valid engineer email address.', true);
      return;
    }
    if ((!id && !rawPin) || (rawPin && !/^\d{4}$/.test(rawPin))) {
      showToast('Vendor Login PIN must be exactly 4 numeric digits (0-9).', true);
      return;
    }

    const submitBtn = document.getElementById('eng-save-submit-btn');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Saving...'; }

    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_engineer',
          id,
          name,
          phone,
          whatsappNumber,
          email,
          pin: rawPin || undefined,
          password: rawPin || undefined,
          city,
          specialty,
          designation,
          experience,
          serviceArea,
          address,
          joinedDate,
          notes,
          active
        })
      });
      if (res && res.engineer) {
        const idx = STATE.engineers.findIndex(x => x.id === res.engineer.id);
        if (idx >= 0) STATE.engineers[idx] = res.engineer;
        else STATE.engineers.push(res.engineer);
      }
      closeModal();
      showToast(rawPin
        ? (id ? 'Engineer details & 4-digit PIN updated!' : 'Engineer created with 4-digit PIN!')
        : 'Engineer details saved successfully!');
      if (STATE.activeTab === 'engineers') {
        renderEngineersTab();
      } else {
        await switchOpsTab('engineers', { fresh: true }).catch(() => {});
      }
    } catch (e) {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = id ? '💾 Save All Changes' : '➕ Create Engineer Profile'; }
      showToast(e.message, true);
    }
  }

  async function toggleEngineerActiveQuick(id) {
    const e = (STATE.engineers || []).find(x => x.id === id);
    if (!e) return;
    const nextActive = e.active === false;
    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_engineer',
          id: e.id,
          name: e.name,
          phone: e.phone || e.loginId,
          email: e.email,
          city: e.city,
          specialty: e.specialty,
          active: nextActive
        })
      });
      if (res && res.engineer) {
        const idx = STATE.engineers.findIndex(x => x.id === id);
        if (idx >= 0) STATE.engineers[idx] = res.engineer;
      }
      showToast(`${e.name} marked ${nextActive ? 'Active ✓' : 'Inactive'}.`);
      renderEngineersTab();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function openDeleteEngineerModal(id) {
    const e = (STATE.engineers || []).find(x => x.id === id);
    if (!e) return;
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center text-lg font-extrabold shrink-0">🗑</div>
          <div class="min-w-0">
            <h3 class="text-base font-extrabold text-brandNavy font-heading">Remove Engineer?</h3>
            <p class="text-xs text-slate-500 mt-0.5 break-words [overflow-wrap:anywhere]">Are you sure you want to remove <strong>${esc(e.name)}</strong> (${esc(e.phone || e.loginId || '')})? Past completed task records will remain safe.</p>
          </div>
        </div>
        <div class="flex gap-2">
          <button type="button" onclick="FixflyAdmin.closeModal()" class="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer">Cancel</button>
          <button type="button" onclick="FixflyAdmin.deleteEngineer('${esc(e.id)}', true)" class="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs cursor-pointer">Yes, Remove</button>
        </div>
      </div>`);
  }

  async function deleteEngineer(id, skipConfirm = false) {
    if (!skipConfirm && !confirm('Remove this engineer profile?')) return;
    try {
      await apiFetch('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'delete_engineer', id }) });
      STATE.engineers = (STATE.engineers || []).filter(x => x.id !== id);
      closeModal();
      showToast('Engineer removed.');
      renderEngineersTab();
    } catch (e) { showToast(e.message, true); }
  }

  function renderAmcTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="space-y-4">
        ${backToMoreBar('AMC Enquiries')}
        <div class="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-lg font-extrabold text-brandNavy font-heading">AMC Enquiries (${STATE.amcEnquiries.length})</h2>
            <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-brandBlue border border-blue-200">Corporate &amp; Home Leads</span>
          </div>
          ${STATE.amcEnquiries.length === 0
            ? '<div class="text-sm text-slate-500 py-8 text-center">No AMC enquiries received yet.</div>'
            : `<div class="space-y-3">${STATE.amcEnquiries.map(q => `
                <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 border-l-4 ${q.status === 'New' ? 'border-l-rose-500' : (q.status === 'Active' ? 'border-l-emerald-500' : 'border-l-brandBlue')} space-y-2 text-xs">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div class="font-extrabold text-brandNavy text-sm">${esc(q.name)} ${q.companyName ? '— ' + esc(q.companyName) : ''}</div>
                      <div class="text-slate-600">${esc(q.phone)} ${q.email ? '• ' + esc(q.email) : ''} • ${esc(q.city)} • <strong>${esc(q.deviceCount)}</strong></div>
                    </div>
                    <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass(q.status)}">${esc(q.status)}</span>
                  </div>
                  ${q.notes ? `<div class="text-slate-700 bg-white border border-slate-200 rounded-xl px-3 py-2"><strong>Notes:</strong> ${esc(q.notes)}</div>` : ''}
                  <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                    <select id="amc-st-${esc(q.id)}" class="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold">
                      ${['New', 'Contacted', 'Quoted', 'Active', 'Closed'].map(st => `<option value="${st}" ${q.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                    </select>
                    <input type="text" id="amc-note-${esc(q.id)}" value="${esc(q.adminNotes || '')}" placeholder="Internal admin note..." class="flex-1 min-w-[160px] bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs">
                    <button type="button" onclick="FixflyAdmin.updateAmc('${esc(q.id)}')" class="px-3.5 py-1.5 rounded-lg bg-brandBlue hover:bg-[#0665af] text-white font-bold cursor-pointer">Update</button>
                    <button type="button" onclick="FixflyAdmin.openDeleteAmcModal('${esc(q.id)}')" class="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold cursor-pointer">🗑 Delete</button>
                  </div>
                </div>`).join('')}</div>`}
        </div>
      </div>`;
  }

  async function updateAmc(id) {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'update_amc',
          id,
          status: document.getElementById('amc-st-' + id).value,
          adminNotes: document.getElementById('amc-note-' + id).value
        })
      });
      showToast('AMC enquiry updated.');
      await switchOpsTab('amc', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  function openDeleteAmcModal(id) {
    const q = (STATE.amcEnquiries || []).find(x => x.id === id);
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-sm w-full p-5 shadow-2xl border border-rose-200 space-y-4">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-extrabold text-rose-700 font-heading">Delete AMC Enquiry?</h3>
            <p class="text-xs text-slate-600 mt-1">Permanently remove enquiry from <strong>${esc((q && q.name) || id)}</strong>? This cannot be undone.</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 font-bold cursor-pointer">✕</button>
        </div>
        <div class="flex gap-2">
          <button type="button" onclick="FixflyAdmin.closeModal()" class="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer">Cancel</button>
          <button type="button" onclick="FixflyAdmin.deleteAmc('${esc(id)}')" class="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer">Delete Forever</button>
        </div>
      </div>`);
  }

  async function deleteAmc(id) {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_amc', id })
      });
      closeModal();
      STATE.amcEnquiries = (STATE.amcEnquiries || []).filter(x => x.id !== id);
      STATE.newAmcCount = STATE.amcEnquiries.filter(q => (q.status || 'New') === 'New').length;
      renderDesktopSidebar();
      renderAmcTab();
      showToast('AMC enquiry deleted ✓');
    } catch (e) { showToast(e.message, true); }
  }

  function renderReportsAndWarrantyTab() {
    const el = document.getElementById('ops-admin-content');
    const rep = STATE.reports || {};
    const t = rep.totals || {};

    el.innerHTML = `
      <div class="space-y-4">
        ${backToMoreBar('Reports, Warranty Claims & Delivery Logs')}
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-lg font-extrabold text-brandNavy font-heading">Revenue Summary (INR)</h2>
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <input type="date" id="rep-from" value="${esc(STATE.reportFilters.dateFrom)}" class="bg-slate-50 border border-slate-300 rounded-xl px-2 py-1.5">
              <span>to</span>
              <input type="date" id="rep-to" value="${esc(STATE.reportFilters.dateTo)}" class="bg-slate-50 border border-slate-300 rounded-xl px-2 py-1.5">
              <button type="button" onclick="FixflyAdmin.applyReportFilters()" class="px-3 py-1.5 rounded-xl bg-brandBlue text-white font-bold">Apply</button>
            </div>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Total Billed</div><div class="text-lg font-extrabold text-brandNavy">${esc(formatInr(t.totalBilled || 0))}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Received</div><div class="text-lg font-extrabold text-emerald-700">${esc(formatInr(t.totalReceived || 0))}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Outstanding</div><div class="text-lg font-extrabold text-rose-600">${esc(formatInr(t.totalOutstanding || 0))}</div></div>
          </div>
        </div>

        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-base font-extrabold text-brandNavy font-heading">Warranty Claims (${STATE.warrantyClaims.length})</h2>
          ${STATE.warrantyClaims.length === 0
            ? '<div class="text-xs text-slate-500 py-2">No warranty claims yet.</div>'
            : `<div class="space-y-2.5">${STATE.warrantyClaims.map(c => `
                <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                  <div class="flex items-start justify-between gap-2">
                    <div class="font-extrabold text-brandNavy">${esc(c.claimCode)} — ${esc(c.coveredItemName)}</div>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(c.status)}">${esc(c.status)}</span>
                  </div>
                  <div class="text-slate-600">Original Booking: <strong class="font-mono text-brandNavy">${esc(c.bookingCode)}</strong> • ${esc(c.customerName)} — ${esc(c.claimReason)}</div>
                  ${c.supportBookingCode ? `<div class="text-[11px] font-bold text-emerald-700">🛡️ Support Booking Created: <span class="font-mono">${esc(c.supportBookingCode)}</span></div>` : ''}
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="FixflyAdmin.openClaimReviewModal('${esc(c.id)}')" class="px-3 py-1.5 rounded-xl bg-brandBlue text-white font-bold cursor-pointer">Review Claim</button>
                    ${c.supportBookingId ? `<button type="button" onclick="FixflyAdmin.openBookingFromAlert('${esc(c.supportBookingId)}')" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer">Open Support Booking →</button>` : ''}
                  </div>
                </div>`).join('')}</div>`}
        </div>

        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 overflow-x-auto">
          <h2 class="text-base font-extrabold text-brandNavy font-heading">WhatsApp (Fast2SMS) &amp; Email Notification Logs (${STATE.notificationLogs.length})</h2>
          ${STATE.notificationLogs.length === 0
            ? '<div class="text-xs text-slate-500 py-2">No notifications triggered yet.</div>'
            : `<div class="space-y-2">${STATE.notificationLogs.slice(0, 40).map(l => `
                <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-brandNavy flex flex-wrap items-center gap-1.5">
                      <span class="uppercase">${esc(l.channel)}</span>
                      ${l.provider ? `<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-extrabold">${esc(l.provider)}</span>` : ''}
                      <span>→ ${esc(l.recipient)}</span>
                      ${l.messageId ? `<span class="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">ID: ${esc(l.messageId)}</span>` : ''}
                    </div>
                    <div class="text-[11px] text-slate-500 truncate max-w-md mt-0.5">${esc(l.error || (l.providerMessageId ? ('Request ID: ' + l.providerMessageId) : '') || l.templateName || l.templateKey)}</div>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(l.status)}">${esc(l.status)}</span>
                    ${l.status !== 'sent' ? `<button type="button" onclick="FixflyAdmin.retryNotification('${esc(l.id)}')" class="px-2.5 py-1 rounded-lg bg-brandBlue text-white font-bold cursor-pointer">Retry</button>` : ''}
                    ${l.fallbackUrl ? `<a href="${esc(l.fallbackUrl)}" target="_blank" rel="noopener" class="px-2.5 py-1 rounded-lg bg-[#25D366] text-white font-bold">wa.me</a>` : ''}
                  </div>
                </div>`).join('')}</div>`}
        </div>
      </div>`;
  }

  function applyReportFilters() {
    STATE.reportFilters.dateFrom = (document.getElementById('rep-from') || {}).value || '';
    STATE.reportFilters.dateTo = (document.getElementById('rep-to') || {}).value || '';
    switchOpsTab('reports');
  }

  async function retryNotification(logId) {
    try {
      const res = await apiFetch('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'retry_notification', logId }) });
      showToast('Retry completed — status: ' + (res.log && res.log.status));
      await switchOpsTab('reports');
    } catch (e) { showToast(e.message, true); }
  }

  function ensureWaTemplatesDraft() {
    const ic = STATE.integrationConfig || {};
    const list = Array.isArray(ic.whatsappTemplates) ? ic.whatsappTemplates : [];
    if (!STATE.waTemplatesDraft || typeof STATE.waTemplatesDraft !== 'object') {
      STATE.waTemplatesDraft = {};
    }
    for (const tpl of list) {
      if (!STATE.waTemplatesDraft[tpl.key]) {
        STATE.waTemplatesDraft[tpl.key] = {
          enabled: tpl.enabled !== false,
          messageId: tpl.messageId || '',
          variables: Array.isArray(tpl.variables) ? tpl.variables.slice() : (Array.isArray(tpl.defaultVariables) ? tpl.defaultVariables.slice() : []),
          buttonUrlParam: tpl.buttonUrlParam || tpl.defaultButtonUrlParam || 'bookingTrackCode'
        };
      }
    }
    return list;
  }

  function syncWaTemplatesDraftFromDom() {
    const ic = STATE.integrationConfig || {};
    const list = Array.isArray(ic.whatsappTemplates) ? ic.whatsappTemplates : [];
    ensureWaTemplatesDraft();
    for (const tpl of list) {
      const msgEl = document.getElementById('wa-tpl-msgid-' + tpl.key);
      const enEl = document.getElementById('wa-tpl-enabled-' + tpl.key);
      const btnEl = document.getElementById('wa-tpl-btnparam-' + tpl.key);
      if (msgEl) STATE.waTemplatesDraft[tpl.key].messageId = String(msgEl.value || '').trim();
      if (enEl) STATE.waTemplatesDraft[tpl.key].enabled = Boolean(enEl.checked);
      if (btnEl) STATE.waTemplatesDraft[tpl.key].buttonUrlParam = String(btnEl.value || '').trim() || 'bookingTrackCode';
    }
  }

  function toggleWaTemplate(key, enabled) {
    syncWaTemplatesDraftFromDom();
    if (!STATE.waTemplatesDraft[key]) return;
    STATE.waTemplatesDraft[key].enabled = Boolean(enabled);
  }

  function setWaTemplateButtonParam(key, paramKey) {
    syncWaTemplatesDraftFromDom();
    if (!STATE.waTemplatesDraft[key]) return;
    STATE.waTemplatesDraft[key].buttonUrlParam = String(paramKey || '').trim() || 'bookingTrackCode';
    renderSettingsTab();
  }

  function addWaTemplateVar(key) {
    syncWaTemplatesDraftFromDom();
    const sel = document.getElementById('wa-tpl-var-select-' + key);
    const varKey = sel ? String(sel.value || '').trim() : '';
    if (!varKey || !STATE.waTemplatesDraft[key]) return;
    STATE.waTemplatesDraft[key].variables.push(varKey);
    renderSettingsTab();
  }

  function removeWaTemplateVar(key, idx) {
    syncWaTemplatesDraftFromDom();
    if (!STATE.waTemplatesDraft[key]) return;
    STATE.waTemplatesDraft[key].variables.splice(Number(idx), 1);
    renderSettingsTab();
  }

  function moveWaTemplateVar(key, idx, dir) {
    syncWaTemplatesDraftFromDom();
    const arr = STATE.waTemplatesDraft[key] && STATE.waTemplatesDraft[key].variables;
    if (!arr) return;
    const i = Number(idx);
    const next = i + Number(dir);
    if (next < 0 || next >= arr.length) return;
    const tmp = arr[i];
    arr[i] = arr[next];
    arr[next] = tmp;
    renderSettingsTab();
  }

  function resetWaTemplateVars(key) {
    syncWaTemplatesDraftFromDom();
    const ic = STATE.integrationConfig || {};
    const list = Array.isArray(ic.whatsappTemplates) ? ic.whatsappTemplates : [];
    const spec = list.find(t => t.key === key);
    if (!spec || !STATE.waTemplatesDraft[key]) return;
    STATE.waTemplatesDraft[key].variables = Array.isArray(spec.defaultVariables) ? spec.defaultVariables.slice() : [];
    STATE.waTemplatesDraft[key].buttonUrlParam = spec.defaultButtonUrlParam || 'bookingTrackCode';
    renderSettingsTab();
  }

  function renderTestWaResponseHtml() {
    const res = STATE.lastTestWaResult;
    if (!res) {
      return '<div class="text-[11px] text-slate-400">Select one of the 6 approved templates, enter a 10-digit WhatsApp number, and click <strong>Send Test WA</strong> to inspect the live Fast2SMS API response.</div>';
    }
    const isSent = res.status === 'sent';
    const badgeCls = isSent
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : 'bg-rose-100 text-rose-800 border-rose-300';
    const badgeLabel = isSent ? 'ACCEPTED BY FAST2SMS QUEUE ✓' : (res.status === 'pending_config' ? 'PENDING CONFIG' : 'FAILED ✕');
    const varsCount = Array.isArray(res.variablesSent) ? res.variablesSent.length : 0;
    const jsonPreview = res.apiResponse
      ? JSON.stringify(res.apiResponse, null, 2)
      : JSON.stringify({ status: res.status, messageId: res.messageId || '', error: res.error || '' }, null, 2);

    return `
      <div class="p-3 rounded-2xl border ${isSent ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50/70 border-rose-200'} space-y-2 text-[11px]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeCls}">${badgeLabel}</span>
          <span class="font-mono text-[10px] text-slate-600">
            ${res.httpStatus ? ('HTTP ' + esc(res.httpStatus)) : ''}${res.providerMessageId ? (' • Req ID: ' + esc(res.providerMessageId)) : ''}${res.messageId ? (' • Msg ID: ' + esc(res.messageId)) : ''}
          </span>
        </div>
        ${res.error ? `<div class="font-bold text-rose-800">${esc(res.error)}</div>` : `<div class="font-bold text-emerald-800">Fast2SMS accepted template "${esc(res.templateKey || '')}" for ${esc(res.recipient || '')} (${varsCount} variable${varsCount === 1 ? '' : 's'} sent • Phone Number ID: ${esc(res.phoneNumberIdUsed || 'Default')}).</div>`}
        ${varsCount ? `<div class="text-[10px] text-slate-600 break-all"><span class="font-bold">variables_values Sent (${varsCount}):</span> <span class="font-mono">${esc(res.variablesSent.join(' | '))}</span></div>` : '<div class="text-[10px] text-slate-600"><span class="font-bold">variables_values Sent:</span> None (0 variables)</div>'}
        ${res.buttonUrlParamValue ? `<div class="text-[10px] text-emerald-900 break-all"><span class="font-bold">View My Booking Button Param (${esc(res.buttonUrlParam || 'bookingTrackCode')}):</span> <span class="font-mono">${esc(res.buttonUrlParamValue)}</span>${res.buttonResolvedUrl ? ` → <span class="underline">${esc(res.buttonResolvedUrl)}</span>` : ''}</div>` : ''}
        ${isSent ? `<div class="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[10px] text-amber-900 leading-relaxed"><strong>If Fast2SMS Delivery Report shows "Failed / Unknown API error: ([])":</strong><br>1) Match exact count of <code class="font-mono">{{1}}..{{N}}</code> in your approved Fast2SMS template (currently sending <strong>${varsCount}</strong>). If your button URL is static or has no <code class="font-mono">{{1}}</code>, set URL Button Parameter to <strong>None</strong>.<br>2) Add your <strong>Fast2SMS Phone Number ID</strong> above (from Fast2SMS → WhatsApp → Numbers).<br>3) Confirm Meta Business Manager has an active payment method &amp; your Fast2SMS WhatsApp number status is <strong>Connected</strong>.</div>` : ''}
        <pre class="bg-brandNavy text-emerald-200 rounded-xl p-2.5 text-[10px] overflow-x-auto max-h-40 font-mono leading-relaxed">${esc(jsonPreview)}</pre>
      </div>`;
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

  function buildDefaultSignatureFromBusinessInfo(settings) {
    const biz = settings && typeof settings === 'object' ? settings : (STATE.settings || {});
    const defaultAddress = 'Gala No. 1, Vishwakarma Apartment, Near Shiv Temple, Kokari Agar, Antop Hill, Sion, Mumbai – 400022';
    const address = String(biz.registeredAddress || defaultAddress).trim();
    return {
      enabled: true,
      layout: 'side-by-side',
      accentColor: '#0879D1',
      logoRemoved: false,
      logoUrl: '/fixfly-logo-transparent.png',
      businessName: String(biz.businessName || 'Fixfly Innovations Pvt. Ltd.').trim(),
      roleTagline: 'We Fix – You Fly',
      phone: String(biz.helplinePhone || '+91 9931354354').trim(),
      supportPhone: String(biz.landlinePhone || '022-6964-7030').trim(),
      email: String(biz.supportEmail || 'info@fixfly.in').trim(),
      website: 'fixfly.in',
      city: extractCityFromAddress(address),
      address
    };
  }

  function mergeSignatureWithDefaults(savedSig, settings) {
    const defaults = buildDefaultSignatureFromBusinessInfo(settings);
    const s = savedSig && typeof savedSig === 'object' ? savedSig : {};
    const pick = (key) => {
      const val = s[key];
      return (val !== undefined && val !== null && String(val).trim() !== '') ? String(val).trim() : defaults[key];
    };
    const logoRemoved = Boolean(s.logoRemoved);
    return {
      enabled: s.enabled !== false,
      layout: ['side-by-side', 'stacked', 'minimal'].includes(s.layout) ? s.layout : defaults.layout,
      accentColor: /^#[0-9a-fA-F]{3,8}$/.test(String(s.accentColor || '')) ? String(s.accentColor) : defaults.accentColor,
      logoRemoved,
      logoUrl: logoRemoved ? '' : pick('logoUrl'),
      businessName: pick('businessName'),
      roleTagline: pick('roleTagline'),
      phone: pick('phone'),
      supportPhone: pick('supportPhone'),
      email: pick('email'),
      website: pick('website'),
      city: pick('city'),
      address: pick('address')
    };
  }

  function ensureEmailSignatureDraft() {
    if (!STATE.emailSignatureDraft || typeof STATE.emailSignatureDraft !== 'object') {
      const saved = (STATE.integrationConfig && STATE.integrationConfig.emailSignature) || {};
      STATE.emailSignatureDraft = mergeSignatureWithDefaults(saved, STATE.settings);
    }
    return STATE.emailSignatureDraft;
  }

  function resetSigFromBusinessInfo() {
    const prev = ensureEmailSignatureDraft();
    const defaults = buildDefaultSignatureFromBusinessInfo(STATE.settings);
    STATE.emailSignatureDraft = Object.assign({}, defaults, {
      enabled: prev.enabled !== false,
      layout: prev.layout || defaults.layout,
      accentColor: prev.accentColor || defaults.accentColor
    });
    renderSettingsTab();
    showToast('Signature auto-filled from Business Information ✓ Click Save to apply.');
  }

  function renderSignaturePreviewHtml(sig) {
    const s = sig || ensureEmailSignatureDraft();
    const color = /^#[0-9a-fA-F]{3,8}$/.test(String(s.accentColor || '')) ? s.accentColor : '#0879D1';
    const layout = ['side-by-side', 'stacked', 'minimal'].includes(s.layout) ? s.layout : 'side-by-side';
    const name = esc(s.businessName || 'Fixfly Innovations Pvt. Ltd.');
    const role = esc(s.roleTagline || '');
    const phone = esc(s.phone || '');
    const supportRaw = String(s.supportPhone || '').trim();
    const supportPhone = (supportRaw && supportRaw !== String(s.phone || '').trim()) ? esc(supportRaw) : '';
    const email = esc(s.email || '');
    const website = esc(s.website || '');
    const cityRaw = String(s.city || '').trim();
    const addrRaw = String(s.address || '').trim();
    let locText = addrRaw;
    if (cityRaw) {
      const cityToken = cityRaw.split(',')[0].trim();
      if (!locText) locText = cityRaw;
      else if (cityToken && !locText.toLowerCase().includes(cityToken.toLowerCase())) locText = `${locText}, ${cityRaw}`;
    }
    const address = esc(locText);
    const logoUrl = s.logoRemoved ? '' : String(s.logoUrl || '').trim();
    const logoHtml = logoUrl
      ? `<img src="${esc(logoUrl)}" alt="${name}" class="max-h-14 max-w-[140px] object-contain rounded-lg" onerror="this.style.display='none'">`
      : '';
    const contacts = [
      phone ? `<span>📞 ${phone}</span>` : '',
      supportPhone ? `<span>☎️ Support: ${supportPhone}</span>` : '',
      email ? `<span>✉️ ${email}</span>` : '',
      website ? `<span>🌐 ${website}</span>` : '',
      address ? `<span class="basis-full">📍 ${address}</span>` : ''
    ].filter(Boolean);

    if (layout === 'minimal') {
      return `
        <div class="text-xs leading-relaxed text-slate-600">
          <div class="italic text-slate-400 mb-2">Thanks &amp; regards,</div>
          <div class="border-l-2 pl-3 py-0.5" style="border-color:${esc(color)}">
            <div class="font-extrabold text-sm" style="color:${esc(color)}">${name}</div>
            ${role ? `<div class="text-slate-600 font-medium">${role}</div>` : ''}
            ${contacts.length ? `<div class="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[11px] text-slate-500">${contacts.join('')}</div>` : ''}
          </div>
        </div>`;
    }
    if (layout === 'stacked') {
      return `
        <div class="text-xs leading-relaxed text-slate-600">
          <div class="italic text-slate-400 mb-2">Thanks &amp; regards,</div>
          <div class="border-t-2 pt-3 space-y-2" style="border-color:${esc(color)}">
            ${logoHtml ? `<div>${logoHtml}</div>` : ''}
            <div>
              <div class="font-extrabold text-sm" style="color:${esc(color)}">${name}</div>
              ${role ? `<div class="text-slate-600 font-medium">${role}</div>` : ''}
            </div>
            ${contacts.length ? `<div class="space-y-0.5 text-[11px] text-slate-500">${contacts.map(c => `<div>${c}</div>`).join('')}</div>` : ''}
          </div>
        </div>`;
    }
    return `
      <div class="text-xs leading-relaxed text-slate-600">
        <div class="italic text-slate-400 mb-2.5 pb-2 border-b border-dashed border-slate-200">Thanks &amp; regards,</div>
        <div class="flex items-center gap-3.5">
          ${logoHtml ? `<div class="flex-shrink-0 bg-white rounded-xl p-1.5 border border-slate-100 shadow-sm">${logoHtml}</div>` : ''}
          <div class="pl-3.5 border-l-[3px] min-w-0" style="border-color:${esc(color)}">
            <div class="font-extrabold text-sm leading-tight" style="color:${esc(color)}">${name}</div>
            ${role ? `<div class="text-slate-600 font-medium mt-0.5">${role}</div>` : ''}
            ${contacts.length ? `<div class="flex flex-wrap gap-x-3 gap-y-0.5 mt-1.5 text-[11px] text-slate-500">${contacts.join('')}</div>` : ''}
          </div>
        </div>
      </div>`;
  }

  function refreshSigPreview() {
    const box = document.getElementById('sig-live-preview-body');
    if (box) box.innerHTML = renderSignaturePreviewHtml(ensureEmailSignatureDraft());
  }

  function setSigLayout(layout) {
    const d = ensureEmailSignatureDraft();
    d.layout = ['side-by-side', 'stacked', 'minimal'].includes(layout) ? layout : 'side-by-side';
    ['side-by-side', 'stacked', 'minimal'].forEach(key => {
      const btn = document.getElementById('sig-layout-btn-' + key);
      if (!btn) return;
      if (key === d.layout) {
        btn.className = 'px-3 py-1.5 rounded-lg text-[11px] font-extrabold bg-[#0A2540] text-white shadow-sm cursor-pointer transition';
      } else {
        btn.className = 'px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:text-[#0A2540] cursor-pointer transition';
      }
    });
    refreshSigPreview();
  }

  function setSigColor(hex) {
    if (!/^#[0-9a-fA-F]{3,8}$/.test(String(hex || ''))) return;
    const d = ensureEmailSignatureDraft();
    d.accentColor = hex;
    const picker = document.getElementById('sig-accent-picker');
    if (picker) picker.value = hex;
    document.querySelectorAll('[data-sig-swatch]').forEach(el => {
      const match = el.getAttribute('data-sig-swatch').toLowerCase() === hex.toLowerCase();
      el.style.outline = match ? '2px solid ' + hex : 'none';
      el.style.outlineOffset = match ? '2px' : '0px';
    });
    refreshSigPreview();
  }

  function updateSigField(field, value) {
    const d = ensureEmailSignatureDraft();
    if (field === 'enabled') d.enabled = Boolean(value);
    else d[field] = String(value == null ? '' : value);
    refreshSigPreview();
  }

  async function uploadSigLogo(fileInput) {
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) return;
    const wrap = document.getElementById('sig-logo-progress-wrap');
    const bar = document.getElementById('sig-logo-progress-bar');
    const pctEl = document.getElementById('sig-logo-progress-pct');
    const btn = document.getElementById('sig-logo-upload-btn');
    if (file.size > 3 * 1024 * 1024) {
      showToast('Logo too large (PNG/JPG up to 150 KB recommended, 3 MB max).', true);
      fileInput.value = '';
      return;
    }
    const setP = (pct, tone) => {
      if (wrap) wrap.classList.remove('hidden');
      const v = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      if (bar) {
        bar.style.width = v + '%';
        bar.className = 'h-full rounded-full transition-all duration-150 ' + (tone === 'error' ? 'bg-rose-500' : tone === 'done' ? 'bg-emerald-500' : 'bg-blue-600');
      }
      if (pctEl) pctEl.textContent = v + '%';
      if (btn && tone !== 'done' && tone !== 'error') { btn.disabled = true; btn.innerHTML = '⏳ ' + v + '%'; }
    };
    if (!window.FixflyCloudinary || typeof window.FixflyCloudinary.uploadImage !== 'function') {
      showToast('Cloudinary uploader unavailable right now.', true);
      fileInput.value = '';
      return;
    }
    setP(10);
    try {
      const res = await window.FixflyCloudinary.uploadImage(file, {
        folder: 'fixfly/branding',
        onProgress: (p) => setP(p)
      });
      const url = (res && (res.optimizedUrl || res.url)) || '';
      if (url) {
        const d = ensureEmailSignatureDraft();
        d.logoUrl = url;
        d.logoRemoved = false;
        const img = document.getElementById('sig-logo-thumb');
        if (img) { img.src = url; img.classList.remove('hidden'); }
        const ph = document.getElementById('sig-logo-placeholder');
        if (ph) ph.classList.add('hidden');
        refreshSigPreview();
      }
      setP(100, 'done');
      showToast('Signature logo uploaded ✓');
    } catch (e) {
      setP(100, 'error');
      showToast((e && e.message) || 'Logo upload failed.', true);
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '🖼️ Change Logo'; }
      fileInput.value = '';
    }
  }

  function removeSigLogo() {
    const d = ensureEmailSignatureDraft();
    d.logoUrl = '';
    d.logoRemoved = true;
    const img = document.getElementById('sig-logo-thumb');
    if (img) { img.src = ''; img.classList.add('hidden'); }
    const ph = document.getElementById('sig-logo-placeholder');
    if (ph) ph.classList.remove('hidden');
    refreshSigPreview();
    showToast('Logo removed from signature draft.');
  }

  async function saveEmailSignature() {
    try {
      const sig = ensureEmailSignatureDraft();
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'save_email_signature', signature: sig })
      });
      STATE.integrationConfig = Object.assign({}, STATE.integrationConfig || {}, { emailSignature: res.emailSignature || sig });
      STATE.emailSignatureDraft = Object.assign({}, res.emailSignature || sig);
      showToast('Email signature saved ✓ Auto-attached to outbound emails.');
      refreshSigPreview();
    } catch (e) { showToast(e.message || 'Failed to save signature.', true); }
  }

  function buildSavedSecretPillHtml(isSaved, masked, source) {
    if (!isSaved) {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">Not Set</span>';
    }
    const srcLabel = source === 'env' ? 'Server Env' : 'Cloud Firestore';
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-sm">Saved ✓</span>` +
      `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">${esc(srcLabel)}</span>` +
      (masked ? `<span class="font-mono text-[10px] text-slate-600 bg-slate-100 border border-slate-200 rounded-md px-1.5 py-0.5">${esc(masked)}</span>` : '');
  }

  function switchSettingsTab(tabKey) {
    STATE.activeSettingsTab = tabKey || 'general';
    renderSettingsTab();
    const strip = document.getElementById('settings-slider-tabs');
    const activeBtn = document.getElementById('settings-tab-btn-' + STATE.activeSettingsTab);
    if (strip && activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }

  function copySettingValue(idOrText, isRaw) {
    let val = '';
    if (isRaw) val = String(idOrText || '');
    else {
      const el = document.getElementById(idOrText);
      val = el ? String(el.value || el.textContent || '').trim() : '';
    }
    if (!val) return showToast('Nothing to copy.', true);
    copyText(val, 'Copied to clipboard ✓');
  }

  async function saveAnnouncementSetting(event) {
    if (event && event.preventDefault) event.preventDefault();
    const text = ((document.getElementById('set-topOfferBanner') || {}).value || '').trim();
    if (!text) return showToast('Enter an announcement banner message.', true);
    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_settings',
          settings: { topOfferBanner: text }
        })
      });
      STATE.settings = Object.assign({}, STATE.settings || {}, (res && res.settings) || { topOfferBanner: text });
      try { localStorage.setItem('fixfly_top_offer', text); } catch (e) {}
      try {
        await fetch('https://kvdb.io/fixfly_store_2026_v1/top_offer', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: text
        }).catch(() => {});
      } catch (e) {}
      const pv = document.getElementById('set-announcement-preview');
      if (pv) pv.textContent = text;
      showToast('Announcement banner saved & live on website ✓');
    } catch (e) { showToast(e.message || 'Failed to save announcement.', true); }
  }

  function renderSettingsTab() {
    const el = document.getElementById('ops-admin-content');
    if (!el) return;
    const s = STATE.settings || {};
    const r = STATE.readiness || {};
    const ic = STATE.integrationConfig || {};
    const sig = ensureEmailSignatureDraft();
    const templates = ensureWaTemplatesDraft();
    const availVars = Array.isArray(ic.availableTemplateVariables) ? ic.availableTemplateVariables : [];
    const btnUrlOpts = Array.isArray(ic.whatsappButtonUrlParamOptions) && ic.whatsappButtonUrlParamOptions.length
      ? ic.whatsappButtonUrlParamOptions
      : [
          { key: 'bookingTrackCode', label: 'Booking Track Code (Recommended — e.g. FF-2026-0001)' },
          { key: 'bookingTrackPath', label: 'Relative Track Path (e.g. t/FF-2026-0001)' },
          { key: 'bookingAccessToken', label: 'Signed Direct Access Token' },
          { key: 'taskLink', label: 'Full Direct Booking URL' },
          { key: 'none', label: 'None — Static URL Button' }
        ];
    const varLabelByKey = Object.fromEntries(availVars.map(v => [v.key, v.label]));
    const configuredTplCount = templates.filter(t => {
      const d = STATE.waTemplatesDraft[t.key] || t;
      return d.enabled !== false && String(d.messageId || '').trim();
    }).length;

    const validTabs = ['general', 'announcement', 'email', 'whatsapp', 'maps', 'security', 'cloud'];
    const activeTab = validTabs.includes(STATE.activeSettingsTab) ? STATE.activeSettingsTab : 'general';
    STATE.activeSettingsTab = activeTab;

    const tabDefs = [
      { id: 'general', label: 'Business', icon: '🏢', activeCls: 'from-[#0A2540] to-blue-700 text-white shadow-md shadow-blue-900/20' },
      { id: 'announcement', label: 'Announcement', icon: '📢', activeCls: 'from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/25' },
      { id: 'email', label: 'Email & Resend', icon: '✉️', activeCls: 'from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-500/25' },
      { id: 'whatsapp', label: 'WhatsApp API', icon: '💬', activeCls: 'from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-500/25' },
      { id: 'maps', label: 'Google Maps', icon: '📍', activeCls: 'from-sky-600 to-cyan-600 text-white shadow-md shadow-sky-500/25' },
      { id: 'security', label: 'Security & PIN', icon: '🔐', activeCls: 'from-rose-600 to-pink-600 text-white shadow-md shadow-rose-500/25' },
      { id: 'cloud', label: 'Cloud & Status', icon: '☁️', activeCls: 'from-slate-800 to-slate-600 text-white shadow-md shadow-slate-700/25' }
    ];

    const sigSwatches = ['#0A2540', '#10B981', '#2563EB', '#B45309', '#475569'];
    const singleWebhookUrl = ic.resendWebhookUrl || ic.defaultWebhookUrl || (window.location.origin + '/api/email-webhook');
    const whSecretInvalid = Boolean(ic.resendWebhookSecretInvalid) || /^https?:\/\//i.test(String(ic.resendWebhookSecretMasked || ''));

    let panelHtml = '';

    if (activeTab === 'general') {
      panelHtml = `
        <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200/90 shadow-sm space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Business &amp; Invoice Profile</h2>
              <p class="text-[11px] text-slate-500">All fields stay saved permanently in Cloud Firestore and appear on invoices &amp; website footer.</p>
            </div>
            <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">Saved in Cloud ✓</span>
          </div>
          <form onsubmit="FixflyAdmin.saveSettings(event)" class="space-y-3 text-xs">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2"><label class="block font-bold text-slate-700 mb-1">Business Name</label><input type="text" id="set-businessName" value="${esc(s.businessName || 'Fixfly Innovations Pvt. Ltd.')}" required class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Invoice Prefix</label><input type="text" id="set-invoicePrefix" value="${esc(s.invoicePrefix || 'FF-INV')}" required class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 font-mono outline-none"></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div><label class="block font-bold text-slate-700 mb-1">Helpline Phone</label><input type="text" id="set-helplinePhone" value="${esc(s.helplinePhone || '+91 9931354354')}" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Landline</label><input type="text" id="set-landlinePhone" value="${esc(s.landlinePhone || '022-6964-7030')}" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Support Email</label><input type="email" id="set-supportEmail" value="${esc(s.supportEmail || 'info@fixfly.in')}" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div><label class="block font-bold text-slate-700 mb-1">WhatsApp Number</label><input type="text" id="set-whatsappNumber" value="${esc(s.whatsappNumber || '919931354354')}" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Working Hours</label><input type="text" id="set-workingHours" value="${esc(s.workingHours || '')}" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none"></div>
            </div>
            <div><label class="block font-bold text-slate-700 mb-1">Registered Office Address</label><textarea id="set-registeredAddress" rows="2" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none">${esc(s.registeredAddress || '')}</textarea></div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div><label class="block font-bold text-slate-700 mb-1">Invoice Footer Terms</label><textarea id="set-invoiceFooterTerms" rows="2" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none">${esc(s.invoiceFooterTerms || '')}</textarea></div>
              <div><label class="block font-bold text-slate-700 mb-1">AMC Intro Paragraph</label><textarea id="set-amcIntro" rows="2" class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-brandBlue rounded-xl px-3 py-2 outline-none">${esc(s.amcIntro || '')}</textarea></div>
            </div>
            <div class="flex justify-end pt-1">
              <button type="submit" class="px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#0A2540] to-blue-700 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer transition">💾 Save Business Details</button>
            </div>
          </form>
        </div>`;
    } else if (activeTab === 'announcement') {
      const offerText = s.topOfferBanner || 'Doorstep Laptop, Desktop, All-in-One & Gaming PC Repair • Book Online or Call 9931354354';
      panelHtml = `
        <div class="bg-white rounded-3xl p-4 sm:p-5 border border-amber-200 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-amber-100">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-amber-950 font-heading">Top Website Announcement Bar</h2>
              <p class="text-[11px] text-amber-800/80">Shown live across the top of the Fixfly customer website immediately after saving.</p>
            </div>
            <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">Live Sync</span>
          </div>
          <div class="rounded-2xl bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-300 border border-amber-400/70 px-4 py-2.5 text-center shadow-inner">
            <div class="text-[10px] uppercase tracking-wider font-extrabold text-amber-900/70 mb-0.5">Live Website Preview</div>
            <div id="set-announcement-preview" class="text-xs sm:text-sm font-extrabold text-amber-950">${esc(offerText)}</div>
          </div>
          <form onsubmit="FixflyAdmin.saveAnnouncementSetting(event)" class="space-y-3 text-xs">
            <div>
              <label class="block font-bold text-slate-700 mb-1">Announcement Text</label>
              <input type="text" id="set-topOfferBanner" value="${esc(offerText)}" oninput="var p=document.getElementById('set-announcement-preview');if(p)p.textContent=this.value||'Preview announcement text';" placeholder="e.g. 10% Extra Discounts for Students • Free Pickup & Diagnosis" class="w-full bg-slate-50 focus:bg-white border border-amber-300 focus:border-amber-500 rounded-xl px-3.5 py-2.5 font-semibold outline-none">
            </div>
            <div class="flex flex-wrap gap-1.5">
              ${['10% Extra Discounts for Students • Book Now', 'Free laptop cleaning with every doorstep repair', 'Same-Day Mumbai Engineer Visit • Call 9931354354'].map(chip =>
                `<button type="button" onclick="var i=document.getElementById('set-topOfferBanner');if(i){i.value='${chip}';i.dispatchEvent(new Event('input'));}" class="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold cursor-pointer">+ ${chip}</button>`
              ).join('')}
            </div>
            <div class="flex justify-end">
              <button type="submit" class="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer transition">📢 Save &amp; Publish Announcement</button>
            </div>
          </form>
        </div>`;
    } else if (activeTab === 'email') {
      panelHtml = `
        <div class="space-y-4">
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-indigo-200/80 shadow-sm space-y-4 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <h2 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Resend Email Setup (Minimal)</h2>
                <p class="text-[11px] text-slate-500">One API key + one webhook URL for both receiving &amp; sending emails.</p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" id="btn-diagnose-email-receive" onclick="FixflyAdmin.diagnoseEmailReceive()" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-extrabold cursor-pointer transition">🔍 Check Receive Setup</button>
                <button type="button" onclick="FixflyAdmin.syncResendEmails()" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-extrabold cursor-pointer transition">↻ Sync Mail</button>
                <button type="button" onclick="FixflyAdmin.switchOpsTab('mail')" class="px-3 py-1.5 rounded-xl bg-[#0A2540] hover:bg-blue-900 text-white text-[11px] font-extrabold cursor-pointer transition">Open Inbox →</button>
              </div>
            </div>

            ${whSecretInvalid ? `
              <div class="p-3 rounded-2xl bg-rose-50 border border-rose-300 flex flex-wrap items-center justify-between gap-2">
                <div class="text-[11px] text-rose-800 font-semibold leading-snug">
                  <strong class="text-rose-900">⚠️ Incoming Mail Blocked:</strong> Webhook Signing Secret me galti se URL (<code class="font-mono">${esc(ic.resendWebhookSecretMasked || 'https://...')}</code>) save ho gaya hai. Resend → Webhooks se <strong>whsec_...</strong> secret paste karein ya clear karein.
                </div>
                <button type="button" onclick="FixflyAdmin.clearInvalidWebhookSecret()" class="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold cursor-pointer shrink-0">Clear Invalid Secret</button>
              </div>
            ` : (!ic.hasResendWebhookSecret ? `
              <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div class="text-[11px] text-amber-900 leading-snug">
                  <strong>⚠️ Webhook Signing Secret Not Set:</strong> Incoming email receive ke liye 3 cheezein zaroori hain — (1) Domain ka <strong>MX record</strong> Resend Receiving par, (2) Resend API Key <strong>Full Access</strong>, aur (3) Resend → Webhooks me <code class="font-mono font-bold">email.received</code> tick karke <strong>whsec_...</strong> paste karein. Exact problem dekhne ke liye <strong>Check Receive Setup</strong> dabayein.
                </div>
                <button type="button" onclick="FixflyAdmin.diagnoseEmailReceive()" class="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold cursor-pointer shrink-0">Check Now</button>
              </div>
            ` : '')}

            <div id="email-receive-diag-box">${renderEmailReceiveDiagHtml(STATE.emailReceiveDiag)}</div>

            <form onsubmit="FixflyAdmin.saveIntegrations(event)" class="space-y-3.5">
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                <div class="p-3.5 rounded-2xl bg-gradient-to-br from-indigo-50/80 to-blue-50/50 border border-indigo-200 space-y-3">
                  <div class="space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <span class="font-extrabold text-indigo-950">Resend API Key (Full Access)</span>
                      <div class="flex flex-wrap items-center gap-1">${buildSavedSecretPillHtml(ic.hasResendApiKey, ic.resendApiKeyMasked, ic.resendApiKeySource)}</div>
                    </div>
                    <input type="password" id="int-resend-key" autocomplete="new-password" placeholder="${ic.hasResendApiKey ? 'Saved: ' + (ic.resendApiKeyMasked || 're_••••••') + ' (blank = keep)' : 'Paste re_... Full Access key'}" class="w-full bg-white border border-indigo-300 focus:border-indigo-600 rounded-xl px-3 py-2 font-mono outline-none">
                  </div>

                  <div class="space-y-1 pt-2 border-t border-indigo-200/70">
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <span class="font-extrabold text-indigo-950">Webhook Signing Secret</span>
                      <div class="flex flex-wrap items-center gap-1">${whSecretInvalid ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-300">Invalid URL ⚠️</span>' : buildSavedSecretPillHtml(ic.hasResendWebhookSecret, ic.resendWebhookSecretMasked, ic.resendWebhookSecretSource)}</div>
                    </div>
                    <input type="password" id="int-resend-webhook-secret" autocomplete="new-password" placeholder="${ic.hasResendWebhookSecret && !whSecretInvalid ? 'Saved: ' + (ic.resendWebhookSecretMasked || 'whsec_••••••') + ' (blank = keep)' : 'Paste whsec_... from Resend Webhooks (NOT URL)'}" class="w-full bg-white border ${whSecretInvalid ? 'border-rose-400' : 'border-indigo-300'} focus:border-indigo-600 rounded-xl px-3 py-2 font-mono outline-none">
                  </div>
                </div>

                <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-0.5">From Email (Sender)</label>
                    <input type="text" id="int-email-from" value="${esc(ic.emailFrom || 'Fixfly Innovations <info@fixfly.in>')}" placeholder="Fixfly Innovations <info@fixfly.in>" class="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label class="block text-[11px] font-bold text-slate-700 mb-0.5">Reply-To Email</label>
                      <input type="email" id="int-email-reply-to" value="${esc(ic.emailReplyTo || 'info@fixfly.in')}" placeholder="info@fixfly.in" class="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 outline-none">
                    </div>
                    <div>
                      <label class="block text-[11px] font-bold text-slate-700 mb-0.5">Admin Alert Email</label>
                      <input type="text" id="int-admin-alert-emails" value="${esc(ic.adminAlertEmails || 'fixfly.in@gmail.com')}" placeholder="fixfly.in@gmail.com" class="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 outline-none">
                    </div>
                  </div>
                </div>
              </div>

              <div class="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-extrabold text-emerald-950 text-[11px]">🔗 Single Resend Webhook URL (Inbound + Outbound)</span>
                  <button type="button" onclick="FixflyAdmin.copySettingValue('int-single-webhook')" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer">Copy URL</button>
                </div>
                <input type="url" id="int-single-webhook" value="${esc(singleWebhookUrl)}" readonly class="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 font-mono text-[11px] text-emerald-950 outline-none">
                <div class="text-[10px] text-emerald-900 leading-relaxed">
                  Resend → <strong>Webhooks</strong> me bas ye <strong>1 URL</strong> add karein aur events tick karein:
                  <code class="font-mono font-bold bg-white/80 px-1 py-0.5 rounded">email.received</code>,
                  <code class="font-mono font-bold bg-white/80 px-1 py-0.5 rounded">email.sent</code>,
                  <code class="font-mono font-bold bg-white/80 px-1 py-0.5 rounded">email.delivered</code>,
                  <code class="font-mono font-bold bg-white/80 px-1 py-0.5 rounded">email.bounced</code>.
                  (Inbound receive ke liye domain ka <strong>MX record</strong> Resend Receiving par set hona zaroori hai.)
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="flex flex-1 min-w-[220px] max-w-md gap-1.5">
                  <input type="email" id="int-test-email-target" placeholder="Send test email to..." class="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none">
                  <button type="button" onclick="FixflyAdmin.sendTestNotif('email')" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold cursor-pointer whitespace-nowrap">Test Mail</button>
                </div>
                <button type="submit" class="px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer transition">💾 Save Email Settings</button>
              </div>
            </form>
          </div>

          <!-- Custom Email Signature Builder -->
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Email Signature</h3>
                <p class="text-[11px] text-slate-500">Auto-filled from your default Business Information — edit any field anytime and save.</p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" onclick="FixflyAdmin.resetSigFromBusinessInfo()" class="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 text-[11px] font-extrabold cursor-pointer transition" title="Pull latest logo, phone, support number, email, city & address from Business Details">↻ Fill from Business Info</button>
                <div class="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 gap-0.5">
                  ${[
                    { key: 'side-by-side', label: 'Side-by-Side' },
                    { key: 'stacked', label: 'Stacked' },
                    { key: 'minimal', label: 'Minimal' }
                  ].map(opt => `<button type="button" id="sig-layout-btn-${opt.key}" onclick="FixflyAdmin.setSigLayout('${opt.key}')" class="${(sig.layout || 'side-by-side') === opt.key ? 'px-3 py-1.5 rounded-lg text-[11px] font-extrabold bg-[#0A2540] text-white shadow-sm cursor-pointer transition' : 'px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:text-[#0A2540] cursor-pointer transition'}">${opt.label}</button>`).join('')}
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div class="lg:col-span-6 p-4 rounded-2xl border border-slate-200 bg-slate-50/40 space-y-3">
                <div class="flex flex-wrap items-center gap-3">
                  <div class="w-28 h-14 rounded-xl bg-white border border-slate-200 flex items-center justify-center p-1.5 overflow-hidden shadow-xs">
                    <img id="sig-logo-thumb" src="${esc(sig.logoRemoved ? '' : (sig.logoUrl || ''))}" alt="Signature Logo" class="max-h-full max-w-full object-contain ${!sig.logoRemoved && sig.logoUrl ? '' : 'hidden'}">
                    <span id="sig-logo-placeholder" class="text-[10px] font-bold text-slate-400 ${!sig.logoRemoved && sig.logoUrl ? 'hidden' : ''}">No Logo</span>
                  </div>
                  <label id="sig-logo-upload-btn" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0A2540] hover:bg-blue-900 text-white font-extrabold text-xs cursor-pointer shadow-sm transition">
                    <span>🖼️ Change Logo</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" onchange="FixflyAdmin.uploadSigLogo(this)">
                  </label>
                  <button type="button" onclick="FixflyAdmin.removeSigLogo()" title="Remove Logo" class="p-2.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 cursor-pointer transition">🗑️</button>
                </div>
                <div id="sig-logo-progress-wrap" class="hidden space-y-1">
                  <div class="flex justify-between text-[10px] font-bold text-slate-600"><span>Uploading logo...</span><span id="sig-logo-progress-pct">0%</span></div>
                  <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden"><div id="sig-logo-progress-bar" class="h-full bg-blue-600 rounded-full transition-all duration-150" style="width:0%"></div></div>
                </div>

                <div class="flex flex-wrap items-center gap-2 pt-0.5">
                  <span class="text-[11px] font-bold text-slate-600 mr-1">Color</span>
                  ${sigSwatches.map(hex => {
                    const active = String(sig.accentColor || '#0879D1').toLowerCase() === hex.toLowerCase();
                    return `<button type="button" data-sig-swatch="${hex}" onclick="FixflyAdmin.setSigColor('${hex}')" class="w-6 h-6 rounded-full border-2 border-white shadow cursor-pointer transition hover:scale-110" style="background:${hex};outline:${active ? '2px solid ' + hex : 'none'};outline-offset:2px" title="${hex}"></button>`;
                  }).join('')}
                  <input type="color" id="sig-accent-picker" value="${esc(sig.accentColor || '#0879D1')}" oninput="FixflyAdmin.setSigColor(this.value)" class="w-7 h-7 rounded-lg border border-slate-300 bg-white p-0.5 cursor-pointer" title="Custom color">
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-slate-200/80">
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Business Name</label>
                    <input type="text" id="sig-field-businessName" value="${esc(sig.businessName || '')}" oninput="FixflyAdmin.updateSigField('businessName', this.value)" placeholder="Fixfly Innovations Pvt. Ltd." class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Tagline / Role</label>
                    <input type="text" id="sig-field-roleTagline" value="${esc(sig.roleTagline || '')}" oninput="FixflyAdmin.updateSigField('roleTagline', this.value)" placeholder="We Fix – You Fly" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Phone / WhatsApp</label>
                    <input type="text" id="sig-field-phone" value="${esc(sig.phone || '')}" oninput="FixflyAdmin.updateSigField('phone', this.value)" placeholder="+91 9931354354" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Support / Landline Number</label>
                    <input type="text" id="sig-field-supportPhone" value="${esc(sig.supportPhone || '')}" oninput="FixflyAdmin.updateSigField('supportPhone', this.value)" placeholder="022-6964-7030" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Email</label>
                    <input type="email" id="sig-field-email" value="${esc(sig.email || '')}" oninput="FixflyAdmin.updateSigField('email', this.value)" placeholder="info@fixfly.in" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Website</label>
                    <input type="text" id="sig-field-website" value="${esc(sig.website || '')}" oninput="FixflyAdmin.updateSigField('website', this.value)" placeholder="fixfly.in" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div class="sm:col-span-2">
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">City</label>
                    <input type="text" id="sig-field-city" value="${esc(sig.city || '')}" oninput="FixflyAdmin.updateSigField('city', this.value)" placeholder="Mumbai, Maharashtra" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none">
                  </div>
                  <div class="sm:col-span-2">
                    <label class="block text-[11px] font-bold text-slate-700 mb-1">Full Address</label>
                    <textarea id="sig-field-address" rows="2" oninput="FixflyAdmin.updateSigField('address', this.value)" placeholder="Registered office address" class="w-full bg-white border border-slate-300 focus:border-[#0A2540] rounded-xl px-3 py-2 outline-none resize-none">${esc(sig.address || '')}</textarea>
                  </div>
                </div>
                <p class="text-[10px] text-slate-500">Logo auto-adjusts cleanly for any shape. PNG/JPG up to 150 KB recommended.</p>
              </div>

              <div class="lg:col-span-6 space-y-3">
                <div class="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                  <div class="flex items-center justify-between px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                    <span class="font-extrabold text-brandNavy text-xs">Live Signature Preview</span>
                    <span class="text-[11px] font-extrabold text-emerald-600">Updates in real time</span>
                  </div>
                  <div id="sig-live-preview-body" class="p-4 min-h-[120px]">${renderSignaturePreviewHtml(sig)}</div>
                  <div class="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 text-[10px] text-slate-500">
                    Automatically added at the bottom of emails sent from this address.
                  </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input type="checkbox" ${sig.enabled !== false ? 'checked' : ''} onchange="FixflyAdmin.updateSigField('enabled', this.checked)" class="w-4 h-4 accent-emerald-600 rounded">
                    <span>Auto-attach signature to sent emails</span>
                  </label>
                  <button type="button" onclick="FixflyAdmin.saveEmailSignature()" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer transition">✓ Save Email Signature</button>
                </div>
              </div>
            </div>
          </div>
        </div>`;
    } else if (activeTab === 'whatsapp') {
      panelHtml = `
        <div class="space-y-4 text-xs">
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-emerald-200 shadow-sm space-y-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-emerald-100">
              <div>
                <h2 class="text-sm sm:text-base font-extrabold text-emerald-950 font-heading">Fast2SMS WhatsApp API</h2>
                <p class="text-[11px] text-slate-500">Endpoint: <code class="font-mono">${esc(ic.fast2smsEndpoint || 'https://www.fast2sms.com/dev/whatsapp')}</code></p>
              </div>
              <div class="flex flex-wrap items-center gap-1">${buildSavedSecretPillHtml(ic.hasFast2smsApiKey, ic.fast2smsApiKeyMasked, ic.fast2smsApiKeySource)}</div>
            </div>
            <form onsubmit="FixflyAdmin.saveIntegrations(event)" class="space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div class="sm:col-span-2">
                  <label class="block font-bold text-emerald-950 mb-1">Fast2SMS API Key</label>
                  <input type="password" id="int-fast2sms-key" autocomplete="new-password" placeholder="${ic.hasFast2smsApiKey ? 'Saved: ' + (ic.fast2smsApiKeyMasked || '••••••') + ' (leave blank to keep saved)' : 'Enter Fast2SMS API Key'}" class="w-full bg-emerald-50/40 focus:bg-white border border-emerald-300 rounded-xl px-3 py-2 font-mono outline-none">
                </div>
                <div>
                  <label class="block font-bold text-emerald-950 mb-1">WhatsApp Sender Number</label>
                  <input type="text" id="int-fast2sms-sender" value="${esc(ic.fast2smsSenderNumber || '')}" placeholder="e.g. +91 9931354354" class="w-full bg-slate-50 border border-emerald-300 rounded-xl px-3 py-2 outline-none">
                </div>
                <div>
                  <label class="block font-bold text-emerald-950 mb-1">WABA Phone Number ID</label>
                  <input type="text" id="int-fast2sms-phone-id" value="${esc(ic.fast2smsPhoneNumberId || '')}" placeholder="e.g. 579519398574288" class="w-full bg-slate-50 border border-emerald-300 rounded-xl px-3 py-2 font-mono outline-none">
                </div>
                <div>
                  <label class="block font-bold text-emerald-950 mb-1">Vendor Login OTP Template ID</label>
                  <input type="text" id="int-fast2sms-vendor-otp-tpl" value="${esc(ic.fast2smsVendorOtpTemplateId || '')}" placeholder="Fast2SMS OTP Message ID" class="w-full bg-slate-50 border border-emerald-300 rounded-xl px-3 py-2 font-mono outline-none">
                </div>
                <div>
                  <label class="block font-bold text-emerald-950 mb-1">Admin Alert WhatsApp Number</label>
                  <input type="text" id="int-wa-admin" value="${esc(ic.whatsappAdminRecipients || '')}" placeholder="e.g. +919931354354" class="w-full bg-slate-50 border border-emerald-300 rounded-xl px-3 py-2 outline-none">
                </div>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="flex flex-wrap gap-1.5 flex-1 min-w-[240px]">
                  <input type="text" id="int-test-wa-phone" placeholder="Test 10-digit WhatsApp no." class="w-44 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 outline-none">
                  <select id="int-test-wa-template" class="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2 font-semibold text-brandNavy outline-none">
                    ${templates.map(t => {
                      const d = STATE.waTemplatesDraft[t.key] || t;
                      return `<option value="${esc(t.key)}">${esc(t.label)} (${d.messageId ? 'ID: ' + esc(d.messageId) : 'No ID'})</option>`;
                    }).join('')}
                  </select>
                  <button type="button" onclick="FixflyAdmin.sendTestNotif('whatsapp')" class="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-emerald-600 text-white font-extrabold cursor-pointer">Send Test WA</button>
                </div>
                <button type="submit" class="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer">💾 Save WhatsApp Setup</button>
              </div>
            </form>
            <div id="wa-test-response-box">${renderTestWaResponseHtml()}</div>
          </div>

          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Approved WhatsApp Templates (${configuredTplCount}/${templates.length})</h3>
                <p class="text-[11px] text-slate-500">Map your Fast2SMS Message IDs and dynamic URL button parameters.</p>
              </div>
              <button type="button" onclick="FixflyAdmin.saveIntegrations(event)" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer">Save Templates</button>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              ${templates.map(tpl => {
                const d = STATE.waTemplatesDraft[tpl.key] || tpl;
                const vars = Array.isArray(d.variables) ? d.variables : [];
                const btnParam = d.buttonUrlParam || tpl.defaultButtonUrlParam || 'bookingTrackCode';
                const hasDynBtn = btnParam !== 'none';
                const fullPreviewVars = vars.slice();
                if (hasDynBtn && (!fullPreviewVars.length || fullPreviewVars[fullPreviewVars.length - 1] !== btnParam)) fullPreviewVars.push(btnParam + ' [Btn]');
                return `
                  <div class="p-3.5 rounded-2xl border ${d.enabled !== false ? 'bg-slate-50/70 border-slate-200' : 'bg-slate-100/80 border-slate-200 opacity-70'} space-y-2">
                    <div class="flex items-start justify-between gap-2">
                      <div>
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="font-extrabold text-brandNavy">${esc(tpl.label)}</span>
                          <span class="font-mono px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800">${esc(tpl.key)}</span>
                          <span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800">${fullPreviewVars.length} params</span>
                        </div>
                      </div>
                      <label class="inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer">
                        <input type="checkbox" id="wa-tpl-enabled-${esc(tpl.key)}" ${d.enabled !== false ? 'checked' : ''} onchange="FixflyAdmin.toggleWaTemplate('${esc(tpl.key)}', this.checked)" class="w-4 h-4 accent-emerald-600">
                        <span>On</span>
                      </label>
                    </div>
                    <input type="text" id="wa-tpl-msgid-${esc(tpl.key)}" value="${esc(d.messageId || '')}" placeholder="Fast2SMS Message ID" class="w-full bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-mono text-xs">
                    <select id="wa-tpl-btnparam-${esc(tpl.key)}" onchange="FixflyAdmin.setWaTemplateButtonParam('${esc(tpl.key)}', this.value)" class="w-full bg-white border border-emerald-300 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-brandNavy">
                      ${btnUrlOpts.map(opt => `<option value="${esc(opt.key)}" ${btnParam === opt.key ? 'selected' : ''}>${esc(opt.label)}</option>`).join('')}
                    </select>
                    <div class="flex flex-wrap gap-1">
                      ${vars.map((vKey, idx) => `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold"><span class="font-mono text-brandBlue font-extrabold">{{${idx + 1}}}</span>${esc(vKey)}${idx > 0 ? `<button type="button" onclick="FixflyAdmin.moveWaTemplateVar('${esc(tpl.key)}', ${idx}, -1)" class="text-slate-400 hover:text-brandNavy cursor-pointer">←</button>` : ''}${idx < vars.length - 1 ? `<button type="button" onclick="FixflyAdmin.moveWaTemplateVar('${esc(tpl.key)}', ${idx}, 1)" class="text-slate-400 hover:text-brandNavy cursor-pointer">→</button>` : ''}<button type="button" onclick="FixflyAdmin.removeWaTemplateVar('${esc(tpl.key)}', ${idx})" class="text-rose-500 font-bold cursor-pointer">×</button></span>`).join('')}
                    </div>
                    <div class="flex gap-1.5">
                      <select id="wa-tpl-var-select-${esc(tpl.key)}" class="flex-1 bg-white border border-slate-300 rounded-xl px-2 py-1 text-[10px]">
                        ${availVars.map(v => `<option value="${esc(v.key)}">${esc(v.key)} — ${esc(varLabelByKey[v.key] || v.label)}</option>`).join('')}
                      </select>
                      <button type="button" onclick="FixflyAdmin.addWaTemplateVar('${esc(tpl.key)}')" class="px-2 py-1 rounded-xl bg-brandNavy text-white text-[10px] font-bold cursor-pointer">+ Var</button>
                      <button type="button" onclick="FixflyAdmin.resetWaTemplateVars('${esc(tpl.key)}')" class="px-2 py-1 rounded-xl bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer">Reset</button>
                    </div>
                  </div>`;
              }).join('')}
            </div>
          </div>
        </div>`;
    } else if (activeTab === 'maps') {
      panelHtml = `
        <div class="space-y-4 text-xs">
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-sky-200 shadow-sm space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-sky-100">
              <div>
                <h2 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Google Maps Geocoding API</h2>
                <p class="text-[11px] text-slate-500">Power real-time exact customer address, city &amp; 6-digit pincode auto-fill on Book Now.</p>
              </div>
              <div class="flex flex-wrap items-center gap-1">${buildSavedSecretPillHtml(ic.hasGoogleMapsApiKey, ic.googleMapsApiKeyMasked, ic.googleMapsApiKeySource)}</div>
            </div>

            <form onsubmit="FixflyAdmin.saveIntegrations(event)" class="space-y-3" autocomplete="off">
              <div>
                <label class="block font-bold text-slate-700 mb-1">Google Maps API Key</label>
                <div class="relative">
                  <input
                    type="password"
                    id="int-google-maps-key"
                    placeholder="${ic.hasGoogleMapsApiKey ? `Saved: ${esc(ic.googleMapsApiKeyMasked || 'AIza••••••')} (leave blank to keep saved)` : 'AIzaSy...'}"
                    class="w-full bg-slate-50 focus:bg-white border border-sky-300 focus:border-sky-600 rounded-xl px-3 pr-10 py-2.5 font-mono text-xs outline-none"
                  >
                  <button type="button" onclick="FixflyAdmin.togglePinInputVisibility('int-google-maps-key', this)" class="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-brandNavy cursor-pointer" aria-label="Toggle API key visibility">👁</button>
                </div>
                <p class="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  Enable <strong>Geocoding API</strong> in Google Cloud Console and keep <strong>Application Restrictions = None</strong> (HTTP Referrer / Website restrictions block server-side Geocoding calls). Your key stays hidden safely on the server — customers never see it in the browser.
                </p>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" id="maps-test-btn" onclick="FixflyAdmin.testGoogleMapsKey()" class="px-4 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 font-extrabold cursor-pointer transition">📍 Test Live Location</button>
                  ${ic.googleMapsSavedInFirestore ? `<button type="button" onclick="FixflyAdmin.clearGoogleMapsKey()" class="px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold cursor-pointer transition">Remove Key</button>` : ''}
                </div>
                <button type="submit" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-600 hover:opacity-95 text-white font-extrabold shadow-md shadow-sky-500/25 cursor-pointer transition">💾 Save Google Maps Key</button>
              </div>
            </form>

            <div id="maps-test-result-box"></div>
          </div>
        </div>`;
    } else if (activeTab === 'security') {
      const sec = STATE.securityConfig || { hasCustomPin: false, defaultPinActive: true, pinLength: 4 };
      const isCustom = Boolean(sec.hasCustomPin);
      const updatedLabel = sec.updatedAt ? new Date(sec.updatedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      panelHtml = `
        <div class="space-y-4 text-xs">
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-rose-200 shadow-sm space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-rose-100">
              <div>
                <h2 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Admin Login PIN</h2>
                <p class="text-[11px] text-slate-500">Protect Admin Panel login with a 4 to 6 digit numeric PIN stored securely in Cloud Firestore.</p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                ${isCustom
                  ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-sm">Custom PIN Active ✓ (${esc(String(sec.pinLength || 4))} digits)</span>`
                  : `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">Default PIN Active (9090)</span>`}
              </div>
            </div>

            <form onsubmit="FixflyAdmin.changeAdminPin(event)" class="space-y-3" autocomplete="off">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Current PIN</label>
                  <div class="relative">
                    <input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" id="pin-current-input" placeholder="${isCustom ? 'Current PIN' : 'Default: 9090'}" oninput="this.value=this.value.replace(/\\D/g,'').slice(0,6)" required class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-rose-500 rounded-xl px-3 pr-10 py-2.5 font-mono text-sm tracking-[0.3em] outline-none">
                    <button type="button" onclick="FixflyAdmin.togglePinInputVisibility('pin-current-input', this)" class="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-brandNavy cursor-pointer" aria-label="Toggle PIN visibility">👁</button>
                  </div>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">New PIN (4–6 digits)</label>
                  <div class="relative">
                    <input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" id="pin-new-input" placeholder="e.g. 4829" oninput="this.value=this.value.replace(/\\D/g,'').slice(0,6)" required class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-rose-500 rounded-xl px-3 pr-10 py-2.5 font-mono text-sm tracking-[0.3em] outline-none">
                    <button type="button" onclick="FixflyAdmin.togglePinInputVisibility('pin-new-input', this)" class="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-brandNavy cursor-pointer" aria-label="Toggle PIN visibility">👁</button>
                  </div>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">Confirm New PIN</label>
                  <div class="relative">
                    <input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" id="pin-confirm-input" placeholder="Re-enter PIN" oninput="this.value=this.value.replace(/\\D/g,'').slice(0,6)" required class="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-rose-500 rounded-xl px-3 pr-10 py-2.5 font-mono text-sm tracking-[0.3em] outline-none">
                    <button type="button" onclick="FixflyAdmin.togglePinInputVisibility('pin-confirm-input', this)" class="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-brandNavy cursor-pointer" aria-label="Toggle PIN visibility">👁</button>
                  </div>
                </div>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div class="text-[11px] text-slate-500">
                  ${updatedLabel ? `Last updated: <strong class="text-slate-700">${esc(updatedLabel)}</strong>` : 'Your PIN is encrypted (never stored as plain text).'}
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button type="button" onclick="FixflyAdmin.lockAdminPanel()" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-extrabold cursor-pointer transition">🔒 Lock Panel Now</button>
                  <button type="submit" id="pin-save-btn" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:opacity-95 text-white font-extrabold shadow-md shadow-rose-500/25 cursor-pointer transition">🔐 Update Admin Login PIN</button>
                </div>
              </div>
            </form>
          </div>
        </div>`;
    } else {
      panelHtml = `
        <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-3.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-brandNavy font-heading">Cloud Sync &amp; Server Readiness</h2>
              <p class="text-[11px] text-slate-500">Live health status of Firestore, Resend Email, Fast2SMS WhatsApp, and session security.</p>
            </div>
            <button type="button" onclick="FixflyAdmin.testFirestore()" class="px-4 py-2 rounded-xl bg-brandNavy hover:bg-blue-900 text-white font-extrabold cursor-pointer">Test Firestore</button>
          </div>
          ${(!r.firebaseAdmin || r.firebaseAdmin.status !== 'configured') ? `
            <div class="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 space-y-1.5">
              <div class="font-extrabold">⚠️ Temporary Memory Mode — Configure Vercel Environment Variables</div>
              <div class="font-mono text-[10px] bg-white rounded-xl p-2.5 border border-rose-200 space-y-0.5 select-all">
                <div>FIREBASE_SERVICE_ACCOUNT_JSON = &lt;Service Account JSON&gt;</div>
                <div>FIREBASE_DATABASE_ID = ai-studio-android-fixfly-c77eac2e-72ca-4dbb-9d52-2ce4e17c0a21</div>
                <div>FAST2SMS_API_KEY = &lt;Fast2SMS API Key&gt;</div>
                <div>RESEND_API_KEY = re_...</div>
              </div>
            </div>` : `
            <div class="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
              ✓ Cloud Firestore Active — Bookings, products, services, email inbox &amp; API keys save permanently.
            </div>`}
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            ${Object.entries({
              'Firebase Firestore DB': r.firebaseAdmin,
              'Email (Resend / SMTP)': r.email,
              'WhatsApp (Fast2SMS)': r.whatsapp,
              'WhatsApp Admin Alerts': r.whatsappAdminAlerts,
              'Google Maps Geocoding': r.googleMaps,
              'Session Security': r.sessionSecurity
            }).map(([label, obj]) => `
              <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span class="font-bold text-brandNavy">${label}</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeClass(obj && obj.status)}">${esc((obj && obj.status) || 'pending_config')}</span>
              </div>`).join('')}
          </div>
        </div>`;
    }

    el.innerHTML = `
      <div class="space-y-3.5">
        ${backToMoreBar('Settings & Integrations')}
        <div id="settings-slider-tabs" class="bg-white rounded-2xl p-1.5 border border-slate-200 shadow-sm overflow-x-auto" style="-webkit-overflow-scrolling:touch;scrollbar-width:none;">
          <div class="flex items-center gap-1.5 min-w-max">
            ${tabDefs.map(t => `
              <button type="button" id="settings-tab-btn-${t.id}" onclick="FixflyAdmin.switchSettingsTab('${t.id}')" class="px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer transition-all flex items-center gap-1.5 ${activeTab === t.id ? 'bg-gradient-to-r ' + t.activeCls : 'text-slate-600 hover:bg-slate-100 hover:text-brandNavy'}">
                <span>${t.icon}</span><span>${t.label}</span>
              </button>`).join('')}
          </div>
        </div>
        ${panelHtml}
      </div>`;
  }

  async function testFirestore() {
    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'test_firestore' })
      });
      const f = res.firestore || {};
      if (f.ok && f.active) {
        showToast('Cloud Firestore Connected ✓ (' + (f.projectId || 'Firebase') + ' / ' + (f.databaseId || '(default)') + ')');
      } else {
        showToast(f.error || 'Firestore not connected — add FIREBASE_SERVICE_ACCOUNT_JSON in Vercel Env Vars.', true);
      }
      await switchOpsTab('settings');
    } catch (e) { showToast(e.message, true); }
  }

  function togglePinInputVisibility(inputId, btn) {
    const el = document.getElementById(inputId);
    if (!el) return;
    const isPassword = el.type === 'password';
    el.type = isPassword ? 'text' : 'password';
    if (btn) btn.textContent = isPassword ? '🙈' : '👁';
    try { el.focus(); } catch (e) {}
  }

  function lockAdminPanel() {
    if (typeof window.lockAdminPanel === 'function') {
      window.lockAdminPanel();
      return;
    }
    try { sessionStorage.removeItem('fixfly_admin_pin_session_v2'); } catch (e) {}
    try { localStorage.removeItem('fixfly_admin_pin_verified_v1'); } catch (e) {}
    try { document.cookie = 'fixfly_admin_pin_ok=; path=/; max-age=0; SameSite=Lax'; } catch (e) {}
    window.location.reload();
  }

  async function changeAdminPin(event) {
    if (event && event.preventDefault) event.preventDefault();
    const curEl = document.getElementById('pin-current-input');
    const newEl = document.getElementById('pin-new-input');
    const cfmEl = document.getElementById('pin-confirm-input');
    const btn = document.getElementById('pin-save-btn');
    const currentPin = String((curEl && curEl.value) || '').replace(/\D/g, '');
    const newPin = String((newEl && newEl.value) || '').replace(/\D/g, '');
    const confirmPin = String((cfmEl && cfmEl.value) || '').replace(/\D/g, '');
    if (!currentPin) return showToast('Enter your current Admin PIN.', true);
    if (!/^\d{4,6}$/.test(newPin)) return showToast('New PIN must be 4 to 6 digits (numbers only).', true);
    if (newPin !== confirmPin) return showToast('New PIN and Confirm PIN do not match.', true);
    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Updating...'; }
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'change_admin_pin', currentPin, newPin, confirmPin })
      });
      const sec = res.securityConfig || { hasCustomPin: true, defaultPinActive: false, pinLength: newPin.length };
      STATE.securityConfig = sec;
      try {
        if (sec.pinVersion) localStorage.setItem('fixfly_admin_pin_ver', String(sec.pinVersion));
        if (sec.pinLength) localStorage.setItem('fixfly_admin_pin_len', String(sec.pinLength));
      } catch (e) {}
      if (curEl) curEl.value = '';
      if (newEl) newEl.value = '';
      if (cfmEl) cfmEl.value = '';
      showToast('Admin Login PIN updated successfully ✓');
      renderSettingsTab();
    } catch (e) {
      showToast((e && e.message) || 'Failed to update Admin PIN.', true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔐 Update Admin Login PIN'; }
    }
  }

  async function testGoogleMapsKey() {
    const box = document.getElementById('maps-test-result-box');
    const btn = document.getElementById('maps-test-btn');
    const keyInput = document.getElementById('int-google-maps-key');
    const overrideKey = keyInput ? String(keyInput.value || '').trim() : '';
    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Testing...'; }
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'test_google_maps',
          lat: 19.0368,
          lng: 72.8632,
          googleMapsApiKey: overrideKey || undefined
        })
      });
      const r = (res && res.result) || {};
      if (r.ok && r.addressLine) {
        if (box) {
          box.innerHTML = `<div class="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
            <div class="font-extrabold">✓ Google Maps Geocoding Working Live!</div>
            <div><strong>Address:</strong> ${esc(r.addressLine)}</div>
            <div class="flex flex-wrap gap-3 text-[11px]"><span><strong>City:</strong> ${esc(r.city || '-')}</span><span><strong>Pincode:</strong> ${esc(r.pincode || '-')}</span><span><strong>State:</strong> ${esc(r.state || '-')}</span></div>
          </div>`;
        }
        showToast('Google Maps API key verified ✓ Exact address & pincode fetched.');
      } else {
        const msg = r.error || 'Google Maps key is not configured or Geocoding API is disabled.';
        if (box) {
          box.innerHTML = `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 font-semibold">⚠️ ${esc(msg)}</div>`;
        }
        showToast(msg, true);
      }
    } catch (e) {
      if (box) {
        box.innerHTML = `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 font-semibold">⚠️ ${esc((e && e.message) || 'Test failed.')}</div>`;
      }
      showToast((e && e.message) || 'Test failed.', true);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📍 Test Live Location'; }
    }
  }

  async function clearGoogleMapsKey() {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'clear_google_maps_key' })
      });
      showToast('Google Maps API Key removed. Using OpenStreetMap fallback.');
      await switchOpsTab('settings', { fresh: true });
    } catch (e) {
      showToast((e && e.message) || 'Failed to remove key.', true);
    }
  }

  async function saveIntegrations(event) {
    if (event && event.preventDefault) event.preventDefault();
    syncWaTemplatesDraftFromDom();
    const valOf = (id) => {
      const el = document.getElementById(id);
      return el ? String(el.value || '').trim() : undefined;
    };
    const integrations = {};
    const addIfPresent = (key, id) => {
      const v = valOf(id);
      if (v !== undefined) integrations[key] = v;
    };
    addIfPresent('resendApiKey', 'int-resend-key');
    const whSecretInput = valOf('int-resend-webhook-secret');
    if (whSecretInput !== undefined && whSecretInput !== '') {
      if (/^https?:\/\//i.test(whSecretInput)) {
        showToast('Paste the whsec_... Signing Secret from Resend Webhooks, not a URL.', true);
        return;
      }
      integrations.resendWebhookSecret = whSecretInput;
    }
    addIfPresent('resendWebhookUrl', 'int-single-webhook');
    addIfPresent('emailFrom', 'int-email-from');
    addIfPresent('emailReplyTo', 'int-email-reply-to');
    addIfPresent('adminAlertEmails', 'int-admin-alert-emails');
    addIfPresent('fast2smsApiKey', 'int-fast2sms-key');
    addIfPresent('fast2smsSenderNumber', 'int-fast2sms-sender');
    addIfPresent('fast2smsPhoneNumberId', 'int-fast2sms-phone-id');
    addIfPresent('fast2smsVendorOtpTemplateId', 'int-fast2sms-vendor-otp-tpl');
    addIfPresent('whatsappAdminRecipients', 'int-wa-admin');
    addIfPresent('googleMapsApiKey', 'int-google-maps-key');
    if (STATE.waTemplatesDraft && Object.keys(STATE.waTemplatesDraft).length) {
      integrations.whatsappTemplates = STATE.waTemplatesDraft;
    }

    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'save_integrations', integrations })
      });
      STATE.waTemplatesDraft = null;
      if (res.persistedToCloud) {
        showToast('Saved permanently ✓ Email: ' + (res.emailConfigured ? 'Active' : 'Pending') + ' | WA: ' + (res.whatsappConfigured ? 'Active' : 'Pending'));
      } else {
        showToast('Saved in temporary memory only — configure FIREBASE_SERVICE_ACCOUNT_JSON for permanent storage.', true);
      }
      await switchOpsTab('settings', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  async function sendTestNotif(channel) {
    if (channel === 'email') {
      const to = ((document.getElementById('int-test-email-target') || {}).value || '').trim();
      if (!to) return showToast('Enter a test email address first.', true);
      try {
        const res = await apiFetch('/api/admin', {
          method: 'POST',
          body: JSON.stringify({ action: 'test_notification', channel: 'email', to })
        });
        const st = res.result && res.result.status;
        if (st === 'sent') showToast('Test email sent successfully!');
        else showToast((res.result && res.result.error) || ('Status: ' + st), true);
      } catch (e) { showToast(e.message, true); }
      return;
    }

    if (channel === 'whatsapp') {
      const to = ((document.getElementById('int-test-wa-phone') || {}).value || '').trim();
      const templateKey = ((document.getElementById('int-test-wa-template') || {}).value || 'newbooking').trim();
      if (!to) return showToast('Enter a 10-digit WhatsApp mobile number first.', true);
      try {
        const res = await apiFetch('/api/admin', {
          method: 'POST',
          body: JSON.stringify({ action: 'test_notification', channel: 'whatsapp', to, templateKey })
        });
        STATE.lastTestWaResult = res.result || { status: 'failed', error: 'Empty response from server.' };
        const box = document.getElementById('wa-test-response-box');
        if (box) box.innerHTML = renderTestWaResponseHtml();
        const st = STATE.lastTestWaResult.status;
        if (st === 'sent') showToast('Fast2SMS Test WhatsApp sent successfully!');
        else showToast(STATE.lastTestWaResult.error || ('Status: ' + st), true);
      } catch (e) {
        STATE.lastTestWaResult = { status: 'failed', error: e.message || 'Request failed.' };
        const box = document.getElementById('wa-test-response-box');
        if (box) box.innerHTML = renderTestWaResponseHtml();
        showToast(e.message, true);
      }
    }
  }

  async function saveSettings(event) {
    event.preventDefault();
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_settings',
          settings: {
            businessName: document.getElementById('set-businessName').value.trim(),
            invoicePrefix: document.getElementById('set-invoicePrefix').value.trim(),
            helplinePhone: document.getElementById('set-helplinePhone').value.trim(),
            landlinePhone: document.getElementById('set-landlinePhone').value.trim(),
            supportEmail: document.getElementById('set-supportEmail').value.trim(),
            whatsappNumber: document.getElementById('set-whatsappNumber').value.trim(),
            workingHours: document.getElementById('set-workingHours').value.trim(),
            registeredAddress: document.getElementById('set-registeredAddress').value.trim(),
            invoiceFooterTerms: document.getElementById('set-invoiceFooterTerms').value.trim(),
            amcIntro: document.getElementById('set-amcIntro').value.trim()
          }
        })
      });
      showToast('Business settings saved ✓');
      await switchOpsTab('settings', { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  // ==================== BUSINESS MAIL (3-COLUMN INBOX & SENT BOX) ====================
  function getAvatarColor(seed) {
    const palette = [
      'bg-[#0A2540] text-white',
      'bg-indigo-600 text-white',
      'bg-emerald-600 text-white',
      'bg-blue-600 text-white',
      'bg-amber-500 text-white',
      'bg-rose-600 text-white',
      'bg-teal-600 text-white'
    ];
    let hash = 0;
    const str = String(seed || 'FF');
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    return palette[hash % palette.length];
  }

  function formatMailDateShort(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    } catch (e) { return ''; }
  }

  function formatMailDateTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  async function loadMailFolder(folder, opts = {}) {
    const targetFolder = String(folder || STATE.mailFolder || 'inbox').toLowerCase();
    STATE.mailFolder = targetFolder;
    const qs = new URLSearchParams({ view: 'mail', folder: targetFolder });
    if (STATE.mailSearch) qs.set('search', STATE.mailSearch);
    if (STATE.mailUnreadOnly) qs.set('unread', '1');
    if (opts.fresh) qs.set('fresh', '1');
    const res = await apiFetch('/api/admin?' + qs.toString());
    STATE.mailMessages = Array.isArray(res.messages) ? res.messages : [];
    STATE.mailCounts = Object.assign({ inbox: 0, unread: 0, starred: 0, sent: 0, drafts: 0, spam: 0, trash: 0 }, res.counts || {});
    STATE.mailSenderEmail = res.senderEmail || 'info@fixfly.in';
    STATE.mailSenderFrom = res.senderFrom || 'Fixfly Innovations <info@fixfly.in>';
    STATE.mailResendConfigured = Boolean(res.resendConfigured);
    STATE.mailHasWebhookSecret = Boolean(res.hasResendWebhookSecret);
    STATE.mailWebhookSecretInvalid = Boolean(res.resendWebhookSecretInvalid);
    STATE.mailWebhookStatus = res.emailWebhookStatus || null;
    if (res.emailSignature) STATE.emailSignatureDraft = mergeSignatureWithDefaults(res.emailSignature, STATE.settings);
    if (STATE.selectedMailId && !STATE.mailMessages.some(m => m.id === STATE.selectedMailId)) {
      STATE.selectedMailId = '';
    }
    renderMailTab();
  }

  function selectMailFolder(folder) {
    STATE.selectedMailId = '';
    loadMailFolder(folder).catch(e => showToast(e.message, true));
  }

  let _mailSearchTimer = null;
  function handleMailSearch(value) {
    STATE.mailSearch = String(value || '');
    clearTimeout(_mailSearchTimer);
    _mailSearchTimer = setTimeout(() => {
      loadMailFolder(STATE.mailFolder || 'inbox').catch(e => showToast(e.message, true));
    }, 260);
  }

  function toggleMailUnreadFilter() {
    STATE.mailUnreadOnly = !STATE.mailUnreadOnly;
    loadMailFolder(STATE.mailFolder || 'inbox').catch(e => showToast(e.message, true));
  }

  async function selectMailMessage(mailId) {
    STATE.selectedMailId = mailId;
    const msg = (STATE.mailMessages || []).find(m => m.id === mailId);
    renderMailTab();
    if (msg && !msg.read) {
      msg.read = true;
      if (STATE.mailCounts && STATE.mailCounts.unread > 0 && (msg.folder || 'inbox') === 'inbox') {
        STATE.mailCounts.unread -= 1;
      }
      renderMailTab();
      try {
        await apiFetch('/api/admin', {
          method: 'POST',
          body: JSON.stringify({ action: 'update_email_flags', id: mailId, read: true })
        });
      } catch (e) {}
    }
  }

  async function toggleMailStar(mailId, ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    const msg = (STATE.mailMessages || []).find(m => m.id === mailId);
    if (!msg) return;
    const next = !msg.starred;
    msg.starred = next;
    renderMailTab();
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_email_flags', id: mailId, starred: next })
      });
      await loadMailFolder(STATE.mailFolder);
    } catch (e) { showToast(e.message, true); }
  }

  async function moveMailFolder(mailId, folder) {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_email_flags', id: mailId, folder })
      });
      STATE.selectedMailId = '';
      showToast('Moved to ' + folder.charAt(0).toUpperCase() + folder.slice(1) + ' ✓');
      await loadMailFolder(STATE.mailFolder, { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  async function deleteMailPermanent(mailId) {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_email_permanent', id: mailId })
      });
      STATE.selectedMailId = '';
      showToast('Email deleted permanently.');
      await loadMailFolder(STATE.mailFolder, { fresh: true });
    } catch (e) { showToast(e.message, true); }
  }

  async function clearInvalidWebhookSecret() {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'clear_invalid_webhook_secret' })
      });
      showToast('Invalid URL secret cleared ✓ Now paste whsec_... or keep blank.');
      await switchOpsTab('settings');
    } catch (e) { showToast(e.message || 'Could not clear secret.', true); }
  }

  function htmlToReadableText(html) {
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

  function renderEmailReceiveDiagHtml(diag) {
    if (!diag) return '';
    if (diag.loading) {
      return `<div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center gap-2"><span class="inline-block w-3.5 h-3.5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"></span>Checking DNS MX record, Resend API Key permissions, Domain Receiving &amp; Webhooks...</div>`;
    }
    if (diag.error) {
      return `<div class="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-[11px] font-semibold text-rose-800">⚠️ Diagnostics failed: ${esc(diag.error)}</div>`;
    }
    const checks = Array.isArray(diag.checks) ? diag.checks : [];
    const hasErr = checks.some(c => c.status === 'error');
    const wrapCls = hasErr ? 'bg-rose-50/70 border-rose-200' : 'bg-emerald-50/60 border-emerald-200';
    return `
      <div class="p-3.5 rounded-2xl border ${wrapCls} space-y-2.5 text-[11px]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-extrabold ${hasErr ? 'text-rose-900' : 'text-emerald-900'}">${hasErr ? '❌' : '✅'} ${esc(diag.summary || 'Receive Diagnostics')}</div>
          <button type="button" onclick="FixflyAdmin.diagnoseEmailReceive()" class="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[10px] font-bold text-slate-700 cursor-pointer">↻ Re-check</button>
        </div>
        <div class="space-y-1.5">
          ${checks.map(c => {
            const badge = c.status === 'ok'
              ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">OK</span>'
              : (c.status === 'error'
                  ? '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[10px]">FIX</span>'
                  : '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-extrabold text-[10px]">WARN</span>');
            return `<div class="p-2 rounded-xl bg-white border border-slate-200/80 space-y-0.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-extrabold text-slate-800">${esc(c.label)}</span>
                ${badge}
              </div>
              <div class="text-slate-600 break-words">${esc(c.detail || '')}</div>
              ${c.fix ? `<div class="text-rose-700 font-semibold pt-0.5">👉 ${esc(c.fix)}</div>` : ''}
            </div>`;
          }).join('')}
        </div>
      </div>`;
  }

  async function diagnoseEmailReceive() {
    STATE.emailReceiveDiag = { loading: true };
    const boxIds = ['email-receive-diag-box', 'mail-receive-diag-box'];
    boxIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = renderEmailReceiveDiagHtml(STATE.emailReceiveDiag);
    });
    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'diagnose_email_receive' })
      });
      STATE.emailReceiveDiag = res;
      if (res && Array.isArray(res.checks) && res.checks.some(c => c.status === 'error')) {
        showToast(res.summary || 'Issues found blocking incoming emails.', true);
      } else {
        showToast((res && res.summary) || 'Email receive check complete ✓');
      }
    } catch (e) {
      STATE.emailReceiveDiag = { error: (e && e.message) || 'Unable to run diagnostics.' };
      showToast(STATE.emailReceiveDiag.error, true);
    }
    boxIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = renderEmailReceiveDiagHtml(STATE.emailReceiveDiag);
    });
  }

  async function syncResendEmails() {
    try {
      showToast('Syncing emails from Resend...');
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({ action: 'sync_resend_emails' })
      });
      if (res.inboundError) {
        showToast('Receive sync error: ' + res.inboundError, true);
      } else if (res.inboundDetailWarning) {
        showToast(`Synced ${res.importedReceived || 0} incoming (body warning: ${res.inboundDetailWarning})`, true);
      } else if (res.sentError) {
        showToast('Synced ' + (res.importedReceived || 0) + ' incoming, sent warning: ' + res.sentError, true);
      } else if ((res.importedReceived || 0) === 0 && (res.receivingApiCount || 0) === 0) {
        showToast(`Resend Receiving me 0 emails hain (${res.importedSent || 0} sent synced). Check Receive Setup dabayein.`, true);
      } else {
        showToast(`Synced ✓ (${res.importedReceived || 0} incoming, ${res.importedSent || 0} sent)`);
      }
      if (STATE.activeTab === 'mail') await loadMailFolder(STATE.mailFolder || 'inbox', { fresh: true });
    } catch (e) { showToast(e.message || 'Resend sync failed.', true); }
  }

  function renderMailStatusBadge(status) {
    const st = String(status || '').toLowerCase();
    if (st === 'delivered' || st === 'opened' || st === 'clicked') return `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 text-emerald-800">${esc(st.toUpperCase())}</span>`;
    if (st === 'sent') return `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-sky-100 text-sky-800">SENT</span>`;
    if (st === 'bounced' || st === 'failed' || st === 'complained') return `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-rose-100 text-rose-800">${esc(st.toUpperCase())}</span>`;
    if (st === 'pending_config') return `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-amber-100 text-amber-800">KEY NEEDED</span>`;
    return '';
  }

  function openMailSettings() {
    STATE.activeSettingsTab = 'email';
    switchOpsTab('settings');
  }

  function renderMailTab() {
    const el = document.getElementById('ops-admin-content');
    if (!el) return;
    const c = STATE.mailCounts || {};
    const folder = STATE.mailFolder || 'inbox';
    const msgs = STATE.mailMessages || [];
    const selected = msgs.find(m => m.id === STATE.selectedMailId) || null;
    const folders = [
      { id: 'inbox', label: 'Inbox', icon: '📥', badge: c.unread || 0, badgeCls: 'bg-emerald-500 text-white' },
      { id: 'starred', label: 'Starred', icon: '⭐', badge: c.starred || 0, badgeCls: 'bg-amber-400 text-amber-950' },
      { id: 'sent', label: 'Sent', icon: '📤', badge: c.sent || 0, badgeCls: 'bg-sky-100 text-sky-800' },
      { id: 'drafts', label: 'Drafts', icon: '📝', badge: c.drafts || 0, badgeCls: 'bg-slate-200 text-slate-700' },
      { id: 'spam', label: 'Spam', icon: '🚫', badge: c.spam || 0, badgeCls: 'bg-amber-200 text-amber-900' },
      { id: 'trash', label: 'Trash', icon: '🗑️', badge: c.trash || 0, badgeCls: 'bg-rose-100 text-rose-700' }
    ];

    const listHtml = msgs.length === 0
      ? `<div class="p-8 text-center text-xs text-slate-400 space-y-2">
          <div class="text-2xl">📭</div>
          <div class="font-bold text-slate-600">No emails in ${esc(folder)}</div>
          <div class="text-[11px]">${folder === 'inbox' ? 'Click Sync Resend or configure your Inbound Webhook in Mail Settings.' : 'Emails you send or move here will appear here.'}</div>
        </div>`
      : msgs.map(m => {
          const isSel = selected && selected.id === m.id;
          const isUnread = !m.read && folder !== 'sent' && folder !== 'drafts';
          const displayName = m.direction === 'outbound'
            ? ('To: ' + (m.to || 'Recipient'))
            : (m.fromName || m.fromEmail || m.from || 'Sender');
          const initials = String(displayName.replace(/^To:\s*/i, '').trim() || 'FF').slice(0, 2).toUpperCase();
          return `
            <div onclick="FixflyAdmin.selectMailMessage('${esc(m.id)}')" class="px-3 py-2.5 border-b border-slate-100 cursor-pointer transition flex items-start gap-2.5 ${isSel ? 'bg-blue-50/90 border-l-4 border-l-indigo-600' : isUnread ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/40 hover:bg-slate-50'}">
              <div class="flex flex-col items-center gap-1 pt-0.5 flex-shrink-0">
                <div class="w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-extrabold shadow-xs ${getAvatarColor(displayName)}">${esc(initials)}</div>
                <button type="button" onclick="FixflyAdmin.toggleMailStar('${esc(m.id)}', event)" class="text-xs leading-none cursor-pointer ${m.starred ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}" title="Star">${m.starred ? '★' : '☆'}</button>
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs truncate ${isUnread ? 'font-extrabold text-[#0A2540]' : 'font-semibold text-slate-700'}">${esc(displayName)}</span>
                  <span class="text-[10px] font-bold text-slate-400 flex-shrink-0">${esc(formatMailDateShort(m.receivedAt || m.sentAt || m.createdAt))}</span>
                </div>
                <div class="flex items-center gap-1.5 mt-0.5">
                  <span class="text-xs truncate ${isUnread ? 'font-bold text-slate-900' : 'font-medium text-slate-600'}">${esc(m.subject || '(No Subject)')}</span>
                  ${m.direction === 'outbound' ? renderMailStatusBadge(m.deliveryStatus) : ''}
                </div>
                <div class="text-[11px] text-slate-500 truncate mt-0.5">${esc(m.snippet || m.text || '(No message preview)')}</div>
              </div>
            </div>`;
        }).join('');

    const readerHtml = !selected
      ? `<div class="h-full min-h-[340px] flex flex-col items-center justify-center text-center p-8 text-slate-400 space-y-2.5">
          <div class="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-2xl">✉️</div>
          <div class="text-sm font-extrabold text-slate-700">Select an email to read</div>
          <div class="text-xs max-w-xs">Click any conversation from the list to view full content, check delivery status, or reply with your custom Fixfly signature.</div>
        </div>`
      : `<div class="flex flex-col h-full">
          <div class="p-4 border-b border-slate-200 bg-slate-50/60 space-y-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-sm sm:text-base font-extrabold text-[#0A2540]">${esc(selected.subject || '(No Subject)')}</h3>
                  ${selected.direction === 'outbound' ? renderMailStatusBadge(selected.deliveryStatus) : '<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 text-emerald-800">INBOUND</span>'}
                </div>
                <div class="text-[11px] text-slate-600 mt-1 space-y-0.5">
                  <div><strong>From:</strong> ${esc(selected.from || selected.fromEmail || 'Unknown')}</div>
                  <div><strong>To:</strong> ${esc(selected.to || STATE.mailSenderEmail || 'info@fixfly.in')}${selected.cc ? ' &nbsp; <strong>Cc:</strong> ' + esc(selected.cc) : ''}</div>
                  <div class="text-[10px] text-slate-400">${esc(formatMailDateTime(selected.receivedAt || selected.sentAt || selected.createdAt))}</div>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                ${selected.folder !== 'drafts'
                  ? `<button type="button" onclick="FixflyAdmin.openMailReply('${esc(selected.id)}')" class="px-3 py-1.5 rounded-xl bg-[#0A2540] hover:bg-blue-900 text-white text-[11px] font-extrabold cursor-pointer">↩ Reply</button>`
                  : `<button type="button" onclick="FixflyAdmin.openMailComposeModal('${esc(selected.id)}')" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold cursor-pointer">✏️ Edit Draft</button>`}
                <button type="button" onclick="FixflyAdmin.toggleMailStar('${esc(selected.id)}')" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-[11px] font-bold cursor-pointer ${selected.starred ? 'text-amber-500 border-amber-300 bg-amber-50' : 'text-slate-600'}">${selected.starred ? '★ Starred' : '☆ Star'}</button>
                ${folder !== 'spam' ? `<button type="button" onclick="FixflyAdmin.moveMailFolder('${esc(selected.id)}', 'spam')" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-50 border border-slate-300 text-amber-800 text-[11px] font-bold cursor-pointer">Spam</button>` : ''}
                ${folder !== 'trash'
                  ? `<button type="button" onclick="FixflyAdmin.moveMailFolder('${esc(selected.id)}', 'trash')" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-slate-300 text-rose-700 text-[11px] font-bold cursor-pointer">Trash</button>`
                  : `<button type="button" onclick="FixflyAdmin.deleteMailPermanent('${esc(selected.id)}')" class="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold cursor-pointer">Delete Forever</button>`}
              </div>
            </div>
            ${selected.error ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800 font-semibold">⚠️ ${esc(selected.error)}</div>` : ''}
            ${selected.detailFetchError ? `<div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-semibold">⚠️ Email body fetch failed: ${esc(selected.detailFetchError)}</div>` : ''}
            ${Array.isArray(selected.attachments) && selected.attachments.length > 0 ? `<div class="flex flex-wrap gap-1.5 pt-1">${selected.attachments.map(a => `<span class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-700">📎 ${esc(a.filename || 'attachment')}${a.size ? ' (' + Math.max(1, Math.round(Number(a.size) / 1024)) + ' KB)' : ''}</span>`).join('')}</div>` : ''}
          </div>
          <div class="p-4 sm:p-5 flex-1 overflow-y-auto bg-white text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">${esc(selected.text || htmlToReadableText(selected.html) || selected.snippet || 'No body content recorded for this email.')}</div>
        </div>`;

    el.innerHTML = `
      <div class="space-y-3">
        ${backToMoreBar('Business Mail')}
        <div id="mail-receive-diag-box">${renderEmailReceiveDiagHtml(STATE.emailReceiveDiag)}</div>
        <div class="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <!-- Top toolbar -->
          <div class="flex flex-wrap items-center gap-2 p-3 border-b border-slate-200 bg-gradient-to-r from-slate-50 to-blue-50/40">
            <div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-extrabold text-[#0A2540]">
              <span>✉️</span><span>All Mailboxes (${(c.inbox || 0) + (c.sent || 0)})</span>
            </div>
            <div class="flex-1 min-w-[180px] relative">
              <input type="text" value="${esc(STATE.mailSearch || '')}" oninput="FixflyAdmin.handleMailSearch(this.value)" placeholder="Search subject, sender, content..." class="w-full bg-white border border-slate-300 focus:border-indigo-500 rounded-xl px-3.5 py-1.5 text-xs outline-none">
            </div>
            <button type="button" onclick="FixflyAdmin.toggleMailUnreadFilter()" class="px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition ${STATE.mailUnreadOnly ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}">Unread</button>
            <button type="button" onclick="FixflyAdmin.diagnoseEmailReceive()" title="Check why incoming emails aren't arriving" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold cursor-pointer">🔍 Check Receive</button>
            <button type="button" onclick="FixflyAdmin.syncResendEmails()" title="Sync from Resend API" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-extrabold cursor-pointer">↻ Sync</button>
            <button type="button" onclick="FixflyAdmin.openMailSettings()" class="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-bold text-[#0A2540] cursor-pointer">⚙️ Mail Settings</button>
          </div>

          <!-- 3-Column body -->
          <div class="grid grid-cols-1 lg:grid-cols-12 min-h-[540px]">
            <!-- Left folder rail -->
            <aside class="lg:col-span-2 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 p-3 flex flex-col justify-between gap-4">
              <div class="space-y-2.5">
                <button type="button" onclick="FixflyAdmin.openMailComposeModal()" class="w-full py-2.5 rounded-xl bg-[#0A2540] hover:bg-blue-900 text-white text-xs font-extrabold shadow-md cursor-pointer transition flex items-center justify-center gap-1.5">
                  <span>✍️</span><span>Compose</span>
                </button>
                <nav class="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
                  ${folders.map(f => {
                    const active = folder === f.id;
                    return `<button type="button" onclick="FixflyAdmin.selectMailFolder('${f.id}')" class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs whitespace-nowrap cursor-pointer transition ${active ? 'bg-slate-200/90 text-[#0A2540] font-extrabold' : 'text-slate-600 hover:bg-slate-100 font-semibold'}">
                      <span class="flex items-center gap-2"><span>${f.icon}</span><span>${f.label}</span></span>
                      ${f.badge > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${f.badgeCls}">${f.badge}</span>` : ''}
                    </button>`;
                  }).join('')}
                </nav>
              </div>
              <div class="hidden lg:block pt-3 border-t border-slate-200 space-y-0.5 text-[10px]">
                <div class="font-extrabold ${STATE.mailResendConfigured ? 'text-emerald-700' : 'text-amber-700'}">${STATE.mailResendConfigured ? '● Resend API • Connected' : '● Resend API • Setup Needed'}</div>
                <div class="text-slate-500 font-mono truncate">${esc(STATE.mailSenderEmail || 'info@fixfly.in')}</div>
              </div>
            </aside>

            <!-- Middle list -->
            <section class="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col max-h-[560px]">
              <div class="px-3 py-2 border-b border-slate-200 bg-white flex items-center justify-between text-[11px] font-extrabold text-slate-600 capitalize">
                <span>${esc(folder)}</span>
                <span class="text-slate-400 font-bold">${msgs.length} email${msgs.length === 1 ? '' : 's'}</span>
              </div>
              <div class="flex-1 overflow-y-auto">${listHtml}</div>
            </section>

            <!-- Right reader pane -->
            <section class="lg:col-span-6 bg-white flex flex-col max-h-[560px]">${readerHtml}</section>
          </div>
        </div>
      </div>`;
  }

  function openMailComposeModal(draftId) {
    const draft = draftId ? (STATE.mailMessages || []).find(m => m.id === draftId) : null;
    const sig = ensureEmailSignatureDraft();
    openModalShell(`
      <div class="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl">
        <div class="px-5 py-3.5 bg-gradient-to-r from-[#0A2540] to-indigo-700 text-white flex items-center justify-between">
          <div>
            <h3 class="text-sm font-extrabold font-heading">${draft ? 'Edit Draft Email' : 'New Business Email'}</h3>
            <p class="text-[10px] text-blue-100">From: ${esc(STATE.mailSenderFrom || 'Fixfly Innovations <info@fixfly.in>')}</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer">×</button>
        </div>
        <form onsubmit="FixflyAdmin.sendMailFromModal(event, '${esc(draft ? draft.id : '')}')" class="p-4 sm:p-5 space-y-3 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div><label class="block font-bold text-slate-700 mb-1">To *</label><input type="email" id="mail-comp-to" required value="${esc(draft ? (draft.to || '') : '')}" placeholder="customer@example.com" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 outline-none"></div>
            <div><label class="block font-bold text-slate-700 mb-1">Cc (Optional)</label><input type="text" id="mail-comp-cc" value="${esc(draft ? (draft.cc || '') : '')}" placeholder="team@fixfly.in" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 outline-none"></div>
          </div>
          <div><label class="block font-bold text-slate-700 mb-1">Subject *</label><input type="text" id="mail-comp-subject" required value="${esc(draft ? (draft.subject || '') : '')}" placeholder="Subject line" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 font-semibold outline-none"></div>
          <div><label class="block font-bold text-slate-700 mb-1">Message *</label><textarea id="mail-comp-body" required rows="7" placeholder="Type your email message here..." class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 outline-none leading-relaxed">${esc(draft ? (draft.text || '') : '')}</textarea></div>
          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input type="checkbox" id="mail-comp-sig" ${sig.enabled !== false ? 'checked' : ''} class="w-4 h-4 accent-emerald-600 rounded">
            <span>Attach Fixfly Email Signature automatically</span>
          </label>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button type="button" onclick="FixflyAdmin.saveMailDraft('${esc(draft ? draft.id : '')}')" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer">💾 Save Draft</button>
            <div class="flex gap-2">
              <button type="button" onclick="FixflyAdmin.closeModal()" class="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-600 font-bold cursor-pointer">Cancel</button>
              <button type="submit" id="mail-comp-send-btn" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:opacity-95 text-white font-extrabold shadow-md cursor-pointer">📤 Send Email</button>
            </div>
          </div>
        </form>
      </div>`);
  }

  function openMailReply(mailId) {
    const msg = (STATE.mailMessages || []).find(m => m.id === mailId);
    if (!msg) return;
    openMailComposeModal();
    setTimeout(() => {
      const toEl = document.getElementById('mail-comp-to');
      const subEl = document.getElementById('mail-comp-subject');
      const bodyEl = document.getElementById('mail-comp-body');
      const replyTo = msg.direction === 'outbound' ? (msg.to || '') : (msg.fromEmail || msg.from || '');
      if (toEl) toEl.value = replyTo.replace(/.*<([^>]+)>.*/, '$1').trim();
      const subj = String(msg.subject || '');
      if (subEl) subEl.value = /^re:/i.test(subj) ? subj : ('Re: ' + subj);
      if (bodyEl) bodyEl.value = `\n\n--- On ${formatMailDateTime(msg.receivedAt || msg.sentAt || msg.createdAt)}, ${msg.fromName || replyTo} wrote: ---\n${msg.text || msg.snippet || ''}`;
      if (bodyEl) { bodyEl.focus(); bodyEl.setSelectionRange(0, 0); }
    }, 30);
  }

  async function saveMailDraft(draftId) {
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_email_draft',
          id: draftId || undefined,
          to: ((document.getElementById('mail-comp-to') || {}).value || '').trim(),
          cc: ((document.getElementById('mail-comp-cc') || {}).value || '').trim(),
          subject: ((document.getElementById('mail-comp-subject') || {}).value || '').trim(),
          text: ((document.getElementById('mail-comp-body') || {}).value || '').trim()
        })
      });
      closeModal();
      showToast('Draft saved ✓');
      await loadMailFolder(STATE.mailFolder, { fresh: true });
    } catch (e) { showToast(e.message || 'Failed to save draft.', true); }
  }

  async function sendMailFromModal(event, draftId) {
    event.preventDefault();
    const btn = document.getElementById('mail-comp-send-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    try {
      const res = await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_email',
          draftId: draftId || undefined,
          to: document.getElementById('mail-comp-to').value.trim(),
          cc: document.getElementById('mail-comp-cc').value.trim(),
          subject: document.getElementById('mail-comp-subject').value.trim(),
          text: document.getElementById('mail-comp-body').value.trim(),
          includeSignature: Boolean((document.getElementById('mail-comp-sig') || {}).checked)
        })
      });
      closeModal();
      if (res.mail && res.mail.deliveryStatus === 'pending_config') {
        showToast('Saved to Sent (configure Resend API Key in Settings to send live).', true);
      } else {
        showToast('Email sent successfully ✓');
      }
      await loadMailFolder('sent', { fresh: true });
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = '📤 Send Email'; }
      showToast(e.message || 'Failed to send email.', true);
    }
  }

  // ==================== SHARED BOTTOM-SHEET / MODAL HOST ====================
  function openModalShell(html) {
    let host = document.getElementById('fixfly-ops-modal-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'fixfly-ops-modal-host';
      host.className = 'fixed inset-0 bg-brandNavy/65 backdrop-blur-sm z-[70] flex items-end sm:items-center justify-center sm:p-4 overflow-y-auto';
      document.body.appendChild(host);
    }
    // Never close Admin popups when clicking outside the dialog; only explicit Close (✕) or form actions close it.
    host.onclick = null;
    host.innerHTML = html;
    host.classList.remove('hidden');
    try {
      if (window.FixflyAdminNative && typeof window.FixflyAdminNative.setPullBlocked === 'function') {
        window.FixflyAdminNative.setPullBlocked(true);
      }
    } catch (_) {}
  }

  function closeModal() {
    const host = document.getElementById('fixfly-ops-modal-host');
    if (host) {
      host.classList.add('hidden');
      host.innerHTML = '';
    }
    STATE.modalBooking = null;
    STATE.rescheduleImages = [];
    try {
      if (window.FixflyAdminNative && typeof window.FixflyAdminNative.setPullBlocked === 'function') {
        window.FixflyAdminNative.setPullBlocked(false);
      }
    } catch (_) {}
  }

  // ==================== MODAL 1: + ADD NEW TASK (ALL FIELDS OPTIONAL) ====================
  function selectNewTaskDevice(dev) {
    STATE.newTaskDeviceType = STATE.newTaskDeviceType === dev ? '' : dev;
    document.querySelectorAll('#nt-device-chips .nt-dev-chip').forEach(btn => {
      const active = btn.getAttribute('data-dev') === STATE.newTaskDeviceType;
      btn.className = 'nt-dev-chip py-2 px-2 rounded-xl text-xs font-bold transition active:scale-95 cursor-pointer ' +
        (active ? 'bg-brandBlue text-white border-2 border-brandBlue shadow-xs' : 'bg-slate-50 text-slate-700 border border-slate-200 hover:border-brandBlue');
    });
  }

  function openCreateBookingModal() {
    STATE.newTaskDeviceType = '';
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-[11px] font-extrabold text-brandBlue bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-100">All Fields Optional</span>
            <h3 class="text-xl font-extrabold text-brandNavy font-heading mt-1">Add New Task</h3>
            <p class="text-xs text-slate-500">Enter only what you have — WhatsApp &amp; Email updates trigger automatically if provided.</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-2 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold">✕</button>
        </div>

        <div id="nt-result-box" class="hidden"></div>

        <form id="nt-form" onsubmit="FixflyAdmin.submitCreateBooking(event)" novalidate class="space-y-3.5 text-xs">
          <div>
            <label for="nt-phone" class="block font-bold text-slate-700 mb-1">WhatsApp Number <span class="text-slate-400 font-normal">(Optional)</span></label>
            <input type="tel" id="nt-phone" placeholder="e.g. 9876543210" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="nt-name" class="block font-bold text-slate-700 mb-1">Customer Name <span class="text-slate-400 font-normal">(Optional)</span></label>
              <input type="text" id="nt-name" placeholder="e.g. Rahul Sharma" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
            </div>
            <div>
              <label for="nt-email" class="block font-bold text-slate-700 mb-1">Email <span class="text-slate-400 font-normal">(Optional)</span></label>
              <input type="email" id="nt-email" placeholder="customer@example.com" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
            </div>
          </div>

          <div>
            <label for="nt-address" class="block font-bold text-slate-700 mb-1">Service Address *</label>
            <input type="text" id="nt-address" required placeholder="Flat / Building, Area, Landmark, City *" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
          </div>

          <div class="space-y-2">
            <label for="nt-device-model" class="block font-bold text-slate-700">Device Type / Model <span class="text-slate-400 font-normal">(Optional)</span></label>
            <div id="nt-device-chips" class="grid grid-cols-4 gap-1.5">
              <button type="button" data-dev="Laptop" onclick="FixflyAdmin.selectNewTaskDevice('Laptop')" class="nt-dev-chip py-2 px-2 rounded-xl text-xs font-bold bg-slate-50 text-slate-700 border border-slate-200 hover:border-brandBlue transition cursor-pointer">Laptop</button>
              <button type="button" data-dev="Desktop PC" onclick="FixflyAdmin.selectNewTaskDevice('Desktop PC')" class="nt-dev-chip py-2 px-2 rounded-xl text-xs font-bold bg-slate-50 text-slate-700 border border-slate-200 hover:border-brandBlue transition cursor-pointer">Desktop</button>
              <button type="button" data-dev="All-in-One PC" onclick="FixflyAdmin.selectNewTaskDevice('All-in-One PC')" class="nt-dev-chip py-2 px-2 rounded-xl text-xs font-bold bg-slate-50 text-slate-700 border border-slate-200 hover:border-brandBlue transition cursor-pointer">All-in-One</button>
              <button type="button" data-dev="Gaming PC" onclick="FixflyAdmin.selectNewTaskDevice('Gaming PC')" class="nt-dev-chip py-2 px-2 rounded-xl text-xs font-bold bg-slate-50 text-slate-700 border border-slate-200 hover:border-brandBlue transition cursor-pointer">Gaming PC</button>
            </div>
            <input type="text" id="nt-device-model" placeholder="e.g. HP Pavilion 15, MacBook Air M2, Dell Optiplex" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
          </div>

          <div>
            <label for="nt-issue" class="block font-bold text-slate-700 mb-1">Issue / Problem Description <span class="text-slate-400 font-normal">(Optional)</span></label>
            <textarea id="nt-issue" rows="2" placeholder="e.g. Screen flickering, battery draining fast, not turning on..." class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none"></textarea>
          </div>

          <div>
            <label for="nt-engineer" class="block font-bold text-slate-700 mb-1">Assign Engineer Now <span class="text-slate-400 font-normal">(Optional • Triggers Auto-Email &amp; Vendor Ring)</span></label>
            <select id="nt-engineer" class="w-full text-sm bg-slate-50 border border-slate-200 focus:border-brandBlue focus:bg-white rounded-2xl px-4 py-3 text-slate-800 focus:outline-none">
              <option value="">Unassigned (Assign later)</option>
              ${STATE.engineers.filter(e => e.active !== false).map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.city || 'Active')})</option>`).join('')}
            </select>
          </div>

          <div id="cb-error" class="hidden p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold"></div>

          <button type="submit" id="cb-submit" class="w-full bg-gradient-to-r from-brandBlue to-brandSky hover:brightness-105 text-white font-extrabold text-sm py-3.5 rounded-2xl shadow-lg active:scale-[0.99] transition cursor-pointer">
            Create Task
          </button>
        </form>
      </div>`);
  }

  async function submitCreateBooking(event) {
    event.preventDefault();
    const errEl = document.getElementById('cb-error');
    const btn = document.getElementById('cb-submit');
    const form = document.getElementById('nt-form');
    const resBox = document.getElementById('nt-result-box');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving Task...'; }

    const ntAddressVal = ((document.getElementById('nt-address') || {}).value || '').replace(/[\r\n]+/g, ' ').trim();
    if (!ntAddressVal) {
      if (errEl) { errEl.textContent = 'Please enter service address (one line).'; errEl.classList.remove('hidden'); }
      if (btn) { btn.disabled = false; btn.textContent = 'Create Task'; }
      const addrEl = document.getElementById('nt-address');
      if (addrEl) addrEl.focus();
      return;
    }

    try {
      const assignedEngineerId = ((document.getElementById('nt-engineer') || {}).value || '').trim();
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          idempotencyKey: 'adm_create_' + Date.now(),
          source: 'admin_manual',
          customerPhone: ((document.getElementById('nt-phone') || {}).value || '').trim(),
          customerName: ((document.getElementById('nt-name') || {}).value || '').trim(),
          customerEmail: ((document.getElementById('nt-email') || {}).value || '').trim(),
          serviceAddress: ntAddressVal,
          deviceCategory: STATE.newTaskDeviceType || '',
          deviceModel: ((document.getElementById('nt-device-model') || {}).value || '').trim(),
          issueSummary: ((document.getElementById('nt-issue') || {}).value || '').trim(),
          assignedEngineerId: assignedEngineerId || undefined
        })
      });

      const b = res.booking || {};
      const notifs = res.notifications || {};
      const engNotif = res.engineerNotification || null;
      const wa = notifs.whatsapp || { status: 'skipped', reason: 'No WhatsApp number provided.' };
      const em = notifs.email || { status: 'skipped', reason: 'No email address provided.' };
      const waMeta = notifStatusMeta(wa.status);
      const emMeta = notifStatusMeta(em.status);
      const trackUrl = res.trackingUrl || (b.notificationSummary && b.notificationSummary.trackingUrl) || '';

      if (form) form.classList.add('hidden');
      if (resBox) {
        resBox.classList.remove('hidden');
        resBox.innerHTML = `
          <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-3.5 text-xs">
            <div class="flex items-center gap-2 text-emerald-800 font-extrabold text-sm">
              <span class="w-6 h-6 rounded-full bg-emerald-600 text-white inline-flex items-center justify-center text-xs">✓</span>
              <span>Task Created Successfully</span>
            </div>

            <div class="bg-white rounded-2xl p-3.5 border border-emerald-200/80 text-center">
              <div class="text-[10px] font-bold uppercase tracking-widest text-slate-400">Booking ID</div>
              <div class="text-xl font-mono font-extrabold text-brandNavy">${esc(b.bookingCode)}</div>
              <div class="text-[11px] text-slate-600 mt-0.5">${esc(b.customerName)} • ${esc(formatDeviceDisplay(b))}</div>
              ${b.serviceAddress ? `<div class="text-[11px] text-slate-500 mt-1 break-words [overflow-wrap:anywhere]">📍 ${esc(b.serviceAddress)}</div>` : ''}
              ${(() => {
                const createdLocUrl = buildCustomerLocationUrl(b);
                if (!createdLocUrl) return '';
                return `<div class="mt-2.5">
                  <a href="${esc(createdLocUrl)}" data-location-url="${esc(createdLocUrl)}" target="_blank" rel="noopener" class="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition">📍 Location</a>
                </div>`;
              })()}
            </div>

            ${engNotif ? `
              <div class="bg-white rounded-2xl p-3.5 border border-blue-200 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-extrabold text-brandNavy">Engineer Alert (${esc(engNotif.engineerName)})</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${engNotif.emailStatus === 'sent' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}">${engNotif.emailStatus === 'sent' ? 'Email has been sent ✓' : esc(engNotif.emailStatus)}</span>
                </div>
                <div class="text-[11px] text-slate-600">${engNotif.emailStatus === 'sent' ? ('Sent task details & View Task link to ' + esc(engNotif.engineerEmail)) : esc(engNotif.emailError || 'Vendor phone alert ringing until accepted.')}</div>
                ${engNotif.whatsappUrl ? `<a href="${esc(engNotif.whatsappUrl)}" target="_blank" rel="noopener" class="inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-xs transition">💬 Send Task Details on WhatsApp to Engineer</a>` : ''}
              </div>` : ''}

            <!-- Real Notification Delivery Status (Never Faked) -->
            <div class="bg-white rounded-2xl p-3.5 border border-slate-200 space-y-2.5">
              <div class="font-extrabold text-brandNavy">Customer Notification Status</div>

              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-slate-700">WhatsApp</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${waMeta.cls}">${esc(waMeta.label)}</span>
                </div>
                ${(wa.error || wa.reason) && wa.status !== 'sent' ? `<div class="text-[11px] text-slate-500">${esc(wa.error || wa.reason)}</div>` : ''}
                ${b.id ? `<button type="button" onclick="FixflyAdmin.openBookingWhatsAppPopup('${esc(b.id)}')" class="mt-1 inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-xs transition cursor-pointer">💬 Share Attractive Booking Confirmation on WhatsApp</button>` : (wa.fallbackUrl ? `<a href="${esc(wa.fallbackUrl)}" target="_blank" rel="noopener" class="mt-1 inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-xs transition">💬 Send WhatsApp Message with Status Link</a>` : '')}
              </div>

              <div class="pt-2 border-t border-slate-100 space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-slate-700">Email</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${emMeta.cls}">${esc(emMeta.label)}</span>
                </div>
                ${(em.error || em.reason) && em.status !== 'sent' ? `<div class="text-[11px] text-slate-500">${esc(em.error || em.reason)}</div>` : ''}
              </div>

              ${trackUrl ? `
                <div class="pt-2 border-t border-slate-100">
                  <button type="button" onclick="FixflyAdmin.copyText('${esc(trackUrl)}', 'Customer booking link')" class="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-brandNavy font-bold text-xs transition">🔗 Copy Clickable Customer Status Link</button>
                </div>` : ''}
            </div>

            <button type="button" onclick="FixflyAdmin.closeModal(); FixflyAdmin.selectTaskFilter('pending');" class="w-full py-3 rounded-2xl bg-brandNavy hover:bg-slate-800 text-white font-extrabold text-sm transition cursor-pointer">
              Done — View Pending Tasks
            </button>
          </div>`;
      }
      STATE.taskFilter = 'pending';
      if (b && b.id) applyLocalBookingMutation({ upsertBooking: b });
      switchOpsTab('tasks', { fresh: true }).catch(() => {});
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Create Task'; }
    }
  }

  // ==================== MODAL 2: COMPLETE TASK (Strict 5 Warranty Options + NON-GST PDF) ====================
  function renderSpareRowsHtml() {
    const container = document.getElementById('ct-spares-container');
    if (!container) return;
    container.innerHTML = STATE.completeSpares.map((row, idx) => `
      <div class="grid grid-cols-12 gap-1.5 items-end bg-white p-2 rounded-xl border border-sky-200 shadow-2xs">
        <div class="col-span-12 sm:col-span-4">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Part Name</label>
          <input type="text" value="${esc(row.partName)}" oninput="FixflyAdmin.updateSpare(${idx}, 'partName', this.value)" placeholder="e.g. 512GB NVMe SSD" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:bg-white focus:border-brandBlue focus:outline-none">
        </div>
        <div class="col-span-3 sm:col-span-2">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Qty</label>
          <input type="number" min="1" value="${esc(row.quantity)}" oninput="FixflyAdmin.updateSpare(${idx}, 'quantity', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold">
        </div>
        <div class="col-span-4 sm:col-span-2">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Unit (₹)</label>
          <input type="number" min="0" step="0.01" value="${esc(row.unitPrice)}" oninput="FixflyAdmin.updateSpare(${idx}, 'unitPrice', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold">
        </div>
        <div class="col-span-4 sm:col-span-3">
          <label class="block text-[9.5px] font-bold text-slate-500 mb-0.5">Warranty</label>
          <select onchange="FixflyAdmin.updateSpare(${idx}, 'warrantyCode', this.value)" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5 text-xs">
            ${WARRANTY_SELECT_OPTIONS.map(w => `<option value="${w.code}" ${row.warrantyCode === w.code ? 'selected' : ''}>${w.label}</option>`).join('')}
          </select>
        </div>
        <div class="col-span-1 text-right">
          <button type="button" onclick="FixflyAdmin.removeSpare(${idx})" class="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-xs inline-flex items-center justify-center cursor-pointer" aria-label="Remove spare">✕</button>
        </div>
      </div>`).join('') || '<div class="text-[10.5px] text-slate-500">No spare parts added yet. Tap "+ Add Spare" if any part was replaced.</div>';
  }

  function computeCompleteLiveTotals() {
    let sparesTotal = 0;
    for (const s of STATE.completeSpares) {
      if (!String(s.partName || '').trim()) continue;
      const qty = Math.max(1, Math.round(Number(s.quantity || 1)));
      const unit = Math.max(0, Number(s.unitPrice || 0));
      sparesTotal += qty * unit;
    }
    const scEl = document.getElementById('ct-service-charge');
    const discEl = document.getElementById('ct-discount');
    const serviceCharge = Math.max(0, Number((scEl && scEl.value) || 0));
    const discount = Math.max(0, Number((discEl && discEl.value) || 0));
    const subtotal = Math.round((sparesTotal + serviceCharge) * 100) / 100;
    const grandTotal = Math.round(Math.max(0, subtotal - discount) * 100) / 100;
    return { sparesTotal, serviceCharge, subtotal, discount, grandTotal };
  }

  function updateCompleteLiveSummary() {
    const t = computeCompleteLiveTotals();
    const box = document.getElementById('ct-live-summary');
    if (box) {
      box.innerHTML = `
        <div class="flex items-center justify-between gap-2 text-white">
          <div>
            <div class="text-[10.5px] text-sky-100">Spares <strong class="text-white">${esc(formatInr(t.sparesTotal))}</strong> • Service <strong class="text-white">${esc(formatInr(t.serviceCharge))}</strong>${t.discount > 0 ? ' • <span class="text-amber-300 font-bold">Disc -' + esc(formatInr(t.discount)) + '</span>' : ''}</div>
            <div class="text-xs font-extrabold mt-0.5">Grand Total (Paid in Full)</div>
          </div>
          <div class="text-right shrink-0">
            <div class="text-lg font-extrabold text-white leading-tight">${esc(formatInr(t.grandTotal))}</div>
            <span class="inline-block text-[9.5px] font-extrabold bg-emerald-400/20 text-emerald-200 border border-emerald-300/30 px-2 py-0.5 rounded-full">✓ Pending Balance: ₹0</span>
          </div>
        </div>`;
    }
  }

  function addSpareRow() {
    STATE.completeSpares.push({ partName: '', quantity: 1, unitPrice: 0, warrantyCode: '90_days' });
    renderSpareRowsHtml();
    updateCompleteLiveSummary();
  }

  function updateSpare(idx, field, val) {
    if (!STATE.completeSpares[idx]) return;
    STATE.completeSpares[idx][field] = val;
    updateCompleteLiveSummary();
  }

  function removeSpare(idx) {
    STATE.completeSpares.splice(idx, 1);
    renderSpareRowsHtml();
    updateCompleteLiveSummary();
  }

  function openCompleteModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    STATE.completeSpares = [];
    STATE.completeIdemKey = 'complete_' + b.id + '_' + Date.now();
    STATE.completeSubmitting = false;

    const wOpts = WARRANTY_SELECT_OPTIONS.map(w => `<option value="${w.code}">${w.label}</option>`).join('');
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div class="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold tracking-wide uppercase">✓ Complete</span>
              <span class="text-[11px] font-bold text-emerald-50 truncate">${esc(b.bookingCode)}</span>
            </div>
            <h3 class="text-base font-extrabold font-heading truncate mt-0.5">${esc(b.customerName)}</h3>
            <p class="text-[11px] text-emerald-100 truncate">${esc(formatDeviceDisplay(b))} • Auto Paid Invoice</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="w-9 h-9 rounded-xl bg-white/20 hover:bg-white/30 text-white font-bold inline-flex items-center justify-center shrink-0 cursor-pointer" aria-label="Close complete modal">✕</button>
        </div>

        <form onsubmit="FixflyAdmin.submitCompleteTask(event)" class="p-4 space-y-3 text-xs overflow-y-auto flex-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="sm:col-span-2">
              <label class="block text-[11px] font-extrabold text-emerald-900 mb-1">Work Performed / Resolution *</label>
              <textarea id="ct-resolution" rows="2" required placeholder="e.g. Keyboard &amp; battery replaced, system tested OK" class="w-full bg-emerald-50/35 border border-emerald-200 rounded-xl px-3 py-2 focus:bg-white focus:border-emerald-500 focus:outline-none"></textarea>
            </div>
            <div class="sm:col-span-2">
              <label class="block text-[11px] font-extrabold text-slate-700 mb-1">Engineer Name *</label>
              <input type="text" id="ct-eng-name" value="${esc(b.assignedEngineerName || 'Fixfly Engineer')}" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold focus:bg-white focus:border-emerald-500 focus:outline-none">
            </div>
          </div>

          <div class="border border-sky-200 rounded-2xl p-2.5 space-y-2 bg-gradient-to-br from-sky-50/70 to-indigo-50/50">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] font-extrabold text-brandNavy flex items-center gap-1.5">
                <span class="w-5 h-5 rounded-lg bg-sky-100 text-brandBlue inline-flex items-center justify-center text-[11px]">⚙</span>
                <span>Spare Parts Used</span>
              </span>
              <button type="button" onclick="FixflyAdmin.addSpareRow()" class="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-brandBlue to-indigo-600 text-white text-[11px] font-extrabold shadow-xs active:scale-95 transition cursor-pointer">+ Add Spare</button>
            </div>
            <div id="ct-spares-container" class="space-y-1.5"></div>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Service (₹)</label>
              <input type="number" id="ct-service-charge" min="0" step="0.01" value="0" oninput="FixflyAdmin.updateCompleteLiveSummary()" class="w-full bg-white border border-emerald-200 rounded-xl px-2.5 py-2 font-extrabold text-emerald-900 focus:border-emerald-500 focus:outline-none">
            </div>
            <div>
              <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Warranty</label>
              <select id="ct-service-warranty" class="w-full bg-white border border-slate-200 rounded-xl px-2 py-2 font-semibold">${wOpts}</select>
            </div>
            <div>
              <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Discount (₹)</label>
              <input type="number" id="ct-discount" min="0" step="0.01" value="0" oninput="FixflyAdmin.updateCompleteLiveSummary()" class="w-full bg-white border border-amber-200 rounded-xl px-2.5 py-2 font-extrabold text-amber-800 focus:border-amber-500 focus:outline-none">
            </div>
          </div>

          <div id="ct-live-summary" class="p-3 rounded-2xl bg-gradient-to-br from-[#0B1F3A] via-[#102E54] to-[#0F4C5C] shadow-md"></div>
          <div id="ct-error" class="hidden p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold"></div>

          <div class="flex gap-2 pt-0.5">
            <button type="submit" id="ct-submit" class="flex-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-105 text-white font-extrabold py-3 px-4 rounded-2xl shadow-lg shadow-emerald-600/25 transition active:scale-[0.985] cursor-pointer">
              ✓ Complete &amp; Generate Paid Invoice
            </button>
            <button type="button" onclick="FixflyAdmin.closeModal()" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer">Back</button>
          </div>
        </form>
      </div>`);
    renderSpareRowsHtml();
    updateCompleteLiveSummary();
  }

  function gatherCompletePayload(action) {
    const totals = computeCompleteLiveTotals();
    return {
      action,
      bookingId: STATE.modalBooking.id,
      resolutionNote: document.getElementById('ct-resolution').value.trim(),
      engineerName: document.getElementById('ct-eng-name').value.trim(),
      spares: STATE.completeSpares.filter(s => String(s.partName || '').trim()),
      serviceCharge: totals.serviceCharge,
      serviceWarrantyCode: document.getElementById('ct-service-warranty').value,
      otherCharges: 0,
      discount: totals.discount,
      markPaidInFull: true,
      amountPaid: totals.grandTotal,
      paymentMethod: 'Paid'
    };
  }

  async function previewCompleteTotals() {
    updateCompleteLiveSummary();
  }

  async function submitCompleteTask(event) {
    event.preventDefault();
    if (STATE.completeSubmitting) return;
    const errEl = document.getElementById('ct-error');
    const btn = document.getElementById('ct-submit');
    if (errEl) errEl.classList.add('hidden');
    STATE.completeSubmitting = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Generating Invoice...'; }

    try {
      const completePayload = Object.assign({ idempotencyKey: STATE.completeIdemKey }, gatherCompletePayload('complete'));
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify(completePayload)
      });
      const completedId = (STATE.modalBooking && STATE.modalBooking.id) || (res.booking && res.booking.id) || '';
      if (completedId) delete STATE.hydratedBookingsById[completedId];
      const completedPatch = res.booking
        ? Object.assign({}, res.booking, { status: 'Completed' })
        : (STATE.modalBooking ? Object.assign({}, STATE.modalBooking, { status: 'Completed', invoiceNumber: (res.invoice && res.invoice.invoiceNumber) || STATE.modalBooking.invoiceNumber }) : null);
      STATE.taskFilter = 'completed';
      STATE.activeTab = 'tasks';
      if (completedPatch) applyLocalBookingMutation({ upsertBooking: completedPatch });
      closeModal();
      showToast('Task completed! Invoice ' + ((res.invoice && res.invoice.invoiceNumber) || '') + ' created.');
      await switchOpsTab('tasks', { fresh: true });
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      STATE.completeSubmitting = false;
      if (btn) { btn.disabled = false; btn.textContent = '✓ Complete & Generate Paid Invoice'; }
    }
  }

  // ==================== MODAL 3: RESCHEDULE TASK ====================
  function setRescheduleReasonChip(text) {
    const el = document.getElementById('rs-reason');
    if (el) { el.value = String(text || ''); el.focus(); }
  }

  function renderRescheduleProofGrid() {
    const prev = document.getElementById('rs-preview');
    const countPill = document.getElementById('rs-photo-count-pill');
    const imgs = Array.isArray(STATE.rescheduleImages) ? STATE.rescheduleImages : [];
    const n = imgs.length;
    if (countPill) {
      if (n >= 2) {
        countPill.className = 'px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold shrink-0';
        countPill.textContent = `${n}/5 • Ready ✓`;
      } else {
        countPill.className = 'px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0';
        countPill.textContent = `${n}/5 • Min 2`;
      }
    }
    if (prev) {
      prev.innerHTML = imgs.map((img, i) => `
        <div class="relative aspect-square rounded-xl overflow-hidden border-2 ${img.url ? 'border-emerald-400' : 'border-sky-300'} bg-white shadow-2xs">
          <img src="${esc(img.url || img.dataUrl)}" alt="Proof ${i + 1}" class="w-full h-full object-cover">
          <span class="absolute bottom-0.5 left-0.5 px-1 rounded bg-slate-900/75 text-white text-[9px] font-extrabold">${i + 1}</span>
          <button type="button" onclick="FixflyAdmin.removeRescheduleImage(${i})" class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow cursor-pointer" aria-label="Remove proof photo ${i + 1}">×</button>
        </div>
      `).join('');
    }
  }

  function removeRescheduleImage(idx) {
    if (!Array.isArray(STATE.rescheduleImages)) return;
    STATE.rescheduleImages.splice(idx, 1);
    renderRescheduleProofGrid();
    const statusEl = document.getElementById('rs-upload-status');
    const n = STATE.rescheduleImages.length;
    if (statusEl) {
      statusEl.className = n >= 2
        ? 'text-[10.5px] font-bold text-emerald-700'
        : 'text-[10.5px] font-semibold text-rose-700';
      statusEl.textContent = n >= 2
        ? `✓ ${n} proof photos ready (max 5).`
        : `Add ${2 - n} more proof photo(s) to continue (2 to 5 required).`;
    }
  }

  function openRescheduleModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    STATE.rescheduleImages = [];
    const minDate = getTodayYmd();
    const quickReasons = ['Spare part ordered', 'Customer requested next slot', 'Device inspection needed'];
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div class="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wide">📅 Reschedule</span>
              <span class="text-[11px] font-bold text-amber-50 truncate">${esc(b.bookingCode)}</span>
            </div>
            <h3 class="text-base font-extrabold font-heading truncate mt-0.5">${esc(b.customerName)}</h3>
            <p class="text-[11px] text-amber-100 truncate">Customer gets Email &amp; WhatsApp with proof photos</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="w-9 h-9 rounded-xl bg-white/20 hover:bg-white/30 text-white font-bold inline-flex items-center justify-center shrink-0 cursor-pointer" aria-label="Close reschedule modal">✕</button>
        </div>

        <form onsubmit="FixflyAdmin.submitReschedule(event)" class="p-4 space-y-3 text-xs overflow-y-auto flex-1">
          <div class="space-y-1.5">
            <label class="block text-[11px] font-extrabold text-amber-900">Reschedule Reason *</label>
            <div class="flex flex-wrap gap-1.5">
              ${quickReasons.map(r => `<button type="button" onclick="FixflyAdmin.setRescheduleReasonChip('${esc(r)}')" class="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10.5px] font-bold cursor-pointer transition">${esc(r)}</button>`).join('')}
            </div>
            <textarea id="rs-reason" rows="2" required placeholder="Explain why the visit is being rescheduled..." class="w-full bg-amber-50/35 border border-amber-200 rounded-xl px-3 py-2 focus:bg-white focus:border-amber-500 focus:outline-none"></textarea>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">New Date *</label>
              <input type="date" id="rs-date" min="${esc(minDate)}" value="${esc(minDate)}" required class="w-full bg-white border border-amber-200 rounded-xl px-2.5 py-2 font-bold focus:border-amber-500 focus:outline-none">
            </div>
            <div>
              <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Time Slot *</label>
              <input type="text" id="rs-time" value="12:00 PM - 3:00 PM" required class="w-full bg-white border border-amber-200 rounded-xl px-2.5 py-2 font-bold focus:border-amber-500 focus:outline-none">
            </div>
          </div>

          <div class="rounded-2xl border-2 border-dashed border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-sky-50/60 to-amber-50/50 p-3 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <div>
                <p class="text-[11px] font-extrabold text-brandNavy">📸 Proof Photos (2 to 5 Required)</p>
                <p class="text-[10px] text-slate-500">Capture live photo or pick from gallery</p>
              </div>
              <span id="rs-photo-count-pill" class="px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0">0/5 • Min 2</span>
            </div>

            <input type="file" id="rs-camera-input" accept="image/*" capture="environment" onchange="FixflyAdmin.handleRescheduleFiles(this)" class="hidden">
            <input type="file" id="rs-images" accept="image/jpeg,image/png,image/webp,image/*" multiple onchange="FixflyAdmin.handleRescheduleFiles(this)" class="hidden">

            <div class="grid grid-cols-2 gap-2">
              <button type="button" onclick="document.getElementById('rs-camera-input').click()" class="py-2.5 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-extrabold text-[11px] shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition">
                <span>📷</span><span>Take Photo</span>
              </button>
              <button type="button" onclick="document.getElementById('rs-images').click()" class="py-2.5 px-3 rounded-xl bg-white hover:bg-sky-50 text-brandBlue border border-sky-300 font-extrabold text-[11px] shadow-2xs inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition">
                <span>🖼️</span><span>Upload Photos</span>
              </button>
            </div>

            <div id="rs-preview" class="grid grid-cols-5 gap-1.5"></div>
            <div id="rs-upload-status" class="text-[10.5px] font-semibold text-slate-600">Add 2 to 5 clear proof images to continue.</div>
          </div>

          <div>
            <label class="block text-[10.5px] font-bold text-slate-600 mb-1">Internal Note (Optional)</label>
            <input type="text" id="rs-internal" placeholder="Private admin note" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 focus:bg-white focus:border-amber-500 focus:outline-none">
          </div>

          <div id="rs-error" class="hidden p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold"></div>

          <div class="flex gap-2 pt-0.5">
            <button type="submit" id="rs-submit" class="flex-1 bg-gradient-to-r from-amber-500 to-orange-600 hover:brightness-105 text-white font-extrabold py-3 rounded-2xl shadow-lg shadow-amber-500/25 active:scale-[0.985] transition cursor-pointer">📅 Confirm Reschedule</button>
            <button type="button" onclick="FixflyAdmin.closeModal()" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer">Back</button>
          </div>
        </form>
      </div>`);
    renderRescheduleProofGrid();
  }

  async function handleRescheduleFiles(input) {
    const errEl = document.getElementById('rs-error');
    const statusEl = document.getElementById('rs-upload-status');
    const submitBtn = document.getElementById('rs-submit');
    if (errEl) errEl.classList.add('hidden');
    if (!Array.isArray(STATE.rescheduleImages)) STATE.rescheduleImages = [];

    const rawFiles = Array.from((input && input.files) || []);
    if (!rawFiles.length) return;
    const remaining = Math.max(0, 5 - STATE.rescheduleImages.length);
    if (remaining <= 0) {
      if (errEl) { errEl.textContent = 'Maximum 5 proof photos allowed.'; errEl.classList.remove('hidden'); }
      if (input) input.value = '';
      return;
    }
    const files = rawFiles.slice(0, remaining);
    if (rawFiles.length > remaining) {
      showToast(`Only first ${remaining} photo(s) added (max 5 total).`);
    }

    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Uploading Photos...'; }
    if (statusEl) {
      statusEl.className = 'text-[10.5px] font-bold text-indigo-700';
      statusEl.textContent = 'Uploading ' + files.length + ' proof photo(s)...';
    }

    try {
      let cloudCount = 0;
      for (let idx = 0; idx < files.length; idx++) {
        const f = files[idx];
        if (f.size > 6 * 1024 * 1024) {
          showToast(`${f.name} exceeds 6MB limit and was skipped.`, true);
          continue;
        }
        let uploaded = null;
        if (window.FixflyCloudinary && typeof window.FixflyCloudinary.uploadImage === 'function') {
          try {
            const res = await window.FixflyCloudinary.uploadImage(f, {
              folder: 'fixfly/reschedules',
              onProgress: (pct) => {
                if (statusEl) {
                  statusEl.textContent = 'Uploading photo ' + (idx + 1) + '/' + files.length + ' (' + pct + '%)...';
                }
              }
            });
            if (res && (res.optimizedUrl || res.url)) {
              uploaded = {
                url: res.optimizedUrl || res.url,
                publicId: res.publicId || '',
                fileName: f.name || ('proof_' + (STATE.rescheduleImages.length + 1) + '.jpg')
              };
              cloudCount++;
            }
          } catch (cloudErr) {
            console.warn('[Fixfly Admin] Cloudinary upload fallback:', cloudErr.message);
          }
        }

        if (uploaded) {
          STATE.rescheduleImages.push(uploaded);
        } else {
          const parsed = await fileToDataUrl(f);
          STATE.rescheduleImages.push(parsed);
        }
        renderRescheduleProofGrid();
      }
      renderRescheduleProofGrid();
      const total = STATE.rescheduleImages.length;
      if (statusEl) {
        if (total >= 2) {
          statusEl.className = 'text-[10.5px] font-bold text-emerald-700';
          statusEl.textContent = cloudCount > 0
            ? ('✓ ' + total + ' proof photo(s) uploaded & ready!')
            : ('✓ ' + total + ' proof photo(s) attached & ready.');
        } else {
          statusEl.className = 'text-[10.5px] font-bold text-rose-700';
          statusEl.textContent = 'Please add ' + (2 - total) + ' more photo(s) (minimum 2 required).';
        }
      }
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (input) input.value = '';
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '📅 Confirm Reschedule'; }
    }
  }

  async function submitReschedule(event) {
    event.preventDefault();
    const errEl = document.getElementById('rs-error');
    const statusEl = document.getElementById('rs-upload-status');
    const btn = document.getElementById('rs-submit');
    if (errEl) errEl.classList.add('hidden');
    const proofImgs = Array.isArray(STATE.rescheduleImages) ? STATE.rescheduleImages : [];
    if (proofImgs.length < 2) {
      const msg = `Minimum 2 proof photos required (${proofImgs.length}/5 added).`;
      if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      if (statusEl) { statusEl.className = 'text-[10.5px] font-extrabold text-rose-700'; statusEl.textContent = msg; }
      showToast('Please capture or upload 2 to 5 proof photos.', true);
      return;
    }
    if (proofImgs.length > 5) {
      if (errEl) { errEl.textContent = 'Maximum 5 proof photos allowed.'; errEl.classList.remove('hidden'); }
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'reschedule',
          bookingId: STATE.modalBooking.id,
          reason: document.getElementById('rs-reason').value.trim(),
          newDate: document.getElementById('rs-date').value,
          newTime: document.getElementById('rs-time').value.trim(),
          images: proofImgs,
          internalNotes: document.getElementById('rs-internal').value.trim()
        })
      });
      if (STATE.modalBooking && STATE.modalBooking.id) delete STATE.hydratedBookingsById[STATE.modalBooking.id];
      STATE.taskFilter = 'pending';
      if (res && res.booking) applyLocalBookingMutation({ upsertBooking: res.booking });
      closeModal();
      showToast('Task rescheduled with proof photos.');
      await switchOpsTab('tasks', { fresh: true });
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📅 Confirm Reschedule'; }
    }
  }

  function setCancelReasonChip(text) {
    const el = document.getElementById('cn-reason');
    if (el) { el.value = String(text || ''); el.focus(); }
  }

  // ==================== MODAL 4: CANCEL TASK ====================
  function openCancelModal(bookingId) {
    const b = STATE.hydratedBookingsById[bookingId]
      || STATE.bookings.find(x => x.id === bookingId)
      || STATE.allBookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    const quickReasons = ['Customer cancelled', 'Not reachable at address', 'Duplicate booking', 'Out of service area'];
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
        <div class="bg-gradient-to-r from-rose-600 via-pink-600 to-orange-500 px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wide">✕ Cancel</span>
              <span class="text-[11px] font-bold text-rose-50 truncate">${esc(b.bookingCode)}</span>
            </div>
            <h3 class="text-base font-extrabold font-heading truncate mt-0.5">${esc(b.customerName)}</h3>
            <p class="text-[11px] text-rose-100 truncate">Customer gets cancellation Email &amp; WhatsApp</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="w-9 h-9 rounded-xl bg-white/20 hover:bg-white/30 text-white font-bold inline-flex items-center justify-center shrink-0 cursor-pointer" aria-label="Close cancel modal">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitCancel(event)" class="p-4 space-y-3 text-xs overflow-y-auto flex-1">
          <div class="space-y-1.5">
            <label class="block text-[11px] font-extrabold text-rose-900">Cancellation Reason *</label>
            <div class="flex flex-wrap gap-1.5">
              ${quickReasons.map(r => `<button type="button" onclick="FixflyAdmin.setCancelReasonChip('${esc(r)}')" class="px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-[10.5px] font-bold cursor-pointer transition">${esc(r)}</button>`).join('')}
            </div>
            <textarea id="cn-reason" rows="2" required placeholder="Explain clearly why this booking is being cancelled..." class="w-full bg-rose-50/35 border border-rose-200 rounded-xl px-3 py-2 focus:bg-white focus:border-rose-500 focus:outline-none"></textarea>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div><label class="block text-[10.5px] font-bold text-slate-700 mb-1">Note to Customer (Optional)</label><input type="text" id="cn-cust-note" placeholder="Shown to customer" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 focus:bg-white focus:border-rose-500 focus:outline-none"></div>
            <div><label class="block text-[10.5px] font-bold text-slate-700 mb-1">Internal Note (Optional)</label><input type="text" id="cn-internal" placeholder="Admin only" class="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 focus:bg-white focus:border-rose-500 focus:outline-none"></div>
          </div>
          <div id="cn-error" class="hidden p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold"></div>
          <div class="flex gap-2 pt-0.5">
            <button type="submit" id="cn-submit" class="flex-1 bg-gradient-to-r from-rose-600 to-pink-600 hover:brightness-105 text-white font-extrabold py-3 rounded-2xl shadow-lg shadow-rose-600/25 active:scale-[0.985] transition cursor-pointer">✕ Confirm Cancellation</button>
            <button type="button" onclick="FixflyAdmin.closeModal()" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer">Back</button>
          </div>
        </form>
      </div>`);
  }

  async function submitCancel(event) {
    event.preventDefault();
    const errEl = document.getElementById('cn-error');
    const btn = document.getElementById('cn-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Cancelling...'; }
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'cancel',
          bookingId: STATE.modalBooking.id,
          cancellationReason: document.getElementById('cn-reason').value.trim(),
          customerNote: document.getElementById('cn-cust-note').value.trim(),
          internalNotes: document.getElementById('cn-internal').value.trim()
        })
      });
      if (STATE.modalBooking && STATE.modalBooking.id) delete STATE.hydratedBookingsById[STATE.modalBooking.id];
      const cancelledPatch = res && res.booking
        ? Object.assign({}, res.booking, { status: 'Cancelled' })
        : (STATE.modalBooking ? Object.assign({}, STATE.modalBooking, { status: 'Cancelled' }) : null);
      STATE.taskFilter = 'cancelled';
      if (cancelledPatch) applyLocalBookingMutation({ upsertBooking: cancelledPatch });
      closeModal();
      showToast('Task cancelled.');
      await switchOpsTab('tasks', { fresh: true });
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Confirm Cancellation'; }
    }
  }

  // ==================== MODAL 5: RECORD PAYMENT ====================
  function openPaymentModal(invoiceId, invoiceNumber, balanceDue) {
    STATE.modalInvoice = { id: invoiceId, invoiceNumber, balanceDue };
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Record Payment (${esc(invoiceNumber)})</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="p-2 text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitPayment(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Amount (₹) *</label><input type="number" id="pm-amount" min="1" step="0.01" value="${Number(balanceDue || 0)}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Method</label><select id="pm-method" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="UPI">UPI</option><option value="Cash">Cash</option><option value="Bank Transfer">Bank Transfer</option><option value="Card">Card</option><option value="Other">Other</option></select></div>
            <div><label class="block font-bold mb-1">Status</label><select id="pm-status" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="Received">Received</option><option value="Pending">Pending</option><option value="Refunded">Refunded</option></select></div>
          </div>
          <div><label class="block font-bold mb-1">Transaction Ref</label><input type="text" id="pm-ref" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div><label class="block font-bold mb-1">Notes</label><input type="text" id="pm-notes" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div id="pm-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>
          <button type="submit" id="pm-submit" class="w-full bg-brandBlue text-white font-extrabold py-3 rounded-2xl shadow">Save Payment</button>
        </form>
      </div>`);
  }

  async function submitPayment(event) {
    event.preventDefault();
    const errEl = document.getElementById('pm-error');
    const btn = document.getElementById('pm-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
      await apiFetch('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: STATE.modalInvoice.id,
          amount: Number(document.getElementById('pm-amount').value || 0),
          method: document.getElementById('pm-method').value,
          status: document.getElementById('pm-status').value,
          referenceNo: document.getElementById('pm-ref').value.trim(),
          notes: document.getElementById('pm-notes').value.trim()
        })
      });
      closeModal();
      showToast('Payment saved & Invoice updated.');
      await switchOpsTab(STATE.activeTab);
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Save Payment'; }
    }
  }

  // ==================== MODAL 6: REVIEW WARRANTY CLAIM ====================
  function openClaimReviewModal(claimId) {
    const c = STATE.warrantyClaims.find(x => x.id === claimId);
    if (!c) return;
    STATE.modalClaim = c;
    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Review Claim ${esc(c.claimCode)}</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="p-2 text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitClaimReview(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Claim Status *</label>
            <select id="cr-status" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
              ${['Submitted', 'Under Review', 'Approved', 'Rejected', 'Resolved'].map(s => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div><label class="block font-bold mb-1">Decision / Message to Customer</label><textarea id="cr-decision" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">${esc(c.adminDecisionNote || '')}</textarea></div>
          <div><label class="block font-bold mb-1">Internal Admin Notes</label><textarea id="cr-internal" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">${esc(c.internalNotes || '')}</textarea></div>
          <button type="submit" class="w-full bg-brandBlue text-white font-extrabold py-3 rounded-2xl">Update Claim</button>
        </form>
      </div>`);
  }

  async function submitClaimReview(event) {
    event.preventDefault();
    try {
      await apiFetch('/api/warranty', {
        method: 'PATCH',
        body: JSON.stringify({
          claimId: STATE.modalClaim.id,
          status: document.getElementById('cr-status').value,
          adminDecisionNote: document.getElementById('cr-decision').value.trim(),
          internalNotes: document.getElementById('cr-internal').value.trim()
        })
      });
      closeModal();
      showToast('Warranty claim updated.');
      await switchOpsTab('reports');
    } catch (e) { showToast(e.message, true); }
  }

  function openPermanentDeleteModal(entityType, entityId, title, subtitle) {
    STATE.pendingPermanentDelete = { entityType, entityId, title, subtitle };
    const typeMeta = {
      booking: {
        heading: 'Delete Task Permanently?',
        warning: 'This will permanently erase this task, its invoice, payment entries, reschedule history, and tracking link from the database. This action cannot be undone.'
      },
      payment: {
        heading: 'Delete Payment Record Permanently?',
        warning: 'This will permanently delete this payment entry from Payment History and automatically recalculate the invoice balance. This action cannot be undone.'
      },
      customer: {
        heading: 'Delete Customer Permanently?',
        warning: 'This will permanently remove this customer profile along with all linked tasks, invoices, and payment history from the database. This action cannot be undone.'
      }
    }[entityType] || {
      heading: 'Delete Permanently?',
      warning: 'This record will be permanently removed and cannot be recovered.'
    };

    openModalShell(`
      <div class="admin-sheet-in bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-rose-200 space-y-4">
        <div class="w-10 h-1 bg-slate-200 rounded-full mx-auto sm:hidden"></div>
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center text-xl flex-shrink-0">🗑</div>
            <div>
              <h3 class="text-base font-extrabold text-rose-700 font-heading">${esc(typeMeta.heading)}</h3>
              <p class="text-xs font-bold text-brandNavy mt-0.5">${esc(title || entityId)}</p>
            </div>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" aria-label="Close" class="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 font-bold">✕</button>
        </div>

        ${subtitle ? `<div class="bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs text-slate-700 font-semibold">${esc(subtitle)}</div>` : ''}

        <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs text-rose-800 leading-relaxed">
          <strong>Warning:</strong> ${esc(typeMeta.warning)}
        </div>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button type="button" onclick="FixflyAdmin.closeModal()" class="py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs transition cursor-pointer">Cancel</button>
          <button type="button" id="confirm-perm-delete-btn" onclick="FixflyAdmin.confirmPermanentDelete()" class="py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs shadow-md transition cursor-pointer">Delete Permanently</button>
        </div>
      </div>`);
  }

  async function confirmPermanentDelete() {
    const target = STATE.pendingPermanentDelete;
    if (!target || !target.entityId) return;
    const btn = document.getElementById('confirm-perm-delete-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Deleting...';
    }
    try {
      const actionMap = {
        booking: { action: 'delete_booking', key: 'bookingId', tab: 'tasks', okMsg: 'Task deleted permanently.' },
        payment: { action: 'delete_payment', key: 'paymentId', tab: 'billing', okMsg: 'Payment deleted permanently.' },
        customer: { action: 'delete_customer', key: 'customerId', tab: 'customers', okMsg: 'Customer & linked records deleted permanently.' }
      };
      const spec = actionMap[target.entityType];
      if (!spec) throw new Error('Unsupported delete type.');

      const payload = { action: spec.action };
      payload[spec.key] = target.entityId;
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      if (target.entityType === 'booking') {
        delete STATE.hydratedBookingsById[target.entityId];
        applyLocalBookingMutation({ removeBookingId: target.entityId });
      }
      const nextTab = (target.entityType === 'booking' && STATE.activeTab === 'payment') ? 'payment' : spec.tab;
      STATE.pendingPermanentDelete = null;
      closeModal();
      showToast(spec.okMsg);
      await switchOpsTab(nextTab, { fresh: true });
    } catch (e) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Delete Permanently';
      }
      showToast(e.message || 'Permanent delete failed.', true);
    }
  }

  window.FixflyAdmin = {
    switchOpsTab,
    refreshCurrentTab,
    retryTasksSync,
    toggleMobileDrawer,
    openMobileDrawer,
    closeMobileDrawer,
    setQuickDirectMode,
    selectQuickDevice,
    addQuickSpareRow,
    updateQuickSpare,
    removeQuickSpare,
    updateQuickLiveSummary,
    handleQuickRescheduleFiles,
    removeQuickRescheduleImage,
    setQuickRescheduleReasonChip,
    submitQuickDirectAction,
    openCmsTab,
    clearInvalidWebhookSecret,
    selectTaskFilter,
    setBillingSubTab,
    handleSearchInput,
    openCreateBookingModal,
    selectNewTaskDevice,
    submitCreateBooking,
    openTaskDetailModal,
    quickSetStatus,
    quickAssignEngineer,
    openCompleteModal,
    addSpareRow,
    updateSpare,
    removeSpare,
    updateCompleteLiveSummary,
    previewCompleteTotals,
    submitCompleteTask,
    openRescheduleModal,
    setRescheduleReasonChip,
    removeRescheduleImage,
    handleRescheduleFiles,
    submitReschedule,
    openCancelModal,
    setCancelReasonChip,
    submitCancel,
    openReopenModal,
    submitReopenTask,
    openEditBillingModal,
    updateEditBillingPreview,
    submitEditBilling,
    openEditTaskModal,
    submitEditTask,
    openPaymentModal,
    submitPayment,
    openClaimReviewModal,
    submitClaimReview,
    openPermanentDeleteModal,
    confirmPermanentDelete,
    setPaymentSubTab,
    setPaymentFilter,
    resetPaymentFilters,
    handleInlineExpenseInput,
    saveInlineTaskExpense,
    openTaskExpenseModal,
    updateExpenseLivePreview,
    submitTaskExpense,
    editService,
    saveService,
    deleteService,
    editEngineer,
    openEngineerModal,
    filterEngineersList,
    generateRandomEngineerPin,
    toggleEngineerPinVisibility,
    toggleEngineerActiveQuick,
    openDeleteEngineerModal,
    saveEngineer,
    deleteEngineer,
    updateAmc,
    applyReportFilters,
    retryNotification,
    saveSettings,
    saveAnnouncementSetting,
    switchSettingsTab,
    copySettingValue,
    setSigLayout,
    setSigColor,
    updateSigField,
    uploadSigLogo,
    removeSigLogo,
    resetSigFromBusinessInfo,
    saveEmailSignature,
    loadMailFolder,
    selectMailFolder,
    handleMailSearch,
    toggleMailUnreadFilter,
    selectMailMessage,
    toggleMailStar,
    moveMailFolder,
    deleteMailPermanent,
    syncResendEmails,
    diagnoseEmailReceive,
    openMailComposeModal,
    openMailSettings,
    openMailReply,
    saveMailDraft,
    sendMailFromModal,
    saveIntegrations,
    toggleWaTemplate,
    setWaTemplateButtonParam,
    addWaTemplateVar,
    removeWaTemplateVar,
    moveWaTemplateVar,
    resetWaTemplateVars,
    testFirestore,
    changeAdminPin,
    lockAdminPanel,
    togglePinInputVisibility,
    testGoogleMapsKey,
    clearGoogleMapsKey,
    sendTestNotif,
    toggleAlertsDropdown,
    markAllAlertsRead,
    openBookingFromAlert,
    playNewTaskRing,
    stopNewTaskRing,
    silenceRingAndViewTasks,
    testNewTaskRing,
    toggleOrTestRingAlert,
    openEngineerAssignedPopup,
    openBookingWhatsAppPopup,
    updateWaConfirmSendLink,
    copyWaConfirmMessage,
    openWaConfirmExternal,
    buildBookingConfirmationWhatsAppText,
    buildBookingConfirmationWhatsAppUrl,
    quickAssignEngineer,
    triggerPwaInstall,
    openPwaInstallGuideModal,
    copyText,
    closeModal
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootAdminApp);
  } else {
    bootAdminApp();
  }
})();
