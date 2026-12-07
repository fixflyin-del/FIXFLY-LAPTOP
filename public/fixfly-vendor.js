/* ==========================================================================
   FIXFLY VENDOR — LIVE WEB PORTAL (Loaded inside Fixfly Vendor Android WebView)
   100% Admin-Parity Complete / Reschedule / Cancel Task System + 50% Earnings
   Strict Server-Enforced Data Isolation (Zero Customer Phone/Email/WhatsApp)
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_TOKEN_KEY = 'fixfly_vendor_token';
  const STORAGE_LOGIN_ID_KEY = 'fixfly_vendor_login_id';

  const WARRANTY_OPTIONS = [
    { code: 'none', label: 'No Warranty' },
    { code: '30_days', label: '30 Days' },
    { code: '90_days', label: '90 Days' },
    { code: '180_days', label: '180 Days' },
    { code: '1_year', label: '1 Year' },
    { code: '5_years', label: '5 Years' }
  ];

  const BUCKET_META = {
    new: {
      key: 'new',
      title: 'New Tasks',
      subtitle: 'Assigned & active visits',
      accentBg: 'bg-blue-50',
      accentBorder: 'border-blue-200',
      accentText: 'text-brandBlue',
      badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
      icon: '📋'
    },
    completed: {
      key: 'completed',
      title: 'Completed Tasks',
      subtitle: 'Billed & 50% earned',
      accentBg: 'bg-emerald-50',
      accentBorder: 'border-emerald-200',
      accentText: 'text-emerald-700',
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      icon: '✅'
    },
    rescheduled: {
      key: 'rescheduled',
      title: 'Rescheduled Tasks',
      subtitle: 'Updated visit schedule',
      accentBg: 'bg-amber-50',
      accentBorder: 'border-amber-200',
      accentText: 'text-amber-700',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
      icon: '📅'
    },
    cancelled: {
      key: 'cancelled',
      title: 'Cancelled Tasks',
      subtitle: 'Closed without visit',
      accentBg: 'bg-rose-50',
      accentBorder: 'border-rose-200',
      accentText: 'text-rose-700',
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
      icon: '✕'
    }
  };

  const state = {
    token: '',
    lastLoginId: '',
    engineer: null,
    view: 'loading', // loading | login | dashboard | earnings | tasks | taskDetail
    activeBucket: 'new',
    selectedTaskId: '',
    dashboard: {
      earningsSummary: { totalBillingAmount: 0, totalEngineerEarning: 0, completedTasksCount: 0, earningPercent: 50 },
      taskCounts: { newTasks: 0, completedTasks: 0, rescheduledTasks: 0, cancelledTasks: 0 }
    },
    earningsReport: null,
    tasks: [],
    selectedTask: null,
    isLoading: false,
    errorMessage: '',
    nativeRing: {
      isRinging: false,
      alert: null
    },
    modalOpen: false
  };

  function getNativeBridge() {
    return typeof window !== 'undefined' && window.FixflyVendorNative ? window.FixflyVendorNative : null;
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
  async function loadDashboard(silent = false) {
    if (!silent) {
      state.isLoading = true;
      state.errorMessage = '';
      render();
    }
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
      state.isLoading = false;
      state.errorMessage = '';
      if (state.view === 'loading' || state.view === 'login') {
        state.view = 'dashboard';
      }
      render();
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) {
        handleUnauthorized();
        return;
      }
      state.errorMessage = err.message || 'Could not load dashboard.';
      if (state.view === 'loading') state.view = 'dashboard';
      render();
    }
  }

  async function openEarnings() {
    state.view = 'earnings';
    state.isLoading = true;
    state.errorMessage = '';
    render();
    try {
      const data = await apiRequest('/api/vendor?view=earnings');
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

  async function openBucket(bucketKey) {
    state.activeBucket = BUCKET_META[bucketKey] ? bucketKey : 'new';
    state.view = 'tasks';
    state.isLoading = true;
    state.errorMessage = '';
    render();
    try {
      const data = await apiRequest(`/api/vendor?view=tasks&bucket=${encodeURIComponent(state.activeBucket)}`);
      state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
      state.isLoading = false;
      render();
    } catch (err) {
      state.isLoading = false;
      if (err.status === 401) return handleUnauthorized();
      state.errorMessage = err.message || 'Failed to load tasks.';
      render();
    }
  }

  async function openTaskDetail(bookingId) {
    if (!bookingId) return;
    state.selectedTaskId = bookingId;
    state.view = 'taskDetail';
    const cached = state.tasks.find(t => t.id === bookingId);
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

  async function logout() {
    try {
      await apiRequest('/api/vendor', { method: 'POST', body: { action: 'logout' } });
    } catch (_) {}
    state.engineer = null;
    state.tasks = [];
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
          <span class="px-2.5 py-1 rounded-full bg-white border border-blue-200 text-brandBlue font-extrabold text-[10px] shrink-0">Admin-Parity Invoice</span>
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
          loadDashboard(true),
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
          loadDashboard(true),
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
          loadDashboard(true),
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

  function renderHeader(title, subtitle, showBack = false) {
    return `
      <header class="sticky top-0 z-40 bg-brandNavy text-white shadow-md safe-top">
        <div class="max-w-2xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            ${showBack ? `
              <button type="button" id="vh-back-btn" class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-lg font-bold shrink-0" aria-label="Go back">←</button>
            ` : `
              <div class="bg-white rounded-xl px-2.5 py-1.5 shrink-0">
                <img src="/fixfly-logo-transparent.png" onerror="this.onerror=null;this.src='/fixfly-logo.png';" alt="Fixfly" class="h-6 w-auto object-contain">
              </div>
            `}
            <div class="min-w-0">
              <h1 class="text-base font-extrabold font-heading truncate">${esc(title)}</h1>
              ${subtitle ? `<p class="text-[11px] text-sky-200 font-medium truncate">${esc(subtitle)}</p>` : ''}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" id="vh-refresh-btn" class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-sm font-bold" aria-label="Refresh">↻</button>
            ${!showBack ? `
              <button type="button" id="vh-logout-btn" class="px-3 h-10 rounded-xl bg-white/10 hover:bg-rose-500/80 text-xs font-bold">Logout</button>
            ` : ''}
          </div>
        </div>
      </header>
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

  function renderDashboardView() {
    const eng = state.engineer || {};
    const sum = state.dashboard.earningsSummary || {};
    const counts = state.dashboard.taskCounts || {};
    const native = getNativeBridge();
    let monitorActive = false;
    if (native) {
      try { monitorActive = Boolean(native.isBackgroundMonitorActive()); } catch (_) {}
    }

    const buckets = [
      { key: 'new', count: Number(counts.newTasks || 0) },
      { key: 'completed', count: Number(counts.completedTasks || 0) },
      { key: 'rescheduled', count: Number(counts.rescheduledTasks || 0) },
      { key: 'cancelled', count: Number(counts.cancelledTasks || 0) }
    ];

    return `
      ${renderHeader('Fixfly Vendor', [eng.name, eng.city].filter(Boolean).join(' • ') || 'Service Engineer', false)}
      <main class="max-w-2xl w-full mx-auto px-4 py-5 space-y-4 safe-bottom flex-1">
        ${renderRingingBanner()}

        ${state.errorMessage ? `
          <div class="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold rounded-2xl p-3.5">
            ${esc(state.errorMessage)}
          </div>
        ` : ''}

        <!-- Prominent TOTAL EARNING Hero Card -->
        <button type="button" id="vd-earnings-card" class="vendor-card-tap w-full text-left bg-gradient-to-br from-brandNavy via-[#0F3159] to-brandBlue text-white rounded-3xl p-5 shadow-xl border border-white/10">
          <div class="flex items-start justify-between gap-3">
            <div>
              <span class="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest bg-white/15 px-2.5 py-1 rounded-full text-sky-100">
                💰 TOTAL EARNING (50% SHARE)
              </span>
              <div class="text-3xl sm:text-4xl font-extrabold font-heading mt-3 tracking-tight">${inrExact(sum.totalEngineerEarning || 0)}</div>
              <p class="text-xs text-sky-100/90 mt-1">
                ${Number(sum.completedTasksCount || 0)} Completed Tasks • Total Billing ${inrExact(sum.totalBillingAmount || 0)}
              </p>
            </div>
            <span class="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center text-lg font-bold shrink-0">→</span>
          </div>
          <div class="mt-4 pt-3 border-t border-white/15 flex items-center justify-between text-[11px] text-sky-100 font-semibold">
            <span>Tap for full task-wise earnings ledger</span>
            <span class="font-extrabold text-emerald-300">Verified 50%</span>
          </div>
        </button>

        <!-- 2x2 Task Bucket Grid -->
        <div class="grid grid-cols-2 gap-3">
          ${buckets.map(item => {
            const meta = BUCKET_META[item.key];
            return `
              <button type="button" data-bucket="${meta.key}" class="vd-bucket-btn vendor-card-tap text-left bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm hover:border-brandBlue/50 flex flex-col justify-between min-h-[128px]">
                <div class="flex items-center justify-between gap-2">
                  <span class="w-10 h-10 rounded-2xl ${meta.accentBg} border ${meta.accentBorder} flex items-center justify-center text-lg">${meta.icon}</span>
                  <span class="text-2xl font-extrabold font-heading ${meta.accentText}">${item.count}</span>
                </div>
                <div class="mt-3">
                  <p class="text-sm font-extrabold text-brandNavy">${meta.title}</p>
                  <p class="text-[11px] text-slate-500 mt-0.5">${meta.subtitle}</p>
                </div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Background Ring Status Strip -->
        <div class="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full ${monitorActive ? 'bg-emerald-500' : 'bg-brandBlue'}"></span>
              <p class="text-xs font-extrabold text-brandNavy">Background Task Ring ${monitorActive ? 'Active' : 'Ready'}</p>
            </div>
            <p class="text-[11px] text-slate-500 mt-0.5">Phone rings automatically when Admin assigns you a new task.</p>
          </div>
          ${native ? `
            <button type="button" id="vd-test-ring-btn" class="px-3.5 py-2.5 rounded-xl bg-blue-50 border border-blue-200 text-brandBlue font-extrabold text-xs shrink-0">
              ${state.nativeRing.isRinging ? 'Silence' : '🔔 Test Ring'}
            </button>
          ` : ''}
        </div>
      </main>
    `;
  }

  function renderEarningsView() {
    const rep = state.earningsReport || {
      totalBillingAmount: 0,
      totalEngineerEarning: 0,
      completedTasksCount: 0,
      earningPercent: 50,
      items: []
    };
    const items = Array.isArray(rep.items) ? rep.items : [];

    return `
      ${renderHeader('Total Earning Details', 'Verified 50% Engineer Share Ledger', true)}
      <main class="max-w-2xl w-full mx-auto px-4 py-5 space-y-4 safe-bottom flex-1">
        <div class="bg-gradient-to-br from-brandNavy to-brandBlue text-white rounded-3xl p-5 shadow-lg">
          <p class="text-[10px] font-extrabold uppercase tracking-widest text-sky-200">Total Verified Engineer Earning</p>
          <p class="text-3xl font-extrabold font-heading mt-1">${inrExact(rep.totalEngineerEarning || 0)}</p>
          <div class="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-white/15 text-center">
            <div>
              <p class="text-[10px] text-sky-200">Total Billing</p>
              <p class="text-sm font-extrabold">${inrExact(rep.totalBillingAmount || 0)}</p>
            </div>
            <div>
              <p class="text-[10px] text-sky-200">Completed</p>
              <p class="text-sm font-extrabold">${Number(rep.completedTasksCount || 0)}</p>
            </div>
            <div>
              <p class="text-[10px] text-sky-200">Share</p>
              <p class="text-sm font-extrabold text-emerald-300">${Number(rep.earningPercent || 50)}%</p>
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
    `;
  }

  function renderTaskListView() {
    const meta = BUCKET_META[state.activeBucket] || BUCKET_META.new;
    return `
      ${renderHeader(meta.title, `${state.tasks.length} task${state.tasks.length === 1 ? '' : 's'}`, true)}
      <main class="max-w-2xl w-full mx-auto px-4 py-4 space-y-3 safe-bottom flex-1">
        <!-- Quick Bucket Switcher Pills -->
        <div class="flex gap-2 overflow-x-auto pb-1">
          ${Object.values(BUCKET_META).map(b => `
            <button type="button" data-bucket="${b.key}" class="vd-bucket-btn px-3.5 py-2 rounded-full text-xs font-extrabold whitespace-nowrap border transition ${
              b.key === state.activeBucket
                ? 'bg-brandNavy text-white border-brandNavy'
                : 'bg-white text-slate-600 border-slate-200'
            }">${b.icon} ${b.title.replace(' Tasks', '')}</button>
          `).join('')}
        </div>

        ${state.isLoading ? `
          <div class="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500">Loading tasks...</div>
        ` : state.tasks.length === 0 ? `
          <div class="bg-white rounded-3xl p-8 text-center space-y-2 border border-slate-200">
            <p class="text-2xl">${meta.icon}</p>
            <p class="text-sm font-extrabold text-brandNavy">No ${meta.title}</p>
            <p class="text-xs text-slate-500">Tasks assigned to you in this category will appear here.</p>
          </div>
        ` : state.tasks.map(t => `
          <button type="button" data-open-task="${esc(t.id)}" class="vt-open-btn vendor-card-tap w-full text-left bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono font-extrabold text-brandBlue bg-blue-50 px-2.5 py-0.5 rounded-lg">${esc(t.bookingCode)}</span>
              ${statusBadgeHtml(t.status)}
            </div>
            <div>
              <h3 class="text-base font-extrabold text-brandNavy">${esc(t.customerName)}</h3>
              <p class="text-xs font-semibold text-slate-600 mt-0.5">💻 ${esc(t.deviceSummary || t.deviceCategory)} • ${esc(t.serviceType)}</p>
              <p class="text-xs text-slate-500 mt-1 line-clamp-2">${esc(t.issueDescription)}</p>
            </div>
            ${t.customerAddress ? `
              <p class="text-[11px] text-slate-500 bg-slate-50 rounded-xl px-3 py-2">📍 ${esc(t.customerAddress)}</p>
            ` : ''}
            <div class="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100">
              <span>🗓 ${esc(t.visitDateLabel || 'Earliest')}${t.visitTime ? ' • ' + esc(t.visitTime) : ''}</span>
              ${t.status === 'Completed'
                ? `<span class="font-extrabold text-emerald-700">Earned ${inrExact(t.engineerEarning || 0)}</span>`
                : `<span class="font-bold text-brandBlue">Open →</span>`}
            </div>
          </button>
        `).join('')}
      </main>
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

        <!-- Action Buttons (Same Task Closing / Reschedule / Cancel System as Admin) -->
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

    if (state.view === 'dashboard') {
      root.innerHTML = renderDashboardView();
      bindHeaderEvents();
      bindDashboardEvents();
      return;
    }

    if (state.view === 'earnings') {
      root.innerHTML = renderEarningsView();
      bindHeaderEvents();
      bindTaskOpenButtons();
      return;
    }

    if (state.view === 'tasks') {
      root.innerHTML = renderTaskListView();
      bindHeaderEvents();
      bindBucketButtons();
      bindTaskOpenButtons();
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
          state.view = 'dashboard';
          await loadDashboard(false);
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
      refreshBtn.addEventListener('click', () => {
        if (state.view === 'dashboard') loadDashboard(false);
        else if (state.view === 'earnings') openEarnings();
        else if (state.view === 'tasks') openBucket(state.activeBucket);
        else if (state.view === 'taskDetail') openTaskDetail(state.selectedTaskId);
      });
    }
    const logoutBtn = document.getElementById('vh-logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', logout);
    }
  }

  function bindBucketButtons() {
    document.querySelectorAll('.vd-bucket-btn').forEach(btn => {
      btn.addEventListener('click', () => openBucket(btn.getAttribute('data-bucket')));
    });
  }

  function bindTaskOpenButtons() {
    document.querySelectorAll('.vt-open-btn').forEach(btn => {
      btn.addEventListener('click', () => openTaskDetail(btn.getAttribute('data-open-task')));
    });
  }

  function bindDashboardEvents() {
    const earnCard = document.getElementById('vd-earnings-card');
    if (earnCard) earnCard.addEventListener('click', openEarnings);

    bindBucketButtons();

    const testRingBtn = document.getElementById('vd-test-ring-btn');
    if (testRingBtn) {
      testRingBtn.addEventListener('click', () => {
        const native = getNativeBridge();
        if (!native) return;
        try {
          if (state.nativeRing.isRinging) native.silenceRing();
          else native.testRing();
        } catch (_) {}
      });
    }

    const bannerOpen = document.getElementById('vr-banner-open');
    if (bannerOpen) {
      bannerOpen.addEventListener('click', () => {
        const native = getNativeBridge();
        try { if (native) native.silenceRing(); } catch (_) {}
        const taskId = bannerOpen.getAttribute('data-task-id');
        state.nativeRing = { isRinging: false, alert: null };
        if (taskId) openTaskDetail(taskId);
        else openBucket('new');
      });
    }

    const bannerSilence = document.getElementById('vr-banner-silence');
    if (bannerSilence) {
      bannerSilence.addEventListener('click', () => {
        const native = getNativeBridge();
        try { if (native) native.silenceRing(); } catch (_) {}
        state.nativeRing = { isRinging: false, alert: null };
        render();
      });
    }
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
      openBucket(state.activeBucket);
      return true;
    }
    if (state.view === 'tasks' || state.view === 'earnings') {
      state.view = 'dashboard';
      loadDashboard(true);
      render();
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
      state.nativeRing = {
        isRinging: Boolean(isRinging),
        alert: parsed
      };
      if (state.view === 'dashboard') {
        render();
        if (parsed && parsed.latestTaskId) loadDashboard(true);
      }
    },
    onNativeTaskAlert(taskId, openNewTasks) {
      if (!state.token) return;
      loadDashboard(true);
      if (taskId) {
        openTaskDetail(String(taskId));
      } else if (openNewTasks) {
        openBucket('new');
      }
    }
  };

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', () => {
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
      loadDashboard(false);
    } else {
      state.view = 'login';
      render();
    }
  });
})();
