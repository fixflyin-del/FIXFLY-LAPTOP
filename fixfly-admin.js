/* Fixfly Master Operational Admin Console (13 Tabs + Website CMS Toggle) */
(function () {
  'use strict';

  const ADMIN_TOKEN_KEY = 'fixfly_admin_token';

  const TABS = [
    { id: 'overview', label: '1. Overview' },
    { id: 'open', label: '2. Open Bookings' },
    { id: 'rescheduled', label: '3. Rescheduled' },
    { id: 'completed', label: '4. Completed' },
    { id: 'cancelled', label: '5. Cancelled' },
    { id: 'customers', label: '6. Customers' },
    { id: 'payments', label: '7. Payments' },
    { id: 'invoices', label: '8. Invoices' },
    { id: 'services', label: '9. Services' },
    { id: 'engineers', label: '10. Engineers' },
    { id: 'amc', label: '11. AMC' },
    { id: 'reports', label: '12. Reports & Warranty' },
    { id: 'settings', label: '13. Settings' },
    { id: 'cms', label: 'Website CMS' }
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
    activeTab: 'overview',
    bookings: [],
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
    reports: null,
    settings: null,
    readiness: null,
    searchQuery: '',
    reportFilters: { dateFrom: '', dateTo: '', status: '' },
    modalBooking: null,
    modalInvoice: null,
    modalClaim: null,
    completeSpares: [],
    completeIdemKey: null,
    completeSubmitting: false,
    rescheduleImages: []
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

  function getHeaders(extra) {
    const h = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    try {
      const tok = sessionStorage.getItem(ADMIN_TOKEN_KEY);
      if (tok) h['Authorization'] = 'Bearer ' + tok;
    } catch (e) {}
    return h;
  }

  async function apiFetch(url, options) {
    const opts = Object.assign({ credentials: 'include' }, options || {});
    opts.headers = getHeaders(opts.headers);
    const resp = await fetch(url, opts);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401 && url !== '/api/auth?scope=admin') {
        STATE.admin = null;
        renderAuthState();
      }
      throw new Error(data.error || ('Request failed (' + resp.status + ')'));
    }
    return data;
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
      el.className = 'fixed bottom-5 right-5 z-[90] max-w-sm px-4 py-3 rounded-2xl shadow-xl text-xs font-bold border transition';
      document.body.appendChild(el);
    }
    el.className = 'fixed bottom-5 right-5 z-[90] max-w-sm px-4 py-3 rounded-2xl shadow-xl text-xs font-bold border transition ' +
      (isError ? 'bg-rose-600 text-white border-rose-700' : 'bg-brandNavy text-white border-slate-700');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 4200);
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

  // ==================== AUTH GATE ====================
  async function checkAuth() {
    try {
      const res = await apiFetch('/api/auth?scope=admin');
      STATE.setupStatus = res.setupStatus || {};
      STATE.admin = res.authenticated ? res.admin : null;
    } catch (e) {
      STATE.admin = null;
      STATE.setupStatus = { requiresFirstRunClaim: false };
    }
    renderAuthState();
    if (STATE.admin) {
      await switchOpsTab(STATE.activeTab || 'overview');
    }
  }

  function renderAuthState() {
    const gate = document.getElementById('admin-auth-gate');
    const ops = document.getElementById('fixfly-ops-admin');
    const cms = document.getElementById('legacy-cms-container');
    const signOutBtn = document.getElementById('admin-header-signout');
    const userBadge = document.getElementById('admin-header-user');

    if (!STATE.admin) {
      if (ops) ops.classList.add('hidden');
      if (cms) cms.classList.add('hidden');
      if (signOutBtn) signOutBtn.classList.add('hidden');
      if (userBadge) userBadge.classList.add('hidden');
      if (gate) {
        gate.classList.remove('hidden');
        const isFirstRun = Boolean(STATE.setupStatus && STATE.setupStatus.requiresFirstRunClaim);
        gate.innerHTML = `
          <div class="max-w-md mx-auto my-12 bg-white rounded-3xl p-7 sm:p-8 shadow-lg border border-slate-200 space-y-5">
            <div class="space-y-1">
              <span class="text-[11px] font-bold uppercase tracking-wider text-brandBlue bg-blue-50 px-3 py-1 rounded-full border border-blue-200">
                ${isFirstRun ? 'First-Run Security Setup' : 'Authorized Personnel Only'}
              </span>
              <h1 class="text-2xl font-extrabold text-brandNavy font-heading mt-2">
                ${isFirstRun ? 'Create Master Admin Account' : 'Fixfly Admin Sign In'}
              </h1>
              <p class="text-xs text-slate-500">
                ${isFirstRun
                  ? 'No admin credentials are configured yet. Create your master owner account to unlock the 13-tab operational dashboard and Website CMS.'
                  : 'Sign in with your authorized Fixfly Admin credentials to manage bookings, standard invoices, warranty claims, and Website CMS.'}
              </p>
            </div>
            <form id="admin-auth-form" onsubmit="FixflyAdmin.handleAuthSubmit(event, ${isFirstRun ? 'true' : 'false'})" class="space-y-3.5">
              ${isFirstRun ? `
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Owner / Admin Name *</label>
                  <input type="text" id="auth-name" required placeholder="Fixfly Owner" class="w-full text-sm bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5">
                </div>` : ''}
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Admin Email *</label>
                <input type="email" id="auth-email" required placeholder="admin@fixfly.in" class="w-full text-sm bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5">
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Password ${isFirstRun ? '(Min 8 characters) *' : '*'}</label>
                <input type="password" id="auth-password" required minlength="${isFirstRun ? '8' : '4'}" placeholder="••••••••" class="w-full text-sm bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5">
              </div>
              <div id="admin-auth-error" class="hidden p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold"></div>
              <button type="submit" id="admin-auth-submit" class="w-full bg-brandNavy hover:bg-slate-800 text-white font-bold text-sm py-3 rounded-xl shadow transition">
                ${isFirstRun ? 'Claim Master Admin Access' : 'Sign In to Admin Console'}
              </button>
            </form>
          </div>`;
      }
      return;
    }

    if (gate) gate.classList.add('hidden');
    if (ops) ops.classList.remove('hidden');
    if (signOutBtn) signOutBtn.classList.remove('hidden');
    if (userBadge) {
      userBadge.textContent = STATE.admin.email || STATE.admin.name || 'Admin';
      userBadge.classList.remove('hidden');
    }
    renderTabNav();
  }

  async function handleAuthSubmit(event, isFirstRun) {
    event.preventDefault();
    const errEl = document.getElementById('admin-auth-error');
    const btn = document.getElementById('admin-auth-submit');
    if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }

    const email = (document.getElementById('auth-email') || {}).value || '';
    const password = (document.getElementById('auth-password') || {}).value || '';
    const name = (document.getElementById('auth-name') || {}).value || 'Fixfly Admin';

    if (btn) { btn.disabled = true; btn.textContent = 'Verifying...'; }
    try {
      const res = await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({
          action: isFirstRun ? 'admin_claim' : 'admin_login',
          name,
          email,
          password
        })
      });
      if (res.token) {
        try { sessionStorage.setItem(ADMIN_TOKEN_KEY, res.token); } catch (e) {}
      }
      STATE.admin = res.admin;
      renderAuthState();
      await switchOpsTab('overview');
    } catch (e) {
      if (errEl) {
        errEl.textContent = e.message || 'Authentication failed.';
        errEl.classList.remove('hidden');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = isFirstRun ? 'Claim Master Admin Access' : 'Sign In to Admin Console'; }
    }
  }

  async function logout() {
    try {
      await apiFetch('/api/auth', { method: 'POST', body: JSON.stringify({ action: 'logout', scope: 'admin' }) });
    } catch (e) {}
    try { sessionStorage.removeItem(ADMIN_TOKEN_KEY); } catch (e) {}
    STATE.admin = null;
    renderAuthState();
  }

  // ==================== TAB NAVIGATION ====================
  function renderTabNav() {
    const nav = document.getElementById('ops-admin-tabs');
    if (!nav) return;
    nav.innerHTML = TABS.map(t => {
      const active = STATE.activeTab === t.id;
      const cls = active
        ? 'bg-brandBlue text-white shadow-sm border-brandBlue'
        : (t.id === 'cms'
            ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50');
      return `<button type="button" onclick="FixflyAdmin.switchOpsTab('${t.id}')" class="px-3.5 py-2 rounded-xl text-xs font-bold border transition whitespace-nowrap ${cls}">${esc(t.label)}</button>`;
    }).join('');
  }

  async function switchOpsTab(tabId) {
    STATE.activeTab = tabId;
    renderTabNav();

    const content = document.getElementById('ops-admin-content');
    const cms = document.getElementById('legacy-cms-container');
    if (tabId === 'cms') {
      if (content) content.classList.add('hidden');
      if (cms) cms.classList.remove('hidden');
      return;
    }

    if (cms) cms.classList.add('hidden');
    if (content) {
      content.classList.remove('hidden');
      content.innerHTML = `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500 font-semibold">Loading ${esc(tabId)}...</div>`;
    }

    try {
      if (tabId === 'overview') {
        STATE.overview = await apiFetch('/api/admin?view=overview');
        renderOverview();
      } else if (['open', 'rescheduled', 'completed', 'cancelled'].includes(tabId)) {
        const [bRes, eRes] = await Promise.all([
          apiFetch('/api/bookings?status=' + encodeURIComponent(tabId) + (STATE.searchQuery ? '&q=' + encodeURIComponent(STATE.searchQuery) : '')),
          apiFetch('/api/admin?view=engineers')
        ]);
        STATE.bookings = bRes.bookings || [];
        STATE.engineers = eRes.engineers || [];
        renderBookingsTab(tabId);
      } else if (tabId === 'customers') {
        const res = await apiFetch('/api/admin?view=customers' + (STATE.searchQuery ? '&q=' + encodeURIComponent(STATE.searchQuery) : ''));
        STATE.customers = res.customers || [];
        renderCustomersTab();
      } else if (tabId === 'payments') {
        const res = await apiFetch('/api/admin?view=payments');
        STATE.payments = res.payments || [];
        STATE.outstandingInvoices = res.outstandingInvoices || [];
        renderPaymentsTab();
      } else if (tabId === 'invoices') {
        const res = await apiFetch('/api/invoices');
        STATE.invoices = res.invoices || [];
        renderInvoicesTab();
      } else if (tabId === 'services') {
        const res = await apiFetch('/api/admin?view=services');
        STATE.services = res.services || [];
        renderServicesTab();
      } else if (tabId === 'engineers') {
        const res = await apiFetch('/api/admin?view=engineers');
        STATE.engineers = res.engineers || [];
        renderEngineersTab();
      } else if (tabId === 'amc') {
        const res = await apiFetch('/api/admin?view=amc');
        STATE.amcEnquiries = res.enquiries || [];
        renderAmcTab();
      } else if (tabId === 'reports') {
        const qs = new URLSearchParams({ view: 'reports' });
        if (STATE.reportFilters.dateFrom) qs.set('dateFrom', STATE.reportFilters.dateFrom);
        if (STATE.reportFilters.dateTo) qs.set('dateTo', STATE.reportFilters.dateTo);
        if (STATE.reportFilters.status) qs.set('status', STATE.reportFilters.status);
        const [rRes, wRes, nRes] = await Promise.all([
          apiFetch('/api/admin?' + qs.toString()),
          apiFetch('/api/warranty'),
          apiFetch('/api/admin?view=notifications')
        ]);
        STATE.reports = rRes;
        STATE.warrantyClaims = wRes.claims || [];
        STATE.notificationLogs = nRes.logs || [];
        STATE.whatsappMessages = nRes.whatsappMessages || [];
        renderReportsAndWarrantyTab();
      } else if (tabId === 'settings') {
        const res = await apiFetch('/api/admin?view=settings');
        STATE.settings = res.settings || {};
        STATE.readiness = res.readiness || {};
        renderSettingsTab();
      }
    } catch (err) {
      if (content) {
        content.innerHTML = `<div class="bg-rose-50 border border-rose-200 rounded-3xl p-6 text-sm text-rose-700 font-semibold">${esc(err.message)}</div>`;
      }
    }
  }

  // ==================== 1. OVERVIEW TAB ====================
  function renderOverview() {
    const el = document.getElementById('ops-admin-content');
    const ov = STATE.overview || {};
    const k = ov.kpis || {};
    const r = ov.readiness || {};

    const kpiCard = (label, value, tone) => `
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs">
        <div class="text-[11px] font-bold uppercase tracking-wider text-slate-500">${esc(label)}</div>
        <div class="text-2xl font-extrabold font-heading mt-1 ${tone || 'text-brandNavy'}">${esc(value)}</div>
      </div>`;

    el.innerHTML = `
      <div class="space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading">Operational Overview</h2>
            <p class="text-xs text-slate-500">Live figures in INR (₹), Asia/Kolkata time. Cancelled bookings are strictly excluded from revenue.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" onclick="FixflyAdmin.openCreateBookingModal()" class="px-4 py-2.5 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white text-xs font-bold shadow">+ Create Manual Booking</button>
            <button type="button" onclick="FixflyAdmin.switchOpsTab('overview')" class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold">↻ Refresh</button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          ${kpiCard('Open Bookings', k.openBookings || 0, 'text-brandBlue')}
          ${kpiCard("Today's Bookings", k.todayBookings || 0, 'text-indigo-700')}
          ${kpiCard('Rescheduled', k.rescheduledBookings || 0, 'text-amber-700')}
          ${kpiCard('Completed', k.completedBookings || 0, 'text-emerald-700')}
          ${kpiCard('Cancelled', k.cancelledBookings || 0, 'text-rose-700')}
          ${kpiCard('Customers', k.customerCount || 0, 'text-brandNavy')}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          ${kpiCard('Total Billed (Completed)', formatInr(k.totalBilled || 0), 'text-brandNavy')}
          ${kpiCard('Amount Received', formatInr(k.amountReceived || 0), 'text-emerald-700')}
          ${kpiCard('Pending Balance', formatInr(k.pendingBalance || 0), Number(k.pendingBalance || 0) > 0 ? 'text-rose-600' : 'text-slate-700')}
          ${kpiCard('Open Warranty Claims', k.openWarrantyClaims || 0, 'text-amber-700')}
        </div>

        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-extrabold text-brandNavy">Server Integration Readiness (Vercel Env Vars)</h3>
            <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Standard Service Billing Active</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            ${['firebaseAdmin', 'firebaseStorage', 'email', 'whatsapp'].map(key => {
              const item = r[key] || { status: 'pending_config' };
              const names = { firebaseAdmin: 'Firebase Firestore', firebaseStorage: 'Firebase Storage', email: 'Email (info@fixfly.in)', whatsapp: 'WhatsApp Cloud API' };
              return `
                <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <div class="font-bold text-brandNavy">${names[key]}</div>
                    <div class="text-[11px] text-slate-500">${esc(item.provider || item.mode || '')}</div>
                  </div>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(item.status)}">${esc(item.status)}</span>
                </div>`;
            }).join('')}
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-extrabold text-brandNavy">Recent Bookings</h3>
              <button type="button" onclick="FixflyAdmin.switchOpsTab('open')" class="text-xs font-bold text-brandBlue hover:underline">View Open →</button>
            </div>
            ${(ov.recentBookings || []).length === 0
              ? '<div class="text-xs text-slate-500 py-4">No bookings yet.</div>'
              : `<div class="space-y-2">${ov.recentBookings.map(b => `
                  <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div class="font-bold text-brandNavy">${esc(b.bookingCode)} — ${esc(b.customerName)}</div>
                      <div class="text-slate-500">${esc(b.deviceCategory)} • ${esc(b.issueSummary).slice(0, 60)}</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(b.status)}">${esc(b.status)}</span>
                  </div>`).join('')}</div>`}
          </div>

          <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-extrabold text-brandNavy">Recent Warranty Claims</h3>
              <button type="button" onclick="FixflyAdmin.switchOpsTab('reports')" class="text-xs font-bold text-brandBlue hover:underline">Manage Claims →</button>
            </div>
            ${(ov.recentClaims || []).length === 0
              ? '<div class="text-xs text-slate-500 py-4">No warranty claims submitted yet.</div>'
              : `<div class="space-y-2">${ov.recentClaims.map(c => `
                  <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div class="font-bold text-brandNavy">${esc(c.claimCode)} — ${esc(c.coveredItemName)}</div>
                      <div class="text-slate-500">${esc(c.customerName)} (${esc(c.bookingCode)})</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(c.status)}">${esc(c.status)}</span>
                  </div>`).join('')}</div>`}
          </div>
        </div>
      </div>`;
  }

  // ==================== 2-5. BOOKINGS TABS (Open, Rescheduled, Completed, Cancelled) ====================
  function renderBookingsTab(tabId) {
    const el = document.getElementById('ops-admin-content');
    const titles = {
      open: 'Open Bookings (New / Confirmed / In Progress)',
      rescheduled: 'Rescheduled Bookings',
      completed: 'Completed Bookings & Standard Invoices',
      cancelled: 'Cancelled Bookings (Preserved History)'
    };

    const cards = STATE.bookings.map(b => {
      const canAct = ['New', 'Confirmed', 'In Progress', 'Rescheduled'].includes(b.status);
      const reschedEvents = (b.events || []).filter(e => e.type === 'rescheduled');
      const privateNotes = Array.isArray(b.privateAdminNotes) ? b.privateAdminNotes : [];
      const items = Array.isArray(b.items) ? b.items : [];

      return `
        <div class="bg-white rounded-3xl p-5 border border-slate-200 shadow-2xs space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono text-xs font-extrabold text-brandNavy bg-slate-100 px-2.5 py-1 rounded-lg">${esc(b.bookingCode)}</span>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass(b.status)}">${esc(b.status)}</span>
                <span class="text-[11px] text-slate-500">${b.source === 'admin_manual' ? 'Admin Created' : 'Customer Web'}</span>
                ${b.invoiceNumber ? `<span class="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">${esc(b.invoiceNumber)}</span>` : ''}
              </div>
              <h3 class="text-base font-extrabold text-brandNavy font-heading mt-1.5">${esc(b.customerName)} • <span class="text-brandBlue">${esc(b.deviceCategory)}</span></h3>
              <div class="text-xs text-slate-600 mt-0.5">${esc(b.customerPhone)} ${b.customerEmail ? '• ' + esc(b.customerEmail) : ''}</div>
            </div>
            <div class="text-left sm:text-right text-xs">
              <div class="font-bold text-slate-800">${esc(formatDate(b.preferredDate))}</div>
              <div class="text-slate-500">${esc(b.preferredTime || '')}</div>
              ${b.assignedEngineerName ? `<div class="mt-1 font-semibold text-brandBlue">Engineer: ${esc(b.assignedEngineerName)}</div>` : ''}
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-700 bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80">
            <div><strong>Issue:</strong> ${esc(b.issueSummary)}</div>
            <div><strong>Address:</strong> ${esc(b.serviceAddress)}</div>
          </div>

          ${reschedEvents.length > 0 ? `
            <div class="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs space-y-2">
              <div class="font-extrabold text-amber-900">Reschedule History (${reschedEvents.length})</div>
              ${reschedEvents.map(ev => `
                <div class="border-t border-amber-200/70 pt-2 first:border-0 first:pt-0 space-y-1">
                  <div><strong>${esc(formatDate(ev.oldDate))} ${esc(ev.oldTime)} → ${esc(formatDate(ev.newDate))} ${esc(ev.newTime)}</strong></div>
                  <div>Reason: ${esc(ev.reason)} <span class="text-amber-700">(${esc(ev.actorLabel)})</span></div>
                  ${Array.isArray(ev.images) && ev.images.length > 0 ? `
                    <div class="flex flex-wrap gap-2 pt-1">
                      ${ev.images.map(img => `<a href="${esc(img.url)}" target="_blank" rel="noopener"><img src="${esc(img.url)}" alt="${esc(img.fileName)}" class="w-20 h-16 object-cover rounded-lg border border-amber-300"></a>`).join('')}
                    </div>` : ''}
                </div>`).join('')}
            </div>` : ''}

          ${b.status === 'Completed' ? `
            <div class="p-3.5 rounded-2xl bg-emerald-50/50 border border-emerald-200 text-xs space-y-2">
              <div><strong>Resolution Note:</strong> ${esc(b.resolutionNote)}</div>
              <div class="flex flex-wrap gap-4">
                <span>Total: <strong>${esc(formatInr(b.grandTotal))}</strong></span>
                <span>Paid: <strong class="text-emerald-700">${esc(formatInr(b.amountPaid))}</strong> (${esc(b.paymentStatus)})</span>
                <span>Balance: <strong class="${Number(b.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-brandNavy'}">${esc(formatInr(b.balanceDue))}</strong></span>
              </div>
              ${items.length > 0 ? `
                <div class="pt-1 border-t border-emerald-200/70 space-y-1">
                  <div class="font-bold text-brandNavy">Spare Parts &amp; Warranty:</div>
                  ${items.map(it => `<div>• ${esc(it.partName)} × ${esc(it.quantity)} (${esc(formatInr(it.lineTotal))}) — <strong>${esc(it.warrantyLabel)}</strong>${it.warrantyExpiry ? ' (till ' + esc(formatDate(it.warrantyExpiry)) + ')' : ''}</div>`).join('')}
                </div>` : ''}
            </div>` : ''}

          ${b.status === 'Cancelled' ? `
            <div class="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
              <div><strong>Cancellation Reason:</strong> ${esc(b.cancellationReason)}</div>
              ${b.cancellationCustomerNote ? `<div><strong>Customer Note:</strong> ${esc(b.cancellationCustomerNote)}</div>` : ''}
              <div><strong>Payment Status:</strong> ${esc(b.paymentStatus || 'Unpaid')} • Cancelled on ${esc(formatDate(b.cancelledAt))}</div>
            </div>` : ''}

          ${privateNotes.length > 0 ? `
            <div class="p-3 rounded-2xl bg-slate-100 border border-slate-200 text-[11px] text-slate-700 space-y-1">
              <div class="font-extrabold text-slate-600 uppercase tracking-wider">Private Internal Admin Notes (Hidden from Customer)</div>
              ${privateNotes.map(n => `<div>• ${esc(n.note)} <span class="text-slate-400">(${esc(n.createdBy)})</span></div>`).join('')}
            </div>` : ''}

          <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            ${canAct ? `
              <button type="button" onclick="FixflyAdmin.openCompleteModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition">✓ Complete Task</button>
              <button type="button" onclick="FixflyAdmin.openRescheduleModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-2xs transition">📅 Reschedule Task</button>
              <button type="button" onclick="FixflyAdmin.openCancelModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition">✕ Cancel Task</button>
              <button type="button" onclick="FixflyAdmin.openStatusModal('${esc(b.id)}')" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition">👤 Assign / Status</button>
            ` : ''}
            ${b.invoice ? `
              <a href="${esc(b.invoice.pdfUrl)}" target="_blank" rel="noopener" class="px-3.5 py-2 rounded-xl bg-brandNavy hover:bg-slate-800 text-white text-xs font-bold transition">📄 View Invoice PDF</a>
              <button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(b.invoice.id)}', '${esc(b.invoice.invoiceNumber)}', ${Number(b.invoice.balanceDue || 0)})" class="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-brandBlue border border-blue-200 text-xs font-bold transition">💳 Record Payment</button>
            ` : ''}
          </div>
        </div>`;
    }).join('');

    el.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading">${esc(titles[tabId] || 'Bookings')} (${STATE.bookings.length})</h2>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input type="search" id="ops-booking-search" value="${esc(STATE.searchQuery)}" placeholder="Search ID, name, phone..." oninput="FixflyAdmin.handleSearchInput(this.value, '${tabId}')" class="text-xs bg-white border border-slate-300 rounded-xl px-3.5 py-2 w-56">
            ${tabId === 'open' ? `<button type="button" onclick="FixflyAdmin.openCreateBookingModal()" class="px-4 py-2 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white text-xs font-bold shadow">+ Create Manual Booking</button>` : ''}
          </div>
        </div>
        ${STATE.bookings.length === 0
          ? `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500">No bookings found in this status.</div>`
          : `<div class="space-y-4">${cards}</div>`}
      </div>`;
  }

  let searchDebounce = null;
  function handleSearchInput(val, tabId) {
    STATE.searchQuery = val;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => switchOpsTab(tabId), 260);
  }

  // ==================== 6. CUSTOMERS TAB ====================
  function renderCustomersTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 class="text-xl font-extrabold text-brandNavy font-heading">Customers (${STATE.customers.length})</h2>
          <input type="search" value="${esc(STATE.searchQuery)}" placeholder="Search customer name, phone, email..." oninput="FixflyAdmin.handleSearchInput(this.value, 'customers')" class="text-xs bg-white border border-slate-300 rounded-xl px-3.5 py-2 w-64">
        </div>
        ${STATE.customers.length === 0
          ? '<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-sm text-slate-500">No customers registered yet.</div>'
          : `<div class="space-y-3">${STATE.customers.map(c => `
              <div class="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-2">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div class="text-base font-extrabold text-brandNavy">${esc(c.name)}</div>
                    <div class="text-xs text-slate-600">${esc(c.phoneDisplay || c.phoneE164)} ${c.email ? '• ' + esc(c.email) : ''}</div>
                    <div class="text-[11px] text-slate-500 mt-0.5">${esc(c.address || 'No address saved')}</div>
                  </div>
                  <div class="text-left sm:text-right text-xs space-y-0.5">
                    <div>Bookings: <strong>${esc(c.bookingCount)}</strong> • Devices: <strong>${esc((c.devices || []).join(', ') || '—')}</strong></div>
                    <div>Billed: <strong>${esc(formatInr(c.totalBilled))}</strong> • Paid: <strong class="text-emerald-700">${esc(formatInr(c.totalPaid))}</strong> • Pending: <strong class="${Number(c.pendingBalance || 0) > 0 ? 'text-rose-600' : 'text-slate-700'}">${esc(formatInr(c.pendingBalance))}</strong></div>
                  </div>
                </div>
                ${(c.bookings || []).length > 0 ? `
                  <div class="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                    ${c.bookings.map(b => `
                      <span class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                        <strong class="font-mono">${esc(b.bookingCode)}</strong> ${esc(b.deviceCategory)}
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeClass(b.status)}">${esc(b.status)}</span>
                      </span>`).join('')}
                  </div>` : ''}
              </div>`).join('')}</div>`}
      </div>`;
  }

  // ==================== 7. PAYMENTS TAB ====================
  function renderPaymentsTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="space-y-6">
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Outstanding Invoices (${STATE.outstandingInvoices.length})</h2>
          ${STATE.outstandingInvoices.length === 0
            ? '<div class="text-xs text-slate-500 py-2">All completed invoices are fully settled.</div>'
            : `<div class="space-y-2">${STATE.outstandingInvoices.map(inv => `
                <div class="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div class="font-bold text-brandNavy">${esc(inv.invoiceNumber)} • ${esc(inv.customerName)} (${esc(inv.bookingCode)})</div>
                    <div class="text-slate-600">Total: ${esc(formatInr(inv.grandTotal))} • Paid: ${esc(formatInr(inv.amountPaid))} • Balance: <strong class="text-rose-700">${esc(formatInr(inv.balanceDue))}</strong></div>
                  </div>
                  <button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(inv.id)}', '${esc(inv.invoiceNumber)}', ${Number(inv.balanceDue || 0)})" class="px-3.5 py-2 rounded-xl bg-brandBlue text-white text-xs font-bold">Record Payment</button>
                </div>`).join('')}</div>`}
        </div>

        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 overflow-x-auto">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Payment Ledger (${STATE.payments.length})</h2>
          ${STATE.payments.length === 0
            ? '<div class="text-xs text-slate-500 py-2">No payment records logged yet.</div>'
            : `<table class="w-full text-left text-xs border-collapse">
                <thead><tr class="border-b border-slate-200 text-slate-500">
                  <th class="py-2 pr-3">Date</th><th class="py-2 pr-3">Invoice / Booking</th><th class="py-2 pr-3">Customer</th><th class="py-2 pr-3">Amount</th><th class="py-2 pr-3">Method</th><th class="py-2 pr-3">Ref #</th><th class="py-2">Status</th>
                </tr></thead>
                <tbody>
                  ${STATE.payments.map(p => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2.5 pr-3 whitespace-nowrap">${esc(formatDate(p.paidAt || p.createdAt))}</td>
                      <td class="py-2.5 pr-3 font-mono font-bold">${esc(p.invoiceNumber || p.bookingCode)}</td>
                      <td class="py-2.5 pr-3">${esc(p.customerName)}</td>
                      <td class="py-2.5 pr-3 font-extrabold text-brandNavy">${esc(formatInr(p.amount))}</td>
                      <td class="py-2.5 pr-3">${esc(p.method)}</td>
                      <td class="py-2.5 pr-3 font-mono text-slate-500">${esc(p.referenceNo || '—')}</td>
                      <td class="py-2.5"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(p.status)}">${esc(p.status)}</span></td>
                    </tr>`).join('')}
                </tbody>
              </table>`}
        </div>
      </div>`;
  }

  // ==================== 8. INVOICES TAB ====================
  function renderInvoicesTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4 overflow-x-auto">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading">Standard Service Invoices (${STATE.invoices.length})</h2>
            <p class="text-xs text-slate-500">Branded standard service bills in INR (₹).</p>
          </div>
        </div>
        ${STATE.invoices.length === 0
          ? '<div class="text-sm text-slate-500 py-6 text-center">No invoices generated yet. Complete an open booking to generate a Standard Service Invoice PDF.</div>'
          : `<table class="w-full text-left text-xs border-collapse">
              <thead><tr class="border-b border-slate-200 text-slate-500">
                <th class="py-2 pr-3">Invoice #</th><th class="py-2 pr-3">Booking</th><th class="py-2 pr-3">Customer</th><th class="py-2 pr-3">Issued</th><th class="py-2 pr-3">Total</th><th class="py-2 pr-3">Paid</th><th class="py-2 pr-3">Balance</th><th class="py-2 pr-3">Status</th><th class="py-2">Actions</th>
              </tr></thead>
              <tbody>
                ${STATE.invoices.map(inv => `
                  <tr class="border-b border-slate-100">
                    <td class="py-2.5 pr-3 font-mono font-bold text-brandNavy">${esc(inv.invoiceNumber)}</td>
                    <td class="py-2.5 pr-3 font-mono">${esc(inv.bookingCode)}</td>
                    <td class="py-2.5 pr-3">${esc(inv.customerName)}</td>
                    <td class="py-2.5 pr-3 whitespace-nowrap">${esc(formatDate(inv.issuedAt))}</td>
                    <td class="py-2.5 pr-3 font-bold">${esc(formatInr(inv.grandTotal))}</td>
                    <td class="py-2.5 pr-3 text-emerald-700 font-bold">${esc(formatInr(inv.amountPaid))}</td>
                    <td class="py-2.5 pr-3 font-bold ${Number(inv.balanceDue || 0) > 0 ? 'text-rose-600' : 'text-slate-600'}">${esc(formatInr(inv.balanceDue))}</td>
                    <td class="py-2.5 pr-3"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(inv.paymentStatus)}">${esc(inv.paymentStatus)}</span></td>
                    <td class="py-2.5 whitespace-nowrap space-x-1.5">
                      <a href="${esc(inv.pdfUrl)}" target="_blank" rel="noopener" class="inline-block px-2.5 py-1 rounded-lg bg-brandNavy text-white font-bold">PDF</a>
                      <button type="button" onclick="FixflyAdmin.openPaymentModal('${esc(inv.id)}', '${esc(inv.invoiceNumber)}', ${Number(inv.balanceDue || 0)})" class="px-2.5 py-1 rounded-lg bg-blue-50 text-brandBlue border border-blue-200 font-bold">Pay</button>
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
      </div>`;
  }

  // ==================== 9. SERVICES TAB ====================
  function renderServicesTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Add / Edit Service</h2>
          <form id="ops-service-form" onsubmit="FixflyAdmin.saveService(event)" class="space-y-3 text-xs">
            <input type="hidden" id="svc-id">
            <div><label class="block font-bold text-slate-700 mb-1">Service Title *</label><input type="text" id="svc-title" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div class="grid grid-cols-2 gap-2">
              <div><label class="block font-bold text-slate-700 mb-1">Category</label>
                <select id="svc-category" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
                  <option value="laptop">Laptop</option><option value="macbook">MacBook</option><option value="desktop">Desktop PC</option><option value="all-in-one">All-in-One PC</option><option value="gaming-pc">Gaming PC</option><option value="cleaning">Deep Cleaning</option><option value="motherboard">Motherboard</option>
                </select>
              </div>
              <div><label class="block font-bold text-slate-700 mb-1">Starting Rate</label><input type="text" id="svc-rate" placeholder="₹199" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            </div>
            <div><label class="block font-bold text-slate-700 mb-1">Description</label><textarea id="svc-desc" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
            <div><label class="block font-bold text-slate-700 mb-1">Inclusions (1 per line)</label><textarea id="svc-inclusions" rows="3" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
            <label class="flex items-center gap-2 font-semibold"><input type="checkbox" id="svc-active" checked> Active on booking catalog</label>
            <div class="flex gap-2">
              <button type="submit" class="flex-1 bg-brandBlue text-white font-bold py-2.5 rounded-xl">Save Service</button>
              <button type="button" onclick="document.getElementById('ops-service-form').reset(); document.getElementById('svc-id').value='';" class="px-3 bg-slate-100 text-slate-700 font-bold rounded-xl">Reset</button>
            </div>
          </form>
        </div>

        <div class="lg:col-span-2 bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Repair Services Catalog (${STATE.services.length})</h2>
          <div class="space-y-2.5">
            ${STATE.services.map(s => `
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div class="font-bold text-brandNavy">${esc(s.title)} <span class="text-brandBlue font-extrabold">(${esc(s.rate)})</span></div>
                  <div class="text-slate-500">Slug: /${esc(s.id)} • Category: ${esc(s.category)} • ${s.active !== false ? 'Active' : 'Hidden'}</div>
                </div>
                <div class="flex gap-1.5">
                  <button type="button" onclick="FixflyAdmin.editService('${esc(s.id)}')" class="px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-bold">Edit</button>
                  <button type="button" onclick="FixflyAdmin.deleteService('${esc(s.id)}')" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold">Delete</button>
                </div>
              </div>`).join('')}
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
    document.getElementById('svc-active').checked = s.active !== false;
  }

  async function saveService(event) {
    event.preventDefault();
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_service',
          id: document.getElementById('svc-id').value.trim() || undefined,
          title: document.getElementById('svc-title').value.trim(),
          category: document.getElementById('svc-category').value,
          rate: document.getElementById('svc-rate').value.trim(),
          description: document.getElementById('svc-desc').value.trim(),
          inclusions: document.getElementById('svc-inclusions').value,
          active: document.getElementById('svc-active').checked
        })
      });
      showToast('Service saved.');
      await switchOpsTab('services');
    } catch (e) { showToast(e.message, true); }
  }

  async function deleteService(id) {
    if (!confirm('Delete this service from the catalog?')) return;
    try {
      await apiFetch('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'delete_service', id }) });
      showToast('Service deleted.');
      await switchOpsTab('services');
    } catch (e) { showToast(e.message, true); }
  }

  // ==================== 10. ENGINEERS / STAFF TAB ====================
  function renderEngineersTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Add / Edit Engineer</h2>
          <p class="text-[11px] text-slate-500">Engineer phone numbers remain private unless explicitly approved per booking.</p>
          <form id="ops-eng-form" onsubmit="FixflyAdmin.saveEngineer(event)" class="space-y-3 text-xs">
            <input type="hidden" id="eng-id">
            <div><label class="block font-bold text-slate-700 mb-1">Full Name *</label><input type="text" id="eng-name" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold text-slate-700 mb-1">Phone Number</label><input type="tel" id="eng-phone" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold text-slate-700 mb-1">City</label><input type="text" id="eng-city" placeholder="Mumbai" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold text-slate-700 mb-1">Specialty</label><input type="text" id="eng-spec" placeholder="Laptop, MacBook & Gaming PC" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <label class="flex items-center gap-2 font-semibold"><input type="checkbox" id="eng-active" checked> Active technician</label>
            <div class="flex gap-2">
              <button type="submit" class="flex-1 bg-brandBlue text-white font-bold py-2.5 rounded-xl">Save Engineer</button>
              <button type="button" onclick="document.getElementById('ops-eng-form').reset(); document.getElementById('eng-id').value='';" class="px-3 bg-slate-100 text-slate-700 font-bold rounded-xl">Reset</button>
            </div>
          </form>
        </div>

        <div class="lg:col-span-2 bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Engineers &amp; Staff (${STATE.engineers.length})</h2>
          ${STATE.engineers.length === 0
            ? '<div class="text-xs text-slate-500 py-4">No engineers added yet.</div>'
            : `<div class="space-y-2.5">${STATE.engineers.map(e => `
                <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div class="font-bold text-brandNavy">${esc(e.name)} <span class="text-slate-500 font-normal">(${esc(e.city)})</span></div>
                    <div class="text-slate-600">${esc(e.specialty)} ${e.phone ? '• ' + esc(e.phone) : ''}</div>
                  </div>
                  <div class="flex gap-1.5">
                    <button type="button" onclick="FixflyAdmin.editEngineer('${esc(e.id)}')" class="px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-bold">Edit</button>
                    <button type="button" onclick="FixflyAdmin.deleteEngineer('${esc(e.id)}')" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold">Delete</button>
                  </div>
                </div>`).join('')}</div>`}
        </div>
      </div>`;
  }

  function editEngineer(id) {
    const e = STATE.engineers.find(x => x.id === id);
    if (!e) return;
    document.getElementById('eng-id').value = e.id;
    document.getElementById('eng-name').value = e.name || '';
    document.getElementById('eng-phone').value = e.phone || '';
    document.getElementById('eng-city').value = e.city || '';
    document.getElementById('eng-spec').value = e.specialty || '';
    document.getElementById('eng-active').checked = e.active !== false;
  }

  async function saveEngineer(event) {
    event.preventDefault();
    try {
      await apiFetch('/api/admin', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_engineer',
          id: document.getElementById('eng-id').value.trim() || undefined,
          name: document.getElementById('eng-name').value.trim(),
          phone: document.getElementById('eng-phone').value.trim(),
          city: document.getElementById('eng-city').value.trim(),
          specialty: document.getElementById('eng-spec').value.trim(),
          active: document.getElementById('eng-active').checked
        })
      });
      showToast('Engineer saved.');
      await switchOpsTab('engineers');
    } catch (e) { showToast(e.message, true); }
  }

  async function deleteEngineer(id) {
    if (!confirm('Remove this engineer profile?')) return;
    try {
      await apiFetch('/api/admin', { method: 'POST', body: JSON.stringify({ action: 'delete_engineer', id }) });
      showToast('Engineer removed.');
      await switchOpsTab('engineers');
    } catch (e) { showToast(e.message, true); }
  }

  // ==================== 11. AMC MANAGEMENT TAB ====================
  function renderAmcTab() {
    const el = document.getElementById('ops-admin-content');
    el.innerHTML = `
      <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
        <h2 class="text-xl font-extrabold text-brandNavy font-heading">AMC Enquiries (${STATE.amcEnquiries.length})</h2>
        ${STATE.amcEnquiries.length === 0
          ? '<div class="text-sm text-slate-500 py-6 text-center">No AMC enquiries received yet.</div>'
          : `<div class="space-y-3">${STATE.amcEnquiries.map(q => `
              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div class="font-bold text-brandNavy text-sm">${esc(q.name)} ${q.companyName ? '— ' + esc(q.companyName) : ''}</div>
                    <div class="text-slate-600">${esc(q.phone)} ${q.email ? '• ' + esc(q.email) : ''} • ${esc(q.city)} • <strong>${esc(q.deviceCount)}</strong></div>
                  </div>
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass(q.status)}">${esc(q.status)}</span>
                </div>
                ${q.notes ? `<div class="text-slate-700"><strong>Notes:</strong> ${esc(q.notes)}</div>` : ''}
                <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                  <select id="amc-st-${esc(q.id)}" class="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold">
                    ${['New', 'Contacted', 'Quoted', 'Active', 'Closed'].map(st => `<option value="${st}" ${q.status === st ? 'selected' : ''}>${st}</option>`).join('')}
                  </select>
                  <input type="text" id="amc-note-${esc(q.id)}" value="${esc(q.adminNotes || '')}" placeholder="Internal admin note..." class="flex-1 min-w-[180px] bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs">
                  <button type="button" onclick="FixflyAdmin.updateAmc('${esc(q.id)}')" class="px-3.5 py-1.5 rounded-lg bg-brandBlue text-white font-bold">Update</button>
                </div>
              </div>`).join('')}</div>`}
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
      await switchOpsTab('amc');
    } catch (e) { showToast(e.message, true); }
  }

  // ==================== 12. REPORTS, WARRANTY CLAIMS & NOTIFICATION LOGS ====================
  function renderReportsAndWarrantyTab() {
    const el = document.getElementById('ops-admin-content');
    const rep = STATE.reports || {};
    const t = rep.totals || {};

    el.innerHTML = `
      <div class="space-y-6">
        <!-- Reports Section -->
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-xl font-extrabold text-brandNavy font-heading">Management &amp; Revenue Reports</h2>
              <p class="text-xs text-slate-500">Standard service billing summary in INR (₹). Cancelled bookings are excluded from revenue.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <input type="date" id="rep-from" value="${esc(STATE.reportFilters.dateFrom)}" class="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5">
              <span>to</span>
              <input type="date" id="rep-to" value="${esc(STATE.reportFilters.dateTo)}" class="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5">
              <button type="button" onclick="FixflyAdmin.applyReportFilters()" class="px-3.5 py-1.5 rounded-xl bg-brandBlue text-white font-bold">Apply</button>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Bookings</div><div class="text-xl font-extrabold text-brandNavy mt-0.5">${t.bookingsCount || 0}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Completed</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${t.completedCount || 0}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Cancelled</div><div class="text-xl font-extrabold text-rose-700 mt-0.5">${t.cancelledCount || 0}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Total Billed</div><div class="text-xl font-extrabold text-brandNavy mt-0.5">${esc(formatInr(t.totalBilled || 0))}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Received</div><div class="text-xl font-extrabold text-emerald-700 mt-0.5">${esc(formatInr(t.totalReceived || 0))}</div></div>
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200"><div class="text-slate-500 font-bold">Outstanding</div><div class="text-xl font-extrabold text-rose-600 mt-0.5">${esc(formatInr(t.totalOutstanding || 0))}</div></div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div class="font-extrabold text-brandNavy">Device-Wise Summary</div>
              ${Object.keys(rep.deviceBreakdown || {}).length === 0 ? '<div class="text-slate-500">No data in range.</div>' : Object.entries(rep.deviceBreakdown).map(([dev, d]) =>
                `<div class="flex justify-between"><span>${esc(dev)} (${d.count})</span><strong>${esc(formatInr(d.completedRevenue))}</strong></div>`
              ).join('')}
            </div>
            <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div class="font-extrabold text-brandNavy">Payment Method Breakdown</div>
              ${Object.keys(rep.paymentMethodBreakdown || {}).length === 0 ? '<div class="text-slate-500">No received payments in range.</div>' : Object.entries(rep.paymentMethodBreakdown).map(([m, amt]) =>
                `<div class="flex justify-between"><span>${esc(m)}</span><strong>${esc(formatInr(amt))}</strong></div>`
              ).join('')}
            </div>
          </div>
        </div>

        <!-- Warranty Claims Manager -->
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Warranty Claims (${STATE.warrantyClaims.length})</h2>
          ${STATE.warrantyClaims.length === 0
            ? '<div class="text-xs text-slate-500 py-3">No warranty claims submitted yet.</div>'
            : `<div class="space-y-3">${STATE.warrantyClaims.map(c => `
                <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div class="font-extrabold text-brandNavy">${esc(c.claimCode)} — ${esc(c.coveredItemName)} <span class="font-normal text-slate-500">(${esc(c.warrantyLabel)}, exp ${esc(formatDate(c.warrantyExpiry))})</span></div>
                      <div class="text-slate-600">Booking: <strong>${esc(c.bookingCode)}</strong> • Customer: ${esc(c.customerName)} (${esc(c.customerPhone)})</div>
                    </div>
                    <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeClass(c.status)}">${esc(c.status)}</span>
                  </div>
                  <div><strong>Reason:</strong> ${esc(c.claimReason)}</div>
                  ${c.expiredOverride ? `<div class="text-amber-800 font-semibold">Admin Expired Override Reason: ${esc(c.expiredOverrideReason)}</div>` : ''}
                  ${Array.isArray(c.photoUrls) && c.photoUrls.length > 0 ? `
                    <div class="flex gap-2">${c.photoUrls.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Claim photo" class="w-16 h-16 object-cover rounded-lg border border-slate-300"></a>`).join('')}</div>` : ''}
                  <div class="pt-1">
                    <button type="button" onclick="FixflyAdmin.openClaimReviewModal('${esc(c.id)}')" class="px-3.5 py-1.5 rounded-xl bg-brandBlue text-white font-bold">Review / Update Status</button>
                  </div>
                </div>`).join('')}</div>`}
        </div>

        <!-- Notification Logs & Safe Retry -->
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-4 overflow-x-auto">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Email &amp; WhatsApp Notification Logs (${STATE.notificationLogs.length})</h2>
          ${STATE.notificationLogs.length === 0
            ? '<div class="text-xs text-slate-500 py-3">No notifications triggered yet.</div>'
            : `<table class="w-full text-left text-xs border-collapse">
                <thead><tr class="border-b border-slate-200 text-slate-500">
                  <th class="py-2 pr-3">Time</th><th class="py-2 pr-3">Channel</th><th class="py-2 pr-3">Template</th><th class="py-2 pr-3">Recipient</th><th class="py-2 pr-3">Status</th><th class="py-2 pr-3">Details</th><th class="py-2">Action</th>
                </tr></thead>
                <tbody>
                  ${STATE.notificationLogs.map(l => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2 pr-3 whitespace-nowrap">${esc(formatDate(l.updatedAt || l.createdAt))}</td>
                      <td class="py-2 pr-3 uppercase font-bold">${esc(l.channel)}</td>
                      <td class="py-2 pr-3 font-mono">${esc(l.templateKey)}</td>
                      <td class="py-2 pr-3">${esc(l.recipient)}</td>
                      <td class="py-2 pr-3"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(l.status)}">${esc(l.status)} (${l.attempts || 1})</span>${l.deliveryStatus ? ` <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">${esc(l.deliveryStatus)}</span>` : ''}</td>
                      <td class="py-2 pr-3 text-slate-500 max-w-xs truncate" title="${esc(l.error || l.providerMessageId || '')}">${esc(l.error || l.providerMessageId || l.provider)}</td>
                      <td class="py-2 whitespace-nowrap space-x-1">
                        ${l.status !== 'sent' ? `<button type="button" onclick="FixflyAdmin.retryNotification('${esc(l.id)}')" class="px-2.5 py-1 rounded-lg bg-brandBlue text-white font-bold">Retry</button>` : ''}
                        ${l.fallbackUrl ? `<a href="${esc(l.fallbackUrl)}" target="_blank" rel="noopener" class="inline-block px-2.5 py-1 rounded-lg bg-[#25D366] text-white font-bold">wa.me</a>` : ''}
                      </td>
                    </tr>`).join('')}
                </tbody>
              </table>`}
        </div>

        <!-- Inbound WhatsApp Webhook Messages -->
        <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 overflow-x-auto">
          <h2 class="text-lg font-extrabold text-brandNavy font-heading">Incoming WhatsApp Messages (${STATE.whatsappMessages.length})</h2>
          ${STATE.whatsappMessages.length === 0
            ? '<div class="text-xs text-slate-500 py-2">No incoming WhatsApp messages received via /api/whatsapp-webhook yet.</div>'
            : `<table class="w-full text-left text-xs border-collapse">
                <thead><tr class="border-b border-slate-200 text-slate-500">
                  <th class="py-2 pr-3">Received</th><th class="py-2 pr-3">From</th><th class="py-2 pr-3">Sender</th><th class="py-2 pr-3">Type</th><th class="py-2">Message</th>
                </tr></thead>
                <tbody>
                  ${STATE.whatsappMessages.map(m => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2 pr-3 whitespace-nowrap">${esc(formatDate(m.receivedAt || m.createdAt))}</td>
                      <td class="py-2 pr-3 font-mono">${esc(m.fromDisplay || m.fromE164)}</td>
                      <td class="py-2 pr-3">${esc(m.senderName || '—')}</td>
                      <td class="py-2 pr-3 uppercase font-bold">${esc(m.type || 'text')}</td>
                      <td class="py-2 text-slate-700">${esc(m.body)}</td>
                    </tr>`).join('')}
                </tbody>
              </table>`}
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

  // ==================== 13. SETTINGS TAB (Public Business Settings ONLY — Zero Secret Inputs) ====================
  function renderSettingsTab() {
    const el = document.getElementById('ops-admin-content');
    const s = STATE.settings || {};
    const r = STATE.readiness || {};

    el.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="lg:col-span-2 bg-white rounded-3xl p-6 border border-slate-200 space-y-4">
          <div>
            <h2 class="text-xl font-extrabold text-brandNavy font-heading">Public Business &amp; Invoice Settings</h2>
            <p class="text-xs text-slate-500">Only non-secret display settings are managed here. API keys, SMTP passwords, Firebase credentials, and WhatsApp tokens must be configured exclusively in Vercel Environment Variables.</p>
          </div>
          <form onsubmit="FixflyAdmin.saveSettings(event)" class="space-y-3.5 text-xs">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block font-bold text-slate-700 mb-1">Business Display Name</label><input type="text" id="set-businessName" value="${esc(s.businessName || '')}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Invoice Number Prefix</label><input type="text" id="set-invoicePrefix" value="${esc(s.invoicePrefix || 'FF-INV')}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><label class="block font-bold text-slate-700 mb-1">Helpline Phone</label><input type="text" id="set-helplinePhone" value="${esc(s.helplinePhone || '')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Landline Phone</label><input type="text" id="set-landlinePhone" value="${esc(s.landlinePhone || '')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Official Email</label><input type="email" id="set-supportEmail" value="${esc(s.supportEmail || 'info@fixfly.in')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block font-bold text-slate-700 mb-1">Official WhatsApp Number (Digits)</label><input type="text" id="set-whatsappNumber" value="${esc(s.whatsappNumber || '919931354354')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
              <div><label class="block font-bold text-slate-700 mb-1">Working Hours</label><input type="text" id="set-workingHours" value="${esc(s.workingHours || '')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5"></div>
            </div>
            <div><label class="block font-bold text-slate-700 mb-1">Registered Office / Service Desk Address</label><textarea id="set-registeredAddress" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5">${esc(s.registeredAddress || '')}</textarea></div>
            <div><label class="block font-bold text-slate-700 mb-1">Standard Service Invoice Footer Terms</label><textarea id="set-invoiceFooterTerms" rows="3" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5">${esc(s.invoiceFooterTerms || '')}</textarea></div>
            <div><label class="block font-bold text-slate-700 mb-1">AMC Page Introduction</label><textarea id="set-amcIntro" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5">${esc(s.amcIntro || '')}</textarea></div>
            <button type="submit" class="px-6 py-3 rounded-xl bg-brandBlue hover:bg-[#0665af] text-white font-bold shadow">Save Business Settings</button>
          </form>
        </div>

        <div class="bg-white rounded-3xl p-6 border border-slate-200 space-y-3 text-xs">
          <h3 class="text-base font-extrabold text-brandNavy font-heading">Secure Environment Status</h3>
          <p class="text-slate-500">Read-only status from Vercel server environment variables. No secrets are stored in this UI.</p>
          ${Object.entries({
            'Firebase Admin SDK': r.firebaseAdmin,
            'Firebase Storage': r.firebaseStorage,
            'Email Sender (info@fixfly.in)': r.email,
            'WhatsApp Cloud API': r.whatsapp,
            'WhatsApp Webhook': r.whatsappWebhook,
            'WhatsApp Admin Alerts': r.whatsappAdminAlerts,
            'Cloudinary Signed Uploads': r.cloudinary,
            'Session Signing Secret': r.sessionSecurity
          }).map(([label, obj]) => `
            <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <span class="font-bold text-brandNavy">${label}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass(obj && obj.status)}">${esc((obj && obj.status) || 'pending_config')}</span>
            </div>`).join('')}
        </div>
      </div>`;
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
      showToast('Business settings saved.');
      await switchOpsTab('settings');
    } catch (e) { showToast(e.message, true); }
  }

  // ==================== SHARED MODAL HOST ====================
  function openModalShell(html) {
    let host = document.getElementById('fixfly-ops-modal-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'fixfly-ops-modal-host';
      host.className = 'fixed inset-0 bg-brandNavy/60 backdrop-blur-sm z-[70] flex items-center justify-center p-4 overflow-y-auto';
      host.onclick = e => { if (e.target === host) closeModal(); };
      document.body.appendChild(host);
    }
    host.innerHTML = html;
    host.classList.remove('hidden');
  }

  function closeModal() {
    const host = document.getElementById('fixfly-ops-modal-host');
    if (host) {
      host.classList.add('hidden');
      host.innerHTML = '';
    }
    STATE.modalBooking = null;
    STATE.rescheduleImages = [];
  }

  // --- MODAL 1: CREATE MANUAL BOOKING ---
  function openCreateBookingModal() {
    const engOpts = STATE.engineers.map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.city)})</option>`).join('');
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Create Manual Booking</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitCreateBooking(event)" class="space-y-3 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Customer Name *</label><input type="text" id="cb-name" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold mb-1">WhatsApp / Mobile *</label><input type="tel" id="cb-phone" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Email</label><input type="email" id="cb-email" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold mb-1">Device *</label>
              <select id="cb-device" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
                <option value="Laptop">Laptop</option><option value="Desktop PC">Desktop PC</option><option value="All-in-One PC">All-in-One PC</option><option value="Gaming PC">Gaming PC</option>
              </select>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Booking Date *</label><input type="date" id="cb-date" value="${esc(getTodayYmd())}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold mb-1">Time Slot *</label><input type="text" id="cb-time" value="12:00 PM - 3:00 PM" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          </div>
          <div><label class="block font-bold mb-1">Issue Description *</label><textarea id="cb-issue" rows="2" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
          <div><label class="block font-bold mb-1">Full Service Address *</label><input type="text" id="cb-address" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Assigned Engineer (Optional)</label><select id="cb-eng" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="">Unassigned</option>${engOpts}</select></div>
            <div><label class="block font-bold mb-1">Internal Admin Notes (Private)</label><input type="text" id="cb-notes" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          </div>
          <div id="cb-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>
          <button type="submit" id="cb-submit" class="w-full bg-brandBlue hover:bg-[#0665af] text-white font-bold py-3 rounded-xl shadow">Create Booking</button>
        </form>
      </div>`);
  }

  async function submitCreateBooking(event) {
    event.preventDefault();
    const errEl = document.getElementById('cb-error');
    const btn = document.getElementById('cb-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
      await apiFetch('/api/bookings', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': 'adm_create_' + Date.now() },
        body: JSON.stringify({
          action: 'create',
          source: 'admin_manual',
          customerName: document.getElementById('cb-name').value.trim(),
          customerPhone: document.getElementById('cb-phone').value.trim(),
          customerEmail: document.getElementById('cb-email').value.trim(),
          deviceCategory: document.getElementById('cb-device').value,
          preferredDate: document.getElementById('cb-date').value,
          preferredTime: document.getElementById('cb-time').value.trim(),
          issueSummary: document.getElementById('cb-issue').value.trim(),
          serviceAddress: document.getElementById('cb-address').value.trim(),
          assignedEngineerId: document.getElementById('cb-eng').value || undefined,
          internalNotes: document.getElementById('cb-notes').value.trim()
        })
      });
      closeModal();
      showToast('Manual booking created & linked to customer.');
      await switchOpsTab('open');
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Create Booking'; }
    }
  }

  // --- MODAL 2: COMPLETE TASK (Strict 5 Warranty Options + Preview + Idempotent Confirm) ---
  function renderSpareRowsHtml() {
    const container = document.getElementById('ct-spares-container');
    if (!container) return;
    const wOpts = WARRANTY_SELECT_OPTIONS.map(w => `<option value="${w.code}">${w.label}</option>`).join('');
    container.innerHTML = STATE.completeSpares.map((row, idx) => `
      <div class="grid grid-cols-12 gap-2 items-end bg-slate-50 p-2.5 rounded-xl border border-slate-200">
        <div class="col-span-12 sm:col-span-4">
          <label class="block text-[10px] font-bold text-slate-600 mb-0.5">Part Name</label>
          <input type="text" value="${esc(row.partName)}" oninput="FixflyAdmin.updateSpare(${idx}, 'partName', this.value)" placeholder="e.g. 512GB NVMe SSD" class="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs">
        </div>
        <div class="col-span-4 sm:col-span-2">
          <label class="block text-[10px] font-bold text-slate-600 mb-0.5">Qty</label>
          <input type="number" min="1" value="${esc(row.quantity)}" oninput="FixflyAdmin.updateSpare(${idx}, 'quantity', this.value)" class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs">
        </div>
        <div class="col-span-4 sm:col-span-2">
          <label class="block text-[10px] font-bold text-slate-600 mb-0.5">Unit (₹)</label>
          <input type="number" min="0" step="0.01" value="${esc(row.unitPrice)}" oninput="FixflyAdmin.updateSpare(${idx}, 'unitPrice', this.value)" class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs">
        </div>
        <div class="col-span-4 sm:col-span-3">
          <label class="block text-[10px] font-bold text-slate-600 mb-0.5">Warranty</label>
          <select onchange="FixflyAdmin.updateSpare(${idx}, 'warrantyCode', this.value)" class="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs">
            ${WARRANTY_SELECT_OPTIONS.map(w => `<option value="${w.code}" ${row.warrantyCode === w.code ? 'selected' : ''}>${w.label}</option>`).join('')}
          </select>
        </div>
        <div class="col-span-12 sm:col-span-1 text-right">
          <button type="button" onclick="FixflyAdmin.removeSpare(${idx})" class="px-2 py-1.5 rounded-lg bg-rose-50 text-rose-700 font-bold text-xs">✕</button>
        </div>
      </div>`).join('') || '<div class="text-[11px] text-slate-400">No spare parts added. Click "+ Add More Spare" if parts were replaced.</div>';
  }

  function addSpareRow() {
    STATE.completeSpares.push({ partName: '', quantity: 1, unitPrice: 0, warrantyCode: '90_days' });
    renderSpareRowsHtml();
  }

  function updateSpare(idx, field, val) {
    if (!STATE.completeSpares[idx]) return;
    STATE.completeSpares[idx][field] = val;
  }

  function removeSpare(idx) {
    STATE.completeSpares.splice(idx, 1);
    renderSpareRowsHtml();
  }

  function openCompleteModal(bookingId) {
    const b = STATE.bookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    STATE.completeSpares = [];
    STATE.completeIdemKey = 'complete_' + b.id + '_' + Date.now();
    STATE.completeSubmitting = false;

    const wOpts = WARRANTY_SELECT_OPTIONS.map(w => `<option value="${w.code}">${w.label}</option>`).join('');
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-lg font-extrabold text-brandNavy font-heading">Complete Task &amp; Generate Standard Invoice PDF</h3>
            <p class="text-xs text-slate-500">${esc(b.bookingCode)} • ${esc(b.customerName)} (${esc(b.deviceCategory)})</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>

        <form onsubmit="FixflyAdmin.submitCompleteTask(event)" class="space-y-3.5 text-xs">
          <div><label class="block font-bold mb-1">Resolution Note (Diagnosis &amp; Work Performed) *</label><textarea id="ct-resolution" rows="2" required placeholder="Describe root cause, parts installed, and tests completed..." class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label class="block font-bold mb-1">Engineer Name *</label><input type="text" id="ct-eng-name" value="${esc(b.assignedEngineerName || '')}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold mb-1">Engineer Phone (Optional)</label><input type="tel" id="ct-eng-phone" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div class="flex items-end pb-1.5"><label class="flex items-center gap-1.5 font-semibold"><input type="checkbox" id="ct-share-phone"> Share engineer phone on invoice</label></div>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="font-extrabold text-brandNavy">Spare Parts Used</span>
              <button type="button" onclick="FixflyAdmin.addSpareRow()" class="px-3 py-1.5 rounded-lg bg-blue-50 text-brandBlue border border-blue-200 font-bold">+ Add More Spare</button>
            </div>
            <div id="ct-spares-container" class="space-y-2"></div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div><label class="block font-bold mb-1">Service / Labour (₹)</label><input type="number" id="ct-service-charge" min="0" step="0.01" value="0" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2"></div>
            <div><label class="block font-bold mb-1">Service Warranty</label><select id="ct-service-warranty" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2">${wOpts}</select></div>
            <div><label class="block font-bold mb-1">Other Charges (₹)</label><input type="number" id="ct-other" min="0" step="0.01" value="0" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2"></div>
            <div><label class="block font-bold mb-1">Discount (₹)</label><input type="number" id="ct-discount" min="0" step="0.01" value="0" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2"></div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div><label class="block font-bold mb-1">Amount Paid (₹)</label><input type="number" id="ct-paid" min="0" step="0.01" value="0" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2"></div>
            <div><label class="block font-bold mb-1">Payment Method</label>
              <select id="ct-method" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2">
                <option value="UPI">UPI</option><option value="Cash">Cash</option><option value="Bank Transfer">Bank Transfer</option><option value="Card">Card</option><option value="Other">Other</option><option value="Unpaid">Unpaid</option>
              </select>
            </div>
            <div><label class="block font-bold mb-1">Payment Ref / UTR</label><input type="text" id="ct-pay-ref" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2"></div>
          </div>

          <div><label class="block font-bold mb-1">Internal Admin Note (Hidden from Customer &amp; Invoice)</label><input type="text" id="ct-internal" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>

          <div id="ct-preview-box" class="hidden p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs space-y-1"></div>
          <div id="ct-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>

          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" onclick="FixflyAdmin.previewCompleteTotals()" class="px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold">Preview Server Totals</button>
            <button type="submit" id="ct-submit" class="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-4 rounded-xl shadow">Confirm &amp; Generate Standard Invoice PDF</button>
          </div>
        </form>
      </div>`);
    renderSpareRowsHtml();
  }

  function gatherCompletePayload(action) {
    return {
      action,
      bookingId: STATE.modalBooking.id,
      resolutionNote: document.getElementById('ct-resolution').value.trim(),
      engineerName: document.getElementById('ct-eng-name').value.trim(),
      engineerPhone: document.getElementById('ct-eng-phone').value.trim(),
      shareEngineerPhone: document.getElementById('ct-share-phone').checked,
      spares: STATE.completeSpares.filter(s => String(s.partName || '').trim()),
      serviceCharge: Number(document.getElementById('ct-service-charge').value || 0),
      serviceWarrantyCode: document.getElementById('ct-service-warranty').value,
      otherCharges: Number(document.getElementById('ct-other').value || 0),
      discount: Number(document.getElementById('ct-discount').value || 0),
      amountPaid: Number(document.getElementById('ct-paid').value || 0),
      paymentMethod: document.getElementById('ct-method').value,
      paymentReference: document.getElementById('ct-pay-ref').value.trim(),
      internalNotes: document.getElementById('ct-internal').value.trim()
    };
  }

  async function previewCompleteTotals() {
    const errEl = document.getElementById('ct-error');
    const prevEl = document.getElementById('ct-preview-box');
    if (errEl) errEl.classList.add('hidden');
    try {
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify(gatherCompletePayload('preview_complete'))
      });
      const p = res.preview;
      if (prevEl) {
        prevEl.classList.remove('hidden');
        prevEl.innerHTML = `
          <div class="font-extrabold text-brandNavy">Server-Calculated Standard Bill Preview</div>
          <div>Subtotal: <strong>${esc(formatInr(p.subtotal))}</strong> • Discount: <strong>${esc(formatInr(p.discount))}</strong> • Grand Total: <strong class="text-brandNavy">${esc(formatInr(p.grandTotal))}</strong></div>
          <div>Paid: <strong class="text-emerald-700">${esc(formatInr(p.amountPaid))}</strong> (${esc(p.paymentStatus)}) • Balance Due: <strong class="text-rose-600">${esc(formatInr(p.balanceDue))}</strong></div>
          ${(p.items || []).map(it => `<div class="text-[11px]">• ${esc(it.partName)} × ${it.quantity} = ${esc(formatInr(it.lineTotal))} (${esc(it.warrantyLabel)}${it.warrantyExpiry ? ', expires ' + esc(formatDate(it.warrantyExpiry)) : ''})</div>`).join('')}`;
      }
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    }
  }

  async function submitCompleteTask(event) {
    event.preventDefault();
    if (STATE.completeSubmitting) return;
    if (!confirm('Confirm task completion and generate the Standard Service Invoice PDF?')) return;

    const errEl = document.getElementById('ct-error');
    const btn = document.getElementById('ct-submit');
    if (errEl) errEl.classList.add('hidden');
    STATE.completeSubmitting = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Generating Invoice PDF...'; }

    try {
      const res = await apiFetch('/api/bookings', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': STATE.completeIdemKey },
        body: JSON.stringify(gatherCompletePayload('complete'))
      });
      closeModal();
      showToast('Task completed! Invoice ' + (res.invoice && res.invoice.invoiceNumber) + ' generated.');
      await switchOpsTab('completed');
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      STATE.completeSubmitting = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Generate Standard Invoice PDF'; }
    }
  }

  // --- MODAL 3: RESCHEDULE TASK (Up to 2 Private Images) ---
  function openRescheduleModal(bookingId) {
    const b = STATE.bookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    STATE.rescheduleImages = [];
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-lg font-extrabold text-brandNavy font-heading">Reschedule Task</h3>
            <p class="text-xs text-slate-500">${esc(b.bookingCode)} • Current: ${esc(formatDate(b.preferredDate))} ${esc(b.preferredTime)}</p>
          </div>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitReschedule(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Reschedule Reason *</label><textarea id="rs-reason" rows="2" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">New Date *</label><input type="date" id="rs-date" min="${esc(getTodayYmd())}" value="${esc(getTodayYmd())}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
            <div><label class="block font-bold mb-1">New Time Slot *</label><input type="text" id="rs-time" value="12:00 PM - 3:00 PM" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          </div>
          <div>
            <label class="block font-bold mb-1">Optional Private Images (Max 2, JPG/PNG/WEBP <= 5 MB)</label>
            <input type="file" id="rs-images" accept="image/jpeg,image/png,image/webp" multiple onchange="FixflyAdmin.handleRescheduleFiles(this)" class="w-full text-xs">
            <div id="rs-preview" class="flex gap-2 mt-2"></div>
          </div>
          <div><label class="block font-bold mb-1">Internal Admin Note (Hidden from Customer)</label><input type="text" id="rs-internal" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div id="rs-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>
          <button type="submit" id="rs-submit" class="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold py-3 rounded-xl shadow">Confirm Reschedule</button>
        </form>
      </div>`);
  }

  async function handleRescheduleFiles(input) {
    const errEl = document.getElementById('rs-error');
    const prev = document.getElementById('rs-preview');
    if (errEl) errEl.classList.add('hidden');
    STATE.rescheduleImages = [];
    if (prev) prev.innerHTML = '';

    const files = Array.from(input.files || []);
    if (files.length > 2) {
      if (errEl) { errEl.textContent = 'Maximum 2 optional images allowed.'; errEl.classList.remove('hidden'); }
      input.value = '';
      return;
    }
    try {
      for (const f of files) {
        const parsed = await fileToDataUrl(f);
        STATE.rescheduleImages.push(parsed);
        if (prev) prev.innerHTML += `<img src="${esc(parsed.dataUrl)}" alt="Preview" class="w-20 h-16 object-cover rounded-lg border border-slate-300">`;
      }
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
      STATE.rescheduleImages = [];
      input.value = '';
    }
  }

  async function submitReschedule(event) {
    event.preventDefault();
    const errEl = document.getElementById('rs-error');
    const btn = document.getElementById('rs-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
      await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'reschedule',
          bookingId: STATE.modalBooking.id,
          reason: document.getElementById('rs-reason').value.trim(),
          newDate: document.getElementById('rs-date').value,
          newTime: document.getElementById('rs-time').value.trim(),
          images: STATE.rescheduleImages,
          internalNotes: document.getElementById('rs-internal').value.trim()
        })
      });
      closeModal();
      showToast('Booking rescheduled.');
      await switchOpsTab('rescheduled');
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Confirm Reschedule'; }
    }
  }

  // --- MODAL 4: CANCEL TASK ---
  function openCancelModal(bookingId) {
    const b = STATE.bookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-rose-700 font-heading">Cancel Booking ${esc(b.bookingCode)}</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <p class="text-xs text-slate-500">Cancelled bookings are moved to the Cancelled tab and preserved for audit history (never deleted).</p>
        <form onsubmit="FixflyAdmin.submitCancel(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Cancellation Reason *</label><textarea id="cn-reason" rows="2" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></textarea></div>
          <div><label class="block font-bold mb-1">Optional Customer-Facing Note</label><input type="text" id="cn-cust-note" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div><label class="block font-bold mb-1">Optional Internal Admin Note</label><input type="text" id="cn-internal" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div id="cn-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>
          <button type="submit" id="cn-submit" class="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold py-3 rounded-xl shadow">Confirm Cancellation</button>
        </form>
      </div>`);
  }

  async function submitCancel(event) {
    event.preventDefault();
    const errEl = document.getElementById('cn-error');
    const btn = document.getElementById('cn-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Cancelling...'; }
    try {
      await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'cancel',
          bookingId: STATE.modalBooking.id,
          cancellationReason: document.getElementById('cn-reason').value.trim(),
          customerNote: document.getElementById('cn-cust-note').value.trim(),
          internalNotes: document.getElementById('cn-internal').value.trim()
        })
      });
      closeModal();
      showToast('Booking cancelled and moved to Cancelled tab.');
      await switchOpsTab('cancelled');
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Confirm Cancellation'; }
    }
  }

  // --- MODAL 5: ASSIGN ENGINEER / STATUS ---
  function openStatusModal(bookingId) {
    const b = STATE.bookings.find(x => x.id === bookingId);
    if (!b) return;
    STATE.modalBooking = b;
    const engOpts = STATE.engineers.map(e => `<option value="${esc(e.id)}" ${b.assignedEngineerId === e.id ? 'selected' : ''}>${esc(e.name)} (${esc(e.city)})</option>`).join('');
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Update Status &amp; Engineer</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitStatusUpdate(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Status</label>
            <select id="st-status" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
              ${['New', 'Confirmed', 'In Progress'].map(s => `<option value="${s}" ${b.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div><label class="block font-bold mb-1">Assign Registered Engineer</label>
            <select id="st-eng-id" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="">-- Select Engineer --</option>${engOpts}</select>
          </div>
          <div><label class="block font-bold mb-1">Or Engineer Name</label><input type="text" id="st-eng-name" value="${esc(b.assignedEngineerName || '')}" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <label class="flex items-center gap-2 font-semibold"><input type="checkbox" id="st-share-phone" ${b.assignedEngineerPhoneShared ? 'checked' : ''}> Approve sharing engineer phone with customer</label>
          <button type="submit" class="w-full bg-brandBlue text-white font-bold py-2.5 rounded-xl">Save Changes</button>
        </form>
      </div>`);
  }

  async function submitStatusUpdate(event) {
    event.preventDefault();
    try {
      await apiFetch('/api/bookings', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'update_status',
          bookingId: STATE.modalBooking.id,
          status: document.getElementById('st-status').value,
          assignedEngineerId: document.getElementById('st-eng-id').value || '',
          assignedEngineerName: document.getElementById('st-eng-name').value.trim(),
          shareEngineerPhone: document.getElementById('st-share-phone').checked
        })
      });
      closeModal();
      showToast('Booking updated.');
      await switchOpsTab(STATE.activeTab);
    } catch (e) { showToast(e.message, true); }
  }

  // --- MODAL 6: RECORD PAYMENT ---
  function openPaymentModal(invoiceId, invoiceNumber, balanceDue) {
    STATE.modalInvoice = { id: invoiceId, invoiceNumber, balanceDue };
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Record Payment (${esc(invoiceNumber)})</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitPayment(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Amount (₹) *</label><input type="number" id="pm-amount" min="1" step="0.01" value="${Number(balanceDue || 0)}" required class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Method</label><select id="pm-method" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="UPI">UPI</option><option value="Cash">Cash</option><option value="Bank Transfer">Bank Transfer</option><option value="Card">Card</option><option value="Other">Other</option></select></div>
            <div><label class="block font-bold mb-1">Status</label><select id="pm-status" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"><option value="Received">Received</option><option value="Pending">Pending</option><option value="Refunded">Refunded</option></select></div>
          </div>
          <div><label class="block font-bold mb-1">Transaction / Reference Number</label><input type="text" id="pm-ref" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div><label class="block font-bold mb-1">Notes</label><input type="text" id="pm-notes" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2"></div>
          <div id="pm-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 font-semibold"></div>
          <button type="submit" id="pm-submit" class="w-full bg-brandBlue text-white font-bold py-3 rounded-xl shadow">Save Payment &amp; Refresh Invoice PDF</button>
        </form>
      </div>`);
  }

  async function submitPayment(event) {
    event.preventDefault();
    const errEl = document.getElementById('pm-error');
    const btn = document.getElementById('pm-submit');
    if (btn) { btn.disabled = true; btn.textContent = 'Recording...'; }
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
      showToast('Payment recorded & Standard Invoice PDF refreshed.');
      await switchOpsTab(STATE.activeTab);
    } catch (e) {
      if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Save Payment & Refresh Invoice PDF'; }
    }
  }

  // --- MODAL 7: REVIEW WARRANTY CLAIM ---
  function openClaimReviewModal(claimId) {
    const c = STATE.warrantyClaims.find(x => x.id === claimId);
    if (!c) return;
    STATE.modalClaim = c;
    openModalShell(`
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 my-6 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-extrabold text-brandNavy font-heading">Review Claim ${esc(c.claimCode)}</h3>
          <button type="button" onclick="FixflyAdmin.closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
        </div>
        <form onsubmit="FixflyAdmin.submitClaimReview(event)" class="space-y-3 text-xs">
          <div><label class="block font-bold mb-1">Claim Status *</label>
            <select id="cr-status" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">
              ${['Submitted', 'Under Review', 'Approved', 'Rejected', 'Resolved'].map(s => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div><label class="block font-bold mb-1">Decision / Message to Customer</label><textarea id="cr-decision" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">${esc(c.adminDecisionNote || '')}</textarea></div>
          <div><label class="block font-bold mb-1">Internal Admin Notes (Private)</label><textarea id="cr-internal" rows="2" class="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2">${esc(c.internalNotes || '')}</textarea></div>
          <button type="submit" class="w-full bg-brandBlue text-white font-bold py-2.5 rounded-xl">Update Claim &amp; Notify Customer</button>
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

  window.FixflyAdmin = {
    handleAuthSubmit,
    logout,
    switchOpsTab,
    handleSearchInput,
    openCreateBookingModal,
    submitCreateBooking,
    openCompleteModal,
    addSpareRow,
    updateSpare,
    removeSpare,
    previewCompleteTotals,
    submitCompleteTask,
    openRescheduleModal,
    handleRescheduleFiles,
    submitReschedule,
    openCancelModal,
    submitCancel,
    openStatusModal,
    submitStatusUpdate,
    openPaymentModal,
    submitPayment,
    openClaimReviewModal,
    submitClaimReview,
    editService,
    saveService,
    deleteService,
    editEngineer,
    saveEngineer,
    deleteEngineer,
    updateAmc,
    applyReportFilters,
    retryNotification,
    saveSettings,
    closeModal
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkAuth);
  } else {
    checkAuth();
  }
})();
