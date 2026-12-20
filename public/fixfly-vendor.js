/* ==========================================================================
   FIXFLY VENDOR — LIVE WEB PORTAL (Loaded inside Fixfly Vendor Android WebView)
   Home = Slim Total Earning Card + Live New Tasks List + 5-Tab Bottom Bar
   100% Admin-Parity Complete / Reschedule / Cancel Task System + 50% Earnings
   Strict Server-Enforced Data Isolation (Zero Customer Phone/Email/WhatsApp)
   ========================================================================== */
(function () {
  'use strict';

  const VENDOR_PORTAL_VERSION = '20261220e';
  const STORAGE_TOKEN_KEY = 'fixfly_vendor_token';
  const STORAGE_LOGIN_ID_KEY = 'fixfly_vendor_login_id';
  const STORAGE_LAST_SIGNAL_KEY = 'fixfly_vendor_last_signal_ver';
  const SESSION_RELOAD_GUARD_KEY = 'fixfly_vendor_reloaded_ver';

  const WARRANTY_OPTIONS = [
    { code: 'none', label: 'No Warranty' },
    { code: '30_days', label: '30 Days' },
    { code: '90_days', label: '90 Days' },
    { code: '180_days', label: '180 Days' },
    { code: '1_year', label: '1 Year' },
    { code: '5_years', label: '5 Years' }
  ];

  const BOTTOM_TABS = [
    { key: 'new', label: 'New Task', hasBadge: true },
    { key: 'rescheduled', label: 'Rescheduled', hasBadge: true },
    { key: 'completed', label: 'Completed', hasBadge: true },
    { key: 'earnings', label: 'Earning', hasBadge: false },
    { key: 'profile', label: 'My Profile', hasBadge: false }
  ];

  const state = {
    token: '',
    lastLoginId: '',
    engineer: null,
    view: 'loading', // loading | login | new | rescheduled | completed | earnings | profile | cancelled | taskDetail
    returnView: 'new',
    selectedTaskId: '',
    pendingDeepLinkTaskId: '',
    dashboard: {
      earningsSummary: { totalBillingAmount: 0, totalEngineerEarning: 0, completedTasksCount: 0, earningPercent: 50 },
      taskCounts: { newTasks: 0, completedTasks: 0, rescheduledTasks: 0, cancelledTasks: 0 }
    },
    earningsReport: null,
    tasksByBucket: {
      new: [],
      rescheduled: [],
      completed: [],
      cancelled: []
    },
    pendingAcceptTasks: [],
    acceptingTaskId: '',
    selectedTask: null,
    isLoading: false,
    errorMessage: '',
    nativeRing: {
      isRinging: false,
      alert: null
    },
    modalOpen: false,
    loginAuth: {
      phone10: '',
      pinDigits: ['', '', '', ''],
      submitting: false,
      showPin: false,
      shakePin: false
    }
  };

  function sanitizePhone10Input(raw) {
    let digits = String(raw || '').replace(/\D+/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits.slice(0, 10);
  }

  function resetLoginAuthState(keepPhone = true) {
    const prevPhone = keepPhone ? sanitizePhone10Input(state.loginAuth.phone10 || state.lastLoginId) : '';
    state.loginAuth = {
      phone10: prevPhone,
      pinDigits: ['', '', '', ''],
      submitting: false,
      showPin: false,
      shakePin: false
    };
  }

  // ==================== LIVE ASSIGNMENT PING + WEB AUDIO RINGTONE ====================
  let pingIntervalId = null;
  let pingInFlight = false;
  let pingPausedUntil = 0;
  let lastPingAt = 0;
  const WEB_PING_INTERVAL_MS = 180000;
  const MIN_PING_GAP_MS = 120000;
  const TASK_RING_DURATION_MS = 15000;
  const PING_QUOTA_BACKOFF_MS = 15 * 60 * 1000;
  let webAudioCtx = null;
  let webRingCadenceTimer = null;
  let webRingAutoStopTimer = null;
  let webRingActive = false;
  let lastRungWebSignalVersion = -1;

  function getNativeBridge() {
    return typeof window !== 'undefined' && window.FixflyVendorNative ? window.FixflyVendorNative : null;
  }

  function unlockWebAudio() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!webAudioCtx) webAudioCtx = new AudioCtx();
      if (webAudioCtx.state === 'suspended') {
        webAudioCtx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  function playWebRingBurst() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!webAudioCtx) webAudioCtx = new AudioCtx();
      if (webAudioCtx.state === 'suspended') {
        webAudioCtx.resume().catch(() => {});
      }
      const ctx = webAudioCtx;
      const now = ctx.currentTime;

      // Double-ring phone cadence (two crisp 0.35s dual-tone bursts)
      [0, 0.45].forEach(offset => {
        const start = now + offset;
        const end = start + 0.34;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.26, start + 0.025);
        gain.gain.setValueAtTime(0.24, end - 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, end);
        gain.connect(ctx.destination);

        [659.25, 880].forEach(freq => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, start);
          osc.connect(gain);
          osc.start(start);
          osc.stop(end + 0.01);
        });
      });

      if (navigator.vibrate) {
        try { navigator.vibrate([320, 140, 320]); } catch (_) {}
      }
    } catch (_) {}
  }

  function startWebRingtone(alertObj, durationMs = TASK_RING_DURATION_MS) {
    stopWebRingtone(false);
    webRingActive = true;
    const effectiveDuration = Math.min(Math.max(Number(durationMs || TASK_RING_DURATION_MS), 4000), TASK_RING_DURATION_MS);
    const ver = alertObj && Number.isFinite(Number(alertObj.signalVersion)) ? Number(alertObj.signalVersion) : 0;
    if (ver > lastRungWebSignalVersion) lastRungWebSignalVersion = ver;
    state.nativeRing = {
      isRinging: true,
      alert: alertObj || state.nativeRing.alert || {
        latestTaskId: '',
        latestBookingCode: 'NEW-TASK',
        customerName: 'Fixfly Assignment',
        deviceSummary: 'New service visit assigned',
        issueSummary: 'Tap Accept Task to confirm receipt.',
        ringPending: true
      }
    };
    playWebRingBurst();
    webRingCadenceTimer = setInterval(() => {
      if (webRingActive) playWebRingBurst();
    }, 2200);
    // Strict 15-second max ringtone: ALWAYS stop audio automatically, keep pending banner visible silently.
    webRingAutoStopTimer = setTimeout(() => {
      stopWebRingtone(false);
      render();
    }, effectiveDuration);
    render();
  }

  function stopWebRingtone(clearBanner = true) {
    webRingActive = false;
    if (webRingCadenceTimer) {
      clearInterval(webRingCadenceTimer);
      webRingCadenceTimer = null;
    }
    if (webRingAutoStopTimer) {
      clearTimeout(webRingAutoStopTimer);
      webRingAutoStopTimer = null;
    }
    if (navigator.vibrate) {
      try { navigator.vibrate(0); } catch (_) {}
    }
    if (clearBanner) {
      state.nativeRing = { isRinging: false, alert: null };
    } else if (state.nativeRing.isRinging) {
      state.nativeRing = { isRinging: false, alert: state.nativeRing.alert };
    }
  }

  function silenceAllRinging(clearBanner = true) {
    stopWebRingtone(clearBanner);
    const native = getNativeBridge();
    if (native) {
      try { native.silenceRing(); } catch (_) {}
    }
  }

  function readLastSignalVersion() {
    try {
      const raw = localStorage.getItem(STORAGE_LAST_SIGNAL_KEY);
      if (raw === null || raw === '') return -1;
      const n = Number(raw);
      return Number.isFinite(n) ? n : -1;
    } catch (_) {
      return -1;
    }
  }

  function writeLastSignalVersion(ver) {
    try {
      localStorage.setItem(STORAGE_LAST_SIGNAL_KEY, String(Number(ver || 0)));
    } catch (_) {}
  }

  function clearLastSignalVersion() {
    try {
      localStorage.removeItem(STORAGE_LAST_SIGNAL_KEY);
    } catch (_) {}
  }

  function buildAlertFromPendingTask(task, sigBase = {}) {
    if (!task) return null;
    return Object.assign({}, sigBase, {
      latestTaskId: task.taskId || task.id || sigBase.latestTaskId || '',
      latestBookingCode: task.bookingCode || sigBase.latestBookingCode || 'NEW-TASK',
      customerName: task.customerName || sigBase.customerName || 'Fixfly Customer',
      deviceSummary: task.deviceSummary || sigBase.deviceSummary || 'Service Visit',
      issueSummary: task.issueSummary || sigBase.issueSummary || 'Tap Accept Task to confirm.',
      ringPending: true
    });
  }

  function syncRingFromPendingTasks(pendingList, sigBase = null, allowRing = false) {
    const clean = Array.isArray(pendingList) ? pendingList.filter(Boolean) : [];
    state.pendingAcceptTasks = clean;
    const isTestRing = Boolean(state.nativeRing.alert && (state.nativeRing.alert.reason === 'test' || state.nativeRing.alert.latestBookingCode === 'TEST-RING'));
    if (clean.length > 0) {
      const alertPayload = sigBase && sigBase.latestTaskId ? Object.assign({}, sigBase, { ringPending: true }) : buildAlertFromPendingTask(clean[0], sigBase || {});
      const sigVer = sigBase && Number.isFinite(Number(sigBase.signalVersion)) ? Number(sigBase.signalVersion) : 0;
      const shouldRingNow = Boolean(allowRing && sigVer > 0 && sigVer > lastRungWebSignalVersion);
      if (shouldRingNow) {
        lastRungWebSignalVersion = sigVer;
        const native = getNativeBridge();
        if (native && typeof native.triggerTaskRing === 'function') {
          try { native.triggerTaskRing(JSON.stringify(alertPayload)); } catch (_) {}
        } else if (!webRingActive || isTestRing) {
          startWebRingtone(alertPayload, TASK_RING_DURATION_MS);
        }
      } else if (!isTestRing) {
        state.nativeRing = { isRinging: webRingActive, alert: alertPayload };
      }
      return true;
    }
    if (!isTestRing && (webRingActive || state.nativeRing.isRinging || state.nativeRing.alert)) {
      silenceAllRinging(true);
    }
    return false;
  }

  async function acceptAssignedTask(bookingId) {
    const targetId = String(bookingId || (state.nativeRing.alert && state.nativeRing.alert.latestTaskId) || '').trim();
    if (!targetId || state.acceptingTaskId) return;
    state.acceptingTaskId = targetId;
    render();
    try {
      const data = await apiRequest('/api/vendor', {
        method: 'POST',
        body: { action: 'accept_task', bookingId: targetId }
      });
      state.acceptingTaskId = '';
      if (data && data.task) {
        state.tasksByBucket.new = (state.tasksByBucket.new || []).map(t => (t.id === targetId ? data.task : t));
        if (state.selectedTask && state.selectedTask.id === targetId) {
          state.selectedTask = data.task;
        }
      }
      const sig = data && data.signal ? data.signal : null;
      if (sig && Number.isFinite(Number(sig.signalVersion))) {
        writeLastSignalVersion(Number(sig.signalVersion));
      }
      const remaining = sig && Array.isArray(sig.pendingAcceptTasks)
        ? sig.pendingAcceptTasks
        : (state.pendingAcceptTasks || []).filter(p => (p.taskId || p.id) !== targetId);

      const native = getNativeBridge();
      if (native) {
        try {
          if (typeof native.onTaskAccepted === 'function') native.onTaskAccepted(targetId);
          else native.silenceRing();
        } catch (_) {}
      }

      if (remaining.length > 0) {
        syncRingFromPendingTasks(remaining, sig);
        showToast('✓ Task Accepted! Next pending task still waiting.', 'success');
      } else {
        state.pendingAcceptTasks = [];
        stopWebRingtone(true);
        showToast('✓ Task Accepted! Phone alert stopped.', 'success');
      }
      render();
      loadDashboardSummary(true).catch(() => {});
    } catch (err) {
      state.acceptingTaskId = '';
      showToast(err.message || 'Could not accept task. Please try again.', 'error');
      render();
    }
  }

  async function pollAssignmentPingOnce(force = false) {
    if (!state.token || pingInFlight) return;
    const now = Date.now();
    if (pingPausedUntil > now) return;
    if (!force && lastPingAt > 0 && (now - lastPingAt) < MIN_PING_GAP_MS) return;
    pingInFlight = true;
    lastPingAt = now;
    try {
      const data = await apiRequest('/api/vendor?view=ping');
      if (data && data.portalVersion) {
        checkServerPortalVersion(data.portalVersion);
      }
      const sig = data && data.signal ? data.signal : null;
      const currentVer = sig && Number.isFinite(Number(sig.signalVersion)) ? Number(sig.signalVersion) : 0;
      const lastAck = readLastSignalVersion();
      const pendingList = sig && Array.isArray(sig.pendingAcceptTasks) ? sig.pendingAcceptTasks : [];

      if (lastAck < 0) {
        writeLastSignalVersion(currentVer);
        if (sig && sig.ringPending && pendingList.length > 0) {
          syncRingFromPendingTasks(pendingList, sig, true);
        }
        return;
      }

      const isFresh = Boolean(sig && currentVer > lastAck);
      if (isFresh) {
        writeLastSignalVersion(currentVer);
        state.pendingAcceptTasks = pendingList;
        if (sig.ringPending && currentVer > lastRungWebSignalVersion) {
          lastRungWebSignalVersion = currentVer;
          const native = getNativeBridge();
          if (native && typeof native.triggerTaskRing === 'function') {
            try {
              native.triggerTaskRing(JSON.stringify(sig));
            } catch (_) {
              startWebRingtone(sig, TASK_RING_DURATION_MS);
            }
          } else {
            startWebRingtone(sig, TASK_RING_DURATION_MS);
          }
          state.nativeRing = { isRinging: true, alert: sig };
        } else if (sig.ringPending) {
          state.nativeRing = { isRinging: webRingActive, alert: sig };
        }
        showToast(`🔔 New task assigned: ${sig.latestBookingCode || 'Service Visit'}`, 'info');
        if (state.view === 'new') {
          loadHomeNewTasks(true);
        } else {
          loadDashboardSummary(false).catch(() => {});
        }
      } else if (sig && sig.ringPending && pendingList.length > 0) {
        // Keep pending acceptance banner visible quietly — never re-ring the same assignment!
        syncRingFromPendingTasks(pendingList, sig, false);
      } else if (sig && !sig.ringPending && pendingList.length === 0) {
        syncRingFromPendingTasks([], null, false);
      }
    } catch (err) {
      if (err && err.status === 401) {
        handleUnauthorized();
      } else if (err && err.status === 429) {
        // Quota or rate limit reached — pause polling for 15 minutes
        pingPausedUntil = Date.now() + PING_QUOTA_BACKOFF_MS;
      }
    } finally {
      pingInFlight = false;
    }
  }

  function startPingWatcher() {
    if (pingIntervalId) return;
    // Brief initial baseline check
    setTimeout(() => { pollAssignmentPingOnce(); }, 1200);
    // Inside the native Android Vendor APK, VendorAlertMonitorService already monitors
    // /api/vendor?view=ping in the background — never run a duplicate JS interval!
    if (getNativeBridge()) return;
    // Standalone browser fallback: poll every 3 min ONLY when tab is actively visible (quota-friendly)
    pingIntervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pollAssignmentPingOnce();
    }, WEB_PING_INTERVAL_MS);
  }

  function stopPingWatcher() {
    if (pingIntervalId) {
      clearInterval(pingIntervalId);
      pingIntervalId = null;
    }
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderPlainAdminNoteText(rawNote) {
    return String(rawNote || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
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

  function buildCustomerLocationUrl(task) {
    const t = task || {};
    const isHttpsUrl = (u) => /^https:\/\/[^\s]+$/i.test(u);
    const isGoogleMapsShortUrl = (u) => isHttpsUrl(u) && /(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(u);
    const rawAddr = String(t.customerAddress || t.serviceAddress || '').trim();
    const rawMapLink = String(t.customerMapUrl || t.locationUrl || t.mapUrl || '').trim();

    const lat = Number(t.latitude != null ? t.latitude : t.lat);
    const lng = Number(t.longitude != null ? t.longitude : t.lng);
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
    const extras = [t.area, t.landmark, t.city || t.customerCity, t.pincode]
      .map(cleanAddressForMaps)
      .filter(part => part && !lowerAddr.includes(part.toLowerCase()));
    if (extras.length) {
      searchAddr = `${searchAddr}, ${extras.join(', ')}`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchAddr)}`;
  }

  function installVendorLocationClickGuard() {
    if (window.__fixflyVendorLocGuardInstalled) return;
    window.__fixflyVendorLocGuardInstalled = true;
    document.addEventListener('click', (ev) => {
      const link = ev.target && ev.target.closest ? ev.target.closest('a[data-location-url]') : null;
      if (!link) return;
      ev.stopPropagation();
      const url = String(link.getAttribute('data-location-url') || '').trim();
      if (!url) return;
      try {
        if (window.FixflyVendorNative && typeof window.FixflyVendorNative.openExternalUrl === 'function') {
          if (window.FixflyVendorNative.openExternalUrl(url)) {
            ev.preventDefault();
            return;
          }
        }
      } catch (_) {}
    }, true);
  }
  installVendorLocationClickGuard();

  function inr(num) {
    const n = Number(num || 0);
    if (!Number.isFinite(n)) return '₹0';
    return '₹' + Math.round(n).toLocaleString('en-IN');
  }

  function inrExact(num) {
    const n = Number(num || 0);
    if (!Number.isFinite(n)) return '₹0';
    const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
    return '₹' + rounded.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function todayYmd() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
    } catch (_) {
      return String(iso);
    }
  }

  function initialsOf(name) {
    const parts = String(name || 'FE').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'FE';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function statusBadgeHtml(status) {
    const st = String(status || 'New');
    if (st === 'Completed') {
      return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">✓ Completed</span>';
    }
    if (st === 'Rescheduled') {
      return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">📅 Rescheduled</span>';
    }
    if (st === 'Cancelled') {
      return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-100 text-rose-800 border border-rose-200">✕ Cancelled</span>';
    }
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-blue-100 text-blue-800 border border-blue-200">● ${esc(st)}</span>`;
  }

  function showToast(message, type = 'info') {
    const root = document.getElementById('vendor-toast-root');
    if (!root) return;
    const tone = type === 'success'
      ? 'bg-emerald-700 text-white border-emerald-500'
      : type === 'error'
        ? 'bg-rose-700 text-white border-rose-500'
        : 'bg-brandNavy text-white border-slate-700';
    const el = document.createElement('div');
    el.className = `pointer-events-auto px-4 py-3 rounded-2xl border shadow-xl text-xs font-bold flex items-center justify-between gap-3 vendor-sheet-in ${tone}`;
    el.innerHTML = `<span class="leading-snug">${esc(message)}</span>`;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  function readSavedStorage() {
    let tok = '';
    let loginId = '';
    try {
      tok = localStorage.getItem(STORAGE_TOKEN_KEY) || '';
      loginId = localStorage.getItem(STORAGE_LOGIN_ID_KEY) || '';
    } catch (_) {}

    // Permanent stay-logged-in safeguard: restore from native Android SessionStore if WebView storage was ever cleared
    const native = getNativeBridge();
    if (native) {
      if (!tok && typeof native.getStoredSessionToken === 'function') {
        try {
          const nativeTok = String(native.getStoredSessionToken() || '').trim();
          if (nativeTok) {
            tok = nativeTok;
            try { localStorage.setItem(STORAGE_TOKEN_KEY, nativeTok); } catch (_) {}
          }
        } catch (_) {}
      }
      if (!loginId && typeof native.getStoredLoginId === 'function') {
        try {
          const nativeLoginId = String(native.getStoredLoginId() || '').trim();
          if (nativeLoginId) {
            loginId = nativeLoginId;
            try { localStorage.setItem(STORAGE_LOGIN_ID_KEY, nativeLoginId); } catch (_) {}
          }
        } catch (_) {}
      }
    }

    state.token = tok;
    state.lastLoginId = sanitizePhone10Input(loginId);
    state.loginAuth.phone10 = state.lastLoginId;
  }

  function persistSession(token, loginId, engineerName) {
    state.token = token || '';
    if (loginId) state.lastLoginId = loginId;
    try {
      if (token) localStorage.setItem(STORAGE_TOKEN_KEY, token);
      else localStorage.removeItem(STORAGE_TOKEN_KEY);
      if (loginId) localStorage.setItem(STORAGE_LOGIN_ID_KEY, loginId);
    } catch (_) {}

    const native = getNativeBridge();
    if (native) {
      try {
        if (token) {
          native.onSessionActive(token, String(loginId || state.lastLoginId || ''), String(engineerName || ''));
        } else {
          native.onSessionCleared();
        }
      } catch (_) {}
    }
  }

  function checkServerPortalVersion(serverVer) {
    const clean = String(serverVer || '').trim();
    if (!clean || clean === VENDOR_PORTAL_VERSION) return false;
    try {
      if (sessionStorage.getItem(SESSION_RELOAD_GUARD_KEY) === clean) return false;
      sessionStorage.setItem(SESSION_RELOAD_GUARD_KEY, clean);
    } catch (_) {}
    try {
      window.location.replace(`/vendor?_v=${encodeURIComponent(clean)}_${Date.now()}`);
      return true;
    } catch (_) {
      return false;
    }
  }

  let vendorEdgeChallengePromise = null;
  let vendorEdgeWarmed = false;

  function solveVercelChallengeInBrowser() {
    if (typeof window === 'undefined' || !document.body) return Promise.resolve(false);
    const proto = window.location && window.location.protocol;
    if (proto !== 'https:' && proto !== 'http:') return Promise.resolve(false);
    if (vendorEdgeChallengePromise) return vendorEdgeChallengePromise;

    vendorEdgeChallengePromise = new Promise(resolve => {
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
          try { frame.parentNode.removeChild(frame); } catch (_) {}
        }
        if (ok) {
          vendorEdgeWarmed = true;
          try {
            const native = getNativeBridge();
            if (native && typeof native.flushCookies === 'function') native.flushCookies();
          } catch (_) {}
        }
        vendorEdgeChallengePromise = null;
        resolve(ok);
      }

      try {
        frame = document.createElement('iframe');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0;left:-9999px;top:-9999px;';
        frame.src = '/api/health?ping=1&_vc=' + Date.now();
        document.body.appendChild(frame);
      } catch (_) {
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
            headers: { Accept: 'application/json' }
          });
          if (r.ok) {
            const j = await r.json().catch(() => null);
            if (j && j.ok) {
              finish(true);
              return;
            }
          }
        } catch (_) {}
        if (!done && checks < 10) {
          pollTimer = setTimeout(probeClearance, 550);
        }
      }

      pollTimer = setTimeout(probeClearance, 550);
      hardTimer = setTimeout(() => finish(false), 6200);
    });

    return vendorEdgeChallengePromise;
  }

  function warmEdgeSessionSilently() {
    if (vendorEdgeWarmed || typeof window === 'undefined') return;
    fetch('/api/health?ping=1', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    }).then(r => {
      if (r.ok) {
        vendorEdgeWarmed = true;
      } else if (r.status === 403 || r.status === 429) {
        solveVercelChallengeInBrowser().catch(() => {});
      }
    }).catch(() => {});
  }

  function extractErrorMessage(data, fallback) {
    if (!data) return fallback;
    const raw = data.error !== undefined ? data.error : data.message;
    if (!raw) return fallback;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed || trimmed === '[object Object]') return fallback;
      return trimmed;
    }
    if (typeof raw === 'object') {
      const code = String(raw.code || '').toLowerCase();
      if (code === 'challenge') {
        return 'Connection check interrupted. Pull down to refresh.';
      }
      const msg = raw.message || raw.error || raw.detail || raw.code || '';
      if (typeof msg === 'string' && msg.trim() && msg.trim() !== '[object Object]') {
        return msg.trim();
      }
      return fallback;
    }
    const str = String(raw).trim();
    return (!str || str === '[object Object]') ? fallback : str;
  }

  async function apiRequest(path, options = {}, attempt = 0) {
    const method = String(options.method || 'GET').toUpperCase();
    const maxAttempts = 3;
    const headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
    if (state.token) {
      headers.Authorization = 'Bearer ' + state.token;
    }
    let bodyStr;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(options.body);
    }
    let resp;
    try {
      resp = await fetch(path, {
        method,
        headers,
        credentials: 'include',
        cache: 'no-store',
        body: bodyStr
      });
    } catch (netErr) {
      if (attempt + 1 < maxAttempts) {
        await new Promise(r => setTimeout(r, 600));
        return apiRequest(path, options, attempt + 1);
      }
      throw new Error('Network unavailable. Check internet and pull down to retry.');
    }

    const text = await resp.text();
    let data = {};
    let isJson = false;
    try {
      data = text ? JSON.parse(text) : {};
      isJson = Boolean(data && typeof data === 'object');
    } catch (_) {
      data = {};
    }

    const mitigated = resp.headers && resp.headers.get ? resp.headers.get('x-vercel-mitigated') : '';
    const challengeObj = data && data.error && typeof data.error === 'object' && String(data.error.code || '').toLowerCase() === 'challenge';
    const isEdgeChallenge = Boolean(mitigated) || challengeObj || ((resp.status === 403 || resp.status === 429) && (!isJson || data.ok === undefined));

    if (isEdgeChallenge) {
      if (attempt + 1 < maxAttempts) {
        await solveVercelChallengeInBrowser();
        await new Promise(r => setTimeout(r, 380));
        return apiRequest(path, options, attempt + 1);
      }
      const cErr = new Error('Connection check interrupted. Pull down to refresh.');
      cErr.status = resp.status;
      throw cErr;
    }

    if (!isJson && text) {
      if (attempt + 1 < maxAttempts && (resp.status >= 500 || resp.status === 429 || resp.status === 403)) {
        await new Promise(r => setTimeout(r, 700));
        return apiRequest(path, options, attempt + 1);
      }
      throw new Error(`Unable to reach Fixfly server (HTTP ${resp.status}). Pull down to retry.`);
    }

    if (!resp.ok || data.ok === false) {
      const isTransient = resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504;
      if (attempt + 1 < maxAttempts && method === 'GET' && isTransient) {
        await new Promise(r => setTimeout(r, 700));
        return apiRequest(path, options, attempt + 1);
      }
      const friendly = extractErrorMessage(data, `Server request failed (HTTP ${resp.status}). Pull down to retry.`);
      const err = new Error(friendly);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function handleUnauthorized() {
    stopPingWatcher();
    silenceAllRinging(true);
    clearLastSignalVersion();
    state.engineer = null;
    persistSession('', state.lastLoginId, '');
    closeModal();
    resetLoginAuthState(true);
    state.view = 'login';
    render();
  }

  // ==================== MODAL CONTROLS ====================
  let suppressNextPopClose = false;

  function pushVendorBackGuard(reason) {
    try {
      if (window.history && typeof window.history.pushState === 'function') {
        const cur = window.history.state;
        if (!cur || cur.ffvGuard !== reason) {
          window.history.pushState({ ffvGuard: reason, ts: Date.now() }, '', window.location.href);
        }
      }
    } catch (_) {}
  }

  function openModal(title, bodyHtml) {
    const root = document.getElementById('vendor-modal-root');
    const titleEl = document.getElementById('vendor-modal-title');
    const bodyEl = document.getElementById('vendor-modal-body');
    if (!root || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = bodyHtml;
    root.classList.remove('hidden');
    state.modalOpen = true;
    document.body.style.overflow = 'hidden';
    pushVendorBackGuard('modal');
    const native = getNativeBridge();
    if (native && typeof native.setPullBlocked === 'function') {
      try { native.setPullBlocked(true); } catch (_) {}
    }
  }

  function closeModal() {
    const root = document.getElementById('vendor-modal-root');
    if (!root) return;
    root.classList.add('hidden');
    state.modalOpen = false;
    document.body.style.overflow = '';
    const native = getNativeBridge();
    if (native && typeof native.setPullBlocked === 'function') {
      try { native.setPullBlocked(false); } catch (_) {}
    }
  }

  // ==================== DATA LOADERS ====================
  async function loadDashboardSummary(silent = true) {
    try {
      const data = await apiRequest('/api/vendor?view=dashboard');
      if (data && data.portalVersion && checkServerPortalVersion(data.portalVersion)) {
        return false;
      }
      state.engineer = data.engineer || state.engineer;
      state.dashboard = {
        earningsSummary: data.earningsSummary || state.dashboard.earningsSummary,
        taskCounts: data.taskCounts || state.dashboard.taskCounts
      };
      if (Array.isArray(data.newTasks)) {
        state.tasksByBucket.new = data.newTasks;
      }
      if (Array.isArray(data.pendingAcceptTasks)) {
        syncRingFromPendingTasks(data.pendingAcceptTasks);
      }
      if (data && data.refreshedToken) {
        state.token = String(data.refreshedToken);
      }
      if (state.token && state.engineer) {
        persistSession(state.token, state.engineer.loginId || state.lastLoginId, state.engineer.name);
      }
      if (!silent) render();
      return true;
    } catch (err) {
      if (err.status === 401) {
        handleUnauthorized();
        return false;
      }
      throw err;
    }
  }

  async function loadHomeNewTasks(silent = false) {
    if (!silent) {
      state.view = 'new';
      state.returnView = 'new';
      state.isLoading = true;
      state.errorMessage = '';
      render();
    }
    try {
      const dashData = await apiRequest('/api/vendor?view=dashboard');
      if (dashData && dashData.portalVersion && checkServerPortalVersion(dashData.portalVersion)) {
        return;
      }
      state.engineer = dashData.engineer || state.engineer;
      state.dashboard = {
        earningsSummary: dashData.earningsSummary || state.dashboard.earningsSummary,
        taskCounts: dashData.taskCounts || state.dashboard.taskCounts
      };
      if (Array.isArray(dashData.newTasks)) {
        state.tasksByBucket.new = dashData.newTasks;
      } else {
        const tasksData = await apiRequest('/api/vendor?view=tasks&bucket=new');
        state.tasksByBucket.new = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
      }
      if (Array.isArray(dashData.pendingAcceptTasks)) {
        syncRingFromPendingTasks(dashData.pendingAcceptTasks);
      }
      if (dashData && dashData.refreshedToken) {
        state.token = String(dashData.refreshedToken);
      }
      if (state.token && state.engineer) {
        persistSession(state.token, state.engineer.loginId || state.lastLoginId, state.engineer.name);
        startPingWatcher();
      }
      state.isLoading = false;
      state.errorMessage = '';
      if (state.view === 'loading' || state.view === 'login') {
        state.view = 'new';
      }
      render();

      if (state.pendingDeepLinkTaskId) {
        const targetKey = state.pendingDeepLinkTaskId;
        state.pendingDeepLinkTaskId = '';
        const matched = (state.tasksByBucket.new || []).find(t => t.id === targetKey || t.bookingCode === targetKey);
        openTaskDetail(matched ? matched.id : targetKey);
      }
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) {
        handleUnauthorized();
        return;
      }
      const msg = err && typeof err.message === 'string' && err.message !== '[object Object]'
        ? err.message
        : 'Could not load new tasks. Tap Refresh to try again.';
      state.errorMessage = msg;
      if (state.view === 'loading') state.view = 'new';
      render();
    }
  }

  async function openBucketTab(bucketKey) {
    const valid = ['new', 'rescheduled', 'completed', 'cancelled'].includes(bucketKey) ? bucketKey : 'new';
    if (valid === 'new') {
      return loadHomeNewTasks(false);
    }
    state.view = valid;
    state.returnView = valid;
    state.isLoading = true;
    state.errorMessage = '';
    render();
    try {
      const [tasksData] = await Promise.all([
        apiRequest(`/api/vendor?view=tasks&bucket=${encodeURIComponent(valid)}`),
        loadDashboardSummary(true).catch(() => null)
      ]);
      state.tasksByBucket[valid] = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
      state.isLoading = false;
      render();
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) return handleUnauthorized();
      state.errorMessage = err.message || 'Failed to load tasks.';
      render();
    }
  }

  async function openEarningsTab() {
    state.view = 'earnings';
    state.returnView = 'earnings';
    state.isLoading = true;
    state.errorMessage = '';
    render();
    try {
      const [data] = await Promise.all([
        apiRequest('/api/vendor?view=earnings'),
        loadDashboardSummary(true).catch(() => null)
      ]);
      state.earningsReport = data;
      state.isLoading = false;
      render();
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) return handleUnauthorized();
      state.errorMessage = err.message || 'Failed to load earnings details.';
      render();
    }
  }

  async function openProfileTab() {
    state.view = 'profile';
    state.returnView = 'profile';
    state.errorMessage = '';
    render();
    try {
      await loadDashboardSummary(false);
    } catch (_) {}
  }

  async function openTaskDetail(bookingId) {
    if (!bookingId) return;
    if (state.view !== 'taskDetail') {
      state.returnView = state.view === 'loading' || state.view === 'login' ? 'new' : state.view;
    }
    state.selectedTaskId = bookingId;
    state.view = 'taskDetail';
    pushVendorBackGuard('taskDetail');
    const allCached = [
      ...(state.tasksByBucket.new || []),
      ...(state.tasksByBucket.rescheduled || []),
      ...(state.tasksByBucket.completed || []),
      ...(state.tasksByBucket.cancelled || [])
    ];
    const cached = allCached.find(t => t.id === bookingId);
    if (cached) state.selectedTask = cached;
    state.isLoading = true;
    state.errorMessage = '';
    render();
    try {
      const data = await apiRequest(`/api/vendor?view=task&bookingId=${encodeURIComponent(bookingId)}`);
      state.selectedTask = data.task || null;
      state.isLoading = false;
      render();
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) return handleUnauthorized();
      state.errorMessage = err.message || 'Failed to load task details.';
      render();
    }
  }

  async function refreshCurrentView() {
    try {
      state.errorMessage = '';
      if (!state.token || state.view === 'login' || state.view === 'loading') {
        vendorEdgeWarmed = false;
        await solveVercelChallengeInBrowser().catch(() => false);
        readSavedStorage();
        if (state.token) {
          await loadHomeNewTasks(false);
        } else {
          state.view = 'login';
          render();
        }
        return;
      }
      if (state.view === 'new') return await loadHomeNewTasks(false);
      if (state.view === 'rescheduled' || state.view === 'completed' || state.view === 'cancelled') {
        return await openBucketTab(state.view);
      }
      if (state.view === 'earnings') return await openEarningsTab();
      if (state.view === 'profile') return await openProfileTab();
      if (state.view === 'taskDetail') return await openTaskDetail(state.selectedTaskId);
      return await loadHomeNewTasks(false);
    } finally {
      const native = getNativeBridge();
      if (native && typeof native.onRefreshComplete === 'function') {
        try { native.onRefreshComplete(); } catch (_) {}
      }
    }
  }

  function initVendorPullToRefresh() {
    if (typeof document === 'undefined' || document.getElementById('vendor-ptr-indicator')) return;
    const native = getNativeBridge();
    if (native && typeof native.isNativePullToRefreshAvailable === 'function') {
      try {
        if (native.isNativePullToRefreshAvailable()) return;
      } catch (_) {}
    }

    const indicator = document.createElement('div');
    indicator.id = 'vendor-ptr-indicator';
    indicator.style.cssText = 'position:fixed;top:0;left:50%;transform:translate(-50%,-72px);z-index:95;pointer-events:none;transition:transform 0.18s ease,opacity 0.18s ease;opacity:0;';
    indicator.innerHTML = '<div class="px-4 py-2 rounded-full bg-[#0B1F3A] text-white text-xs font-extrabold shadow-lg border border-white/15 flex items-center gap-2"><span id="vendor-ptr-icon">↓</span><span id="vendor-ptr-text">Pull to refresh</span></div>';
    document.body.appendChild(indicator);

    const iconEl = document.getElementById('vendor-ptr-icon');
    const textEl = document.getElementById('vendor-ptr-text');
    let startY = 0;
    let startX = 0;
    let pulling = false;
    let dist = 0;
    let refreshing = false;
    const threshold = 64;

    function resetIndicator() {
      indicator.style.opacity = '0';
      indicator.style.transform = 'translate(-50%,-72px)';
      dist = 0;
      pulling = false;
    }

    document.addEventListener('touchstart', (e) => {
      if (refreshing || state.modalOpen || (e.touches && e.touches.length !== 1)) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollTop > 4) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      pulling = true;
      dist = 0;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!pulling || refreshing || state.modalOpen) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      const dy = t.clientY - startY;
      const dx = Math.abs(t.clientX - startX);
      if (dy <= 6 || dx > dy) {
        if (dy < -8) resetIndicator();
        return;
      }
      dist = Math.min(96, dy * 0.55);
      indicator.style.opacity = String(Math.min(1, dist / 34));
      indicator.style.transform = `translate(-50%, ${Math.round(dist - 40)}px)`;
      if (dist >= threshold) {
        if (iconEl) iconEl.textContent = '↻';
        if (textEl) textEl.textContent = 'Release to refresh';
      } else {
        if (iconEl) iconEl.textContent = '↓';
        if (textEl) textEl.textContent = 'Pull down to refresh';
      }
    }, { passive: true });

    document.addEventListener('touchend', async () => {
      if (!pulling || refreshing) return;
      if (dist >= threshold) {
        refreshing = true;
        if (iconEl) iconEl.textContent = '⟳';
        if (textEl) textEl.textContent = 'Refreshing...';
        indicator.style.opacity = '1';
        indicator.style.transform = 'translate(-50%, 16px)';
        try {
          await refreshCurrentView();
        } catch (_) {}
        refreshing = false;
      }
      resetIndicator();
    }, { passive: true });

    document.addEventListener('touchcancel', () => {
      if (!refreshing) resetIndicator();
    }, { passive: true });
  }

  async function logout() {
    stopPingWatcher();
    silenceAllRinging(true);
    clearLastSignalVersion();
    try {
      await apiRequest('/api/vendor', { method: 'POST', body: { action: 'logout' } });
    } catch (_) {}
    state.engineer = null;
    state.tasksByBucket = { new: [], rescheduled: [], completed: [], cancelled: [] };
    state.selectedTask = null;
    state.earningsReport = null;
    persistSession('', state.lastLoginId, '');
    resetLoginAuthState(true);
    state.view = 'login';
    render();
    showToast('Signed out of Fixfly Vendor', 'info');
  }

  // ==================== 100% ADMIN-PARITY COMPLETE TASK MODAL ====================
  function warrantySelectOptions(selectedCode = 'none') {
    return WARRANTY_OPTIONS.map(opt =>
      `<option value="${opt.code}" ${opt.code === selectedCode ? 'selected' : ''}>${opt.label}</option>`
    ).join('');
  }

  function openCompleteModal(task) {
    if (!task || task.status === 'Completed' || task.status === 'Cancelled') return;
    const engName = (state.engineer && state.engineer.name) || 'Fixfly Engineer';

    const html = `
      <form id="vendor-complete-form" class="space-y-3 text-xs">
        <div class="rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 p-3 text-white shadow-md flex items-center justify-between gap-2.5">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold tracking-wide uppercase">✓ Complete</span>
              <span class="text-[11px] font-bold text-emerald-50 truncate">${esc(task.bookingCode)}</span>
            </div>
            <p class="text-sm font-extrabold truncate mt-0.5">${esc(task.customerName)}</p>
            <p class="text-[11px] text-emerald-100 truncate">${esc(task.deviceSummary || task.deviceCategory)} • ${esc(task.serviceType)}</p>
          </div>
          <div class="text-right shrink-0 bg-white/15 backdrop-blur-xs rounded-xl px-2.5 py-1.5 border border-white/25">
            <div class="text-[9px] font-bold uppercase tracking-wider text-emerald-100">Invoice</div>
            <div class="text-[11px] font-extrabold">Auto Paid</div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div class="sm:col-span-2">
            <label class="block text-[11px] font-extrabold text-emerald-900 mb-1">Work Performed / Resolution *</label>
            <textarea id="vc-resolution" required rows="2" placeholder="e.g. SSD replaced, thermal paste applied &amp; tested OK" class="w-full px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/35 text-xs focus:bg-white focus:border-emerald-500 focus:outline-none"></textarea>
          </div>
          <div class="sm:col-span-2">
            <label class="block text-[11px] font-extrabold text-slate-700 mb-1">Engineer Name *</label>
            <input id="vc-engineer" type="text" required value="${esc(engName)}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50 focus:bg-white focus:border-emerald-500 focus:outline-none">
          </div>
        </div>

        <div class="border border-sky-200 rounded-2xl p-2.5 space-y-2 bg-gradient-to-br from-sky-50/70 to-indigo-50/50">
          <div class="flex items-center justify-between gap-2">
            <p class="text-[11px] font-extrabold text-brandNavy flex items-center gap-1.5">
              <span class="w-5 h-5 rounded-lg bg-sky-100 text-brandBlue inline-flex items-center justify-center text-[11px]">⚙</span>
              <span>Spare Parts Used</span>
            </p>
            <button type="button" id="vc-add-spare-btn" class="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-brandBlue to-indigo-600 text-white text-[11px] font-extrabold shadow-xs active:scale-95 transition">+ Add Spare</button>
          </div>
          <div id="vc-spares-container" class="space-y-1.5">
            <p id="vc-no-spares-hint" class="text-[10.5px] text-slate-500">No spares added yet. Tap "+ Add Spare" if any part was replaced.</p>
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Service (₹)</label>
            <input id="vc-service-charge" type="number" min="0" step="1" value="0" inputmode="decimal" class="vc-calc-input w-full px-2.5 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-extrabold text-emerald-900 focus:border-emerald-500 focus:outline-none">
          </div>
          <div>
            <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Warranty</label>
            <select id="vc-service-warranty" class="w-full px-2 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white focus:border-emerald-500 focus:outline-none">
              ${warrantySelectOptions('none')}
            </select>
          </div>
          <div>
            <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Discount (₹)</label>
            <input id="vc-discount" type="number" min="0" step="1" value="0" inputmode="decimal" class="vc-calc-input w-full px-2.5 py-2 rounded-xl border border-amber-200 bg-white text-xs font-extrabold text-amber-800 focus:border-amber-500 focus:outline-none">
          </div>
        </div>

        <div class="bg-gradient-to-br from-[#0B1F3A] via-[#102E54] to-[#0F4C5C] text-white rounded-2xl p-3 space-y-1.5 text-[11px] shadow-md">
          <div class="flex justify-between items-center text-sky-100">
            <span>Spares <strong id="vc-sum-spares" class="text-white">₹0</strong> • Service <strong id="vc-sum-service" class="text-white">₹0</strong></span>
            <span class="text-amber-300 font-bold">Disc <span id="vc-sum-discount">- ₹0</span></span>
          </div>
          <div class="flex justify-between items-center border-t border-white/15 pt-1.5">
            <span class="text-sm font-extrabold">Grand Total (Paid)</span>
            <span id="vc-sum-grand" class="text-base font-extrabold text-white">₹0</span>
          </div>
          <div class="flex justify-between items-center bg-emerald-400/15 border border-emerald-300/30 rounded-xl px-2.5 py-1.5">
            <span class="text-emerald-200 font-bold">Your 50% Earning</span>
            <span id="vc-sum-earning" class="text-sm font-extrabold text-emerald-300">₹0</span>
          </div>
        </div>

        <div class="flex gap-2 pt-0.5">
          <button type="submit" id="vc-submit-btn" class="flex-1 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-105 text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-emerald-600/25 active:scale-[0.985] transition">
            ✓ Complete &amp; Send Paid Invoice
          </button>
          <button type="button" id="vc-cancel-modal-btn" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs">
            Back
          </button>
        </div>
      </form>
    `;

    openModal(`Complete Task • ${task.bookingCode}`, html);

    const sparesContainer = document.getElementById('vc-spares-container');
    const noSparesHint = document.getElementById('vc-no-spares-hint');

    function recalcTotals() {
      let sparesTotal = 0;
      document.querySelectorAll('.vc-spare-row').forEach(row => {
        const qty = Math.max(1, Number(row.querySelector('.vc-sp-qty').value || 1));
        const price = Math.max(0, Number(row.querySelector('.vc-sp-price').value || 0));
        sparesTotal += qty * price;
      });
      const serviceCharge = Math.max(0, Number(document.getElementById('vc-service-charge').value || 0));
      const discount = Math.max(0, Number(document.getElementById('vc-discount').value || 0));
      const grandTotal = Math.max(0, sparesTotal + serviceCharge - discount);
      const engEarning = Math.round((grandTotal * 0.5 + Number.EPSILON) * 100) / 100;

      document.getElementById('vc-sum-spares').textContent = inrExact(sparesTotal);
      document.getElementById('vc-sum-service').textContent = inrExact(serviceCharge);
      document.getElementById('vc-sum-discount').textContent = `- ${inrExact(discount)}`;
      document.getElementById('vc-sum-grand').textContent = inrExact(grandTotal);
      document.getElementById('vc-sum-earning').textContent = inrExact(engEarning);
    }

    function addSpareRow() {
      if (noSparesHint) noSparesHint.classList.add('hidden');
      const row = document.createElement('div');
      row.className = 'vc-spare-row bg-white border border-slate-200 rounded-xl p-2.5 space-y-2';
      row.innerHTML = `
        <div class="flex items-center gap-2">
          <input type="text" placeholder="Spare part name (e.g. 512GB NVMe SSD)" class="vc-sp-name flex-1 px-2.5 py-2 rounded-lg border border-slate-200 text-xs font-medium focus:border-brandBlue focus:outline-none">
          <button type="button" class="vc-sp-del w-8 h-8 rounded-lg bg-rose-50 text-rose-600 font-bold text-xs shrink-0" aria-label="Remove spare">✕</button>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Qty</label>
            <input type="number" min="1" value="1" inputmode="numeric" class="vc-sp-qty w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold">
          </div>
          <div>
            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Price (₹)</label>
            <input type="number" min="0" value="0" inputmode="decimal" class="vc-sp-price w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold">
          </div>
          <div>
            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Warranty</label>
            <select class="vc-sp-warranty w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white">
              ${warrantySelectOptions('none')}
            </select>
          </div>
        </div>
      `;
      row.querySelector('.vc-sp-del').addEventListener('click', () => {
        row.remove();
        if (sparesContainer.querySelectorAll('.vc-spare-row').length === 0 && noSparesHint) {
          noSparesHint.classList.remove('hidden');
        }
        recalcTotals();
      });
      row.querySelectorAll('.vc-sp-qty, .vc-sp-price').forEach(inp => inp.addEventListener('input', recalcTotals));
      sparesContainer.appendChild(row);
      recalcTotals();
    }

    document.getElementById('vc-add-spare-btn').addEventListener('click', addSpareRow);
    document.getElementById('vc-cancel-modal-btn').addEventListener('click', closeModal);
    document.querySelectorAll('.vc-calc-input').forEach(inp => inp.addEventListener('input', recalcTotals));
    recalcTotals();

    document.getElementById('vendor-complete-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const submitBtn = document.getElementById('vc-submit-btn');
      const resolutionNote = document.getElementById('vc-resolution').value.trim();
      const engineerName = document.getElementById('vc-engineer').value.trim();
      if (!resolutionNote) {
        showToast('Please enter Work Performed / Resolution Note.', 'error');
        return;
      }

      const spares = [];
      document.querySelectorAll('.vc-spare-row').forEach(row => {
        const partName = row.querySelector('.vc-sp-name').value.trim();
        if (!partName) return;
        spares.push({
          partName,
          quantity: Math.max(1, Number(row.querySelector('.vc-sp-qty').value || 1)),
          unitPrice: Math.max(0, Number(row.querySelector('.vc-sp-price').value || 0)),
          warrantyCode: row.querySelector('.vc-sp-warranty').value || 'none'
        });
      });

      submitBtn.disabled = true;
      submitBtn.textContent = 'Generating Invoice & Notifying...';
      try {
        const idemKey = `complete_${task.id}_${Date.now()}`;
        const res = await apiRequest('/api/vendor', {
          method: 'POST',
          headers: { 'X-Idempotency-Key': idemKey },
          body: {
            action: 'complete',
            bookingId: task.id,
            resolutionNote,
            engineerName: engineerName || engName,
            spares,
            serviceCharge: Math.max(0, Number(document.getElementById('vc-service-charge').value || 0)),
            serviceWarrantyCode: document.getElementById('vc-service-warranty').value || 'none',
            discount: Math.max(0, Number(document.getElementById('vc-discount').value || 0)),
            markPaidInFull: true,
            paymentMethod: 'Paid'
          }
        });
        closeModal();
        const invNo = (res.invoice && res.invoice.invoiceNumber) || '';
        const earned = (res.task && res.task.engineerEarning) || 0;
        showToast(
          `Task Completed! ${invNo ? `Invoice ${invNo} sent to customer. ` : ''}Earned ${inrExact(earned)}`,
          'success'
        );
        if (res.earningsSummary) {
          state.dashboard.earningsSummary = res.earningsSummary;
        }
        await Promise.all([
          loadDashboardSummary(true),
          openTaskDetail(task.id)
        ]);
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = '✓ Complete & Generate Paid Invoice';
        if (err.status === 401) return handleUnauthorized();
        showToast(err.message || 'Could not complete task.', 'error');
      }
    });
  }

  // ==================== 100% ADMIN-PARITY RESCHEDULE TASK MODAL ====================
  function openRescheduleModal(task) {
    if (!task || task.status === 'Completed' || task.status === 'Cancelled') return;
    const minDate = todayYmd();
    const currentSlot = task.visitTime || '12:00 PM - 3:00 PM';
    const quickReasons = ['Spare part ordered', 'Customer requested next slot', 'Device inspection needed'];

    const html = `
      <form id="vendor-reschedule-form" class="space-y-3 text-xs">
        <div class="rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 p-3 text-white shadow-md flex items-center justify-between gap-2.5">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wide">📅 Reschedule</span>
              <span class="text-[11px] font-bold text-amber-50 truncate">${esc(task.bookingCode)}</span>
            </div>
            <p class="text-sm font-extrabold truncate mt-0.5">${esc(task.customerName)}</p>
            <p class="text-[11px] text-amber-100 truncate">Customer receives updated Email &amp; WhatsApp with proof photos.</p>
          </div>
          <span class="w-9 h-9 rounded-xl bg-white/20 border border-white/25 inline-flex items-center justify-center text-base shrink-0">🕒</span>
        </div>

        <div class="space-y-1.5">
          <label class="block text-[11px] font-extrabold text-amber-900">Reschedule Reason *</label>
          <div class="flex flex-wrap gap-1.5">
            ${quickReasons.map(r => `<button type="button" class="vr-reason-chip px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10.5px] font-bold cursor-pointer transition" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}
          </div>
          <textarea id="vr-reason" required rows="2" placeholder="Explain why the visit is being rescheduled..." class="w-full px-3 py-2 rounded-xl border border-amber-200 bg-amber-50/35 text-xs focus:bg-white focus:border-amber-500 focus:outline-none"></textarea>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">New Date *</label>
            <input id="vr-date" type="date" required min="${minDate}" value="${esc(task.visitDate && task.visitDate >= minDate ? task.visitDate : minDate)}" class="w-full px-2.5 py-2 rounded-xl border border-amber-200 bg-white text-xs font-bold text-slate-800 focus:border-amber-500 focus:outline-none">
          </div>
          <div>
            <label class="block text-[10.5px] font-extrabold text-slate-700 mb-1">Time Slot *</label>
            <input id="vr-time" type="text" required value="${esc(currentSlot)}" placeholder="12:00 PM - 3:00 PM" class="w-full px-2.5 py-2 rounded-xl border border-amber-200 bg-white text-xs font-bold text-slate-800 focus:border-amber-500 focus:outline-none">
          </div>
        </div>

        <!-- Attractive 2–5 Image Proof Capture & Upload Card -->
        <div class="rounded-2xl border-2 border-dashed border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-sky-50/60 to-amber-50/50 p-3 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="text-[11px] font-extrabold text-brandNavy flex items-center gap-1.5">
                <span>📸 Proof Photos (2 to 5 Required)</span>
              </p>
              <p class="text-[10px] text-slate-500">Capture live photo or pick from gallery</p>
            </div>
            <span id="vr-photo-count-pill" class="px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0">0/5 • Min 2</span>
          </div>

          <input id="vr-camera-input" type="file" accept="image/*" capture="environment" class="hidden">
          <input id="vr-files" type="file" accept="image/jpeg,image/png,image/webp,image/*" multiple class="hidden">

          <div class="grid grid-cols-2 gap-2">
            <button type="button" id="vr-capture-btn" class="vendor-card-tap py-2.5 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-extrabold text-[11px] shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer">
              <span>📷</span><span>Take Photo</span>
            </button>
            <button type="button" id="vr-gallery-btn" class="vendor-card-tap py-2.5 px-3 rounded-xl bg-white hover:bg-sky-50 text-brandBlue border border-sky-300 font-extrabold text-[11px] shadow-2xs inline-flex items-center justify-center gap-1.5 cursor-pointer">
              <span>🖼️</span><span>Upload Photos</span>
            </button>
          </div>

          <div id="vr-preview" class="grid grid-cols-5 gap-1.5"></div>
          <p id="vr-upload-status" class="text-[10.5px] font-semibold text-slate-600">Add 2 to 5 clear proof images to continue.</p>
        </div>

        <div>
          <label class="block text-[10.5px] font-bold text-slate-600 mb-1">Internal Note (Admin Only — Optional)</label>
          <input id="vr-internal" type="text" placeholder="Optional private note for Fixfly Admin" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:border-amber-500 focus:outline-none">
        </div>

        <div class="flex gap-2 pt-0.5">
          <button type="submit" id="vr-submit-btn" class="flex-1 py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 hover:brightness-105 text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-amber-500/25 active:scale-[0.985] transition">
            📅 Confirm Reschedule &amp; Notify
          </button>
          <button type="button" id="vr-cancel-modal-btn" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs">
            Back
          </button>
        </div>
      </form>
    `;

    openModal(`Reschedule • ${task.bookingCode}`, html);
    document.getElementById('vr-cancel-modal-btn').addEventListener('click', closeModal);
    document.querySelectorAll('.vr-reason-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = document.getElementById('vr-reason');
        if (el) { el.value = btn.getAttribute('data-reason') || ''; el.focus(); }
      });
    });

    let selectedImages = [];
    let isUploadingPhotos = false;

    const camInput = document.getElementById('vr-camera-input');
    const filesInput = document.getElementById('vr-files');
    const previewEl = document.getElementById('vr-preview');
    const statusEl = document.getElementById('vr-upload-status');
    const countPill = document.getElementById('vr-photo-count-pill');

    function renderProofGrid() {
      const n = selectedImages.length;
      if (countPill) {
        if (n >= 2) {
          countPill.className = 'px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold shrink-0';
          countPill.textContent = `${n}/5 • Ready ✓`;
        } else {
          countPill.className = 'px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-extrabold shrink-0';
          countPill.textContent = `${n}/5 • Min 2`;
        }
      }
      previewEl.innerHTML = selectedImages.map((img, i) => `
        <div class="relative aspect-square rounded-xl overflow-hidden border-2 ${img.url ? 'border-emerald-400' : 'border-sky-300'} bg-white shadow-2xs">
          <img src="${esc(img.url || img.dataUrl)}" alt="Proof ${i + 1}" class="w-full h-full object-cover">
          <span class="absolute bottom-0.5 left-0.5 px-1 rounded bg-slate-900/75 text-white text-[9px] font-extrabold">${i + 1}</span>
          <button type="button" data-rm-idx="${i}" class="vr-rm-photo absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow" aria-label="Remove photo ${i + 1}">×</button>
        </div>
      `).join('');
      previewEl.querySelectorAll('.vr-rm-photo').forEach(rmBtn => {
        rmBtn.addEventListener('click', () => {
          const idx = Number(rmBtn.getAttribute('data-rm-idx'));
          if (!Number.isNaN(idx)) {
            selectedImages.splice(idx, 1);
            renderProofGrid();
            statusEl.textContent = selectedImages.length >= 2
              ? `${selectedImages.length} proof photos ready (max 5).`
              : `Add ${2 - selectedImages.length} more proof photo(s) to continue.`;
          }
        });
      });
    }

    function fileToDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read selected photo.'));
        reader.readAsDataURL(file);
      });
    }

    async function processIncomingFiles(rawList) {
      const remaining = Math.max(0, 5 - selectedImages.length);
      if (remaining <= 0) {
        showToast('Maximum 5 proof photos allowed.', 'info');
        return;
      }
      const files = Array.from(rawList || []).slice(0, remaining);
      if (!files.length) return;
      if (rawList.length > remaining) {
        showToast(`Only first ${remaining} photo(s) added (max 5 total).`, 'info');
      }

      isUploadingPhotos = true;
      statusEl.className = 'text-[10.5px] font-bold text-indigo-700';
      statusEl.textContent = `Uploading ${files.length} proof photo(s)...`;

      for (const file of files) {
        if (file.size > 6 * 1024 * 1024) {
          showToast(`${file.name} exceeds 6MB limit and was skipped.`, 'error');
          continue;
        }
        try {
          if (window.FixflyCloudinary && typeof window.FixflyCloudinary.uploadImage === 'function') {
            const uploaded = await window.FixflyCloudinary.uploadImage(file, { folder: 'fixfly/reschedules' });
            selectedImages.push({
              url: uploaded.optimizedUrl || uploaded.url,
              publicId: uploaded.publicId || '',
              fileName: file.name || `proof_${selectedImages.length + 1}.jpg`
            });
            renderProofGrid();
            continue;
          }
        } catch (cloudErr) {
          console.warn('[Fixfly Vendor] Direct Cloudinary upload fallback:', cloudErr.message);
        }

        try {
          const dataUrl = await fileToDataUrl(file);
          selectedImages.push({
            fileName: file.name || `proof_${selectedImages.length + 1}.png`,
            dataUrl
          });
          renderProofGrid();
        } catch (_) {}
      }

      isUploadingPhotos = false;
      renderProofGrid();
      if (selectedImages.length >= 2) {
        statusEl.className = 'text-[10.5px] font-bold text-emerald-700';
        statusEl.textContent = `✓ ${selectedImages.length} proof photos attached & ready.`;
      } else {
        statusEl.className = 'text-[10.5px] font-bold text-rose-700';
        statusEl.textContent = `Please add ${2 - selectedImages.length} more photo(s) (minimum 2 required).`;
      }
    }

    document.getElementById('vr-capture-btn').addEventListener('click', () => camInput.click());
    document.getElementById('vr-gallery-btn').addEventListener('click', () => filesInput.click());
    camInput.addEventListener('change', async (e) => {
      await processIncomingFiles(e.target.files);
      camInput.value = '';
    });
    filesInput.addEventListener('change', async (e) => {
      await processIncomingFiles(e.target.files);
      filesInput.value = '';
    });

    document.getElementById('vendor-reschedule-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (isUploadingPhotos) {
        showToast('Please wait for photo upload to finish.', 'info');
        return;
      }
      if (selectedImages.length < 2) {
        statusEl.className = 'text-[10.5px] font-extrabold text-rose-700';
        statusEl.textContent = `Minimum 2 proof photos required (${selectedImages.length}/5 added).`;
        showToast('Please capture or upload at least 2 proof photos (2 to 5).', 'error');
        return;
      }
      if (selectedImages.length > 5) {
        showToast('Maximum 5 proof photos allowed.', 'error');
        return;
      }
      const reason = document.getElementById('vr-reason').value.trim();
      const newDate = document.getElementById('vr-date').value.trim();
      const newTime = document.getElementById('vr-time').value.trim();
      const internalNotes = document.getElementById('vr-internal').value.trim();
      if (!reason || !newDate || !newTime) {
        showToast('Reason, new date, and time slot are required.', 'error');
        return;
      }

      const submitBtn = document.getElementById('vr-submit-btn');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Rescheduling & Notifying...';
      try {
        await apiRequest('/api/vendor', {
          method: 'PATCH',
          body: {
            action: 'reschedule',
            bookingId: task.id,
            reason,
            newDate,
            newTime,
            images: selectedImages,
            internalNotes
          }
        });
        closeModal();
        showToast('Task rescheduled & customer notified with proof photos.', 'success');
        await Promise.all([
          loadDashboardSummary(true),
          openTaskDetail(task.id)
        ]);
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = '📅 Confirm Reschedule & Notify';
        if (err.status === 401) return handleUnauthorized();
        showToast(err.message || 'Could not reschedule task.', 'error');
      }
    });
  }

  // ==================== 100% ADMIN-PARITY CANCEL TASK MODAL ====================
  function openCancelModal(task) {
    if (!task || task.status === 'Completed' || task.status === 'Cancelled') return;
    const quickReasons = ['Customer cancelled', 'Not reachable at address', 'Duplicate booking', 'Out of service area'];

    const html = `
      <form id="vendor-cancel-form" class="space-y-3 text-xs">
        <div class="rounded-2xl bg-gradient-to-r from-rose-600 via-pink-600 to-orange-500 p-3 text-white shadow-md flex items-center justify-between gap-2.5">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wide">✕ Cancel</span>
              <span class="text-[11px] font-bold text-rose-50 truncate">${esc(task.bookingCode)}</span>
            </div>
            <p class="text-sm font-extrabold truncate mt-0.5">${esc(task.customerName)}</p>
            <p class="text-[11px] text-rose-100 truncate">Customer receives cancellation Email &amp; WhatsApp update.</p>
          </div>
          <span class="w-9 h-9 rounded-xl bg-white/20 border border-white/25 inline-flex items-center justify-center text-base shrink-0">⚠</span>
        </div>

        <div class="space-y-1.5">
          <label class="block text-[11px] font-extrabold text-rose-900">Cancellation Reason *</label>
          <div class="flex flex-wrap gap-1.5">
            ${quickReasons.map(r => `<button type="button" class="vx-reason-chip px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-[10.5px] font-bold cursor-pointer transition" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}
          </div>
          <textarea id="vx-reason" required rows="2" placeholder="Explain clearly why this booking is being cancelled..." class="w-full px-3 py-2 rounded-xl border border-rose-200 bg-rose-50/35 text-xs focus:bg-white focus:border-rose-500 focus:outline-none"></textarea>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label class="block text-[10.5px] font-bold text-slate-700 mb-1">Note to Customer (Optional)</label>
            <input id="vx-customer-note" type="text" placeholder="Shown to customer" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:border-rose-500 focus:outline-none">
          </div>
          <div>
            <label class="block text-[10.5px] font-bold text-slate-700 mb-1">Internal Note (Admin Only)</label>
            <input id="vx-internal" type="text" placeholder="Private note for Admin" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:border-rose-500 focus:outline-none">
          </div>
        </div>

        <div class="flex gap-2 pt-0.5">
          <button type="submit" id="vx-submit-btn" class="flex-1 py-3 rounded-2xl bg-gradient-to-r from-rose-600 to-red-600 hover:brightness-105 text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-rose-600/25 active:scale-[0.985] transition">
            ✕ Confirm Cancel &amp; Notify
          </button>
          <button type="button" id="vx-cancel-modal-btn" class="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs">
            Keep
          </button>
        </div>
      </form>
    `;

    openModal(`Cancel Task • ${task.bookingCode}`, html);
    document.getElementById('vx-cancel-modal-btn').addEventListener('click', closeModal);
    document.querySelectorAll('.vx-reason-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const el = document.getElementById('vx-reason');
        if (el) { el.value = btn.getAttribute('data-reason') || ''; el.focus(); }
      });
    });

    document.getElementById('vendor-cancel-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const cancellationReason = document.getElementById('vx-reason').value.trim();
      const customerNote = document.getElementById('vx-customer-note').value.trim();
      const internalNotes = document.getElementById('vx-internal').value.trim();
      if (cancellationReason.length < 3) {
        showToast('Please enter a cancellation reason (at least 3 characters).', 'error');
        return;
      }

      const submitBtn = document.getElementById('vx-submit-btn');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Cancelling & Notifying...';
      try {
        await apiRequest('/api/vendor', {
          method: 'PATCH',
          body: {
            action: 'cancel',
            bookingId: task.id,
            cancellationReason,
            customerNote,
            internalNotes
          }
        });
        closeModal();
        showToast('Task cancelled & customer notified via Email & WhatsApp.', 'success');
        await Promise.all([
          loadDashboardSummary(true),
          openTaskDetail(task.id)
        ]);
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Confirm Cancel & Notify';
        if (err.status === 401) return handleUnauthorized();
        showToast(err.message || 'Could not cancel task.', 'error');
      }
    });
  }

  // ==================== SHARED CHROME (HEADER + BOTTOM NAV) ====================
  function renderHeader(title, subtitle, showBack = false) {
    return `
      <header class="sticky top-0 z-40 bg-brandNavy text-white shadow-md safe-top">
        <div class="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            ${showBack ? `
              <button type="button" id="vh-back-btn" class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-lg font-bold shrink-0" aria-label="Go back">←</button>
            ` : `
              <div class="bg-white rounded-xl px-2.5 py-1.5 shrink-0 shadow-sm flex items-center justify-center min-w-[68px] h-8">
                <img src="/fixfly-logo-transparent.png" onerror="if(!this.dataset.f1){this.dataset.f1='1';this.src='/fixfly-logo.png';}else{this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.classList.remove('hidden');}" alt="Fixfly" class="h-5 w-auto object-contain">
                <span class="hidden text-xs font-extrabold font-heading tracking-tight text-brandNavy">Fix<span class="text-brandBlue">Fly</span></span>
              </div>
            `}
            <div class="min-w-0">
              <h1 class="text-base font-extrabold font-heading truncate leading-tight">${esc(title)}</h1>
              ${subtitle ? `<p class="text-[11px] text-sky-200 font-medium truncate">${esc(subtitle)}</p>` : ''}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" id="vh-refresh-btn" class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-base font-bold" aria-label="Refresh">↻</button>
          </div>
        </div>
      </header>
    `;
  }

  function renderNavSvgIcon(key, isActive) {
    const sw = isActive ? '2.15' : '1.85';
    const fillTint = isActive ? 'fill="currentColor" fill-opacity="0.14"' : 'fill="none"';

    if (key === 'new') {
      return `
        <svg class="w-[21px] h-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="17" rx="3" ${fillTint} />
          <path d="M9 2.75h6a1 1 0 0 1 1 1V5.5H8V3.75a1 1 0 0 1 1-1Z" fill="currentColor" fill-opacity="${isActive ? '0.25' : '0.08'}" />
          <path d="M8.5 11h7" />
          <path d="M8.5 15h4.5" />
        </svg>
      `;
    }
    if (key === 'rescheduled') {
      return `
        <svg class="w-[21px] h-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3.5" y="4.5" width="17" height="16" rx="3" ${fillTint} />
          <path d="M8 2.75v3.25M16 2.75v3.25M3.5 9.5h17" />
          <circle cx="15.25" cy="15.25" r="3.25" fill="#FFFFFF" />
          <path d="M15.25 13.75v1.6l1.1.8" />
        </svg>
      `;
    }
    if (key === 'completed') {
      return `
        <svg class="w-[21px] h-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" ${fillTint} />
          <path d="m8.6 12.2 2.3 2.3 4.7-4.9" />
        </svg>
      `;
    }
    if (key === 'earnings') {
      return `
        <svg class="w-[21px] h-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="6" width="18" height="13" rx="3" ${fillTint} />
          <path d="M3 9.5h18" />
          <path d="M15.5 13.75h2.25" />
          <circle cx="16.5" cy="13.75" r="1" fill="currentColor" stroke="none" />
          <path d="M7 6V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1" />
        </svg>
      `;
    }
    return `
      <svg class="w-[21px] h-[21px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="8.5" r="3.75" ${fillTint} />
        <path d="M4.75 19.75a7.25 7.25 0 0 1 14.5 0" ${fillTint} />
      </svg>
    `;
  }

  function renderBottomNav(activeKey) {
    const counts = state.dashboard.taskCounts || {};
    const badgeMap = {
      new: Number(counts.newTasks || 0),
      rescheduled: Number(counts.rescheduledTasks || 0),
      completed: Number(counts.completedTasks || 0)
    };

    const toneByKey = {
      new: {
        activeText: 'text-brandBlue',
        activePillBg: 'bg-blue-50 text-brandBlue',
        badgeOn: 'bg-brandBlue text-white',
        badgeZero: 'bg-slate-200/90 text-slate-600'
      },
      rescheduled: {
        activeText: 'text-amber-600',
        activePillBg: 'bg-amber-50 text-amber-600',
        badgeOn: 'bg-amber-500 text-white',
        badgeZero: 'bg-slate-200/90 text-slate-600'
      },
      completed: {
        activeText: 'text-emerald-600',
        activePillBg: 'bg-emerald-50 text-emerald-600',
        badgeOn: 'bg-emerald-600 text-white',
        badgeZero: 'bg-slate-200/90 text-slate-600'
      },
      earnings: {
        activeText: 'text-brandBlue',
        activePillBg: 'bg-blue-50 text-brandBlue',
        badgeOn: '',
        badgeZero: ''
      },
      profile: {
        activeText: 'text-brandBlue',
        activePillBg: 'bg-blue-50 text-brandBlue',
        badgeOn: '',
        badgeZero: ''
      }
    };

    return `
      <nav id="vendor-bottom-nav" aria-label="Vendor navigation" class="fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-xl border-t border-slate-200/80 shadow-[0_-10px_30px_-8px_rgba(11,31,58,0.12)] safe-bottom">
        <div class="max-w-2xl mx-auto grid grid-cols-5 h-[68px] px-1">
          ${BOTTOM_TABS.map(tab => {
            const isActive = activeKey === tab.key;
            const tone = toneByKey[tab.key] || toneByKey.new;
            const countVal = tab.hasBadge ? Math.max(0, Number(badgeMap[tab.key] || 0)) : null;
            const badgeText = countVal !== null ? (countVal > 99 ? '99+' : String(countVal)) : '';
            const badgeClass = countVal !== null ? (countVal > 0 ? tone.badgeOn : tone.badgeZero) : '';

            return `
              <button type="button" data-nav-tab="${tab.key}" class="vendor-bnav-btn flex flex-col items-center justify-center gap-1 pt-1.5 pb-1 min-w-0 ${isActive ? `is-active ${tone.activeText}` : 'text-slate-400 hover:text-slate-600'}">
                <span class="bnav-pill"></span>
                <span class="bnav-icon-wrap relative inline-flex items-center justify-center w-11 h-7 rounded-2xl ${isActive ? tone.activePillBg : 'text-slate-400'}">
                  ${renderNavSvgIcon(tab.key, isActive)}
                  ${tab.hasBadge ? `
                    <span data-nav-badge="${tab.key}" class="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full ${badgeClass} ring-2 ring-white text-[9.5px] font-extrabold leading-none flex items-center justify-center shadow-sm tabular-nums">
                      ${badgeText}
                    </span>
                  ` : ''}
                </span>
                <span class="text-[10px] ${isActive ? 'font-extrabold' : 'font-semibold text-slate-500'} tracking-tight leading-none truncate max-w-full px-0.5">${tab.label}</span>
              </button>
            `;
          }).join('')}
        </div>
      </nav>
    `;
  }

  function renderRingingBanner() {
    if (!state.nativeRing.isRinging && !state.nativeRing.alert && !(state.pendingAcceptTasks || []).length) return '';
    const firstPending = (state.pendingAcceptTasks || [])[0] || null;
    const alert = state.nativeRing.alert || buildAlertFromPendingTask(firstPending) || {};
    const isTestRing = alert.reason === 'test' || alert.latestBookingCode === 'TEST-RING';
    const taskId = alert.latestTaskId || (firstPending && firstPending.taskId) || '';
    const pendingCount = (state.pendingAcceptTasks || []).length;
    const isAccepting = Boolean(state.acceptingTaskId && state.acceptingTaskId === taskId);

    return `
      <div id="vr-ringing-banner" class="ring-pulse bg-rose-600 text-white rounded-3xl p-4 shadow-xl border border-rose-400 space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[10px] font-extrabold uppercase tracking-widest text-rose-100">
              ${isTestRing ? '🔔 Test Ring Active (15s)' : (state.nativeRing.isRinging ? `🔔 New Task Assigned${pendingCount > 1 ? ` (${pendingCount} Waiting)` : ' — 15s Ring Alert'}` : `🔔 Pending Acceptance${pendingCount > 1 ? ` (${pendingCount} Tasks)` : ''}`)}
            </p>
            <h3 class="text-base font-extrabold font-heading mt-0.5 truncate">${esc(alert.latestBookingCode || 'Incoming Service Task')}</h3>
            <p class="text-xs text-rose-50 mt-0.5 break-words [overflow-wrap:anywhere]">${esc(alert.customerName || 'Customer')} ${alert.deviceSummary ? '• ' + esc(alert.deviceSummary) : ''}</p>
            ${alert.issueSummary ? `<p class="text-[11px] text-rose-100 mt-0.5 line-clamp-2 break-words [overflow-wrap:anywhere]">${esc(alert.issueSummary)}</p>` : ''}
          </div>
        </div>
        <div class="flex gap-2">
          ${(!isTestRing && taskId) ? `
            <button type="button" id="vr-banner-accept" data-accept-task="${esc(taskId)}" ${isAccepting ? 'disabled' : ''} class="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-xs shadow-sm cursor-pointer">
              ${isAccepting ? 'Accepting...' : '✓ Accept Task'}
            </button>
            <button type="button" id="vr-banner-open" data-task-id="${esc(taskId)}" class="px-4 py-2.5 rounded-xl bg-white text-rose-700 font-extrabold text-xs shadow-sm cursor-pointer">
              View
            </button>
          ` : `
            <button type="button" id="vr-banner-open" data-task-id="${esc(taskId)}" class="flex-1 py-2.5 rounded-xl bg-white text-rose-700 font-extrabold text-xs shadow-sm cursor-pointer">
              Open Task
            </button>
            <button type="button" id="vr-banner-silence" class="px-4 py-2.5 rounded-xl bg-rose-800 text-white font-bold text-xs cursor-pointer">
              Silence Ring
            </button>
          `}
        </div>
      </div>
    `;
  }

  function renderAttractiveTaskCard(t, accentTone = 'blue') {
    const stripClass = accentTone === 'amber'
      ? 'border-l-amber-500'
      : accentTone === 'emerald'
        ? 'border-l-emerald-500'
        : accentTone === 'rose'
          ? 'border-l-rose-500'
          : 'border-l-brandBlue';
    const needsAccept = Boolean(t.needsAcceptance) || (!t.vendorAcceptedAt && t.status !== 'Completed' && t.status !== 'Cancelled');
    const isAccepting = state.acceptingTaskId === t.id;
    const locationUrl = buildCustomerLocationUrl(t);

    return `
      <div class="vendor-card-tap bg-white rounded-3xl border ${needsAccept ? 'border-amber-300 ring-2 ring-amber-400/20' : 'border-slate-200/90'} border-l-4 ${stripClass} shadow-[0_6px_20px_rgba(11,31,58,0.05)] hover:shadow-md hover:border-brandBlue/50 overflow-hidden">
        <button type="button" data-open-task="${esc(t.id)}" class="vt-open-btn w-full text-left p-4 pb-3 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-[11px] font-mono font-extrabold text-brandBlue bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-lg shrink-0">${esc(t.bookingCode)}</span>
              ${t.invoiceNumber ? `<span class="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md truncate">${esc(t.invoiceNumber)}</span>` : ''}
            </div>
            ${needsAccept
              ? `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300 animate-pulse">🔔 Pending Accept</span>`
              : statusBadgeHtml(t.status)}
          </div>

          <div class="min-w-0">
            <h3 class="text-base font-extrabold text-brandNavy font-heading leading-snug break-words [overflow-wrap:anywhere]">${esc(t.customerName)}</h3>
            <p class="text-xs font-semibold text-slate-600 mt-0.5 break-words [overflow-wrap:anywhere]">💻 ${esc(t.deviceSummary || t.deviceCategory)} • ${esc(t.serviceType)}</p>
          </div>

          <div class="bg-slate-50/90 border border-slate-100 rounded-2xl p-3 space-y-1.5 text-xs overflow-hidden">
            <p class="text-slate-700 font-medium leading-snug line-clamp-2 break-words [overflow-wrap:anywhere]">🛠 ${esc(t.issueDescription)}</p>
            ${t.customerAddress ? `
              <p class="text-[11px] text-slate-500 leading-snug line-clamp-2 break-words [overflow-wrap:anywhere]">📍 ${esc(t.customerAddress)}</p>
            ` : ''}
          </div>

          ${t.adminAssignmentNote && t.status !== 'Completed' && t.status !== 'Cancelled' ? `
            <div class="bg-rose-50 border border-rose-200 border-l-4 border-l-rose-600 rounded-xl px-3 py-2 text-[11px] text-rose-600 font-bold line-clamp-2 overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              📌 Admin Note: ${esc(renderPlainAdminNoteText(t.adminAssignmentNote))}
            </div>
          ` : ''}

          ${t.rescheduleNote && t.status === 'Rescheduled' ? `
            <div class="bg-amber-50/90 border border-amber-200/80 rounded-xl px-3 py-2 text-[11px] text-amber-900 font-semibold line-clamp-2 overflow-hidden break-words [overflow-wrap:anywhere]">
              🕒 Reason: ${esc(t.rescheduleNote)}
            </div>
          ` : ''}

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
            <span class="font-semibold text-slate-500 truncate">🗓 ${esc(t.visitDateLabel || 'Flexible / Earliest')}${t.visitTime ? ' • ' + esc(t.visitTime) : ''}</span>
            ${t.status === 'Completed'
              ? `<span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-extrabold shrink-0">Earned ${inrExact(t.engineerEarning || 0)}</span>`
              : `<span class="px-3 py-1 rounded-full bg-brandBlue text-white font-extrabold shrink-0 shadow-sm">Open Task →</span>`}
          </div>
        </button>
        ${locationUrl ? `
          <div class="px-4 pb-3">
            <a href="${esc(locationUrl)}" data-location-url="${esc(locationUrl)}" data-map-location-btn="1" target="_blank" rel="noopener" class="vt-map-btn w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.98]">
              <span>📍</span><span>Location</span>
            </a>
          </div>
        ` : ''}
        ${needsAccept ? `
          <div class="px-4 pb-3.5">
            <button type="button" data-accept-task="${esc(t.id)}" ${isAccepting ? 'disabled' : ''} class="vt-accept-btn w-full py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm transition cursor-pointer">
              ${isAccepting ? 'Accepting Task...' : '✓ Accept Task & Stop Ring'}
            </button>
          </div>
        ` : ''}
      </div>
    `;
  }

  // ==================== VIEWS ====================
  function renderLoginView() {
    const la = state.loginAuth;
    const phone10 = sanitizePhone10Input(la.phone10 || state.lastLoginId);
    const isPhoneComplete = phone10.length === 10;
    const fullPin = (la.pinDigits || []).join('');
    const isPinComplete = /^\d{4}$/.test(fullPin);
    const canSubmit = isPhoneComplete && isPinComplete && !la.submitting;

    return `
      <div class="min-h-screen relative overflow-hidden flex flex-col justify-between bg-gradient-to-br from-[#061830] via-[#0B2952] to-[#087CD6] px-5 pt-9 pb-7 safe-top safe-bottom">
        <!-- Ambient Light Orbs -->
        <div class="pointer-events-none absolute -top-24 -right-20 w-72 h-72 rounded-full bg-sky-400/20 blur-3xl"></div>
        <div class="pointer-events-none absolute -bottom-28 -left-24 w-80 h-80 rounded-full bg-emerald-400/15 blur-3xl"></div>

        <div class="relative z-10 w-full max-w-md mx-auto my-auto space-y-5">
          <!-- Brand Header -->
          <div class="text-center space-y-3">
            <div class="inline-flex items-center justify-center bg-white rounded-[22px] px-5 py-3 shadow-2xl shadow-black/25 ring-4 ring-white/15">
              <img src="/fixfly-logo-transparent.png" onerror="this.onerror=null;this.src='/fixfly-logo.png';" alt="Fixfly Logo" class="h-10 w-auto object-contain">
            </div>
            <div class="space-y-1">
              <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 backdrop-blur-sm">
                <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span class="text-[11px] font-bold tracking-wide text-sky-100 uppercase">Fixfly Service Engineer</span>
              </div>
              <h1 class="text-[26px] leading-tight font-extrabold text-white font-heading tracking-tight">Fixfly Vendor</h1>
            </div>
          </div>

          <!-- Main PIN Login Card -->
          <div class="bg-white rounded-[28px] shadow-[0_24px_60px_-12px_rgba(2,12,27,0.55)] p-6 sm:p-7 space-y-5 border border-white/60">
            <div class="space-y-1">
              <h2 class="text-[21px] font-extrabold text-brandNavy font-heading leading-snug">Engineer PIN Sign In</h2>
              <p class="text-xs text-slate-500 leading-relaxed">Enter your Admin-registered <strong>10-digit Mobile Number</strong> and <strong>4-digit Numeric PIN</strong>.</p>
            </div>

            ${state.errorMessage ? `
              <div class="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-2xl px-3.5 py-3 leading-relaxed flex items-start gap-2.5">
                <span class="shrink-0 mt-0.5 text-rose-500">⚠️</span>
                <span>${esc(state.errorMessage)}</span>
              </div>
            ` : ''}

            <form id="vendor-pin-login-form" class="space-y-4">
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label for="vl-phone-input" class="text-xs font-bold text-slate-700">Registered Mobile Number</label>
                  <span id="vl-digit-counter" class="text-[11px] font-extrabold px-2 py-0.5 rounded-full ${isPhoneComplete ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${isPhoneComplete ? '✓ 10/10' : `${phone10.length}/10`}</span>
                </div>
                <div class="flex items-center rounded-2xl border-2 ${isPhoneComplete ? 'border-emerald-400 ring-4 ring-emerald-500/10 bg-white' : 'border-slate-200 bg-slate-50/70'} focus-within:border-brandBlue focus-within:ring-4 focus-within:ring-brandBlue/10 focus-within:bg-white transition overflow-hidden">
                  <div class="flex items-center gap-1.5 px-3.5 py-3.5 bg-slate-100/90 border-r border-slate-200 select-none shrink-0">
                    <span class="text-sm leading-none" aria-hidden="true">🇮🇳</span>
                    <span class="text-sm font-extrabold text-brandNavy">+91</span>
                  </div>
                  <input
                    id="vl-phone-input"
                    type="tel"
                    inputmode="numeric"
                    maxlength="10"
                    pattern="[0-9]{10}"
                    autocomplete="tel-national"
                    required
                    value="${esc(phone10)}"
                    placeholder="9876543210"
                    class="w-full px-3.5 py-3.5 bg-transparent text-lg font-extrabold tracking-[0.14em] text-brandNavy placeholder:text-slate-300 placeholder:tracking-normal placeholder:font-semibold focus:outline-none"
                  >
                </div>
              </div>

              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label class="text-xs font-bold text-slate-700">4-Digit Numeric PIN</label>
                  <button type="button" id="vl-toggle-pin" class="text-[11px] font-extrabold text-brandBlue hover:text-blue-800 px-2 py-0.5 rounded-lg hover:bg-blue-50 transition cursor-pointer">
                    ${la.showPin ? '🙈 Hide PIN' : '👁 Show PIN'}
                  </button>
                </div>
                <div id="vl-pin-grid" class="grid grid-cols-4 gap-3 ${la.shakePin ? 'otp-shake' : ''}">
                  ${[0, 1, 2, 3].map(idx => {
                    const digit = la.pinDigits[idx] || '';
                    return `
                      <input
                        type="${la.showPin ? 'tel' : 'password'}"
                        inputmode="numeric"
                        maxlength="1"
                        pattern="[0-9]"
                        data-pin-index="${idx}"
                        autocomplete="off"
                        value="${esc(digit)}"
                        ${la.submitting ? 'disabled' : ''}
                        aria-label="PIN digit ${idx + 1}"
                        class="vl-pin-box ${digit ? 'is-filled' : ''} w-full h-14 py-3 text-center text-2xl font-extrabold font-heading text-brandNavy bg-slate-50 border-2 border-slate-200 rounded-2xl focus:outline-none"
                      >
                    `;
                  }).join('')}
                </div>
              </div>

              <button
                type="submit"
                id="vl-pin-submit-btn"
                ${!canSubmit ? 'disabled' : ''}
                class="w-full py-4 px-5 rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.985] ${canSubmit ? 'bg-gradient-to-r from-brandBlue to-brandSky text-white shadow-lg shadow-blue-600/30 hover:brightness-105 cursor-pointer' : 'bg-slate-200 text-slate-400 cursor-not-allowed'}"
              >
                ${la.submitting ? `
                  <span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  <span>Signing in...</span>
                ` : `
                  <span>🔑 Sign In to Fixfly Vendor</span>
                `}
              </button>
            </form>

            <div class="flex items-center justify-center gap-1.5 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-[11px] font-semibold text-slate-600">
              <span class="text-emerald-600">🔒</span>
              <span>One-time login — stays signed in automatically</span>
            </div>
          </div>

          <p class="text-[11px] text-center text-sky-100/75 font-medium">
            Need your 4-digit PIN? Contact Fixfly Admin.
          </p>
        </div>
      </div>
    `;
  }

  function renderHomeNewTasksView() {
    const eng = state.engineer || {};
    const sum = state.dashboard.earningsSummary || {};
    const newTasks = state.tasksByBucket.new || [];

    return `
      ${renderHeader('Fixfly Vendor', [eng.name, eng.city].filter(Boolean).join(' • ') || 'Service Engineer', false)}
      <main class="max-w-2xl w-full mx-auto px-4 pt-3.5 pb-with-bnav space-y-4 flex-1">
        ${renderRingingBanner()}

        ${state.errorMessage ? `
          <div class="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-2xl p-3.5">
            ${esc(state.errorMessage)}
          </div>
        ` : ''}

        <!-- Slim, Compact TOTAL EARNING Card -->
        <button type="button" id="vd-earnings-card" class="vendor-card-tap w-full text-left bg-gradient-to-r from-brandNavy via-[#0F3159] to-brandBlue text-white rounded-2xl px-4 py-3 shadow-md border border-white/10 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[10px] font-extrabold uppercase tracking-widest text-sky-200 leading-none">💰 Total Earning (50%)</p>
            <div class="flex items-baseline gap-2 mt-1">
              <span class="text-xl sm:text-2xl font-extrabold font-heading leading-none">${inrExact(sum.totalEngineerEarning || 0)}</span>
              <span class="text-[11px] text-sky-100/85 font-semibold truncate">• ${Number(sum.completedTasksCount || 0)} Done</span>
            </div>
          </div>
          <span class="px-2.5 py-1.5 rounded-xl bg-white/15 text-[11px] font-extrabold text-emerald-300 shrink-0">Ledger →</span>
        </button>

        <!-- New Tasks Section Heading -->
        <div class="flex items-center justify-between px-1">
          <div class="flex items-center gap-2">
            <h2 class="text-sm font-extrabold text-brandNavy font-heading uppercase tracking-wide">New Assigned Tasks</h2>
            <span class="px-2 py-0.5 rounded-full bg-brandBlue text-white text-[11px] font-extrabold">${newTasks.length}</span>
          </div>
          <span class="text-[11px] font-semibold text-slate-400">Tap any card to update</span>
        </div>

        <!-- Attractive New Tasks Cards List -->
        ${state.isLoading ? `
          <div class="bg-white rounded-3xl p-8 text-center space-y-2 border border-slate-200/80">
            <div class="w-8 h-8 border-4 border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
            <p class="text-xs font-bold text-slate-500">Loading your assigned tasks...</p>
          </div>
        ` : newTasks.length === 0 ? `
          <div class="bg-white rounded-3xl p-8 text-center space-y-2.5 border border-slate-200/80 shadow-sm">
            <div class="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 text-brandBlue flex items-center justify-center mx-auto">
              ${renderNavSvgIcon('new', true)}
            </div>
            <p class="text-sm font-extrabold text-brandNavy font-heading">No New Tasks Right Now</p>
            <p class="text-xs text-slate-500">As soon as Fixfly Admin assigns a service visit to you, it will appear right here and ring automatically.</p>
          </div>
        ` : `
          <div class="space-y-3">
            ${newTasks.map(t => renderAttractiveTaskCard(t, 'blue')).join('')}
          </div>
        `}
      </main>
      ${renderBottomNav('new')}
    `;
  }

  function renderBucketTabView(bucketKey) {
    const tasks = state.tasksByBucket[bucketKey] || [];
    const cfg = bucketKey === 'rescheduled'
      ? { title: 'Rescheduled Tasks', subtitle: `${tasks.length} rescheduled visit${tasks.length === 1 ? '' : 's'}`, icon: '📅', tone: 'amber', emptyTitle: 'No Rescheduled Tasks', emptyDesc: 'Tasks rescheduled to a new visit slot appear here.' }
      : bucketKey === 'completed'
        ? { title: 'Completed Tasks', subtitle: `${tasks.length} completed & billed`, icon: '✅', tone: 'emerald', emptyTitle: 'No Completed Tasks Yet', emptyDesc: 'Completed visits with generated invoices appear here.' }
        : { title: 'Cancelled Tasks', subtitle: `${tasks.length} cancelled`, icon: '✕', tone: 'rose', emptyTitle: 'No Cancelled Tasks', emptyDesc: 'Cancelled tasks appear here for your reference.' };

    const showBack = bucketKey === 'cancelled';

    return `
      ${renderHeader(cfg.title, cfg.subtitle, showBack)}
      <main class="max-w-2xl w-full mx-auto px-4 pt-4 pb-with-bnav space-y-3 flex-1">
        ${renderRingingBanner()}
        ${state.errorMessage ? `
          <div class="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-2xl p-3.5">
            ${esc(state.errorMessage)}
          </div>
        ` : ''}

        ${state.isLoading ? `
          <div class="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500">Loading tasks...</div>
        ` : tasks.length === 0 ? `
          <div class="bg-white rounded-3xl p-8 text-center space-y-2 border border-slate-200/80 shadow-sm">
            <p class="text-2xl">${cfg.icon}</p>
            <p class="text-sm font-extrabold text-brandNavy font-heading">${cfg.emptyTitle}</p>
            <p class="text-xs text-slate-500">${cfg.emptyDesc}</p>
          </div>
        ` : `
          <div class="space-y-3">
            ${tasks.map(t => renderAttractiveTaskCard(t, cfg.tone)).join('')}
          </div>
        `}
      </main>
      ${renderBottomNav(bucketKey === 'cancelled' ? 'profile' : bucketKey)}
    `;
  }

  function renderEarningsView() {
    const rep = state.earningsReport || {
      totalBillingAmount: state.dashboard.earningsSummary.totalBillingAmount || 0,
      totalEngineerEarning: state.dashboard.earningsSummary.totalEngineerEarning || 0,
      completedTasksCount: state.dashboard.earningsSummary.completedTasksCount || 0,
      earningPercent: 50,
      items: []
    };
    const items = Array.isArray(rep.items) ? rep.items : [];

    return `
      ${renderHeader('Earning Ledger', 'Verified 50% Engineer Share', false)}
      <main class="max-w-2xl w-full mx-auto px-4 pt-4 pb-with-bnav space-y-4 flex-1">
        ${renderRingingBanner()}
        <div class="bg-gradient-to-br from-brandNavy via-[#0F3159] to-brandBlue text-white rounded-3xl p-4 shadow-lg">
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="text-[10px] font-extrabold uppercase tracking-widest text-sky-200">Total Verified Earning</p>
              <p class="text-2xl sm:text-3xl font-extrabold font-heading mt-0.5">${inrExact(rep.totalEngineerEarning || 0)}</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-xs font-extrabold">${Number(rep.earningPercent || 50)}% Share</span>
          </div>
          <div class="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-white/15 text-xs">
            <div class="bg-white/10 rounded-xl px-3 py-2">
              <span class="text-[10px] text-sky-200 block">Total Billing</span>
              <span class="font-extrabold">${inrExact(rep.totalBillingAmount || 0)}</span>
            </div>
            <div class="bg-white/10 rounded-xl px-3 py-2">
              <span class="text-[10px] text-sky-200 block">Completed Tasks</span>
              <span class="font-extrabold">${Number(rep.completedTasksCount || 0)}</span>
            </div>
          </div>
        </div>

        ${state.isLoading ? `
          <div class="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500">Loading earnings ledger...</div>
        ` : items.length === 0 ? `
          <div class="bg-white rounded-3xl p-8 text-center space-y-2 border border-slate-200">
            <p class="text-2xl">💼</p>
            <p class="text-sm font-extrabold text-brandNavy">No Completed Earnings Yet</p>
            <p class="text-xs text-slate-500">Completed tasks automatically credit 50% of final billing here.</p>
          </div>
        ` : `
          <div class="space-y-3">
            ${items.map(it => `
              <button type="button" data-open-task="${esc(it.bookingId)}" class="vt-open-btn vendor-card-tap w-full text-left bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <span class="text-[11px] font-mono font-extrabold text-brandBlue bg-blue-50 px-2 py-0.5 rounded-lg">${esc(it.bookingCode)}</span>
                    <h3 class="text-sm font-extrabold text-brandNavy mt-1">${esc(it.customerName)}</h3>
                    <p class="text-[11px] text-slate-500">${esc(it.deviceSummary || it.serviceType)}</p>
                  </div>
                  <div class="text-right">
                    <p class="text-[10px] font-bold uppercase text-emerald-700">Your 50%</p>
                    <p class="text-lg font-extrabold text-emerald-700 font-heading">${inrExact(it.engineerEarning)}</p>
                  </div>
                </div>
                <div class="grid grid-cols-3 gap-2 bg-slate-50 rounded-2xl p-2.5 text-[11px]">
                  <div><span class="text-slate-400 block">Service</span><span class="font-bold text-slate-700">${inr(it.serviceCharge)}</span></div>
                  <div><span class="text-slate-400 block">Spares</span><span class="font-bold text-slate-700">${inr(it.sparePartsCharge)}</span></div>
                  <div><span class="text-slate-400 block">Final Bill</span><span class="font-extrabold text-brandNavy">${inr(it.finalBillingAmount)}</span></div>
                </div>
                <div class="flex items-center justify-between text-[11px] text-slate-400">
                  <span>${esc(fmtDateTime(it.completedAt))}</span>
                  <span class="font-bold text-brandBlue">View Task →</span>
                </div>
              </button>
            `).join('')}
          </div>
        `}
      </main>
      ${renderBottomNav('earnings')}
    `;
  }

  function renderProfileView() {
    const eng = state.engineer || {};
    const counts = state.dashboard.taskCounts || {};
    const sum = state.dashboard.earningsSummary || {};
    const native = getNativeBridge();
    let monitorActive = false;
    if (native) {
      try { monitorActive = Boolean(native.isBackgroundMonitorActive()); } catch (_) {}
    }

    return `
      ${renderHeader('My Profile', 'Fixfly Engineer Account', false)}
      <main class="max-w-2xl w-full mx-auto px-4 pt-4 pb-with-bnav space-y-4 flex-1">
        ${renderRingingBanner()}
        <!-- Engineer Identity Card -->
        <section class="bg-white rounded-3xl p-5 border border-slate-200/90 shadow-sm space-y-4">
          <div class="flex items-center gap-4">
            <div class="w-14 h-14 rounded-2xl bg-gradient-to-br from-brandNavy to-brandBlue text-white font-heading font-extrabold text-lg flex items-center justify-center shadow-md shrink-0">
              ${esc(initialsOf(eng.name))}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="text-lg font-extrabold text-brandNavy font-heading truncate">${esc(eng.name || 'Fixfly Engineer')}</h2>
                <span class="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-extrabold">● Active</span>
              </div>
              <p class="text-xs font-semibold text-slate-500 mt-0.5">${esc(eng.specialty || 'Laptop & Computer Service Engineer')}</p>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 bg-slate-50 rounded-2xl p-3.5 text-xs">
            <div>
              <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Registered Mobile</span>
              <span class="font-bold text-brandNavy mt-0.5 block">${esc(eng.phone || eng.loginId || '—')}</span>
            </div>
            <div>
              <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Service City</span>
              <span class="font-bold text-brandNavy mt-0.5 block">${esc(eng.city || 'All Zones')}</span>
            </div>
          </div>

          <div class="grid grid-cols-4 gap-2 text-center">
            <div class="bg-blue-50/70 border border-blue-100 rounded-2xl p-2.5">
              <p class="text-base font-extrabold text-brandBlue font-heading">${Number(counts.newTasks || 0)}</p>
              <p class="text-[10px] font-bold text-slate-500">New</p>
            </div>
            <div class="bg-amber-50/70 border border-amber-100 rounded-2xl p-2.5">
              <p class="text-base font-extrabold text-amber-700 font-heading">${Number(counts.rescheduledTasks || 0)}</p>
              <p class="text-[10px] font-bold text-slate-500">Resched.</p>
            </div>
            <div class="bg-emerald-50/70 border border-emerald-100 rounded-2xl p-2.5">
              <p class="text-base font-extrabold text-emerald-700 font-heading">${Number(counts.completedTasks || 0)}</p>
              <p class="text-[10px] font-bold text-slate-500">Done</p>
            </div>
            <div class="bg-rose-50/70 border border-rose-100 rounded-2xl p-2.5">
              <p class="text-base font-extrabold text-rose-700 font-heading">${Number(counts.cancelledTasks || 0)}</p>
              <p class="text-[10px] font-bold text-slate-500">Cancelled</p>
            </div>
          </div>
        </section>

        <!-- Account Shortcuts -->
        <section class="bg-white rounded-3xl border border-slate-200/90 shadow-sm divide-y divide-slate-100 overflow-hidden">
          <button type="button" id="vp-open-cancelled" class="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50">
            <div>
              <p class="text-sm font-extrabold text-brandNavy">✕ Cancelled Tasks</p>
              <p class="text-[11px] text-slate-500">View ${Number(counts.cancelledTasks || 0)} cancelled task records</p>
            </div>
            <span class="text-slate-400 font-bold">→</span>
          </button>

          <button type="button" id="vp-open-earnings" class="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50">
            <div>
              <p class="text-sm font-extrabold text-brandNavy">💰 Total Earning Ledger</p>
              <p class="text-[11px] text-slate-500">${inrExact(sum.totalEngineerEarning || 0)} verified 50% engineer share</p>
            </div>
            <span class="text-slate-400 font-bold">→</span>
          </button>

          <div class="px-5 py-4 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="w-2.5 h-2.5 rounded-full ${native ? (monitorActive ? 'bg-emerald-500' : 'bg-brandBlue') : 'bg-emerald-500'}"></span>
                <p class="text-sm font-extrabold text-brandNavy">${native ? `Background Task Ring ${monitorActive ? 'Active' : 'Ready'}` : 'Task Assignment Ring Active'}</p>
              </div>
              <p class="text-[11px] text-slate-500 mt-0.5">${native ? 'Auto-rings your phone even in background when Admin assigns a task.' : 'Auto-rings live when Admin assigns a task. Install Fixfly Vendor APK for closed-app background ringing.'}</p>
            </div>
            <button type="button" id="vp-test-ring-btn" class="px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-brandBlue font-extrabold text-xs shrink-0">
              ${state.nativeRing.isRinging ? 'Silence' : 'Test Ring'}
            </button>
          </div>
        </section>

        <!-- Sign Out Button (Exclusively inside My Profile) -->
        <button type="button" id="vp-logout-btn" class="vendor-card-tap w-full py-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-extrabold text-sm shadow-sm">
          Sign Out of Fixfly Vendor
        </button>
      </main>
      ${renderBottomNav('profile')}
    `;
  }

  function renderTaskDetailView() {
    const t = state.selectedTask;
    if (!t) {
      return `
        ${renderHeader('Task Details', 'Loading...', true)}
        <main class="max-w-2xl w-full mx-auto px-4 py-8 text-center text-xs font-bold text-slate-500">
          ${state.isLoading ? 'Loading task details...' : esc(state.errorMessage || 'Task not found.')}
        </main>
      `;
    }

    const canAct = t.status !== 'Completed' && t.status !== 'Cancelled';
    const items = Array.isArray(t.items) ? t.items : [];
    const locationUrl = buildCustomerLocationUrl(t);
    const adminNoteText = renderPlainAdminNoteText(t.adminAssignmentNote);
    const callUrl = String(t.contactCallUrl || '').trim();
    const waUrl = String(t.contactWhatsappUrl || '').trim();
    const hasContactButtons = Boolean(callUrl || waUrl);

    return `
      ${renderHeader(t.bookingCode || 'Task Details', t.status, true)}
      <main class="max-w-2xl w-full mx-auto px-3.5 py-3.5 space-y-3 safe-bottom flex-1 overflow-x-hidden">
        <!-- Compact Single Booking Details Card -->
        <section class="bg-white rounded-3xl border border-slate-200/90 shadow-md overflow-hidden">
          <!-- Compact Navy-to-Blue Header -->
          <div class="bg-gradient-to-r from-[#0B1F3A] via-[#123A6F] to-[#087CD6] text-white px-4 py-3.5 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[11px] font-mono font-extrabold bg-white/15 border border-white/25 px-2.5 py-0.5 rounded-lg">${esc(t.bookingCode)}</span>
              <div class="bg-white/95 rounded-full p-0.5 shadow-xs">${statusBadgeHtml(t.status)}</div>
            </div>
            <div class="min-w-0">
              <h2 class="text-lg font-extrabold font-heading leading-tight break-words [overflow-wrap:anywhere]">${esc(t.customerName)}</h2>
              <p class="text-[11px] font-semibold text-sky-100 mt-0.5 break-words [overflow-wrap:anywhere]">💻 ${esc(t.deviceSummary || t.deviceCategory || 'Device')}${t.serviceType ? ' • ' + esc(t.serviceType) : ''}</p>
            </div>
          </div>

          <!-- Direct Call & WhatsApp Buttons -->
          ${hasContactButtons ? `
            <div class="px-4 py-2.5 bg-slate-50/90 border-b border-slate-100 grid grid-cols-${callUrl && waUrl ? '2' : '1'} gap-2">
              ${callUrl ? `
                <a href="${esc(callUrl)}" id="vt-direct-call-btn" class="vendor-card-tap py-2.5 px-3 rounded-xl bg-brandBlue hover:bg-blue-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm">
                  <span>📞</span><span>Call Customer</span>
                </a>
              ` : ''}
              ${waUrl ? `
                <a href="${esc(waUrl)}" target="_blank" rel="noopener" id="vt-direct-wa-btn" class="vendor-card-tap py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm">
                  <span>💬</span><span>WhatsApp</span>
                </a>
              ` : ''}
            </div>
          ` : ''}

          <!-- Compact Unified Booking Info Rows -->
          <div class="px-4 py-3 divide-y divide-slate-100 text-xs">
            <div class="py-2 first:pt-0 min-w-0">
              <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Issue</span>
              <p class="font-bold text-slate-900 mt-0.5 leading-snug break-words [overflow-wrap:anywhere]">${esc(t.issueDescription || 'General service / inspection')}</p>
            </div>

            <div class="py-2 min-w-0 flex items-center justify-between gap-2.5">
              <div class="min-w-0 flex-1">
                <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Address</span>
                <p class="font-semibold text-slate-800 mt-0.5 leading-snug break-words [overflow-wrap:anywhere]">📍 ${esc(t.customerAddress || 'Address on dispatch sheet')}</p>
              </div>
              ${locationUrl ? `
                <a href="${esc(locationUrl)}" data-location-url="${esc(locationUrl)}" id="vt-location-btn" target="_blank" rel="noopener" class="vendor-card-tap px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm shrink-0 whitespace-nowrap">
                  <span>📍</span><span>Location</span>
                </a>
              ` : ''}
            </div>

            <div class="py-2 last:pb-0 min-w-0">
              <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Schedule</span>
              <p class="font-bold text-indigo-900 mt-0.5 break-words [overflow-wrap:anywhere]">🗓 ${esc(t.visitDateLabel || 'Flexible / Earliest')}${t.visitTime ? ' • ' + esc(t.visitTime) : ''}</p>
            </div>
          </div>

          <!-- Red Admin Note (Plain text with line breaks, strictly inside border) -->
          ${adminNoteText ? `
            <div class="mx-4 mb-3.5 rounded-xl bg-rose-50 border border-rose-200 border-l-4 border-l-rose-600 px-3 py-2.5 overflow-hidden min-w-0">
              <p class="text-[10px] font-extrabold uppercase tracking-wider text-rose-700 mb-0.5">📌 Admin Note</p>
              <p class="text-xs font-bold text-rose-600 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">${esc(adminNoteText)}</p>
            </div>
          ` : ''}

          ${t.rescheduleNote && t.status === 'Rescheduled' ? `
            <div class="mx-4 mb-3.5 rounded-xl bg-amber-50 border border-amber-200 border-l-4 border-l-amber-500 px-3 py-2 overflow-hidden min-w-0 text-xs">
              <p class="text-[10px] font-extrabold uppercase tracking-wider text-amber-700">🕒 Reschedule Reason</p>
              <p class="font-bold text-amber-950 mt-0.5 break-words [overflow-wrap:anywhere]">${esc(t.rescheduleNote)}</p>
            </div>
          ` : ''}

          ${t.status === 'Cancelled' && t.cancellationReason ? `
            <div class="mx-4 mb-3.5 rounded-xl bg-rose-50 border border-rose-200 border-l-4 border-l-rose-500 px-3 py-2 overflow-hidden min-w-0 text-xs space-y-0.5">
              <p class="text-[10px] font-extrabold uppercase tracking-wider text-rose-700">✕ Cancellation Reason</p>
              <p class="font-bold text-rose-950 break-words [overflow-wrap:anywhere]">${esc(t.cancellationReason)}</p>
              ${t.cancellationCustomerNote ? `<p class="text-[11px] text-rose-700 break-words [overflow-wrap:anywhere]">Customer Note: ${esc(t.cancellationCustomerNote)}</p>` : ''}
            </div>
          ` : ''}
        </section>

        <!-- Action Buttons (Accept Task + Complete / Reschedule / Cancel) -->
        ${canAct ? `
          <section class="bg-white rounded-3xl p-4 border ${(!t.vendorAcceptedAt || t.needsAcceptance) ? 'border-amber-300 ring-2 ring-amber-400/20' : 'border-slate-200/90'} shadow-sm space-y-3">
            ${(!t.vendorAcceptedAt || t.needsAcceptance) ? `
              <div class="bg-gradient-to-br from-amber-50 to-orange-50/70 border border-amber-200 rounded-2xl p-3 space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span class="font-extrabold text-amber-900">🔔 Waiting for your acceptance</span>
                  <span class="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-full">15s Ring Alert</span>
                </div>
                <button type="button" id="vt-accept-btn" data-accept-task="${esc(t.id)}" ${state.acceptingTaskId === t.id ? 'disabled' : ''} class="vendor-card-tap w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/25 cursor-pointer">
                  ${state.acceptingTaskId === t.id ? 'Accepting Task...' : '✓ Accept Task & Confirm'}
                </button>
              </div>
            ` : `
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs bg-emerald-50 border border-emerald-200 rounded-2xl px-3.5 py-2.5 text-emerald-800 font-bold">
                <span>✓ Task Accepted by You</span>
                <span class="text-[11px]">${esc(fmtDateTime(t.vendorAcceptedAt))}</span>
              </div>
            `}
            <p class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Task Actions</p>
            <button type="button" id="vt-complete-btn" class="vendor-card-tap w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 hover:from-emerald-700 hover:to-teal-600 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/25 cursor-pointer">
              ✓ Complete Task &amp; Generate Invoice
            </button>
            <div class="grid grid-cols-2 gap-2.5">
              <button type="button" id="vt-reschedule-btn" class="vendor-card-tap py-3 rounded-2xl bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-300 text-amber-800 font-extrabold text-xs shadow-xs cursor-pointer">
                📅 Reschedule
              </button>
              <button type="button" id="vt-cancel-btn" class="vendor-card-tap py-3 rounded-2xl bg-gradient-to-br from-rose-50 to-red-50 border border-rose-300 text-rose-700 font-extrabold text-xs shadow-xs cursor-pointer">
                ✕ Cancel Task
              </button>
            </div>
          </section>
        ` : ''}

        <!-- Completed Task Billing, Warranty & 50% Earning Summary -->
        ${t.status === 'Completed' ? `
          <section class="bg-white rounded-3xl p-5 border border-emerald-200 shadow-sm space-y-3 overflow-hidden">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm font-extrabold text-brandNavy font-heading">Completed Billing &amp; Earning</h3>
              ${t.invoiceNumber ? `<span class="text-[11px] font-mono font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 rounded-lg">${esc(t.invoiceNumber)}</span>` : ''}
            </div>

            ${t.resolutionNote ? `
              <div class="bg-slate-50 rounded-2xl p-3 text-xs">
                <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Work Performed</span>
                <p class="font-semibold text-slate-800 mt-0.5 break-words [overflow-wrap:anywhere]">${esc(t.resolutionNote)}</p>
              </div>
            ` : ''}

            ${items.length ? `
              <div class="border border-slate-200 rounded-2xl overflow-hidden text-xs">
                <div class="bg-slate-50 px-3 py-2 font-extrabold text-slate-600 border-b border-slate-200">Spare Parts &amp; Warranty</div>
                <div class="divide-y divide-slate-100">
                  ${items.map(it => `
                    <div class="px-3 py-2.5 flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <p class="font-bold text-brandNavy break-words [overflow-wrap:anywhere]">${esc(it.partName)} × ${Number(it.quantity || 1)}</p>
                        <p class="text-[11px] text-slate-500">Warranty: ${esc(it.warrantyLabel || 'No Warranty')}${it.warrantyExpiry ? ' (till ' + esc(it.warrantyExpiry) + ')' : ''}</p>
                      </div>
                      <span class="font-extrabold text-brandNavy shrink-0">${inrExact(it.lineTotal)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <div class="bg-gradient-to-br from-[#0B1F3A] to-[#123A6F] text-white rounded-2xl p-4 space-y-2 text-xs">
              <div class="flex justify-between"><span>Service Charge</span><span class="font-bold">${inrExact(t.serviceCharge || 0)}</span></div>
              <div class="flex justify-between"><span>Spare Parts Total</span><span class="font-bold">${inrExact(t.sparePartsCharge || 0)}</span></div>
              ${Number(t.discount || 0) > 0 ? `<div class="flex justify-between text-sky-300"><span>Discount</span><span>- ${inrExact(t.discount)}</span></div>` : ''}
              <div class="flex justify-between text-sm font-extrabold border-t border-white/20 pt-2">
                <span>Final Billing Amount</span>
                <span>${inrExact(t.finalBillingAmount || 0)}</span>
              </div>
              <div class="flex justify-between text-sky-200">
                <span>Service Warranty</span>
                <span class="font-bold">${esc(t.serviceWarrantyLabel || 'No Warranty')}</span>
              </div>
              <div class="flex justify-between items-center bg-emerald-500/20 border border-emerald-400/40 rounded-xl px-3 py-2 mt-1">
                <span class="font-bold text-emerald-200">Your 50% Engineer Earning</span>
                <span class="text-base font-extrabold text-emerald-300">${inrExact(t.engineerEarning || 0)}</span>
              </div>
            </div>
          </section>
        ` : ''}
      </main>
    `;
  }

  // ==================== RENDER & EVENT BINDING ====================
  function render() {
    const root = document.getElementById('vendor-app-root');
    if (!root) return;

    if (state.view === 'loading') {
      root.innerHTML = `
        <div class="flex-1 flex items-center justify-center p-6">
          <div class="text-center space-y-3">
            <div class="w-10 h-10 border-4 border-brandBlue border-t-transparent rounded-full animate-spin mx-auto"></div>
            <p class="text-xs font-bold text-slate-500">Connecting to Fixfly Vendor...</p>
          </div>
        </div>
      `;
      return;
    }

    if (state.view === 'login') {
      root.innerHTML = renderLoginView();
      bindLoginEvents();
      return;
    }

    if (state.view === 'new') {
      root.innerHTML = renderHomeNewTasksView();
      bindHeaderEvents();
      bindBottomNavEvents();
      bindHomeEvents();
      bindRingingBannerEvents();
      bindTaskOpenButtons();
      return;
    }

    if (state.view === 'rescheduled' || state.view === 'completed' || state.view === 'cancelled') {
      root.innerHTML = renderBucketTabView(state.view);
      bindHeaderEvents();
      bindBottomNavEvents();
      bindRingingBannerEvents();
      bindTaskOpenButtons();
      return;
    }

    if (state.view === 'earnings') {
      root.innerHTML = renderEarningsView();
      bindHeaderEvents();
      bindBottomNavEvents();
      bindRingingBannerEvents();
      bindTaskOpenButtons();
      return;
    }

    if (state.view === 'profile') {
      root.innerHTML = renderProfileView();
      bindHeaderEvents();
      bindBottomNavEvents();
      bindRingingBannerEvents();
      bindProfileEvents();
      return;
    }

    if (state.view === 'taskDetail') {
      root.innerHTML = renderTaskDetailView();
      bindHeaderEvents();
      bindTaskDetailEvents();
    }
  }

  async function submitVendorPinLogin(phoneRaw, pinRaw) {
    const loginId = sanitizePhone10Input(phoneRaw || state.loginAuth.phone10);
    const pin = String(pinRaw || (state.loginAuth.pinDigits || []).join('')).replace(/\D+/g, '');
    if (loginId.length !== 10) {
      state.errorMessage = 'Please enter your 10-digit registered mobile number.';
      render();
      return;
    }
    if (!/^\d{4}$/.test(pin) || state.loginAuth.submitting) {
      if (!/^\d{4}$/.test(pin)) {
        state.errorMessage = 'Please enter your 4-digit numeric PIN.';
        render();
      }
      return;
    }

    state.loginAuth.phone10 = loginId;
    state.loginAuth.submitting = true;
    state.loginAuth.shakePin = false;
    state.errorMessage = '';
    render();
    try {
      const data = await apiRequest('/api/vendor', {
        method: 'POST',
        body: { action: 'login', loginId, pin }
      });
      state.loginAuth.submitting = false;
      state.engineer = data.engineer;
      persistSession(data.token, loginId, data.engineer && data.engineer.name);
      resetLoginAuthState(true);
      await loadHomeNewTasks(false);
      showToast(`Welcome, ${(data.engineer && data.engineer.name) || 'Engineer'}!`, 'success');
    } catch (err) {
      state.loginAuth.submitting = false;
      state.loginAuth.pinDigits = ['', '', '', ''];
      state.loginAuth.shakePin = true;
      state.errorMessage = err.message || 'Invalid mobile number or 4-digit PIN.';
      render();
      setTimeout(() => {
        state.loginAuth.shakePin = false;
        const firstBox = document.querySelector('.vl-pin-box[data-pin-index="0"]');
        if (firstBox) firstBox.focus();
      }, 360);
    }
  }

  function bindLoginEvents() {
    const phoneInput = document.getElementById('vl-phone-input');
    const submitBtn = document.getElementById('vl-pin-submit-btn');
    const counterEl = document.getElementById('vl-digit-counter');
    const pinBoxes = Array.from(document.querySelectorAll('.vl-pin-box'));

    const syncPinLoginReadyUi = () => {
      const cleanPhone = sanitizePhone10Input(phoneInput ? phoneInput.value : state.loginAuth.phone10);
      if (phoneInput && phoneInput.value !== cleanPhone) phoneInput.value = cleanPhone;
      state.loginAuth.phone10 = cleanPhone;
      if (counterEl) {
        counterEl.textContent = cleanPhone.length === 10 ? '✓ 10/10' : `${cleanPhone.length}/10`;
        counterEl.className = `text-[11px] font-extrabold px-2 py-0.5 rounded-full ${cleanPhone.length === 10 ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`;
      }
      const fullPin = (state.loginAuth.pinDigits || []).join('');
      const ready = cleanPhone.length === 10 && /^\d{4}$/.test(fullPin) && !state.loginAuth.submitting;
      if (submitBtn) {
        submitBtn.disabled = !ready;
        submitBtn.className = `w-full py-4 px-5 rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.985] ${ready ? 'bg-gradient-to-r from-brandBlue to-brandSky text-white shadow-lg shadow-blue-600/30 hover:brightness-105 cursor-pointer' : 'bg-slate-200 text-slate-400 cursor-not-allowed'}`;
      }
      return { cleanPhone, fullPin, ready };
    };

    if (phoneInput) {
      phoneInput.addEventListener('input', () => {
        const { cleanPhone } = syncPinLoginReadyUi();
        if (cleanPhone.length === 10 && pinBoxes.length === 4 && !state.loginAuth.pinDigits[0]) {
          pinBoxes[0].focus();
        }
      });
      phoneInput.addEventListener('paste', (ev) => {
        const pasted = (ev.clipboardData || window.clipboardData)?.getData('text') || '';
        const clean = sanitizePhone10Input(pasted);
        if (clean) {
          ev.preventDefault();
          phoneInput.value = clean;
          syncPinLoginReadyUi();
        }
      });
    }

    if (pinBoxes.length === 4) {
      const updateBoxStylesAndCheckAutoLogin = () => {
        pinBoxes.forEach((b, i) => {
          const v = (b.value || '').replace(/\D+/g, '').slice(0, 1);
          b.value = v;
          state.loginAuth.pinDigits[i] = v;
          b.classList.toggle('is-filled', Boolean(v));
        });
        const { cleanPhone, fullPin, ready } = syncPinLoginReadyUi();
        if (ready && cleanPhone.length === 10 && fullPin.length === 4) {
          submitVendorPinLogin(cleanPhone, fullPin);
        }
      };

      pinBoxes.forEach((box, idx) => {
        box.addEventListener('input', () => {
          const digits = (box.value || '').replace(/\D+/g, '');
          if (digits.length > 1) {
            for (let k = 0; k < digits.length && idx + k < 4; k++) {
              pinBoxes[idx + k].value = digits[k];
            }
            const nextIdx = Math.min(3, idx + digits.length);
            pinBoxes[nextIdx].focus();
            updateBoxStylesAndCheckAutoLogin();
            return;
          }
          box.value = digits.slice(0, 1);
          if (box.value && idx < 3) {
            pinBoxes[idx + 1].focus();
          }
          updateBoxStylesAndCheckAutoLogin();
        });

        box.addEventListener('keydown', (ev) => {
          if (ev.key === 'Backspace') {
            if (box.value) {
              box.value = '';
              state.loginAuth.pinDigits[idx] = '';
              box.classList.remove('is-filled');
              syncPinLoginReadyUi();
            } else if (idx > 0) {
              pinBoxes[idx - 1].value = '';
              state.loginAuth.pinDigits[idx - 1] = '';
              pinBoxes[idx - 1].classList.remove('is-filled');
              pinBoxes[idx - 1].focus();
              syncPinLoginReadyUi();
            }
            ev.preventDefault();
          } else if (ev.key === 'ArrowLeft' && idx > 0) {
            pinBoxes[idx - 1].focus();
          } else if (ev.key === 'ArrowRight' && idx < 3) {
            pinBoxes[idx + 1].focus();
          }
        });

        box.addEventListener('paste', (ev) => {
          const pasted = ((ev.clipboardData || window.clipboardData)?.getData('text') || '').replace(/\D+/g, '');
          if (!pasted) return;
          ev.preventDefault();
          const start = pasted.length >= 4 ? 0 : idx;
          for (let k = 0; k < pasted.length && start + k < 4; k++) {
            pinBoxes[start + k].value = pasted[k];
          }
          const focusIdx = Math.min(3, start + pasted.length);
          pinBoxes[focusIdx].focus();
          updateBoxStylesAndCheckAutoLogin();
        });

        box.addEventListener('focus', () => {
          try { box.select(); } catch (_) {}
        });
      });
    }

    const togglePinBtn = document.getElementById('vl-toggle-pin');
    if (togglePinBtn) {
      togglePinBtn.addEventListener('click', () => {
        state.loginAuth.showPin = !state.loginAuth.showPin;
        render();
      });
    }

    const pinForm = document.getElementById('vendor-pin-login-form');
    if (pinForm) {
      pinForm.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const phoneVal = phoneInput ? phoneInput.value : state.loginAuth.phone10;
        const pinVal = (state.loginAuth.pinDigits || []).join('');
        submitVendorPinLogin(phoneVal, pinVal);
      });
    }
  }

  function bindHeaderEvents() {
    const backBtn = document.getElementById('vh-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => navigateBack());
    }
    const refreshBtn = document.getElementById('vh-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => refreshCurrentView());
    }
  }

  function bindBottomNavEvents() {
    document.querySelectorAll('[data-nav-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-nav-tab');
        if (tab === 'new') loadHomeNewTasks(false);
        else if (tab === 'rescheduled' || tab === 'completed') openBucketTab(tab);
        else if (tab === 'earnings') openEarningsTab();
        else if (tab === 'profile') openProfileTab();
      });
    });
  }

  function bindTaskOpenButtons() {
    document.querySelectorAll('.vt-open-btn').forEach(btn => {
      btn.addEventListener('click', () => openTaskDetail(btn.getAttribute('data-open-task')));
    });
    document.querySelectorAll('.vt-accept-btn').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const tid = btn.getAttribute('data-accept-task');
        if (tid) acceptAssignedTask(tid);
      });
    });
  }

  function bindHomeEvents() {
    const earnCard = document.getElementById('vd-earnings-card');
    if (earnCard) earnCard.addEventListener('click', openEarningsTab);
  }

  function bindRingingBannerEvents() {
    const bannerAccept = document.getElementById('vr-banner-accept');
    if (bannerAccept) {
      bannerAccept.addEventListener('click', () => {
        const taskId = bannerAccept.getAttribute('data-accept-task');
        if (taskId) acceptAssignedTask(taskId);
      });
    }

    const bannerOpen = document.getElementById('vr-banner-open');
    if (bannerOpen) {
      bannerOpen.addEventListener('click', () => {
        const taskId = bannerOpen.getAttribute('data-task-id');
        if (taskId) openTaskDetail(taskId);
        else loadHomeNewTasks(false);
      });
    }

    const bannerSilence = document.getElementById('vr-banner-silence');
    if (bannerSilence) {
      bannerSilence.addEventListener('click', () => {
        silenceAllRinging(true);
        render();
      });
    }
  }

  function bindProfileEvents() {
    const cancelledBtn = document.getElementById('vp-open-cancelled');
    if (cancelledBtn) cancelledBtn.addEventListener('click', () => openBucketTab('cancelled'));

    const earningsBtn = document.getElementById('vp-open-earnings');
    if (earningsBtn) earningsBtn.addEventListener('click', openEarningsTab);

    const testRingBtn = document.getElementById('vp-test-ring-btn');
    if (testRingBtn) {
      testRingBtn.addEventListener('click', () => {
        unlockWebAudio();
        const native = getNativeBridge();
        if (native) {
          try {
            if (state.nativeRing.isRinging) native.silenceRing();
            else native.testRing();
          } catch (_) {}
          return;
        }
        if (state.nativeRing.isRinging || webRingActive) {
          stopWebRingtone(true);
          render();
        } else {
          startWebRingtone({
            latestTaskId: '',
            latestBookingCode: 'TEST-RING',
            reason: 'test',
            customerName: 'Fixfly Ring Test',
            deviceSummary: 'Incoming Task Alert Preview',
            issueSummary: 'Rings for 15 seconds then stops automatically.'
          }, TASK_RING_DURATION_MS);
        }
      });
    }

    const logoutBtn = document.getElementById('vp-logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);
  }

  function bindTaskDetailEvents() {
    const t = state.selectedTask;
    if (!t) return;
    const acceptBtn = document.getElementById('vt-accept-btn');
    if (acceptBtn) acceptBtn.addEventListener('click', () => acceptAssignedTask(t.id));
    const compBtn = document.getElementById('vt-complete-btn');
    if (compBtn) compBtn.addEventListener('click', () => openCompleteModal(t));
    const reschedBtn = document.getElementById('vt-reschedule-btn');
    if (reschedBtn) reschedBtn.addEventListener('click', () => openRescheduleModal(t));
    const cancelBtn = document.getElementById('vt-cancel-btn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => openCancelModal(t));
  }

  function navigateBack() {
    const installPopup = document.getElementById('vendor-install-app-modal');
    if (installPopup) {
      removeInstallAppPopup();
      return true;
    }
    if (state.modalOpen) {
      closeModal();
      return true;
    }
    if (state.view === 'taskDetail') {
      const target = state.returnView || 'new';
      if (target === 'earnings') openEarningsTab();
      else if (target === 'profile') openProfileTab();
      else openBucketTab(target);
      return true;
    }
    if (state.view === 'cancelled') {
      openProfileTab();
      return true;
    }
    if (state.view === 'rescheduled' || state.view === 'completed' || state.view === 'earnings' || state.view === 'profile') {
      loadHomeNewTasks(false);
      return true;
    }
    return false;
  }

  // Browser & installed web app system back button guard (never close app abruptly)
  window.addEventListener('popstate', () => {
    if (suppressNextPopClose) {
      suppressNextPopClose = false;
      return;
    }
    const handled = navigateBack();
    if (handled) {
      pushVendorBackGuard('active');
    } else if (state.view !== 'login') {
      // Keep user inside Vendor app instead of exiting straight out on single back press
      pushVendorBackGuard('home');
    }
  });

  // ==================== ANDROID NATIVE WEBVIEW CALLBACKS ====================
  window.FixflyVendor = {
    handleBack() {
      return navigateBack() ? 'handled' : 'root';
    },
    refreshCurrentView() {
      return refreshCurrentView();
    },
    acceptTask(bookingId) {
      return acceptAssignedTask(bookingId);
    },
    onNativeRingStateChanged(isRinging, alertJson) {
      let parsed = null;
      if (alertJson) {
        try { parsed = typeof alertJson === 'string' ? JSON.parse(alertJson) : alertJson; } catch (_) {}
      }
      if (parsed && Number(parsed.signalVersion || 0) > 0) {
        const cur = readLastSignalVersion();
        if (Number(parsed.signalVersion) > cur) {
          writeLastSignalVersion(Number(parsed.signalVersion));
        }
      }
      if (parsed && Array.isArray(parsed.pendingAcceptTasks)) {
        state.pendingAcceptTasks = parsed.pendingAcceptTasks;
      }
      state.nativeRing = {
        isRinging: Boolean(isRinging),
        alert: parsed
      };
      if (state.view !== 'login' && state.view !== 'loading') {
        render();
        if (parsed && parsed.latestTaskId) {
          if (state.view === 'new') loadHomeNewTasks(true);
          else loadDashboardSummary(false).catch(() => {});
        }
      }
    },
    onNativeTaskAlert(taskId, openNewTasks) {
      if (!state.token) return;
      if (taskId) {
        loadHomeNewTasks(true);
        openTaskDetail(String(taskId));
      } else if (openNewTasks) {
        loadHomeNewTasks(false);
      }
    }
  };

  // ==================== INSTALL APP PROMPT (DIRECT LINKS & MOBILE BROWSER) ====================
  let deferredInstallPrompt = null;

  function isStandaloneInstalled() {
    if (getNativeBridge()) return true;
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (_) {}
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
    } catch (_) {}
    return false;
  }

  function registerVendorAppWorker() {
    if (getNativeBridge()) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const proto = window.location && window.location.protocol;
    const host = window.location && window.location.hostname;
    if (proto !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return;
    navigator.serviceWorker.register('/vendor-sw.js', { scope: '/' }).catch(() => {});
  }

  function removeInstallAppPopup() {
    const el = document.getElementById('vendor-install-app-modal');
    if (el) el.remove();
  }

  function showInstallAppPopup() {
    if (isStandaloneInstalled()) return;
    if (document.getElementById('vendor-install-app-modal')) return;

    const ua = (navigator.userAgent || '').toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);

    const wrap = document.createElement('div');
    wrap.id = 'vendor-install-app-modal';
    wrap.className = 'fixed inset-0 z-[140] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4';
    wrap.innerHTML = `
      <div class="vendor-sheet-in bg-white w-full max-w-sm rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        <div class="bg-gradient-to-br from-[#0B1F3A] via-[#132E52] to-[#087CD6] px-6 pt-6 pb-5 text-white text-center space-y-2.5">
          <img src="/vendor-icon-192.png" alt="Fixfly Vendor" class="w-16 h-16 rounded-2xl mx-auto shadow-lg border-2 border-white/25 bg-white object-cover">
          <h2 class="text-xl font-extrabold font-heading tracking-tight">Install Fixfly Vendor App</h2>
          <p class="text-xs text-sky-100 leading-relaxed">
            Install the app on your phone so every WhatsApp booking link opens straight inside Fixfly Vendor — full screen, instant alerts, no login needed.
          </p>
        </div>
        <div class="p-5 space-y-3">
          <button type="button" id="vendor-install-app-btn" class="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#087CD6] to-[#36BDF5] hover:brightness-105 text-white font-extrabold text-sm shadow-lg shadow-blue-600/25 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.985] transition">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4"/></svg>
            <span>Install App</span>
          </button>
          <div id="vendor-install-steps" class="hidden p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-slate-700 leading-relaxed">
            ${isIos
              ? 'Tap the <strong>Share</strong> icon in Safari, then choose <strong>Add to Home Screen</strong> to install Fixfly Vendor App.'
              : 'Tap the browser menu (<strong>⋮</strong>) at the top-right and select <strong>Install app</strong> or <strong>Add to Home screen</strong>.'}
          </div>
          <button type="button" id="vendor-install-dismiss-btn" class="w-full py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition">
            Continue to My Assigned Booking
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    pushVendorBackGuard('install');

    const installBtn = document.getElementById('vendor-install-app-btn');
    const stepsEl = document.getElementById('vendor-install-steps');
    const dismissBtn = document.getElementById('vendor-install-dismiss-btn');

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (deferredInstallPrompt) {
          try {
            deferredInstallPrompt.prompt();
            const choice = await deferredInstallPrompt.userChoice;
            deferredInstallPrompt = null;
            if (choice && choice.outcome === 'accepted') {
              removeInstallAppPopup();
              showToast('Fixfly Vendor App installed!', 'success');
              return;
            }
          } catch (_) {}
        }
        if (stepsEl) stepsEl.classList.remove('hidden');
      });
    }

    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => removeInstallAppPopup());
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    removeInstallAppPopup();
    showToast('Fixfly Vendor App installed successfully.', 'success');
  });

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', () => {
    ['pointerdown', 'touchstart', 'click'].forEach(evt => {
      document.addEventListener(evt, unlockWebAudio, { passive: true });
    });

    registerVendorAppWorker();

    let isDirectLink = false;
    let linkError = '';
    try {
      const qs = new URLSearchParams(window.location.search);
      const qsTask = qs.get('task');
      const qsVtok = qs.get('vtok');
      const qsDirect = qs.get('direct');
      linkError = qs.get('link_error') || '';

      if (qsDirect === '1' || (qsTask && String(qsTask).trim())) {
        isDirectLink = true;
      }
      if (qsTask && String(qsTask).trim()) {
        state.pendingDeepLinkTaskId = String(qsTask).trim();
      }
      if (qsVtok && String(qsVtok).trim()) {
        const cleanTok = String(qsVtok).trim();
        state.token = cleanTok;
        persistSession(cleanTok, '', '');
        // Clean token out of browser URL bar after saving session
        qs.delete('vtok');
        const nextSearch = qs.toString();
        const nextUrl = window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + (window.location.hash || '');
        try { window.history.replaceState({}, document.title, nextUrl); } catch (_) {}
      }
    } catch (_) {}

    const closeBtn = document.getElementById('vendor-modal-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    const modalRoot = document.getElementById('vendor-modal-root');
    if (modalRoot) {
      modalRoot.addEventListener('click', (e) => {
        if (e.target === modalRoot) closeModal();
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.token && !getNativeBridge()) {
        pollAssignmentPingOnce(false);
      }
    });

    warmEdgeSessionSilently();
    initVendorPullToRefresh();
    pushVendorBackGuard('home');

    if (!state.token) {
      readSavedStorage();
    }

    if (isDirectLink) {
      if (typeof window.__afterFixflySplash === 'function') {
        window.__afterFixflySplash(() => {
          showInstallAppPopup();
        });
      } else {
        showInstallAppPopup();
      }
    }

    if (state.token) {
      loadHomeNewTasks(false);
    } else {
      state.view = 'login';
      if (linkError === 'invalid') {
        state.errorMessage = 'This booking link is expired or unassigned. Please ask Admin for the latest link.';
      }
      render();
    }
  });
})();
