/* ==========================================================================
   FIXFLY VENDOR — LIVE WEB PORTAL (Loaded inside Fixfly Vendor Android WebView)
   Home = Slim Total Earning Card + Live New Tasks List + 5-Tab Bottom Bar
   100% Admin-Parity Complete / Reschedule / Cancel Task System + 50% Earnings
   Strict Server-Enforced Data Isolation (Zero Customer Phone/Email/WhatsApp)
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_TOKEN_KEY = 'fixfly_vendor_token';
  const STORAGE_LOGIN_ID_KEY = 'fixfly_vendor_login_id';
  const STORAGE_LAST_SIGNAL_KEY = 'fixfly_vendor_last_signal_ver';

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
    selectedTask: null,
    isLoading: false,
    errorMessage: '',
    nativeRing: {
      isRinging: false,
      alert: null
    },
    modalOpen: false
  };

  // ==================== LIVE ASSIGNMENT PING + WEB AUDIO RINGTONE ====================
  let pingIntervalId = null;
  let pingInFlight = false;
  let webAudioCtx = null;
  let webRingCadenceTimer = null;
  let webRingAutoStopTimer = null;
  let webRingActive = false;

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

  function startWebRingtone(alertObj, durationMs = 60000) {
    stopWebRingtone(false);
    webRingActive = true;
    state.nativeRing = {
      isRinging: true,
      alert: alertObj || state.nativeRing.alert || {
        latestTaskId: '',
        latestBookingCode: 'NEW-TASK',
        customerName: 'Fixfly Assignment',
        deviceSummary: 'New service visit assigned',
        issueSummary: 'Tap Open Task to view details.'
      }
    };
    playWebRingBurst();
    webRingCadenceTimer = setInterval(() => {
      if (webRingActive) playWebRingBurst();
    }, 2200);
    webRingAutoStopTimer = setTimeout(() => {
      stopWebRingtone(false);
    }, Math.min(Math.max(Number(durationMs || 60000), 5000), 90000));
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

  async function pollAssignmentPingOnce() {
    if (!state.token || pingInFlight) return;
    pingInFlight = true;
    try {
      const data = await apiRequest(`/api/vendor?view=ping&_t=${Date.now()}`);
      const sig = data && data.signal ? data.signal : null;
      const currentVer = sig && Number.isFinite(Number(sig.signalVersion)) ? Number(sig.signalVersion) : 0;
      const lastAck = readLastSignalVersion();

      if (lastAck < 0) {
        // Baseline on first poll after login so pre-existing tasks do not false-ring
        writeLastSignalVersion(currentVer);
        return;
      }

      if (sig && currentVer > lastAck) {
        writeLastSignalVersion(currentVer);

        // Immediately trigger native Android alarm ring if inside APK, else Web Audio ringtone
        const native = getNativeBridge();
        if (native && typeof native.triggerTaskRing === 'function') {
          try {
            native.triggerTaskRing(JSON.stringify(sig));
          } catch (_) {
            startWebRingtone(sig, 60000);
          }
        } else {
          startWebRingtone(sig, 60000);
        }

        state.nativeRing = { isRinging: true, alert: sig };
        showToast(`🔔 New task assigned: ${sig.latestBookingCode || 'Service Visit'}`, 'info');

        // Auto-refresh New Tasks + bottom bar live badge counters immediately
        if (state.view === 'new') {
          loadHomeNewTasks(true);
        } else {
          loadDashboardSummary(false).catch(() => {});
        }
      }
    } catch (err) {
      if (err && err.status === 401) {
        handleUnauthorized();
      }
    } finally {
      pingInFlight = false;
    }
  }

  function startPingWatcher() {
    if (pingIntervalId) return;
    // Brief initial baseline check, then lightweight 1-doc ping every 10s
    setTimeout(() => { pollAssignmentPingOnce(); }, 1200);
    pingIntervalId = setInterval(() => {
      pollAssignmentPingOnce();
    }, 10000);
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
    try {
      state.token = localStorage.getItem(STORAGE_TOKEN_KEY) || '';
      state.lastLoginId = localStorage.getItem(STORAGE_LOGIN_ID_KEY) || '';
    } catch (_) {
      state.token = '';
      state.lastLoginId = '';
    }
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

  async function apiRequest(path, options = {}) {
    const method = options.method || 'GET';
    const headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
    if (state.token) {
      headers.Authorization = 'Bearer ' + state.token;
    }
    let bodyStr;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(options.body);
    }
    const resp = await fetch(path, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: bodyStr
    });
    const text = await resp.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      throw new Error(`Unexpected response from server (HTTP ${resp.status}).`);
    }
    if (!resp.ok || data.ok === false) {
      const err = new Error(data.error || `Request failed (${resp.status})`);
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
    state.view = 'login';
    render();
  }

  // ==================== MODAL CONTROLS ====================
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
  }

  function closeModal() {
    const root = document.getElementById('vendor-modal-root');
    if (!root) return;
    root.classList.add('hidden');
    state.modalOpen = false;
    document.body.style.overflow = '';
  }

  // ==================== DATA LOADERS ====================
  async function loadDashboardSummary(silent = true) {
    try {
      const data = await apiRequest('/api/vendor?view=dashboard');
      state.engineer = data.engineer || state.engineer;
      state.dashboard = {
        earningsSummary: data.earningsSummary || state.dashboard.earningsSummary,
        taskCounts: data.taskCounts || state.dashboard.taskCounts
      };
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
      const [dashData, tasksData] = await Promise.all([
        apiRequest('/api/vendor?view=dashboard'),
        apiRequest('/api/vendor?view=tasks&bucket=new')
      ]);
      state.engineer = dashData.engineer || state.engineer;
      state.dashboard = {
        earningsSummary: dashData.earningsSummary || state.dashboard.earningsSummary,
        taskCounts: dashData.taskCounts || state.dashboard.taskCounts
      };
      state.tasksByBucket.new = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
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
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) {
        handleUnauthorized();
        return;
      }
      state.errorMessage = err.message || 'Could not load new tasks.';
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
    if (state.view === 'new') return loadHomeNewTasks(false);
    if (state.view === 'rescheduled' || state.view === 'completed' || state.view === 'cancelled') {
      return openBucketTab(state.view);
    }
    if (state.view === 'earnings') return openEarningsTab();
    if (state.view === 'profile') return openProfileTab();
    if (state.view === 'taskDetail') return openTaskDetail(state.selectedTaskId);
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
      <form id="vendor-complete-form" class="space-y-4">
        <div class="bg-blue-50 border border-blue-200 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
          <div>
            <p class="font-extrabold text-brandNavy">${esc(task.bookingCode)} • ${esc(task.customerName)}</p>
            <p class="text-[11px] text-slate-600 mt-0.5">${esc(task.deviceSummary || task.deviceCategory)} — ${esc(task.serviceType)}</p>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-white border border-blue-200 text-brandBlue font-extrabold text-[10px] shrink-0">Paid Invoice</span>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Work Performed / Resolution Note *</label>
          <textarea id="vc-resolution" required rows="2" placeholder="Describe the repair work performed..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none"></textarea>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Engineer Name *</label>
          <input id="vc-engineer" type="text" required value="${esc(engName)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50 focus:bg-white focus:border-brandBlue focus:outline-none">
        </div>

        <div class="border border-slate-200 rounded-2xl p-3.5 space-y-2.5 bg-slate-50/70">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-extrabold text-brandNavy">Spare Parts Used</p>
            <button type="button" id="vc-add-spare-btn" class="px-3 py-1.5 rounded-lg bg-brandBlue text-white text-xs font-bold shadow-sm hover:bg-blue-700">+ Add Spare</button>
          </div>
          <div id="vc-spares-container" class="space-y-2">
            <p id="vc-no-spares-hint" class="text-[11px] text-slate-400">No spare parts added. Tap "+ Add Spare" if any component was replaced.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Service Charge (₹)</label>
            <input id="vc-service-charge" type="number" min="0" step="1" value="0" inputmode="decimal" class="vc-calc-input w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold focus:border-brandBlue focus:outline-none">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Service Warranty</label>
            <select id="vc-service-warranty" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm bg-white focus:border-brandBlue focus:outline-none">
              ${warrantySelectOptions('none')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Discount (₹)</label>
            <input id="vc-discount" type="number" min="0" step="1" value="0" inputmode="decimal" class="vc-calc-input w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold focus:border-brandBlue focus:outline-none">
          </div>
        </div>

        <div class="bg-brandNavy text-white rounded-2xl p-4 space-y-2 text-xs">
          <div class="flex justify-between"><span>Spares Total</span><span id="vc-sum-spares" class="font-bold">₹0</span></div>
          <div class="flex justify-between"><span>Service Charge</span><span id="vc-sum-service" class="font-bold">₹0</span></div>
          <div class="flex justify-between text-sky-300"><span>Discount</span><span id="vc-sum-discount">- ₹0</span></div>
          <div class="flex justify-between text-base font-extrabold border-t border-white/20 pt-2">
            <span>Grand Total (Auto Paid)</span>
            <span id="vc-sum-grand">₹0</span>
          </div>
          <div class="flex justify-between text-emerald-300 font-bold">
            <span>Pending Balance</span>
            <span>₹0 (Paid in Full)</span>
          </div>
          <div class="flex justify-between items-center bg-white/10 rounded-xl px-3 py-2 mt-1">
            <span class="text-sky-200 font-semibold">Your 50% Engineer Earning</span>
            <span id="vc-sum-earning" class="text-sm font-extrabold text-emerald-300">₹0</span>
          </div>
        </div>

        <div class="flex gap-2.5 pt-1">
          <button type="submit" id="vc-submit-btn" class="flex-1 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/20">
            ✓ Complete &amp; Generate Paid Invoice
          </button>
          <button type="button" id="vc-cancel-modal-btn" class="px-4 py-3.5 rounded-2xl bg-slate-100 text-slate-700 font-bold text-sm">
            Cancel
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

    const html = `
      <form id="vendor-reschedule-form" class="space-y-4">
        <div class="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs">
          <p class="font-extrabold text-brandNavy">${esc(task.bookingCode)} • ${esc(task.customerName)}</p>
          <p class="text-[11px] text-slate-600 mt-0.5">Customer receives exact same WhatsApp &amp; Email update with any attached photos.</p>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Reason *</label>
          <textarea id="vr-reason" required rows="2" placeholder="Explain why the visit is being rescheduled..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none"></textarea>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">New Date *</label>
            <input id="vr-date" type="date" required min="${minDate}" value="${esc(task.visitDate && task.visitDate >= minDate ? task.visitDate : minDate)}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Time Slot *</label>
            <input id="vr-time" type="text" required value="${esc(currentSlot)}" placeholder="12:00 PM - 3:00 PM" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none">
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Optional Photos (Max 2 — Cloud Hosted)</label>
          <input id="vr-files" type="file" accept="image/jpeg,image/png,image/webp" multiple class="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-slate-50">
          <div id="vr-preview" class="flex gap-2 mt-2"></div>
          <p id="vr-upload-status" class="text-[11px] text-slate-500 mt-1">Uploaded to Cloudinary and embedded directly in the customer reschedule email.</p>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Internal Note (Optional — Admin Only)</label>
          <input id="vr-internal" type="text" placeholder="Optional private note for Fixfly Admin" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none">
        </div>

        <div class="flex gap-2.5 pt-1">
          <button type="submit" id="vr-submit-btn" class="flex-1 py-3.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-sm shadow-lg shadow-amber-600/20">
            Confirm Reschedule &amp; Notify
          </button>
          <button type="button" id="vr-cancel-modal-btn" class="px-4 py-3.5 rounded-2xl bg-slate-100 text-slate-700 font-bold text-sm">
            Cancel
          </button>
        </div>
      </form>
    `;

    openModal(`Reschedule Task • ${task.bookingCode}`, html);
    document.getElementById('vr-cancel-modal-btn').addEventListener('click', closeModal);

    let selectedImages = [];
    let isUploadingPhotos = false;

    const filesInput = document.getElementById('vr-files');
    const previewEl = document.getElementById('vr-preview');
    const statusEl = document.getElementById('vr-upload-status');

    function fileToDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read selected photo.'));
        reader.readAsDataURL(file);
      });
    }

    filesInput.addEventListener('change', async (e) => {
      selectedImages = [];
      previewEl.innerHTML = '';
      const files = Array.from(e.target.files || []).slice(0, 2);
      if (!files.length) {
        statusEl.textContent = 'Uploaded to Cloudinary and embedded directly in the customer reschedule email.';
        return;
      }
      isUploadingPhotos = true;
      statusEl.textContent = `Uploading ${files.length} photo(s)...`;

      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) {
          showToast(`${file.name} exceeds 5MB limit and was skipped.`, 'error');
          continue;
        }
        try {
          if (window.FixflyCloudinary && typeof window.FixflyCloudinary.uploadImage === 'function') {
            const uploaded = await window.FixflyCloudinary.uploadImage(file, { folder: 'fixfly/reschedules' });
            selectedImages.push({
              url: uploaded.url,
              publicId: uploaded.publicId || '',
              fileName: file.name || 'reschedule.jpg'
            });
            previewEl.innerHTML += `<img src="${esc(uploaded.url)}" alt="Reschedule photo" class="w-16 h-16 object-cover rounded-xl border border-emerald-300 shadow-sm">`;
            continue;
          }
        } catch (cloudErr) {
          console.warn('[Fixfly Vendor] Direct Cloudinary upload fallback:', cloudErr.message);
        }

        try {
          const dataUrl = await fileToDataUrl(file);
          selectedImages.push({
            fileName: file.name || 'reschedule.png',
            dataUrl
          });
          previewEl.innerHTML += `<img src="${esc(dataUrl)}" alt="Reschedule photo" class="w-16 h-16 object-cover rounded-xl border border-slate-300 shadow-sm">`;
        } catch (_) {}
      }

      isUploadingPhotos = false;
      statusEl.textContent = selectedImages.length
        ? `${selectedImages.length} photo(s) attached and ready to send.`
        : 'No photos attached.';
    });

    document.getElementById('vendor-reschedule-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (isUploadingPhotos) {
        showToast('Please wait for photo upload to finish.', 'info');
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
        showToast('Task rescheduled & customer notified via Email & WhatsApp.', 'success');
        await Promise.all([
          loadDashboardSummary(true),
          openTaskDetail(task.id)
        ]);
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Confirm Reschedule & Notify';
        if (err.status === 401) return handleUnauthorized();
        showToast(err.message || 'Could not reschedule task.', 'error');
      }
    });
  }

  // ==================== 100% ADMIN-PARITY CANCEL TASK MODAL ====================
  function openCancelModal(task) {
    if (!task || task.status === 'Completed' || task.status === 'Cancelled') return;

    const html = `
      <form id="vendor-cancel-form" class="space-y-4">
        <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs">
          <p class="font-extrabold text-rose-900">${esc(task.bookingCode)} • ${esc(task.customerName)}</p>
          <p class="text-[11px] text-rose-700 mt-0.5">Customer receives the exact same Cancellation Email &amp; WhatsApp notification as Admin.</p>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Cancellation Reason *</label>
          <textarea id="vx-reason" required rows="2" placeholder="Explain clearly why this booking is being cancelled..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-rose-500 focus:outline-none"></textarea>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Note to Customer (Optional)</label>
          <input id="vx-customer-note" type="text" placeholder="Optional message shown to customer" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none">
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Internal Note (Optional — Admin Only)</label>
          <input id="vx-internal" type="text" placeholder="Optional private note for Fixfly Admin" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-brandBlue focus:outline-none">
        </div>

        <div class="flex gap-2.5 pt-1">
          <button type="submit" id="vx-submit-btn" class="flex-1 py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm shadow-lg shadow-rose-600/20">
            Confirm Cancel &amp; Notify
          </button>
          <button type="button" id="vx-cancel-modal-btn" class="px-4 py-3.5 rounded-2xl bg-slate-100 text-slate-700 font-bold text-sm">
            Keep Task
          </button>
        </div>
      </form>
    `;

    openModal(`Cancel Task • ${task.bookingCode}`, html);
    document.getElementById('vx-cancel-modal-btn').addEventListener('click', closeModal);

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
              <div class="bg-white rounded-xl px-2.5 py-1.5 shrink-0 shadow-sm">
                <img src="/fixfly-logo-transparent.png" onerror="this.onerror=null;this.src='/fixfly-logo.png';" alt="Fixfly" class="h-5 w-auto object-contain">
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
    if (!state.nativeRing.isRinging && !state.nativeRing.alert) return '';
    const alert = state.nativeRing.alert || {};
    return `
      <div class="ring-pulse bg-rose-600 text-white rounded-3xl p-4 shadow-xl border border-rose-400 space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[10px] font-extrabold uppercase tracking-widest text-rose-100">🔔 New Task Assigned</p>
            <h3 class="text-base font-extrabold font-heading mt-0.5 truncate">${esc(alert.latestBookingCode || 'Incoming Service Task')}</h3>
            <p class="text-xs text-rose-50 mt-0.5">${esc(alert.customerName || 'Customer')} ${alert.deviceSummary ? '• ' + esc(alert.deviceSummary) : ''}</p>
            ${alert.issueSummary ? `<p class="text-[11px] text-rose-100 mt-0.5 line-clamp-2">${esc(alert.issueSummary)}</p>` : ''}
          </div>
        </div>
        <div class="flex gap-2">
          <button type="button" id="vr-banner-open" data-task-id="${esc(alert.latestTaskId || '')}" class="flex-1 py-2.5 rounded-xl bg-white text-rose-700 font-extrabold text-xs shadow-sm">
            Open Task
          </button>
          <button type="button" id="vr-banner-silence" class="px-4 py-2.5 rounded-xl bg-rose-800 text-white font-bold text-xs">
            Silence Ring
          </button>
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

    return `
      <button type="button" data-open-task="${esc(t.id)}" class="vt-open-btn vendor-card-tap w-full text-left bg-white rounded-3xl border border-slate-200/90 border-l-4 ${stripClass} shadow-[0_6px_20px_rgba(11,31,58,0.05)] hover:shadow-md hover:border-brandBlue/50 overflow-hidden">
        <div class="p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-[11px] font-mono font-extrabold text-brandBlue bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-lg shrink-0">${esc(t.bookingCode)}</span>
              ${t.invoiceNumber ? `<span class="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md truncate">${esc(t.invoiceNumber)}</span>` : ''}
            </div>
            ${statusBadgeHtml(t.status)}
          </div>

          <div>
            <h3 class="text-base font-extrabold text-brandNavy font-heading leading-snug">${esc(t.customerName)}</h3>
            <p class="text-xs font-semibold text-slate-600 mt-0.5">💻 ${esc(t.deviceSummary || t.deviceCategory)} • ${esc(t.serviceType)}</p>
          </div>

          <div class="bg-slate-50/90 border border-slate-100 rounded-2xl p-3 space-y-1.5 text-xs">
            <p class="text-slate-700 font-medium leading-snug line-clamp-2">🛠 ${esc(t.issueDescription)}</p>
            ${t.customerAddress ? `
              <p class="text-[11px] text-slate-500 leading-snug line-clamp-2">📍 ${esc(t.customerAddress)}</p>
            ` : ''}
          </div>

          ${t.adminAssignmentNote && t.status !== 'Completed' && t.status !== 'Cancelled' ? `
            <div class="bg-blue-50/80 border border-blue-100 rounded-xl px-3 py-2 text-[11px] text-brandNavy font-semibold line-clamp-2">
              📌 Admin Note: ${esc(t.adminAssignmentNote)}
            </div>
          ` : ''}

          ${t.rescheduleNote && t.status === 'Rescheduled' ? `
            <div class="bg-amber-50/90 border border-amber-200/80 rounded-xl px-3 py-2 text-[11px] text-amber-900 font-semibold line-clamp-2">
              🕒 Reason: ${esc(t.rescheduleNote)}
            </div>
          ` : ''}

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
            <span class="font-semibold text-slate-500 truncate">🗓 ${esc(t.visitDateLabel || 'Flexible / Earliest')}${t.visitTime ? ' • ' + esc(t.visitTime) : ''}</span>
            ${t.status === 'Completed'
              ? `<span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-extrabold shrink-0">Earned ${inrExact(t.engineerEarning || 0)}</span>`
              : `<span class="px-3 py-1 rounded-full bg-brandBlue text-white font-extrabold shrink-0 shadow-sm">Open Task →</span>`}
          </div>
        </div>
      </button>
    `;
  }

  // ==================== VIEWS ====================
  function renderLoginView() {
    return `
      <div class="min-h-screen flex flex-col justify-center bg-gradient-to-b from-brandNavy via-brandNavyMid to-[#083B66] px-5 py-10 safe-top safe-bottom">
        <div class="w-full max-w-md mx-auto space-y-6">
          <div class="text-center space-y-3">
            <div class="inline-flex items-center justify-center bg-white rounded-3xl px-6 py-4 shadow-2xl">
              <img src="/fixfly-logo-transparent.png" onerror="this.onerror=null;this.src='/fixfly-logo.png';" alt="Fixfly Logo" class="h-12 w-auto object-contain">
            </div>
            <div>
              <h1 class="text-2xl font-extrabold text-white font-heading tracking-tight">Fixfly Vendor</h1>
              <p class="text-xs font-semibold text-sky-200 mt-0.5">Service Engineer Live Portal</p>
            </div>
          </div>

          <div class="bg-white rounded-3xl shadow-2xl p-6 space-y-5 border border-white/20">
            <div>
              <h2 class="text-lg font-extrabold text-brandNavy font-heading">Engineer Sign In</h2>
              <p class="text-xs text-slate-500 mt-1">Sign in with your Fixfly registered mobile number and password</p>
            </div>

            ${state.errorMessage ? `
              <div class="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-2xl p-3.5 leading-relaxed">
                ${esc(state.errorMessage)}
              </div>
            ` : ''}

            <form id="vendor-login-form" class="space-y-4">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1.5">Registered Mobile Number (Login ID)</label>
                <input id="vl-login-id" type="tel" inputmode="numeric" required value="${esc(state.lastLoginId)}" placeholder="e.g. 9076254354" autocomplete="username" class="w-full px-4 py-3.5 rounded-2xl border border-slate-200 text-sm font-semibold text-brandNavy focus:border-brandBlue focus:outline-none">
              </div>

              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1.5">Password</label>
                <div class="relative">
                  <input id="vl-password" type="password" required placeholder="Enter your password" autocomplete="current-password" class="w-full px-4 py-3.5 pr-12 rounded-2xl border border-slate-200 text-sm font-semibold text-brandNavy focus:border-brandBlue focus:outline-none">
                  <button type="button" id="vl-toggle-pw" class="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl text-slate-500 hover:bg-slate-100 text-sm font-bold" aria-label="Show password">👁</button>
                </div>
              </div>

              <button type="submit" id="vl-submit-btn" class="w-full py-3.5 rounded-2xl bg-brandBlue hover:bg-blue-700 text-white font-extrabold text-sm shadow-lg shadow-blue-600/25 transition">
                Sign In to Fixfly Vendor
              </button>
            </form>

            <p class="text-[11px] text-center text-slate-400 pt-1">
              🛡 Engineer accounts are issued exclusively by Fixfly Admin.
            </p>
          </div>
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

    return `
      ${renderHeader(t.bookingCode || 'Task Details', t.status, true)}
      <main class="max-w-2xl w-full mx-auto px-4 py-5 space-y-4 safe-bottom flex-1">
        <!-- Customer & Service Card (Strictly Zero Phone/Email/WhatsApp) -->
        <section class="bg-white rounded-3xl p-5 border border-slate-200/90 shadow-sm space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-mono font-extrabold text-brandBlue bg-blue-50 px-2.5 py-1 rounded-lg">${esc(t.bookingCode)}</span>
            ${statusBadgeHtml(t.status)}
          </div>
          <div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading">${esc(t.customerName)}</h2>
            <p class="text-xs font-semibold text-slate-600 mt-1">💻 ${esc(t.deviceSummary || t.deviceCategory)} • ${esc(t.serviceType)}</p>
          </div>

          <div class="bg-slate-50 rounded-2xl p-3.5 space-y-2 text-xs">
            <div>
              <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Issue Description</span>
              <p class="font-semibold text-slate-800 mt-0.5">${esc(t.issueDescription)}</p>
            </div>
            <div class="pt-2 border-t border-slate-200/70">
              <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Visit Address</span>
              <p class="font-semibold text-slate-800 mt-0.5">📍 ${esc(t.customerAddress || 'Address on dispatch sheet')}</p>
            </div>
            <div class="pt-2 border-t border-slate-200/70">
              <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Scheduled Visit</span>
              <p class="font-semibold text-slate-800 mt-0.5">🗓 ${esc(t.visitDateLabel || 'Flexible / Earliest')}${t.visitTime ? ' • ' + esc(t.visitTime) : ''}</p>
            </div>
          </div>

          ${t.adminAssignmentNote ? `
            <div class="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 text-xs">
              <p class="text-[10px] font-extrabold uppercase text-brandBlue">Admin Instruction</p>
              <p class="font-semibold text-brandNavy mt-1">${esc(t.adminAssignmentNote)}</p>
            </div>
          ` : ''}

          ${t.rescheduleNote && t.status === 'Rescheduled' ? `
            <div class="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-xs">
              <p class="text-[10px] font-extrabold uppercase text-amber-700">Reschedule Reason</p>
              <p class="font-semibold text-amber-950 mt-1">${esc(t.rescheduleNote)}</p>
            </div>
          ` : ''}

          ${t.status === 'Cancelled' && t.cancellationReason ? `
            <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 text-xs space-y-1">
              <p class="text-[10px] font-extrabold uppercase text-rose-700">Cancellation Reason</p>
              <p class="font-semibold text-rose-950">${esc(t.cancellationReason)}</p>
              ${t.cancellationCustomerNote ? `<p class="text-[11px] text-rose-700">Customer Note: ${esc(t.cancellationCustomerNote)}</p>` : ''}
            </div>
          ` : ''}
        </section>

        <!-- Action Buttons (100% Admin-Parity Complete / Reschedule / Cancel) -->
        ${canAct ? `
          <section class="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm space-y-3">
            <p class="text-xs font-extrabold text-brandNavy">Task Actions</p>
            <button type="button" id="vt-complete-btn" class="vendor-card-tap w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/20">
              ✓ Complete Task &amp; Generate Invoice
            </button>
            <div class="grid grid-cols-2 gap-2.5">
              <button type="button" id="vt-reschedule-btn" class="vendor-card-tap py-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-800 font-extrabold text-xs">
                📅 Reschedule
              </button>
              <button type="button" id="vt-cancel-btn" class="vendor-card-tap py-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-700 font-extrabold text-xs">
                ✕ Cancel Task
              </button>
            </div>
          </section>
        ` : ''}

        <!-- Completed Task Billing, Warranty & 50% Earning Summary -->
        ${t.status === 'Completed' ? `
          <section class="bg-white rounded-3xl p-5 border border-emerald-200 shadow-sm space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm font-extrabold text-brandNavy font-heading">Completed Billing &amp; Earning</h3>
              ${t.invoiceNumber ? `<span class="text-[11px] font-mono font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 rounded-lg">${esc(t.invoiceNumber)}</span>` : ''}
            </div>

            ${t.resolutionNote ? `
              <div class="bg-slate-50 rounded-2xl p-3 text-xs">
                <span class="text-[10px] font-extrabold uppercase text-slate-400 block">Work Performed</span>
                <p class="font-semibold text-slate-800 mt-0.5">${esc(t.resolutionNote)}</p>
              </div>
            ` : ''}

            ${items.length ? `
              <div class="border border-slate-200 rounded-2xl overflow-hidden text-xs">
                <div class="bg-slate-50 px-3 py-2 font-extrabold text-slate-600 border-b border-slate-200">Spare Parts &amp; Warranty</div>
                <div class="divide-y divide-slate-100">
                  ${items.map(it => `
                    <div class="px-3 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p class="font-bold text-brandNavy">${esc(it.partName)} × ${Number(it.quantity || 1)}</p>
                        <p class="text-[11px] text-slate-500">Warranty: ${esc(it.warrantyLabel || 'No Warranty')}${it.warrantyExpiry ? ' (till ' + esc(it.warrantyExpiry) + ')' : ''}</p>
                      </div>
                      <span class="font-extrabold text-brandNavy">${inrExact(it.lineTotal)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <div class="bg-brandNavy text-white rounded-2xl p-4 space-y-2 text-xs">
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

  function bindLoginEvents() {
    const toggleBtn = document.getElementById('vl-toggle-pw');
    const pwInput = document.getElementById('vl-password');
    if (toggleBtn && pwInput) {
      toggleBtn.addEventListener('click', () => {
        pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
      });
    }
    const form = document.getElementById('vendor-login-form');
    if (form) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const loginId = document.getElementById('vl-login-id').value.trim();
        const password = document.getElementById('vl-password').value;
        const btn = document.getElementById('vl-submit-btn');
        if (!loginId || !password) return;
        btn.disabled = true;
        btn.textContent = 'Signing in...';
        state.errorMessage = '';
        try {
          const data = await apiRequest('/api/vendor', {
            method: 'POST',
            body: { action: 'login', loginId, password }
          });
          state.engineer = data.engineer;
          persistSession(data.token, loginId, data.engineer && data.engineer.name);
          await loadHomeNewTasks(false);
          showToast(`Welcome, ${(data.engineer && data.engineer.name) || 'Engineer'}!`, 'success');
        } catch (err) {
          state.errorMessage = err.message || 'Sign in failed.';
          render();
        }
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
  }

  function bindHomeEvents() {
    const earnCard = document.getElementById('vd-earnings-card');
    if (earnCard) earnCard.addEventListener('click', openEarningsTab);
  }

  function bindRingingBannerEvents() {
    const bannerOpen = document.getElementById('vr-banner-open');
    if (bannerOpen) {
      bannerOpen.addEventListener('click', () => {
        silenceAllRinging(true);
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
            customerName: 'Fixfly Ring Test',
            deviceSummary: 'Incoming Task Alert Preview',
            issueSummary: 'Tap Silence Ring to stop. Live assignment ringing is ready!'
          }, 12000);
        }
      });
    }

    const logoutBtn = document.getElementById('vp-logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);
  }

  function bindTaskDetailEvents() {
    const t = state.selectedTask;
    if (!t) return;
    const compBtn = document.getElementById('vt-complete-btn');
    if (compBtn) compBtn.addEventListener('click', () => openCompleteModal(t));
    const reschedBtn = document.getElementById('vt-reschedule-btn');
    if (reschedBtn) reschedBtn.addEventListener('click', () => openRescheduleModal(t));
    const cancelBtn = document.getElementById('vt-cancel-btn');
    if (cancelBtn) cancelBtn.addEventListener('click', () => openCancelModal(t));
  }

  function navigateBack() {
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

  // ==================== ANDROID NATIVE WEBVIEW CALLBACKS ====================
  window.FixflyVendor = {
    handleBack() {
      return navigateBack() ? 'handled' : 'root';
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
      silenceAllRinging(true);
      if (taskId) {
        loadHomeNewTasks(true);
        openTaskDetail(String(taskId));
      } else if (openNewTasks) {
        loadHomeNewTasks(false);
      }
    }
  };

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', () => {
    ['pointerdown', 'touchstart', 'click'].forEach(evt => {
      document.addEventListener(evt, unlockWebAudio, { passive: true });
    });

    const closeBtn = document.getElementById('vendor-modal-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    const modalRoot = document.getElementById('vendor-modal-root');
    if (modalRoot) {
      modalRoot.addEventListener('click', (e) => {
        if (e.target === modalRoot) closeModal();
      });
    }

    readSavedStorage();
    if (state.token) {
      loadHomeNewTasks(false);
    } else {
      state.view = 'login';
      render();
    }
  });
})();
