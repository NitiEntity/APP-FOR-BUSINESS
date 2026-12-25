// app.js - Unified Enterprise Frontend Controller for PortalLedger & TallyPrime Hub

// ==============================================================
// 0. UNIVERSAL SECURITY & ROBUST UI ENGINE
// ==============================================================

// Universal String Escaping Engine (XSS & ReferenceError Prevention)
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Timezone-Safe Local Indian Date (YYYY-MM-DD)
function getLocalDateString(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Universal UI Loading & Error State Engine
function renderLoadingState(elementId, message = 'Loading records...') {
  const el = document.getElementById(elementId);
  if (!el) return;
  const isTbody = el.tagName === 'TBODY';
  const content = `
    <div class="py-8 flex flex-col items-center justify-center space-y-2 text-slate-400 dark:text-slate-500 text-xs">
      <i class="ph-bold ph-spinner animate-spin text-2xl text-indigo-600 dark:text-cyan-400"></i>
      <span>${escapeHtml(message)}</span>
    </div>`;
  if (isTbody) {
    el.innerHTML = `<tr><td colspan="12" class="py-8 text-center">${content}</td></tr>`;
  } else {
    el.innerHTML = content;
  }
}

function renderErrorState(elementId, errorMsg, retryFnName, moduleName = 'data') {
  const el = document.getElementById(elementId);
  if (!el) return;
  console.error(`[UI ERROR in ${moduleName}] Element: #${elementId}:`, errorMsg);
  const isTbody = el.tagName === 'TBODY';
  const content = `
    <div class="py-8 flex flex-col items-center justify-center space-y-3 text-xs">
      <div class="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
        <i class="ph-bold ph-warning-circle text-xl"></i>
      </div>
      <div class="text-center px-4">
        <p class="font-bold text-slate-800 dark:text-slate-200">Failed to load ${escapeHtml(moduleName)}</p>
        <p class="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5 max-w-md">${escapeHtml(errorMsg || 'Network or database error')}</p>
      </div>
      ${retryFnName ? `
        <button onclick="${retryFnName}()" class="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white rounded-lg font-bold text-xs shadow-sm transition active:scale-95 flex items-center space-x-1.5">
          <i class="ph-bold ph-arrows-clockwise"></i>
          <span>Retry Loading</span>
        </button>
      ` : ''}
    </div>`;
  if (isTbody) {
    el.innerHTML = `<tr><td colspan="12" class="py-6 text-center">${content}</td></tr>`;
  } else {
    el.innerHTML = content;
  }
}

let appSettings = {};
let currentAuthUser = null;
let onboardingOptionsCache = null;

// Global fail-closed fetch wrapper: injects Bearer token, X-CSRF-Token & same-origin cookies on all /api/ requests
(function installAuthenticatedFetch() {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function(input, init = {}) {
    const reqUrl = typeof input === 'string' ? input : (input?.url || '');
    const isApi = reqUrl.startsWith('/api/') || reqUrl.includes('://127.0.0.1:3300/api/') || reqUrl.includes('://localhost:3300/api/');
    if (isApi) {
      const token = localStorage.getItem('niti_auth_token') || '';
      const method = String(init.method || 'GET').toUpperCase();
      const nextInit = { ...init, credentials: 'same-origin' };
      const headers = new Headers(init.headers || {});
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if ((method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') && !headers.has('X-CSRF-Token')) {
        const csrfMatch = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
        if (csrfMatch && csrfMatch[1]) {
          headers.set('X-CSRF-Token', decodeURIComponent(csrfMatch[1]));
        }
      }
      nextInit.headers = headers;
      const response = await nativeFetch(input, nextInit);
      if (response.status === 401 && !reqUrl.includes('/api/auth/')) {
        localStorage.removeItem('niti_auth_token');
        localStorage.removeItem('niti_auth_user');
        if (typeof showAuthGate === 'function') {
          showAuthGate('login');
        }
      }
      return response;
    }
    return nativeFetch(input, init);
  };
})();

let servicesList = [];
let currentViewingInvoice = null;
let currentLeadFilter = 'All';
let currentTaskFilter = 'All';
let currentReconcileFilter = 'All';
let activeWhatsAppPhone = null;
let currentWhatsAppFilter = 'All';
let currentServiceRequestFilter = 'All';
let currentActiveSrId = null;
let currentActiveSrData = null;
let activeConversationNotes = '';
let allLeadsCache = [];
let allTasksCache = [];
let allRenewalsCache = [];
let waTemplatesCache = [];
let workspaceInitialized = false;

let currentTenantContext = null;

async function refreshTenantContextUi() {
  try {
    const res = await fetch('/api/tenant/context');
    const data = await res.json();
    if (!data.success) return;
    currentTenantContext = data;

    // Workspace slug badge & Settings tenant badge
    const slugEl = document.getElementById('top-workspace-slug');
    if (slugEl && data.tenant?.slug) {
      slugEl.innerText = `@${data.tenant.slug}`;
      slugEl.title = `${data.tenant.business_name} (${data.tenant.accounting_mode || 'built_in'})`;
    }
    const settingsBadge = document.getElementById('settings-tenant-badge');
    if (settingsBadge && data.tenant) {
      settingsBadge.innerText = `Workspace: @${data.tenant.slug} | Branch: ${data.activeBranch?.branch_name || 'Head Office'}`;
    }

    // Branch switcher dropdown
    const branchSel = document.getElementById('top-branch-switcher');
    if (branchSel && Array.isArray(data.branches)) {
      branchSel.innerHTML = data.branches.map(b => `<option value="${b.id}" ${b.id === data.activeBranch?.id ? 'selected' : ''}>${escapeHtml(b.branch_name)} (${escapeHtml(b.branch_code)})</option>`).join('');
      branchSel.classList.toggle('hidden', data.branches.length === 0);
    }

    // Render Settings Branches list
    const branchListEl = document.getElementById('tenant-branches-list');
    if (branchListEl && Array.isArray(data.branches)) {
      branchListEl.innerHTML = data.branches.map(b => `
        <div class="p-2.5 rounded-lg border ${b.id === data.activeBranch?.id ? 'border-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900'} flex justify-between items-center">
          <div>
            <span class="font-bold text-slate-800 dark:text-white">${escapeHtml(b.branch_name)}</span>
            <span class="ml-1.5 font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">${escapeHtml(b.branch_code)}</span>
            ${b.is_head_office ? '<span class="ml-1 text-[10px] font-bold text-emerald-600">HQ</span>' : ''}
          </div>
          <span class="text-[11px] font-mono text-slate-500">Prefix: ${escapeHtml(b.invoice_prefix || 'INV/')}</span>
        </div>
      `).join('');
    }

    // Render Settings Module toggles & filter sidebar navigation
    applyTenantModulesToUi(data.modules || {}, data.catalog || []);
    if (typeof applyExternalAccountingUiVisibility === 'function') applyExternalAccountingUiVisibility();
  } catch (err) {
    console.error('Failed to refresh tenant context:', err);
  }
}

function applyTenantModulesToUi(modules, catalog = []) {
  document.querySelectorAll('[data-module]').forEach(el => {
    const key = el.getAttribute('data-module');
    const enabled = modules[key] !== false;
    el.classList.toggle('hidden', !enabled);
  });
  document.querySelectorAll('[data-module-group]').forEach(grp => {
    const key = grp.getAttribute('data-module-group');
    const enabled = modules[key] !== false;
    grp.classList.toggle('hidden', !enabled);
  });

  const modListEl = document.getElementById('tenant-modules-list');
  if (modListEl && Array.isArray(catalog) && catalog.length > 0) {
    modListEl.innerHTML = catalog.map(m => {
      const enabled = m.locked ? true : (modules[m.key] !== false);
      return `
        <label class="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 cursor-pointer">
          <div>
            <div class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(m.name)}</div>
            <div class="text-[10px] text-slate-500">${escapeHtml(m.description)}</div>
          </div>
          <input type="checkbox" ${enabled ? 'checked' : ''} ${m.locked ? 'disabled' : ''} onchange="handleToggleTenantModule('${escapeHtml(m.key)}', this.checked)" class="w-4 h-4 accent-indigo-600">
        </label>
      `;
    }).join('');
  }
}

async function handleToggleTenantModule(moduleKey, isEnabled) {
  try {
    const res = await fetch('/api/tenant/modules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module_key: moduleKey, is_enabled: isEnabled })
    });
    const data = await res.json();
    if (!data.success) {
      showToast(data.error || 'Could not update module', 'error');
      await refreshTenantContextUi();
      return;
    }
    showToast(`Module updated: ${moduleKey}`, 'success');
    await refreshTenantContextUi();
  } catch (err) {
    showToast('Error updating module: ' + err.message, 'error');
  }
}

async function handleAddBranch(e) {
  e.preventDefault();
  const inp = document.getElementById('new-branch-name');
  const branchName = inp?.value.trim();
  if (!branchName) return;
  try {
    const res = await fetch('/api/tenant/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch_name: branchName })
    });
    const data = await res.json();
    if (!data.success) {
      showToast(data.error || 'Failed to add branch', 'error');
      return;
    }
    if (inp) inp.value = '';
    showToast('New business branch added!', 'success');
    await refreshTenantContextUi();
  } catch (err) {
    showToast('Error adding branch: ' + err.message, 'error');
  }
}

async function switchActiveBranch(branchId) {
  try {
    const res = await fetch('/api/tenant/branches/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch_id: Number(branchId) })
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Switched branch to ${data.activeBranch?.branch_name}`, 'success');
      await refreshTenantContextUi();
    } else {
      showToast(data.error || 'Failed to switch branch', 'error');
    }
  } catch (err) {
    showToast('Error switching branch: ' + err.message, 'error');
  }
}

async function initializeWorkspaceData() {
  if (workspaceInitialized) return;
  workspaceInitialized = true;
  if (currentAuthUser?.platform_role === 'platform_admin') {
    updateUserProfileBadge(currentAuthUser);
    switchTab('platform');
    return;
  }
  await refreshTenantContextUi();
  setUiMode(localStorage.getItem('niti_ui_mode') || 'simple');
  setDaybookToday();
  if (typeof refreshGrowthQrPreview === 'function') {
    refreshGrowthQrPreview();
  }
  await loadSettings();
  await loadCustomersDatalist();
  await loadServices();
  if (currentTenantContext?.modules?.accounting_connector !== false) {
    if (!isBuiltInAccountingWorkspace()) {
      await checkTallyStatus();
      setInterval(checkTallyStatus, 20000);
    }
    await loadAccountingConnectors();
    if (typeof loadUniversalConnectorPanel === 'function') await loadUniversalConnectorPanel();
  }
  await loadDashboardAnalytics();
  await loadSalesList();

  setInterval(loadDashboardAnalytics, 30000);
}

function updateUserProfileBadge(user) {
  currentAuthUser = user || null;
  const isPlat = user?.platform_role === 'platform_admin';
  const platBtn = document.getElementById('tab-btn-platform');
  if (platBtn) platBtn.classList.toggle('hidden', !isPlat);
  document.querySelectorAll('[data-business-only="true"]').forEach(el => {
    el.classList.toggle('hidden', isPlat);
  });
  const modeToggleBtn = document.getElementById('btn-ui-mode-toggle');
  if (modeToggleBtn) modeToggleBtn.classList.toggle('hidden', isPlat);
  const wsBadge = document.getElementById('top-workspace-slug');
  if (wsBadge) {
    wsBadge.innerText = isPlat ? 'TIER-1 PLATFORM ADMIN' : (user?.tenant_slug || 'workspace');
  }
  const nameEl = document.getElementById('top-user-name');
  const roleEl = document.getElementById('top-user-role');
  const avatarEl = document.getElementById('top-user-avatar');
  if (user) {
    if (nameEl) nameEl.innerText = user.full_name || user.username || 'User';
    if (roleEl) roleEl.innerText = isPlat ? 'PLATFORM ADMIN' : String(user.role || 'staff').toUpperCase();
    if (avatarEl) avatarEl.innerText = String(user.full_name || user.username || 'U').charAt(0).toUpperCase();
  } else {
    if (nameEl) nameEl.innerText = 'Guest';
    if (roleEl) roleEl.innerText = 'Sign In Required';
    if (avatarEl) avatarEl.innerText = '?';
  }
}

let lastPublicSignupOpen = false;

async function showAuthGate(mode = 'login', opts = {}) {
  const overlay = document.getElementById('auth-gate-overlay');
  const loginPanel = document.getElementById('auth-login-panel');
  const rotatePanel = document.getElementById('auth-rotate-panel');
  const onboardingPanel = document.getElementById('auth-onboarding-panel');
  const forgotPanel = document.getElementById('auth-forgot-panel');
  const resetPanel = document.getElementById('auth-reset-panel');
  const modeTabs = document.getElementById('auth-mode-tabs');
  const tabBoot = document.getElementById('auth-tab-btn-bootstrap');
  const tabLogin = document.getElementById('auth-tab-btn-login');
  const title = document.getElementById('auth-gate-title');
  const sub = document.getElementById('auth-gate-subtitle');
  if (!overlay) return;

  if (opts && opts.allowRegistration !== undefined) {
    lastPublicSignupOpen = Boolean(opts.allowRegistration);
  }
  const effectiveMode = (mode === 'bootstrap' && !lastPublicSignupOpen) ? 'login' : mode;

  loginPanel?.classList.add('hidden');
  rotatePanel?.classList.add('hidden');
  onboardingPanel?.classList.add('hidden');
  forgotPanel?.classList.add('hidden');
  resetPanel?.classList.add('hidden');
  modeTabs?.classList.toggle('hidden', effectiveMode === 'rotate' || effectiveMode === 'forgot' || effectiveMode === 'reset' || !lastPublicSignupOpen);

  if (tabBoot && tabLogin) {
    const activeCls = 'py-3 px-4 text-center border-b-2 border-indigo-600 text-indigo-600 dark:text-cyan-400';
    const inactiveCls = 'py-3 px-4 text-center border-b-2 border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200';
    tabBoot.className = effectiveMode === 'bootstrap' ? activeCls : inactiveCls;
    tabLogin.className = effectiveMode === 'login' ? activeCls : inactiveCls;
  }

  if (effectiveMode === 'bootstrap') {
    if (title) title.innerText = 'Business Registration & Onboarding Wizard';
    if (sub) sub.innerText = 'Create an independent business tenant workspace with GST & accounting configuration.';
    await loadOnboardingOptionsUi();
    setOnboardingStep(1);
    onboardingPanel?.classList.remove('hidden');
  } else if (effectiveMode === 'rotate') {
    if (title) title.innerText = 'Security Update Required';
    if (sub) sub.innerText = 'Replace temporary password before opening your workspace.';
    rotatePanel?.classList.remove('hidden');
  } else if (effectiveMode === 'forgot') {
    if (title) title.innerText = 'Password Recovery';
    if (sub) sub.innerText = 'Request an expiring single-use recovery token safely.';
    document.getElementById('auth-forgot-msg')?.classList.add('hidden');
    document.getElementById('auth-forgot-error')?.classList.add('hidden');
    forgotPanel?.classList.remove('hidden');
  } else if (effectiveMode === 'reset') {
    if (title) title.innerText = 'Set a New Strong Password';
    if (sub) sub.innerText = 'Resetting your password automatically invalidates all prior sessions.';
    document.getElementById('auth-reset-msg')?.classList.add('hidden');
    document.getElementById('auth-reset-error')?.classList.add('hidden');
    resetPanel?.classList.remove('hidden');
  } else {
    if (title) title.innerText = 'Sign In to Business Workspace';
    if (sub) sub.innerText = 'Fail-closed session authentication protects your private tenant records.';
    loginPanel?.classList.remove('hidden');
  }
  overlay.classList.remove('hidden');
}

function hideAuthGate() {
  document.getElementById('auth-gate-overlay')?.classList.add('hidden');
}

async function loadOnboardingOptionsUi() {
  try {
    const res = await fetch('/api/auth/onboarding-options');
    const data = await res.json();
    if (!data.success) return;
    onboardingOptionsCache = data;
    const indSel = document.getElementById('ob-industry');
    const gstSel = document.getElementById('ob-gst-regime');
    const swSel = document.getElementById('ob-accounting-software');
    if (indSel) {
      indSel.innerHTML = (data.industries || []).map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)} — ${escapeHtml(i.description)}</option>`).join('');
    }
    if (gstSel) {
      gstSel.innerHTML = (data.gstRegimes || []).map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} — ${escapeHtml(g.description)}</option>`).join('');
    }
    if (swSel) {
      const externals = (data.accountingSoftwares || []).filter(s => s.id !== 'universal');
      const liveList = externals.filter(s => s.id === 'tally' || s.id === 'universal_erp');
      const exportOnlyList = externals.filter(s => s.id !== 'tally' && s.id !== 'universal_erp');
      swSel.innerHTML = [
        `<optgroup label="Live Sync Adapters">${liveList.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.syncMode)})</option>`).join('')}</optgroup>`,
        `<optgroup label="Export-Only File Packs (CSV / .IIF / JSON)">${exportOnlyList.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} — Export Pack Only</option>`).join('')}</optgroup>`
      ].join('');
    }
  } catch (err) {
    console.error('Failed to load onboarding options:', err);
  }
}

function setOnboardingStep(stepNum) {
  const errEl = document.getElementById('auth-onboarding-error');
  errEl?.classList.add('hidden');
  if (stepNum > 1) {
    const biz = document.getElementById('ob-business-name')?.value.trim();
    const full = document.getElementById('ob-full-name')?.value.trim();
    const user = document.getElementById('ob-username')?.value.trim();
    const pwd = document.getElementById('ob-password')?.value || '';
    const pwd2 = document.getElementById('ob-password-confirm')?.value || '';
    if (!biz || !full || !user || pwd.length < 8 || pwd !== pwd2) {
      if (errEl) {
        errEl.innerText = pwd !== pwd2 ? 'Passwords do not match.' : 'Complete Business Name, Full Name, Username, and an 8+ char password first.';
        errEl.classList.remove('hidden');
      }
      return;
    }
  }
  [1, 2, 3].forEach(n => {
    document.getElementById(`ob-step-${n}`)?.classList.toggle('hidden', n !== stepNum);
    const pill = document.getElementById(`ob-pill-${n}`);
    if (pill) {
      pill.className = n === stepNum
        ? 'px-3 py-2 rounded-lg bg-indigo-600 text-white text-center'
        : (n < stepNum ? 'px-3 py-2 rounded-lg bg-emerald-600 text-white text-center' : 'px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 text-center');
    }
  });
}

function toggleOnboardingGstin() {
  const regime = document.getElementById('ob-gst-regime')?.value;
  document.getElementById('ob-gstin-wrap')?.classList.toggle('hidden', regime === 'unregistered');
}

function toggleOnboardingConnector() {
  const selected = document.querySelector('input[name="ob-acc-mode"]:checked')?.value || 'built_in';
  document.getElementById('ob-connector-wrap')?.classList.toggle('hidden', selected === 'built_in');
}

async function handleBootstrapOnboarding(e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-onboarding-error');
  errEl?.classList.add('hidden');
  const mode = document.querySelector('input[name="ob-acc-mode"]:checked')?.value || 'built_in';
  const payload = {
    business_name: document.getElementById('ob-business-name').value.trim(),
    state_name: document.getElementById('ob-state-name').value.trim(),
    full_name: document.getElementById('ob-full-name').value.trim(),
    username: document.getElementById('ob-username').value.trim(),
    phone: document.getElementById('ob-phone').value.trim(),
    email: document.getElementById('ob-email').value.trim(),
    password: document.getElementById('ob-password').value,
    industry_type: document.getElementById('ob-industry').value,
    gst_regime: document.getElementById('ob-gst-regime').value,
    gstin: document.getElementById('ob-gstin')?.value.trim() || '',
    accounting_mode: mode,
    accounting_software: mode === 'built_in' ? 'universal' : (document.getElementById('ob-accounting-software')?.value || 'tally')
  };
  try {
    const res = await fetch('/api/tenants/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data.success) {
      if (errEl) { errEl.innerText = data.error || 'Setup failed'; errEl.classList.remove('hidden'); }
      return;
    }
    localStorage.setItem('niti_auth_token', data.token);
    localStorage.setItem('niti_auth_user', JSON.stringify(data.user));
    updateUserProfileBadge(data.user);
    workspaceInitialized = false;
    hideAuthGate();
    await initializeWorkspaceData();
    showToast(`Workspace "${data.tenantContext?.tenant?.business_name || 'Business'}" created!`, 'success');
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}

async function handleUserLogin(e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-login-error');
  errEl?.classList.add('hidden');
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenant_slug: document.getElementById('login-tenant-slug')?.value.trim() || '',
        username: document.getElementById('login-username').value.trim(),
        password: document.getElementById('login-password').value
      })
    });
    const data = await res.json();
    if (!data.success) {
      if (errEl) { errEl.innerText = data.error || 'Login failed'; errEl.classList.remove('hidden'); }
      if (data.code === 'WORKSPACE_SLUG_REQUIRED') {
        document.getElementById('login-tenant-slug')?.focus();
      }
      return;
    }
    localStorage.setItem('niti_auth_token', data.token);
    localStorage.setItem('niti_auth_user', JSON.stringify(data.user));
    updateUserProfileBadge(data.user);
    if (data.user?.must_change_password) {
      await showAuthGate('rotate');
      return;
    }
    workspaceInitialized = false;
    hideAuthGate();
    await initializeWorkspaceData();
    showToast(`Welcome back, ${data.user.full_name || data.user.username}!`, 'success');
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}

async function handleForgotPasswordUi(e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-forgot-error');
  const msgEl = document.getElementById('auth-forgot-msg');
  errEl?.classList.add('hidden');
  msgEl?.classList.add('hidden');
  const username = document.getElementById('forgot-username')?.value.trim();
  const tenant_slug = document.getElementById('forgot-tenant-slug')?.value.trim() || '';
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, tenant_slug })
    });
    const data = await res.json();
    if (!res.ok) {
      if (errEl) { errEl.innerText = data.error || 'Could not queue recovery request'; errEl.classList.remove('hidden'); }
      return;
    }
    if (msgEl) {
      msgEl.innerText = data.message || 'Recovery request queued.';
      msgEl.classList.remove('hidden');
    }
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}

async function handleResetPasswordUi(e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-reset-error');
  const msgEl = document.getElementById('auth-reset-msg');
  errEl?.classList.add('hidden');
  msgEl?.classList.add('hidden');
  const token = document.getElementById('reset-token-input')?.value.trim();
  const pwd = document.getElementById('reset-new-pwd')?.value || '';
  const pwd2 = document.getElementById('reset-confirm-pwd')?.value || '';
  if (pwd !== pwd2) {
    if (errEl) { errEl.innerText = 'Passwords do not match.'; errEl.classList.remove('hidden'); }
    return;
  }
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, new_password: pwd })
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      if (errEl) { errEl.innerText = data.error || 'Password reset failed'; errEl.classList.remove('hidden'); }
      return;
    }
    document.getElementById('auth-reset-panel')?.reset();
    if (msgEl) {
      msgEl.innerText = data.message || 'Password updated! You can now sign in with your new password.';
      msgEl.classList.remove('hidden');
    }
    setTimeout(() => { showAuthGate('login'); }, 1200);
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}

async function handleRotatePassword(e) {
  e.preventDefault();
  const errEl = document.getElementById('auth-rotate-error');
  errEl?.classList.add('hidden');
  const cur = document.getElementById('rotate-current-pwd').value;
  const pwd = document.getElementById('rotate-new-pwd').value;
  const pwd2 = document.getElementById('rotate-confirm-pwd').value;
  if (pwd !== pwd2) {
    if (errEl) { errEl.innerText = 'Passwords do not match.'; errEl.classList.remove('hidden'); }
    return;
  }
  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password: cur, new_password: pwd })
    });
    const data = await res.json();
    if (!data.success) {
      if (errEl) { errEl.innerText = data.error || 'Failed to update password'; errEl.classList.remove('hidden'); }
      return;
    }
    hideAuthGate();
    await initializeWorkspaceData();
    showToast('Password updated securely.', 'success');
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}

// Initialize on load with strict Fail-Closed Auth Gate check
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  setupCustomerNameInputUx();
  const today = getLocalDateString();
  if (document.getElementById('inv-date')) document.getElementById('inv-date').value = today;
  if (document.getElementById('pur-date')) document.getElementById('pur-date').value = today;
  if (document.getElementById('gpay-date')) document.getElementById('gpay-date').value = today;

  try {
    const authRes = await fetch('/api/auth/me');
    const authData = await authRes.json();
    if (!authData.authenticated || !authData.user) {
      localStorage.removeItem('niti_auth_token');
      localStorage.removeItem('niti_auth_user');
      updateUserProfileBadge(null);
      await showAuthGate(
        (authData.needsBootstrap && authData.registrationOpen) ? 'bootstrap' : 'login',
        { allowRegistration: Boolean(authData.registrationOpen) }
      );
      return;
    }
    updateUserProfileBadge(authData.user);
    if (authData.user.must_change_password) {
      await showAuthGate('rotate');
      return;
    }
    hideAuthGate();
    await initializeWorkspaceData();
  } catch (err) {
    console.error('Auth bootstrap check failed:', err);
    await showAuthGate('login');
  }
});

function setupCustomerNameInputUx() {
  const custNameInput = document.getElementById('cust-name');
  if (!custNameInput) return;

  // On focus or click: if value is "Walk in Customer", select all so typing cleanly replaces it
  custNameInput.addEventListener('focus', function() {
    if (this.value.trim() === 'Walk in Customer') {
      this.select();
    }
  });

  custNameInput.addEventListener('click', function() {
    if (this.value.trim() === 'Walk in Customer') {
      this.select();
    }
  });

  // If user presses any standard character key while "Walk in Customer" is present, replace immediately
  custNameInput.addEventListener('keydown', function(e) {
    if (this.value.trim() === 'Walk in Customer' && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      this.value = '';
    }
  });

  // Universal safeguard against accidental middle insertion (e.g. "Walk in CuBhargov Phuka stomer")
  custNameInput.addEventListener('input', function() {
    const val = this.value;
    if (val.trim() !== 'Walk in Customer' && /walk\s*in/i.test(val)) {
      const cleaned = val
        .replace(/Walk\s*in\s*(Customer|Cu)?/gi, '')
        .replace(/stomer/gi, '')
        .replace(/Customer/gi, '')
        .trim();
      if (cleaned.length > 0 && cleaned !== val) {
        this.value = cleaned;
      }
    }
  });

  // Auto-fill phone & GSTIN when a Ledger Master / Customer is chosen
  const applyPartyMatch = (nameVal, gstinElId, phoneElId) => {
    const clean = String(nameVal || '').trim().toLowerCase();
    if (!clean) return;
    const matchLedger = (window._cachedPartyLedgers || []).find(l => (l.account_name || '').toLowerCase() === clean);
    const matchCust = (window._cachedCustomers || []).find(c => (c.name || '').toLowerCase() === clean);
    const gstinVal = (matchLedger && matchLedger.gstin) || (matchCust && matchCust.gstin) || '';
    const phoneVal = (matchLedger && matchLedger.phone) || (matchCust && matchCust.phone) || '';
    const gstEl = document.getElementById(gstinElId);
    const phEl = phoneElId ? document.getElementById(phoneElId) : null;
    if (gstEl && gstinVal && !gstEl.value) gstEl.value = gstinVal;
    if (phEl && phoneVal && !phEl.value) phEl.value = phoneVal;
  };
  custNameInput.addEventListener('change', function() { applyPartyMatch(this.value, 'cust-gstin', 'cust-phone'); });
  const purVendorInput = document.getElementById('pur-vendor-name');
  if (purVendorInput) {
    purVendorInput.addEventListener('change', function() { applyPartyMatch(this.value, 'pur-vendor-gstin', null); });
  }
}

function setPosCustomerWalkIn() {
  const inp = document.getElementById('cust-name');
  if (inp) {
    inp.value = 'Walk in Customer';
    inp.focus();
    inp.select();
  }
}

function clearPosCustomer() {
  const inp = document.getElementById('cust-name');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
}

// -------------------------------------------------------------
// THEME CONTROLLER (FUTURISTIC DARK & LIGHT ENGINE)
// -------------------------------------------------------------
function initTheme() {
  const saved = localStorage.getItem('portal_theme') || 'dark';
  applyTheme(saved);
}

function toggleTheme() {
  const isDark = document.documentElement.classList.contains('dark');
  applyTheme(isDark ? 'light' : 'dark');
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  if (isDark) {
    document.documentElement.classList.add('dark');
    localStorage.setItem('portal_theme', 'dark');
  } else {
    document.documentElement.classList.remove('dark');
    localStorage.setItem('portal_theme', 'light');
  }
  updateThemeToggleUI(isDark);
}

function updateThemeToggleUI(isDark) {
  const icon = document.getElementById('theme-toggle-icon');
  const text = document.getElementById('theme-toggle-text');
  const dot = document.getElementById('theme-toggle-dot');
  if (icon) {
    icon.className = isDark ? 'ph-bold ph-moon-stars text-cyan-400 text-sm' : 'ph-bold ph-sun text-amber-500 text-sm';
  }
  if (text) {
    text.innerText = isDark ? 'Dark Theme' : 'Light Theme';
  }
  if (dot) {
    dot.className = isDark ? 'w-4 h-4 rounded-full bg-cyan-400 translate-x-5 transition-transform duration-200' : 'w-4 h-4 rounded-full bg-amber-400 translate-x-0 transition-transform duration-200';
  }
}

// -------------------------------------------------------------
// SIDEBAR TOGGLE & NAVIGATION
// -------------------------------------------------------------
function toggleSidebar() {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!sidebar) return;

  if (window.innerWidth < 1024) {
    const isNowClosed = sidebar.classList.toggle('-translate-x-full');
    if (backdrop) backdrop.classList.toggle('hidden', isNowClosed);
  } else {
    sidebar.classList.toggle('w-64');
    sidebar.classList.toggle('w-20');
    document.querySelectorAll('.sidebar-label').forEach(el => el.classList.toggle('hidden'));
    document.querySelectorAll('.sidebar-group-title').forEach(el => el.classList.toggle('hidden'));
  }
}

// Window resize listener to keep mobile drawer & backdrop synchronized
window.addEventListener('resize', () => {
  const backdrop = document.getElementById('sidebar-backdrop');
  const sidebar = document.getElementById('app-sidebar');
  if (!sidebar) return;
  if (window.innerWidth >= 1024) {
    backdrop?.classList.add('hidden');
    sidebar.classList.remove('-translate-x-full');
  } else {
    backdrop?.classList.add('hidden');
    sidebar.classList.add('-translate-x-full');
  }
});

// -------------------------------------------------------------
// NAVIGATION & TABS SWITCHER
// -------------------------------------------------------------
function switchTab(tabName) {
  if (currentUiMode === 'simple' && currentAuthUser?.platform_role !== 'platform_admin') {
    const simpleMap = {
      sales: 'bills',
      items: 'products',
      purchases: 'suppliers',
      khata: 'customers',
      daybook: 'reports'
    };
    if (tabName === 'dashboard') {
      closeSimpleSection();
    } else if (simpleMap[tabName]) {
      openSimpleSection(simpleMap[tabName]);
      if (window.innerWidth < 1024) {
        const sidebar = document.getElementById('app-sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        if (sidebar && !sidebar.classList.contains('-translate-x-full')) {
          sidebar.classList.add('-translate-x-full');
          if (backdrop) backdrop.classList.add('hidden');
        }
      }
      return;
    }
  }
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  
  // Reset all sidebar buttons
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.remove('sidebar-item-active', 'text-white', 'dark:text-cyan-400', 'font-bold');
    btn.classList.add('text-slate-400', 'hover:text-slate-200');
  });

  const targetTab = document.getElementById(`tab-${tabName}`);
  const targetBtn = document.getElementById(`tab-btn-${tabName}`);

  if (targetTab) {
    targetTab.classList.remove('hidden');
    const mainScroll = document.getElementById('main-content-scroll');
    if (mainScroll) mainScroll.scrollTop = 0;
  }
  if (targetBtn) {
    targetBtn.classList.add('sidebar-item-active', 'text-white', 'dark:text-cyan-400', 'font-bold');
    targetBtn.classList.remove('text-slate-400');
    try {
      targetBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (_) {}
  }

  // Update top breadcrumb
  const breadcrumb = document.getElementById('top-active-tab-title');
  if (breadcrumb && targetBtn) {
    const labelSpan = targetBtn.querySelector('.sidebar-label');
    if (labelSpan) breadcrumb.innerText = labelSpan.innerText;
  }
  applyPlainEnglishLabels();

  // Close mobile drawer if open
  if (window.innerWidth < 1024) {
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (sidebar && !sidebar.classList.contains('-translate-x-full')) {
      sidebar.classList.add('-translate-x-full');
      if (backdrop) backdrop.classList.add('hidden');
    }
  }

  // Load specific tab data
  if (tabName === 'dashboard') loadDashboardAnalytics();
  if (tabName === 'sales') loadSalesList();
  if (tabName === 'items') loadItemsInventory();
  if (tabName === 'purchases') { loadPurchasesList(); loadSupplierKhata(); }
  if (tabName === 'crm-leads') { loadNortheastGeo(); loadCrmLeads(); loadLeadGenPhase1Analytics(); }
  if (tabName === 'crm-pipeline') loadPipelineKanban();
  if (tabName === 'crm-followups') loadFollowUps();
  if (tabName === 'quotations') loadQuotations();
  if (tabName === 'tasks') loadCrmTasks();
  if (tabName === 'renewals') loadRenewalsList();
  if (tabName === 'reactivations') loadReactivations(currentReactivationDays || 30);
  if (tabName === 'facebook') loadFacebookCampaigns();
  if (tabName === 'marketing') loadPromotionalStudio();
  if (tabName === 'whatsapp' || tabName === 'whatsapp-inbox') loadWhatsAppInbox();
  if (tabName === 'service-requests') loadServiceRequests();
  if (tabName === 'khata') loadKhataList();
  if (tabName === 'daybook') { loadDaybook(); }
  if (tabName === 'automation') loadAutomationRules();
  if (tabName === 'tally') {
    loadSyncQueueTable();
    checkTallyStatus();
    loadTallyVouchers();
    if (typeof loadAccountingConnectors === 'function') loadAccountingConnectors();
    if (typeof loadUniversalConnectorPanel === 'function') loadUniversalConnectorPanel();
  }
  if (tabName === 'gbp') loadGbpOverview();
  if (tabName === 'settings') { populateSettingsForm(); loadAuditLogs(); loadBackupsList(); if (typeof loadBusinessGovernancePanel === 'function') loadBusinessGovernancePanel(); }
  if (tabName === 'platform' && typeof loadPlatformConsole === 'function') loadPlatformConsole();
  if (tabName === 'audit') loadProductionAuditStatus();
}

// -------------------------------------------------------------
// EXECUTIVE DASHBOARD & ANALYTICS
// -------------------------------------------------------------
async function loadDashboardAnalytics() {
  try {
    const res = await fetch('/api/analytics/dashboard');
    const data = await res.json();

    // Today
    const ts = data.today.sales;
    document.getElementById('dash-today-sales').innerText = `₹${Number(ts.total).toFixed(2)}`;
    document.getElementById('dash-today-bills').innerText = `${ts.count} Bills Recorded`;

    // Monthly
    const m = data.monthly;
    document.getElementById('dash-month-rev').innerText = `₹${Number(m.revenue).toFixed(2)}`;
    document.getElementById('dash-month-net-gst').innerText = `GST Payable: ₹${Number(m.netGstPayable).toFixed(2)}`;

    // Populate Simple Grade-1 Dashboard Cards
    const smIn = document.getElementById('simple-money-in-today');
    const smOut = document.getElementById('simple-money-out-today');
    const smSales = document.getElementById('simple-sales-month');
    const smOwe = document.getElementById('simple-customers-owe');
    const smPay = document.getElementById('simple-bills-to-pay');
    if (smIn) smIn.innerText = `₹${Number(data.today?.moneyReceived ?? ts.total ?? 0).toFixed(2)}`;
    if (smOut) smOut.innerText = `₹${Number(data.today?.moneySpent ?? data.today?.purchases?.total ?? 0).toFixed(2)}`;
    if (smSales) smSales.innerText = `₹${Number(m.revenue || 0).toFixed(2)}`;
    if (smOwe) smOwe.innerText = `₹${Number(data.khata?.total || 0).toFixed(2)}`;
    if (smPay) smPay.innerText = `₹${Number(Math.max(0, data.supplierOutstanding?.total || 0)).toFixed(2)}`;

    const subTxt = document.getElementById('simple-sub-banner-text');
    if (subTxt && data.subscription) {
      const s = data.subscription;
      if (Number(s.is_lifetime_free) === 1 && s.effective_status === 'lifetime_free') {
        subTxt.innerText = 'Free Forever (Platform Owner Plan)';
      } else if (s.effective_status === 'trial') {
        subTxt.innerText = `Free Trial: ${s.trial_days_remaining} day(s) left`;
      } else if (s.renewal_reminder?.dueSoon) {
        subTxt.innerText = s.renewal_reminder.message;
      } else {
        subTxt.innerText = `Plan Active: ${String(s.plan_code || 'growth').toUpperCase()}`;
      }
    }
    document.getElementById('dash-output-gst').innerText = `₹${Number(m.outputGst).toFixed(2)}`;
    document.getElementById('dash-input-gst').innerText = `₹${Number(m.inputGstITC).toFixed(2)}`;
    document.getElementById('dash-net-gst').innerText = `₹${Number(m.netGstPayable).toFixed(2)}`;
    document.getElementById('dash-month-taxable').innerText = `₹${Number(m.taxableSales).toFixed(2)}`;
    document.getElementById('dash-gst-month').innerText = m.month;

    // Khata
    const kh = data.khata;
    document.getElementById('dash-khata-total').innerText = `₹${Number(kh.total).toFixed(2)}`;
    document.getElementById('dash-khata-count').innerText = `${kh.count} Clients Pending`;

    // CRM
    const crm = data.crm || {};
    const totalLeadsCount = Number(crm.total_leads || 0);
    const wonLeadsCount = Number(crm.won_leads || 0);
    document.getElementById('dash-pipeline-val').innerText = `₹${Number(crm.total_pipeline_value || 0).toFixed(2)}`;
    document.getElementById('dash-leads-count').innerText = `${totalLeadsCount} Active Leads (${wonLeadsCount} Won)`;

    // CRM Follow-ups panel
    if (data.followUps) {
      const fu = data.followUps;
      const fuOverdue = document.getElementById('dash-fu-overdue');
      const fuToday = document.getElementById('dash-fu-today');
      const fuUpcoming = document.getElementById('dash-fu-upcoming');
      if (fuOverdue) fuOverdue.innerText = fu.overdue || 0;
      if (fuToday) fuToday.innerText = fu.today || 0;
      if (fuUpcoming) fuUpcoming.innerText = fu.upcoming || 0;
    }
    const crmTotal = document.getElementById('dash-crm-total-leads');
    const crmWon = document.getElementById('dash-crm-won-leads');
    if (crmTotal) crmTotal.innerText = totalLeadsCount;
    if (crmWon) crmWon.innerText = wonLeadsCount;

    // Communication panel
    if (data.communication) {
      const comm = data.communication;
      const waOpen = document.getElementById('dash-wa-open');
      const waUnread = document.getElementById('dash-wa-unread');
      const srPending = document.getElementById('dash-sr-pending');
      const fbLeads = document.getElementById('dash-fb-leads');
      if (waOpen) waOpen.innerText = comm.whatsappOpen;
      if (waUnread) waUnread.innerText = comm.whatsappUnread;
      if (srPending) srPending.innerText = comm.pendingServiceRequests;
      if (fbLeads) fbLeads.innerText = comm.facebookLeadsThisMonth;

      // Notification badges
      updateNavBadge('badge-whatsapp', comm.whatsappUnread + comm.whatsappOpen);
      updateNavBadge('badge-service-requests', comm.newServiceRequests);
    }

    // Bank & Cash panel
    if (data.bank) {
      const bk = data.bank;
      const bankCash = document.getElementById('dash-bank-cash');
      const bankGpay = document.getElementById('dash-bank-gpay');
      const bankTotal = document.getElementById('dash-bank-total');
      if (bankCash) bankCash.innerText = `₹${Number(bk.cash_in_hand || 0).toFixed(2)}`;
      if (bankGpay) bankGpay.innerText = `₹${Number(bk.gpay_clearing || 0).toFixed(2)}`;
      if (bankTotal) bankTotal.innerText = `₹${Number(bk.total_liquid_funds || 0).toFixed(2)}`;
    }
    if (data.supplierOutstanding) {
      const supEl = document.getElementById('dash-supplier-outstanding');
      if (supEl) supEl.innerText = `₹${Number(data.supplierOutstanding.total || 0).toFixed(2)}`;
    }

    // Trial Balance warning badge on dashboard
    if (data.trialBalance) {
      const tbBadge = document.getElementById('dash-tb-badge');
      if (tbBadge) {
        if (data.trialBalance.is_balanced) {
          tbBadge.className = 'text-[11px] px-2 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800';
          tbBadge.innerText = 'TB: Balanced';
        } else {
          tbBadge.className = 'text-[11px] px-2 py-0.5 rounded font-bold bg-rose-100 text-rose-800 flex items-center space-x-1 cursor-pointer hover:bg-rose-200 transition';
          tbBadge.innerHTML = `<i class="ph-bold ph-warning-circle"></i><span>TB Diff: ₹${Number(data.trialBalance.difference).toFixed(2)}</span>`;
          tbBadge.title = 'Trial Balance Discrepancy detected. Click to view Double-Entry Ledger.';
          tbBadge.onclick = () => { switchTab('daybook'); showDaybookSubview('trial'); };
        }
      }
    }

    // Tasks & Renewals badges
    const pendTasks = data.tasks.pending;
    const taskBadge = document.getElementById('badge-pending-tasks');
    if (taskBadge) {
      if (pendTasks > 0) {
        taskBadge.innerText = pendTasks;
        taskBadge.classList.remove('hidden');
      } else {
        taskBadge.classList.add('hidden');
      }
    }

    // Follow-up badge
    if (data.followUps) {
      const fuTotal = (data.followUps.overdue || 0) + (data.followUps.today || 0);
      updateNavBadge('badge-followups', fuTotal);
    }

    // Sync Queue
    const sq = data.syncQueue;
    document.getElementById('dash-queue-pending').innerText = sq.Pending;
    document.getElementById('dash-queue-processing').innerText = sq.Processing;
    document.getElementById('dash-queue-success').innerText = sq.Success;
    document.getElementById('dash-queue-failed').innerText = sq.Failed;
    document.getElementById('badge-queue-pending').innerText = sq.Pending + sq.Failed;

  } catch (err) {
    console.error('Failed to load dashboard:', err);
  }
}

function updateNavBadge(id, count) {
  const el = document.getElementById(id);
  if (!el) return;
  if (count > 0) {
    el.innerText = count;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

// Global Search with live dropdown
let _searchTimer = null;
async function handleGlobalSearchLive(query) {
  query = (query || '').trim();
  if (_searchTimer) clearTimeout(_searchTimer);
  const dropdown = document.getElementById('global-search-dropdown');
  if (!query || query.length < 2) {
    if (dropdown) dropdown.classList.add('hidden');
    return;
  }
  _searchTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      const resultsEl = document.getElementById('global-search-results');
      if (!resultsEl || !dropdown) return;
      if (!data.results || data.results.length === 0) {
        resultsEl.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">No results for "${query}"</div>`;
      } else {
        const typeIcon = { customer: 'ph-user', invoice: 'ph-receipt', lead: 'ph-funnel', service_request: 'ph-wrench', item: 'ph-package' };
        const typeColor = { customer: 'text-sky-600', invoice: 'text-indigo-600', lead: 'text-emerald-600', service_request: 'text-amber-600', item: 'text-purple-600' };
        resultsEl.innerHTML = data.results.map(r => `
          <button onclick="globalSearchNavigate('${r.tab}');closeGlobalSearch();"
            class="w-full text-left px-3 py-2 hover:bg-slate-50 rounded-lg flex items-center space-x-2.5 transition">
            <i class="ph-bold ${typeIcon[r.type] || 'ph-magnifying-glass'} ${typeColor[r.type] || 'text-slate-500'} text-sm flex-shrink-0"></i>
            <div class="min-w-0">
              <div class="text-xs font-semibold text-slate-800 truncate">${r.label}</div>
              <div class="text-[10px] text-slate-400 truncate">${r.sub}</div>
            </div>
          </button>`).join('');
      }
      dropdown.classList.remove('hidden');
    } catch (e) {
      console.error('Search error:', e);
    }
  }, 300);
}

function globalSearchNavigate(tab) {
  switchTab(tab);
  document.getElementById('global-search-input').value = '';
}

function closeGlobalSearch() {
  const dropdown = document.getElementById('global-search-dropdown');
  if (dropdown) dropdown.classList.add('hidden');
  const inp = document.getElementById('global-search-input');
  if (inp) inp.value = '';
}

// Close search dropdown when clicking outside
document.addEventListener('click', (e) => {
  const container = document.getElementById('global-search-input')?.closest('.relative');
  if (container && !container.contains(e.target)) closeGlobalSearch();
});


// -------------------------------------------------------------
// SETTINGS & PROFILE
// -------------------------------------------------------------
async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    appSettings = await res.json();

    document.getElementById('top-shop-name').innerText = appSettings.shop_name || 'My Business';
    const gstText = appSettings.gstin ? `GSTIN: ${appSettings.gstin}` : 'GSTIN: Configure in Settings';
    const stateText = appSettings.state_name ? ` (${appSettings.state_name})` : '';
    document.getElementById('top-gstin-display').innerText = `${gstText}${stateText}`;
    const gbpHdr = document.getElementById('gbp-hdr-shop-name');
    if (gbpHdr) gbpHdr.innerText = `• ${appSettings.shop_name || 'My Business'}`;

    const prefix = appSettings.invoice_prefix || 'INV/';
    const nextNum = appSettings.next_invoice_num || 1;
    document.getElementById('lbl-next-inv').innerText = `${prefix}${String(nextNum).padStart(4, '0')}`;
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

function populateSettingsForm() {
  if (!appSettings) return;
  document.getElementById('set-shop-name').value = appSettings.shop_name || 'My Business';
  document.getElementById('set-gstin').value = appSettings.gstin || '';
  document.getElementById('set-phone').value = appSettings.phone || '';
  if (document.getElementById('set-email')) document.getElementById('set-email').value = appSettings.email || '';
  if (document.getElementById('set-state-name')) document.getElementById('set-state-name').value = appSettings.state_name || '';
  if (document.getElementById('set-address')) document.getElementById('set-address').value = appSettings.address || '';
  if (document.getElementById('set-accounting-software')) document.getElementById('set-accounting-software').value = appSettings.accounting_software || 'universal';
  if (document.getElementById('set-accounting-webhook-url')) document.getElementById('set-accounting-webhook-url').value = appSettings.accounting_webhook_url || '';
  document.getElementById('set-tally-url').value = appSettings.tally_url || 'http://localhost:9000';
  document.getElementById('set-sales-vch-type').value = appSettings.sales_voucher_type || 'Services Sales';
  document.getElementById('set-sales-ledger').value = appSettings.sales_ledger || 'Sales Services';
  document.getElementById('set-round-off').value = appSettings.round_off_ledger || 'Rouding Off';
  document.getElementById('set-output-cgst').value = appSettings.output_cgst_ledger || 'Output CGST';
  document.getElementById('set-output-sgst').value = appSettings.output_sgst_ledger || 'Output SGST';
  document.getElementById('set-wa-phone-id').value = appSettings.wa_phone_number_id || '';
  const waTokenEl = document.getElementById('set-wa-token');
  if (waTokenEl) {
    waTokenEl.value = '';
    waTokenEl.placeholder = appSettings.wa_access_token_configured ? `Configured (${appSettings.wa_access_token_masked || '••••'}) — leave blank to keep` : 'EAABw...';
  }
  if (document.getElementById('set-fb-app-id')) document.getElementById('set-fb-app-id').value = appSettings.fb_app_id || '';
  const fbSecEl = document.getElementById('set-fb-app-secret');
  if (fbSecEl) {
    fbSecEl.value = '';
    fbSecEl.placeholder = appSettings.fb_app_secret_configured ? `Configured (${appSettings.fb_app_secret_masked || '••••'}) — leave blank to keep` : 'App Secret for Webhook Signature';
  }
  if (document.getElementById('set-fb-page-id')) document.getElementById('set-fb-page-id').value = appSettings.fb_page_id || '';
  if (document.getElementById('set-fb-daily-budget')) document.getElementById('set-fb-daily-budget').value = appSettings.fb_daily_budget || 150;
  if (document.getElementById('set-approved-daily-budget')) document.getElementById('set-approved-daily-budget').value = appSettings.approved_daily_budget || 100;
  if (document.getElementById('set-production-domain')) document.getElementById('set-production-domain').value = appSettings.production_domain || '';
  if (document.getElementById('set-default-language')) document.getElementById('set-default-language').value = appSettings.default_language || 'en';
  if (document.getElementById('set-wa-bot-enabled')) document.getElementById('set-wa-bot-enabled').checked = appSettings.wa_ai_bot_enabled !== 0;
  if (document.getElementById('set-wa-auto-greeting')) document.getElementById('set-wa-auto-greeting').checked = appSettings.wa_auto_greeting !== 0;

  // Phase 8: Meta API Versions, Marketing API & Cloud Gateway
  if (document.getElementById('set-wa-cloud-version')) document.getElementById('set-wa-cloud-version').value = appSettings.wa_cloud_api_version || 'v22.0';
  if (document.getElementById('set-fb-graph-version')) document.getElementById('set-fb-graph-version').value = appSettings.fb_graph_api_version || 'v22.0';
  if (document.getElementById('set-fb-marketing-version')) document.getElementById('set-fb-marketing-version').value = appSettings.fb_marketing_api_version || 'v22.0';
  if (document.getElementById('set-fb-ad-account-id')) document.getElementById('set-fb-ad-account-id').value = appSettings.fb_ad_account_id || '';
  if (document.getElementById('set-cloud-mode-enabled')) document.getElementById('set-cloud-mode-enabled').checked = Number(appSettings.cloud_mode_enabled || 0) === 1;
  if (document.getElementById('set-cloud-gateway-url')) document.getElementById('set-cloud-gateway-url').value = appSettings.cloud_gateway_url || '';
  const syncTokEl = document.getElementById('set-cloud-sync-token');
  if (syncTokEl) {
    syncTokEl.value = '';
    syncTokEl.placeholder = appSettings.cloud_sync_token_configured ? `Configured (${appSettings.cloud_sync_token_masked || '••••'}) — leave blank to keep` : 'Secure relay token';
  }
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const payload = {
    shop_name: document.getElementById('set-shop-name').value,
    trade_name: document.getElementById('set-shop-name').value,
    gstin: document.getElementById('set-gstin').value,
    phone: document.getElementById('set-phone').value,
    email: document.getElementById('set-email')?.value || '',
    state_name: document.getElementById('set-state-name')?.value || '',
    address: document.getElementById('set-address')?.value || '',
    accounting_software: document.getElementById('set-accounting-software')?.value || 'universal',
    accounting_webhook_url: document.getElementById('set-accounting-webhook-url')?.value || '',
    tally_url: document.getElementById('set-tally-url').value,
    sales_voucher_type: document.getElementById('set-sales-vch-type').value,
    sales_ledger: document.getElementById('set-sales-ledger').value,
    round_off_ledger: document.getElementById('set-round-off').value,
    output_cgst_ledger: document.getElementById('set-output-cgst').value,
    output_sgst_ledger: document.getElementById('set-output-sgst').value,
    wa_phone_number_id: document.getElementById('set-wa-phone-id').value,
    wa_access_token: document.getElementById('set-wa-token').value,
    fb_app_id: document.getElementById('set-fb-app-id')?.value || '',
    fb_app_secret: document.getElementById('set-fb-app-secret')?.value || '',
    fb_page_id: document.getElementById('set-fb-page-id')?.value || '',
    fb_daily_budget: parseFloat(document.getElementById('set-fb-daily-budget')?.value) || 150,
    approved_daily_budget: parseFloat(document.getElementById('set-approved-daily-budget')?.value) || 100,
    production_domain: document.getElementById('set-production-domain')?.value || '',
    default_language: document.getElementById('set-default-language')?.value || 'en',
    wa_ai_bot_enabled: document.getElementById('set-wa-bot-enabled')?.checked ? 1 : 0,
    wa_auto_greeting: document.getElementById('set-wa-auto-greeting')?.checked ? 1 : 0,
    wa_cloud_api_version: document.getElementById('set-wa-cloud-version')?.value || 'v22.0',
    fb_graph_api_version: document.getElementById('set-fb-graph-version')?.value || 'v22.0',
    fb_marketing_api_version: document.getElementById('set-fb-marketing-version')?.value || 'v22.0',
    fb_ad_account_id: document.getElementById('set-fb-ad-account-id')?.value || '',
    cloud_mode_enabled: document.getElementById('set-cloud-mode-enabled')?.checked ? 1 : 0,
    cloud_gateway_url: document.getElementById('set-cloud-gateway-url')?.value || '',
    cloud_sync_token: document.getElementById('set-cloud-sync-token')?.value || ''
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Settings successfully updated!', 'success');
      await loadSettings();
    }
  } catch (err) {
    showToast('Failed to save settings: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// GOODS & SERVICES INVENTORY CATALOG & POS SELECTION
// -------------------------------------------------------------
async function loadServices() {
  try {
    const res = await fetch('/api/services?format=full');
    const data = await res.json();
    servicesList = Array.isArray(data) ? data : (data.items || []);
    window._cachedServices = servicesList;

    const sel = document.getElementById('sel-service');
    const taskSel = document.getElementById('task-service-name');
    const leadList = document.getElementById('lead-service-list');
    const purItemSel = document.getElementById('pur-service-id');

    if (sel) {
      sel.innerHTML = '<option value="">-- Choose Master Service / Goods Item --</option>' +
        servicesList.map(s => {
          const typeBadge = s.item_type === 'good' ? `[Goods: ${s.stock_quantity || 0} ${s.unit || 'Pcs'}]` : '[Service]';
          const hsnTag = s.hsn_pending_verification ? ' [HSN Pending]' : ` [${s.sac_code || ''}]`;
          return `<option value="${s.id}">${escapeHtml(s.name)} ${typeBadge}${hsnTag} - Rs.${s.default_gross_price}</option>`;
        }).join('');
      if (servicesList.length > 0 && !sel.value) {
        sel.selectedIndex = 1;
        onServiceSelected();
      }
    }

    const posDatalist = document.getElementById('pos-catalogue-datalist');
    const purDatalist = document.getElementById('pur-catalogue-datalist');
    const dlHtml = servicesList.map(s => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.category || '')} | ${escapeHtml(s.sac_code || '')} | ${s.gst_rate}%</option>`).join('');
    if (posDatalist) posDatalist.innerHTML = dlHtml;
    if (purDatalist) purDatalist.innerHTML = dlHtml;

    if (purItemSel) {
      purItemSel.innerHTML = '<option value="">-- Choose Master Catalogue Item (Goods / Service) --</option>' +
        servicesList.map(s =>
          `<option value="${s.id}" data-cost="${s.purchase_price || s.default_gross_price || 0}" data-gst="${s.gst_rate ?? 18}" data-type="${s.item_type || 'service'}" data-unit="${escapeHtml(s.unit || 'Pcs')}">${escapeHtml(s.name)} [${s.item_type === 'good' ? 'Goods' : 'Service'} | ${escapeHtml(s.sac_code || '')}]</option>`
        ).join('');
    }

    if (taskSel) {
      taskSel.innerHTML = servicesList.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
    }

    if (leadList) {
      leadList.innerHTML = servicesList.map(s => `<option value="${s.name}">`).join('');
    }
  } catch (err) {
    console.error('Failed to load services:', err);
  }
}

function onPosSearchItemSelect() {
  const val = String(document.getElementById('pos-item-search')?.value || '').trim().toLowerCase();
  if (!val) return;
  const match = servicesList.find(s => s.name.toLowerCase() === val || String(s.sac_code || '').toLowerCase() === val)
    || servicesList.find(s => s.name.toLowerCase().includes(val));
  const sel = document.getElementById('sel-service');
  if (match && sel) {
    sel.value = String(match.id);
    onServiceSelected();
  }
}

function onPurchaseMasterItemSearch() {
  const val = String(document.getElementById('pur-item-search')?.value || '').trim().toLowerCase();
  if (!val) return;
  const match = servicesList.find(s => s.name.toLowerCase() === val || String(s.sac_code || '').toLowerCase() === val)
    || servicesList.find(s => s.name.toLowerCase().includes(val));
  const sel = document.getElementById('pur-service-id');
  if (match && sel) {
    sel.value = String(match.id);
    onPurchaseCatalogueSelected();
  }
}

function onPurchaseCatalogueSelected() {
  const sel = document.getElementById('pur-service-id');
  const id = parseInt(sel?.value || '', 10);
  const item = servicesList.find(s => s.id === id);
  if (!item) return;
  const gstEl = document.getElementById('pur-gst-rate');
  if (gstEl && Number.isFinite(Number(item.gst_rate))) {
    gstEl.value = String(item.gst_rate);
    if (typeof recalcPurchase === 'function') recalcPurchase();
  }
  const catEl = document.getElementById('pur-category');
  if (catEl) {
    catEl.value = item.item_type === 'good' ? 'Purchase Goods' : 'Purchase Services';
  }
  const unitEl = document.getElementById('pur-item-unit');
  if (unitEl && item.unit) unitEl.value = item.unit;
}

function onServiceSelected() {
  const sel = document.getElementById('sel-service');
  const servId = parseInt(sel.value);
  const s = servicesList.find(x => x.id === servId);
  const stockBadge = document.getElementById('pos-stock-badge');
  const sacLabel = document.getElementById('calc-sac-label');

  if (s) {
    const grossRateInput = document.getElementById('inp-gross-rate');
    if (grossRateInput) grossRateInput.value = s.default_gross_price;
    const calcSacEl = document.getElementById('calc-sac');
    if (calcSacEl) calcSacEl.innerText = s.sac_code || '';
    if (sacLabel) sacLabel.innerText = s.item_type === 'good' ? 'HSN Code' : 'SAC Code';
    
    if (stockBadge) {
      if (s.item_type === 'good') {
        const isLow = s.stock_quantity <= s.min_stock_alert;
        stockBadge.innerHTML = `<span class="px-2 py-0.5 rounded-full text-xs font-bold ${isLow ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'}">In Stock: ${s.stock_quantity} ${s.unit || 'Pcs'}</span>`;
        stockBadge.classList.remove('hidden');
      } else {
        stockBadge.innerHTML = `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">Online Portal Service</span>`;
        stockBadge.classList.remove('hidden');
      }
    }
    recalculateSale();
  }
}

function recalculateSale() {
  const grossRate = parseFloat(document.getElementById('inp-gross-rate').value) || 0;
  const qty = parseFloat(document.getElementById('inp-qty').value) || 1;
  const grossTotal = grossRate * qty;

  const sel = document.getElementById('sel-service');
  const servId = parseInt(sel.value);
  const s = servicesList.find(x => x.id === servId);
  const gstRate = s ? s.gst_rate : 18.0;

  let taxable = grossTotal;
  let gst = 0;
  if (gstRate > 0) {
    taxable = grossTotal / (1 + gstRate / 100);
    gst = grossTotal - taxable;
  }

  const calcTaxable = document.getElementById('calc-taxable');
  const calcGst = document.getElementById('calc-gst');
  const calcTotal = document.getElementById('calc-total');
  const lblBillSum = document.getElementById('lbl-bill-sum');

  if (calcTaxable) calcTaxable.innerText = `₹${taxable.toFixed(2)}`;
  if (calcGst) calcGst.innerText = `₹${gst.toFixed(2)} (${gstRate}%)`;
  if (calcTotal) calcTotal.innerText = `₹${grossTotal.toFixed(2)}`;
  
  if (posCart.length === 0 && lblBillSum) {
    lblBillSum.innerText = `₹${grossTotal.toFixed(2)}`;
  }
}

function openNewServiceModal() { document.getElementById('new-service-modal').classList.remove('hidden'); }
function closeNewServiceModal() { document.getElementById('new-service-modal').classList.add('hidden'); }

async function handleSaveNewService(e) {
  e.preventDefault();
  const payload = {
    name: document.getElementById('new-serv-name').value,
    sac_code: document.getElementById('new-serv-sac').value,
    gst_rate: document.getElementById('new-serv-gst').value,
    default_gross_price: document.getElementById('new-serv-price').value
  };

  try {
    const res = await fetch('/api/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Service added to catalog!', 'success');
      closeNewServiceModal();
      await loadServices();
    }
  } catch (err) {
    showToast('Failed to save service: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// DAILY SALES & FAST SERVICE POS
// -------------------------------------------------------------
function onPaymentModeChange() {
  const payMode = document.querySelector('input[name="pay-mode"]:checked')?.value;
  const bankSel = document.getElementById('sel-bank-account');
  if (bankSel) {
    if (payMode === 'Bank') bankSel.classList.remove('hidden');
    else bankSel.classList.add('hidden');
  }

  // Update visual active state on payment mode pills
  document.querySelectorAll('input[name="pay-mode"]').forEach(radio => {
    const parent = radio.closest('.pay-pill');
    if (parent) {
      if (radio.checked) parent.classList.add('pay-active');
      else parent.classList.remove('pay-active');
    }
  });
}

async function handleSaveSale(e) {
  e.preventDefault();

  const payMode = document.querySelector('input[name="pay-mode"]:checked')?.value || 'Cash';
  const bankLedger = document.getElementById('sale-bank-ledger')?.value || 'Bank of Baroda';

  let itemsToBill = [];
  if (posCart && posCart.length > 0) {
    itemsToBill = posCart.map(item => ({
      service_id: item.service_id,
      service_name: item.service_name,
      sac_code: item.sac_code,
      quantity: item.quantity,
      gross_rate: item.gross_rate,
      gst_rate: item.gst_rate,
      item_type: item.item_type,
      unit: item.unit
    }));
  } else {
    const sel = document.getElementById('sel-service');
    const servId = parseInt(sel?.value);
    const s = servicesList.find(x => x.id === servId);
    if (!s) {
      alert('Please select an item from the dropdown or click a Quick Add button to add items to the bill.');
      return;
    }
    const grossRate = parseFloat(document.getElementById('inp-gross-rate').value) || 0;
    const qty = parseFloat(document.getElementById('inp-qty').value) || 1;
    itemsToBill.push({
      service_id: s.id,
      service_name: s.name,
      sac_code: s.sac_code,
      quantity: qty,
      gross_rate: grossRate,
      gst_rate: s.gst_rate,
      item_type: s.item_type || 'service',
      unit: s.unit || 'Pcs'
    });
  }

  const isDemo = document.getElementById('pos-is-demo')?.checked ? 1 : 0;
  const payload = {
    customer_name: document.getElementById('cust-name').value.trim() || 'Walk in Customer',
    customer_phone: document.getElementById('cust-phone').value.trim(),
    customer_gstin: document.getElementById('cust-gstin').value.trim(),
    invoice_date: document.getElementById('inv-date').value,
    payment_mode: payMode,
    bank_account: bankLedger,
    notes: document.getElementById('sale-notes').value.trim(),
    is_demo: isDemo,
    items: itemsToBill
  };

  try {
    showToast(isDemo ? 'Recording Demo / Test voucher...' : 'Processing bill & queueing Tally voucher...', 'info');
    const res = await fetch('/api/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (result.success) {
      showToast(`${isDemo ? '[DEMO] ' : ''}Sale recorded! Bill #${result.invoiceNo} (₹${result.total})`, 'success');
      
      // Clear POS cart, uncheck demo box & reset customer inputs cleanly for next customer
      posCart = [];
      renderPosCart();
      if (document.getElementById('pos-is-demo')) {
        document.getElementById('pos-is-demo').checked = false;
      }
      if (document.getElementById('cust-name')) document.getElementById('cust-name').value = '';
      if (document.getElementById('cust-phone')) document.getElementById('cust-phone').value = '';
      if (document.getElementById('cust-gstin')) document.getElementById('cust-gstin').value = '';
      if (document.getElementById('sale-notes')) document.getElementById('sale-notes').value = '';

      await loadSalesList();
      await loadDashboardAnalytics();
      await loadCustomersDatalist();
      await loadServices();
      if (document.getElementById('tab-items') && !document.getElementById('tab-items').classList.contains('hidden')) {
        await loadItemsInventory();
      }

      // Open Print Modal
      openPrintModal(result.saleId);

      // Offer immediate WhatsApp sending if phone entered
      if (payload.customer_phone && !isDemo) {
        setTimeout(() => {
          if (confirm(`Would you like to send digital invoice receipt to ${payload.customer_phone} on WhatsApp now?`)) {
            sendInvoiceWhatsAppDirect(result.saleId);
          }
        }, 600);
      }
    } else {
      alert('Error creating bill: ' + (result.error || 'Failed'));
    }
  } catch (err) {
    showToast('Failed to save sale: ' + err.message, 'error');
  }
}

let currentSalesFilter = 'all';

function setSalesFilter(filter) {
  currentSalesFilter = filter;
  ['all', 'real', 'demo'].forEach(f => {
    const btn = document.getElementById(`btn-sales-filter-${f}`);
    if (btn) {
      if (f === filter) {
        btn.className = 'px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 text-indigo-700 dark:text-cyan-400 shadow-xs font-bold transition sales-flt-btn';
      } else {
        btn.className = 'px-2.5 py-1 rounded-md text-slate-600 dark:text-slate-400 hover:text-slate-900 transition sales-flt-btn';
      }
    }
  });
  loadSalesList();
}

async function loadSalesList() {
  const tbody = document.getElementById('sales-table-body');
  if (!tbody) return;
  renderLoadingState('sales-table-body', 'Loading sales invoices...');

  try {
    const res = await fetch(`/api/sales?limit=50&type=${currentSalesFilter}`);
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const sales = await res.json();

    if (!sales || sales.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10" class="py-8 text-center text-slate-400">No sales recorded matching filter (${escapeHtml(currentSalesFilter)}).</td></tr>`;
      return;
    }

    tbody.innerHTML = sales.map(s => {
      const isDemo = s.is_demo === 1;
      const typeBadge = isDemo
        ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700" title="Synthetic demo/test invoice. Isolated from real accounting.">DEMO</span>`
        : `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800" title="Real statutory business transaction.">REAL</span>`;

      // Honest Tally Status Representation (Requirement 9)
      let tallyBadge = '';
      if (s.tally_synced === 1 && s.tally_sync_mode === 'live_imported') {
        tallyBadge = `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 border border-emerald-300" title="Verified Import in TallyPrime Daybook: ${s.tally_voucher_number}"><i class="ph-bold ph-check"></i><span>In Tally: ${s.tally_voucher_number || 'Imported'}</span></span>`;
      } else if (s.tally_synced === 1 && s.tally_sync_mode === 'simulated') {
        tallyBadge = `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 border border-amber-300" title="Simulated in Web App during development. Not physically imported into TallyPrime Daybook."><i class="ph-bold ph-info"></i><span>Simulated (Not in Tally)</span></span>`;
      } else if (s.tally_synced === 0 && s.sync_error) {
        tallyBadge = `<button onclick="viewSyncFailureReason('${escapeHtml(s.sync_error)}', ${s.id})" class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300 border border-rose-300 hover:bg-rose-200 cursor-pointer" title="Click to view failure diagnostic"><i class="ph-bold ph-warning-circle"></i><span>Sync Failed</span></button>`;
      } else {
        tallyBadge = `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300" title="Pending initial sync execution"><i class="ph-bold ph-clock"></i><span>Pending Sync</span></span>`;
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
          <td class="py-3 px-3">${typeBadge}</td>
          <td class="py-3 px-4 font-bold text-slate-800 dark:text-slate-200">${s.invoice_no}</td>
          <td class="py-3 px-3 text-slate-500">${s.invoice_date}</td>
          <td class="py-3 px-4">
            <div class="font-semibold text-slate-800 dark:text-white">${escapeHtml(s.customer_name)}</div>
            ${s.customer_phone ? `<div class="text-[10px] text-slate-400 font-mono">${s.customer_phone}</div>` : ''}
          </td>
          <td class="py-3 px-3 text-slate-700 dark:text-slate-300">₹${Number(s.taxable_amount).toFixed(2)}</td>
          <td class="py-3 px-3 text-indigo-700 dark:text-indigo-400 font-medium">₹${(s.cgst_amount + s.sgst_amount + s.igst_amount).toFixed(2)}</td>
          <td class="py-3 px-3 font-bold text-slate-900 dark:text-white">₹${Number(s.total_amount).toFixed(2)}</td>
          <td class="py-3 px-3">
            <span class="text-[11px] font-medium px-2 py-0.5 rounded ${
              s.payment_mode === 'Cash' ? 'bg-emerald-50 text-emerald-700' :
              s.payment_mode === 'UPI' ? 'bg-indigo-50 text-indigo-700' :
              s.payment_mode === 'Due' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-700'
            }">${s.payment_mode}</span>
          </td>
          <td class="py-3 px-3">${tallyBadge}</td>
          <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
            <button onclick="openEditSaleModal(${s.id})" title="Edit Sale Details" class="text-blue-600 hover:text-blue-900 p-1 rounded hover:bg-blue-50">
              <i class="ph-bold ph-pencil text-base"></i>
            </button>
            <button onclick="confirmCancelSale(${s.id}, '${escapeHtml(s.invoice_no)}', ${s.total_amount})" title="Void / Cancel Invoice" class="text-rose-600 hover:text-rose-900 p-1 rounded hover:bg-rose-50">
              <i class="ph-bold ph-trash text-base"></i>
            </button>
            <button onclick="sendInvoiceWhatsAppDirect(${s.id})" title="Share Invoice on WhatsApp" class="text-emerald-600 hover:text-emerald-800 p-1 rounded hover:bg-emerald-50">
              <i class="ph-bold ph-whatsapp-logo text-base"></i>
            </button>
            <button onclick="openPrintModal(${s.id})" title="Print Receipt" class="text-indigo-600 hover:text-indigo-900 p-1 rounded hover:bg-indigo-50">
              <i class="ph-bold ph-printer text-base"></i>
            </button>
            <button onclick="window.open('/api/invoices/' + ${s.id} + '/print', '_blank')" title="View / Print Tax Invoice (A4)" class="text-indigo-600 hover:text-indigo-900 p-1 rounded hover:bg-indigo-50">
              <i class="ph-bold ph-file-text text-base"></i>
            </button>
            ${(currentTenantContext?.tenant?.accounting_software === 'tally' && s.tally_synced !== 1) ? `
              <button onclick="pushSaleToTally(${s.id}, this)" title="Push to TallyPrime" class="text-cyan-600 hover:text-cyan-900 p-1 rounded hover:bg-cyan-50">
                <i class="ph-bold ph-paper-plane-tilt text-base"></i>
              </button>` : ''}
            ${(s.payment_status !== 'Paid' && (s.balance_due > 0 || s.payment_mode === 'Due')) ? `
              <button onclick="openRecordPaymentModal(${s.id}, '${escapeHtml(s.invoice_no)}', ${s.balance_due || s.total_amount})" title="Record Invoice Payment" class="text-emerald-600 hover:text-emerald-900 p-1 rounded hover:bg-emerald-50">
                <i class="ph-bold ph-hand-coins text-base"></i>
              </button>` : ''}
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load sales:', err);
    renderErrorState('sales-table-body', err.message, 'loadSalesList', 'Sales Register');
  }
}

// -------------------------------------------------------------
// PURCHASES & EXPENSES
// -------------------------------------------------------------
function recalcPurchase() {
  const taxable = parseFloat(document.getElementById('pur-taxable').value) || 0;
  const rawRate = parseFloat(document.getElementById('pur-gst-rate').value);
  const rate = Number.isFinite(rawRate) ? rawRate : 18.0;
  const tax = (taxable * rate) / 100;
  const total = taxable + tax;
  document.getElementById('lbl-pur-total').innerText = `₹${total.toFixed(2)}`;
  document.getElementById('lbl-pur-itc').innerText = `₹${tax.toFixed(2)}`;
}

async function handleSavePurchase(e) {
  e.preventDefault();
  const purServiceId = document.getElementById('pur-service-id')?.value;
  const purQty = parseFloat(document.getElementById('pur-item-qty')?.value) || 1.0;
  const purUnit = document.getElementById('pur-item-unit')?.value || 'Pcs';

  const payload = {
    bill_no: document.getElementById('pur-bill-no').value,
    bill_date: document.getElementById('pur-date').value,
    vendor_name: document.getElementById('pur-vendor-name').value,
    vendor_gstin: document.getElementById('pur-vendor-gstin').value,
    category: document.getElementById('pur-category').value,
    payment_mode: document.getElementById('pur-payment-mode')?.value || 'Bank',
    taxable_amount: document.getElementById('pur-taxable').value,
    gst_rate: document.getElementById('pur-gst-rate').value,
    itc_eligible: 1
  };

  if (purServiceId) {
    payload.service_id = parseInt(purServiceId);
    payload.quantity = purQty;
    payload.unit = purUnit;
  }

  try {
    const res = await fetch('/api/purchases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Purchase recorded & queued for Tally sync!', 'success');
      document.getElementById('purchase-form').reset();
      recalcPurchase();
      await loadPurchasesList();
      await loadDashboardAnalytics();
      await loadServices();
      if (document.getElementById('tab-items') && !document.getElementById('tab-items').classList.contains('hidden')) {
        await loadItemsInventory();
      }
    }
  } catch (err) {
    showToast('Failed to save purchase: ' + err.message, 'error');
  }
}

function onPurchaseCategoryChange() {
  const cat = document.getElementById('pur-category')?.value;
  const itemGroup = document.getElementById('pur-item-inward-group');
  if (itemGroup) {
    if (cat === 'Purchase Goods' || cat === 'Stationery & Printing') {
      itemGroup.classList.remove('hidden');
    } else {
      itemGroup.classList.add('hidden');
    }
  }
}

async function loadPurchasesList() {
  try {
    const res = await fetch('/api/purchases');
    const purchases = await res.json();
    const container = document.getElementById('purchases-list-container');
    if (!container) return;

    if (!purchases || purchases.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">No purchase vouchers entered yet.</div>`;
      return;
    }

    container.innerHTML = purchases.map(p => `
      <div class="p-3.5 hover:bg-slate-50 transition flex justify-between items-center text-xs">
        <div>
          <div class="font-bold text-slate-800">${escapeHtml(p.vendor_name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(p.bill_no)} | ${p.bill_date} | ${escapeHtml(p.category)}</div>
        </div>
        <div class="flex items-center space-x-2">
          <div class="text-right">
            <div class="font-extrabold text-slate-900">₹${Number(p.total_amount).toFixed(2)}</div>
            <span class="text-[10px] px-1.5 py-0.2 rounded font-semibold ${p.tally_synced ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
              ${p.tally_synced ? 'Synced' : 'Pending'}
            </span>
          </div>
          <div class="flex items-center space-x-1 pl-2 border-l border-slate-200">
            <button onclick="openEditPurchaseModal(${p.id})" title="Edit Purchase" class="p-1 text-slate-500 hover:text-blue-600 rounded hover:bg-slate-100">
              <i class="ph-bold ph-pencil text-base"></i>
            </button>
            <button onclick="confirmDeletePurchase(${p.id}, '${escapeHtml(p.bill_no)}')" title="Delete Purchase" class="p-1 text-slate-500 hover:text-rose-600 rounded hover:bg-slate-100">
              <i class="ph-bold ph-trash text-base"></i>
            </button>
          </div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('Failed to load purchases:', err);
  }
}

// -------------------------------------------------------------
// CRM: LEADS MANAGEMENT (FREE NORTHEAST LEAD-GEN PHASE 1)
// -------------------------------------------------------------
let northeastGeoCache = null;

async function loadNortheastGeo() {
  if (northeastGeoCache) {
    populateLeadModalDistricts();
    return;
  }
  try {
    const res = await fetch('/api/crm/geo/northeast');
    const data = await res.json();
    if (data.success) {
      northeastGeoCache = data;
      populateLeadModalDistricts();
    }
    const campRes = await fetch('/api/crm/campaigns');
    const campData = await campRes.json();
    const dl = document.getElementById('lead-campaign-datalist');
    if (dl && campData.campaigns) {
      dl.innerHTML = campData.campaigns.map(c => `<option value="${escapeHtml(c.campaign_code)}">${escapeHtml(c.name)} (${escapeHtml(c.channel)})</option>`).join('');
    }
  } catch (err) {
    console.warn('Geo preload error:', err.message);
  }
}

function populateLeadModalDistricts() {
  const stateVal = document.getElementById('lead-inp-state')?.value || '';
  const distSel = document.getElementById('lead-inp-district');
  if (!distSel) return;
  const districts = northeastGeoCache?.districts?.[stateVal] || [];
  distSel.innerHTML = '<option value="">Select District...</option>' +
    districts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('') +
    '<option value="Other">Other District</option>';
}

function onLeadStateFilterChange() {
  const stateVal = document.getElementById('crm-lead-state-filter')?.value || 'All';
  const distFilter = document.getElementById('crm-lead-district-filter');
  if (distFilter) {
    const districts = northeastGeoCache?.districts?.[stateVal] || [];
    distFilter.innerHTML = '<option value="All">All Districts</option>' +
      districts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    distFilter.value = 'All';
  }
  applyLeadFilters();
}

function openNewLeadModal() {
  loadNortheastGeo();
  const cb = document.getElementById('lead-inp-marketing-consent');
  if (cb) cb.checked = false;
  document.getElementById('new-lead-modal').classList.remove('hidden');
}
function closeNewLeadModal() { document.getElementById('new-lead-modal').classList.add('hidden'); }

currentLeadFilter = 'All';
let currentLeadStateFilter = 'All';
let currentLeadDistrictFilter = 'All';
let currentLeadSourceFilter = 'All';
let currentLeadStatusFilter = 'All';
let currentLeadTempFilter = 'All';
let currentLeadTypeFilter = 'All';
let currentLeadDeliveryFilter = 'All';
let currentLeadFollowupFilter = null;
let currentLeadSearchText = '';
let leadSearchTimeout = null;
let activeLeadDetailCache = null;

async function handleSaveNewLead(e) {
  e.preventDefault();
  const payload = {
    customer_name: document.getElementById('lead-inp-name').value.trim(),
    phone: document.getElementById('lead-inp-phone').value.trim(),
    whatsapp_number: (document.getElementById('lead-inp-whatsapp')?.value || '').trim(),
    email: (document.getElementById('lead-inp-email')?.value || '').trim(),
    state: document.getElementById('lead-inp-state')?.value || '',
    district: document.getElementById('lead-inp-district')?.value || '',
    location: (document.getElementById('lead-inp-location')?.value || '').trim(),
    service_interested: document.getElementById('lead-inp-service').value.trim(),
    item_type: document.getElementById('lead-inp-item-type')?.value || '',
    delivery_type: document.getElementById('lead-inp-delivery-type')?.value || 'online',
    source: document.getElementById('lead-inp-source').value,
    lead_score_category: document.getElementById('lead-inp-temperature')?.value || '',
    campaign_name: (document.getElementById('lead-inp-campaign')?.value || '').trim(),
    status: document.getElementById('lead-inp-status')?.value || 'New',
    assigned_to: (document.getElementById('lead-inp-assigned-to')?.value || '').trim(),
    next_follow_up_date: document.getElementById('lead-inp-followup-date')?.value || '',
    expected_value: parseFloat(document.getElementById('lead-inp-value')?.value || 0),
    notes: (document.getElementById('lead-inp-notes')?.value || '').trim(),
    marketing_consent: document.getElementById('lead-inp-marketing-consent')?.checked ? 1 : 0,
    consent_source: document.getElementById('lead-inp-marketing-consent')?.checked ? 'Manual Lead Opt-in Checkbox' : 'None'
  };

  try {
    const res = await fetch('/api/crm/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (result.duplicate) {
      alert(`Duplicate Lead Notice:\n${result.message}`);
      await loadCrmLeads();
      return;
    }

    if (result.success) {
      showToast(`Lead captured (${result.category || 'Warm'} • ${result.item_type || 'service'})!`, 'success');
      closeNewLeadModal();
      e.target.reset();
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
      await loadPipelineKanban();
      await loadDashboardAnalytics();
    } else {
      showToast('Error saving lead: ' + (result.error || 'Unknown error'), 'error');
    }
  } catch (err) {
    showToast('Failed to save lead: ' + err.message, 'error');
  }
}

function debounceFilterLeads() {
  clearTimeout(leadSearchTimeout);
  leadSearchTimeout = setTimeout(() => {
    currentLeadSearchText = (document.getElementById('crm-lead-search')?.value || '').trim();
    loadCrmLeads();
  }, 300);
}

function applyLeadFilters() {
  currentLeadStatusFilter = document.getElementById('crm-lead-status-filter')?.value || 'All';
  currentLeadSourceFilter = document.getElementById('crm-lead-source-filter')?.value || 'All';
  currentLeadStateFilter = document.getElementById('crm-lead-state-filter')?.value || 'All';
  currentLeadDistrictFilter = document.getElementById('crm-lead-district-filter')?.value || 'All';
  currentLeadTempFilter = document.getElementById('crm-lead-temp-filter')?.value || 'All';
  currentLeadTypeFilter = document.getElementById('crm-lead-type-filter')?.value || 'All';
  currentLeadDeliveryFilter = document.getElementById('crm-lead-delivery-filter')?.value || 'All';
  currentLeadFollowupFilter = null;
  loadCrmLeads();
}

function setLeadStatusFilter(status) {
  currentLeadStatusFilter = status;
  currentLeadTempFilter = 'All';
  currentLeadFollowupFilter = null;
  const statusEl = document.getElementById('crm-lead-status-filter');
  if (statusEl) statusEl.value = status;
  const tempEl = document.getElementById('crm-lead-temp-filter');
  if (tempEl) tempEl.value = 'All';
  updateQuickFilterPillStyles(status);
  loadCrmLeads();
}

function setLeadTempFilter(temp) {
  currentLeadTempFilter = temp;
  currentLeadStatusFilter = 'All';
  currentLeadFollowupFilter = null;
  const tempEl = document.getElementById('crm-lead-temp-filter');
  if (tempEl) tempEl.value = temp;
  updateQuickFilterPillStyles(temp);
  loadCrmLeads();
}

function setLeadFollowupFilter(type) {
  currentLeadFollowupFilter = type; // 'today' or 'overdue'
  currentLeadStatusFilter = 'All';
  const statusEl = document.getElementById('crm-lead-status-filter');
  if (statusEl) statusEl.value = 'All';
  updateQuickFilterPillStyles(type);
  loadCrmLeads();
}

function updateQuickFilterPillStyles(activeKey) {
  document.querySelectorAll('.lead-flt').forEach(btn => {
    btn.classList.remove('bg-indigo-600', 'text-white', 'bg-amber-600', 'bg-rose-600');
  });
  if (activeKey === 'All' || activeKey === 'flt-pill-all') {
    const el = document.getElementById('flt-pill-all');
    if (el) { el.classList.add('bg-indigo-600', 'text-white'); }
  } else if (activeKey === 'today') {
    const el = document.getElementById('flt-pill-today');
    if (el) { el.classList.add('bg-amber-600', 'text-white'); }
  } else if (activeKey === 'overdue') {
    const el = document.getElementById('flt-pill-overdue');
    if (el) { el.classList.add('bg-rose-600', 'text-white'); }
  }
}

async function loadLeadGenPhase1Analytics() {
  try {
    const res = await fetch('/api/crm/dashboard');
    const data = await res.json();
    if (!data.success || !data.reporting) return;
    const r = data.reporting;

    // Overdue banner
    const banner = document.getElementById('crm-overdue-alert-banner');
    const alertText = document.getElementById('crm-overdue-alert-text');
    const ov = r.conversionMetrics?.overdueFollowUps || 0;
    const td = r.conversionMetrics?.dueTodayFollowUps || 0;
    if (banner && alertText) {
      if (ov > 0 || td > 0) {
        banner.classList.remove('hidden');
        alertText.innerText = `Follow-up SLA Alert: ${ov} Overdue follow-up(s) and ${td} Due Today.`;
      } else {
        banner.classList.add('hidden');
      }
    }

    const srcEl = document.getElementById('lead-rpt-sources');
    if (srcEl) {
      const topSrc = (r.bySourceGroup || []).filter(s => s.count > 0);
      srcEl.innerHTML = topSrc.length
        ? topSrc.map(s => `<div class="flex justify-between"><span>${escapeHtml(s.source)}</span><span class="font-bold">${s.count} (${s.converted} won)</span></div>`).join('')
        : '<span class="text-slate-400">No leads yet</span>';
    }

    const stEl = document.getElementById('lead-rpt-states');
    if (stEl) {
      const activeStates = (r.byState || []).filter(s => s.count > 0).slice(0, 5);
      stEl.innerHTML = activeStates.length
        ? activeStates.map(s => `<div class="flex justify-between"><span>${escapeHtml(s.state)}</span><span class="font-bold">${s.count}</span></div>`).join('')
        : '<span class="text-slate-400">Assam & NE</span>';
    }

    const catEl = document.getElementById('lead-rpt-categories');
    if (catEl) {
      const svc = (r.byItemType || []).find(x => x.item_type === 'service') || { count: 0 };
      const good = (r.byItemType || []).find(x => x.item_type === 'good') || { count: 0 };
      const onl = (r.byDelivery || []).find(x => x.delivery_type === 'online') || { count: 0 };
      const loc = (r.byDelivery || []).find(x => x.delivery_type === 'local') || { count: 0 };
      catEl.innerHTML = `
        <div class="flex justify-between"><span>Services</span><span class="font-bold text-indigo-600">${svc.count}</span></div>
        <div class="flex justify-between"><span>Physical Goods</span><span class="font-bold text-emerald-600">${good.count}</span></div>
        <div class="flex justify-between text-[10px] text-slate-500 pt-0.5 border-t border-slate-100 dark:border-slate-800"><span>Online: ${onl.count}</span><span>Local: ${loc.count}</span></div>
      `;
    }

    const campEl = document.getElementById('lead-rpt-campaigns');
    if (campEl) {
      const camps = (r.byCampaign || []).slice(0, 4);
      campEl.innerHTML = camps.length
        ? camps.map(c => `<div class="flex justify-between"><span class="truncate max-w-[110px]">${escapeHtml(c.campaign)}</span><span class="font-bold">${c.count}</span></div>`).join('')
        : '<span class="text-slate-400">Organic / Direct</span>';
    }

    const convEl = document.getElementById('lead-rpt-conversion');
    if (convEl) {
      const cm = r.conversionMetrics || {};
      const cs = r.consentSummary || {};
      convEl.innerHTML = `
        <div class="flex justify-between"><span>Conv. Rate</span><span class="font-black text-emerald-600">${cm.conversionRate || 0}% (${cm.convertedLeads || 0}/${cm.totalLeads || 0})</span></div>
        <div class="flex justify-between"><span>Opted-In / Out</span><span class="font-bold">${cs.marketingOptedIn || 0} / ${cs.optedOut || 0}</span></div>
        <div class="text-[10px] text-slate-400">No Auto Opt-In Enforced</div>
      `;
    }
  } catch (err) {
    console.warn('Lead phase1 analytics load failed:', err.message);
  }
}

async function loadCrmLeads() {
  try {
    const params = new URLSearchParams();
    if (currentLeadSearchText) params.append('search', currentLeadSearchText);
    if (currentLeadStatusFilter && currentLeadStatusFilter !== 'All') params.append('status', currentLeadStatusFilter);
    if (currentLeadSourceFilter && currentLeadSourceFilter !== 'All') params.append('source', currentLeadSourceFilter);
    if (currentLeadStateFilter && currentLeadStateFilter !== 'All') params.append('state', currentLeadStateFilter);
    if (currentLeadDistrictFilter && currentLeadDistrictFilter !== 'All') params.append('district', currentLeadDistrictFilter);
    if (currentLeadTempFilter && currentLeadTempFilter !== 'All') params.append('score_category', currentLeadTempFilter);
    if (currentLeadTypeFilter && currentLeadTypeFilter !== 'All') params.append('item_type', currentLeadTypeFilter);
    if (currentLeadDeliveryFilter && currentLeadDeliveryFilter !== 'All') params.append('delivery_type', currentLeadDeliveryFilter);

    const url = `/api/crm/leads?${params.toString()}`;
    const res = await fetch(url);
    allLeadsCache = await res.json();
    const tbody = document.getElementById('crm-leads-table-body');
    if (!tbody) return;

    let displayLeads = allLeadsCache || [];

    if (currentLeadFollowupFilter === 'today') {
      displayLeads = displayLeads.filter(l => l.is_due_today === 1);
    } else if (currentLeadFollowupFilter === 'overdue') {
      displayLeads = displayLeads.filter(l => l.is_overdue === 1);
    }

    if (displayLeads.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">No leads match the active search or filter criteria.</td></tr>`;
      return;
    }

    tbody.innerHTML = displayLeads.map(l => {
      const statusColor =
        l.status === 'Converted' || l.status === 'Won' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' :
        l.status === 'Lost' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' :
        l.status === 'Quotation sent' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' :
        l.status === 'Interested' ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300' :
        l.status === 'Contacted' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300' :
        l.status === 'Follow-up required' ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300' :
        'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300';

      const tempCat = l.lead_score_category || 'Warm';
      const tempBadge =
        tempCat === 'Hot' ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">Hot</span>' :
        tempCat === 'Cold' ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800">Cold</span>' :
        '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">Warm</span>';

      const consentBadge = l.opt_out === 1
        ? '<span class="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-700">Opted-Out</span>'
        : (l.marketing_consent === 1
          ? '<span class="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-100 text-emerald-700">Marketing Opt-In</span>'
          : '<span class="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-100 text-slate-500">Service Only</span>');

      const phoneClean = (l.phone || '').replace(/\D/g, '');
      const waClean = (l.whatsapp_number || l.phone || '').replace(/\D/g, '');
      const waMsg = encodeURIComponent(`Hello ${l.customer_name || ''}, thank you for contacting ${appSettings.shop_name || 'us'} regarding ${l.service_interested || 'our services'}. How may we assist you?`);

      let followupBadge = `<span class="text-slate-400 text-[11px]">None</span>`;
      if (l.status === 'Converted' || l.status === 'Won') {
        followupBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">✓ Converted</span>`;
      } else if (l.is_overdue) {
        followupBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300 flex items-center space-x-1 inline-flex"><i class="ph-bold ph-warning-circle"></i><span>Overdue: ${l.next_follow_up_date}</span></span>`;
      } else if (l.is_due_today) {
        followupBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 flex items-center space-x-1 inline-flex"><i class="ph-bold ph-calendar-check"></i><span>Due Today</span></span>`;
      } else if (l.next_follow_up_date) {
        followupBadge = `<span class="text-slate-700 dark:text-slate-300 font-medium text-[11px]">${l.next_follow_up_date}</span>`;
      }

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
          <td class="py-3 px-4">
            <div class="flex items-center space-x-2">
              <span class="text-[10px] font-mono bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-400">#${l.id}</span>
              <span class="font-bold text-slate-800 dark:text-white cursor-pointer hover:text-indigo-600 dark:hover:text-cyan-400" onclick="openLeadDetail(${l.id})">${escapeHtml(l.customer_name)}</span>
            </div>
            <div class="text-[10px] text-slate-400 font-normal pl-6">
              <i class="ph-bold ph-map-pin"></i> ${escapeHtml(l.district ? l.district + ', ' : '')}${escapeHtml(l.state || 'General')}
            </div>
          </td>
          <td class="py-3 px-3">
            <div class="font-mono text-slate-900 dark:text-slate-100 font-semibold">${escapeHtml(l.phone || '')}</div>
            <div class="flex items-center space-x-2 mt-0.5 text-[11px]">
              ${phoneClean ? `<a href="tel:${phoneClean}" class="text-blue-600 dark:text-blue-400 hover:underline flex items-center space-x-0.5"><i class="ph-bold ph-phone"></i><span>Call</span></a>` : ''}
              ${(waClean && l.opt_out !== 1) ? `<a href="https://wa.me/91${waClean.slice(-10)}?text=${waMsg}" target="_blank" title="Open Free WhatsApp Business App Chat" class="text-emerald-600 dark:text-emerald-400 hover:underline flex items-center space-x-0.5"><i class="ph-bold ph-whatsapp-logo"></i><span>WA App</span></a>` : ''}
            </div>
            <div class="mt-0.5">${consentBadge}</div>
          </td>
          <td class="py-3 px-3">
            <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(l.service_interested || 'General Inquiry')}</div>
            <div class="text-[10px] text-slate-400 flex flex-wrap items-center gap-1 mt-0.5">
              <span class="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.2 rounded font-semibold">${l.item_type === 'good' ? 'Goods' : 'Service'} • ${l.delivery_type === 'local' ? 'Local' : 'Online'}</span>
              <span class="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.2 rounded font-medium">${escapeHtml(l.source || 'Manual')}</span>
              ${l.campaign_name ? `<span class="bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 px-1.5 py-0.2 rounded font-mono">${escapeHtml(l.campaign_name)}</span>` : ''}
            </div>
          </td>
          <td class="py-3 px-3">
            <div class="flex flex-col items-start space-y-1">
              ${tempBadge}
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${statusColor}">${escapeHtml(l.status)}</span>
            </div>
          </td>
          <td class="py-3 px-3">
            ${followupBadge}
          </td>
          <td class="py-3 px-3 font-bold text-slate-900 dark:text-white font-mono">
            ₹${Number(l.expected_value || 0).toFixed(2)}
          </td>
          <td class="py-3 px-4 text-right space-x-1">
            <button onclick="openLeadDetail(${l.id})" title="View Lead 360 & Timeline" class="bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900 text-indigo-700 dark:text-indigo-300 px-2 py-1 rounded text-xs font-semibold inline-flex items-center space-x-1">
              <i class="ph-bold ph-eye"></i>
              <span>View</span>
            </button>
            ${l.status !== 'Converted' ? `
              <button onclick="openConvertLeadModal(${l.id})" title="Convert to Customer" class="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 px-2 py-1 rounded text-xs font-semibold inline-flex items-center space-x-1">
                <i class="ph-bold ph-user-check"></i>
                <span>Convert</span>
              </button>
            ` : ''}
            <button onclick="deleteLead(${l.id})" title="Delete Lead" class="text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1 rounded inline-flex">
              <i class="ph-bold ph-trash text-sm"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load leads:', err);
  }
}

// -------------------------------------------------------------
// LEAD 360 MODAL, CONSENT & FOLLOW-UP TIMELINE
// -------------------------------------------------------------

async function openLeadDetail(leadId) {
  try {
    const res = await fetch(`/api/crm/leads/${leadId}`);
    const data = await res.json();
    if (!data.id) {
      showToast('Lead details not found', 'error');
      return;
    }

    activeLeadDetailCache = data;

    document.getElementById('lead-360-id').innerText = `#${data.id}`;
    document.getElementById('lead-360-name').innerText = data.customer_name || 'Prospect';
    document.getElementById('lead-360-status-badge').innerText = data.status || 'New';

    const tempEl = document.getElementById('lead-360-temp-badge');
    if (tempEl) {
      const cat = data.lead_score_category || 'Warm';
      tempEl.innerText = `${cat} (Score: ${data.lead_score || 50})`;
      tempEl.className = cat === 'Hot'
        ? 'px-2 py-0.5 rounded font-bold bg-rose-100 text-rose-800'
        : (cat === 'Cold' ? 'px-2 py-0.5 rounded font-bold bg-sky-100 text-sky-800' : 'px-2 py-0.5 rounded font-bold bg-amber-100 text-amber-800');
    }

    const typeEl = document.getElementById('lead-360-type-badge');
    if (typeEl) {
      typeEl.innerText = `${data.item_type === 'good' ? 'Physical Goods' : 'Service'} • ${data.category || 'General'} (${data.delivery_type === 'local' ? 'Local' : 'Online'})`;
    }

    const campEl = document.getElementById('lead-360-campaign-badge');
    if (campEl) {
      campEl.innerText = data.campaign_name || data.utm_campaign || 'Organic / Direct';
    }

    const consentEl = document.getElementById('lead-360-consent-badge');
    if (consentEl) {
      if (data.opt_out === 1) {
        consentEl.innerText = 'Opted-Out (Blocked)';
        consentEl.className = 'px-2 py-0.5 rounded font-bold bg-rose-600 text-white';
      } else if (data.marketing_consent === 1) {
        consentEl.innerText = 'Marketing Opted-In';
        consentEl.className = 'px-2 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800';
      } else {
        consentEl.innerText = 'Service Only (No Promo Consent)';
        consentEl.className = 'px-2 py-0.5 rounded font-bold bg-slate-200 text-slate-700';
      }
    }

    const phoneClean = (data.phone || '').replace(/\D/g, '');
    const waClean = (data.whatsapp_number || data.phone || '').replace(/\D/g, '');

    document.getElementById('lead-360-phone-display').innerText = data.phone || 'No phone';
    document.getElementById('lead-360-wa-display').innerText = data.whatsapp_number ? `WA: ${data.whatsapp_number}` : 'WA: Same as Mobile';

    const callBtn = document.getElementById('lead-360-call-btn');
    if (callBtn) {
      if (phoneClean) {
        callBtn.href = `tel:${phoneClean}`;
        callBtn.classList.remove('hidden');
      } else {
        callBtn.classList.add('hidden');
      }
    }

    const waBtn = document.getElementById('lead-360-wa-btn');
    if (waBtn) {
      if (waClean && data.opt_out !== 1) {
        const msg = encodeURIComponent(`Hello ${data.customer_name || ''}, thank you for contacting ${appSettings.shop_name || 'us'} regarding ${data.service_interested || 'our services'}.`);
        waBtn.href = `https://wa.me/91${waClean.slice(-10)}?text=${msg}`;
        waBtn.classList.remove('hidden');
      } else {
        waBtn.classList.add('hidden');
      }
    }

    document.getElementById('lead-360-service').innerText = data.service_interested || '-';
    document.getElementById('lead-360-source').innerText = data.source || '-';
    document.getElementById('lead-360-value').innerText = `₹${Number(data.expected_value || 0).toFixed(2)}`;
    document.getElementById('lead-360-assigned').innerText = data.assigned_to || 'Unassigned';
    document.getElementById('lead-360-location').innerText = `${data.district ? data.district + ', ' : ''}${data.state || 'Assam'}`.trim() || '-';
    document.getElementById('lead-360-email').innerText = data.email || 'None';
    document.getElementById('lead-360-created').innerText = (data.created_at || '').slice(0, 16);
    document.getElementById('lead-360-next-followup').innerText = data.next_follow_up_date || 'None scheduled';

    const convBanner = document.getElementById('lead-360-conversion-banner');
    const convBtn = document.getElementById('lead-360-convert-action-btn');
    if (data.status === 'Converted' && data.converted_customer_id) {
      convBanner.classList.remove('hidden');
      document.getElementById('lead-360-converted-cid').innerText = `Customer ID #${data.converted_customer_id}`;
      document.getElementById('lead-360-converted-desc').innerText = `Converted at ${data.converted_at || ''}. Customer profile: ${data.converted_customer?.name || data.customer_name}`;
      if (convBtn) convBtn.classList.add('hidden');
    } else {
      convBanner.classList.add('hidden');
      if (convBtn) convBtn.classList.remove('hidden');
    }

    const listEl = document.getElementById('lead-360-followup-list');
    const followUps = data.follow_ups || [];
    if (followUps.length === 0) {
      listEl.innerHTML = `<div class="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-lg text-center text-slate-400">No follow-ups recorded yet.</div>`;
    } else {
      listEl.innerHTML = followUps.map(f => {
        const isDone = f.status === 'Completed';
        return `
          <div class="p-2.5 rounded-lg border ${isDone ? 'bg-slate-50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-800' : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40'} flex justify-between items-start text-xs">
            <div class="space-y-1">
              <div class="flex items-center space-x-2">
                <span class="font-bold text-slate-800 dark:text-white font-mono">${f.follow_up_date}</span>
                <span class="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">${escapeHtml(f.contact_method || 'Phone call')}</span>
                <span class="px-1.5 py-0.2 rounded text-[10px] font-bold ${isDone ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${escapeHtml(f.status)}</span>
                ${f.outcome ? `<span class="text-[10px] text-slate-500 font-semibold">• Outcome: ${escapeHtml(f.outcome)}</span>` : ''}
              </div>
              <p class="text-slate-700 dark:text-slate-300 text-[11px]">${escapeHtml(f.notes || f.completed_notes || 'No discussion notes recorded')}</p>
            </div>
            ${!isDone ? `
              <button onclick="handleCompleteFollowUp(${f.id})" class="text-[10px] font-bold px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white shadow flex-shrink-0">
                Mark Done
              </button>
            ` : ''}
          </div>
        `;
      }).join('');
    }

    document.getElementById('followup-lead-id').value = data.id;
    const today = new Date().toISOString().split('T')[0];
    document.getElementById('followup-date').value = today;
    document.getElementById('followup-notes').value = '';

    loadLeadQuickReplies(data.id);
    openModal('modal-lead-detail');
  } catch (err) {
    showToast('Failed to load lead details: ' + err.message, 'error');
  }
}

async function updateLeadTemperatureFromDetail(temp) {
  if (!activeLeadDetailCache?.id) return;
  try {
    const res = await fetch(`/api/crm/leads/${activeLeadDetailCache.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lead_score_category: temp })
    });
    const r = await res.json();
    if (r.success) {
      showToast(`Lead priority updated to ${temp}`, 'success');
      await openLeadDetail(activeLeadDetailCache.id);
      await loadCrmLeads();
    }
  } catch (err) {
    showToast('Failed to update priority: ' + err.message, 'error');
  }
}

async function updateLeadConsentFromDetail(action) {
  if (!activeLeadDetailCache?.id) return;
  try {
    const res = await fetch(`/api/crm/leads/${activeLeadDetailCache.id}/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, channel: 'LEAD_360_PANEL' })
    });
    const r = await res.json();
    if (r.success) {
      showToast(r.message, action === 'OPT_OUT' ? 'info' : 'success');
      await openLeadDetail(activeLeadDetailCache.id);
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
    }
  } catch (err) {
    showToast('Consent update failed: ' + err.message, 'error');
  }
}

async function handleScheduleLeadFollowup(e) {
  e.preventDefault();
  const leadId = document.getElementById('followup-lead-id').value;
  const followUpDate = document.getElementById('followup-date').value;
  const contactMethod = document.getElementById('followup-method').value;
  const outcome = document.getElementById('followup-outcome').value;
  const notes = document.getElementById('followup-notes').value.trim();

  try {
    const res = await fetch('/api/crm/follow-ups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lead_id: parseInt(leadId),
        follow_up_date: followUpDate,
        contact_method: contactMethod,
        outcome: outcome,
        notes: notes
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Follow-up recorded successfully!', 'success');
      await openLeadDetail(leadId);
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
      await loadPipelineKanban();
    } else {
      showToast('Error: ' + (result.error || 'Failed to save follow-up'), 'error');
    }
  } catch (err) {
    showToast('Failed to schedule follow-up: ' + err.message, 'error');
  }
}

async function handleCompleteFollowUp(followUpId) {
  const notes = prompt('Enter notes or outcome for this completed follow-up:', 'Follow-up discussion completed successfully.');
  if (notes === null) return;

  try {
    const res = await fetch(`/api/crm/follow-ups/${followUpId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes, outcome: 'Completed' })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Follow-up marked as completed!', 'success');
      const curId = document.getElementById('followup-lead-id').value;
      if (curId) await openLeadDetail(curId);
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
    } else {
      showToast('Error: ' + (result.error || 'Failed'), 'error');
    }
  } catch (err) {
    showToast('Failed to complete follow-up: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// LEAD CONVERSION (INTO EXISTING OR NEW CUSTOMER PROFILE)
// -------------------------------------------------------------

function openConvertLeadModalFromDetail() {
  const leadId = document.getElementById('followup-lead-id').value;
  closeModal('modal-lead-detail');
  openConvertLeadModal(leadId);
}

async function openConvertLeadModal(leadId) {
  try {
    const res = await fetch(`/api/crm/leads/${leadId}`);
    const lead = await res.json();
    if (!lead || !lead.id) {
      showToast('Lead not found', 'error');
      return;
    }

    document.getElementById('convert-lead-id').value = lead.id;
    document.getElementById('convert-lead-name').innerText = lead.customer_name;
    document.getElementById('convert-lead-phone').innerText = lead.phone || 'No phone';
    document.getElementById('convert-lead-service').innerText = lead.service_interested || 'General Service';

    document.getElementById('convert-new-name').value = lead.customer_name || '';
    document.getElementById('convert-new-phone').value = lead.phone || '';
    document.getElementById('convert-new-whatsapp').value = lead.whatsapp_number || lead.phone || '';
    document.getElementById('convert-new-email').value = lead.email || '';
    document.getElementById('convert-new-state').value = lead.state || 'Assam';
    document.getElementById('convert-new-credit-limit').value = 5000;
    document.getElementById('convert-notes').value = `Converted from Lead #${lead.id}: ${lead.service_interested || 'General Inquiry'}`;

    const custRes = await fetch('/api/customers');
    const customers = await custRes.json();
    const selEl = document.getElementById('convert-existing-customer-id');
    if (selEl) {
      selEl.innerHTML = '<option value="">Select existing customer to link...</option>' +
        (customers || []).map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${c.phone || 'No phone'}) - Due: ₹${Number(c.balance_due || 0).toFixed(2)}</option>`).join('');
    }

    toggleConversionMode('new');
    const rad = document.querySelector('input[name="conversion_mode"][value="new"]');
    if (rad) rad.checked = true;

    openModal('modal-convert-lead');
  } catch (err) {
    showToast('Failed to open conversion modal: ' + err.message, 'error');
  }
}

function toggleConversionMode(mode) {
  const secNew = document.getElementById('convert-section-new');
  const secExist = document.getElementById('convert-section-existing');
  if (mode === 'new') {
    secNew.classList.remove('hidden');
    secExist.classList.add('hidden');
  } else {
    secNew.classList.add('hidden');
    secExist.classList.remove('hidden');
  }
}

async function handleExecuteLeadConversion(e) {
  e.preventDefault();
  const leadId = document.getElementById('convert-lead-id').value;
  const mode = document.querySelector('input[name="conversion_mode"]:checked')?.value || 'new';
  const notes = document.getElementById('convert-notes').value.trim();

  const payload = {
    conversion_mode: mode,
    conversion_notes: notes
  };

  if (mode === 'existing') {
    const custId = document.getElementById('convert-existing-customer-id').value;
    if (!custId) {
      alert('Please select an existing customer from the dropdown.');
      return;
    }
    payload.customer_id = parseInt(custId);
  } else {
    payload.new_customer = {
      name: document.getElementById('convert-new-name').value.trim(),
      phone: document.getElementById('convert-new-phone').value.trim(),
      whatsapp_number: document.getElementById('convert-new-whatsapp').value.trim(),
      email: document.getElementById('convert-new-email').value.trim(),
      state: document.getElementById('convert-new-state').value.trim(),
      gstin: document.getElementById('convert-new-gstin').value.trim(),
      credit_limit: parseFloat(document.getElementById('convert-new-credit-limit').value || 5000),
      notes: notes
    };
  }

  try {
    const res = await fetch(`/api/crm/leads/${leadId}/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (res.status === 409 || result.duplicate) {
      alert(`Customer Duplicate Conflict:\n${result.error || 'A customer with this name or mobile number already exists.'}\n\nPlease choose "Link Existing Customer" to associate with that profile.`);
      return;
    }

    if (result.success) {
      showToast(result.message || 'Lead converted to customer successfully!', 'success');
      closeModal('modal-convert-lead');
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
      await loadCustomers();
      await loadPipelineKanban();
      await loadDashboardAnalytics();
    } else {
      showToast('Conversion failed: ' + (result.error || 'Unknown error'), 'error');
    }
  } catch (err) {
    showToast('Failed to convert lead: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// FREE MULTI-CHANNEL CAMPAIGNS MODAL
// -------------------------------------------------------------
async function openFreeCampaignsModal() {
  openModal('modal-free-campaigns');
  await loadFreeCampaigns();
}

async function loadFreeCampaigns() {
  const container = document.getElementById('free-campaigns-list');
  if (!container) return;
  try {
    const res = await fetch('/api/crm/campaigns');
    const data = await res.json();
    const camps = data.campaigns || [];
    if (!camps.length) {
      container.innerHTML = '<div class="text-slate-400 text-center py-4">No campaigns defined yet.</div>';
      return;
    }
    container.innerHTML = camps.map(c => `
      <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap justify-between items-center gap-2">
        <div>
          <div class="flex items-center space-x-2">
            <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-bold">${escapeHtml(c.campaign_code)}</span>
            <span class="font-bold text-slate-800 dark:text-white">${escapeHtml(c.name)}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">FREE • ${escapeHtml(c.channel)}</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-1">
            Category: ${escapeHtml(c.service_category)} (${c.item_type === 'good' ? 'Goods' : c.item_type}) • Delivery: ${escapeHtml(c.delivery_type)} • UTM: <code>utm_campaign=${escapeHtml(c.utm_campaign)}</code>
          </div>
        </div>
        <div class="text-right">
          <div class="font-bold text-indigo-600">${c.leads_count || 0} Leads (${c.converted_count || 0} Won)</div>
          <div class="text-[10px] text-slate-400">Hot: ${c.hot_leads_count || 0} • ₹${Number(c.pipeline_value || 0).toFixed(0)}</div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = `<div class="text-rose-500">Error loading campaigns: ${escapeHtml(err.message)}</div>`;
  }
}

async function handleCreateFreeCampaign(e) {
  e.preventDefault();
  const payload = {
    name: document.getElementById('camp-inp-name').value.trim(),
    channel: document.getElementById('camp-inp-channel').value,
    item_type: document.getElementById('camp-inp-type').value,
    delivery_type: document.getElementById('camp-inp-type').value === 'good' ? 'local' : 'online'
  };
  try {
    const res = await fetch('/api/crm/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const r = await res.json();
    if (r.success) {
      showToast(`Free campaign ${r.campaignCode} created!`, 'success');
      e.target.reset();
      await loadFreeCampaigns();
      northeastGeoCache = null;
      await loadNortheastGeo();
    } else {
      showToast(r.error || 'Failed to create campaign', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// ZOHO CRM & STANDARD CSV IMPORT / EXPORT
// -------------------------------------------------------------

function exportLeadsCsv(format = 'standard') {
  const params = new URLSearchParams();
  if (currentLeadStatusFilter && currentLeadStatusFilter !== 'All') params.append('status', currentLeadStatusFilter);
  if (currentLeadSourceFilter && currentLeadSourceFilter !== 'All') params.append('source', currentLeadSourceFilter);
  if (currentLeadStateFilter && currentLeadStateFilter !== 'All') params.append('state', currentLeadStateFilter);
  if (currentLeadSearchText) params.append('search', currentLeadSearchText);
  params.append('format', format);

  window.location.href = `/api/leads/export-csv?${params.toString()}`;
}

function openImportLeadsModal() {
  document.getElementById('import-leads-paste').value = '';
  document.getElementById('import-leads-file').value = '';
  openModal('modal-import-leads');
}

async function handleImportLeadsSubmit(e) {
  e.preventDefault();
  const fileInput = document.getElementById('import-leads-file');
  const pasteInput = document.getElementById('import-leads-paste').value.trim();
  const defaultSource = document.getElementById('import-leads-default-source').value;

  let csvContent = pasteInput;
  if (fileInput.files && fileInput.files[0]) {
    csvContent = await fileInput.files[0].text();
  }

  if (!csvContent) {
    alert('Please select a CSV file or paste CSV rows (Zoho CRM or Standard CSV) into the text area.');
    return;
  }

  try {
    // Send raw CSV directly to server-side RFC-4180 Zoho & Standard CSV mapper
    const res = await fetch('/api/leads/import-csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv_text: csvContent, default_source: defaultSource })
    });
    const result = await res.json();
    if (result.success) {
      showToast(result.message || `Import finished! ${result.imported_count} imported, ${result.updated_count} updated.`, 'success');
      closeModal('modal-import-leads');
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
      await loadPipelineKanban();
      await loadDashboardAnalytics();
    } else {
      showToast('Import failed: ' + (result.error || 'Unknown error'), 'error');
    }
  } catch (err) {
    showToast('Failed to import CSV: ' + err.message, 'error');
  }
}

async function advanceLeadStage(leadId, newStatus) {
  try {
    const res = await fetch(`/api/crm/leads/${leadId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Lead moved to ${newStatus}!`, 'success');
      await loadCrmLeads();
      await loadPipelineKanban();
      await loadDashboardAnalytics();
    }
  } catch (err) {
    showToast('Failed to update lead: ' + err.message, 'error');
  }
}

async function deleteLead(leadId) {
  if (!confirm('Are you sure you want to delete this lead?')) return;
  try {
    await fetch(`/api/crm/leads/${leadId}`, { method: 'DELETE' });
    showToast('Lead removed', 'info');
    await loadCrmLeads();
    await loadPipelineKanban();
  } catch (err) {
    showToast('Failed to delete lead: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// 7-STAGE SALES PIPELINE & CONVERSION FUNNEL
// -------------------------------------------------------------
const PIPELINE_STAGES = ['New Lead', 'Contacted', 'Interested', 'Quotation Sent', 'Negotiation', 'Won', 'Lost'];

const STAGE_CONFIG = {
  'New Lead': { colId: 'kanban-col-new-lead', cntId: 'kanban-cnt-new-lead', badgeClass: 'bg-slate-100 text-slate-800' },
  'Contacted': { colId: 'kanban-col-contacted', cntId: 'kanban-cnt-contacted', badgeClass: 'bg-blue-100 text-blue-800' },
  'Interested': { colId: 'kanban-col-interested', cntId: 'kanban-cnt-interested', badgeClass: 'bg-indigo-100 text-indigo-800' },
  'Quotation Sent': { colId: 'kanban-col-quotation-sent', cntId: 'kanban-cnt-quotation-sent', badgeClass: 'bg-amber-100 text-amber-800' },
  'Negotiation': { colId: 'kanban-col-negotiation', cntId: 'kanban-cnt-negotiation', badgeClass: 'bg-purple-100 text-purple-800' },
  'Won': { colId: 'kanban-col-won', cntId: 'kanban-cnt-won', badgeClass: 'bg-emerald-100 text-emerald-800' },
  'Lost': { colId: 'kanban-col-lost', cntId: 'kanban-cnt-lost', badgeClass: 'bg-rose-100 text-rose-800' }
};

async function loadPipelineKanban() {
  try {
    const res = await fetch('/api/crm/pipeline/analytics');
    const data = await res.json();

    if (!data.success) {
      console.error('Failed to load pipeline analytics:', data);
      return;
    }

    const summary = data.summary || {};
    if (document.getElementById('pipe-kpi-total-leads')) document.getElementById('pipe-kpi-total-leads').innerText = summary.total_leads || 0;
    if (document.getElementById('pipe-kpi-active-val')) document.getElementById('pipe-kpi-active-val').innerText = `₹${Number(summary.active_pipeline_value || 0).toFixed(2)}`;
    if (document.getElementById('pipe-kpi-won-rev')) document.getElementById('pipe-kpi-won-rev').innerText = `₹${Number(summary.won_revenue || 0).toFixed(2)}`;
    if (document.getElementById('pipe-kpi-lost-val')) document.getElementById('pipe-kpi-lost-val').innerText = `₹${Number(summary.lost_opportunities || 0).toFixed(2)}`;
    if (document.getElementById('pipe-kpi-conv-rate')) document.getElementById('pipe-kpi-conv-rate').innerText = `${summary.conversion_rate || 0.0}%`;

    // Clear all columns
    PIPELINE_STAGES.forEach(st => {
      const cfg = STAGE_CONFIG[st];
      const colEl = document.getElementById(cfg.colId);
      const cntEl = document.getElementById(cfg.cntId);
      if (colEl) colEl.innerHTML = '';
      if (cntEl) cntEl.innerText = '0';
    });

    (data.stages || []).forEach(stageObj => {
      const st = stageObj.stage;
      const cfg = STAGE_CONFIG[st];
      if (!cfg) return;

      const colEl = document.getElementById(cfg.colId);
      const cntEl = document.getElementById(cfg.cntId);
      if (cntEl) cntEl.innerText = stageObj.count;

      if (!colEl) return;

      (stageObj.leads || []).forEach(l => {
        const card = document.createElement('div');
        card.className = 'bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow transition space-y-1.5 text-xs';
        
        const scoreBadge = l.lead_score_category === 'Hot'
          ? '<span class="bg-rose-100 text-rose-700 font-bold px-1 py-0.2 rounded text-[10px]">🔥 Hot</span>'
          : (l.lead_score_category === 'Warm' ? '<span class="bg-amber-100 text-amber-700 font-bold px-1 py-0.2 rounded text-[10px]">⚡ Warm</span>' : '<span class="bg-slate-100 text-slate-600 font-bold px-1 py-0.2 rounded text-[10px]">❄️ Cold</span>');

        const nextStages = PIPELINE_STAGES.filter(s => s !== st);

        card.innerHTML = `
          <div class="flex justify-between items-start">
            <span class="font-bold text-slate-800 dark:text-slate-100 text-xs">${escapeHtml(l.customer_name)}</span>
            <span class="font-bold text-indigo-700 dark:text-cyan-400 font-mono text-[11px]">₹${Number(l.expected_value).toFixed(0)}</span>
          </div>
          <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">${escapeHtml(l.service_interested || 'Portal Assistance')}</div>
          <div class="flex items-center justify-between text-[10px]">
            <span class="text-slate-400 font-mono">${escapeHtml(l.phone || '')}</span>
            ${scoreBadge}
          </div>
          <div class="flex justify-between items-center pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[10px]">
            <select onchange="advanceLeadStage(${l.id}, this.value)" class="text-[10px] py-0.5 px-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              <option value="${st}" selected>Move...</option>
              ${nextStages.map(ns => `<option value="${ns}">${ns}</option>`).join('')}
            </select>
            ${st === 'Won' ? `
              <button onclick="convertWonLeadToPOSBill('${escapeHtml(l.customer_name)}', '${l.phone}', '${escapeHtml(l.service_interested)}', ${l.expected_value})" title="Create POS Invoice" class="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-2 py-0.5 rounded shadow">
                Bill
              </button>
            ` : ''}
          </div>
        `;
        colEl.appendChild(card);
      });
    });

  } catch (err) {
    console.error('Failed to load kanban:', err);
  }
}

async function advanceLeadStage(leadId, newStage) {
  if (!newStage) return;
  try {
    const res = await fetch(`/api/crm/leads/${leadId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStage })
    });
    const d = await res.json();
    if (d.success) {
      showToast(`Lead moved to "${newStage}" stage!`, 'success');
      loadPipelineKanban();
    } else {
      showToast(d.error || 'Failed to update stage', 'error');
    }
  } catch (err) {
    showToast('Network error updating lead stage', 'error');
  }
}

function convertWonLeadToPOSBill(custName, phone, serviceName, expectedValue) {
  switchTab('sales');
  document.getElementById('cust-name').value = custName;
  document.getElementById('cust-phone').value = phone;

  // Match service in dropdown
  const sel = document.getElementById('sel-service');
  for (let i = 0; i < sel.options.length; i++) {
    if (sel.options[i].text.toLowerCase().includes(serviceName.toLowerCase())) {
      sel.selectedIndex = i;
      onServiceSelected();
      break;
    }
  }

  if (expectedValue > 0) {
    document.getElementById('inp-gross-rate').value = expectedValue;
    recalculateSale();
  }

  showToast(`Lead converted to POS Billing! Verify details and click Save.`, 'success');
}

// -------------------------------------------------------------
// CRM FOLLOW-UP REMINDERS CONTROLLER
// -------------------------------------------------------------
let currentFollowUpFilter = 'all';

async function loadFollowUps(filter = currentFollowUpFilter) {
  currentFollowUpFilter = filter;
  try {
    const res = await fetch(`/api/crm/follow-ups?filter=${filter}`);
    const data = await res.json();
    const followUps = data.followUps || [];
    const counts = data.counts || { today: 0, overdue: 0, upcoming: 0, completed: 0, totalPending: 0 };

    if (document.getElementById('fu-cnt-today')) document.getElementById('fu-cnt-today').innerText = counts.today;
    if (document.getElementById('fu-cnt-overdue')) document.getElementById('fu-cnt-overdue').innerText = counts.overdue;
    if (document.getElementById('fu-cnt-upcoming')) document.getElementById('fu-cnt-upcoming').innerText = counts.upcoming;
    if (document.getElementById('fu-cnt-completed')) document.getElementById('fu-cnt-completed').innerText = counts.completed;

    const badge = document.getElementById('badge-today-followups');
    if (badge) {
      if (counts.today > 0) {
        badge.innerText = counts.today;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    const tbody = document.getElementById('follow-ups-table-body');
    if (!tbody) return;

    if (followUps.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">No follow-ups found for "${filter}" filter. Click "Schedule Follow-up" to add a reminder.</td></tr>`;
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);

    tbody.innerHTML = followUps.map(fu => {
      const isOverdue = fu.status === 'Pending' && fu.follow_up_date < todayStr;
      const isToday = fu.status === 'Pending' && fu.follow_up_date === todayStr;

      let statusBadge = '';
      if (fu.status === 'Completed') {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✓ Completed</span>';
      } else if (fu.status === 'Rescheduled') {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">↻ Rescheduled</span>';
      } else if (isOverdue) {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 font-bold">⚠️ Overdue</span>';
      } else if (isToday) {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 font-bold">🔔 Today</span>';
      } else {
        statusBadge = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">Pending</span>';
      }

      const priorityBadge = fu.priority === 'High'
        ? '<span class="text-rose-600 font-bold">High</span>'
        : (fu.priority === 'Low' ? '<span class="text-slate-400">Low</span>' : '<span class="text-slate-600">Normal</span>');

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition ${isOverdue ? 'bg-rose-50/30' : ''}">
          <td class="py-3 px-4 whitespace-nowrap">
            <div class="font-bold font-mono text-slate-900 dark:text-white">${fu.follow_up_date}</div>
            <div class="text-[11px] text-slate-400 font-mono">${fu.follow_up_time || '10:00'}</div>
          </td>
          <td class="py-3 px-3">
            <div class="font-bold text-slate-800 dark:text-slate-100">${escapeHtml(fu.customer_name)}</div>
            <div class="text-[11px] text-slate-500 font-mono">${escapeHtml(fu.customer_phone || 'No phone')}</div>
          </td>
          <td class="py-3 px-3">
            <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(fu.title)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(fu.service_interested || 'General Inquiry')} ${fu.notes ? '- <span class="italic text-slate-400">' + escapeHtml(fu.notes) + '</span>' : ''}</div>
          </td>
          <td class="py-3 px-3">${priorityBadge}</td>
          <td class="py-3 px-3 text-slate-700 dark:text-slate-300 font-medium">${escapeHtml(fu.assigned_to || 'Admin')}</td>
          <td class="py-3 px-3">${statusBadge}</td>
          <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
            ${fu.status === 'Pending' ? `
              <button onclick="openCompleteFollowUpModal(${fu.id})" title="Mark Complete" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-2.5 py-1 rounded shadow inline-flex items-center space-x-1">
                <i class="ph-bold ph-check"></i><span>Complete</span>
              </button>
              <button onclick="openRescheduleFollowUpModal(${fu.id})" title="Reschedule" class="bg-amber-100 hover:bg-amber-200 text-amber-800 font-bold text-xs px-2.5 py-1 rounded inline-flex items-center space-x-1">
                <i class="ph-bold ph-calendar"></i><span>Reschedule</span>
              </button>
            ` : `
              <span class="text-[11px] text-slate-400 italic">${fu.completed_notes ? escapeHtml(fu.completed_notes) : 'Finished'}</span>
            `}
          </td>
        </tr>
      `;
    }).join('');

  } catch (err) {
    console.error('Failed to load follow-ups:', err);
  }
}

function filterFollowUpsTab(filter) {
  const btns = ['all', 'today', 'overdue', 'upcoming', 'completed'];
  btns.forEach(b => {
    const el = document.getElementById(`fu-btn-filter-${b}`);
    if (el) {
      if (b === filter) {
        el.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300';
      } else {
        el.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800';
      }
    }
  });

  const sub = document.getElementById('fu-table-sub');
  if (sub) sub.innerText = `Showing ${filter} reminders`;

  loadFollowUps(filter);
}

function openNewFollowUpModal() {
  const d = new Date();
  const dateStr = d.toISOString().slice(0, 10);
  document.getElementById('fu-new-date').value = dateStr;
  document.getElementById('fu-new-cust-name').value = '';
  document.getElementById('fu-new-phone').value = '';
  document.getElementById('fu-new-service').value = '';
  document.getElementById('fu-new-title').value = '';
  document.getElementById('fu-new-notes').value = '';
  document.getElementById('modal-new-followup').classList.remove('hidden');
}

async function handleSaveFollowUp(e) {
  e.preventDefault();
  const payload = {
    customer_name: document.getElementById('fu-new-cust-name').value.trim(),
    customer_phone: document.getElementById('fu-new-phone').value.trim(),
    service_interested: document.getElementById('fu-new-service').value.trim(),
    follow_up_date: document.getElementById('fu-new-date').value,
    follow_up_time: document.getElementById('fu-new-time').value,
    title: document.getElementById('fu-new-title').value.trim(),
    priority: document.getElementById('fu-new-priority').value,
    assigned_to: document.getElementById('fu-new-assigned').value.trim() || 'Admin',
    notes: document.getElementById('fu-new-notes').value.trim()
  };

  try {
    const res = await fetch('/api/crm/follow-ups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (d.success) {
      closeModal('modal-new-followup');
      showToast(d.duplicate ? 'Duplicate follow-up already scheduled' : 'Follow-up reminder scheduled successfully!', 'success');
      loadFollowUps();
    } else {
      showToast(d.error || 'Failed to schedule follow-up', 'error');
    }
  } catch (err) {
    showToast('Network error scheduling follow-up', 'error');
  }
}

function openCompleteFollowUpModal(id) {
  document.getElementById('fu-complete-id').value = id;
  document.getElementById('fu-complete-notes').value = '';
  document.getElementById('modal-complete-followup').classList.remove('hidden');
}

async function handleConfirmCompleteFollowUp(e) {
  e.preventDefault();
  const id = document.getElementById('fu-complete-id').value;
  const notes = document.getElementById('fu-complete-notes').value.trim();

  try {
    const res = await fetch(`/api/crm/follow-ups/${id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ result: notes })
    });
    const d = await res.json();
    if (d.success) {
      closeModal('modal-complete-followup');
      showToast('Follow-up marked as completed!', 'success');
      loadFollowUps();
    } else {
      showToast(d.error || 'Failed to complete follow-up', 'error');
    }
  } catch (err) {
    showToast('Network error completing follow-up', 'error');
  }
}

function openRescheduleFollowUpModal(id) {
  document.getElementById('fu-resched-id').value = id;
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  document.getElementById('fu-resched-date').value = tomorrow;
  document.getElementById('fu-resched-reason').value = '';
  document.getElementById('modal-reschedule-followup').classList.remove('hidden');
}

async function handleConfirmRescheduleFollowUp(e) {
  e.preventDefault();
  const id = document.getElementById('fu-resched-id').value;
  const newDate = document.getElementById('fu-resched-date').value;
  const newTime = document.getElementById('fu-resched-time').value;
  const reason = document.getElementById('fu-resched-reason').value.trim();

  try {
    const res = await fetch(`/api/crm/follow-ups/${id}/reschedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_date: newDate, new_time: newTime, reason })
    });
    const d = await res.json();
    if (d.success) {
      closeModal('modal-reschedule-followup');
      showToast('Follow-up successfully rescheduled!', 'success');
      loadFollowUps();
    } else {
      showToast(d.error || 'Failed to reschedule follow-up', 'error');
    }
  } catch (err) {
    showToast('Network error rescheduling follow-up', 'error');
  }
}

// -------------------------------------------------------------
// WORK ORDERS & TASKS
// -------------------------------------------------------------
function filterCrmTasks(status) {
  currentTaskFilter = status;
  ['All', 'Pending', 'In Progress', 'Completed'].forEach(s => {
    const btn = document.getElementById(`btn-task-filter-${s}`);
    if (btn) {
      btn.className = s === status
        ? 'px-2.5 py-1 rounded font-semibold bg-indigo-600 text-white'
        : 'px-2.5 py-1 rounded font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200';
    }
  });
  loadCrmTasks();
}

async function loadCrmTasks() {
  try {
    const url = currentTaskFilter === 'All' ? '/api/crm/tasks' : `/api/crm/tasks?status=${encodeURIComponent(currentTaskFilter)}`;
    const res = await fetch(url);
    allTasksCache = await res.json();
    const container = document.getElementById('crm-tasks-container');
    if (!container) return;

    if (!allTasksCache || allTasksCache.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">No tasks found matching "${currentTaskFilter}".</div>`;
      return;
    }

    container.innerHTML = allTasksCache.map(t => {
      const statusColor =
        t.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' :
        t.status === 'In Progress' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800';

      return `
        <div class="p-3.5 hover:bg-slate-50 transition rounded-lg border border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div class="space-y-1 flex-1">
            <div class="flex items-center space-x-2">
              <span class="font-bold text-slate-800 text-sm">${t.title}</span>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${statusColor}">${t.status}</span>
              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${t.priority}</span>
            </div>
            <div class="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span><i class="ph-bold ph-user text-indigo-600"></i> ${t.customer_name}</span>
              ${t.customer_phone ? `<span><i class="ph-bold ph-phone text-slate-400"></i> ${t.customer_phone}</span>` : ''}
              <span><i class="ph-bold ph-briefcase text-slate-400"></i> ${t.service_name}</span>
              ${t.ack_number ? `<span class="bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-mono font-bold text-[10px]">Ack: ${t.ack_number}</span>` : ''}
              ${t.due_date ? `<span class="text-slate-500 font-medium">Due: ${t.due_date}</span>` : ''}
            </div>
            ${t.notes ? `<div class="text-[11px] text-slate-500 italic mt-0.5">${t.notes}</div>` : ''}
          </div>

          <div class="flex items-center space-x-1.5 self-end sm:self-center shrink-0">
            ${t.status === 'Pending' ? `
              <button onclick="updateTaskStatus(${t.id}, 'In Progress')" class="bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold px-2.5 py-1 rounded text-xs">Start</button>
            ` : ''}
            ${t.status === 'In Progress' ? `
              <button onclick="updateTaskStatus(${t.id}, 'Completed')" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold px-2.5 py-1 rounded text-xs">Done</button>
            ` : ''}
            <button onclick="notifyTaskWhatsApp(${t.id})" title="Notify on WhatsApp" class="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-2.5 py-1 rounded text-xs flex items-center space-x-1">
              <i class="ph-bold ph-whatsapp-logo text-sm"></i><span>WhatsApp</span>
            </button>
            <button onclick="deleteTask(${t.id})" title="Delete" class="text-rose-400 hover:text-rose-600 p-1 rounded"><i class="ph-bold ph-trash text-base"></i></button>
          </div>
        </div>
      `;
    }).join('');

    // Update stats
    const pend = allTasksCache.filter(x => x.status === 'Pending').length;
    const prog = allTasksCache.filter(x => x.status === 'In Progress').length;
    const comp = allTasksCache.filter(x => x.status === 'Completed').length;
    if (document.getElementById('crm-stat-pending')) document.getElementById('crm-stat-pending').innerText = pend;
    if (document.getElementById('crm-stat-progress')) document.getElementById('crm-stat-progress').innerText = prog;
    if (document.getElementById('crm-stat-completed')) document.getElementById('crm-stat-completed').innerText = comp;

  } catch (err) {
    console.error('Failed to load CRM tasks:', err);
  }
}

async function handleSaveCrmTask(e) {
  e.preventDefault();
  const payload = {
    title: document.getElementById('task-title').value,
    customer_name: document.getElementById('task-customer-name').value,
    customer_phone: document.getElementById('task-customer-phone').value,
    service_name: document.getElementById('task-service-name').value,
    priority: document.getElementById('task-priority').value,
    due_date: document.getElementById('task-due-date').value || null,
    ack_number: document.getElementById('task-ack').value || null,
    notes: document.getElementById('task-notes').value || null,
    status: 'Pending'
  };

  try {
    const res = await fetch('/api/crm/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Work task created!', 'success');
      document.getElementById('crm-task-form').reset();
      document.getElementById('task-customer-name').value = 'Walk in Customer';
      await loadCrmTasks();
      await loadDashboardAnalytics();
    }
  } catch (err) {
    showToast('Failed to save task: ' + err.message, 'error');
  }
}

async function updateTaskStatus(taskId, newStatus) {
  try {
    const res = await fetch(`/api/crm/tasks/${taskId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Task marked as ${newStatus}`, 'success');
      await loadCrmTasks();
      await loadDashboardAnalytics();
      if (newStatus === 'Completed') {
        const t = allTasksCache.find(x => x.id === taskId);
        if (t && t.customer_phone) {
          if (confirm(`Application is completed! Send completion WhatsApp notice to ${t.customer_name} (${t.customer_phone})?`)) {
            notifyTaskWhatsApp(taskId);
          }
        }
      }
    }
  } catch (err) {
    showToast('Failed to update task: ' + err.message, 'error');
  }
}

async function deleteTask(taskId) {
  if (!confirm('Are you sure you want to delete this task?')) return;
  try {
    await fetch(`/api/crm/tasks/${taskId}`, { method: 'DELETE' });
    showToast('Task removed', 'info');
    await loadCrmTasks();
    await loadDashboardAnalytics();
  } catch (err) {
    showToast('Failed to delete task: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// RENEWALS & RECURRING SERVICES
// -------------------------------------------------------------
async function loadRenewalsList() {
  try {
    const res = await fetch('/api/crm/renewals');
    allRenewalsCache = await res.json();
    const container = document.getElementById('renewals-container');
    if (!container) return;

    if (!allRenewalsCache || allRenewalsCache.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">No renewals tracked yet. Add DSC token, Trade License or Tally TSS expiry alerts above!</div>`;
      return;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    container.innerHTML = allRenewalsCache.map(r => {
      const expDate = new Date(r.expiry_date);
      expDate.setHours(0, 0, 0, 0);
      const diffDays = Math.ceil((expDate - today) / (1000 * 60 * 60 * 24));

      let badgeClass = 'bg-emerald-100 text-emerald-800';
      let statusLabel = `${diffDays} days left`;
      if (diffDays < 0) {
        badgeClass = 'bg-rose-100 text-rose-800 font-bold';
        statusLabel = `Expired (${Math.abs(diffDays)}d ago)`;
      } else if (diffDays <= 7) {
        badgeClass = 'bg-amber-100 text-amber-800 font-bold';
        statusLabel = `Expires in ${diffDays} days`;
      }

      return `
        <div class="p-3.5 hover:bg-slate-50 transition rounded-lg border border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div class="space-y-1 flex-1">
            <div class="flex items-center space-x-2">
              <span class="font-bold text-slate-800 text-sm">${r.customer_name}</span>
              <span class="text-[10px] px-2 py-0.5 rounded-full ${badgeClass}">${statusLabel}</span>
              ${r.fee > 0 ? `<span class="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">₹${r.fee}</span>` : ''}
            </div>
            <div class="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span><i class="ph-bold ph-certificate text-amber-600"></i> ${r.service_name}</span>
              <span><i class="ph-bold ph-phone text-slate-400"></i> ${r.customer_phone}</span>
              <span><i class="ph-bold ph-calendar text-slate-400"></i> Expiry: <strong>${r.expiry_date}</strong></span>
              ${r.notes ? `<span class="text-slate-500 font-mono text-[11px]">${r.notes}</span>` : ''}
            </div>
          </div>

          <div class="flex items-center space-x-1.5 self-end sm:self-center shrink-0">
            <button onclick="sendRenewalWhatsApp(${r.id})" title="Send WhatsApp Renewal Alert" class="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-2.5 py-1 rounded text-xs flex items-center space-x-1 shadow-sm">
              <i class="ph-bold ph-whatsapp-logo text-sm"></i>
              <span>Send Alert</span>
            </button>
            <button onclick="markRenewalDone(${r.id})" title="Roll Over 1 Year" class="bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-2 py-1 rounded text-xs">
              <span>Renewed</span>
            </button>
            <button onclick="deleteRenewal(${r.id})" title="Delete" class="text-rose-400 hover:text-rose-600 p-1 rounded"><i class="ph-bold ph-trash text-base"></i></button>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load renewals:', err);
  }
}

async function handleSaveRenewal(e) {
  e.preventDefault();
  const payload = {
    customer_name: document.getElementById('ren-customer-name').value,
    customer_phone: document.getElementById('ren-customer-phone').value,
    service_name: document.getElementById('ren-service-name').value,
    expiry_date: document.getElementById('ren-expiry-date').value,
    fee: document.getElementById('ren-fee').value || 0,
    notes: document.getElementById('ren-notes').value || null,
    status: 'Active'
  };

  try {
    const res = await fetch('/api/crm/renewals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Renewal alert added!', 'success');
      document.getElementById('crm-renewal-form').reset();
      await loadRenewalsList();
      await loadDashboardAnalytics();
    }
  } catch (err) {
    showToast('Failed to save renewal: ' + err.message, 'error');
  }
}

async function markRenewalDone(id) {
  const r = allRenewalsCache.find(x => x.id === id);
  if (!r) return;
  const currentExp = new Date(r.expiry_date);
  currentExp.setFullYear(currentExp.getFullYear() + 1);
  const newDateStr = currentExp.toISOString().split('T')[0];

  const promptDate = prompt(`Roll over renewal for another year? Enter new expiry date:`, newDateStr);
  if (!promptDate) return;

  try {
    const res = await fetch(`/api/crm/renewals/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiry_date: promptDate, status: 'Active' })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Renewal extended to ' + promptDate, 'success');
      await loadRenewalsList();
    }
  } catch (err) {
    showToast('Failed to update renewal: ' + err.message, 'error');
  }
}

async function deleteRenewal(id) {
  if (!confirm('Are you sure you want to remove this renewal reminder?')) return;
  try {
    await fetch(`/api/crm/renewals/${id}`, { method: 'DELETE' });
    showToast('Renewal reminder deleted', 'info');
    await loadRenewalsList();
    await loadDashboardAnalytics();
  } catch (err) {
    showToast('Failed to delete renewal: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// WHATSAPP BUSINESS PLATFORM & STAFF SHARED INBOX
// -------------------------------------------------------------

function filterWhatsAppInbox(status) {
  if (status) currentWhatsAppFilter = status;
  document.querySelectorAll('.wa-inbox-filter').forEach(btn => {
    if (btn.innerText.trim() === currentWhatsAppFilter) {
      btn.className = 'wa-inbox-filter active px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-600 text-white';
    } else {
      btn.className = 'wa-inbox-filter px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300';
    }
  });
  loadWhatsAppInbox();
}

async function loadWhatsAppInbox() {
  try {
    // 1. Load Templates into dropdown
    if (!waTemplatesCache || waTemplatesCache.length === 0) {
      const resT = await fetch('/api/whatsapp/templates');
      waTemplatesCache = await resT.json();
    }
    const sel = document.getElementById('wa-direct-template');
    if (sel && waTemplatesCache) {
      sel.innerHTML = '<option value="">-- Choose Template --</option>' +
        waTemplatesCache.map(t => `<option value="${t.id}">${escapeHtml(t.title)} [${escapeHtml(t.category)}]</option>`).join('');
    }

    // 2. Build query with status and staff filters
    const staffFilter = document.getElementById('wa-filter-staff')?.value || '';
    let queryUrl = '/api/whatsapp/conversations';
    const params = [];
    if (currentWhatsAppFilter && currentWhatsAppFilter !== 'All') {
      params.push(`status=${encodeURIComponent(currentWhatsAppFilter)}`);
    }
    if (staffFilter) {
      params.push(`assigned_to=${encodeURIComponent(staffFilter)}`);
    }
    if (params.length > 0) queryUrl += '?' + params.join('&');

    // 3. Load Threads
    const resC = await fetch(queryUrl);
    const rawC = await resC.json();
    const threads = Array.isArray(rawC) ? rawC : (rawC.conversations || []);
    const counts = rawC.counts || {};
    const container = document.getElementById('wa-threads-container');
    if (!container) return;

    // Calculate unread across all threads
    const totalUnread = (threads || []).reduce((sum, th) => sum + (th.unread_count || 0), 0);
    const badgeInbox = document.getElementById('badge-inbox-unread');
    if (badgeInbox) {
      if (totalUnread > 0) {
        badgeInbox.innerText = totalUnread;
        badgeInbox.classList.remove('hidden');
      } else {
        badgeInbox.classList.add('hidden');
      }
    }

    if (!threads || threads.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">No conversations found for current filter.</div>`;
      return;
    }

    const statusBadgeClass = {
      'New': 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300',
      'Open': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300',
      'Pending': 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-300',
      'Closed': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-400 border border-slate-300'
    };

    container.innerHTML = threads.map(th => {
      const sBadge = statusBadgeClass[th.status] || statusBadgeClass['New'];
      const isSelected = activeWhatsAppPhone === th.phone_number;
      return `
        <div onclick="selectWhatsAppThread('${escapeHtml(th.phone_number)}', '${escapeHtml(th.contact_name).replace(/'/g, "\\'")}')" class="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition border-l-4 ${isSelected ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/30' : 'border-transparent'}">
          <div class="flex justify-between items-center">
            <span class="font-bold text-slate-800 dark:text-slate-100 text-xs truncate max-w-[65%]">${escapeHtml(th.contact_name)}</span>
            <span class="text-[9px] px-1.5 py-0.2 rounded font-bold ${sBadge}">${escapeHtml(th.status || 'New')}</span>
          </div>
          <div class="flex justify-between items-center text-[10px] text-slate-400 font-mono mt-0.5">
            <span>${escapeHtml(th.phone_number)}</span>
            ${th.unread_count > 0 ? `<span class="bg-emerald-600 text-white px-1.5 py-0.2 rounded-full font-bold text-[9px]">${th.unread_count} new</span>` : ''}
          </div>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-1">${escapeHtml(th.last_message || th.last_message_body || 'No messages')}</p>
          <div class="flex justify-between items-center text-[10px] text-slate-400 pt-1.5 border-t border-slate-100 dark:border-slate-800/40 mt-1">
            <span class="truncate max-w-[60%]">👤 ${escapeHtml(th.assigned_to || 'Unassigned')}</span>
            <span>${th.last_message_time ? th.last_message_time.split('T')[0] : ''}</span>
          </div>
        </div>
      `;
    }).join('');

    // If active phone selected, reload messages
    if (activeWhatsAppPhone) {
      loadThreadMessages(activeWhatsAppPhone);
    }
  } catch (err) {
    console.error('Failed to load WhatsApp inbox:', err);
  }
}

async function selectWhatsAppThread(phone, contactName) {
  activeWhatsAppPhone = phone;
  const nameEl = document.getElementById('wa-active-contact');
  if (nameEl) nameEl.innerText = contactName || 'Client';
  const phoneEl = document.getElementById('wa-active-phone');
  if (phoneEl) phoneEl.innerText = phone;
  const directPhoneInput = document.getElementById('wa-direct-phone');
  if (directPhoneInput) directPhoneInput.value = phone;
  const leadBtn = document.getElementById('btn-chat-to-lead');
  if (leadBtn) leadBtn.classList.remove('hidden');

  await loadThreadMessages(phone);
}

async function loadThreadMessages(phone) {
  try {
    const res = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(phone)}/messages`);
    const data = await res.json();
    const messages = Array.isArray(data) ? data : (data.messages || []);
    const conv = data.conversation;
    const container = document.getElementById('wa-active-messages');
    if (!container) return;

    // Update status and staff assignment dropdowns
    if (conv) {
      const statusSelect = document.getElementById('wa-active-status');
      if (statusSelect && conv.status) statusSelect.value = conv.status;

      const staffSelect = document.getElementById('wa-active-staff');
      if (staffSelect && conv.assigned_to) staffSelect.value = conv.assigned_to;

      // Internal notes banner
      activeConversationNotes = conv.internal_notes || '';
      const banner = document.getElementById('wa-notes-banner');
      const bannerText = document.getElementById('wa-notes-banner-text');
      if (banner && bannerText) {
        if (activeConversationNotes.trim()) {
          bannerText.innerText = activeConversationNotes.split('\n').filter(Boolean).slice(-1)[0] || '';
          banner.classList.remove('hidden');
        } else {
          banner.classList.add('hidden');
        }
      }

      // Customer consent badge
      const consentBadge = document.getElementById('wa-active-consent-badge');
      if (consentBadge) {
        if (data.customer && data.customer.consent_opt_in === 1) {
          consentBadge.innerText = '✓ Opted-in';
          consentBadge.className = 'text-[9px] bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 px-1.5 py-0.2 rounded font-bold';
          consentBadge.classList.remove('hidden');
        } else if (data.customer && data.customer.consent_opt_in === 0) {
          consentBadge.innerText = '✕ Opted-out';
          consentBadge.className = 'text-[9px] bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 px-1.5 py-0.2 rounded font-bold';
          consentBadge.classList.remove('hidden');
        } else {
          consentBadge.classList.add('hidden');
        }
      }
    }

    if (!messages || messages.length === 0) {
      container.innerHTML = `<div class="p-6 text-center text-slate-400 text-xs">No message history for this contact. Compose a message below.</div>`;
      return;
    }

    container.innerHTML = messages.map(m => {
      const isOutbound = m.direction === 'outbound';
      const bubbleClass = isOutbound
        ? 'ml-auto bg-emerald-600 text-white rounded-l-lg rounded-tr-lg'
        : 'mr-auto bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-r-lg rounded-tl-lg';

      const statusIcon =
        m.status === 'read' ? '<i class="ph-bold ph-checks text-sky-300"></i>' :
        m.status === 'delivered' ? '<i class="ph-bold ph-checks text-slate-300"></i>' :
        m.status === 'sent' ? '<i class="ph-bold ph-check text-slate-300"></i>' : '';

      return `
        <div class="max-w-[85%] p-3 text-xs shadow-sm space-y-1 ${bubbleClass}">
          ${m.media_type ? `<div class="text-[10px] uppercase font-bold opacity-75 pb-0.5">📎 ${escapeHtml(m.media_type)}</div>` : ''}
          <div class="whitespace-pre-wrap leading-relaxed">${escapeHtml(m.message_body)}</div>
          <div class="flex justify-end items-center space-x-1 text-[10px] opacity-80 pt-0.5">
            <span>${m.created_at ? (m.created_at.includes('T') ? m.created_at.split('T')[1].slice(0, 5) : m.created_at) : ''}</span>
            ${isOutbound ? statusIcon : ''}
          </div>
        </div>
      `;
    }).join('');

    container.scrollTop = container.scrollHeight;
  } catch (err) {
    console.error('Failed to load thread messages:', err);
  }
}

async function handleWhatsAppStatusChange(newStatus) {
  if (!activeWhatsAppPhone) {
    showToast('Please select a conversation first', 'warning');
    return;
  }
  try {
    const res = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(activeWhatsAppPhone)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Conversation marked as ${newStatus}`, 'success');
      loadWhatsAppInbox();
    } else {
      showToast('Failed to update status: ' + (result.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Failed to update status: ' + err.message, 'error');
  }
}

async function handleWhatsAppStaffChange(newStaff) {
  if (!activeWhatsAppPhone) {
    showToast('Please select a conversation first', 'warning');
    return;
  }
  try {
    const res = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(activeWhatsAppPhone)}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assigned_to: newStaff })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Assigned to ${newStaff}`, 'success');
      loadWhatsAppInbox();
    } else {
      showToast('Failed to assign staff: ' + (result.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Failed to assign staff: ' + err.message, 'error');
  }
}

function openWhatsAppInternalNotesModal() {
  if (!activeWhatsAppPhone) {
    showToast('Please select a conversation first', 'warning');
    return;
  }
  const display = document.getElementById('wa-notes-existing-display');
  if (display) {
    display.innerText = activeConversationNotes.trim() ? activeConversationNotes : 'No notes logged for this conversation yet.';
  }
  const input = document.getElementById('wa-notes-new-input');
  if (input) input.value = '';
  openModal('modal-wa-internal-notes');
}

async function handleSaveWhatsAppInternalNote() {
  if (!activeWhatsAppPhone) return;
  const input = document.getElementById('wa-notes-new-input');
  const note = input ? input.value.trim() : '';
  if (!note) {
    alert('Please enter a note.');
    return;
  }
  try {
    const res = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(activeWhatsAppPhone)}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Internal note appended', 'success');
      closeModal('modal-wa-internal-notes');
      await loadThreadMessages(activeWhatsAppPhone);
    } else {
      showToast('Failed to save note: ' + (result.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Failed to save note: ' + err.message, 'error');
  }
}

async function toggleHumanTakeoverActiveContact() {
  if (!activeWhatsAppPhone) return;
  try {
    const res = await fetch(`/api/whatsapp/conversations/${encodeURIComponent(activeWhatsAppPhone)}/takeover`, { method: 'POST' });
    const data = await res.json();
    showToast(data.message || 'Takeover status updated', 'info');
    await loadThreadMessages(activeWhatsAppPhone);
  } catch (err) {
    showToast('Failed to toggle takeover: ' + err.message, 'error');
  }
}

// ==============================================================
// SERVICE REQUEST INTAKE & LIFECYCLE DESK
// ==============================================================

function filterServiceRequests(status) {
  currentServiceRequestFilter = status || 'All';
  document.querySelectorAll('.sr-filter-btn').forEach(btn => {
    if (btn.innerText.trim() === currentServiceRequestFilter) {
      btn.className = 'sr-filter-btn active px-3 py-1 rounded-lg text-xs font-semibold bg-teal-600 text-white';
    } else {
      btn.className = 'sr-filter-btn px-3 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
    }
  });
  loadServiceRequests();
}

async function loadServiceRequests() {
  try {
    const status = currentServiceRequestFilter !== 'All' ? currentServiceRequestFilter : '';
    const staff = document.getElementById('sr-filter-staff')?.value || '';
    const search = document.getElementById('sr-search-input')?.value || '';

    const params = [];
    if (status) params.push(`status=${encodeURIComponent(status)}`);
    if (staff) params.push(`assigned_to=${encodeURIComponent(staff)}`);
    if (search) params.push(`search=${encodeURIComponent(search)}`);
    const q = params.length > 0 ? '?' + params.join('&') : '';

    const res = await fetch(`/api/service-requests${q}`);
    const rawSr = await res.json();
    const requests = Array.isArray(rawSr) ? rawSr : (rawSr.requests || []);

    // Fetch dashboard metrics for KPIs
    try {
      const crmRes = await fetch('/api/crm/dashboard');
      const crmData = await crmRes.json();
      if (crmData && crmData.serviceRequests) {
        const srMetrics = crmData.serviceRequests;
        if (document.getElementById('sr-kpi-total')) document.getElementById('sr-kpi-total').innerText = srMetrics.total || 0;
        if (document.getElementById('sr-kpi-new')) document.getElementById('sr-kpi-new').innerText = srMetrics.new || 0;
        if (document.getElementById('sr-kpi-in-progress')) document.getElementById('sr-kpi-in-progress').innerText = (srMetrics.assigned || 0) + (srMetrics.inProgress || 0);
        if (document.getElementById('sr-kpi-completed')) document.getElementById('sr-kpi-completed').innerText = srMetrics.completed || 0;

        const badgeSr = document.getElementById('badge-sr-active');
        if (badgeSr) {
          const activeCount = (srMetrics.new || 0) + (srMetrics.assigned || 0) + (srMetrics.inProgress || 0);
          if (activeCount > 0) {
            badgeSr.innerText = activeCount;
            badgeSr.classList.remove('hidden');
          } else {
            badgeSr.classList.add('hidden');
          }
        }
      }
    } catch (_) {}

    const tbody = document.getElementById('sr-table-body');
    if (!tbody) return;

    if (!requests || requests.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400">No service requests found. Click "+ New Service Request" to record one.</td></tr>`;
      return;
    }

    const statusClasses = {
      'New': 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300',
      'Assigned': 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-300',
      'In Progress': 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-300',
      'Waiting for Customer': 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-300',
      'Completed': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300',
      'Cancelled': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-400 border border-slate-300'
    };

    const priorityClasses = {
      'Critical': 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-bold',
      'Urgent': 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-bold',
      'Normal': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
    };

    tbody.innerHTML = requests.map(r => {
      const sCls = statusClasses[r.status] || statusClasses['New'];
      const pCls = priorityClasses[r.priority] || priorityClasses['Normal'];
      const dateStr = r.created_at ? r.created_at.slice(0, 10) : '';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
          <td class="py-3 px-4 font-mono font-bold text-teal-600 dark:text-teal-400">${escapeHtml(r.request_no)}</td>
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900 dark:text-white">${escapeHtml(r.customer_name)}</div>
            <div class="text-[11px] text-slate-400 font-mono">${escapeHtml(r.customer_phone)}</div>
          </td>
          <td class="py-3 px-4">
            <div class="font-semibold text-slate-800 dark:text-slate-200">${escapeHtml(r.service_name || r.service_category)}</div>
            <div class="text-[10px] text-slate-400">${escapeHtml(r.service_category || '')}</div>
          </td>
          <td class="py-3 px-4">
            <span class="px-2 py-0.5 rounded text-[10px] ${pCls}">${escapeHtml(r.priority || 'Normal')}</span>
          </td>
          <td class="py-3 px-4">
            <span class="text-xs text-slate-700 dark:text-slate-300 font-medium">👤 ${escapeHtml(r.assigned_to || 'Unassigned')}</span>
          </td>
          <td class="py-3 px-4">
            <select onchange="quickUpdateServiceRequestStatus(${r.id}, this.value)" class="text-[11px] font-bold px-2 py-0.5 rounded ${sCls} bg-transparent cursor-pointer">
              <option value="New" ${r.status === 'New' ? 'selected' : ''}>New</option>
              <option value="Assigned" ${r.status === 'Assigned' ? 'selected' : ''}>Assigned</option>
              <option value="In Progress" ${r.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
              <option value="Waiting for Customer" ${r.status === 'Waiting for Customer' ? 'selected' : ''}>Waiting for Customer</option>
              <option value="Completed" ${r.status === 'Completed' ? 'selected' : ''}>Completed</option>
              <option value="Cancelled" ${r.status === 'Cancelled' ? 'selected' : ''}>Cancelled</option>
            </select>
          </td>
          <td class="py-3 px-4 text-slate-400 text-[11px] font-mono">${dateStr}</td>
          <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
            <button onclick="openServiceRequestDetails(${r.id})" title="View Details & History" class="p-1 text-indigo-600 hover:text-indigo-800 dark:text-cyan-400 text-xs font-bold">
              <i class="ph-bold ph-eye text-sm"></i>
            </button>
            <button onclick="openReassignServiceRequestModal(${r.id}, '${escapeHtml(r.assigned_to || '')}')" title="Reassign Staff" class="p-1 text-slate-600 hover:text-slate-800 dark:text-slate-300 text-xs font-bold">
              <i class="ph-bold ph-user-switch text-sm"></i>
            </button>
            <button onclick="openServiceRequestWhatsAppPreview(${r.id})" title="Preview WhatsApp Update" class="p-1 text-emerald-600 hover:text-emerald-800 text-xs font-bold">
              <i class="ph-bold ph-whatsapp-logo text-sm"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load service requests:', err);
  }
}

function openNewServiceRequestModal() {
  const form = document.querySelector('#modal-new-service-request form');
  if (form) form.reset();
  const dateInput = document.getElementById('sr-new-date');
  if (dateInput) dateInput.value = getLocalDateString();
  handleSrCategorySelect('GST Services');
  openModal('modal-new-service-request');
}

function handleSrCategorySelect(cat) {
  const mapping = {
    'GST Services': 'Operations Desk',
    'Income Tax & TDS': 'Operations Desk',
    'Trade License & Municipal': 'Operations Desk',
    'PAN & Aadhaar': 'Support Executive',
    'DSC & Digital Signature': 'Support Executive',
    'Company & Partnership': 'Operations Desk',
    'IT & Hardware Repair': 'Operations Desk',
    'Stationery & Printing': 'Operations Desk',
    'General Advisory': 'WhatsApp Sales Agent'
  };
  const staffInput = document.getElementById('sr-new-assigned');
  if (staffInput && mapping[cat]) staffInput.value = mapping[cat];
}

async function handleCreateServiceRequest(e) {
  e.preventDefault();
  const customer_name = document.getElementById('sr-new-cust-name').value.trim();
  const customer_phone = document.getElementById('sr-new-cust-phone').value.trim();
  const service_category = document.getElementById('sr-new-category').value;
  const service_name = document.getElementById('sr-new-service-name').value.trim();
  const priority = document.getElementById('sr-new-priority').value;
  const preferred_date = document.getElementById('sr-new-date').value;
  const assigned_to = document.getElementById('sr-new-assigned').value;
  const description = document.getElementById('sr-new-details').value.trim();

  try {
    const res = await fetch('/api/service-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name,
        customer_phone,
        service_category,
        service_name,
        priority,
        preferred_date,
        assigned_to,
        description,
        source_channel: 'Walk-in'
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Service Request ${result.serviceRequest.request_no} created!`, 'success');
      closeModal('modal-new-service-request');
      await loadServiceRequests();
    } else {
      alert('Error creating service request: ' + (result.error || 'Server error'));
    }
  } catch (err) {
    showToast('Failed to create service request: ' + err.message, 'error');
  }
}

async function openServiceRequestDetails(srId) {
  currentActiveSrId = srId;
  try {
    const res = await fetch(`/api/service-requests/${srId}`);
    const data = await res.json();
    currentActiveSrData = data;
    const sr = data.serviceRequest || data;

    document.getElementById('sr-view-no').innerText = sr.request_no;
    document.getElementById('sr-view-title').innerText = sr.service_name || sr.service_category;
    document.getElementById('sr-view-status').innerText = sr.status;
    document.getElementById('sr-view-priority').innerText = sr.priority;
    document.getElementById('sr-view-staff').innerText = sr.assigned_to || 'Unassigned';
    document.getElementById('sr-view-channel').innerText = sr.source_channel || 'System';

    document.getElementById('sr-view-cust-name').innerText = sr.customer_name;
    document.getElementById('sr-view-cust-phone').innerText = sr.customer_phone;
    document.getElementById('sr-view-pref-date').innerText = sr.preferred_date || 'None specified';

    document.getElementById('sr-view-category').innerText = sr.service_category;
    document.getElementById('sr-view-service').innerText = sr.service_name;
    document.getElementById('sr-view-created').innerText = sr.created_at ? sr.created_at.slice(0, 19).replace('T', ' ') : '-';
    document.getElementById('sr-view-completed').innerText = sr.completed_at ? sr.completed_at.slice(0, 19).replace('T', ' ') : 'Not yet completed';

    document.getElementById('sr-view-details').innerText = sr.description || 'No detailed instructions provided.';
    document.getElementById('sr-view-status-select').value = sr.status;

    // Timeline history
    const timelineEl = document.getElementById('sr-view-timeline');
    const history = data.history || [];
    if (history.length === 0) {
      timelineEl.innerHTML = `<div class="text-slate-400 text-center py-2 text-xs">No audit history recorded.</div>`;
    } else {
      timelineEl.innerHTML = history.map(h => `
        <div class="flex items-start space-x-2 text-xs border-l-2 border-indigo-400 pl-2 py-0.5">
          <div class="font-mono text-[10px] text-slate-400 shrink-0">${h.at ? h.at.slice(0, 16).replace('T', ' ') : ''}</div>
          <div>
            <span class="font-bold text-slate-800 dark:text-slate-200">[${escapeHtml(h.action || 'UPDATE')}]</span>
            <span class="text-slate-600 dark:text-slate-300">${escapeHtml(h.note || '')}</span>
            <span class="text-slate-400 font-mono text-[10px]">(${escapeHtml(h.by || 'System')})</span>
          </div>
        </div>
      `).join('');
    }

    openModal('modal-view-service-request');
  } catch (err) {
    showToast('Failed to load service request details: ' + err.message, 'error');
  }
}

async function quickUpdateServiceRequestStatus(srId, newStatus) {
  try {
    const res = await fetch(`/api/service-requests/${srId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Status updated to ${newStatus}`, 'success');
      loadServiceRequests();
    } else {
      showToast('Failed to update status: ' + (result.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Failed to update status: ' + err.message, 'error');
  }
}

async function handleUpdateServiceRequestStatusFromModal() {
  if (!currentActiveSrId) return;
  const newStatus = document.getElementById('sr-view-status-select').value;
  await quickUpdateServiceRequestStatus(currentActiveSrId, newStatus);
  await openServiceRequestDetails(currentActiveSrId);
}

function openReassignServiceRequestModal(srId, currentStaff) {
  document.getElementById('sr-reassign-id').value = srId;
  const select = document.getElementById('sr-reassign-staff');
  if (select && currentStaff) select.value = currentStaff;
  document.getElementById('sr-reassign-reason').value = '';
  openModal('modal-reassign-service-request');
}

async function handleConfirmReassignServiceRequest(e) {
  e.preventDefault();
  const srId = document.getElementById('sr-reassign-id').value;
  const assigned_to = document.getElementById('sr-reassign-staff').value;
  const reason = document.getElementById('sr-reassign-reason').value.trim();

  try {
    const res = await fetch(`/api/service-requests/${srId}/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assigned_to, reason })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Reassigned to ${assigned_to}`, 'success');
      closeModal('modal-reassign-service-request');
      await loadServiceRequests();
    } else {
      showToast('Failed to reassign: ' + (result.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Failed to reassign: ' + err.message, 'error');
  }
}

function handleOpenWhatsAppPreviewFromModal() {
  if (currentActiveSrId) {
    openServiceRequestWhatsAppPreview(currentActiveSrId);
  }
}

async function openServiceRequestWhatsAppPreview(srId) {
  try {
    const res = await fetch(`/api/service-requests/${srId}/preview-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();

    document.getElementById('sr-wa-prev-name').innerText = data.customer_name || 'Customer';
    document.getElementById('sr-wa-prev-phone').innerText = data.phone || '';
    document.getElementById('sr-wa-prev-text').value = data.preview_body || '';

    const consentTag = document.getElementById('sr-wa-prev-consent-tag');
    const banner = document.getElementById('sr-wa-prev-consent-banner');
    if (data.optedIn) {
      consentTag.innerText = '✓ Opt-in Verified';
      consentTag.className = 'text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-full font-bold';
      banner.className = 'p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800 flex items-center justify-between';
    } else {
      consentTag.innerText = '✕ Opted-out / Consent Missing';
      consentTag.className = 'text-[10px] bg-rose-600 text-white px-2 py-0.5 rounded-full font-bold';
      banner.className = 'p-3 bg-rose-50 dark:bg-rose-950/40 rounded-xl border border-rose-200 dark:border-rose-800 flex items-center justify-between';
    }

    openModal('modal-sr-whatsapp-preview');
  } catch (err) {
    showToast('Failed to load WhatsApp preview: ' + err.message, 'error');
  }
}

function copySrWhatsAppDraftText() {
  const el = document.getElementById('sr-wa-prev-text');
  if (el) {
    el.select();
    navigator.clipboard.writeText(el.value).then(() => {
      showToast('Message text copied to clipboard!', 'success');
    }).catch(() => {
      showToast('Could not copy automatically, text selected', 'info');
    });
  }
}

function onDirectTemplateSelected() {
  const selId = Number(document.getElementById('wa-direct-template').value);
  const t = waTemplatesCache.find(x => x.id === selId);
  if (!t) return;

  const contactName = document.getElementById('wa-active-contact').innerText || 'Valued Customer';
  const shopName = appSettings.shop_name || 'Our Business';
  const phone = appSettings.phone || '';

  const body = t.content
    .replace(/{{customer_name}}/gi, contactName)
    .replace(/{CustomerName}/gi, contactName)
    .replace(/{ShopName}/gi, shopName)
    .replace(/{Phone}/gi, phone);

  document.getElementById('wa-direct-text').value = body;
}

async function sendWhatsAppDirectMessage() {
  const phone = document.getElementById('wa-direct-phone').value.trim();
  const message = document.getElementById('wa-direct-text').value.trim();

  if (!phone || !message) {
    alert('Please enter a recipient phone number and message body.');
    return;
  }

  try {
    showToast('Sending WhatsApp message...', 'info');
    const res = await fetch('/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, message })
    });
    const result = await res.json();

    if (result.optedOut) {
      alert(`Compliance Restriction:\n${result.error}`);
      return;
    }

    if (result.mode === 'link_fallback') {
      // Open instant click-to-chat link
      window.open(result.clickToChatUrl, '_blank');
      showToast('Opening WhatsApp Click-to-Chat in new tab!', 'success');
      document.getElementById('wa-direct-text').value = '';
      await loadWhatsAppInbox();
    } else if (result.success) {
      showToast('WhatsApp Cloud API message sent!', 'success');
      document.getElementById('wa-direct-text').value = '';
      await loadWhatsAppInbox();
    } else {
      alert('Error sending WhatsApp message: ' + (result.error || 'Failed'));
    }
  } catch (err) {
    showToast('Failed to dispatch message: ' + err.message, 'error');
  }
}

function openWhatsAppChat(phone, contactName) {
  switchTab('whatsapp');
  selectWhatsAppThread(phone, contactName);
}

function convertChatToLead() {
  const phone = document.getElementById('wa-active-phone').innerText;
  const name = document.getElementById('wa-active-contact').innerText;
  openNewLeadModal();
  document.getElementById('lead-inp-name').value = name !== 'Select a Conversation' ? name : '';
  document.getElementById('lead-inp-phone').value = phone.replace(/[^0-9]/g, '').slice(-10);
  document.getElementById('lead-inp-source').value = 'WhatsApp';
}

function openBroadcastCampaignModal() {
  const name = prompt('Enter Campaign Name (e.g. Subhadra Yojana Govt Portal Launch):');
  if (!name) return;
  const body = prompt('Enter Promotional WhatsApp Message Body (Respects opted-in contacts only):',
    `*SPECIAL UPDATE from ${appSettings.shop_name || 'Our Business'}*\nDear Valued Customer,\nNew services and special offers are now live!\nReply here to enquire or book your slot.${appSettings.phone ? '\nHelpline: ' + appSettings.phone : ''}`);
  if (!body) return;

  fetch('/api/whatsapp/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, message_body: body, template_name: 'Broadcast' })
  }).then(r => r.json()).then(res => {
    if (res.success) {
      if (confirm(`Campaign created! Do you want to dispatch it now to eligible opted-in contacts?`)) {
        fetch(`/api/whatsapp/campaigns/${res.campaignId}/send`, { method: 'POST' })
          .then(r => r.json())
          .then(r2 => {
            alert(`Campaign Broadcast Complete!\nRecipients: ${r2.recipients}\nSent: ${r2.sent}`);
          });
      }
    }
  });
}

// -------------------------------------------------------------
// 1-CLICK DISPATCHERS (INVOICE, KHATA REMINDERS, TASKS)
// -------------------------------------------------------------
async function sendInvoiceWhatsAppDirect(saleId) {
  try {
    const res = await fetch(`/api/sales/${saleId}`);
    const data = await res.json();
    const s = data.sale;
    const items = data.items;
    const settings = data.settings;

    const itemsSummary = items.map(it => `• ${it.service_name} (SAC ${it.sac_code}): ₹${Number(it.total_amount).toFixed(2)}`).join('\n');
    const gstTotal = (s.cgst_amount + s.sgst_amount + s.igst_amount).toFixed(2);

    const message = `*TAX INVOICE - DIGITAL RECEIPT*
🏪 *${settings.shop_name}*
${settings.gstin ? 'GSTIN: ' + settings.gstin : ''}
${settings.phone ? 'Phone: ' + settings.phone : ''}
━━━━━━━━━━━━━━━━━━
🧾 *Inv No:* ${s.invoice_no}
📅 *Date:* ${s.invoice_date}
👤 *Client:* ${s.customer_name} ${s.customer_gstin ? '(GSTIN: ' + s.customer_gstin + ')' : ''}
━━━━━━━━━━━━━━━━━━
*Services Rendered:*
${itemsSummary}
━━━━━━━━━━━━━━━━━━
💰 *Taxable Value:* ₹${Number(s.taxable_amount).toFixed(2)}
💵 *GST Total:* ₹${gstTotal}
💳 *Total Net Amount:* *₹${Number(s.total_amount).toFixed(2)}* (GST Inclusive)
Mode: *${s.payment_mode}*
${s.notes ? 'Ref / Token: ' + s.notes : ''}
━━━━━━━━━━━━━━━━━━
🙏 _Thank you for choosing ${settings.shop_name} for your digital & government portal services!_`;

    const phone = s.customer_phone ? s.customer_phone.replace(/[^0-9]/g, '') : '';
    openWhatsAppDirectLink(phone, message);
  } catch (err) {
    showToast('Failed to prepare invoice: ' + err.message, 'error');
  }
}

function sendKhataWhatsApp(customerName, phone, balanceDue) {
  const shopName = appSettings.shop_name || 'Our Business';
  const shopPhone = appSettings.phone || '';

  const message = `*PAYMENT REMINDER - ${shopName}*
Dear *${customerName}*,

Warm greetings from *${shopName}*!
This is a friendly reminder that your pending balance for digital portal services is:
💰 *Outstanding Due: ₹${Number(balanceDue).toFixed(2)}*

Kindly clear this payment at your convenience via Google Pay / UPI or Cash at our counter.
${shopPhone ? '📞 Contact: ' + shopPhone : ''}

Thank you for your valued cooperation!`;

  openWhatsAppDirectLink(phone, message);
}

async function notifyTaskWhatsApp(taskId) {
  const t = allTasksCache.find(x => x.id === taskId);
  if (!t) return;
  const shopName = appSettings.shop_name || 'Our Business';

  const message = `*APPLICATION STATUS UPDATE - ${shopName}*
Dear *${t.customer_name}*,

Update regarding your service application:
📋 *Work:* ${t.title}
🏷 *Service:* ${t.service_name}
📌 *Current Status:* *${t.status.toUpperCase()}*
${t.ack_number ? '🎫 *Token / Ref #:* ' + t.ack_number : ''}
${t.notes ? '📝 *Remarks:* ' + t.notes : ''}

${t.status === 'Completed' ? '✅ Your documents are ready for download / collection!' : 'We are actively processing your request.'}

Thank you for choosing *${shopName}*!`;

  openWhatsAppDirectLink(t.customer_phone, message);
}

async function sendRenewalWhatsApp(renewalId) {
  try {
    const res = await fetch(`/api/crm/renewals/${renewalId}/prepare-reminder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const d = await res.json();
    if (!d.allowed) {
      showToast(d.error || 'Cannot prepare reminder: Customer has opted out.', 'warning');
      return;
    }

    document.getElementById('rem-prev-name').innerText = d.customer_name;
    document.getElementById('rem-prev-phone').innerText = d.customer_phone || 'No phone registered';
    document.getElementById('rem-prev-text').value = d.draft_text;
    document.getElementById('modal-renewal-reminder-preview').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to prepare renewal reminder draft: ' + err.message, 'error');
  }
}

function copyReminderDraftText() {
  const el = document.getElementById('rem-prev-text');
  if (el) {
    navigator.clipboard.writeText(el.value).then(() => {
      showToast('Reminder draft copied to clipboard!', 'success');
    }).catch(() => {
      el.select();
      document.execCommand('copy');
      showToast('Copied to clipboard!', 'success');
    });
  }
}

function openWhatsAppDirectLink(phone, message) {
  const cleanPhone = phone ? phone.replace(/[^0-9]/g, '') : '';
  const targetPhone = cleanPhone.length === 10 ? '91' + cleanPhone : cleanPhone;
  const encoded = encodeURIComponent(message);
  const url = targetPhone
    ? `https://api.whatsapp.com/send?phone=${targetPhone}&text=${encoded}`
    : `https://api.whatsapp.com/send?text=${encoded}`;
  window.open(url, '_blank');
}

// ==============================================================
// 9. CUSTOMER 360 & KHATA (UDHAR) CONTROLLER
// ==============================================================
let currentKhataFilter = 'all';
let khataSearchQuery = '';
let allKhataCustomersCache = [];
let currentViewingLedgerCustomerId = null;

function setKhataFilter(filter) {
  currentKhataFilter = filter;
  const btnAll = document.getElementById('btn-khata-filter-all');
  const btnDue = document.getElementById('btn-khata-filter-due');

  if (filter === 'all') {
    if (btnAll) btnAll.className = 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold shadow-xs transition khata-flt-btn';
    if (btnDue) btnDue.className = 'px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold hover:bg-slate-200 transition khata-flt-btn';
  } else {
    if (btnAll) btnAll.className = 'px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold hover:bg-slate-200 transition khata-flt-btn';
    if (btnDue) btnDue.className = 'px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold shadow-xs transition khata-flt-btn';
  }
  loadKhataList();
}

function onKhataSearchInput() {
  applyKhataFilters();
}

function onKhataAdvancedFilterChange() {
  applyKhataFilters();
}

function applyKhataFilters() {
  khataSearchQuery = document.getElementById('khata-search-input')?.value.toLowerCase().trim() || '';
  const categoryFilter = document.getElementById('khata-category-filter')?.value || '';
  const sourceFilter = document.getElementById('khata-source-filter')?.value || '';
  const consentFilter = document.getElementById('khata-consent-filter')?.value || '';

  const filtered = allKhataCustomersCache.filter(c => {
    // Search match
    const matchesSearch = !khataSearchQuery || (
      (c.name && c.name.toLowerCase().includes(khataSearchQuery)) ||
      (c.phone && c.phone.includes(khataSearchQuery)) ||
      (c.whatsapp_number && c.whatsapp_number.includes(khataSearchQuery)) ||
      (c.email && c.email.toLowerCase().includes(khataSearchQuery)) ||
      (c.gstin && c.gstin.toLowerCase().includes(khataSearchQuery))
    );

    // Category match
    const matchesCategory = !categoryFilter || (c.category === categoryFilter || c.segment === categoryFilter);

    // Source match
    const matchesSource = !sourceFilter || (c.source === sourceFilter);

    // Consent match
    const matchesConsent = consentFilter === '' || (Number(c.consent_opt_in) === Number(consentFilter));

    return matchesSearch && matchesCategory && matchesSource && matchesConsent;
  });

  renderKhataTable(filtered);
}

async function loadKhataList() {
  const tbody = document.getElementById('khata-table-body');
  if (!tbody) return;
  renderLoadingState('khata-table-body', 'Loading customer Khata balances...');

  try {
    const res = await fetch(`/api/khata?filter=${currentKhataFilter}`);
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const customers = await res.json();
    allKhataCustomersCache = customers || [];

    // Update count labels
    const dueCount = allKhataCustomersCache.filter(c => Number(c.balance_due) > 0).length;
    const dueCountElem = document.getElementById('lbl-khata-due-count');
    const allCountElem = document.getElementById('lbl-khata-all-count');
    if (dueCountElem) dueCountElem.innerText = currentKhataFilter === 'all' ? dueCount : allKhataCustomersCache.length;
    if (allCountElem && currentKhataFilter === 'all') allCountElem.innerText = allKhataCustomersCache.length;

    applyKhataFilters();
  } catch (err) {
    console.error('Failed to load khata:', err);
    renderErrorState('khata-table-body', err.message, 'loadKhataList', 'Customer Khata');
  }
}

function renderKhataTable(customers) {
  const tbody = document.getElementById('khata-table-body');
  if (!tbody) return;

  if (!customers || customers.length === 0) {
    const emptyMsg = currentKhataFilter === 'due'
      ? 'No clients currently have outstanding Khata (*Udhar*) balances! All accounts are fully settled.'
      : 'No customer records match the current filters.';
    tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-400 font-sans">${emptyMsg}</td></tr>`;
    return;
  }

  tbody.innerHTML = customers.map(c => {
    const balanceDue = Number(c.balance_due || 0);
    const lifetimeSpent = Number(c.calculated_total_spent !== undefined ? c.calculated_total_spent : c.total_spent || 0);
    const creditLimit = Number(c.credit_limit || 5000);
    const isDue = balanceDue > 0;
    const isOptedIn = c.consent_opt_in !== 0;
    const category = c.category || c.segment || 'Regular';
    const source = c.source || 'Walk-in';

    return `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition border-b border-slate-100 dark:border-slate-800">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-800 dark:text-slate-100 text-xs sm:text-sm flex items-center space-x-1.5">
            <span>${escapeHtml(c.name)}</span>
            ${c.state && c.state !== 'Assam' ? `<span class="px-1 py-0.2 rounded text-[9px] bg-slate-100 dark:bg-slate-800 text-slate-500 font-normal">${escapeHtml(c.state)}</span>` : ''}
          </div>
          <div class="text-[11px] text-slate-500 font-mono mt-0.5 flex flex-wrap gap-x-2">
            <span>📞 ${escapeHtml(c.phone || '-')}</span>
            ${c.email ? `<span class="text-slate-400">✉️ ${escapeHtml(c.email)}</span>` : ''}
          </div>
          ${c.gstin ? `<div class="text-[10px] text-slate-400 font-mono mt-0.5">GSTIN: ${escapeHtml(c.gstin)}</div>` : ''}
        </td>
        <td class="py-3 px-3">
          <div class="font-mono text-xs text-slate-700 dark:text-slate-300 font-medium">${escapeHtml(c.whatsapp_number || c.phone || '-')}</div>
          <div class="mt-1">
            ${isOptedIn 
              ? `<span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"><i class="ph-bold ph-check text-[10px]"></i><span>Opted-In</span></span>`
              : `<span class="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800"><i class="ph-bold ph-x text-[10px]"></i><span>Opted-Out</span></span>`
            }
          </div>
        </td>
        <td class="py-3 px-3">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-cyan-300 border border-indigo-200 dark:border-indigo-800">
            ${escapeHtml(category)}
          </span>
          <div class="text-[10px] text-slate-400 mt-1">Source: <span class="font-medium text-slate-600 dark:text-slate-300">${escapeHtml(source)}</span></div>
        </td>
        <td class="py-3 px-3 text-right font-mono text-slate-500 text-xs">₹${creditLimit.toFixed(2)}</td>
        <td class="py-3 px-3 text-right font-medium text-slate-700 dark:text-slate-300 text-xs">₹${lifetimeSpent.toFixed(2)}</td>
        <td class="py-3 px-3 text-right font-black text-xs ${isDue ? 'text-amber-600 dark:text-amber-400 font-mono' : 'text-emerald-600 dark:text-emerald-400'}">
          ₹${balanceDue.toFixed(2)}
        </td>
        <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
          <button onclick="openCustomerLedgerModal(${c.id})" title="View Complete 360 Account Ledger &amp; Profile" class="bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-cyan-300 font-semibold px-2 py-1 rounded text-xs inline-flex items-center space-x-1 border border-indigo-200 dark:border-indigo-800">
            <i class="ph-bold ph-identification-card text-xs"></i><span>360 Profile</span>
          </button>
          <button onclick="openAdjustDueModal(${c.id}, '${escapeHtml(c.name).replace(/'/g, "\\'")}', ${balanceDue})" title="Adjust Balance (Debit/Credit)" class="bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-semibold px-2 py-1 rounded text-xs inline-flex items-center space-x-1 border border-amber-200 dark:border-amber-800">
            <i class="ph-bold ph-plus-minus text-xs"></i><span>Adjust</span>
          </button>
          <button onclick="openEditClientModal(${c.id})" title="Edit Client Profile" class="bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold px-2 py-1 rounded text-xs inline-flex items-center space-x-1 border border-slate-200 dark:border-slate-700">
            <i class="ph-bold ph-pencil text-xs"></i><span>Edit</span>
          </button>
          <button onclick="sendKhataWhatsApp('${escapeHtml(c.name).replace(/'/g, "\\'")}', '${escapeHtml(c.phone || c.whatsapp_number || '')}', ${balanceDue})" class="bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-semibold px-2 py-1 rounded text-xs inline-flex items-center space-x-1 border border-emerald-200 dark:border-emerald-800">
            <i class="ph-bold ph-whatsapp-logo text-xs"></i><span>Remind</span>
          </button>
          ${isDue ? `
            <button onclick="recordKhataRecovery(${c.id}, '${escapeHtml(c.name).replace(/'/g, "\\'")}', ${balanceDue})" class="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-2.5 py-1 rounded text-xs shadow-xs">
              Receive
            </button>
          ` : ''}
        </td>
      </tr>
    `;
  }).join('');
}

function switchC360Tab(tab) {
  // Hide all subviews
  document.querySelectorAll('.c360-subview').forEach(el => el.classList.add('hidden'));

  // Reset tab button styles
  document.querySelectorAll('.c360-tab-btn').forEach(btn => {
    btn.className = 'px-3 py-1.5 rounded-lg font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 transition c360-tab-btn';
  });

  const activeBtn = document.getElementById(`btn-c360-${tab}`);
  if (activeBtn) {
    activeBtn.className = 'px-3 py-1.5 rounded-lg font-bold bg-indigo-600 text-white shadow-xs c360-tab-btn';
  }

  if (tab === 'statement') {
    document.getElementById('ledger-content-container')?.classList.remove('hidden');
  } else if (tab === 'profile') {
    document.getElementById('c360-profile-container')?.classList.remove('hidden');
  } else if (tab === 'services') {
    document.getElementById('c360-services-container')?.classList.remove('hidden');
  } else if (tab === 'consent') {
    document.getElementById('c360-consent-container')?.classList.remove('hidden');
  }
}

async function openCustomerLedgerModal(customerId) {
  currentViewingLedgerCustomerId = customerId;
  const modal = document.getElementById('modal-customer-ledger');
  if (!modal) return;

  modal.classList.remove('hidden');
  switchC360Tab('statement');
  renderLoadingState('ledger-table-body', 'Compiling customer transaction ledger...');

  try {
    const res = await fetch(`/api/customers/${customerId}/360`);
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const data = await res.json();

    const c = data.customer;
    const s = data.summary;

    // Header info
    document.getElementById('ledger-cust-name').innerText = `${c.name} - Customer 360 Profile`;
    document.getElementById('ledger-cust-subtitle').innerText = `${c.phone ? 'Phone: ' + c.phone : 'No Phone'} | WA: ${c.whatsapp_number || c.phone || 'None'} | ${c.gstin ? 'GSTIN: ' + c.gstin : 'Unregistered'} | ${c.category || c.segment || 'Regular'}`;

    // KPI Cards
    document.getElementById('ledger-stat-billed').innerText = `₹${Number(s.lifetimeSales).toFixed(2)}`;
    document.getElementById('ledger-stat-paid').innerText = `₹${Number(s.totalPaid).toFixed(2)}`;
    document.getElementById('ledger-stat-due').innerText = `₹${Number(s.balanceDue).toFixed(2)}`;
    document.getElementById('ledger-stat-limit').innerText = `₹${Number(s.creditLimit).toFixed(2)}`;

    // Populate VIEW 2: Complete Profile
    if (document.getElementById('c360-name')) document.getElementById('c360-name').innerText = c.name;
    if (document.getElementById('c360-category')) document.getElementById('c360-category').innerText = c.category || c.segment || 'Regular';
    if (document.getElementById('c360-source')) document.getElementById('c360-source').innerText = c.source || 'Walk-in customer';
    if (document.getElementById('c360-gstin')) document.getElementById('c360-gstin').innerText = c.gstin || 'None (Consumer)';
    if (document.getElementById('c360-created')) document.getElementById('c360-created').innerText = c.created_at || '-';
    if (document.getElementById('c360-phone')) document.getElementById('c360-phone').innerText = c.phone || '-';
    if (document.getElementById('c360-whatsapp')) document.getElementById('c360-whatsapp').innerText = c.whatsapp_number || c.phone || '-';
    if (document.getElementById('c360-email')) document.getElementById('c360-email').innerText = c.email || '-';
    if (document.getElementById('c360-state')) document.getElementById('c360-state').innerText = c.state || c.location || 'Assam';
    if (document.getElementById('c360-address')) document.getElementById('c360-address').innerText = c.address || '-';
    
    // Consent details in Profile view
    const isOptedIn = c.consent_opt_in !== 0;
    if (document.getElementById('c360-consent-status')) {
      document.getElementById('c360-consent-status').innerHTML = isOptedIn
        ? '<span class="text-emerald-600 font-bold">✓ Active (Opted-In)</span>'
        : '<span class="text-rose-600 font-bold">✗ Revoked (Opted-Out)</span>';
    }
    if (document.getElementById('c360-marketing-consent')) {
      document.getElementById('c360-marketing-consent').innerHTML = c.marketing_consent === 1
        ? '<span class="text-indigo-600 font-bold">✓ Allowed</span>'
        : '<span class="text-slate-400 font-medium">Declined / None</span>';
    }
    if (document.getElementById('c360-consent-source')) document.getElementById('c360-consent-source').innerText = c.consent_source || 'Direct Counter';
    const optoutRow = document.getElementById('c360-optout-row');
    if (optoutRow) {
      if (c.opt_out_date) {
        optoutRow.classList.remove('hidden');
        document.getElementById('c360-optout-date').innerText = c.opt_out_date;
      } else {
        optoutRow.classList.add('hidden');
      }
    }
    if (document.getElementById('c360-followup')) document.getElementById('c360-followup').innerText = c.next_follow_up_date || 'No scheduled follow-up';
    if (document.getElementById('c360-notes')) document.getElementById('c360-notes').innerText = c.notes || 'No customer notes recorded.';

    // Populate VIEW 3: Services Purchased Breakdown
    const sTable = document.getElementById('c360-services-tbody');
    if (sTable) {
      const services = data.services_purchased || [];
      if (services.length === 0) {
        sTable.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400 font-sans">No services purchased yet.</td></tr>`;
      } else {
        sTable.innerHTML = services.map(svc => `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
            <td class="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">${escapeHtml(svc.service_name)}</td>
            <td class="py-2.5 px-3 text-center text-slate-600 dark:text-slate-400">${svc.transaction_count}</td>
            <td class="py-2.5 px-3 text-center font-mono font-medium">${svc.total_quantity}</td>
            <td class="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">₹${Number(svc.total_spent).toFixed(2)}</td>
            <td class="py-2.5 px-3 text-right font-mono text-slate-500">${escapeHtml(svc.last_purchased_date || '-')}</td>
          </tr>
        `).join('');
      }
    }

    // Populate VIEW 4: Consent Logs
    const cTable = document.getElementById('c360-consent-tbody');
    if (cTable) {
      const logs = data.consent_logs || [];
      if (logs.length === 0) {
        cTable.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400 font-sans">No consent logs recorded.</td></tr>`;
      } else {
        cTable.innerHTML = logs.map(lg => `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
            <td class="py-2 px-3 text-slate-500">${escapeHtml(lg.created_at)}</td>
            <td class="py-2 px-3">
              <span class="px-2 py-0.5 rounded text-[10px] font-bold ${lg.action.includes('OPT_OUT') ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}">
                ${escapeHtml(lg.action)}
              </span>
            </td>
            <td class="py-2 px-3 font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(lg.channel || 'WEB')}</td>
            <td class="py-2 px-3 text-slate-600 dark:text-slate-400 font-sans">${escapeHtml(lg.reason || '-')}</td>
            <td class="py-2 px-3 text-slate-400 font-mono text-[10px]">${escapeHtml(lg.ip_address || '-')}</td>
          </tr>
        `).join('');
      }
    }

    // Build Chronological Transactions for VIEW 1 (Statement)
    const entries = [];
    (data.sales || []).forEach(sale => {
      entries.push({
        date: sale.invoice_date,
        created_at: sale.created_at,
        type: 'INVOICE',
        ref: sale.invoice_no,
        notes: `Sales Bill (${sale.payment_mode})`,
        debit: Number(sale.total_amount),
        credit: 0
      });
    });

    (data.payments || []).forEach(pay => {
      entries.push({
        date: pay.payment_date,
        created_at: pay.created_at || pay.payment_date,
        type: 'PAYMENT',
        ref: `REC-${pay.id}`,
        notes: `Received (${pay.payment_mode}) ${pay.notes ? '- ' + pay.notes : ''}`,
        debit: 0,
        credit: Number(pay.amount)
      });
    });

    // Sort ascending by date for accurate running balance
    entries.sort((a, b) => new Date(a.date) - new Date(b.date));

    let runningBalance = 0;
    const ledgerTable = document.getElementById('ledger-table-body');
    if (entries.length === 0) {
      ledgerTable.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-400 font-sans">No accounting transactions found for this customer.</td></tr>`;
    } else {
      ledgerTable.innerHTML = entries.map(e => {
        runningBalance += (e.debit - e.credit);
        const typeClass = e.type === 'INVOICE'
          ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-cyan-300'
          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
            <td class="py-2.5 px-3 text-slate-600 dark:text-slate-400">${escapeHtml(e.date)}</td>
            <td class="py-2.5 px-3"><span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${typeClass}">${escapeHtml(e.type)}</span></td>
            <td class="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">${escapeHtml(e.ref)}</td>
            <td class="py-2.5 px-3 text-slate-600 dark:text-slate-400 font-sans">${escapeHtml(e.notes)}</td>
            <td class="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-slate-100">${e.debit > 0 ? '₹' + e.debit.toFixed(2) : '-'}</td>
            <td class="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">${e.credit > 0 ? '₹' + e.credit.toFixed(2) : '-'}</td>
            <td class="py-2.5 px-3 text-right font-black ${runningBalance > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}">
              ₹${runningBalance.toFixed(2)}
            </td>
          </tr>
        `;
      }).join('');
    }

    // Render 360 overview below ledger
    let relContainer = document.getElementById('ledger-relations-container');
    if (!relContainer) {
      relContainer = document.createElement('div');
      relContainer.id = 'ledger-relations-container';
      relContainer.className = 'mt-4 border-t border-slate-200 dark:border-slate-800 pt-3 space-y-3';
      const parent = document.getElementById('ledger-content-container');
      if (parent) parent.appendChild(relContainer);
    }

    const quotesList = (data.quotations || []).map(q => `<span class="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded text-[11px] font-mono">#${escapeHtml(q.quote_no)} (₹${q.total_amount}) [${q.status}]</span>`).join(' ') || '<span class="text-slate-400 italic">No quotations</span>';
    const fuList = (data.followUps || []).filter(f => f.status === 'Pending').map(f => `<span class="bg-purple-50 text-purple-700 px-2 py-0.5 rounded text-[11px]">${escapeHtml(f.follow_up_date)}: ${escapeHtml(f.title)}</span>`).join(' ') || '<span class="text-slate-400 italic">No pending follow-ups</span>';
    const srList = (data.service_requests || []).map(sr => `<span class="bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 px-2 py-0.5 rounded text-[11px] font-mono">${escapeHtml(sr.request_no)} [${escapeHtml(sr.status)}]</span>`).join(' ') || '<span class="text-slate-400 italic">No service requests</span>';
    const notesList = (data.interactions || []).slice(0, 3).map(n => `<div class="text-[11px] text-slate-600 dark:text-slate-400">📅 ${escapeHtml(n.created_at ? n.created_at.slice(0, 10) : '')} [${escapeHtml(n.interaction_type)}]: ${escapeHtml(n.notes)} <span class="text-slate-400">(${escapeHtml(n.staff_name || 'Admin')})</span></div>`).join('') || '<div class="text-slate-400 italic text-[11px]">No notes logged yet.</div>';

    relContainer.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50/70 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
        <div>
          <div class="font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center space-x-1"><i class="ph-bold ph-file-text text-indigo-600"></i><span>Quotations (${(data.quotations || []).length})</span></div>
          <div class="flex flex-wrap gap-1">${quotesList}</div>
        </div>
        <div>
          <div class="font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center space-x-1"><i class="ph-bold ph-wrench text-teal-600"></i><span>Service Requests (${(data.service_requests || []).length})</span></div>
          <div class="flex flex-wrap gap-1">${srList}</div>
        </div>
        <div>
          <div class="font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center space-x-1"><i class="ph-bold ph-calendar-check text-purple-600"></i><span>Pending Follow-ups</span></div>
          <div class="flex flex-wrap gap-1">${fuList}</div>
        </div>
      </div>
      <div class="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-2">
        <div class="flex justify-between items-center">
          <span class="font-bold text-slate-700 dark:text-slate-300 flex items-center space-x-1"><i class="ph-bold ph-note-pencil text-amber-600"></i><span>Customer 360 Relationship Notes</span></span>
          <span class="text-[10px] text-slate-400 font-mono">Recent Activity</span>
        </div>
        <div class="space-y-1">${notesList}</div>
        <form onsubmit="handleSaveCustomerNote(event, ${c.id})" class="flex gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <input type="text" id="cust-360-new-note" placeholder="Add quick note or client interaction..." required class="flex-1 text-xs px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white">
          <button type="submit" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-xs shadow-xs">Save Note</button>
        </form>
      </div>
    `;

    // Dynamic actions in footer
    const actionsLeft = document.getElementById('ledger-actions-left');
    if (actionsLeft) {
      actionsLeft.innerHTML = `
        <button onclick="recordKhataRecovery(${c.id}, '${escapeHtml(c.name).replace(/'/g, "\\'")}', ${c.balance_due})" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs">
          + Receive Payment
        </button>
        <button onclick="closeModal('modal-customer-ledger'); openAdjustDueModal(${c.id}, '${escapeHtml(c.name).replace(/'/g, "\\'")}', ${c.balance_due})" class="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs">
          Adjust Balance
        </button>
      `;
    }
  } catch (err) {
    console.error('Failed to load customer 360 ledger:', err);
    renderErrorState('ledger-table-body', err.message, `openCustomerLedgerModal.bind(null, ${customerId})`, 'Account Ledger');
  }
}

async function handleSaveCustomerNote(e, customerId) {
  e.preventDefault();
  const input = document.getElementById('cust-360-new-note');
  const note = input ? input.value.trim() : '';
  if (!note) return;

  try {
    const res = await fetch(`/api/customers/${customerId}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: note, interaction_type: 'Note' })
    });
    const d = await res.json();
    if (d.success) {
      showToast('Customer relationship note recorded!', 'success');
      if (input) input.value = '';
      openCustomerLedgerModal(customerId);
    } else {
      showToast(d.error || 'Failed to save note', 'error');
    }
  } catch (err) {
    showToast('Network error saving note: ' + err.message, 'error');
  }
}

function printCustomerLedger() {
  const container = document.getElementById('ledger-content-container');
  if (!container) return;
  const printWin = window.open('', '_blank');
  const name = document.getElementById('ledger-cust-name')?.innerText || 'Customer Ledger';
  const subtitle = document.getElementById('ledger-cust-subtitle')?.innerText || '';
  const billed = document.getElementById('ledger-stat-billed')?.innerText || '₹0.00';
  const paid = document.getElementById('ledger-stat-paid')?.innerText || '₹0.00';
  const due = document.getElementById('ledger-stat-due')?.innerText || '₹0.00';

  printWin.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>${name}</title>
        <style>
          body { font-family: sans-serif; padding: 20px; color: #111; font-size: 12px; }
          h2 { margin: 0 0 4px; font-size: 16px; }
          p { margin: 0 0 15px; color: #555; }
          .kpis { display: flex; gap: 20px; margin-bottom: 20px; border: 1px solid #ddd; padding: 10px; border-radius: 6px; }
          .kpi span { display: block; font-size: 10px; color: #666; }
          .kpi strong { font-size: 14px; }
          table { width: 100%; border-collapse: collapse; margin-top: 10px; }
          th, td { border: 1px solid #ddd; padding: 6px 8px; text-align: left; }
          th { background: #f5f5f5; font-size: 11px; text-transform: uppercase; }
          .text-right { text-align: right; }
        </style>
      </head>
      <body>
        <h2>${name}</h2>
        <p>${subtitle}</p>
        <div class="kpis">
          <div class="kpi"><span>Total Billed:</span><strong>${billed}</strong></div>
          <div class="kpi"><span>Total Paid:</span><strong>${paid}</strong></div>
          <div class="kpi"><span>Current Balance Due:</span><strong>${due}</strong></div>
        </div>
        ${container.innerHTML}
      </body>
    </html>
  `);
  printWin.document.close();
  printWin.focus();
  setTimeout(() => { printWin.print(); }, 250);
}

async function recordKhataRecovery(custId, custName, due) {
  const amtStr = prompt(`Enter amount received from ${custName} (Current Due: ₹${due}):`, due);
  if (!amtStr) return;
  const amt = parseFloat(amtStr);
  if (isNaN(amt) || amt <= 0) {
    alert('Please enter a valid positive payment amount.');
    return;
  }

  const payMode = prompt('Payment Mode (Cash, UPI, Bank):', 'Cash') || 'Cash';

  try {
    const res = await fetch('/api/khata/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: custId,
        amount: amt,
        payment_mode: payMode,
        payment_date: getLocalDateString()
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Payment of ₹${amt} received from ${custName}! Tally Receipt voucher queued.`, 'success');
      await loadKhataList();
      if (currentViewingLedgerCustomerId === custId) {
        await openCustomerLedgerModal(custId);
      }
      await loadDashboardAnalytics();
    }
  } catch (err) {
    showToast('Failed to record payment: ' + err.message, 'error');
  }
}

// ==============================================================
// 10. DAYBOOK & CASH REGISTER CONTROLLER
// ==============================================================
function setDaybookToday() {
  const today = getLocalDateString();
  const inp = document.getElementById('daybook-date-input');
  if (inp) {
    inp.value = today;
    loadDaybook();
  }
}

async function loadDaybook() {
  const inp = document.getElementById('daybook-date-input');
  const date = (inp && inp.value) || getLocalDateString();
  const container = document.getElementById('daybook-entries-container');
  if (container) renderLoadingState('daybook-entries-container', `Loading vouchers for ${date}...`);

  try {
    const res = await fetch(`/api/daybook?date=${date}`);
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const data = await res.json();

    if (document.getElementById('daybook-stat-opening')) {
      document.getElementById('daybook-stat-opening').innerText = `₹${Number(data.openingCash || 0).toFixed(2)}`;
    }
    const immediateSales = Number(data.summary.immediateSalesTotal !== undefined ? data.summary.immediateSalesTotal : data.summary.salesTotal);
    document.getElementById('daybook-stat-sales').innerText = `₹${immediateSales.toFixed(2)}`;
    document.getElementById('daybook-stat-collections').innerText = `₹${data.summary.paymentsTotal.toFixed(2)}`;
    document.getElementById('daybook-stat-purchases').innerText = `₹${data.summary.purchasesTotal.toFixed(2)}`;
    document.getElementById('daybook-stat-net').innerText = `₹${data.summary.netCashFlow.toFixed(2)}`;

    // Render Vouchers Register
    if (container) {
      const allEntries = [
        ...data.sales.map(s => {
          const isDue = s.payment_mode === 'Due' || s.payment_mode === 'Credit';
          return {
            type: 'SALE',
            time: s.invoice_date,
            title: `${s.invoice_no} - ${s.customer_name}`,
            amount: s.total_amount,
            mode: s.payment_mode,
            isDue: isDue
          };
        }),
        ...data.payments.map(p => ({
          type: 'KHATA_RECEIPT',
          time: p.payment_date,
          title: `Khata Collection - ${p.customer_name || 'Client'}`,
          amount: p.amount,
          mode: p.payment_mode,
          isDue: false
        })),
        ...data.purchases.map(pr => ({
          type: 'PURCHASE',
          time: pr.bill_date,
          title: `${pr.bill_no} - ${pr.vendor_name}`,
          amount: -pr.total_amount,
          mode: pr.payment_mode,
          isDue: false
        }))
      ];

      if (allEntries.length === 0) {
        container.innerHTML = `
          <div class="py-10 text-center text-slate-400 dark:text-slate-500 text-xs">
            <i class="ph-bold ph-calendar-blank text-2xl mb-1 block opacity-50"></i>
            <span>No accounting vouchers recorded for <strong>${escapeHtml(date)}</strong>.</span>
          </div>`;
      } else {
        container.innerHTML = allEntries.map(e => {
          let badgeClass = 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-cyan-300';
          if (e.type === 'KHATA_RECEIPT') badgeClass = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
          if (e.type === 'PURCHASE') badgeClass = 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';

          return `
            <div class="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition flex justify-between items-center text-xs border-b border-slate-100 dark:border-slate-800/60">
              <div class="flex items-center space-x-2">
                <span class="px-2 py-0.5 rounded font-bold text-[10px] ${badgeClass}">${escapeHtml(e.type)}</span>
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(e.title)}</span>
                <span class="text-slate-400 font-mono text-[11px]">(${escapeHtml(e.mode)}${e.isDue ? ' - Pending Due' : ''})</span>
              </div>
              <div class="text-right">
                <span class="font-black text-sm ${e.isDue ? 'text-amber-600 dark:text-amber-400' : (e.amount >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}">
                  ${e.amount >= 0 ? '+' : ''}₹${Math.abs(e.amount).toFixed(2)}
                </span>
                ${e.isDue ? '<span class="text-[10px] text-amber-500 block font-sans">Credit / Udhar</span>' : ''}
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // Render Cash In / Out Adjustments
    const adjContainer = document.getElementById('daybook-adjustments-container');
    if (adjContainer) {
      const adjs = data.adjustments || [];
      if (adjs.length === 0) {
        adjContainer.innerHTML = `<div class="p-6 text-center text-slate-400 dark:text-slate-500 text-xs">No manual cash adjustments recorded for ${escapeHtml(date)}.</div>`;
      } else {
        adjContainer.innerHTML = adjs.map(a => `
          <div class="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition flex justify-between items-center text-xs border-b border-slate-100 dark:border-slate-800/60">
            <div>
              <div class="flex items-center space-x-1.5">
                <span class="px-1.5 py-0.5 rounded font-bold text-[10px] ${a.type === 'CASH_IN' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'}">
                  ${a.type === 'CASH_IN' ? '+ CASH IN' : '- CASH OUT'}
                </span>
                <span class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(a.category)}</span>
              </div>
              ${a.notes ? `<div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(a.notes)}</div>` : ''}
            </div>
            <div class="flex items-center space-x-2">
              <span class="font-black text-sm ${a.type === 'CASH_IN' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">
                ${a.type === 'CASH_IN' ? '+' : '-'}₹${Number(a.amount).toFixed(2)}
              </span>
              <button onclick="deleteDaybookAdjustment(${a.id})" title="Delete adjustment" class="text-slate-400 hover:text-rose-600 p-1 rounded">
                <i class="ph-bold ph-trash text-sm"></i>
              </button>
            </div>
          </div>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Failed to load daybook:', err);
    if (container) renderErrorState('daybook-entries-container', err.message, 'loadDaybook', 'Daybook Vouchers');
  }
}

// -------------------------------------------------------------
// BUSINESS AUTOMATION ENGINE MANAGER
// -------------------------------------------------------------
async function loadAutomationRules() {
  try {
    const resR = await fetch('/api/automation/rules');
    const rules = await resR.json();
    const grid = document.getElementById('automation-rules-grid');
    if (grid) {
      grid.innerHTML = rules.map(r => `
        <div class="p-4 bg-white rounded-xl border border-slate-200 shadow-sm space-y-2">
          <div class="flex justify-between items-start">
            <div>
              <span class="text-[10px] uppercase font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">${r.event_trigger}</span>
              <h4 class="font-bold text-slate-900 text-sm mt-1">${r.name}</h4>
            </div>
            <button onclick="toggleAutomationRule(${r.id})" class="px-3 py-1 rounded-full text-xs font-bold transition ${r.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}">
              ${r.is_active ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>
          <p class="text-xs text-slate-600 leading-relaxed">${r.description}</p>
        </div>
      `).join('');
    }

    const resL = await fetch('/api/automation/logs');
    const logs = await resL.json();
    const logsContainer = document.getElementById('automation-logs-container');
    if (logsContainer) {
      if (logs.length === 0) {
        logsContainer.innerHTML = '<div class="p-4 text-center text-slate-400">No automation triggers executed yet.</div>';
      } else {
        logsContainer.innerHTML = logs.map(l => `
          <div class="p-2 flex justify-between items-center">
            <div>
              <span class="font-bold text-indigo-700">[${l.event_trigger}]</span>
              <span class="text-slate-800 ml-1">${l.rule_name}</span>
              <span class="text-slate-400 ml-2 text-[11px]">${l.details}</span>
            </div>
            <span class="text-[10px] text-slate-400">${l.created_at}</span>
          </div>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Failed to load automations:', err);
  }
}

async function toggleAutomationRule(ruleId) {
  try {
    await fetch(`/api/automation/rules/${ruleId}/toggle`, { method: 'POST' });
    showToast('Rule toggled', 'success');
    await loadAutomationRules();
  } catch (err) {
    showToast('Failed to toggle rule: ' + err.message, 'error');
  }
}

let activeAccountingConnector = 'universal';
let accountingConnectorsList = [];

async function loadAccountingConnectors() {
  const grid = document.getElementById('accounting-connectors-grid');
  const badge = document.getElementById('active-accounting-badge');
  try {
    const res = await fetch('/api/accounting/connectors');
    const data = await res.json();
    if (!data.success) return;
    activeAccountingConnector = data.activeSoftware || 'universal';
    accountingConnectorsList = data.connectors || [];
    const activeObj = accountingConnectorsList.find(c => c.id === activeAccountingConnector);
    if (badge && activeObj) {
      const isActiveLive = Boolean(activeObj.capability?.livePushSupported);
      badge.innerText = `Active: ${activeObj.name} (${isActiveLive ? (activeObj.id === 'tally' ? 'Live Local XML :9000' : (activeObj.id === 'universal' ? 'Native Live' : 'Live Webhook')) : 'Export-Only Pack'})`;
      badge.className = isActiveLive
        ? 'px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200'
        : 'px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200';
    }
    if (!grid) return;
    grid.innerHTML = accountingConnectorsList.map(c => {
      const isSelected = c.id === activeAccountingConnector;
      const isLive = Boolean(c.capability?.livePushSupported);
      const tierPill = c.id === 'tally'
        ? '<span class="inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800"><span class="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>LIVE XML :9000</span>'
        : (c.id === 'universal'
          ? '<span class="inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>NATIVE LIVE</span>'
          : (c.id === 'universal_erp'
            ? '<span class="inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"><span class="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>LIVE WEBHOOK</span>'
            : '<span class="inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">EXPORT ONLY</span>'));
      const baseBorder = isSelected
        ? (isLive ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 shadow-sm ring-1 ring-emerald-500' : 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 shadow-sm ring-1 ring-amber-500')
        : (isLive ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-white dark:bg-slate-900 hover:border-emerald-400' : 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/70 hover:border-amber-300');
      const modeHint = isLive
        ? escapeHtml(c.syncMode)
        : 'Downloadable import pack (no live cloud push)';
      return `
        <button type="button" data-provider-id="${escapeHtml(c.id)}" data-sync-tier="${isLive ? 'live' : 'export-only'}" onclick="selectAccountingConnector('${c.id}')" class="text-left p-3 rounded-xl border transition ${baseBorder}">
          <div class="flex items-center justify-between gap-1 mb-1">
            <span class="text-xs font-bold text-slate-900 dark:text-white truncate">${escapeHtml(c.name)}</span>
            ${isSelected ? '<span class="text-[9px] font-black px-1.5 py-0.5 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 shrink-0">ACTIVE</span>' : ''}
          </div>
          <div class="flex items-center justify-between gap-1.5 mb-1">
            ${tierPill}
          </div>
          <div class="text-[10px] text-slate-500 dark:text-slate-400 truncate">${modeHint}</div>
        </button>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load accounting connectors:', err);
  }
}

async function selectAccountingConnector(swId) {
  try {
    const res = await fetch('/api/accounting/connectors/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accounting_software: swId })
    });
    const data = await res.json();
    if (data.success) {
      activeAccountingConnector = swId;
      if (document.getElementById('set-accounting-software')) {
        document.getElementById('set-accounting-software').value = swId;
      }
      await loadAccountingConnectors();
      const swName = accountingConnectorsList.find(c => c.id === swId)?.name || swId;
      showToast(`Primary accounting software switched to ${swName}`, 'success');
    } else {
      showToast(data.error || 'Failed to switch connector', 'error');
    }
  } catch (err) {
    showToast('Error switching accounting software: ' + err.message, 'error');
  }
}

function downloadAccountingExport(entityType = 'sales', swOverride = '') {
  const sw = swOverride || activeAccountingConnector || 'universal';
  window.location.href = `/api/accounting/export?software=${encodeURIComponent(sw)}&type=${encodeURIComponent(entityType)}`;
}

// -------------------------------------------------------------
// TALLYPRIME HUB, SYNC QUEUE & RECONCILIATION
// -------------------------------------------------------------
async function checkTallyStatus() {
  if (typeof isBuiltInAccountingWorkspace === 'function' && isBuiltInAccountingWorkspace()) {
    return;
  }
  const dot = document.getElementById('tally-status-dot');
  const txt = document.getElementById('tally-status-text');
  const badge = document.getElementById('dash-tally-badge');
  const hubDot = document.getElementById('tally-hub-dot');
  const hubTxt = document.getElementById('tally-hub-status-txt');
  const hubCompany = document.getElementById('tally-hub-company-txt');

  const connBadge = document.getElementById('connector-badge-status');
  const connMachine = document.getElementById('connector-machine-name');
  const connHb = document.getElementById('connector-last-hb');

  const backupDot = document.getElementById('backup-status-dot');
  const backupTxt = document.getElementById('backup-status-txt');
  const backupTime = document.getElementById('backup-time-txt');

  try {
    const res = await fetch('/api/sync/health');
    const data = await res.json();

    if (data.success) {
      // Tally Engine
      if (data.tally.is_online) {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
        if (txt) txt.innerText = `Tally: Connected (${data.tally.company || 'Port 9000'})`;
        if (badge) {
          badge.className = 'px-2 py-0.5 rounded text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300';
          badge.innerText = `Connected Port 9000 (${data.tally.company || 'Ready'})`;
        }
        if (hubDot) hubDot.className = 'w-3 h-3 rounded-full bg-emerald-400';
        if (hubTxt) hubTxt.innerText = `Connected (${data.tally.company || appSettings.shop_name || 'Local Company'})`;
        if (hubCompany) hubCompany.innerText = `Port 9000 Online • ${data.tally.company || appSettings.shop_name || 'Local Company'}`;
      } else {
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-rose-400';
        if (txt) txt.innerText = 'Tally: Disconnected (Port 9000 Offline)';
        if (badge) {
          badge.className = 'px-2 py-0.5 rounded text-xs font-semibold bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300';
          badge.innerText = 'Disconnected (Port 9000 Offline)';
        }
        if (hubDot) hubDot.className = 'w-3 h-3 rounded-full bg-rose-400';
        if (hubTxt) hubTxt.innerText = 'Port 9000 Offline';
        if (hubCompany) hubCompany.innerText = `Port 9000 Closed • Open TallyPrime & F12 Server`;
      }

      // Windows Connector
      if (data.connector) {
        if (data.connector.active) {
          if (connBadge) {
            connBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800';
            connBadge.innerText = 'Active (Online)';
          }
          if (connMachine) connMachine.innerText = `${data.connector.machine_name} (${data.connector.active_id})`;
          if (connHb) connHb.innerText = `Last Heartbeat: ${data.connector.last_heartbeat || 'Just now'}`;
        } else {
          if (connBadge) {
            connBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800';
            connBadge.innerText = 'Disconnected';
          }
          if (connMachine) connMachine.innerText = data.connector.count > 0 ? `${data.connector.count} Registered (Idle)` : 'No Connector Active';
          if (connHb) connHb.innerText = 'Service paused or not running';
        }
      }

      // Queue Stats
      if (data.queue) {
        const real = data.queue.real || data.queue;
        if (document.getElementById('badge-queue-pending')) {
          document.getElementById('badge-queue-pending').innerText = real.Pending || 0;
        }
        if (document.getElementById('real-queue-pending')) {
          document.getElementById('real-queue-pending').innerText = real.Pending || 0;
        }
        if (document.getElementById('real-queue-failed')) {
          document.getElementById('real-queue-failed').innerText = real.Failed || 0;
        }
        if (document.getElementById('real-queue-synced-cnt')) {
          document.getElementById('real-queue-synced-cnt').innerText = real.Success || 0;
        }
      }

      // Backup Status
      if (data.backup) {
        if (backupDot) backupDot.className = data.backup.integrity_status === 'OK' ? 'w-2.5 h-2.5 rounded-full bg-emerald-500' : 'w-2.5 h-2.5 rounded-full bg-rose-500';
        if (backupTxt) backupTxt.innerText = `Restore Tested: ${data.backup.integrity_status} (0 Violations)`;
        if (backupTime) backupTime.innerText = `Last: ${data.backup.created_at || 'Recent'}`;
      }
    }
  } catch (err) {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-400';
    if (txt) txt.innerText = 'Tally: Not Tested';
  }
}

async function triggerVerifiedBackup() {
  try {
    showToast('Executing automated database backup & restore integrity check...', 'info');
    const res = await fetch('/api/backup/run', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast(`Verified Backup Created! Size: ${(data.sizeBytes / 1024).toFixed(1)} KB, Integrity: ${data.integrity}`, 'success');
      await checkTallyStatus();
    } else {
      showToast('Backup failed: ' + (data.error || 'Unknown error'), 'error');
    }
  } catch (err) {
    showToast('Backup request failed: ' + err.message, 'error');
  }
}

async function testTallyConnectionInteractive() {
  const dot = document.getElementById('tally-status-dot');
  const txt = document.getElementById('tally-status-text');
  const badge = document.getElementById('dash-tally-badge');
  const hubDot = document.getElementById('tally-hub-dot');
  const hubTxt = document.getElementById('tally-hub-status-txt');
  const hubCompany = document.getElementById('tally-hub-company-txt');

  if (dot) dot.className = 'w-2 h-2 rounded-full bg-slate-400 animate-pulse';
  if (txt) txt.innerText = 'Tally: Testing...';
  if (hubTxt) hubTxt.innerText = 'Probing Port 9000...';
  showToast('Testing live connection to TallyPrime on port 9000...', 'info');

  try {
    const res = await fetch('/api/tally/test-connection', { method: 'POST' });
    const data = await res.json();

    if (data.online) {
      if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      if (txt) txt.innerText = `Tally: Connected (${data.company || 'Port 9000'})`;
      if (badge) {
        badge.className = 'px-2 py-0.5 rounded text-xs font-semibold bg-emerald-100 text-emerald-800';
        badge.innerText = `Connected Port 9000 (${data.company || 'Ready'})`;
      }
      if (hubDot) hubDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400';
      if (hubTxt) hubTxt.innerText = `Connected (${data.company || appSettings.shop_name || 'Local Company'})`;
      if (hubCompany) hubCompany.innerText = `Port 9000 Online • Active Company: ${data.company || appSettings.shop_name || 'Local Company'}`;

      showToast(`TallyPrime Connected! Active Company: ${data.company || appSettings.shop_name || 'Local Company'}`, 'success');
    } else {
      if (dot) dot.className = 'w-2 h-2 rounded-full bg-rose-400';
      if (txt) txt.innerText = 'Tally: Disconnected (Port 9000 Offline)';
      if (badge) {
        badge.className = 'px-2 py-0.5 rounded text-xs font-semibold bg-rose-100 text-rose-800';
        badge.innerText = 'Disconnected (Port 9000 Offline)';
      }
      if (hubDot) hubDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-400';
      if (hubTxt) hubTxt.innerText = 'Disconnected';
      if (hubCompany) hubCompany.innerText = `Port 9000 Offline • ${data.error || 'Connection refused'}`;

      showToast(`TallyPrime is Offline on port 9000 (${data.error || 'Connection refused'}). Launch TallyPrime with server enabled.`, 'warning');
    }
  } catch (err) {
    if (dot) dot.className = 'w-2 h-2 rounded-full bg-rose-400';
    if (txt) txt.innerText = 'Tally: Disconnected (Server Offline)';
    showToast('Failed to reach local server: ' + err.message, 'error');
  }
}

async function loadSyncQueueTable() {
  try {
    const res = await fetch('/api/tally/sync-queue');
    const data = await res.json();
    const tbody = document.getElementById('sync-queue-table-body');
    const lbl = document.getElementById('queue-status-lbl');
    if (!tbody) return;

    if (lbl && data.stats) {
      const real = data.stats.real || { Pending: 0, Failed: 0, Success: 0 };
      const demo = data.stats.demo || { Pending: 0, Failed: 0, Success: 0 };
      lbl.innerHTML = `<span class="font-bold text-slate-700 dark:text-slate-200">Real Accounting:</span> ${real.Pending} Pending, <span class="${real.Failed > 0 ? 'text-rose-600 font-bold' : 'text-slate-500'}">${real.Failed} Failed</span>, ${real.Success} Synced &nbsp;|&nbsp; <span class="text-amber-700 dark:text-amber-400 font-bold">Demo/Test:</span> ${demo.Pending} Pending, ${demo.Failed} Failed`;

      if (document.getElementById('real-queue-pending')) document.getElementById('real-queue-pending').innerText = real.Pending;
      if (document.getElementById('real-queue-failed')) document.getElementById('real-queue-failed').innerText = real.Failed;
      if (document.getElementById('real-queue-synced')) document.getElementById('real-queue-synced').innerText = `${real.Success} Synced Records`;
      if (document.getElementById('demo-queue-count')) document.getElementById('demo-queue-count').innerText = (demo.Pending + demo.Failed + demo.Success);
    }

    if (!data.queue || data.queue.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">Sync queue is clear! All vouchers are in sync.</td></tr>`;
      return;
    }

    tbody.innerHTML = data.queue.map(q => {
      const isDemo = q.is_demo === 1 || q.entity_id === 999999 || String(q.idempotency_key).startsWith('TEST_');
      const typeBadge = isDemo
        ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700">DEMO</span>`
        : `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">REAL</span>`;

      const statusColor =
        q.status === 'Success' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' :
        q.status === 'Processing' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300' :
        q.status === 'Failed' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
          <td class="py-2.5 px-3">${typeBadge}</td>
          <td class="py-2.5 px-3 font-bold uppercase text-slate-700 dark:text-slate-300">${escapeHtml(q.entity_type)}</td>
          <td class="py-2.5 px-3 font-mono text-[11px] text-slate-500">${escapeHtml(q.idempotency_key)}</td>
          <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${statusColor}">${q.status}</span></td>
          <td class="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">${q.retry_count} / ${q.max_retries}</td>
          <td class="py-2.5 px-3 text-slate-600 dark:text-slate-400 max-w-xs text-xs font-mono break-all">${escapeHtml(q.error_message || 'None')}</td>
          <td class="py-2.5 px-4 text-right">
            ${q.status !== 'Success' ? `
              <button onclick="retryQueueItem(${q.id})" class="text-xs text-indigo-600 dark:text-cyan-400 hover:underline font-bold px-2 py-1 bg-indigo-50 dark:bg-slate-800 rounded">
                Retry
              </button>
            ` : '<span class="text-emerald-600 font-bold text-xs">Done</span>'}
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load queue:', err);
  }
}

async function processQueueNow() {
  try {
    showToast('Executing TallyPrime Sync Queue...', 'info');
    const res = await fetch('/api/tally/sync-queue/process', { method: 'POST' });
    const result = await res.json();
    showToast(`Sync complete! Processed: ${result.processed}, Synced: ${result.successes}, Failed: ${result.failures}`, 'success');
    await loadSyncQueueTable();
    await loadSalesList();
    await loadDashboardAnalytics();
  } catch (err) {
    showToast('Queue execution failed: ' + err.message, 'error');
  }
}

async function retryQueueItem(id) {
  try {
    showToast('Retrying sync item explicitly...', 'info');
    await fetch(`/api/tally/sync-queue/retry/${id}`, { method: 'POST' });
    await loadSyncQueueTable();
    await loadSalesList();
  } catch (err) {
    showToast('Retry failed: ' + err.message, 'error');
  }
}

async function retryAllFailedQueue() {
  try {
    showToast('Retrying all failed sync queue items...', 'info');
    const res = await fetch('/api/tally/sync-queue/retry-all', { method: 'POST' });
    const data = await res.json();
    showToast('Failed queue items re-queued and executed!', 'success');
    await loadSyncQueueTable();
    await loadSalesList();
    await loadDashboardAnalytics();
  } catch (err) {
    showToast('Failed to retry queue: ' + err.message, 'error');
  }
}

// Modal & Safe Demo Data Reset Helpers (Requirements 8 & 10)
function openResetDemoModal() {
  const modal = document.getElementById('modal-reset-demo');
  if (modal) modal.classList.remove('hidden');
}

function closeResetDemoModal() {
  const modal = document.getElementById('modal-reset-demo');
  if (modal) modal.classList.add('hidden');
}

async function executeResetDemoData() {
  const confirmInput = document.getElementById('reset-demo-confirm-input');
  if (!confirmInput || confirmInput.value.trim() !== 'RESET') {
    alert('Please type RESET exactly into the confirmation field to proceed.');
    return;
  }

  try {
    showToast('Safely clearing demo and synthetic test data...', 'info');
    const res = await fetch('/api/demo-data/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'RESET_DEMO_DATA_ONLY' })
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Safe Reset Complete! Removed ${data.deletedSales} demo sales, ${data.deletedQueueItems} demo queue items. Real sales intact: ${data.realRecordsPreserved?.sales ?? 'Protected'}`, 'success');
      closeResetDemoModal();
      confirmInput.value = '';
      await loadSalesList();
      await loadSyncQueueTable();
      await loadDashboardAnalytics();
    } else {
      alert('Reset failed: ' + (data.error || 'Server error'));
    }
  } catch (err) {
    showToast('Reset failed: ' + err.message, 'error');
  }
}

let currentActiveErrorQueueId = null;

function viewSyncFailureReason(errorMsg, saleId = null) {
  currentActiveErrorQueueId = saleId;
  const modal = document.getElementById('modal-sync-error');
  const box = document.getElementById('sync-error-details-box');
  if (box) box.innerText = errorMsg || 'TallyPrime offline on port 9000 (Connection refused)';
  if (modal) modal.classList.remove('hidden');
}

function closeSyncErrorModal() {
  const modal = document.getElementById('modal-sync-error');
  if (modal) modal.classList.add('hidden');
}

async function retryActiveErrorVoucher() {
  closeSyncErrorModal();
  if (currentActiveErrorQueueId) {
    showToast('Retrying voucher synchronization...', 'info');
    await fetch('/api/tally/sync-queue/retry-all', { method: 'POST' });
    await loadSalesList();
    await loadSyncQueueTable();
  } else {
    await processQueueNow();
  }
}

// Reconciliation
async function runTallyReconciliation() {
  try {
    showToast('Querying TallyPrime Daybook vouchers...', 'info');
    const res = await fetch('/api/tally/reconciliation');
    const data = await res.json();

    if (!data.success) {
      alert('Could not reconcile with TallyPrime:\n' + data.error);
      return;
    }

    renderReconciliationTable(data.records);
    showToast(`Reconciliation complete! Matched: ${data.matched}, Discrepant: ${data.discrepant}, Web Only: ${data.webOnly}`, 'success');
  } catch (err) {
    showToast('Reconciliation failed: ' + err.message, 'error');
  }
}

function renderReconciliationTable(records) {
  const tbody = document.getElementById('reconciliation-table-body');
  if (!tbody) return;

  if (!records || records.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">No reconciliation records found.</td></tr>`;
    return;
  }

  tbody.innerHTML = records.map(r => {
    const statusBadge =
      r.status === 'Matched' ? '<span class="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-bold">Matched</span>' :
      r.status === 'Discrepant' ? '<span class="bg-rose-100 text-rose-800 px-2 py-0.5 rounded font-bold">Discrepant</span>' :
      r.status === 'Unmatched_WebOnly' ? '<span class="bg-amber-100 text-amber-800 px-2 py-0.5 rounded font-bold">Web Only</span>' :
      '<span class="bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-bold">Tally Only</span>';

    return `
      <tr class="hover:bg-slate-50 transition">
        <td class="py-2.5 px-4 font-bold text-slate-800">${r.voucher_no}</td>
        <td class="py-2.5 px-3 text-slate-500">${r.voucher_date}</td>
        <td class="py-2.5 px-4">${r.party_name}</td>
        <td class="py-2.5 px-3 text-right font-bold">₹${Number(r.web_amount).toFixed(2)}</td>
        <td class="py-2.5 px-3 text-right font-bold">₹${Number(r.tally_amount).toFixed(2)}</td>
        <td class="py-2.5 px-3">${statusBadge}</td>
        <td class="py-2.5 px-3 text-slate-500 text-[11px]">${r.discrepancy_reason || ''}</td>
      </tr>
    `;
  }).join('');
}

function filterReconcile(status) {
  currentReconcileFilter = status;
  document.querySelectorAll('.rec-flt').forEach(b => {
    b.className = b.innerText === status
      ? 'px-2.5 py-1 rounded font-semibold bg-indigo-600 text-white rec-flt'
      : 'px-2.5 py-1 rounded font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 rec-flt';
  });
  runTallyReconciliation();
}

// Google Pay Next-Day Bank Settlement Reconciler Modal
function openGPaySettlementModal() { document.getElementById('gpay-settle-modal').classList.remove('hidden'); }
function closeGPaySettlementModal() { document.getElementById('gpay-settle-modal').classList.add('hidden'); }

async function handleSaveGPaySettlement(e) {
  e.preventDefault();
  const payload = {
    amount: document.getElementById('gpay-amt').value,
    bank_account: document.getElementById('gpay-bank').value,
    settlement_date: document.getElementById('gpay-date').value,
    reference: document.getElementById('gpay-ref').value
  };

  try {
    const res = await fetch('/api/tally/gpay-settlement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Contra voucher queued for Tally settlement!', 'success');
      closeGPaySettlementModal();
      await loadSyncQueueTable();
    }
  } catch (err) {
    showToast('Settlement failed: ' + err.message, 'error');
  }
}

// Auto-Sync Masters from Tally
async function syncMastersFromTally(silent = false) {
  try {
    if (!silent) showToast('Querying TallyPrime for Ledgers & Stock Items...', 'info');
    const res = await fetch('/api/tally/sync-masters', { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      await loadServices();
      await loadCustomersDatalist();
      if (!silent) showToast(`Tally Masters Synced! Found ${result.totalLedgers} ledgers, imported +${result.newServices} services`, 'success');
    }
  } catch (err) {
    if (!silent) showToast('Master sync failed: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// BIDIRECTIONAL TALLYPRIME MASTER & VOUCHER PULL ENGINE
// -------------------------------------------------------------
let allTallyVouchersCache = [];
let currentTallyVchFilter = 'All';
let currentActiveReport = 'Trial Balance';
let allTallyMastersCache = { ledgers: [], groups: [], stock: [] };
let currentMastersSubTab = 'ledgers';

async function pullAllFromTally() {
  showToast('Initiating full pull from TallyPrime XML Server (Port 9000)...', 'info');
  try {
    const res = await fetch('/api/tally/pull-all', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const s = data.summary;
      showToast(`Tally Pull Complete! Synced ${s.ledgers_synced} ledgers, ${s.stock_items_synced} stock items, and ${s.vouchers_synced} vouchers from ${s.company}.`, 'success');
      await loadTallyVouchers();
      await loadSyncQueueTable();
      await checkTallyStatus();
    } else {
      showToast('Tally pull encountered an issue: ' + (data.error || 'Check connectivity'), 'warning');
    }
  } catch (err) {
    showToast('Failed to pull from Tally: ' + err.message, 'error');
  }
}

async function loadTallyVouchers(filterType = null) {
  if (filterType) currentTallyVchFilter = filterType;
  const tbody = document.getElementById('tally-vouchers-table-body');
  if (!tbody) return;

  try {
    const res = await fetch('/api/tally/vouchers');
    const data = await res.json();
    if (data.success && Array.isArray(data.vouchers)) {
      allTallyVouchersCache = data.vouchers;
      renderTallyVouchersTable();
    } else {
      tbody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-slate-400">No vouchers found in Tally cache. Click "Pull From Tally" to sync.</td></tr>';
    }
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-rose-500">Error loading Tally vouchers: ${err.message}</td></tr>`;
  }
}

function renderTallyVouchersTable() {
  const tbody = document.getElementById('tally-vouchers-table-body');
  if (!tbody) return;

  let filtered = allTallyVouchersCache;
  if (currentTallyVchFilter !== 'All') {
    filtered = allTallyVouchersCache.filter(v => 
      (v.voucher_type || '').toLowerCase().includes(currentTallyVchFilter.toLowerCase())
    );
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-slate-400">No ${currentTallyVchFilter === 'All' ? '' : currentTallyVchFilter} vouchers found in Tally records.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(v => {
    let typeBadgeClass = 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
    const vt = (v.voucher_type || '').toLowerCase();
    if (vt.includes('sale')) typeBadgeClass = 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-cyan-300';
    else if (vt.includes('receipt')) typeBadgeClass = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    else if (vt.includes('purchase')) typeBadgeClass = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
    else if (vt.includes('payment')) typeBadgeClass = 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
    else if (vt.includes('contra')) typeBadgeClass = 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300';
    else if (vt.includes('journal')) typeBadgeClass = 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300';

    return `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
        <td class="py-2.5 px-4 font-bold text-slate-800 dark:text-white font-mono">${v.voucher_no}</td>
        <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${typeBadgeClass}">${v.voucher_type}</span></td>
        <td class="py-2.5 px-3 text-slate-500 dark:text-slate-400">${v.voucher_date}</td>
        <td class="py-2.5 px-4 text-slate-800 dark:text-slate-200">${v.party_name || 'Cash'}</td>
        <td class="py-2.5 px-3 text-right font-black text-slate-900 dark:text-cyan-400 font-mono">₹${Number(v.amount || 0).toFixed(2)}</td>
        <td class="py-2.5 px-3 text-[10px] font-mono text-slate-400 truncate max-w-[140px]" title="${v.guid || ''}">${(v.guid || '').slice(0, 16)}...</td>
      </tr>
    `;
  }).join('');
}

function filterTallyVouchers(type) {
  currentTallyVchFilter = type;
  document.querySelectorAll('.tally-vch-btn').forEach(btn => {
    btn.className = btn.innerText.toLowerCase().includes(type.toLowerCase()) || (type === 'All' && btn.innerText === 'All')
      ? 'px-2.5 py-1 rounded font-semibold bg-indigo-600 text-white tally-vch-btn'
      : 'px-2.5 py-1 rounded font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tally-vch-btn';
  });
  renderTallyVouchersTable();
}

// -------------------------------------------------------------
// TALLY FINANCIAL REPORTS MODAL ENGINE
// -------------------------------------------------------------
async function openTallyReportsModal() {
  document.getElementById('modal-tally-reports').classList.remove('hidden');
  await switchTallyReportTab(currentActiveReport);
}

async function switchTallyReportTab(reportName) {
  currentActiveReport = reportName;
  const btnTb = document.getElementById('btn-tally-rpt-tb');
  const btnPl = document.getElementById('btn-tally-rpt-pl');
  const btnBs = document.getElementById('btn-tally-rpt-bs');
  const content = document.getElementById('tally-report-content');
  const tsLbl = document.getElementById('tally-report-timestamp');

  if (btnTb) btnTb.className = reportName === 'Trial Balance' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white shadow-sm' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200';
  if (btnPl) btnPl.className = reportName === 'Profit & Loss' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white shadow-sm' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200';
  if (btnBs) btnBs.className = reportName === 'Balance Sheet' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white shadow-sm' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200';

  if (!content) return;
  content.innerHTML = '<div class="p-8 text-center text-slate-400 font-sans">Fetching statement from TallyPrime...</div>';

  let endpoint = '/api/tally/reports/trial-balance';
  if (reportName === 'Profit & Loss') endpoint = '/api/tally/reports/profit-loss';
  if (reportName === 'Balance Sheet') endpoint = '/api/tally/reports/balance-sheet';

  try {
    const res = await fetch(endpoint);
    const result = await res.json();
    if (result.success && result.data) {
      const d = result.data;
      if (tsLbl) tsLbl.innerText = `Report Date: ${d.as_of_date || 'Today'} • Tally Accounts: ${d.accounts?.length || 0}`;
      
      if (!d.accounts || d.accounts.length === 0) {
        content.innerHTML = `
          <div class="p-6 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700 font-sans space-y-2">
            <h4 class="font-bold text-slate-800 dark:text-white">${reportName}</h4>
            <p class="text-xs text-slate-500">Live report structure received from TallyPrime XML Server.</p>
            <div class="p-3 bg-slate-900 text-emerald-400 font-mono text-[11px] rounded-lg overflow-x-auto">
              Status: Connected &bull; Tally XML Response Valid &bull; Ready for year-end export
            </div>
          </div>
        `;
        return;
      }

      content.innerHTML = `
        <table class="w-full text-left text-xs">
          <thead class="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase font-semibold text-[10px] border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th class="py-2.5 px-3">Account / Head</th>
              <th class="py-2.5 px-3 text-right">Debit (₹)</th>
              <th class="py-2.5 px-3 text-right">Credit (₹)</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
            ${d.accounts.map(a => `
              <tr>
                <td class="py-2 px-3 font-semibold text-slate-800 dark:text-slate-200">${a.name}</td>
                <td class="py-2 px-3 text-right font-mono">${a.debit > 0 ? '₹' + Number(a.debit).toFixed(2) : '-'}</td>
                <td class="py-2 px-3 text-right font-mono">${a.credit > 0 ? '₹' + Number(a.credit).toFixed(2) : '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else {
      content.innerHTML = `<div class="p-8 text-center text-slate-400 font-sans">No cached data found for ${reportName}. Click "Refresh Report" with TallyPrime running.</div>`;
    }
  } catch (err) {
    content.innerHTML = `<div class="p-6 text-center text-rose-500 font-sans">Failed to load report: ${err.message}</div>`;
  }
}

async function refreshCurrentTallyReport() {
  await switchTallyReportTab(currentActiveReport);
  showToast(`Refreshed ${currentActiveReport} from TallyPrime!`, 'success');
}

// -------------------------------------------------------------
// TALLY MASTERS BROWSER MODAL ENGINE
// -------------------------------------------------------------
async function openTallyMastersModal() {
  document.getElementById('modal-tally-masters').classList.remove('hidden');
  await loadTallyMastersData();
}

async function loadTallyMastersData() {
  try {
    const [grpRes, ldgRes, stkRes] = await Promise.all([
      fetch('/api/tally/groups'),
      fetch('/api/tally/ledgers'),
      fetch('/api/tally/stock-items')
    ]);

    const grpData = await grpRes.json();
    const ldgData = await ldgRes.json();
    const stkData = await stkRes.json();

    allTallyMastersCache.groups = grpData.groups || [];
    allTallyMastersCache.ledgers = ldgData.ledgers || [];
    allTallyMastersCache.stock = stkData.stock_items || [];

    renderTallyMastersSubTab();
  } catch (err) {
    const content = document.getElementById('tally-masters-content');
    if (content) content.innerHTML = `<div class="p-8 text-center text-rose-500">Error loading masters: ${err.message}</div>`;
  }
}

function switchTallyMastersSubTab(subTab) {
  currentMastersSubTab = subTab;
  const btnL = document.getElementById('btn-tally-m-ledgers');
  const btnG = document.getElementById('btn-tally-m-groups');
  const btnS = document.getElementById('btn-tally-m-stock');

  if (btnL) btnL.className = subTab === 'ledgers' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200';
  if (btnG) btnG.className = subTab === 'groups' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200';
  if (btnS) btnS.className = subTab === 'stock' ? 'px-3 py-1.5 rounded-lg bg-indigo-600 text-white' : 'px-3 py-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200';

  renderTallyMastersSubTab();
}

function filterTallyMastersList(query) {
  renderTallyMastersSubTab(query.toLowerCase().trim());
}

function renderTallyMastersSubTab(searchQuery = '') {
  const content = document.getElementById('tally-masters-content');
  const countLbl = document.getElementById('tally-masters-count-lbl');
  if (!content) return;

  let items = [];
  if (currentMastersSubTab === 'ledgers') items = allTallyMastersCache.ledgers;
  else if (currentMastersSubTab === 'groups') items = allTallyMastersCache.groups;
  else if (currentMastersSubTab === 'stock') items = allTallyMastersCache.stock;

  if (searchQuery) {
    items = items.filter(it => (it.name || '').toLowerCase().includes(searchQuery) || (it.parent_group || '').toLowerCase().includes(searchQuery));
  }

  if (countLbl) countLbl.innerText = `${items.length} ${currentMastersSubTab} found`;

  if (items.length === 0) {
    content.innerHTML = '<div class="p-8 text-center text-slate-400 text-xs">No matching masters found. Click "Pull From Tally" to refresh from TallyPrime.</div>';
    return;
  }

  content.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
      ${items.map(it => `
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex justify-between items-center">
          <div class="min-w-0 pr-2">
            <h4 class="font-bold text-slate-800 dark:text-white truncate">${it.name}</h4>
            <span class="text-[11px] text-slate-500 truncate block">Parent: <strong class="text-indigo-600 dark:text-cyan-400">${it.parent_group || 'Primary'}</strong></span>
          </div>
          ${it.closing_balance !== undefined ? `<span class="font-mono font-bold text-slate-700 dark:text-slate-300 text-right shrink-0">₹${Number(it.closing_balance || 0).toFixed(2)}</span>` : ''}
          ${it.base_unit ? `<span class="px-2 py-0.5 rounded text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 shrink-0">${it.base_unit}</span>` : ''}
        </div>
      `).join('')}
    </div>
  `;
}

// -------------------------------------------------------------
// PRINT & INVOICE RECEIPT MODAL
// -------------------------------------------------------------
async function openPrintModal(saleId) {
  try {
    const res = await fetch(`/api/sales/${saleId}`);
    const data = await res.json();
    currentViewingInvoice = data;

    const s = data.sale;
    const items = data.items;
    const settings = data.settings;

    const printArea = document.getElementById('printable-area');
    printArea.innerHTML = `
      <div style="text-align: center; border-bottom: 1px dashed #000; padding-bottom: 8px; margin-bottom: 8px;">
        <h2 style="font-size: 14px; font-weight: bold; margin: 0; text-transform: uppercase;">${settings.shop_name}</h2>
        <p style="font-size: 10px; margin: 2px 0;">${settings.address || ''}</p>
        <p style="font-size: 10px; margin: 2px 0;">Phone: ${settings.phone || ''}</p>
        ${settings.gstin ? `<p style="font-size: 10px; margin: 2px 0; font-weight: bold;">GSTIN: ${settings.gstin}</p>` : ''}
        <p style="font-size: 10px; margin: 2px 0; font-weight: bold;">TAX INVOICE (GST INCLUSIVE)</p>
      </div>

      <div style="font-size: 10px; margin-bottom: 8px; border-bottom: 1px dashed #000; padding-bottom: 6px;">
        <div style="display: flex; justify-content: space-between;">
          <span><strong>Inv No:</strong> ${s.invoice_no}</span>
          <span><strong>Date:</strong> ${s.invoice_date}</span>
        </div>
        <div><strong>Client:</strong> ${s.customer_name} ${s.customer_phone ? '(' + s.customer_phone + ')' : ''}</div>
        ${s.customer_gstin ? `<div><strong>Customer GSTIN:</strong> ${s.customer_gstin}</div>` : ''}
        <div><strong>Mode:</strong> ${s.payment_mode}</div>
        ${s.notes ? `<div><strong>Ref / Ack:</strong> ${s.notes}</div>` : ''}
      </div>

      <table style="width: 100%; font-size: 10px; border-collapse: collapse; margin-bottom: 8px;">
        <thead>
          <tr style="border-bottom: 1px solid #000; text-align: left;">
            <th style="padding: 2px 0;">Service</th>
            <th style="padding: 2px 0; text-align: center;">SAC</th>
            <th style="padding: 2px 0; text-align: right;">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${items.map(it => `
            <tr>
              <td style="padding: 3px 0;">${it.service_name}</td>
              <td style="padding: 3px 0; text-align: center;">${it.sac_code}</td>
              <td style="padding: 3px 0; text-align: right; font-weight: bold;">₹${Number(it.total_amount).toFixed(2)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <div style="border-top: 1px dashed #000; font-size: 10px; padding-top: 6px; margin-bottom: 8px;">
        <div style="display: flex; justify-content: space-between;">
          <span>Taxable Value:</span>
          <span>₹${Number(s.taxable_amount).toFixed(2)}</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span>GST Total:</span>
          <span>₹${(s.cgst_amount + s.sgst_amount + s.igst_amount).toFixed(2)}</span>
        </div>
        <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: bold; border-top: 1px solid #000; margin-top: 4px; padding-top: 4px;">
          <span>NET PAYABLE:</span>
          <span>₹${Number(s.total_amount).toFixed(2)}</span>
        </div>
      </div>

      <div style="text-align: center; font-size: 9px; margin-top: 10px; border-top: 1px dashed #000; padding-top: 6px;">
        <p style="margin: 2px 0;">Thank you for your visit!</p>
        <p style="margin: 2px 0;">Government Portal Assistance &amp; Digital Services</p>
      </div>
    `;

    const printModal = document.getElementById('print-modal');
    const modalCard = printModal?.firstElementChild;
    let tallyBar = document.getElementById('print-modal-tally-bar');
    if (modalCard && !tallyBar) {
      tallyBar = document.createElement('div');
      tallyBar.id = 'print-modal-tally-bar';
      tallyBar.className = 'bg-slate-50 px-4 py-2.5 border-t border-slate-200 flex flex-col gap-1.5';
      const footerBar = modalCard.lastElementChild;
      modalCard.insertBefore(tallyBar, footerBar);
    }
    if (tallyBar) {
      const isTallyActive = (settings?.accounting_software || currentTenantContext?.tenant?.accounting_software) === 'tally';
      if (isTallyActive) {
        tallyBar.classList.remove('hidden');
        const synced = s.tally_synced === 1;
        tallyBar.innerHTML = `
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold ${synced ? 'text-emerald-700' : 'text-slate-700'}">
              ${synced ? 'TallyPrime Status: Synced' : 'TallyPrime Status: Pending Push'}
            </span>
            <button id="btn-modal-push-tally" onclick="pushSaleToTally(${s.id}, this)" class="bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg flex items-center space-x-1 shadow-sm">
              <i class="ph-bold ph-paper-plane-tilt"></i><span>${synced ? 'Re-Push to Tally' : 'Push to Tally'}</span>
            </button>
          </div>
          <div id="print-modal-tally-status" class="text-[11px] ${s.sync_error ? 'text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1' : 'hidden'}">${s.sync_error ? escapeHtml(s.sync_error) : ''}</div>
        `;
      } else {
        tallyBar.classList.add('hidden');
        tallyBar.innerHTML = '';
      }
    }

    printModal.classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load invoice receipt: ' + err.message, 'error');
  }
}

async function pushSaleToTally(saleId, btnEl = null) {
  const statusEl = document.getElementById('print-modal-tally-status');
  const origHtml = btnEl ? btnEl.innerHTML : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = '<i class="ph-bold ph-spinner animate-spin"></i><span>Pushing...</span>';
  }
  if (statusEl) {
    statusEl.className = 'text-[11px] text-slate-600 bg-slate-100 border border-slate-200 rounded px-2 py-1';
    statusEl.innerText = 'Sending voucher XML to TallyPrime...';
  }

  try {
    const res = await fetch(`/api/sales/${saleId}/push-to-tally`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const msg = data.message || 'Pushed to TallyPrime';
      if (statusEl) {
        statusEl.className = 'text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1';
        statusEl.innerText = msg;
      }
      showToast(msg, 'success');
      if (btnEl) btnEl.innerHTML = '<i class="ph-bold ph-check"></i><span>Pushed to Tally</span>';
      await loadSalesList();
      if (typeof loadSyncQueueTable === 'function') await loadSyncQueueTable();
    } else {
      const errMsg = data.error || 'Push to TallyPrime failed';
      if (statusEl) {
        statusEl.className = 'text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded px-2 py-1';
        statusEl.innerText = errMsg;
      }
      showToast(errMsg, 'error');
      if (btnEl) btnEl.innerHTML = origHtml || '<i class="ph-bold ph-paper-plane-tilt"></i><span>Push to Tally</span>';
    }
  } catch (err) {
    const errMsg = 'Failed to reach server: ' + err.message;
    if (statusEl) {
      statusEl.className = 'text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded px-2 py-1';
      statusEl.innerText = errMsg;
    }
    showToast(errMsg, 'error');
    if (btnEl) btnEl.innerHTML = origHtml || '<i class="ph-bold ph-paper-plane-tilt"></i><span>Push to Tally</span>';
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

function closePrintModal() { document.getElementById('print-modal').classList.add('hidden'); }
function shareReceiptWhatsApp() {
  if (currentViewingInvoice) {
    sendInvoiceWhatsAppDirect(currentViewingInvoice.sale.id);
  }
}

// -------------------------------------------------------------
// AUDIT LOGS & HELPERS
// -------------------------------------------------------------
async function loadAuditLogs() {
  try {
    const res = await fetch('/api/audit-logs');
    const logs = await res.json();
    const container = document.getElementById('audit-logs-table-container');
    if (!container) return;

    if (!logs || logs.length === 0) {
      container.innerHTML = `<div class="p-4 text-center text-slate-400">No audit log records recorded yet.</div>`;
      return;
    }

    container.innerHTML = logs.map(l => `
      <div class="p-2 flex justify-between items-center text-[11px]">
        <div>
          <span class="font-bold text-indigo-700">[${l.action}]</span>
          <span class="text-slate-800 ml-1">${l.entity_type} (#${l.entity_id || '-'})</span>
          <span class="text-slate-500 ml-2">${l.details || ''}</span>
        </div>
        <div class="text-slate-400 text-[10px]">
          <span>${l.username}</span> | <span>${l.created_at}</span>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('Failed to load audit logs:', err);
  }
}

async function loadCustomersDatalist() {
  try {
    const [custRes, ledgerRes] = await Promise.all([
      fetch('/api/customers'),
      fetch('/api/accounting/party-ledgers?type=all').catch(() => null)
    ]);
    const customers = await custRes.json();
    window._cachedCustomers = Array.isArray(customers) ? customers : [];
    let partyLedgers = [];
    if (ledgerRes && ledgerRes.ok) {
      const lData = await ledgerRes.json();
      if (lData && Array.isArray(lData.ledgers)) partyLedgers = lData.ledgers;
    }
    window._cachedPartyLedgers = partyLedgers;

    const datalist = document.getElementById('customers-datalist');
    if (datalist) {
      const seen = new Set();
      const opts = [];
      for (const l of partyLedgers) {
        if (l.sub_type === 'debtor' || /debtor/i.test(l.group_name || '') || l.account_name === 'Walk in Customer') {
          if (!seen.has(l.account_name.toLowerCase())) {
            seen.add(l.account_name.toLowerCase());
            opts.push(`<option value="${escapeHtml(l.account_name)}">${escapeHtml(l.group_name || 'Sundry Debtors')}</option>`);
          }
        }
      }
      for (const c of window._cachedCustomers) {
        if (c.name && !seen.has(c.name.toLowerCase())) {
          seen.add(c.name.toLowerCase());
          opts.push(`<option value="${escapeHtml(c.name)}"></option>`);
        }
      }
      datalist.innerHTML = opts.join('');
    }

    const vList = document.getElementById('vendors-datalist');
    if (vList) {
      const vSeen = new Set();
      const vOpts = [];
      for (const l of partyLedgers) {
        if (l.sub_type === 'creditor' || /creditor|purchase|expense/i.test(l.group_name || '')) {
          if (!vSeen.has(l.account_name.toLowerCase())) {
            vSeen.add(l.account_name.toLowerCase());
            vOpts.push(`<option value="${escapeHtml(l.account_name)}">${escapeHtml(l.group_name || 'Sundry Creditors')}</option>`);
          }
        }
      }
      vList.innerHTML = vOpts.join('');
    }
  } catch (err) {
    console.error('Failed to load customers/party datalist:', err);
  }
}

function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  const toastMsg = document.getElementById('toast-message');
  const toastIcon = document.getElementById('toast-icon');

  toastMsg.innerText = message;
  if (type === 'success') {
    toastIcon.className = 'ph-bold ph-check-circle text-emerald-400 text-base';
  } else if (type === 'error') {
    toastIcon.className = 'ph-bold ph-warning-circle text-rose-400 text-base';
  } else {
    toastIcon.className = 'ph-bold ph-info text-sky-400 text-base';
  }

  toast.classList.remove('translate-y-20', 'opacity-0');
  setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3500);
}

// ==============================================================
// 14. GOOGLE BUSINESS PROFILE & LOCAL SEO DOMINANCE HUB
// ==============================================================
let gbpGlobalData = null;

async function loadGbpOverview() {
  try {
    const res = await fetch('/api/gbp/overview');
    const data = await res.json();
    gbpGlobalData = data;

    const s = data.settings;
    const audit = data.seoAudit;

    // Update KPIs
    const kpiScore = document.getElementById('gbp-kpi-score');
    const kpiGrade = document.getElementById('gbp-kpi-grade');
    const kpiMeter = document.getElementById('gbp-kpi-meter');
    if (kpiScore) kpiScore.innerText = `${audit.score}%`;
    if (kpiGrade) kpiGrade.innerText = audit.grade;
    if (kpiMeter) {
      kpiMeter.style.width = `${audit.score}%`;
      kpiMeter.className = audit.score >= 80 ? 'bg-emerald-500 h-2 rounded-full' : audit.score >= 60 ? 'bg-amber-500 h-2 rounded-full' : 'bg-rose-500 h-2 rounded-full';
    }

    const reviewsCount = document.getElementById('gbp-kpi-reviews-count');
    if (reviewsCount) reviewsCount.innerText = data.reviews.length;

    const boosterStatus = document.getElementById('gbp-kpi-booster-status');
    if (boosterStatus) {
      boosterStatus.innerText = s.gbp_auto_review_request ? 'AUTO-PILOT' : 'MANUAL';
      boosterStatus.className = s.gbp_auto_review_request ? 'text-xl font-black text-emerald-600' : 'text-xl font-black text-slate-500';
    }

    const primaryCat = document.getElementById('gbp-kpi-category');
    if (primaryCat) primaryCat.innerText = s.gbp_primary_category;

    // Live SERP Preview
    const pTitle = document.getElementById('preview-gbp-title');
    const pCat = document.getElementById('preview-gbp-cat');
    const pAddr = document.getElementById('preview-gbp-addr');
    const pPhone = document.getElementById('preview-gbp-phone');
    const pCall = document.getElementById('preview-btn-call');
    const pDir = document.getElementById('preview-btn-dir');

    if (pTitle) pTitle.innerText = s.gbp_business_name || appSettings.shop_name || 'Your Business Name';
    if (pCat) pCat.innerText = s.gbp_primary_category || '';
    if (pAddr) pAddr.innerText = s.address || 'Configure address in Settings';
    if (pPhone) pPhone.innerText = s.phone || 'Not configured';
    if (pCall) pCall.href = s.phone ? `tel:${s.phone}` : '#';
    if (pDir) pDir.href = s.gbp_maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.gbp_business_name)}`;

    const reviewDisplay = document.getElementById('gbp-review-link-display');
    if (reviewDisplay) reviewDisplay.value = s.gbp_review_url;

    // Bio & Categories
    const bioBox = document.getElementById('gbp-bio-content');
    const bioLen = document.getElementById('gbp-bio-length');
    if (bioBox) {
      bioBox.value = s.gbp_description;
      if (bioLen) bioLen.innerText = `${s.gbp_description.length} / 750 chars`;
    }
    const secCat = document.getElementById('gbp-sec-cat-text');
    if (secCat) secCat.innerText = s.gbp_secondary_categories;

    // Populate Recent Sales for 1-Click Review booster
    renderGbpRecentSales(data.recentSalesForReview);

    // Populate Service Catalog (20+ items)
    renderGbpCatalog(data.catalog);

    // Populate Google Maps Q&As
    renderGbpQnA(data.qna);

    // Populate Google Posts
    renderGbpPosts(data.posts);

    // Populate Audit Checklist
    renderGbpAudit(audit.factors);

  } catch (err) {
    console.error('Failed to load GBP overview:', err);
  }
}

function renderGbpRecentSales(sales) {
  const container = document.getElementById('gbp-recent-sales-list');
  if (!container) return;

  if (!sales || sales.length === 0) {
    container.innerHTML = '<div class="text-center py-6 text-slate-400 text-xs">No recent sales with customer phone numbers found.</div>';
    return;
  }

  container.innerHTML = sales.map(s => `
    <div class="flex items-center justify-between p-3 bg-slate-50 hover:bg-slate-100 rounded-xl border border-slate-200 transition">
      <div>
        <div class="text-xs font-bold text-slate-800">${escapeHtml(s.customer_name)}</div>
        <div class="text-[11px] text-slate-500 font-mono">${escapeHtml(s.customer_phone)} &bull; ${escapeHtml(s.invoice_no)} &bull; ₹${Number(s.total_amount).toFixed(2)}</div>
      </div>
      <button onclick="sendManualGbpReview(${s.id}, '${escapeHtml(s.customer_name)}', '${escapeHtml(s.customer_phone)}', 'digital assistance')" class="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center space-x-1 shadow-sm">
        <i class="ph-bold ph-whatsapp-logo text-sm"></i>
        <span>Send 5★ Invite</span>
      </button>
    </div>
  `).join('');
}

function renderGbpCatalog(catalog) {
  const container = document.getElementById('gbp-catalog-list');
  if (!container) return;

  container.innerHTML = catalog.map((c, i) => `
    <div class="p-3 bg-slate-50 rounded-xl border border-slate-200 hover:border-indigo-300 transition space-y-1.5">
      <div class="flex items-start justify-between">
        <div>
          <span class="text-[10px] uppercase font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">${escapeHtml(c.category)}</span>
          <h5 class="text-xs font-bold text-slate-900 mt-1">${escapeHtml(c.name)}</h5>
        </div>
        <div class="flex items-center space-x-2">
          <span class="text-xs font-extrabold text-slate-800">${escapeHtml(c.price)}</span>
          <button onclick="copyToClipboard('${escapeHtml(c.name)} - ${escapeHtml(c.description)}', this)" class="text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1 rounded-md shadow-sm flex items-center space-x-1">
            <i class="ph-bold ph-copy"></i>
            <span>Copy for Google</span>
          </button>
        </div>
      </div>
      <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(c.description)}</p>
    </div>
  `).join('');
}

function renderGbpQnA(qna) {
  const container = document.getElementById('gbp-qna-list');
  if (!container) return;

  container.innerHTML = qna.map((q, i) => `
    <div class="p-3 bg-slate-50 rounded-xl border border-slate-200 hover:border-amber-300 transition space-y-1.5">
      <div class="flex items-start justify-between">
        <div class="flex items-center space-x-1.5">
          <span class="w-5 h-5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold flex items-center justify-center shrink-0">Q</span>
          <h5 class="text-xs font-bold text-slate-900">${escapeHtml(q.question)}</h5>
        </div>
        <button onclick="copyToClipboard('Q: ${escapeHtml(q.question)}\\nA: ${escapeHtml(q.answer)}', this)" class="text-[11px] font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 px-2 py-0.5 rounded shadow-sm whitespace-nowrap">
          Copy Q&amp;A
        </button>
      </div>
      <div class="flex items-start space-x-1.5 pl-6">
        <span class="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold flex items-center justify-center shrink-0">A</span>
        <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(q.answer)}</p>
      </div>
    </div>
  `).join('');
}

function renderGbpPosts(posts) {
  const container = document.getElementById('gbp-posts-list');
  if (!container) return;

  container.innerHTML = posts.map(p => `
    <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 hover:border-indigo-300 transition space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-100 text-indigo-800">${escapeHtml(p.post_type)}</span>
        <button onclick="copyToClipboard('${escapeHtml(p.title)}\\n\\n${escapeHtml(p.content)}${appSettings.phone ? '\\n\\nCall: ' + escapeHtml(appSettings.phone) : ''}', this)" class="text-xs font-bold text-indigo-600 hover:underline flex items-center space-x-1">
          <i class="ph-bold ph-copy"></i>
          <span>Copy Post Content</span>
        </button>
      </div>
      <h5 class="text-xs font-bold text-slate-900">${escapeHtml(p.title)}</h5>
      <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(p.content)}</p>
      <div class="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
        <span class="text-slate-400">Button: <strong>${escapeHtml(p.call_to_action)}</strong></span>
        ${p.coupon_code ? `<span class="bg-amber-100 text-amber-800 font-mono text-[10px] font-bold px-2 py-0.5 rounded">Promo: ${escapeHtml(p.coupon_code)}</span>` : ''}
      </div>
    </div>
  `).join('');
}

function renderGbpAudit(factors) {
  const container = document.getElementById('gbp-audit-checklist');
  if (!container) return;

  container.innerHTML = factors.map(f => `
    <div class="flex items-start space-x-2.5 p-2 rounded-lg ${f.passed ? 'bg-emerald-50/70 border border-emerald-100' : 'bg-amber-50/70 border border-amber-100'}">
      <i class="ph-bold ${f.passed ? 'ph-check-circle text-emerald-600' : 'ph-warning text-amber-600'} text-base shrink-0 mt-0.5"></i>
      <div class="flex-1">
        <div class="flex items-center justify-between">
          <span class="font-bold text-slate-800">${escapeHtml(f.title)}</span>
          <span class="text-[10px] font-bold ${f.passed ? 'text-emerald-700' : 'text-amber-700'}">${f.passed ? 'PASSED' : 'ACTION REQUIRED'}</span>
        </div>
        <p class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(f.recommendation)}</p>
      </div>
    </div>
  `).join('');
}

function switchGbpSubTab(tab) {
  document.querySelectorAll('.gbp-sub-panel').forEach(p => p.classList.add('hidden'));
  document.querySelectorAll('.gbp-sub-btn').forEach(b => {
    b.classList.remove('bg-indigo-600', 'text-white', 'shadow-sm');
    b.classList.add('text-slate-600');
  });

  const panel = document.getElementById(`gbp-sub-panel-${tab}`);
  const btn = document.getElementById(`gbp-sub-btn-${tab}`);
  if (panel) panel.classList.remove('hidden');
  if (btn) {
    btn.classList.add('bg-indigo-600', 'text-white', 'shadow-sm');
    btn.classList.remove('text-slate-600');
  }
}

function copyToClipboard(text, btnElement) {
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => {
    showToast('Copied to clipboard!');
    if (btnElement && btnElement.innerText) {
      const orig = btnElement.innerText;
      btnElement.innerText = 'Copied! ✓';
      setTimeout(() => { btnElement.innerText = orig; }, 2000);
    }
  }).catch(() => {
    showToast('Failed to copy', 'error');
  });
}

function copyReviewUrl() {
  const url = document.getElementById('gbp-review-link-display').value;
  copyToClipboard(url);
}

function testGoogleReviewUrl() {
  const url = document.getElementById('gbp-review-link-display').value;
  if (url) {
    window.open(url, '_blank');
  } else {
    showToast('Please configure your Google Review URL in settings', 'error');
  }
}

async function copyLocalSchema() {
  try {
    const res = await fetch('/api/gbp/schema');
    const schema = await res.json();
    const scriptTag = `<script type="application/ld+json">\n${JSON.stringify(schema, null, 2)}\n<\/script>`;
    navigator.clipboard.writeText(scriptTag);
    showToast('LocalBusiness Schema.org code copied! Paste into your website <head>');
  } catch (err) {
    showToast('Failed to generate schema', 'error');
  }
}

function openGbpSettingsModal() {
  if (!gbpGlobalData) return;
  const s = gbpGlobalData.settings;
  document.getElementById('cfg-gbp-place-id').value = s.gbp_place_id || '';
  document.getElementById('cfg-gbp-review-url').value = s.gbp_review_url || '';
  document.getElementById('cfg-gbp-maps-url').value = s.gbp_maps_url || '';
  document.getElementById('cfg-gbp-name').value = s.gbp_business_name || appSettings.shop_name || 'My Business';
  document.getElementById('cfg-gbp-primary-cat').value = s.gbp_primary_category || 'Documentation Service';
  document.getElementById('cfg-gbp-sec-cat').value = s.gbp_secondary_categories || '';
  document.getElementById('cfg-gbp-auto-review').checked = s.gbp_auto_review_request !== 0;

  const m = document.getElementById('modal-gbp-settings');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

function closeGbpSettingsModal() {
  const m = document.getElementById('modal-gbp-settings');
  if (m) {
    m.classList.remove('flex');
    m.classList.add('hidden');
  }
}

function openCreatePostModal() {
  const form = document.getElementById('form-gbp-create-post');
  if (form) form.reset();
  const m = document.getElementById('modal-gbp-create-post');
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
}

function closeCreatePostModal() {
  const m = document.getElementById('modal-gbp-create-post');
  if (m) {
    m.classList.remove('flex');
    m.classList.add('hidden');
  }
}

async function handleCreateGbpPost(e) {
  e.preventDefault();
  const payload = {
    title: document.getElementById('gbp-post-title').value.trim(),
    content: document.getElementById('gbp-post-content').value.trim(),
    post_type: document.getElementById('gbp-post-type').value || 'UPDATE',
    call_to_action: document.getElementById('gbp-post-cta').value || 'CALL_NOW',
    coupon_code: (document.getElementById('gbp-post-coupon').value || '').trim().toUpperCase()
  };

  try {
    const res = await fetch('/api/gbp/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (res.ok && result.success) {
      showToast('Google Post saved to library!');
      closeCreatePostModal();
      if (typeof loadGbpOverview === 'function') await loadGbpOverview();
      switchGbpSubTab('posts');
    } else {
      showToast(result.error || 'Failed to save Google Post', 'error');
    }
  } catch (err) {
    showToast('Network error saving Google Post: ' + err.message, 'error');
  }
}

async function handleSaveGbpSettings(e) {
  e.preventDefault();
  const payload = {
    gbp_place_id: document.getElementById('cfg-gbp-place-id').value.trim(),
    gbp_review_url: document.getElementById('cfg-gbp-review-url').value.trim(),
    gbp_maps_url: document.getElementById('cfg-gbp-maps-url').value.trim(),
    gbp_business_name: document.getElementById('cfg-gbp-name').value.trim(),
    gbp_primary_category: document.getElementById('cfg-gbp-primary-cat').value,
    gbp_secondary_categories: document.getElementById('cfg-gbp-sec-cat').value.trim(),
    gbp_description: document.getElementById('gbp-bio-content') ? document.getElementById('gbp-bio-content').value : '',
    gbp_auto_review_request: document.getElementById('cfg-gbp-auto-review').checked ? 1 : 0
  };

  try {
    const res = await fetch('/api/gbp/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast('Google Business Profile settings saved!');
      closeGbpSettingsModal();
      loadGbpOverview();
    } else {
      showToast(result.error || 'Failed to save', 'error');
    }
  } catch (err) {
    showToast('Network error saving settings', 'error');
  }
}

async function sendManualGbpReview(saleId, customerName, phone, serviceName) {
  try {
    const res = await fetch('/api/gbp/reviews/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sale_id: saleId, customer_name: customerName, customer_phone: phone, service_name: serviceName })
    });
    const result = await res.json();
    if (result.success) {
      if (result.cloudSent) {
        showToast(`5★ Review invitation sent via WhatsApp Cloud API to ${customerName}!`);
      } else if (result.waLink) {
        window.open(result.waLink, '_blank');
        showToast(`Opening WhatsApp chat to send 5★ review link to ${customerName}...`);
      }
      loadGbpOverview();
    } else {
      showToast(result.error || 'Failed to dispatch review request', 'error');
    }
  } catch (err) {
    showToast('Failed to send review invite', 'error');
  }
}

async function handleGenerateAiReply() {
  const custName = document.getElementById('ai-reply-cust-name').value.trim();
  const service = document.getElementById('ai-reply-service').value.trim();
  const rating = parseInt(document.getElementById('ai-reply-rating').value) || 5;

  try {
    const res = await fetch('/api/gbp/reviews/reply-generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_name: custName, rating, service_name: service })
    });
    const data = await res.json();
    document.getElementById('ai-reply-output').value = data.reply;
    showToast('Keyword-optimized reply generated!');
  } catch (err) {
    showToast('Failed to generate reply', 'error');
  }
}

// ==============================================================
// 15. ITEMS & INVENTORY (GOODS, STATIONERY & SERVICES ENGINE)
// ==============================================================
let allInventoryCache = [];
let currentItemFilter = 'all';

async function loadItemsInventory() {
  const tbody = document.getElementById('inventory-table-body');
  if (tbody) renderLoadingState('inventory-table-body', 'Loading catalogue items & inventory...');

  try {
    const res = await fetch('/api/services?format=full');
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const data = await res.json();
    const items = data.items || [];
    const valuation = data.valuation || {};
    allInventoryCache = items;

    // Render Metrics
    const kpiTotal = document.getElementById('inv-kpi-total-items');
    const kpiVal = document.getElementById('inv-kpi-stock-val');
    const kpiLow = document.getElementById('inv-kpi-low-stock');
    const kpiGoods = document.getElementById('inv-kpi-goods-count');

    if (kpiTotal) kpiTotal.innerText = valuation.total_items || items.length;
    if (kpiVal) kpiVal.innerText = `₹${Number(valuation.total_stock_value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (kpiLow) kpiLow.innerText = valuation.low_stock_count || 0;
    if (kpiGoods) kpiGoods.innerText = `${valuation.total_goods || 0} Goods / ${valuation.total_services || 0} Services`;

    renderInventoryTable(filterItemsByCurrentCategory(items));
    loadStockMovementsLog();
  } catch (err) {
    console.error('Failed to load items inventory:', err);
    if (tbody) renderErrorState('inventory-table-body', err.message, 'loadItemsInventory', 'Catalogue & Inventory');
  }
}

function filterItemsByCurrentCategory(items) {
  if (currentItemFilter === 'all') return items;
  if (currentItemFilter === 'goods') return items.filter(x => x.item_type === 'good');
  if (currentItemFilter === 'services') return items.filter(x => x.item_type === 'service');
  if (currentItemFilter === 'pending-hsn') return items.filter(x => x.hsn_pending_verification === 1 || String(x.sac_code || '').toUpperCase() === 'PENDING');
  if (currentItemFilter === 'low-stock') return items.filter(x => x.item_type === 'good' && x.stock_quantity <= x.min_stock_alert);
  return items.filter(x => x.category === currentItemFilter);
}

function setItemCategoryFilter(filterKey, btnElement) {
  currentItemFilter = filterKey;
  document.querySelectorAll('.item-filter-pill').forEach(pill => {
    pill.classList.remove('bg-indigo-600', 'text-white', 'dark:bg-cyan-600');
    pill.classList.add('bg-slate-100', 'text-slate-600', 'dark:bg-slate-800', 'dark:text-slate-400');
  });
  if (btnElement) {
    btnElement.classList.add('bg-indigo-600', 'text-white', 'dark:bg-cyan-600');
    btnElement.classList.remove('bg-slate-100', 'text-slate-600', 'dark:bg-slate-800', 'dark:text-slate-400');
  }
  renderInventoryTable(filterItemsByCurrentCategory(allInventoryCache));
}

function onInventorySearchInput() {
  const query = document.getElementById('inv-search-input')?.value.toLowerCase().trim() || '';
  const filtered = allInventoryCache.filter(item => {
    return (
      item.name.toLowerCase().includes(query) ||
      (item.sac_code && item.sac_code.toLowerCase().includes(query)) ||
      (item.category && item.category.toLowerCase().includes(query))
    );
  });
  renderInventoryTable(filterItemsByCurrentCategory(filtered));
}

function renderInventoryTable(items) {
  const tbody = document.getElementById('inventory-table-body');
  if (!tbody) return;

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-10 text-slate-400 dark:text-slate-500">No items match the selected filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map(item => {
    const isGood = item.item_type === 'good';
    const isLowStock = isGood && item.stock_quantity <= item.min_stock_alert;
    const isOutOfStock = isGood && item.stock_quantity <= 0;

    let stockBadge = '';
    if (isGood) {
      if (isOutOfStock) {
        stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400 border border-rose-300 dark:border-rose-800 flex items-center space-x-1 w-fit"><span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span><span>0 ${item.unit || 'Pcs'} (Out of Stock)</span></span>`;
      } else if (isLowStock) {
        stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-300 dark:border-amber-800 flex items-center space-x-1 w-fit"><span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span><span>${item.stock_quantity} ${item.unit || 'Pcs'} (Low Stock)</span></span>`;
      } else {
        stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 flex items-center space-x-1 w-fit"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span><span>${item.stock_quantity} ${item.unit || 'Pcs'}</span></span>`;
      }
    } else {
      stockBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 w-fit">Service (Portal)</span>`;
    }

    const typeBadge = isGood
      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">GOODS</span>`
      : `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">SERVICE</span>`;

    const margin = (item.default_gross_price > 0 && item.purchase_price > 0)
      ? Math.round(((item.default_gross_price - item.purchase_price) / item.default_gross_price) * 100)
      : (isGood ? 0 : 80);

    const pendingHsnBadge = (item.hsn_pending_verification === 1 || String(item.sac_code || '').toUpperCase() === 'PENDING')
      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-700">Pending HSN Verification</span>`
      : '';
    const caNoteBadge = item.ca_verify_note && !pendingHsnBadge
      ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-300 dark:border-amber-700" title="${escapeHtml(item.ca_verify_note)}">CA Note: ${escapeHtml(item.ca_verify_note)}</span>`
      : '';

    return `
      <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition border-b border-slate-100 dark:border-slate-800/70">
        <td class="py-3 px-4">
          <div class="flex items-center space-x-2">
            ${typeBadge}
            <div>
              <div class="font-bold text-slate-800 dark:text-slate-100 text-xs sm:text-sm flex flex-wrap items-center gap-1.5">
                <span>${escapeHtml(item.name)}</span>
                ${pendingHsnBadge}
                ${caNoteBadge}
              </div>
              <div class="text-[11px] text-slate-400 dark:text-slate-500 flex flex-wrap items-center gap-1.5">
                <span>${escapeHtml(item.category || 'General')}${item.sub_category ? ` / ${escapeHtml(item.sub_category)}` : ''}</span>
                <span>&bull;</span>
                <span class="font-mono">${isGood ? 'HSN' : 'SAC'}: ${escapeHtml(item.sac_code || '-')}</span>
                <span>&bull;</span>
                <span>GST ${item.gst_rate}%</span>
              </div>
            </div>
          </div>
        </td>
        <td class="py-3 px-3">
          ${stockBadge}
        </td>
        <td class="py-3 px-3">
          <div class="flex items-center space-x-1">
            <span class="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">&#8377;${Number(item.default_gross_price).toFixed(2)}</span>
            <button type="button" onclick="quickEditItemPrice(${item.id}, ${Number(item.default_gross_price)})" title="Edit Default Price" class="text-[10px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-indigo-100 text-indigo-600 dark:text-cyan-400">Edit Price</button>
          </div>
          <span class="text-[10px] text-slate-400 block">incl. GST</span>
        </td>
        <td class="py-3 px-3">
          <span class="font-medium text-slate-600 dark:text-slate-400 text-xs">₹${Number(item.purchase_price || 0).toFixed(2)}</span>
          <span class="text-[10px] text-slate-400 block">per ${item.unit || 'unit'}</span>
        </td>
        <td class="py-3 px-3">
          <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400">+${margin}%</span>
        </td>
        <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
          ${isGood ? `
            <button onclick="openStockAdjustModal(${item.id})" title="Adjust or Inward Stock" class="px-2 py-1 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-300 rounded text-xs font-semibold border border-amber-200 dark:border-amber-800 inline-flex items-center space-x-1">
              <i class="ph-bold ph-plus-minus text-xs"></i>
              <span>Stock</span>
            </button>
          ` : ''}
          <button onclick="editInventoryItem(${item.id})" title="Edit Details" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs font-semibold border border-slate-200 dark:border-slate-700 inline-flex items-center space-x-1">
            <i class="ph-bold ph-pencil-simple text-xs"></i>
            <span>Edit</span>
          </button>
          <button onclick="confirmDeleteItem(${item.id}, '${escapeHtml(item.name).replace(/'/g, "\\'")}')" title="Deactivate Item" class="px-2 py-1 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 rounded text-xs font-semibold border border-rose-200 dark:border-rose-800 inline-flex items-center space-x-1">
            <i class="ph-bold ph-trash text-xs"></i>
            <span>Delete</span>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

async function loadStockMovementsLog() {
  const container = document.getElementById('stock-movements-container');
  if (container) renderLoadingState('stock-movements-container', 'Loading recent stock movements...');

  try {
    const res = await fetch('/api/items/movements');
    if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
    const movements = await res.json();
    if (!container) return;

    if (!movements || movements.length === 0) {
      container.innerHTML = `<div class="p-6 text-center text-slate-400 dark:text-slate-500 text-xs">No stock movement logs recorded yet.</div>`;
      return;
    }

    container.innerHTML = movements.slice(0, 10).map(m => {
      const isPlus = m.movement_type === 'PURCHASE' || m.movement_type === 'INWARD_ADJUST' || m.movement_type === 'OPENING_STOCK';
      const badgeClass = isPlus ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-600 dark:text-rose-400';
      const sign = isPlus ? '+' : '-';
      return `
        <div class="flex items-center justify-between p-2.5 rounded-lg border border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 text-xs">
          <div>
            <div class="font-bold text-slate-800 dark:text-slate-200">${escapeHtml(m.item_name)}</div>
            <div class="text-[10px] text-slate-400 flex items-center space-x-1.5 mt-0.5">
              <span class="px-1.5 py-0.2 rounded font-bold ${badgeClass}">${escapeHtml(m.movement_type)}</span>
              <span>&bull;</span>
              <span>${escapeHtml(m.notes || '')}</span>
              <span>&bull;</span>
              <span>${escapeHtml(m.created_at)}</span>
            </div>
          </div>
          <div class="font-mono font-black ${isPlus ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} text-sm">
            ${sign}${m.quantity} ${escapeHtml(m.unit || 'Pcs')}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load stock movements:', err);
    if (container) renderErrorState('stock-movements-container', err.message, 'loadStockMovementsLog', 'Stock Movements');
  }
}

// -------------------------------------------------------------
// STOCK ADJUSTMENT MODAL
// -------------------------------------------------------------
function openStockAdjustModal(itemId) {
  const item = allInventoryCache.find(x => x.id === itemId);
  if (!item) return;

  document.getElementById('adjust-stock-item-id').value = item.id;
  document.getElementById('adjust-stock-item-name').innerText = item.name;
  document.getElementById('adjust-stock-current-val').innerText = `${item.stock_quantity} ${item.unit || 'Pcs'}`;
  document.getElementById('adjust-stock-qty').value = 1;
  document.getElementById('adjust-stock-notes').value = '';
  document.getElementById('adjust-stock-modal').classList.remove('hidden');
}

function closeStockAdjustModal() {
  document.getElementById('adjust-stock-modal').classList.add('hidden');
}

async function handleSaveStockAdjust(e) {
  e.preventDefault();
  const itemId = document.getElementById('adjust-stock-item-id').value;
  const movementType = document.getElementById('adjust-stock-type').value;
  const qty = parseFloat(document.getElementById('adjust-stock-qty').value) || 0;
  const notes = document.getElementById('adjust-stock-notes').value.trim();

  try {
    const res = await fetch('/api/items/stock-adjust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service_id: itemId, movement_type: movementType, quantity: qty, notes })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Stock quantity updated successfully!', 'success');
      closeStockAdjustModal();
      await loadItemsInventory();
      await loadServices();
    } else {
      showToast(result.error || 'Failed to adjust stock', 'error');
    }
  } catch (err) {
    showToast('Network error updating stock', 'error');
  }
}

// -------------------------------------------------------------
// NEW ITEM / PRODUCT MODAL
// -------------------------------------------------------------
function openNewItemModal() {
  document.getElementById('item-form').reset();
  document.getElementById('item-id').value = '';
  document.getElementById('item-modal-title').innerText = 'Add New Goods or Service';
  onItemTypeRadioChange();
  document.getElementById('item-modal').classList.remove('hidden');
}

function closeNewItemModal() {
  document.getElementById('item-modal').classList.add('hidden');
}

function onItemTypeRadioChange() {
  const isGood = document.querySelector('input[name="modal-item-type"]:checked')?.value === 'good';
  const goodFields = document.querySelectorAll('.goods-only-field');
  const hsnLabel = document.getElementById('modal-lbl-hsn');
  
  if (hsnLabel) hsnLabel.innerText = isGood ? 'HSN Code (e.g. 9608 for Pen, 4802 for Paper)' : 'SAC Code (e.g. 998599 for Portal)';
  
  goodFields.forEach(el => {
    if (isGood) el.classList.remove('hidden');
    else el.classList.add('hidden');
  });
}

function editInventoryItem(itemId) {
  const item = allInventoryCache.find(x => x.id === itemId);
  if (!item) return;

  document.getElementById('item-id').value = item.id;
  document.getElementById('item-name').value = item.name;
  document.getElementById('item-sac').value = item.sac_code;
  document.getElementById('item-gst').value = item.gst_rate;
  document.getElementById('item-sell-price').value = item.default_gross_price;
  document.getElementById('item-buy-price').value = item.purchase_price || 0;
  document.getElementById('item-stock-qty').value = item.stock_quantity || 0;
  document.getElementById('item-min-stock').value = item.min_stock_alert || 5;
  document.getElementById('item-unit').value = item.unit || 'Pcs';
  document.getElementById('item-category').value = item.category || 'General';
  if (document.getElementById('item-sub-category')) document.getElementById('item-sub-category').value = item.sub_category || '';
  if (document.getElementById('item-notes')) document.getElementById('item-notes').value = item.notes || '';
  if (document.getElementById('item-pass-through')) document.getElementById('item-pass-through').checked = Boolean(item.is_pass_through);

  const typeRadio = document.querySelector(`input[name="modal-item-type"][value="${item.item_type || 'service'}"]`);
  if (typeRadio) typeRadio.checked = true;

  document.getElementById('item-modal-title').innerText = `Edit ${item.name}`;
  onItemTypeRadioChange();
  document.getElementById('item-modal').classList.remove('hidden');
}

async function handleSaveItemForm(e) {
  e.preventDefault();
  const id = document.getElementById('item-id').value;
  const isGood = document.querySelector('input[name="modal-item-type"]:checked')?.value === 'good';

  const payload = {
    name: document.getElementById('item-name').value.trim(),
    sac_code: document.getElementById('item-sac').value.trim(),
    gst_rate: (() => { const r = parseFloat(document.getElementById('item-gst').value); return Number.isFinite(r) ? r : 18.0; })(),
    default_gross_price: parseFloat(document.getElementById('item-sell-price').value) || 0,
    purchase_price: parseFloat(document.getElementById('item-buy-price').value) || 0,
    stock_quantity: parseFloat(document.getElementById('item-stock-qty').value) || 0,
    min_stock_alert: parseFloat(document.getElementById('item-min-stock').value) || 5,
    unit: document.getElementById('item-unit').value.trim() || (isGood ? 'Pcs' : 'Service'),
    item_type: isGood ? 'good' : 'service',
    category: document.getElementById('item-category').value.trim() || 'General',
    sub_category: document.getElementById('item-sub-category')?.value.trim() || '',
    notes: document.getElementById('item-notes')?.value.trim() || '',
    is_pass_through: document.getElementById('item-pass-through')?.checked ? 1 : 0
  };

  try {
    const url = id ? `/api/services/${id}` : '/api/services';
    const method = id ? 'PUT' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast(id ? 'Item updated successfully!' : 'New item saved to catalog!', 'success');
      closeNewItemModal();
      await loadServices();
      await loadItemsInventory();
    } else {
      showToast(result.error || 'Failed to save item', 'error');
    }
  } catch (err) {
    showToast('Network error saving item', 'error');
  }
}

async function quickEditItemPrice(itemId, currentPrice) {
  const input = prompt('Enter new Default Selling Price (editable per transaction too):', String(currentPrice ?? 0));
  if (input === null) return;
  const parsed = parseFloat(input);
  if (!Number.isFinite(parsed) || parsed < 0) {
    showToast('Enter a valid non-negative price', 'error');
    return;
  }
  const res = await fetch(`/api/catalogue/${itemId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ default_gross_price: parsed })
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Default selling price updated to Rs.${parsed.toFixed(2)}`, 'success');
    await Promise.all([loadServices(), loadItemsInventory()]);
  } else {
    showToast(data.error || 'Price update failed', 'error');
  }
}

async function seedUnifiedCataloguePreset() {
  try {
    const res = await fetch('/api/catalogue/seed-preset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Seeded ${data.seededCount} items (${data.existingCount} already existed)`, 'success');
      await Promise.all([loadServices(), loadItemsInventory()]);
    } else {
      showToast(data.error || 'Seed failed', 'error');
    }
  } catch (err) {
    showToast('Seed error: ' + err.message, 'error');
  }
}

function openBulkRecategorizeModal() {
  document.getElementById('bulk-recategorize-modal')?.classList.remove('hidden');
}

function closeBulkRecategorizeModal() {
  document.getElementById('bulk-recategorize-modal')?.classList.add('hidden');
}

async function handleBulkRecategorizeSubmit(e) {
  e.preventDefault();
  const fromSac = document.getElementById('br-from-sac')?.value.trim();
  const toSac = document.getElementById('br-to-sac')?.value.trim();
  const gstRaw = document.getElementById('br-new-gst')?.value.trim();
  const newCat = document.getElementById('br-new-category')?.value.trim();
  const reason = document.getElementById('br-reason')?.value.trim();

  const res = await fetch('/api/catalogue/bulk-recategorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from_sac_code: fromSac,
      to_sac_code: toSac || undefined,
      new_gst_rate: gstRaw !== '' ? Number(gstRaw) : undefined,
      new_category: newCat || undefined,
      reason: reason || 'Bulk SAC/HSN update (future entries only)'
    })
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Updated ${data.updatedCount} items for future entries (history preserved)`, 'success');
    closeBulkRecategorizeModal();
    await Promise.all([loadServices(), loadItemsInventory()]);
  } else {
    showToast(data.error || 'Bulk re-categorize failed', 'error');
  }
}

async function downloadGstCsv(reportType = 'gstr1') {
  const fromDate = document.getElementById('gst-from-date')?.value || '';
  const toDate = document.getElementById('gst-to-date')?.value || '';
  const ep = reportType === 'gstr3b' ? '/api/reports/gstr3b' : '/api/reports/gstr1';
  const res = await fetch(`${ep}?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}&format=csv`);
  if (!res.ok) {
    showToast('Failed to export GST CSV', 'error');
    return;
  }
  const csv = await res.text();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${reportType.toUpperCase()}_${fromDate || 'all'}_to_${toDate || 'now'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  showToast(`Exported ${reportType.toUpperCase()} CSV`, 'success');
}

// ==============================================================
// 16. POS MULTI-ITEM CART (GOODS & SERVICES INVOICE ENGINE)
// ==============================================================
let posCart = [];

function addCurrentSelectionToCart() {
  const sel = document.getElementById('sel-service');
  const servId = parseInt(sel.value);
  const s = servicesList.find(x => x.id === servId);
  if (!s) {
    showToast('Please select a valid item first', 'info');
    return;
  }

  const grossRate = parseFloat(document.getElementById('inp-gross-rate').value) || s.default_gross_price;
  const qty = parseFloat(document.getElementById('inp-qty').value) || 1;

  addItemToPosCart(s.id, qty, grossRate);
  showToast(`Added ${qty}x ${s.name} to bill`, 'success');
}

function addItemToPosCart(itemId, qty = 1, customRate = null) {
  const item = servicesList.find(x => x.id === parseInt(itemId));
  if (!item) return;

  const rate = customRate !== null ? parseFloat(customRate) : item.default_gross_price;
  const quantity = parseFloat(qty) || 1;

  const existingIdx = posCart.findIndex(x => x.service_id === item.id);
  if (existingIdx >= 0) {
    posCart[existingIdx].quantity += quantity;
  } else {
    posCart.push({
      service_id: item.id,
      service_name: item.name,
      sac_code: item.sac_code,
      quantity: quantity,
      gross_rate: rate,
      gst_rate: item.gst_rate,
      item_type: item.item_type || 'service',
      unit: item.unit || 'Pcs'
    });
  }

  renderPosCart();
}

function quickAddPosItem(itemName, defaultPrice, defaultQty = 1) {
  const item = servicesList.find(x => x.name.toLowerCase().includes(itemName.toLowerCase()));
  if (item) {
    addItemToPosCart(item.id, defaultQty, defaultPrice || item.default_gross_price);
    showToast(`Added ${item.name} to bill`, 'success');
  } else {
    showToast(`Item ${itemName} not found in catalog`, 'info');
  }
}

function removePosCartItem(idx) {
  posCart.splice(idx, 1);
  renderPosCart();
}

function updatePosCartQty(idx, newQty) {
  const qty = parseFloat(newQty) || 1;
  if (posCart[idx]) {
    posCart[idx].quantity = Math.max(1, qty);
    renderPosCart();
  }
}

function renderPosCart() {
  const container = document.getElementById('pos-cart-items-container');
  const cartSummary = document.getElementById('pos-cart-summary');
  const emptyState = document.getElementById('pos-cart-empty-state');
  const cartCountBadge = document.getElementById('pos-cart-count-badge');
  if (!container) return;

  if (cartCountBadge) cartCountBadge.innerText = `${posCart.length} Items`;

  if (posCart.length === 0) {
    container.innerHTML = '';
    if (emptyState) emptyState.classList.remove('hidden');
    if (cartSummary) cartSummary.classList.add('hidden');
    recalculateSale();
    return;
  }

  if (emptyState) emptyState.classList.add('hidden');
  if (cartSummary) cartSummary.classList.remove('hidden');

  let totalTaxable = 0;
  let totalGst = 0;
  let totalGross = 0;

  container.innerHTML = posCart.map((item, idx) => {
    const lineTotal = item.gross_rate * item.quantity;
    const gstRate = (item.gst_rate !== null && item.gst_rate !== undefined && Number.isFinite(Number(item.gst_rate))) ? Number(item.gst_rate) : 18.0;
    const lineTaxable = gstRate === 0 ? lineTotal : lineTotal / (1 + gstRate / 100);
    const lineGst = lineTotal - lineTaxable;

    totalTaxable += lineTaxable;
    totalGst += lineGst;
    totalGross += lineTotal;

    const isGood = item.item_type === 'good';
    const typeBadge = isGood
      ? `<span class="text-[9px] px-1 py-0.2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold rounded">GOODS</span>`
      : `<span class="text-[9px] px-1 py-0.2 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold rounded">SERVICE</span>`;

    return `
      <div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-xs">
        <div class="flex-1 min-w-0 pr-2">
          <div class="flex items-center space-x-1.5">
            ${typeBadge}
            <span class="font-bold text-slate-800 dark:text-slate-100 truncate">${item.service_name}</span>
          </div>
          <div class="text-[10px] text-slate-400 dark:text-slate-500">
            ${isGood ? 'HSN' : 'SAC'}: ${item.sac_code} &bull; GST ${item.gst_rate}% &bull; Rate: ₹${item.gross_rate}
          </div>
        </div>

        <div class="flex items-center space-x-3 shrink-0">
          <div class="flex items-center space-x-1">
            <input type="number" min="1" step="1" value="${item.quantity}" onchange="updatePosCartQty(${idx}, this.value)" class="w-14 text-center px-1.5 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-900 font-bold text-slate-800 dark:text-slate-100">
            <span class="text-[10px] text-slate-400">${item.unit || 'Pcs'}</span>
          </div>

          <span class="font-mono font-bold text-slate-900 dark:text-slate-100 min-w-[65px] text-right">₹${lineTotal.toFixed(2)}</span>

          <button type="button" onclick="removePosCartItem(${idx})" title="Remove item" class="text-rose-500 hover:text-rose-700 p-1">
            <i class="ph-bold ph-trash text-sm"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Update summary totals
  const roundedTotal = Math.round(totalGross);
  const roundOff = (roundedTotal - totalGross).toFixed(2);

  const cartSubtotalEl = document.getElementById('cart-subtotal');
  const cartGstEl = document.getElementById('cart-gst');
  const cartRoundEl = document.getElementById('cart-roundoff');
  const cartTotalEl = document.getElementById('cart-total');
  const lblBillSum = document.getElementById('lbl-bill-sum');

  if (cartSubtotalEl) cartSubtotalEl.innerText = `₹${totalTaxable.toFixed(2)}`;
  if (cartGstEl) cartGstEl.innerText = `₹${totalGst.toFixed(2)}`;
  if (cartRoundEl) cartRoundEl.innerText = `₹${roundOff}`;
  if (cartTotalEl) cartTotalEl.innerText = `₹${roundedTotal.toFixed(2)}`;
  if (lblBillSum) lblBillSum.innerText = `₹${roundedTotal.toFixed(2)}`;
}

// Global Quick Search Filter (legacy - now backed by API)
function handleGlobalSearch(query) {
  query = (query || '').toLowerCase().trim();
  if (!query) return;
  handleGlobalSearchLive(query);
}

// ==============================================================
// 1. QUOTATIONS & ESTIMATES CONTROLLER
// ==============================================================
let quotationsCache = [];
let quoteItemRows = [];

async function loadQuotations() {
  const tbody = document.getElementById('quotations-table-body');
  try {
    const res = await fetch('/api/crm/quotations');
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    quotationsCache = Array.isArray(data) ? data : (data.quotations || []);
    if (!tbody) return;

    if (!quotationsCache || quotationsCache.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-slate-400">No quotations found. Click "Create New Quotation" to get started.</td></tr>`;
      return;
    }

    let totalVal = 0;
    let invoicedCnt = 0;
    let pendingCnt = 0;

    tbody.innerHTML = quotationsCache.map(q => {
      const totalAmt = parseFloat(q.total_amount) || 0;
      totalVal += totalAmt;
      if (q.status === 'Invoiced') invoicedCnt++;
      else pendingCnt++;

      const statusBadge = q.status === 'Invoiced'
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">✓ Invoiced (Tally)</span>`
        : q.status === 'Approved'
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">Approved</span>`
        : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">${q.status || 'Draft'}</span>`;

      const convertBtn = q.status !== 'Invoiced'
        ? `<button onclick="convertQuoteToSale(${q.id}, '${q.quote_no}')" title="Convert to Tax Invoice & Queue Tally Voucher" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-2.5 py-1 rounded shadow flex items-center space-x-1">
             <i class="ph-bold ph-lightning"></i><span>Convert to Sale</span>
           </button>`
        : `<span class="text-[10px] text-emerald-600 font-bold flex items-center justify-end"><i class="ph-bold ph-check mr-1"></i>Synced</span>`;

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
          <td class="py-3 px-4 font-bold font-mono text-indigo-600 dark:text-indigo-400">#${q.quote_no}</td>
          <td class="py-3 px-3 font-bold text-slate-800 dark:text-slate-100">${q.customer_name}</td>
          <td class="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">${q.customer_phone}</td>
          <td class="py-3 px-3 text-slate-600 dark:text-slate-400 font-mono">₹${Number(q.taxable_amount).toFixed(2)}</td>
          <td class="py-3 px-3 text-slate-600 dark:text-slate-400 font-mono">₹${Number(q.gst_amount).toFixed(2)}</td>
          <td class="py-3 px-3 font-bold text-slate-900 dark:text-white font-mono">₹${Number(q.total_amount).toFixed(2)}</td>
          <td class="py-3 px-3">${statusBadge}</td>
          <td class="py-3 px-4 text-right space-x-1 flex items-center justify-end whitespace-nowrap">
            ${convertBtn}
            <button onclick="window.open('/api/crm/quotations/' + ${q.id} + '/print', '_blank')" title="Print / PDF Quotation" class="text-indigo-600 hover:bg-indigo-50 p-1.5 rounded">
              <i class="ph-bold ph-printer text-base"></i>
            </button>
            <button onclick="openEditQuotationModal(${q.id})" title="Edit Quotation" class="text-blue-600 hover:bg-blue-50 p-1.5 rounded">
              <i class="ph-bold ph-pencil text-base"></i>
            </button>
            <button onclick="confirmDeleteQuotation(${q.id}, '${escapeHtml(q.quote_no)}')" title="Delete Quotation" class="text-rose-600 hover:bg-rose-50 p-1.5 rounded">
              <i class="ph-bold ph-trash text-base"></i>
            </button>
            <button onclick="shareQuotationWhatsApp('${q.quote_no}', '${q.customer_name}', '${q.customer_phone}', ${q.total_amount})" title="Share via WhatsApp" class="text-emerald-600 hover:bg-emerald-50 p-1.5 rounded">
              <i class="ph-bold ph-whatsapp-logo text-base"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    // Update metrics
    if (document.getElementById('quote-cnt-total')) document.getElementById('quote-cnt-total').innerText = quotationsCache.length;
    if (document.getElementById('quote-val-total')) document.getElementById('quote-val-total').innerText = `₹${totalVal.toFixed(2)}`;
    if (document.getElementById('quote-cnt-invoiced')) document.getElementById('quote-cnt-invoiced').innerText = invoicedCnt;
    if (document.getElementById('quote-cnt-pending')) document.getElementById('quote-cnt-pending').innerText = pendingCnt;

  } catch (err) {
    console.error('Failed to load quotations:', err);
  }
}

function openNewQuotationModal() {
  quoteItemRows = [];
  document.getElementById('quotation-form').reset();
  const validUntil = new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0];
  document.getElementById('quote-valid-until').value = validUntil;
  addQuotationItemRow();
  document.getElementById('quotation-modal').classList.remove('hidden');
}

function closeQuotationModal() {
  document.getElementById('quotation-modal').classList.add('hidden');
}

function addQuotationItemRow() {
  const rowId = Date.now() + Math.random().toString(36).substring(2, 5);
  quoteItemRows.push({
    id: rowId,
    service_id: null,
    name: '',
    quantity: 1,
    rate: 0,
    gst_rate: 18,
    total: 0,
    item_type: 'service'
  });
  renderQuotationRows();
}

function removeQuotationItemRow(rowId) {
  if (quoteItemRows.length <= 1) return;
  quoteItemRows = quoteItemRows.filter(r => r.id !== rowId);
  renderQuotationRows();
  recalcQuotationTotals();
}

function renderQuotationRows() {
  const tbody = document.getElementById('quote-items-tbody');
  if (!tbody) return;

  tbody.innerHTML = quoteItemRows.map((r, idx) => {
    return `
      <tr class="border-b border-slate-100 dark:border-slate-800">
        <td class="p-2">
          <select onchange="onQuoteItemSelect('${r.id}', this.value)" class="w-full text-xs p-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-[#131c31] text-slate-800 dark:text-white">
            <option value="">-- Select Service or Goods --</option>
            ${servicesList.map(s => `<option value="${s.id}" ${r.service_id == s.id ? 'selected' : ''}>${s.name} [${s.category}] - ₹${s.price}</option>`).join('')}
          </select>
        </td>
        <td class="p-2">
          <input type="number" min="1" step="1" value="${r.quantity}" oninput="updateQuoteRow('${r.id}', 'quantity', this.value)" class="w-full text-xs p-1.5 border border-slate-300 dark:border-slate-700 rounded text-center bg-white dark:bg-[#131c31] text-slate-800 dark:text-white font-bold">
        </td>
        <td class="p-2">
          <input type="number" min="0" step="0.5" value="${r.rate}" oninput="updateQuoteRow('${r.id}', 'rate', this.value)" class="w-full text-xs p-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-[#131c31] text-slate-800 dark:text-white font-bold">
        </td>
        <td class="p-2">
          <select onchange="updateQuoteRow('${r.id}', 'gst_rate', this.value)" class="w-full text-xs p-1.5 border border-slate-300 dark:border-slate-700 rounded bg-white dark:bg-[#131c31] text-slate-800 dark:text-white">
            <option value="0" ${r.gst_rate == 0 ? 'selected' : ''}>0%</option>
            <option value="5" ${r.gst_rate == 5 ? 'selected' : ''}>5%</option>
            <option value="12" ${r.gst_rate == 12 ? 'selected' : ''}>12%</option>
            <option value="18" ${r.gst_rate == 18 ? 'selected' : ''}>18%</option>
            <option value="28" ${r.gst_rate == 28 ? 'selected' : ''}>28%</option>
          </select>
        </td>
        <td class="p-2 font-mono font-bold text-slate-900 dark:text-white">
          ₹${(r.quantity * r.rate).toFixed(2)}
        </td>
        <td class="p-2 text-center">
          <button type="button" onclick="removeQuotationItemRow('${r.id}')" class="text-rose-400 hover:text-rose-600 p-1">
            <i class="ph-bold ph-trash"></i>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function onQuoteItemSelect(rowId, serviceId) {
  const row = quoteItemRows.find(r => r.id === rowId);
  if (!row) return;
  const s = servicesList.find(x => x.id == serviceId);
  if (s) {
    row.service_id = s.id;
    row.name = s.name;
    row.rate = s.price;
    row.gst_rate = (s.gst_rate !== null && s.gst_rate !== undefined && Number.isFinite(Number(s.gst_rate))) ? Number(s.gst_rate) : 18;
    row.item_type = s.item_type || 'service';
    row.sac_code = s.sac_code || '998599';
    row.unit = s.unit || 'Pcs';
  }
  renderQuotationRows();
  recalcQuotationTotals();
}

function updateQuoteRow(rowId, field, val) {
  const row = quoteItemRows.find(r => r.id === rowId);
  if (!row) return;
  row[field] = parseFloat(val) || 0;
  renderQuotationRows();
  recalcQuotationTotals();
}

function recalcQuotationTotals() {
  let subtotal = 0;
  let totalGst = 0;

  for (const r of quoteItemRows) {
    const lineTotal = r.quantity * r.rate;
    const gstRate = r.gst_rate || 0;
    const taxable = gstRate > 0 ? (lineTotal / (1 + gstRate / 100)) : lineTotal;
    const tax = lineTotal - taxable;
    subtotal += taxable;
    totalGst += tax;
  }

  const discount = parseFloat(document.getElementById('quote-discount')?.value) || 0;
  const grandTotal = Math.max(0, subtotal + totalGst - discount);
  if (document.getElementById('quote-sum-taxable')) document.getElementById('quote-sum-taxable').innerText = `₹${subtotal.toFixed(2)}`;
  if (document.getElementById('quote-sum-gst')) document.getElementById('quote-sum-gst').innerText = `₹${totalGst.toFixed(2)}`;
  if (document.getElementById('quote-sum-total')) document.getElementById('quote-sum-total').innerText = `₹${grandTotal.toFixed(2)}`;
}

async function handleSaveQuotation(e) {
  e.preventDefault();
  const validItems = quoteItemRows.filter(r => r.name && r.rate > 0);
  if (validItems.length === 0) {
    showToast('Please select at least one valid line item for the quotation.', 'error');
    return;
  }

  let subtotal = 0;
  let totalGst = 0;
  for (const r of validItems) {
    const lineTotal = r.quantity * r.rate;
    const gstRate = r.gst_rate || 0;
    const taxable = gstRate > 0 ? (lineTotal / (1 + gstRate / 100)) : lineTotal;
    subtotal += taxable;
    totalGst += (lineTotal - taxable);
  }

  const discount = parseFloat(document.getElementById('quote-discount')?.value) || 0;
  const terms = document.getElementById('quote-terms')?.value.trim() || '';

  const payload = {
    customer_name: document.getElementById('quote-cust-name').value.trim(),
    customer_phone: document.getElementById('quote-cust-phone').value.trim(),
    customer_email: document.getElementById('quote-cust-email').value.trim(),
    customer_gstin: document.getElementById('quote-cust-gstin').value.trim(),
    valid_until: document.getElementById('quote-valid-until').value,
    items: validItems,
    taxable_amount: subtotal,
    gst_amount: totalGst,
    discount_amount: discount,
    terms_conditions: terms,
    total_amount: Math.max(0, subtotal + totalGst - discount),
    notes: document.getElementById('quote-notes').value.trim()
  };

  try {
    const res = await fetch('/api/crm/quotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Quotation #${result.quoteNo} generated successfully!`, 'success');
      closeQuotationModal();
      await loadQuotations();
    }
  } catch (err) {
    showToast('Failed to save quotation: ' + err.message, 'error');
  }
}

async function convertQuoteToSale(quoteId, quoteNo) {
  if (!confirm(`Are you sure you want to convert Quotation #${quoteNo} into an official Tax Invoice? This will automatically queue a Sales Voucher for TallyPrime.`)) {
    return;
  }

  try {
    const res = await fetch(`/api/crm/quotations/${quoteId}/convert-to-sale`, { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      showToast(`Quotation #${quoteNo} converted to Tax Invoice #${result.invoiceNo}! Queued for TallyPrime.`, 'success');
      await loadQuotations();
    } else {
      showToast(result.error || 'Failed to convert quotation', 'error');
    }
  } catch (err) {
    showToast('Conversion failed: ' + err.message, 'error');
  }
}

function shareQuotationWhatsApp(quoteNo, custName, phone, amount) {
  const shop = appSettings.shop_name || 'Our Business';
  const text = `*OFFICIAL QUOTATION from ${shop}*\nDear ${custName},\nThank you for choosing ${shop}.\nQuotation Reference: *#${quoteNo}*\nTotal Estimated Amount: *₹${Number(amount).toFixed(2)}*\n\nPlease reply to confirm this quotation or visit our center.\nHelpline: ${appSettings.phone || ''}`;
  window.open(`https://wa.me/91${phone.replace(/[^0-9]/g, '').slice(-10)}?text=${encodeURIComponent(text)}`, '_blank');
}

// ==============================================================
// 2. CUSTOMER REACTIVATION (30 / 60 / 90 DAYS) CONTROLLER
// ==============================================================
let currentReactivationDays = 30;

function filterReactivations(days) {
  currentReactivationDays = days;
  ['30', '60', '90'].forEach(d => {
    const btn = document.getElementById(`btn-react-${d}`);
    if (btn) {
      btn.className = (Number(d) === days)
        ? 'px-3 py-1.5 text-xs font-bold rounded-lg bg-teal-500 text-slate-950 shadow'
        : 'px-3 py-1.5 text-xs font-bold rounded-lg text-slate-400 hover:text-white';
    }
  });
  const title = document.getElementById('reactivations-table-title');
  if (title) title.innerText = `Dormant Customers (${days}+ Days Since Last Visit)`;
  loadReactivations(days);
}

async function loadReactivations(days) {
  days = days || currentReactivationDays || 30;
  try {
    const res = await fetch(`/api/crm/reactivations?days=${days}`);
    const customers = await res.json();
    const tbody = document.getElementById('reactivations-table-body');
    if (!tbody) return;

    if (!customers || customers.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">No dormant customers found in the ${days}+ days inactivity bracket. Retention is looking healthy!</td></tr>`;
      return;
    }

    tbody.innerHTML = customers.map(c => {
      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
          <td class="py-3 px-4 font-bold text-slate-800 dark:text-slate-100">${c.name}</td>
          <td class="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">${c.phone}</td>
          <td class="py-3 px-3 text-slate-600 dark:text-slate-400 font-mono">${c.last_purchase_date || 'N/A'}</td>
          <td class="py-3 px-3 font-bold text-teal-600 dark:text-teal-400 font-mono">${c.days_inactive} days</td>
          <td class="py-3 px-3 text-slate-600 dark:text-slate-400">${c.previous_services || 'Services & Stationery'}</td>
          <td class="py-3 px-3 font-bold font-mono text-slate-900 dark:text-white">₹${Number(c.total_spend || 0).toFixed(2)}</td>
          <td class="py-3 px-4 text-right">
            <button onclick="sendReactivationPrompt('${c.phone}', '${c.name}', '${c.previous_services || 'Digital Services'}', ${c.total_spend || 0})" class="bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow flex items-center space-x-1 ml-auto">
              <i class="ph-bold ph-whatsapp-logo text-sm"></i>
              <span>Send Win-Back Offer</span>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load reactivations:', err);
  }
}

function sendReactivationPrompt(phone, name, pastService, spend) {
  const shop = appSettings.shop_name || 'Our Business';
  const text = `*SPECIAL PRIVILEGE OFFER for ${name} from ${shop}*\nDear ${name},\nWe noticed it's been a while since your last visit for *${pastService}*.\nAs a valued repeat customer, enjoy a *10% loyalty discount* on your next government documentation, printing, or GST service this week!\n\nReply here to reserve your time slot or inquire about any pending paperwork.\nWarm regards,\n${shop}`;
  window.open(`https://wa.me/91${phone.replace(/[^0-9]/g, '').slice(-10)}?text=${encodeURIComponent(text)}`, '_blank');
}

// ==============================================================
// 3. FACEBOOK & META ADS ALL-INDIA CAMPAIGNS CONTROLLER
// ==============================================================
let facebookCampaignsCache = [];

async function loadFacebookCampaigns() {
  try {
    const res = await fetch('/api/facebook/campaigns');
    const data = await res.json();
    facebookCampaignsCache = Array.isArray(data) ? data : (data.campaigns || []);
    const tbody = document.getElementById('facebook-campaigns-table-body');
    if (!tbody) return;

    let activeCnt = 0;
    let totalBudget = 0;
    let totalLeads = 0;
    let totalSpend = 0;

    tbody.innerHTML = facebookCampaignsCache.map(c => {
      const budget = parseFloat(c.daily_budget) || 150;
      const leads = parseInt(c.leads_count) || 0;
      const spend = parseFloat(c.total_spend) || 0;
      const campName = escapeHtml(c.name || c.campaign_name || 'Unnamed Campaign');
      const campCode = escapeHtml(c.meta_campaign_id || c.ad_id || c.campaign_id || '');
      const channelLabel = escapeHtml(c.channel || c.service_category || c.objective || 'Lead Gen');
      let geoLabel = c.target_geography || '';
      if (!geoLabel && c.target_states_json) {
        try {
          const parsedStates = JSON.parse(c.target_states_json);
          geoLabel = Array.isArray(parsedStates) ? parsedStates.join(', ') : String(c.target_states_json);
        } catch (_) {
          geoLabel = String(c.target_states_json);
        }
      }
      if (!geoLabel) geoLabel = 'All India';

      if (c.status === 'ACTIVE') {
        activeCnt++;
        totalBudget += budget;
      }
      totalLeads += leads;
      totalSpend += spend;

      const statusBadge = c.status === 'ACTIVE'
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">● LIVE</span>`
        : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700">PAUSED</span>`;

      return `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
          <td class="py-3 px-4 font-bold text-slate-900 dark:text-white">
            <div>${campName}</div>
            <div class="text-[10px] text-slate-400 font-mono">${campCode}</div>
          </td>
          <td class="py-3 px-3">
            <span class="px-1.5 py-0.5 text-[10px] rounded font-bold ${c.channel === 'Lead Ad' || c.objective === 'LEAD_GENERATION' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'}">${channelLabel}</span>
          </td>
          <td class="py-3 px-3 text-slate-600 dark:text-slate-400 font-medium">${escapeHtml(geoLabel)}</td>
          <td class="py-3 px-3 font-bold text-slate-900 dark:text-white font-mono">₹${budget.toFixed(2)}/day</td>
          <td class="py-3 px-3 font-bold text-blue-600 dark:text-blue-400 font-mono">${leads}</td>
          <td class="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">₹${spend.toFixed(2)}</td>
          <td class="py-3 px-3">${statusBadge}</td>
          <td class="py-3 px-4 text-right space-x-1">
            <button onclick="toggleCampaignStatus(${c.id}, '${c.status}')" class="px-2 py-1 text-xs font-bold rounded ${c.status === 'ACTIVE' ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'}">
              ${c.status === 'ACTIVE' ? 'Pause' : 'Activate'}
            </button>
            <button onclick="updateCampaignBudgetPrompt(${c.id}, ${budget})" class="px-2 py-1 text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded">
              Edit ₹
            </button>
          </td>
        </tr>
      `;
    }).join('');

    // Update aggregate stats
    if (document.getElementById('fb-cnt-active')) document.getElementById('fb-cnt-active').innerText = `${activeCnt} / ${facebookCampaignsCache.length}`;
    if (document.getElementById('fb-val-budget')) document.getElementById('fb-val-budget').innerText = `₹${totalBudget.toLocaleString('en-IN')}`;
    if (document.getElementById('fb-cnt-leads')) document.getElementById('fb-cnt-leads').innerText = totalLeads;
    const cpl = totalLeads > 0 ? (totalSpend / totalLeads) : 18.50;
    if (document.getElementById('fb-val-cpl')) document.getElementById('fb-val-cpl').innerText = `₹${cpl.toFixed(2)}`;
    if (document.getElementById('fb-val-pipeline')) document.getElementById('fb-val-pipeline').innerText = `₹${(totalLeads * 350).toLocaleString('en-IN')}`;

  } catch (err) {
    console.error('Failed to load campaigns:', err);
  }
}

async function toggleCampaignStatus(id, currentStatus) {
  const newStatus = currentStatus === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
  try {
    const res = await fetch(`/api/facebook/campaigns/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Campaign status updated to ${newStatus}!`, 'info');
      await loadFacebookCampaigns();
    } else {
      showToast(result.error || 'Failed to toggle status', 'error');
    }
  } catch (err) {
    showToast('Failed to toggle status: ' + err.message, 'error');
  }
}

async function updateCampaignBudgetPrompt(id, currentBudget) {
  const input = prompt(`Enter daily advertising budget in ₹ (e.g. 100, 150, 200):`, currentBudget);
  if (!input) return;
  const newBudget = parseFloat(input);
  if (isNaN(newBudget) || newBudget < 50) {
    alert('Please enter a valid daily budget (minimum ₹50).');
    return;
  }

  try {
    const res = await fetch(`/api/facebook/campaigns/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daily_budget: newBudget })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Daily budget updated to ₹${newBudget}/day!`, 'success');
      await loadFacebookCampaigns();
    } else {
      showToast(result.error || 'Failed to update budget', 'error');
    }
  } catch (err) {
    showToast('Failed to update budget: ' + err.message, 'error');
  }
}

function openTestLeadModal() {
  document.getElementById('test-lead-modal').classList.remove('hidden');
}

function closeTestLeadModal() {
  document.getElementById('test-lead-modal').classList.add('hidden');
}

async function handleSendTestLead(e) {
  e.preventDefault();
  const payload = {
    campaign_name: document.getElementById('test-lead-campaign').value,
    full_name: document.getElementById('test-lead-name').value.trim(),
    phone_number: document.getElementById('test-lead-phone').value.trim(),
    state: document.getElementById('test-lead-state').value.trim(),
    district: document.getElementById('test-lead-district').value.trim(),
    service_interested: document.getElementById('test-lead-service').value.trim()
  };

  try {
    const res = await fetch('/api/facebook/test-lead', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Meta Lead Injected! ID: ${result.lead_id}, Score: ${result.lead_score} (${result.lead_score_category})`, 'success');
      closeTestLeadModal();
      await loadFacebookCampaigns();
      await loadCrmLeads();
    }
  } catch (err) {
    showToast('Failed to inject test lead: ' + err.message, 'error');
  }
}

// ==============================================================
// 4. CREATIVE & COPY STUDIO (ENGLISH)
// ==============================================================
let currentPromoLang = 'en';

function selectPromoLang(lang) {
  currentPromoLang = 'en';
  const btn = document.getElementById('promo-lang-en');
  if (btn) {
    btn.className = 'promo-lang-btn py-2 px-3 text-xs font-bold rounded-lg border border-pink-500 bg-pink-50 dark:bg-pink-950 text-pink-700 dark:text-pink-300';
  }
}

function loadPromotionalStudio() {
  // Populate service select
  const sel = document.getElementById('promo-service-select');
  if (sel && servicesList.length > 0) {
    sel.innerHTML = '<option value="">-- Choose from Catalog --</option>' +
      servicesList.map(s => {
        const price = s.default_gross_price ?? s.price ?? 0;
        const cat = s.category || (s.item_type === 'good' ? 'Goods' : 'Service');
        return `<option value="${s.id}">${escapeHtml(s.name)} [${escapeHtml(cat)}] - ₹${price}</option>`;
      }).join('');
  }
  loadPromotionalTemplates('all', 'all');
}

async function handleGeneratePromo() {
  const category = document.getElementById('promo-service-category').value;
  const serviceId = document.getElementById('promo-service-select').value;
  const specialOffer = document.getElementById('promo-special-offer').value.trim();

  const payload = {
    category,
    service_id: serviceId || null,
    language: currentPromoLang,
    special_offer: specialOffer
  };

  try {
    const res = await fetch('/api/marketing/generate-promo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success && data.content) {
      const c = data.content;
      document.getElementById('promo-output-headline').value = c.headline || '';
      document.getElementById('promo-output-body').value = c.primary_text || '';
      document.getElementById('promo-output-cta').value = c.cta || '';
      document.getElementById('promo-output-tags').value = c.tags || '';
      const badge = document.getElementById('promo-output-lang-badge');
      if (badge) badge.innerText = 'English';
      showToast('Copy generated successfully!', 'success');
    }
  } catch (err) {
    showToast('Failed to generate copy: ' + err.message, 'error');
  }
}

function copyGeneratedPromo() {
  const headline = document.getElementById('promo-output-headline').value;
  const body = document.getElementById('promo-output-body').value;
  const cta = document.getElementById('promo-output-cta').value;
  const tags = document.getElementById('promo-output-tags').value;
  const full = `${headline}\n\n${body}\n\nCTA: ${cta}\n${tags}`;
  navigator.clipboard.writeText(full).then(() => {
    showToast('All copy copied to clipboard!', 'success');
  });
}

function forwardToWhatsAppBroadcast() {
  const body = document.getElementById('promo-output-body').value;
  if (!body) {
    showToast('Please generate copy first.', 'error');
    return;
  }
  switchTab('whatsapp');
  document.getElementById('wa-direct-text').value = body;
  showToast('Copied to WhatsApp message composer!', 'info');
}

function filterTemplatesLang(lang) {
  loadPromotionalTemplates('all', 'en');
}

async function loadPromotionalTemplates(category, lang) {
  let url = '/api/marketing/promos';
  const params = [];
  if (category && category !== 'all') params.push(`category=${encodeURIComponent(category)}`);
  if (lang && lang !== 'all') params.push(`language=${encodeURIComponent(lang)}`);
  if (params.length > 0) url += `?${params.join('&')}`;

  try {
    const res = await fetch(url);
    const tmpls = await res.json();
    const grid = document.getElementById('templates-grid');
    if (!grid) return;

    if (!tmpls || tmpls.length === 0) {
      grid.innerHTML = `<div class="p-8 text-center text-slate-400 col-span-3">No templates found for this selection.</div>`;
      return;
    }

    grid.innerHTML = tmpls.map(t => {
      const langBadge = 'English';
      const catLabel = escapeHtml(t.service_category || t.category || 'General');
      const subHead = escapeHtml(t.headline || t.call_to_action || '');
      const channelLabel = escapeHtml(t.channel || t.content_type || 'Template');
      return `
        <div class="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-4 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between space-y-3">
          <div>
            <div class="flex justify-between items-center mb-1">
              <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">${catLabel}</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-pink-100 text-pink-700">${langBadge}</span>
            </div>
            <h4 class="font-bold text-xs text-slate-900 dark:text-white line-clamp-1">${escapeHtml(t.title || '')}</h4>
            <div class="text-[11px] font-medium text-slate-700 dark:text-slate-300 mt-1 font-sans line-clamp-2">${subHead}</div>
            <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-2 font-mono whitespace-pre-wrap line-clamp-4 bg-white dark:bg-slate-900 p-2 rounded border border-slate-200 dark:border-slate-800">${escapeHtml(t.body_text || '')}</p>
          </div>
          <div class="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center">
            <span class="text-[10px] text-slate-400 font-bold">${channelLabel}</span>
            <button onclick="copyTemplateCard(${t.id})" class="text-xs font-bold text-pink-600 dark:text-pink-400 hover:underline flex items-center space-x-1">
              <i class="ph-bold ph-copy"></i>
              <span>Use Template</span>
            </button>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error('Failed to load templates:', err);
  }
}

function copyTemplateCard(templateId) {
  fetch(`/api/marketing/promos`)
    .then(r => r.json())
    .then(list => {
      const t = list.find(x => x.id === templateId);
      if (t) {
        document.getElementById('promo-output-headline').value = t.headline || t.title || '';
        document.getElementById('promo-output-body').value = t.body_text || '';
        document.getElementById('promo-output-cta').value = t.cta || t.call_to_action || '';
        document.getElementById('promo-output-tags').value = t.hashtags || '';
        showToast(`Template "${t.title}" loaded into editor!`, 'success');
        const mainScroller = document.getElementById('main-content-scroll');
        if (mainScroller) mainScroller.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
}

// ==============================================================
// PHASE 7: PRODUCTION READINESS & LIVE INTEGRATION AUDIT CONTROLLER
// ==============================================================

async function loadProductionAuditStatus() {
  try {
    const res = await fetch('/api/production/status');
    const data = await res.json();
    if (!data || !data.checks) return;

    // Metrics
    let verifiedCount = 0;
    let simulatedCount = 0;
    let awaitingCount = 0;

    data.checks.forEach(c => {
      if (c.status === 'Tested and verified') verifiedCount++;
      else if (c.status === 'Simulated only') simulatedCount++;
      else if (c.status === 'Awaiting credentials' || c.status === 'Awaiting external approval') awaitingCount++;
    });

    const elVer = document.getElementById('metric-audit-verified');
    if (elVer) elVer.innerText = `${verifiedCount} / ${data.checks.length}`;

    const elSim = document.getElementById('metric-audit-simulated');
    if (elSim) elSim.innerText = `${simulatedCount} / ${data.checks.length}`;

    const elAwait = document.getElementById('metric-audit-awaiting');
    if (elAwait) elAwait.innerText = `${awaitingCount} / ${data.checks.length}`;

    const elBudget = document.getElementById('metric-audit-budget');
    if (elBudget && data.metrics) {
      elBudget.innerText = `₹${data.metrics.activeDailyBudget.toFixed(2)} / ₹${data.metrics.maxDailyBudget.toFixed(2)}`;
    }

    const domainInp = document.getElementById('audit-prod-domain');
    if (domainInp && data.metrics?.productionDomain && data.metrics.productionDomain !== 'Not configured') {
      domainInp.value = data.metrics.productionDomain;
    }

    const domainBase = (data.metrics?.productionDomain && data.metrics.productionDomain !== 'Not configured')
      ? data.metrics.productionDomain
      : 'http://localhost:3300';

    const fbWebUrl = document.getElementById('audit-fb-webhook-url');
    if (fbWebUrl) fbWebUrl.innerText = `${domainBase}/api/facebook/webhook`;

    const waWebUrl = document.getElementById('audit-wa-webhook-url');
    if (waWebUrl) waWebUrl.innerText = `${domainBase}/api/whatsapp/webhook`;

    // Render 12 checks table
    const tbody = document.getElementById('production-audit-table-body');
    if (tbody) {
      tbody.innerHTML = data.checks.map((item, idx) => {
        let badgeClass = 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300';
        let icon = 'ph-question';

        if (item.status === 'Tested and verified') {
          badgeClass = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800';
          icon = 'ph-check-circle';
        } else if (item.status === 'Simulated only') {
          badgeClass = 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 border border-cyan-300 dark:border-cyan-800';
          icon = 'ph-flask';
        } else if (item.status === 'Awaiting credentials') {
          badgeClass = 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800';
          icon = 'ph-key';
        } else if (item.status === 'Awaiting external approval') {
          badgeClass = 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-300 dark:border-purple-800';
          icon = 'ph-hourglass-high';
        } else if (item.status === 'Failed') {
          badgeClass = 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800';
          icon = 'ph-x-circle';
        }

        const dateStr = item.last_checked_at ? item.last_checked_at.slice(0, 16).replace('T', ' ') : 'Just now';

        return `
          <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
            <td class="py-3 px-3 font-mono font-bold text-slate-400">${idx + 1}</td>
            <td class="py-3 px-3">
              <div class="font-bold text-slate-900 dark:text-white">${item.title}</div>
              <div class="text-[10px] text-slate-400 font-mono">${item.check_key}</div>
            </td>
            <td class="py-3 px-3">
              <span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${badgeClass}">
                <i class="ph-bold ${icon} text-xs mr-1"></i><span>${item.status}</span>
              </span>
            </td>
            <td class="py-3 px-3">
              <div class="text-xs text-slate-600 dark:text-slate-300">${escapeHtml(item.detail || '')}</div>
            </td>
            <td class="py-3 px-3 text-right font-mono text-[10px] text-slate-400">
              ${dateStr}
            </td>
          </tr>
        `;
      }).join('');
    }

    // Consent logs & Phase 8 Panels
    await Promise.allSettled([
      loadConsentLogs(),
      loadMetaPermissionsMatrix(),
      loadTallyAgentStatus()
    ]);

  } catch (err) {
    console.error('Error loading production audit:', err);
  }
}

async function runProductionAudit() {
  const btn = document.getElementById('btn-run-audit');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="ph-bold ph-spinner animate-spin mr-1"></i> Running Audit...`;
  }

  try {
    const res = await fetch('/api/production/run-audit', { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      showToast('Comprehensive Production Audit completed! All 12 criteria evaluated.', 'success');
      await loadProductionAuditStatus();
    } else {
      showToast('Audit run reported error: ' + (result.error || 'Unknown'), 'error');
    }
  } catch (err) {
    showToast('Failed to run audit: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="ph-bold ph-arrows-clockwise text-sm"></i> <span>Run Complete Audit</span>`;
    }
  }
}

async function testLiveFacebookApi() {
  const btn = document.getElementById('btn-test-fb');
  const lbl = document.getElementById('live-status-fb-text');
  if (btn) btn.disabled = true;
  if (lbl) lbl.innerText = 'Connecting to Meta Graph API...';

  try {
    const res = await fetch('/api/facebook/test-connection', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      if (lbl) lbl.innerHTML = `<span class="text-emerald-600 font-bold">✓ Connected: ${data.pageName || data.pageId}</span>`;
      showToast(`Meta Graph API Verified: ${data.pageName}`, 'success');
    } else {
      if (lbl) lbl.innerHTML = `<span class="text-amber-600 font-medium">Status: ${data.status} (${data.message || 'Error'})</span>`;
      showToast(data.message || 'Meta connection awaiting credentials', 'info');
    }
    await loadProductionAuditStatus();
  } catch (err) {
    if (lbl) lbl.innerHTML = `<span class="text-rose-600 font-medium">Failed: ${err.message}</span>`;
    showToast('Meta test failed: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function testLiveWhatsAppApi() {
  const btn = document.getElementById('btn-test-wa');
  const lbl = document.getElementById('live-status-wa-text');
  if (btn) btn.disabled = true;
  if (lbl) lbl.innerText = 'Pinging Meta WhatsApp Cloud API...';

  try {
    const res = await fetch('/api/whatsapp/test-connection', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      if (lbl) lbl.innerHTML = `<span class="text-emerald-600 font-bold">✓ Verified: ${data.verifiedName || data.displayPhone}</span>`;
      showToast(`WhatsApp Cloud API Connected: ${data.verifiedName}`, 'success');
    } else {
      if (lbl) lbl.innerHTML = `<span class="text-amber-600 font-medium">Status: ${data.status} (${data.message || 'Missing Token'})</span>`;
      showToast(data.message || 'WhatsApp credentials needed', 'info');
    }
    await loadProductionAuditStatus();
  } catch (err) {
    if (lbl) lbl.innerHTML = `<span class="text-rose-600 font-medium">Failed: ${err.message}</span>`;
    showToast('WhatsApp test failed: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function testLiveTallyApi() {
  const btn = document.getElementById('btn-test-tally');
  const lbl = document.getElementById('live-status-tally-text');
  if (btn) btn.disabled = true;
  if (lbl) lbl.innerText = 'Connecting to TallyPrime at port 9000...';

  try {
    const res = await fetch('/api/tally/test-connection', { method: 'POST' });
    const data = await res.json();
    if (data.online) {
      const compStr = data.companies && data.companies.length > 0 ? data.companies.join(', ') : 'Tally Online';
      if (lbl) lbl.innerHTML = `<span class="text-emerald-600 font-bold">✓ Connected: ${compStr}</span>`;
      showToast(`TallyPrime HTTP Online! Active company: ${compStr}`, 'success');
    } else {
      if (lbl) lbl.innerHTML = `<span class="text-amber-600 font-medium">Offline: TallyPrime not responding on port 9000</span>`;
      showToast('TallyPrime is currently offline or XML Server is not enabled on port 9000', 'info');
    }
    await loadProductionAuditStatus();
  } catch (err) {
    if (lbl) lbl.innerHTML = `<span class="text-rose-600 font-medium">Failed: ${err.message}</span>`;
    showToast('Tally connection test error: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveProductionDomainFromAudit() {
  const domainInp = document.getElementById('audit-prod-domain');
  if (!domainInp) return;
  const domainVal = domainInp.value.trim();

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ production_domain: domainVal })
    });
    const result = await res.json();
    if (result.success) {
      showToast(`Production domain saved: ${domainVal || 'Default Localhost'}`, 'success');
      await loadProductionAuditStatus();
    } else {
      showToast('Failed to save domain: ' + (result.error || 'Unknown'), 'error');
    }
  } catch (err) {
    showToast('Error saving production domain: ' + err.message, 'error');
  }
}

async function handlePauseAllCampaigns() {
  if (!confirm('Are you sure you want to pause all active Facebook campaigns immediately? Daily advertising spend will halt immediately.')) {
    return;
  }

  try {
    const res = await fetch('/api/facebook/campaigns/pause-all', { method: 'POST' });
    const result = await res.json();
    if (result.success) {
      showToast(`Emergency control active: ${result.message}`, 'info');
      await loadProductionAuditStatus();
      if (typeof loadFacebookCampaigns === 'function') await loadFacebookCampaigns();
    } else {
      showToast('Failed to pause campaigns: ' + result.error, 'error');
    }
  } catch (err) {
    showToast('Error executing pause-all: ' + err.message, 'error');
  }
}

async function loadConsentLogs() {
  const container = document.getElementById('consent-logs-table-container');
  const counter = document.getElementById('consent-logs-counter');
  if (!container) return;

  try {
    const res = await fetch('/api/automation/logs');
    const logs = await res.json();
    
    // Also fetch consent count from audit status
    const statusRes = await fetch('/api/production/status');
    const statusData = await statusRes.json();
    if (counter && statusData?.metrics?.consentLogsCount !== undefined) {
      counter.innerText = `${statusData.metrics.consentLogsCount} consent records maintained`;
    }

    if (!logs || logs.length === 0) {
      container.innerHTML = `<div class="p-4 text-center text-slate-400">Consent audit trail initialized. STOP, START, and YES PROMO events will appear here.</div>`;
      return;
    }

    container.innerHTML = logs.slice(0, 15).map(l => {
      const isSuccess = l.status === 'Success';
      return `
        <div class="py-2 px-3 flex justify-between items-center text-[11px]">
          <div>
            <span class="font-bold ${isSuccess ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'}">[${l.event_trigger}]</span>
            <span class="text-slate-700 dark:text-slate-300 ml-1.5">${escapeHtml(l.rule_name)}</span>
          </div>
          <span class="text-slate-400 text-[10px]">${l.created_at ? l.created_at.slice(11, 19) : ''}</span>
        </div>
      `;
    }).join('');
  } catch (e) {
    console.warn('Could not load consent logs:', e.message);
  }
}

// ==============================================================
// PHASE 8: META MARKETING API, PERMISSIONS & TALLY AGENT CONTROLLERS
// ==============================================================

async function testLiveMarketingApi() {
  const btn = document.getElementById('btn-test-mkt');
  const label = document.getElementById('live-status-mkt-text');
  if (btn) btn.disabled = true;
  if (label) label.innerText = 'Testing live Marketing API...';

  try {
    const res = await fetch('/api/meta/test-marketing', { method: 'POST' });
    const data = await res.json();
    if (data.status === 'Tested and verified') {
      if (label) label.innerText = `Connected (${data.version}): ${data.message}`;
      showToast(`Meta Marketing API (${data.version}) verified!`, 'success');
    } else if (data.status === 'Awaiting credentials') {
      if (label) label.innerText = `Awaiting credentials (${data.version}): Configure token in Settings`;
      showToast(data.message, 'info');
    } else {
      if (label) label.innerText = `Failed (${data.version}): ${data.error || 'Marketing API unreachable'}`;
      showToast(`Marketing API check: ${data.error || 'Failed'}`, 'error');
    }
  } catch (err) {
    if (label) label.innerText = `Network error: ${err.message}`;
    showToast('Failed to reach server: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function loadMetaPermissionsMatrix() {
  const tbody = document.getElementById('meta-permissions-table-body');
  if (!tbody) return;

  try {
    const res = await fetch('/api/meta/permissions');
    const data = await res.json();
    if (!data || !data.permissions) return;

    tbody.innerHTML = data.permissions.map(p => `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
        <td class="py-2.5 px-3 font-mono font-bold text-indigo-600 dark:text-cyan-400">${p.permission}</td>
        <td class="py-2.5 px-3">${p.feature}</td>
        <td class="py-2.5 px-3 text-[11px] font-medium text-slate-600 dark:text-slate-300">${p.accessLevel}</td>
        <td class="py-2.5 px-3 text-center">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${p.requiresAppReview ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'}">
            ${p.requiresAppReview ? 'Yes' : 'No'}
          </span>
        </td>
        <td class="py-2.5 px-3 text-center">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${p.requiresBusinessVerification ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}">
            ${p.requiresBusinessVerification ? 'Yes (GST/PAN)' : 'No'}
          </span>
        </td>
        <td class="py-2.5 px-3">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${p.currentStatus.includes('Awaiting') ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'}">
            ${p.currentStatus}
          </span>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    console.warn('Failed to load permissions matrix:', err.message);
  }
}

async function loadTallyAgentStatus() {
  const badge = document.getElementById('badge-tally-agent-status');
  const btnToggle = document.getElementById('btn-toggle-agent-text');
  const labelLastSync = document.getElementById('label-tally-last-sync');
  const queueSummary = document.getElementById('sync-agent-queue-summary');
  const urlDisplay = document.getElementById('sync-agent-url-display');

  try {
    const res = await fetch('/api/tally/sync-agent/status');
    const data = await res.json();
    if (!data || !data.settings) return;

    const isPaused = data.settings.paused;
    if (badge) {
      if (isPaused) {
        badge.className = 'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800';
        badge.innerHTML = '<i class="ph-bold ph-pause mr-1"></i>Agent Paused';
      } else {
        badge.className = 'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 border border-cyan-300 dark:border-cyan-800';
        badge.innerHTML = '<i class="ph-bold ph-gear-six mr-1 animate-spin"></i>Agent Active';
      }
    }

    if (btnToggle) {
      btnToggle.innerText = isPaused ? 'Resume Sync Agent' : 'Pause Sync Agent';
    }

    if (labelLastSync) {
      labelLastSync.innerText = `Last Sync: ${data.settings.lastSyncTime ? data.settings.lastSyncTime.slice(0, 19).replace('T', ' ') : 'Never'}`;
    }

    if (urlDisplay) {
      urlDisplay.innerText = `${data.settings.tallyUrl} (${data.settings.tallyCompany})`;
    }

    if (queueSummary && data.queueCounts) {
      const countsMap = {};
      data.queueCounts.forEach(c => { countsMap[c.status] = c.count; });
      queueSummary.innerText = `Pending: ${countsMap['Pending'] || 0} | Success: ${countsMap['Success'] || 0} | Failed: ${countsMap['Failed'] || 0}`;
    }
  } catch (err) {
    console.warn('Failed to load tally agent status:', err.message);
  }
}

async function toggleSyncAgentPause() {
  try {
    const res = await fetch('/api/tally/sync-agent/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    const data = await res.json();
    showToast(data.message, data.paused ? 'info' : 'success');
    await loadTallyAgentStatus();
  } catch (err) {
    showToast('Failed to toggle sync agent: ' + err.message, 'error');
  }
}

async function runSyncAgentTest() {
  const resultBox = document.getElementById('tally-test-run-result');
  const btn = document.getElementById('btn-run-agent-test');
  if (btn) btn.disabled = true;

  try {
    showToast('Generating 1 customer master, 1 sales voucher, 1 receipt voucher...', 'info');
    const res = await fetch('/api/tally/sync-agent/test', { method: 'POST' });
    const data = await res.json();

    if (resultBox) {
      resultBox.classList.remove('hidden');
      resultBox.innerHTML = `
        <div class="font-bold text-emerald-400 mb-1">=== TallyPrime Phase 8 3-Record Verification Test ===</div>
        <div>Mode: <span class="font-bold text-cyan-300">${data.mode}</span></div>
        <div>Tally Connection: <span class="font-bold ${data.tallyOnline ? 'text-emerald-400' : 'text-amber-400'}">${data.tallyOnline ? 'ONLINE' : 'OFFLINE on port 9000'}</span></div>
        <div>Customer Master: <span class="text-slate-300">${data.customer.name} (${data.customer.length} bytes XML)</span></div>
        <div>Sales Voucher: <span class="text-slate-300">${data.sale.invoiceNo} (₹${data.sale.amount.toFixed(2)}, ${data.sale.length} bytes XML)</span></div>
        <div>Receipt Voucher: <span class="text-slate-300">${data.receipt.receiptNo} (₹${data.receipt.amount.toFixed(2)}, ${data.receipt.length} bytes XML)</span></div>
        <div class="text-[11px] text-slate-400 mt-1">${data.note}</div>
      `;
    }

    showToast('Verification test completed and recorded!', 'success');
    await loadTallyAgentStatus();
    await loadProductionAuditStatus();
  } catch (err) {
    showToast('Error during test: ' + err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function runCloudSyncPull() {
  try {
    showToast('Connecting to Cloud Gateway outbound...', 'info');
    const res = await fetch('/api/cloud-sync/pull-now', { method: 'POST' });
    const data = await res.json();
    if (data.mode === 'LOCAL_MODE') {
      showToast('Running in Local Windows Mode (Cloud mode disabled)', 'info');
    } else if (data.active) {
      showToast(`Cloud pull complete! Pulled: ${data.pulledCount}, Processed: ${data.processedCount}`, 'success');
    } else {
      showToast(`Cloud sync status: ${data.message || data.error || 'Idle'}`, 'info');
    }
  } catch (err) {
    showToast('Cloud pull network error: ' + err.message, 'error');
  }
}

// ==============================================================
// MODAL CONTROLLERS & EDIT HANDLERS FOR ALL SYSTEM MODULES
// ==============================================================

function closeModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) el.classList.add('hidden');
}

// -------------------------------------------------------------
// KHATA & CUSTOMER EDIT CONTROLLERS
// -------------------------------------------------------------
async function openKhataSettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('khata-set-credit-limit').value = s.default_credit_limit || 5000;
    document.getElementById('khata-set-reminder-template').value = s.khata_reminder_template || '';
    document.getElementById('modal-khata-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load Khata settings: ' + err.message, 'error');
  }
}

async function handleSaveKhataSettings(e) {
  e.preventDefault();
  const creditLimit = parseFloat(document.getElementById('khata-set-credit-limit').value) || 5000;
  const template = document.getElementById('khata-set-reminder-template').value;
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_credit_limit: creditLimit, khata_reminder_template: template })
    });
    const data = await res.json();
    if (data.success) {
      showToast('Khata settings saved successfully!', 'success');
      closeModal('modal-khata-settings');
    }
  } catch (err) {
    showToast('Failed to save settings: ' + err.message, 'error');
  }
}

let addCustDupTimeout = null;

function toggleAddCustSameWa(el) {
  const waInput = document.getElementById('add-cust-whatsapp');
  const phoneInput = document.getElementById('add-cust-phone');
  if (el.checked && phoneInput && waInput) {
    waInput.value = phoneInput.value.trim();
  }
}

function onAddCustPhoneInput() {
  const sameWa = document.getElementById('add-cust-same-wa');
  const waInput = document.getElementById('add-cust-whatsapp');
  const phoneInput = document.getElementById('add-cust-phone');
  if (sameWa && sameWa.checked && waInput && phoneInput) {
    waInput.value = phoneInput.value.trim();
  }
  checkAddCustDuplicate();
}

function checkAddCustDuplicate() {
  clearTimeout(addCustDupTimeout);
  addCustDupTimeout = setTimeout(async () => {
    const name = document.getElementById('add-cust-name')?.value.trim() || '';
    const phone = document.getElementById('add-cust-phone')?.value.trim() || '';
    const alertBox = document.getElementById('add-cust-dup-alert');
    const alertMsg = document.getElementById('add-cust-dup-msg');
    if (!alertBox || !alertMsg) return;

    if (!name && !phone) {
      alertBox.classList.add('hidden');
      return;
    }

    try {
      const res = await fetch(`/api/customers/check-duplicate?name=${encodeURIComponent(name)}&phone=${encodeURIComponent(phone)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.duplicate && data.match) {
        alertMsg.innerText = `Found existing client "${data.match.name}" (ID #${data.match.id}) with matching ${data.match.name.toLowerCase() === name.toLowerCase() ? 'name' : 'phone number'}. Phone: ${data.match.phone || 'None'}`;
        alertBox.classList.remove('hidden');
      } else {
        alertBox.classList.add('hidden');
      }
    } catch (e) {
      // Ignore background duplicate check network issues
    }
  }, 350);
}

function openAddClientModal() {
  document.getElementById('add-cust-name').value = '';
  document.getElementById('add-cust-phone').value = '';
  document.getElementById('add-cust-whatsapp').value = '';
  if (document.getElementById('add-cust-same-wa')) document.getElementById('add-cust-same-wa').checked = true;
  document.getElementById('add-cust-email').value = '';
  document.getElementById('add-cust-gstin').value = '';
  if (document.getElementById('add-cust-category')) document.getElementById('add-cust-category').value = 'Regular';
  if (document.getElementById('add-cust-source')) document.getElementById('add-cust-source').value = 'Walk-in customer';
  if (document.getElementById('add-cust-state')) document.getElementById('add-cust-state').value = appSettings?.state_name || '';
  document.getElementById('add-cust-credit-limit').value = 5000;
  document.getElementById('add-cust-due').value = 0;
  if (document.getElementById('add-cust-followup')) document.getElementById('add-cust-followup').value = '';
  if (document.getElementById('add-cust-consent')) document.getElementById('add-cust-consent').checked = true;
  if (document.getElementById('add-cust-marketing-consent')) document.getElementById('add-cust-marketing-consent').checked = true;
  document.getElementById('add-cust-address').value = '';
  document.getElementById('add-cust-notes').value = '';

  const alertBox = document.getElementById('add-cust-dup-alert');
  if (alertBox) alertBox.classList.add('hidden');

  document.getElementById('modal-add-client').classList.remove('hidden');
}

async function handleSaveNewClient(e) {
  e.preventDefault();
  const phone = document.getElementById('add-cust-phone').value.trim();
  const sameWa = document.getElementById('add-cust-same-wa')?.checked;
  const waVal = document.getElementById('add-cust-whatsapp')?.value.trim();

  const payload = {
    name: document.getElementById('add-cust-name').value.trim(),
    phone: phone,
    whatsapp_number: sameWa ? phone : (waVal || phone),
    email: document.getElementById('add-cust-email').value.trim(),
    gstin: document.getElementById('add-cust-gstin').value.trim().toUpperCase(),
    category: document.getElementById('add-cust-category')?.value || 'Regular',
    segment: document.getElementById('add-cust-category')?.value || 'Regular',
    source: document.getElementById('add-cust-source')?.value || 'Walk-in customer',
    state: document.getElementById('add-cust-state')?.value.trim() || '',
    address: document.getElementById('add-cust-address').value.trim(),
    credit_limit: parseFloat(document.getElementById('add-cust-credit-limit').value) || 5000,
    balance_due: parseFloat(document.getElementById('add-cust-due').value) || 0,
    next_follow_up_date: document.getElementById('add-cust-followup')?.value || null,
    consent_opt_in: document.getElementById('add-cust-consent')?.checked ? 1 : 0,
    marketing_consent: document.getElementById('add-cust-marketing-consent')?.checked ? 1 : 0,
    consent_source: 'Direct Counter Registration',
    notes: document.getElementById('add-cust-notes').value.trim()
  };

  try {
    const res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.status === 409 || data.duplicate) {
      const alertBox = document.getElementById('add-cust-dup-alert');
      const alertMsg = document.getElementById('add-cust-dup-msg');
      if (alertBox && alertMsg) {
        alertMsg.innerText = data.error || 'Duplicate customer detected.';
        alertBox.classList.remove('hidden');
      }
      showToast(data.error || 'Customer already exists!', 'warning');
      return;
    }

    if (data.success) {
      showToast(`Client "${payload.name}" added successfully!`, 'success');
      closeModal('modal-add-client');
      await loadKhataList();
    } else {
      showToast(data.error || 'Failed to add client', 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
}

async function openEditClientModal(id) {
  try {
    const res = await fetch(`/api/customers/${id}/360`);
    const data = await res.json();
    const c = data.customer;
    if (!c) return showToast('Customer not found', 'error');

    document.getElementById('edit-cust-id').value = c.id;
    document.getElementById('edit-cust-name').value = c.name;
    document.getElementById('edit-cust-phone').value = c.phone || '';
    if (document.getElementById('edit-cust-whatsapp')) document.getElementById('edit-cust-whatsapp').value = c.whatsapp_number || c.phone || '';
    document.getElementById('edit-cust-email').value = c.email || '';
    document.getElementById('edit-cust-gstin').value = c.gstin || '';
    if (document.getElementById('edit-cust-category')) document.getElementById('edit-cust-category').value = c.category || c.segment || 'Regular';
    if (document.getElementById('edit-cust-source')) document.getElementById('edit-cust-source').value = c.source || 'Walk-in customer';
    if (document.getElementById('edit-cust-state')) document.getElementById('edit-cust-state').value = c.state || c.location || '';
    document.getElementById('edit-cust-credit-limit').value = c.credit_limit || 5000;
    if (document.getElementById('edit-cust-followup')) document.getElementById('edit-cust-followup').value = c.next_follow_up_date || '';
    document.getElementById('edit-cust-address').value = c.address || '';
    document.getElementById('edit-cust-notes').value = c.notes || '';

    // Consent UI
    const isOptedIn = c.consent_opt_in !== 0;
    const consentCb = document.getElementById('edit-cust-consent');
    if (consentCb) consentCb.checked = isOptedIn;

    const mktCb = document.getElementById('edit-cust-marketing-consent');
    if (mktCb) mktCb.checked = c.marketing_consent === 1;

    const badge = document.getElementById('edit-cust-consent-badge');
    if (badge) {
      badge.innerText = isOptedIn ? 'Opted-In' : 'Opted-Out';
      badge.className = isOptedIn ? 'px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800' : 'px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800';
    }

    const optoutInfo = document.getElementById('edit-cust-optout-info');
    if (optoutInfo) {
      if (c.opt_out_date) {
        optoutInfo.innerText = `Opt-out recorded on: ${c.opt_out_date}`;
        optoutInfo.classList.remove('hidden');
      } else {
        optoutInfo.classList.add('hidden');
      }
    }

    document.getElementById('modal-edit-client').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load client details: ' + err.message, 'error');
  }
}

async function handleSaveEditClient(e) {
  e.preventDefault();
  const id = document.getElementById('edit-cust-id').value;
  const payload = {
    name: document.getElementById('edit-cust-name').value.trim(),
    phone: document.getElementById('edit-cust-phone').value.trim(),
    whatsapp_number: document.getElementById('edit-cust-whatsapp')?.value.trim() || document.getElementById('edit-cust-phone').value.trim(),
    email: document.getElementById('edit-cust-email').value.trim(),
    gstin: document.getElementById('edit-cust-gstin').value.trim().toUpperCase(),
    category: document.getElementById('edit-cust-category')?.value || 'Regular',
    segment: document.getElementById('edit-cust-category')?.value || 'Regular',
    source: document.getElementById('edit-cust-source')?.value || 'Walk-in customer',
    state: document.getElementById('edit-cust-state')?.value.trim() || '',
    address: document.getElementById('edit-cust-address').value.trim(),
    credit_limit: parseFloat(document.getElementById('edit-cust-credit-limit').value) || 5000,
    next_follow_up_date: document.getElementById('edit-cust-followup')?.value || null,
    consent_opt_in: document.getElementById('edit-cust-consent')?.checked ? 1 : 0,
    marketing_consent: document.getElementById('edit-cust-marketing-consent')?.checked ? 1 : 0,
    notes: document.getElementById('edit-cust-notes').value.trim()
  };

  try {
    const res = await fetch(`/api/customers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.status === 409 || data.duplicate) {
      showToast(data.error || 'Phone number conflict with another customer.', 'warning');
      return;
    }
    if (data.success) {
      showToast('Client profile updated successfully!', 'success');
      closeModal('modal-edit-client');
      await loadKhataList();
    } else {
      showToast(data.error || 'Failed to update client', 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
}

async function handleDeleteClient() {
  const id = document.getElementById('edit-cust-id').value;
  const name = document.getElementById('edit-cust-name').value;
  if (!confirm(`Are you sure you want to delete client "${name}"? This action cannot be undone.`)) return;

  try {
    const res = await fetch(`/api/customers/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(`Client "${name}" deleted.`, 'success');
      closeModal('modal-edit-client');
      await loadKhataList();
    } else {
      alert(data.error || 'Cannot delete client with active ledger transactions.');
    }
  } catch (err) {
    showToast('Failed to delete: ' + err.message, 'error');
  }
}

function openAdjustDueModal(id, name, due) {
  document.getElementById('adj-cust-id').value = id;
  document.getElementById('adj-cust-name-disp').innerText = name;
  document.getElementById('adj-cust-bal-disp').innerText = `₹${Number(due).toFixed(2)}`;
  document.getElementById('adj-cust-type').value = 'DEBIT';
  document.getElementById('adj-cust-amount').value = '';
  document.getElementById('adj-cust-notes').value = '';
  document.getElementById('modal-adjust-due').classList.remove('hidden');
}

async function handleSaveAdjustDue(e) {
  e.preventDefault();
  const id = document.getElementById('adj-cust-id').value;
  const type = document.getElementById('adj-cust-type').value;
  const amount = parseFloat(document.getElementById('adj-cust-amount').value);
  const notes = document.getElementById('adj-cust-notes').value.trim();

  if (isNaN(amount) || amount <= 0) return alert('Please enter a valid positive adjustment amount.');

  try {
    const res = await fetch(`/api/customers/${id}/adjust-balance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adjustment_type: type, amount, notes })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Khata balance adjusted!', 'success');
      closeModal('modal-adjust-due');
      await loadKhataList();
    } else {
      showToast(data.error || 'Adjustment failed', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// ITEMS & INVENTORY EDIT & SETTINGS CONTROLLERS
// -------------------------------------------------------------
async function openInventorySettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('inv-set-low-threshold').value = s.low_stock_threshold ?? 5;
    document.getElementById('inv-set-gst-rate').value = s.default_gst_rate ?? 18;
    document.getElementById('inv-set-default-unit').value = s.default_unit || 'Pcs';
    document.getElementById('modal-inventory-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load settings: ' + err.message, 'error');
  }
}

async function handleSaveInventorySettings(e) {
  e.preventDefault();
  const rawThreshold = parseFloat(document.getElementById('inv-set-low-threshold').value);
  const threshold = Number.isFinite(rawThreshold) ? rawThreshold : 5;
  const rawInvGst = parseFloat(document.getElementById('inv-set-gst-rate').value);
  const gstRate = Number.isFinite(rawInvGst) ? rawInvGst : 18;
  const unit = document.getElementById('inv-set-default-unit').value.trim() || 'Pcs';

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ low_stock_threshold: threshold, default_gst_rate: gstRate, default_unit: unit })
    });
    const data = await res.json();
    if (data.success) {
      showToast('Inventory settings saved!', 'success');
      closeModal('modal-inventory-settings');
      await loadItemsInventory();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function confirmDeleteItem(id, name) {
  if (!confirm(`Are you sure you want to deactivate item "${name}" from your catalog?`)) return;
  try {
    const res = await fetch(`/api/services/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(`Item "${name}" deactivated from catalog.`, 'success');
      await loadItemsInventory();
    }
  } catch (err) {
    showToast('Failed to delete item: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// SALES BILLING SETTINGS & EDIT CONTROLLERS
// -------------------------------------------------------------
async function openBillingSettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('bill-set-prefix').value = s.invoice_prefix || 'INV/';
    document.getElementById('bill-set-next-num').value = s.next_invoice_num || 1;
    document.getElementById('bill-set-pay-mode').value = s.default_payment_mode || 'Cash';
    document.getElementById('bill-set-default-customer').value = s.default_customer || 'Walk in Customer';
    document.getElementById('modal-billing-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load billing settings: ' + err.message, 'error');
  }
}

async function handleSaveBillingSettings(e) {
  e.preventDefault();
  const payload = {
    invoice_prefix: document.getElementById('bill-set-prefix').value.trim(),
    next_invoice_num: parseInt(document.getElementById('bill-set-next-num').value) || 1,
    default_payment_mode: document.getElementById('bill-set-pay-mode').value,
    default_customer: document.getElementById('bill-set-default-customer').value.trim()
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast('Billing settings updated!', 'success');
      closeModal('modal-billing-settings');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function openEditSaleModal(saleId) {
  try {
    const res = await fetch(`/api/sales/${saleId}`);
    const data = await res.json();
    const s = data.sale;
    if (!s) return showToast('Sale not found', 'error');

    document.getElementById('edit-sale-id').value = s.id;
    document.getElementById('edit-sale-inv-disp').innerText = s.invoice_no;
    document.getElementById('edit-sale-total-disp').innerText = `₹${Number(s.total_amount).toFixed(2)}`;
    document.getElementById('edit-sale-date').value = s.invoice_date;
    document.getElementById('edit-sale-paymode').value = s.payment_mode;
    document.getElementById('edit-sale-name').value = s.customer_name;
    document.getElementById('edit-sale-phone').value = s.customer_phone || '';
    document.getElementById('edit-sale-gstin').value = s.customer_gstin || '';
    document.getElementById('edit-sale-bank').value = s.bank_account || 'Bank of Baroda';
    document.getElementById('edit-sale-notes').value = s.notes || '';

    document.getElementById('modal-edit-sale').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load sale: ' + err.message, 'error');
  }
}

async function handleSaveEditSale(e) {
  e.preventDefault();
  const id = document.getElementById('edit-sale-id').value;
  const payload = {
    invoice_date: document.getElementById('edit-sale-date').value,
    payment_mode: document.getElementById('edit-sale-paymode').value,
    customer_name: document.getElementById('edit-sale-name').value.trim(),
    customer_phone: document.getElementById('edit-sale-phone').value.trim(),
    customer_gstin: document.getElementById('edit-sale-gstin').value.trim().toUpperCase(),
    bank_account: document.getElementById('edit-sale-bank').value.trim(),
    notes: document.getElementById('edit-sale-notes').value.trim()
  };

  try {
    const res = await fetch(`/api/sales/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Sale invoice updated!', 'success');
      closeModal('modal-edit-sale');
      await loadSalesList();
      await loadKhataList();
    } else {
      showToast(data.error || 'Failed to update sale', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

let activeCancelSaleId = null;
function confirmCancelSale(id, invNo, total) {
  activeCancelSaleId = id;
  document.getElementById('cancel-sale-id').value = id;
  document.getElementById('cancel-sale-inv-disp').innerText = `${invNo} (₹${Number(total).toFixed(2)})`;
  document.getElementById('modal-cancel-sale').classList.remove('hidden');
}

async function executeCancelSale() {
  if (!activeCancelSaleId) return;
  try {
    const res = await fetch(`/api/sales/${activeCancelSaleId}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Invoice cancelled & reversed!', 'success');
      closeModal('modal-cancel-sale');
      await loadSalesList();
      await loadKhataList();
      await loadItemsInventory();
    } else {
      alert(data.error || 'Cannot cancel this invoice.');
    }
  } catch (err) {
    showToast('Failed to void invoice: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// PURCHASES SETTINGS & EDIT CONTROLLERS
// -------------------------------------------------------------
async function openPurchaseSettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('pur-set-voucher-type').value = s.purchase_voucher_type || 'Purchase Service';
    document.getElementById('pur-set-goods-ledger').value = s.purchase_goods_ledger || 'Purchase Goods';
    document.getElementById('pur-set-services-ledger').value = s.purchase_ledger || 'Purchase Services';
    document.getElementById('modal-purchase-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load purchase settings: ' + err.message, 'error');
  }
}

async function handleSavePurchaseSettings(e) {
  e.preventDefault();
  const payload = {
    purchase_voucher_type: document.getElementById('pur-set-voucher-type').value.trim(),
    purchase_goods_ledger: document.getElementById('pur-set-goods-ledger').value.trim(),
    purchase_ledger: document.getElementById('pur-set-services-ledger').value.trim()
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast('Purchase settings saved!', 'success');
      closeModal('modal-purchase-settings');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function openEditPurchaseModal(purId) {
  try {
    const res = await fetch('/api/purchases');
    const purchases = await res.json();
    const p = purchases.find(item => item.id === purId);
    if (!p) return showToast('Purchase bill not found', 'error');

    document.getElementById('edit-pur-id').value = p.id;
    document.getElementById('edit-pur-bill-no').value = p.bill_no;
    document.getElementById('edit-pur-date').value = p.bill_date;
    document.getElementById('edit-pur-vendor').value = p.vendor_name;
    document.getElementById('edit-pur-gstin').value = p.vendor_gstin || '';
    document.getElementById('edit-pur-category').value = p.category;
    document.getElementById('edit-pur-paymode').value = p.payment_mode;
    document.getElementById('edit-pur-bank').value = p.bank_account || 'Bank of Baroda';
    document.getElementById('edit-pur-taxable').value = p.taxable_amount;
    document.getElementById('edit-pur-gstrate').value = p.gst_rate;
    document.getElementById('edit-pur-notes').value = p.notes || '';

    document.getElementById('modal-edit-purchase').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load purchase: ' + err.message, 'error');
  }
}

async function handleSaveEditPurchase(e) {
  e.preventDefault();
  const id = document.getElementById('edit-pur-id').value;
  const payload = {
    bill_no: document.getElementById('edit-pur-bill-no').value.trim(),
    bill_date: document.getElementById('edit-pur-date').value,
    vendor_name: document.getElementById('edit-pur-vendor').value.trim(),
    vendor_gstin: document.getElementById('edit-pur-gstin').value.trim().toUpperCase(),
    category: document.getElementById('edit-pur-category').value,
    payment_mode: document.getElementById('edit-pur-paymode').value,
    bank_account: document.getElementById('edit-pur-bank').value.trim(),
    taxable_amount: parseFloat(document.getElementById('edit-pur-taxable').value) || 0,
    gst_rate: (() => { const r = parseFloat(document.getElementById('edit-pur-gstrate').value); return Number.isFinite(r) ? r : 18; })(),
    notes: document.getElementById('edit-pur-notes').value.trim()
  };

  try {
    const res = await fetch(`/api/purchases/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast('Purchase bill updated successfully!', 'success');
      closeModal('modal-edit-purchase');
      await loadPurchasesList();
    } else {
      showToast(data.error || 'Failed to update purchase', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function confirmDeletePurchase(id, billNo) {
  if (!confirm(`Are you sure you want to delete purchase voucher "${billNo}"?`)) return;
  try {
    const res = await fetch(`/api/purchases/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(`Purchase bill "${billNo}" deleted.`, 'success');
      await loadPurchasesList();
      await loadItemsInventory();
    }
  } catch (err) {
    showToast('Failed to delete purchase: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// DAYBOOK ADJUSTMENTS & SETTINGS CONTROLLERS
// -------------------------------------------------------------
function openDaybookAdjustmentModal() {
  const inp = document.getElementById('daybook-date-input');
  document.getElementById('adj-day-date').value = (inp && inp.value) || new Date().toISOString().split('T')[0];
  document.getElementById('adj-day-type').value = 'CASH_IN';
  document.getElementById('adj-day-category').value = 'Petty Cash';
  document.getElementById('adj-day-amount').value = '';
  document.getElementById('adj-day-notes').value = '';
  document.getElementById('modal-daybook-adjustment').classList.remove('hidden');
}

async function handleSaveDaybookAdjustment(e) {
  e.preventDefault();
  const payload = {
    adjustment_date: document.getElementById('adj-day-date').value,
    type: document.getElementById('adj-day-type').value,
    category: document.getElementById('adj-day-category').value,
    amount: parseFloat(document.getElementById('adj-day-amount').value),
    notes: document.getElementById('adj-day-notes').value.trim()
  };

  if (isNaN(payload.amount) || payload.amount <= 0) return alert('Enter valid positive amount.');

  try {
    const res = await fetch('/api/daybook/adjustments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Cash adjustment saved!', 'success');
      closeModal('modal-daybook-adjustment');
      await loadDaybook();
    } else {
      showToast(data.error || 'Failed to save adjustment', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function deleteDaybookAdjustment(id) {
  if (!confirm('Delete this cash adjustment?')) return;
  try {
    const res = await fetch(`/api/daybook/adjustments/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Adjustment deleted.', 'success');
      await loadDaybook();
    }
  } catch (err) {
    showToast('Failed to delete: ' + err.message, 'error');
  }
}

async function openDaybookSettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('daybook-set-opening-cash').value = s.daybook_opening_cash || 0;
    document.getElementById('modal-daybook-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load settings: ' + err.message, 'error');
  }
}

async function handleSaveDaybookSettings(e) {
  e.preventDefault();
  const openingCash = parseFloat(document.getElementById('daybook-set-opening-cash').value) || 0;
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daybook_opening_cash: openingCash })
    });
    const data = await res.json();
    if (data.success) {
      showToast('DayBook settings saved!', 'success');
      closeModal('modal-daybook-settings');
      await loadDaybook();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// -------------------------------------------------------------
// QUOTATIONS SETTINGS & EDIT CONTROLLERS
// -------------------------------------------------------------
async function openQuotationSettingsModal() {
  try {
    const res = await fetch('/api/settings');
    const s = await res.json();
    document.getElementById('quote-set-validity-days').value = s.quotation_validity_days || 15;
    document.getElementById('quote-set-terms').value = s.quotation_terms || '';
    document.getElementById('modal-quotation-settings').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load quotation settings: ' + err.message, 'error');
  }
}

async function handleSaveQuotationSettings(e) {
  e.preventDefault();
  const validityDays = parseInt(document.getElementById('quote-set-validity-days').value) || 15;
  const terms = document.getElementById('quote-set-terms').value;

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quotation_validity_days: validityDays, quotation_terms: terms })
    });
    const data = await res.json();
    if (data.success) {
      showToast('Quotation settings saved!', 'success');
      closeModal('modal-quotation-settings');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function openEditQuotationModal(quoteId) {
  try {
    const res = await fetch(`/api/crm/quotations/${quoteId}`);
    const q = await res.json();
    if (!q || !q.id) return showToast('Quotation not found', 'error');

    document.getElementById('edit-quote-id').value = q.id;
    document.getElementById('edit-quote-no-disp').innerText = `#${q.quote_no}`;
    document.getElementById('edit-quote-total-disp').innerText = `₹${Number(q.total_amount).toFixed(2)}`;
    document.getElementById('edit-quote-customer').value = q.customer_name;
    document.getElementById('edit-quote-phone').value = q.customer_phone || '';
    document.getElementById('edit-quote-email').value = q.customer_email || '';
    document.getElementById('edit-quote-gstin').value = q.customer_gstin || '';
    document.getElementById('edit-quote-valid-until').value = q.valid_until || '';
    document.getElementById('edit-quote-status').value = q.status || 'Draft';
    document.getElementById('edit-quote-notes').value = q.notes || '';

    document.getElementById('modal-edit-quotation').classList.remove('hidden');
  } catch (err) {
    showToast('Failed to load quotation: ' + err.message, 'error');
  }
}

async function handleSaveEditQuotation(e) {
  e.preventDefault();
  const id = document.getElementById('edit-quote-id').value;
  const payload = {
    customer_name: document.getElementById('edit-quote-customer').value.trim(),
    customer_phone: document.getElementById('edit-quote-phone').value.trim(),
    customer_email: document.getElementById('edit-quote-email').value.trim(),
    customer_gstin: document.getElementById('edit-quote-gstin').value.trim().toUpperCase(),
    valid_until: document.getElementById('edit-quote-valid-until').value,
    status: document.getElementById('edit-quote-status').value,
    notes: document.getElementById('edit-quote-notes').value.trim()
  };

  try {
    const res = await fetch(`/api/crm/quotations/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      showToast('Quotation updated successfully!', 'success');
      closeModal('modal-edit-quotation');
      await loadQuotations();
    } else {
      showToast(data.error || 'Failed to update quotation', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function confirmDeleteQuotation(id, quoteNo) {
  if (!confirm(`Delete quotation #${quoteNo}?`)) return;
  try {
    const res = await fetch(`/api/crm/quotations/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(`Quotation #${quoteNo} deleted.`, 'success');
      await loadQuotations();
    }
  } catch (err) {
    showToast('Failed to delete quotation: ' + err.message, 'error');
  }
}

// ==============================================================
// GLOBAL SCROLL RESILIENCE & KEYBOARD SCROLL ENGINE
// ==============================================================
window.addEventListener('wheel', (e) => {
  // If target is inside an open modal or sidebar or another scrollable element, let it scroll naturally
  if (e.target.closest('.overflow-y-auto') || e.target.closest('aside') || e.target.closest('.modal')) return;
  const mainScroll = document.getElementById('main-content-scroll');
  if (mainScroll) {
    mainScroll.scrollTop += e.deltaY;
  }
}, { passive: true });

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const mainScroll = document.getElementById('main-content-scroll');
  if (!mainScroll) return;
  if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
    mainScroll.scrollTop += window.innerHeight * 0.8;
  } else if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
    mainScroll.scrollTop -= window.innerHeight * 0.8;
  } else if (e.key === 'ArrowDown') {
    mainScroll.scrollTop += 60;
  } else if (e.key === 'ArrowUp') {
    mainScroll.scrollTop -= 60;
  }
});


// ==============================================================
// BATCH 1: ACCOUNTING, GST, SUPPLIER KHATA, TRIAL BALANCE & BACKUPS
// ==============================================================

function showPurchasesSubview(view) {
  const billsView = document.getElementById('view-purchases-bills');
  const khataView = document.getElementById('view-purchases-khata');
  const btnBills = document.getElementById('btn-sub-purchases-bills');
  const btnKhata = document.getElementById('btn-sub-purchases-khata');

  if (view === 'supplier-khata') {
    if (billsView) billsView.classList.add('hidden');
    if (khataView) khataView.classList.remove('hidden');
    if (btnBills) {
      btnBills.className = 'px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 flex items-center space-x-1.5 transition';
    }
    if (btnKhata) {
      btnKhata.className = 'px-4 py-2 rounded-lg text-xs font-bold bg-amber-600 text-white shadow-sm flex items-center space-x-1.5 transition';
    }
    loadSupplierKhata();
  } else {
    if (billsView) billsView.classList.remove('hidden');
    if (khataView) khataView.classList.add('hidden');
    if (btnBills) {
      btnBills.className = 'px-4 py-2 rounded-lg text-xs font-bold bg-amber-600 text-white shadow-sm flex items-center space-x-1.5 transition';
    }
    if (btnKhata) {
      btnKhata.className = 'px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 flex items-center space-x-1.5 transition';
    }
    loadPurchasesList();
  }
}

async function loadSupplierKhata() {
  const tbody = document.getElementById('supplier-khata-table-body');
  if (!tbody) return;

  try {
    const res = await fetch('/api/supplier-khata');
    const data = await res.json();

    const cntEl = document.getElementById('supp-kpi-count');
    const purEl = document.getElementById('supp-kpi-purchases');
    const paidEl = document.getElementById('supp-kpi-paid');
    const dueEl = document.getElementById('supp-kpi-due');

    if (cntEl) cntEl.innerText = data.summary?.total_vendors || 0;
    if (purEl) purEl.innerText = `₹${(data.summary?.total_purchases || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (paidEl) paidEl.innerText = `₹${(data.summary?.total_paid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (dueEl) dueEl.innerText = `₹${(data.summary?.total_outstanding_payable || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

    if (!data.vendors || data.vendors.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-slate-400">No supplier records found. Record a purchase with vendor name to start tracking.</td></tr>';
      return;
    }

    tbody.innerHTML = data.vendors.map(v => `
      <tr class="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition">
        <td class="py-3 px-4 font-bold text-slate-800 dark:text-white">
          ${escapeHtml(v.vendor_name)}
          ${v.last_bill_date ? `<span class="block text-[10px] text-slate-400 font-normal">Last bill: ${v.last_bill_date}</span>` : ''}
        </td>
        <td class="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">${escapeHtml(v.vendor_gstin || 'Unregistered')}</td>
        <td class="py-3 px-3 text-center font-bold text-slate-700 dark:text-slate-300">${v.bill_count}</td>
        <td class="py-3 px-3 text-right font-mono font-semibold text-slate-700 dark:text-slate-300">₹${Number(v.total_purchases).toFixed(2)}</td>
        <td class="py-3 px-3 text-right font-mono text-emerald-600 dark:text-emerald-400 font-semibold">₹${Number(v.total_paid).toFixed(2)}</td>
        <td class="py-3 px-3 text-right font-mono font-black ${v.balance_due > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}">
          ₹${Number(v.balance_due).toFixed(2)}
        </td>
        <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
          <button onclick="openSupplierPaymentModal('${escapeHtml(v.vendor_name)}', ${v.balance_due})" class="px-2.5 py-1 text-xs font-bold rounded bg-amber-600 hover:bg-amber-700 text-white shadow-sm">
            Pay
          </button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-rose-500">Failed to load supplier records: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function openSupplierPaymentModal(vendorName, balanceDue) {
  const vendorInput = document.getElementById('supp-pay-vendor');
  const dueSpan = document.getElementById('supp-pay-due');
  const amtInput = document.getElementById('supp-pay-amount');
  const dateInput = document.getElementById('supp-pay-date');

  if (vendorInput) vendorInput.value = vendorName;
  if (dueSpan) dueSpan.innerText = `₹${Number(balanceDue).toFixed(2)}`;
  if (amtInput) amtInput.value = balanceDue > 0 ? balanceDue : '';
  if (dateInput) dateInput.value = getLocalDateString();

  openModal('modal-supplier-payment');
}

async function handleSaveSupplierPayment(e) {
  e.preventDefault();
  const vendorName = document.getElementById('supp-pay-vendor').value;
  const paymentDate = document.getElementById('supp-pay-date').value;
  const amount = parseFloat(document.getElementById('supp-pay-amount').value);
  const paymentMode = document.getElementById('supp-pay-mode').value;
  const referenceNo = document.getElementById('supp-pay-ref').value;
  const notes = document.getElementById('supp-pay-notes').value;

  try {
    const res = await fetch('/api/supplier-khata/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendor_name: vendorName,
        payment_date: paymentDate,
        amount,
        payment_mode: paymentMode,
        reference_no: referenceNo,
        notes
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'Supplier payment recorded & queued for Tally!', 'success');
      closeModal('modal-supplier-payment');
      await loadSupplierKhata();
      await loadBankSummary();
    } else {
      showToast(result.error || 'Failed to record payment', 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
}

function showDaybookSubview(view) {
  const views = {
    register: ['view-daybook-register', 'btn-sub-daybook-register'],
    gst: ['view-daybook-gst', 'btn-sub-daybook-gst'],
    trial: ['view-daybook-trial', 'btn-sub-daybook-trial'],
    statements: ['view-daybook-statements', 'btn-sub-daybook-statements'],
    journals: ['view-daybook-journals', 'btn-sub-daybook-journals'],
    coa: ['view-daybook-coa', 'btn-sub-daybook-coa'],
    notes: ['view-daybook-notes', 'btn-sub-daybook-notes'],
    bank: ['view-daybook-bank', 'btn-sub-daybook-bank']
  };
  const inactiveCls = 'px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 flex items-center space-x-1.5 transition';
  const activeCls = 'px-3.5 py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm flex items-center space-x-1.5 transition';

  Object.values(views).forEach(([vid, bid]) => {
    document.getElementById(vid)?.classList.add('hidden');
    const b = document.getElementById(bid);
    if (b) b.className = inactiveCls;
  });

  const target = views[view] || views.register;
  document.getElementById(target[0])?.classList.remove('hidden');
  const activeBtn = document.getElementById(target[1]);
  if (activeBtn) activeBtn.className = activeCls;

  if (view === 'gst') setGstDatePeriod('this_month');
  else if (view === 'trial') loadTrialBalance();
  else if (view === 'statements') loadFinancialStatements();
  else if (view === 'journals') { loadCoaAndPeriods(); loadJournalEntries(); }
  else if (view === 'coa') loadCoaAndPeriods();
  else if (view === 'notes') loadCreditDebitNotes();
  else if (view === 'bank') loadBankReconciliation();
  else loadDaybook();
}

function setGstDatePeriod(type) {
  const fromInp = document.getElementById('gst-from-date');
  const toInp = document.getElementById('gst-to-date');
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth();

  if (type === 'last_month') {
    const prevMonthDate = new Date(curYear, curMonth - 1, 1);
    const lastDayPrevMonth = new Date(curYear, curMonth, 0);
    const pad = n => String(n).padStart(2, '0');
    if (fromInp) fromInp.value = `${prevMonthDate.getFullYear()}-${pad(prevMonthDate.getMonth() + 1)}-01`;
    if (toInp) toInp.value = `${lastDayPrevMonth.getFullYear()}-${pad(lastDayPrevMonth.getMonth() + 1)}-${pad(lastDayPrevMonth.getDate())}`;
  } else {
    const pad = n => String(n).padStart(2, '0');
    if (fromInp) fromInp.value = `${curYear}-${pad(curMonth + 1)}-01`;
    if (toInp) toInp.value = getLocalDateString();
  }
  loadGstReport();
}

async function loadGstReport() {
  const fromDate = document.getElementById('gst-from-date')?.value || '';
  const toDate = document.getElementById('gst-to-date')?.value || '';

  try {
    const url = `/api/reports/gst?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`;
    const res = await fetch(url);
    const data = await res.json();

    const gstr1 = data.gstr1 || {};
    const gstr3b = data.gstr3b || {};

    const taxableEl = document.getElementById('gst-stat-taxable');
    const outputEl = document.getElementById('gst-stat-output');
    const itcEl = document.getElementById('gst-stat-itc');
    const payableEl = document.getElementById('gst-stat-payable');

    if (taxableEl) taxableEl.innerText = `₹${(gstr1.totals?.taxable || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (outputEl) outputEl.innerText = `₹${(gstr1.totals?.totalGst || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (itcEl) itcEl.innerText = `₹${(gstr3b.eligibleItc?.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (payableEl) payableEl.innerText = `₹${(gstr3b.netLiability?.totalNetPayable || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

    const gstr3bBody = document.getElementById('gstr3b-table-body');
    if (gstr3bBody) {
      gstr3bBody.innerHTML = `
        <tr class="bg-indigo-50/40 dark:bg-indigo-950/20 font-bold">
          <td class="py-2.5 px-3 font-sans">3.1 Details of Outward Supplies (Sales)</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.outwardSupplies?.taxable || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.outwardSupplies?.cgst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.outwardSupplies?.sgst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.outwardSupplies?.igst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right font-black text-rose-600">₹${Number(gstr1.totals?.totalGst || 0).toFixed(2)}</td>
        </tr>
        <tr class="bg-emerald-50/40 dark:bg-emerald-950/20 font-bold">
          <td class="py-2.5 px-3 font-sans">4. Eligible Input Tax Credit (ITC from Purchases)</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.eligibleItc?.taxable || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.eligibleItc?.cgst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.eligibleItc?.sgst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right">₹${Number(gstr3b.eligibleItc?.igst || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right font-black text-emerald-600">₹${Number(gstr3b.eligibleItc?.total || 0).toFixed(2)}</td>
        </tr>
        <tr class="bg-amber-50/50 dark:bg-amber-950/20 font-black text-xs">
          <td class="py-3 px-3 font-sans uppercase text-amber-900 dark:text-amber-300">5. Net GST Payable / (ITC Carried Forward)</td>
          <td class="py-3 px-3 text-right">-</td>
          <td class="py-3 px-3 text-right text-amber-700">₹${Number(gstr3b.netLiability?.cgstPayable || 0).toFixed(2)}</td>
          <td class="py-3 px-3 text-right text-amber-700">₹${Number(gstr3b.netLiability?.sgstPayable || 0).toFixed(2)}</td>
          <td class="py-3 px-3 text-right text-amber-700">₹${Number(gstr3b.netLiability?.igstPayable || 0).toFixed(2)}</td>
          <td class="py-3 px-3 text-right text-base text-amber-700">₹${Number(gstr3b.netLiability?.totalNetPayable || 0).toFixed(2)}</td>
        </tr>
      `;
    }

    const rateBody = document.getElementById('gst-rate-table-body');
    if (rateBody) {
      if (!gstr1.rateBreakup || gstr1.rateBreakup.length === 0) {
        rateBody.innerHTML = '<tr><td colspan="5" class="py-3 text-center text-slate-400">No transactions in this period.</td></tr>';
      } else {
        rateBody.innerHTML = gstr1.rateBreakup.map(r => `
          <tr>
            <td class="py-2 px-2.5 font-bold text-slate-800 dark:text-white">${r.gst_rate}%</td>
            <td class="py-2 px-2.5 text-right font-semibold">₹${Number(r.taxable_amount).toFixed(2)}</td>
            <td class="py-2 px-2.5 text-right">₹${Number(r.cgst_amount).toFixed(2)}</td>
            <td class="py-2 px-2.5 text-right">₹${Number(r.sgst_amount).toFixed(2)}</td>
            <td class="py-2 px-2.5 text-right font-bold text-indigo-700">₹${(Number(r.cgst_amount) + Number(r.sgst_amount) + Number(r.igst_amount)).toFixed(2)}</td>
          </tr>
        `).join('');
      }
    }

    const hsnBody = document.getElementById('gst-hsn-table-body');
    if (hsnBody) {
      if (!gstr1.hsnSummary || gstr1.hsnSummary.length === 0) {
        hsnBody.innerHTML = '<tr><td colspan="5" class="py-3 text-center text-slate-400">No items recorded.</td></tr>';
      } else {
        hsnBody.innerHTML = gstr1.hsnSummary.map(h => `
          <tr>
            <td class="py-2 px-2.5 font-bold text-indigo-600">${escapeHtml(h.sac_code)}</td>
            <td class="py-2 px-2.5 text-slate-800 dark:text-white truncate max-w-[140px]" title="${escapeHtml(h.service_name)}">${escapeHtml(h.service_name)}</td>
            <td class="py-2 px-2.5 text-right">${h.total_quantity} ${escapeHtml(h.unit || 'Pcs')}</td>
            <td class="py-2 px-2.5 text-right">₹${Number(h.taxable_amount).toFixed(2)}</td>
            <td class="py-2 px-2.5 text-right font-bold text-slate-700">₹${(Number(h.cgst_amount) + Number(h.sgst_amount) + Number(h.igst_amount)).toFixed(2)}</td>
          </tr>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Failed to load GST report:', err);
    showToast('Failed to load GST report: ' + err.message, 'error');
  }
}

async function loadTrialBalance(customDate) {
  const dateInput = document.getElementById('trial-as-of-date');
  const asOf = customDate || (dateInput ? dateInput.value : '') || getLocalDateString();
  if (dateInput) dateInput.value = asOf;

  const tbody = document.getElementById('trial-table-body');
  if (!tbody) return;

  try {
    const res = await fetch(`/api/accounting/trial-balance?as_of_date=${encodeURIComponent(asOf)}`);
    const data = await res.json();

    const badge = document.getElementById('trial-balance-badge');
    if (badge) {
      if (data.is_balanced) {
        badge.className = 'px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 flex items-center space-x-1';
        badge.innerHTML = '<i class="ph-bold ph-check-circle"></i><span>Debits = Credits: Balanced (₹0.00 Diff)</span>';
      } else {
        badge.className = 'px-3 py-1 rounded-full text-xs font-black bg-rose-100 text-rose-800 flex items-center space-x-1';
        badge.innerHTML = `<i class="ph-bold ph-warning-circle"></i><span>Discrepancy: ₹${data.difference}</span>`;
      }
    }

    const footDeb = document.getElementById('trial-foot-debit');
    const footCred = document.getElementById('trial-foot-credit');
    if (footDeb) footDeb.innerText = `₹${Number(data.total_debits || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (footCred) footCred.innerText = `₹${Number(data.total_credits || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

    tbody.innerHTML = (data.accounts || []).map(a => `
      <tr class="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
        <td class="py-2.5 px-3 text-slate-400 font-bold">${a.code}</td>
        <td class="py-2.5 px-4 font-bold text-slate-800 dark:text-white font-sans">${escapeHtml(a.name)}</td>
        <td class="py-2.5 px-4 text-slate-500 font-sans text-xs">${escapeHtml(a.category)}</td>
        <td class="py-2.5 px-4 text-right font-semibold ${a.debit > 0 ? 'text-indigo-700 dark:text-cyan-400 font-bold' : 'text-slate-300'}">
          ${a.debit > 0 ? `₹${Number(a.debit).toFixed(2)}` : '-'}
        </td>
        <td class="py-2.5 px-4 text-right font-semibold ${a.credit > 0 ? 'text-emerald-700 dark:text-emerald-400 font-bold' : 'text-slate-300'}">
          ${a.credit > 0 ? `₹${Number(a.credit).toFixed(2)}` : '-'}
        </td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-rose-500 font-sans">Failed to compute trial balance: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function loadBankSummary() {
  try {
    const res = await fetch('/api/accounting/bank-summary');
    const data = await res.json();

    const barodaEl = document.getElementById('bank-kpi-baroda');
    const cashEl = document.getElementById('bank-kpi-cash');
    const upiEl = document.getElementById('bank-kpi-upi');
    const totalEl = document.getElementById('bank-kpi-total');

    if (barodaEl) barodaEl.innerText = `₹${Number(data.bank_of_baroda || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (cashEl) cashEl.innerText = `₹${Number(data.cash_in_hand || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (upiEl) upiEl.innerText = `₹${Number(data.gpay_clearing || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    if (totalEl) totalEl.innerText = `₹${Number(data.total_liquid_funds || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
  } catch (err) {
    console.error('Failed to load bank summary:', err);
  }
}

async function loadBankReconciliation() {
  await loadBankSummary();
  const tbody = document.getElementById('bank-recon-table-body');
  if (!tbody) return;

  try {
    const res = await fetch('/api/bank/reconciliation');
    const data = await res.json();

    if (!data.transactions || data.transactions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="py-6 text-center text-slate-400 font-sans">No bank transactions recorded.</td></tr>';
      return;
    }

    tbody.innerHTML = data.transactions.map(tx => `
      <tr class="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
        <td class="py-2.5 px-3 text-slate-500">${tx.date}</td>
        <td class="py-2.5 px-3 font-bold font-sans text-xs">
          <span class="px-2 py-0.5 rounded text-[10px] ${tx.drcr === 'CR' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}">
            ${tx.type}
          </span>
        </td>
        <td class="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(tx.ref || '-')}</td>
        <td class="py-2.5 px-4 font-sans text-slate-800 dark:text-white font-medium">${escapeHtml(tx.party || '-')}</td>
        <td class="py-2.5 px-3 text-right font-bold ${tx.drcr === 'CR' ? 'text-emerald-600' : 'text-slate-300'}">
          ${tx.drcr === 'CR' ? `₹${Number(tx.amount).toFixed(2)}` : '-'}
        </td>
        <td class="py-2.5 px-3 text-right font-bold ${tx.drcr === 'DR' ? 'text-rose-600' : 'text-slate-300'}">
          ${tx.drcr === 'DR' ? `₹${Number(tx.amount).toFixed(2)}` : '-'}
        </td>
        <td class="py-2.5 px-3 text-center">
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${tx.cleared ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
            ${tx.cleared ? 'CLEARED' : 'PENDING'}
          </span>
        </td>
        <td class="py-2.5 px-4 text-right whitespace-nowrap">
          ${tx.cleared ? `<span class="text-[10px] text-emerald-600 font-semibold font-sans">Cleared on ${tx.statement_date || tx.date}</span>` : `
            <button onclick="handleClearBankRecon('${tx.type}', ${tx.id}, ${tx.amount})" class="px-2 py-1 text-xs font-bold rounded bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm font-sans">
              Mark Cleared
            </button>
          `}
        </td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-rose-500 font-sans">Failed to load bank reconciliation: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function handleClearBankRecon(txType, txId, amount) {
  const ref = prompt('Enter Bank Statement Reference / UTR (optional):', '');
  if (ref === null) return;

  try {
    const res = await fetch('/api/bank/reconciliation/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transaction_type: txType,
        transaction_id: txId,
        statement_date: getLocalDateString(),
        statement_ref: ref,
        amount
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast('Transaction marked cleared on bank statement', 'success');
      await loadBankReconciliation();
    } else {
      showToast(result.error || 'Failed to clear transaction', 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
}

async function handleCreateBackup() {
  try {
    showToast('Creating verified atomic database backup...', 'info');
    const res = await fetch('/api/backup/create', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast(`Backup created: ${data.backupFile} (${(data.sizeBytes / 1024 / 1024).toFixed(2)} MB)`, 'success');
      await loadBackupsList();
    } else {
      showToast(data.error || 'Backup creation failed', 'error');
    }
  } catch (err) {
    showToast('Backup error: ' + err.message, 'error');
  }
}

async function loadBackupsList() {
  const tbody = document.getElementById('backup-table-body');
  if (!tbody) return;

  try {
    const res = await fetch('/api/backup/list');
    const data = await res.json();

    if (!data.backups || data.backups.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="py-4 text-center text-slate-400 font-sans">No backup archives found. Click "Create Backup Now" above.</td></tr>';
      return;
    }

    tbody.innerHTML = data.backups.map(b => `
      <tr class="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
        <td class="py-2.5 px-3 font-bold text-slate-800 dark:text-white flex items-center space-x-1.5 font-mono">
          <i class="ph-bold ph-database text-indigo-600"></i>
          <span>${escapeHtml(b.filename)}</span>
        </td>
        <td class="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-semibold">${b.sizeFormatted}</td>
        <td class="py-2.5 px-3 text-slate-500 text-xs font-sans">${new Date(b.createdAt).toLocaleString()}</td>
        <td class="py-2.5 px-3 text-right whitespace-nowrap">
          <a href="/api/backup/download/${encodeURIComponent(b.filename)}" download class="inline-flex items-center space-x-1 px-3 py-1 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-cyan-400 hover:bg-indigo-100 font-bold font-sans text-xs border border-indigo-200 dark:border-indigo-800">
            <i class="ph-bold ph-download-simple"></i>
            <span>Download</span>
          </a>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="py-4 text-center text-rose-500 font-sans">Failed to load backups: ${escapeHtml(err.message)}</td></tr>`;
  }
}


// ==============================================================
// STAGE C: INVOICE PAYMENTS CONTROLLER
// ==============================================================
function openRecordPaymentModal(saleId, invoiceNo, balanceDue) {
  const saleIdInput = document.getElementById('pay-sale-id');
  const invoiceDisp = document.getElementById('pay-invoice-no-disp');
  const balDisp = document.getElementById('pay-balance-due-disp');
  const amtInput = document.getElementById('pay-amount');
  const dateInput = document.getElementById('pay-date');
  const refInput = document.getElementById('pay-ref-no');
  const notesInput = document.getElementById('pay-notes');
  const modal = document.getElementById('modal-record-payment');

  if (!modal) return;
  if (saleIdInput) saleIdInput.value = saleId;
  if (invoiceDisp) invoiceDisp.innerText = invoiceNo;
  const numBal = Number(balanceDue) || 0;
  if (balDisp) balDisp.innerText = '₹' + numBal.toFixed(2);
  if (amtInput) amtInput.value = numBal.toFixed(2);
  if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
  if (refInput) refInput.value = '';
  if (notesInput) notesInput.value = 'Payment for ' + invoiceNo;

  modal.classList.remove('hidden');
}

async function handleSaveInvoicePayment(e) {
  e.preventDefault();
  const saleId = document.getElementById('pay-sale-id')?.value;
  const amount = parseFloat(document.getElementById('pay-amount')?.value);
  const paymentMode = document.getElementById('pay-mode')?.value || 'UPI';
  const paymentDate = document.getElementById('pay-date')?.value || new Date().toISOString().slice(0, 10);
  const referenceNo = document.getElementById('pay-ref-no')?.value?.trim() || '';
  const notes = document.getElementById('pay-notes')?.value?.trim() || '';

  if (!saleId || isNaN(amount) || amount <= 0) {
    showToast('Please enter a valid payment amount.', 'error');
    return;
  }

  try {
    const res = await fetch(`/api/invoices/${saleId}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount,
        payment_mode: paymentMode,
        payment_date: paymentDate,
        reference_no: referenceNo,
        notes
      })
    });
    const result = await res.json();
    if (result.success) {
      showToast(result.message || 'Payment recorded successfully!', 'success');
      closeModal('modal-record-payment');
      if (typeof loadSalesList === 'function') await loadSalesList();
    } else {
      showToast(result.error || 'Failed to record payment', 'error');
    }
  } catch (err) {
    showToast('Payment recording failed: ' + err.message, 'error');
  }
}


// ==============================================================
// PHASE 2 FREE LEAD-GEN GROWTH TOOLKIT & WA QUICK-REPLIES
// ==============================================================
async function loadLeadQuickReplies(leadId) {
  const container = document.getElementById('lead-360-wa-replies-list');
  if (!container) return;
  try {
    const res = await fetch(`/api/crm/leads/${leadId}/whatsapp-replies`);
    const data = await res.json();
    if (data.blocked) {
      container.innerHTML = `<div class="col-span-2 p-2 rounded bg-rose-100 text-rose-800 font-semibold">${escapeHtml(data.reason || 'WhatsApp messaging blocked.')}</div>`;
      return;
    }
    const replies = data.replies || [];
    container.innerHTML = replies.map(r => {
      if (r.requires_consent_warning || !r.wa_link) {
        return `<div class="p-2 rounded border border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 text-slate-400">
          <div class="font-bold">${escapeHtml(r.title)}</div>
          <div class="text-[10px]">Promo consent required (Not opted-in)</div>
        </div>`;
      }
      return `<a href="${r.wa_link}" target="_blank" class="p-2 rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 hover:bg-emerald-50 text-emerald-800 dark:text-emerald-300 block transition">
        <div class="font-bold flex items-center justify-between"><span>[${escapeHtml((r.language || 'en').toUpperCase())}] ${escapeHtml(r.title)}</span><i class="ph-bold ph-whatsapp-logo"></i></div>
        <div class="text-[10px] text-slate-500 truncate">${escapeHtml(r.text)}</div>
      </a>`;
    }).join('');
  } catch (err) {
    container.innerHTML = `<span class="text-rose-500">Error loading quick-replies</span>`;
  }
}

async function openPhase2GrowthToolkit() {
  openModal('modal-phase2-growth-toolkit');
  switchGrowthTab('qr');
  refreshGrowthQrPreview();
}

function switchGrowthTab(tab) {
  document.querySelectorAll('.gt-panel').forEach(p => p.classList.add('hidden'));
  document.querySelectorAll('.gt-tab').forEach(b => {
    b.classList.remove('border-b-2', 'border-emerald-600', 'text-emerald-700', 'dark:text-emerald-400', 'font-bold');
    b.classList.add('text-slate-500');
  });
  document.getElementById(`gt-panel-${tab}`)?.classList.remove('hidden');
  const activeBtn = document.getElementById(`gt-tab-${tab}`);
  if (activeBtn) {
    activeBtn.classList.add('border-b-2', 'border-emerald-600', 'text-emerald-700', 'dark:text-emerald-400', 'font-bold');
    activeBtn.classList.remove('text-slate-500');
  }
  if (tab === 'referrals') loadGrowthReferrals();
  if (tab === 'gforms') loadGoogleFormsScriptBox();
  if (tab === 'seo') loadNortheastSeoPack();
}

function refreshGrowthQrPreview() {
  const val = (document.getElementById('gt-qr-url-input')?.value || 'http://127.0.0.1:3300/enquiry').trim();
  const qrUrl = `/api/crm/qr-svg?text=${encodeURIComponent(val)}`;
  const img = document.getElementById('gt-qr-preview-img');
  const dl = document.getElementById('gt-qr-download');
  if (img) img.src = qrUrl;
  if (dl) dl.href = qrUrl;
}

async function loadGrowthReferrals() {
  const el = document.getElementById('gt-referrals-list');
  if (!el) return;
  try {
    const res = await fetch('/api/crm/referrals');
    const data = await res.json();
    const refs = data.referrals || [];
    if (!refs.length) {
      el.innerHTML = '<div class="text-center text-slate-400 py-4">No referral codes created yet. Create one above!</div>';
      return;
    }
    el.innerHTML = refs.map(r => {
      const shareUrl = `http://127.0.0.1:3300${r.enquiry_path}`;
      const waInvite = `https://wa.me/?text=${encodeURIComponent('Hi! Use my referral link at ' + (appSettings.shop_name || 'our business') + ' for fast Online Services & Supplies: ' + shareUrl)}`;
      return `<div class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap justify-between items-center gap-2">
        <div>
          <div class="flex items-center space-x-2">
            <span class="font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">${escapeHtml(r.referral_code)}</span>
            <span class="font-bold text-slate-800 dark:text-white">${escapeHtml(r.referrer_name)}</span>
          </div>
          <div class="text-[10px] text-slate-400 font-mono mt-1">${escapeHtml(shareUrl)}</div>
        </div>
        <div class="flex items-center space-x-2">
          <span class="font-bold text-emerald-600">${r.referred_leads_count} Leads / ${r.converted_count} Won</span>
          <a href="${waInvite}" target="_blank" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-[11px] font-bold">Share WA</a>
        </div>
      </div>`;
    }).join('');
  } catch (err) {
    el.innerHTML = `<div class="text-rose-500">Error loading referrals: ${escapeHtml(err.message)}</div>`;
  }
}

async function handleCreateReferral(e) {
  e.preventDefault();
  const referrer_name = document.getElementById('ref-inp-name').value.trim();
  const referrer_phone = document.getElementById('ref-inp-phone').value.trim();
  try {
    const res = await fetch('/api/crm/referrals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referrer_name, referrer_phone })
    });
    const r = await res.json();
    if (r.success) {
      showToast(`Referral code ${r.referral_code} created!`, 'success');
      e.target.reset();
      await loadGrowthReferrals();
    } else {
      showToast(r.error || 'Failed to create referral', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function loadGoogleFormsScriptBox() {
  const box = document.getElementById('gt-gforms-script-box');
  if (!box) return;
  try {
    const res = await fetch('/api/crm/google-forms-script');
    const data = await res.json();
    box.value = data.script || data.error || 'Unable to load script';
  } catch (err) {
    box.value = '// Error: ' + err.message;
  }
}

function copyGoogleFormsScript() {
  const box = document.getElementById('gt-gforms-script-box');
  if (!box) return;
  navigator.clipboard.writeText(box.value);
  showToast('Google Forms Apps Script copied to clipboard!', 'success');
}

async function loadNortheastSeoPack() {
  const el = document.getElementById('gt-seo-pack-content');
  if (!el) return;
  try {
    const res = await fetch('/api/gbp/ne-seo-pack');
    const data = await res.json();
    const list = data.stateKeywords || [];
    el.innerHTML = list.map(s => `
      <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div class="font-bold text-indigo-700 dark:text-cyan-400">${escapeHtml(s.state)} <span class="text-[10px] text-slate-400 font-normal">(${escapeHtml((s.primary_districts || []).join(', '))})</span></div>
        <div class="text-[11px] text-slate-600 dark:text-slate-300 mt-1">${s.services_keywords.map(k => `<span class="inline-block bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded mr-1 mb-1">${escapeHtml(k)}</span>`).join('')}</div>
        <div class="text-[10px] text-emerald-700 dark:text-emerald-400 mt-0.5">${escapeHtml(s.goods_note)}</div>
      </div>
    `).join('');
  } catch (err) {
    el.innerHTML = `<div class="text-rose-500">${escapeHtml(err.message)}</div>`;
  }
}


// ==============================================================
// PHASE 3: LEAD -> QUOTATION CONVERSION, RENEWAL RECYCLING & DAILY DIGEST
// ==============================================================
async function createQuotationFromLeadDetail() {
  const leadId = activeLeadDetailCache?.id;
  if (!leadId) return;

  try {
    const res = await fetch(`/api/crm/leads/${leadId}/create-quotation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const r = await res.json();
    if (r.success) {
      showToast(`Quotation #${r.quoteNo} created (₹${Number(r.total || 0).toFixed(2)})!`, 'success');
      if (r.printUrl) window.open(r.printUrl, '_blank');
      await openLeadDetail(leadId);
      await loadCrmLeads();
      if (typeof loadQuotations === 'function') await loadQuotations();
    } else {
      showToast(r.error || 'Failed to create quotation', 'error');
    }
  } catch (err) {
    showToast('Error creating quotation: ' + err.message, 'error');
  }
}

async function openDailyDigestModal() {
  openModal('modal-daily-digest');
  await loadDailyDigest();
}

async function loadDailyDigest() {
  const cardsEl = document.getElementById('daily-digest-summary-cards');
  const detailsEl = document.getElementById('daily-digest-details');
  if (!cardsEl || !detailsEl) return;

  try {
    const res = await fetch('/api/crm/daily-digest');
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Failed');
    const c = data.counts || {};

    cardsEl.innerHTML = `
      <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200"><div class="text-[10px] font-bold text-rose-700 uppercase">Overdue Follow-ups</div><div class="text-lg font-black text-rose-800">${c.overdue_followups || 0}</div></div>
      <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200"><div class="text-[10px] font-bold text-amber-700 uppercase">Due Today</div><div class="text-lg font-black text-amber-800">${c.due_today_followups || 0}</div></div>
      <div class="p-2.5 rounded-xl bg-orange-50 border border-orange-200"><div class="text-[10px] font-bold text-orange-700 uppercase">Aging Hot (&gt;48h)</div><div class="text-lg font-black text-orange-800">${c.aging_hot_leads || 0}</div></div>
      <div class="p-2.5 rounded-xl bg-purple-50 border border-purple-200"><div class="text-[10px] font-bold text-purple-700 uppercase">Renewals (30d)</div><div class="text-lg font-black text-purple-800">${c.expiring_renewals_30d || 0}</div></div>
      <div class="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200"><div class="text-[10px] font-bold text-indigo-700 uppercase">Pending Quotes</div><div class="text-lg font-black text-indigo-800">${c.pending_quotations || 0}</div></div>
    `;

    const sections = [];
    if ((data.aging_hot_leads || []).length) {
      sections.push(`<div><div class="font-bold text-orange-700 mb-1">Aging Hot Leads (Untouched &gt; 48h)</div>${data.aging_hot_leads.map(l => `<div class="p-2 rounded border border-orange-200 bg-white dark:bg-slate-900 flex justify-between"><span>#${l.id} <strong>${escapeHtml(l.customer_name)}</strong> (${escapeHtml(l.state)}) • ${escapeHtml(l.service_interested)}</span><button onclick="closeModal('modal-daily-digest'); openLeadDetail(${l.id})" class="text-indigo-600 font-bold">Open</button></div>`).join('')}</div>`);
    }
    if ((data.expiring_renewals_30d || []).length) {
      sections.push(`<div><div class="font-bold text-purple-700 mb-1">Expiring Statutory Renewals (30 Days)</div>${data.expiring_renewals_30d.map(r => `<div class="p-2 rounded border border-purple-200 bg-white dark:bg-slate-900 flex justify-between"><span><strong>${escapeHtml(r.customer_name)}</strong> • ${escapeHtml(r.service_name)}</span><span class="font-mono text-rose-600">Exp: ${escapeHtml(r.expiry_date)}</span></div>`).join('')}</div>`);
    }
    if ((data.pending_quotations || []).length) {
      sections.push(`<div><div class="font-bold text-indigo-700 mb-1">Quotations Awaiting Conversion</div>${data.pending_quotations.map(q => `<div class="p-2 rounded border border-indigo-200 bg-white dark:bg-slate-900 flex justify-between"><span>#${escapeHtml(q.quote_no)} • <strong>${escapeHtml(q.customer_name)}</strong> (${escapeHtml(q.status)})</span><span class="font-mono font-bold">₹${Number(q.total_amount || 0).toFixed(2)}</span></div>`).join('')}</div>`);
    }
    detailsEl.innerHTML = sections.length ? sections.join('') : '<div class="text-center text-emerald-600 font-semibold py-4">All clear! Zero aging hot leads or pending alerts.</div>';
  } catch (err) {
    detailsEl.innerHTML = `<div class="text-rose-500">Error loading digest: ${escapeHtml(err.message)}</div>`;
  }
}

async function recycleRenewalsToLeads() {
  try {
    const res = await fetch('/api/crm/renewals/recycle-leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ window_days: 30 })
    });
    const r = await res.json();
    if (r.success) {
      showToast(`Recycled ${r.createdCount} renewal lead(s) (${r.skippedCount} already active).`, 'success');
      await loadDailyDigest();
      await loadCrmLeads();
      await loadLeadGenPhase1Analytics();
    } else {
      showToast(r.error || 'Recycling failed', 'error');
    }
  } catch (err) {
    showToast('Error recycling renewals: ' + err.message, 'error');
  }
}

async function loadFinancialStatements() {
  const dateInp = document.getElementById('stmt-as-of-date');
  const asOf = (dateInp && dateInp.value) || getLocalDateString();
  if (dateInp && !dateInp.value) dateInp.value = asOf;
  try {
    const [pnlRes, bsRes, cfRes, agingRes] = await Promise.all([
      fetch(`/api/accounting/profit-loss?to=${encodeURIComponent(asOf)}`),
      fetch(`/api/accounting/balance-sheet?as_of_date=${encodeURIComponent(asOf)}`),
      fetch(`/api/accounting/cash-flow?to=${encodeURIComponent(asOf)}`),
      fetch(`/api/accounting/aging?as_of_date=${encodeURIComponent(asOf)}`)
    ]);
    const [pnl, bs, cf, aging] = await Promise.all([pnlRes.json(), bsRes.json(), cfRes.json(), agingRes.json()]);

    const pill = document.getElementById('bs-balanced-pill');
    if (pill) {
      pill.className = bs.is_balanced ? 'px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800' : 'px-3 py-1 rounded-full text-xs font-black bg-rose-100 text-rose-800';
      pill.innerText = bs.is_balanced ? `Assets = L+E (₹${Number(bs.total_assets || 0).toFixed(2)})` : `Mismatch: ₹${bs.difference}`;
    }

    const fmt = v => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    const pnlEl = document.getElementById('stmt-pnl-body');
    if (pnlEl) {
      pnlEl.innerHTML = `
        <div class="flex justify-between font-bold text-emerald-600"><span>Total Income</span><span>${fmt(pnl.total_income)}</span></div>
        ${(pnl.income_accounts || []).map(a => `<div class="flex justify-between text-slate-600 dark:text-slate-300 pl-2"><span>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</span><span>${fmt(a.amount)}</span></div>`).join('')}
        <div class="flex justify-between font-bold text-rose-600 pt-2"><span>Total Expenses</span><span>${fmt(pnl.total_expense)}</span></div>
        ${(pnl.expense_accounts || []).map(a => `<div class="flex justify-between text-slate-600 dark:text-slate-300 pl-2"><span>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</span><span>${fmt(a.amount)}</span></div>`).join('')}
        <div class="flex justify-between font-black text-sm border-t pt-2 ${pnl.net_profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}"><span>Net ${escapeHtml(pnl.status)}</span><span>${fmt(pnl.net_profit)}</span></div>
      `;
    }

    const bsEl = document.getElementById('stmt-bs-body');
    if (bsEl) {
      bsEl.innerHTML = `
        <div class="font-bold text-indigo-600">Assets (${fmt(bs.total_assets)})</div>
        ${(bs.assets || []).map(a => `<div class="flex justify-between pl-2"><span>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</span><span>${fmt(a.amount)}</span></div>`).join('')}
        <div class="font-bold text-amber-600 pt-2">Liabilities (${fmt(bs.total_liabilities)}) &amp; Equity (${fmt(bs.total_equity)})</div>
        ${[...(bs.liabilities || []), ...(bs.equity || [])].map(a => `<div class="flex justify-between pl-2"><span>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</span><span>${fmt(a.amount)}</span></div>`).join('')}
      `;
    }

    const cfEl = document.getElementById('stmt-cf-body');
    if (cfEl) {
      cfEl.innerHTML = `
        <div class="grid grid-cols-3 gap-2 font-mono">
          <div class="p-2 rounded bg-emerald-50 dark:bg-emerald-950/40"><div class="text-[10px]">Inflows</div><div class="font-bold text-emerald-700">${fmt(cf.total_inflows)}</div></div>
          <div class="p-2 rounded bg-rose-50 dark:bg-rose-950/40"><div class="text-[10px]">Outflows</div><div class="font-bold text-rose-700">${fmt(cf.total_outflows)}</div></div>
          <div class="p-2 rounded bg-indigo-50 dark:bg-indigo-950/40"><div class="text-[10px]">Net Cashflow</div><div class="font-bold text-indigo-700">${fmt(cf.net_cash_flow)}</div></div>
        </div>
      `;
    }

    const agingEl = document.getElementById('stmt-aging-body');
    if (agingEl) {
      const ar = aging.receivables || { total: 0, buckets: {} };
      const ap = aging.payables || { total: 0, buckets: {} };
      agingEl.innerHTML = `
        <div><strong>Receivables (${fmt(ar.total)})</strong>: 0-30d: ${fmt(ar.buckets['0-30'])} | 31-60d: ${fmt(ar.buckets['31-60'])} | 61-90d: ${fmt(ar.buckets['61-90'])} | 90+d: ${fmt(ar.buckets['90+'])}</div>
        <div class="pt-1"><strong>Payables (${fmt(ap.total)})</strong>: 0-30d: ${fmt(ap.buckets['0-30'])} | 31-60d: ${fmt(ap.buckets['31-60'])} | 61-90d: ${fmt(ap.buckets['61-90'])} | 90+d: ${fmt(ap.buckets['90+'])}</div>
      `;
    }
  } catch (err) {
    console.error('Failed to load statements:', err);
  }
}

async function loadCoaAndPeriods() {
  try {
    const [coaRes, perRes] = await Promise.all([fetch('/api/accounting/coa'), fetch('/api/accounting/periods')]);
    const coaData = await coaRes.json();
    const perData = await perRes.json();
    window._cachedCoaGroups = Array.isArray(coaData.groups) ? coaData.groups : [];
    window._cachedCoaAccounts = Array.isArray(coaData.accounts) ? coaData.accounts : [];

    const grpSel = document.getElementById('coa-group-id');
    const cgParentSel = document.getElementById('cg-parent-id');
    const drSel = document.getElementById('je-debit-account');
    const crSel = document.getElementById('je-credit-account');
    const jeDate = document.getElementById('je-entry-date');
    if (jeDate && !jeDate.value) jeDate.value = getLocalDateString();

    if (Array.isArray(coaData.groups)) {
      const grpHtml = coaData.groups.map(g => `<option value="${g.id}">${escapeHtml(g.name)} (${escapeHtml(g.primary_nature)})${g.is_custom ? ' [Custom]' : ''}</option>`).join('');
      if (grpSel) grpSel.innerHTML = grpHtml;
      if (cgParentSel) cgParentSel.innerHTML = grpHtml;
    }
    if (Array.isArray(coaData.accounts)) {
      const opts = coaData.accounts.map(a => `<option value="${a.id}">${escapeHtml(a.account_code)} &middot; ${escapeHtml(a.account_name)}</option>`).join('');
      if (drSel) drSel.innerHTML = `<option value="">-- Debit Account (Dr) --</option>` + opts;
      if (crSel) crSel.innerHTML = `<option value="">-- Credit Account (Cr) --</option>` + opts;

      const listEl = document.getElementById('coa-accounts-list');
      if (listEl) {
        listEl.innerHTML = coaData.accounts.map(a => {
          const openAmt = Number(a.opening_balance || 0);
          const syncBadge = a.tally_synced
            ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 font-semibold">Alter (Synced)</span>`
            : `<span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 font-semibold">Create (New)</span>`;
          return `
          <div class="py-2 flex flex-wrap justify-between items-center gap-2">
            <div>
              <div><strong class="font-mono">${escapeHtml(a.account_code)}</strong> ${escapeHtml(a.account_name)} ${syncBadge}</div>
              <div class="text-[10px] text-slate-500">${escapeHtml(a.group_name)} &middot; ${escapeHtml(a.primary_nature)}${openAmt > 0 ? ` &middot; Op: &#8377;${openAmt.toFixed(2)} ${escapeHtml(a.opening_dr_cr || 'DR')}` : ''}${a.state ? ` &middot; ${escapeHtml(a.state)}` : ''}${a.gstin ? ` &middot; GSTIN: ${escapeHtml(a.gstin)}` : ''}</div>
            </div>
            <button type="button" onclick="openEditLedgerById(${a.id})" class="px-2 py-1 text-[10px] rounded bg-slate-100 dark:bg-slate-700 hover:bg-indigo-100 font-semibold">Edit</button>
          </div>`;
        }).join('');
      }
    }

    const perEl = document.getElementById('financial-periods-list');
    if (perEl && Array.isArray(perData.periods)) {
      perEl.innerHTML = perData.periods.map(p => `
        <div class="p-3 rounded-lg border border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-2">
          <div>
            <div class="font-bold">${escapeHtml(p.period_name)} <span class="text-[10px] px-1.5 py-0.5 rounded uppercase ${p.status === 'open' ? 'bg-emerald-100 text-emerald-800' : (p.status === 'soft_locked' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800')}">${escapeHtml(p.status)}</span></div>
            <div class="text-[11px] text-slate-500 font-mono">${escapeHtml(p.start_date)} to ${escapeHtml(p.end_date)}</div>
          </div>
          <div class="flex gap-1">
            <button onclick="setPeriodStatus(${p.id}, 'open')" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 font-semibold">Open</button>
            <button onclick="setPeriodStatus(${p.id}, 'soft_locked')" class="px-2 py-1 rounded bg-amber-50 text-amber-700 font-semibold">Soft Lock</button>
            <button onclick="setPeriodStatus(${p.id}, 'closed')" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Close</button>
          </div>
        </div>
      `).join('');
    }
  } catch (err) {
    console.error('Failed to load COA/Periods:', err);
  }
}

async function setPeriodStatus(periodId, status) {
  const res = await fetch('/api/accounting/periods', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ period_id: periodId, status })
  });
  const data = await res.json();
  if (data.success) { showToast(`Period status set to ${status}`, 'success'); loadCoaAndPeriods(); }
  else showToast(data.error || 'Failed to update period', 'error');
}

function toggleCustomGroupBox() {
  const box = document.getElementById('custom-group-box');
  if (box) box.classList.toggle('hidden');
}

async function handleCreateCustomGroup() {
  const name = document.getElementById('cg-name')?.value.trim();
  const parentGroupId = document.getElementById('cg-parent-id')?.value;
  if (!name || name.length < 2) { showToast('Enter custom group name', 'error'); return; }
  const res = await fetch('/api/accounting/ledger-groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parent_group_id: parentGroupId })
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Custom group "${data.group.name}" created`, 'success');
    document.getElementById('cg-name').value = '';
    toggleCustomGroupBox();
    await loadCoaAndPeriods();
    const grpSel = document.getElementById('coa-group-id');
    if (grpSel && data.group.id) grpSel.value = String(data.group.id);
  } else {
    showToast(data.error || 'Failed to create group', 'error');
  }
}

async function handleCreateLedgerAccount(e) {
  e.preventDefault();
  const res = await fetch('/api/accounting/coa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      account_code: document.getElementById('coa-code')?.value.trim() || '',
      account_name: document.getElementById('coa-name')?.value.trim() || '',
      group_id: document.getElementById('coa-group-id')?.value,
      opening_balance: parseFloat(document.getElementById('coa-opening-balance')?.value || '0') || 0,
      opening_dr_cr: document.getElementById('coa-opening-drcr')?.value || 'DR',
      state: document.getElementById('coa-state')?.value.trim() || '',
      gstin: document.getElementById('coa-gstin')?.value.trim().toUpperCase() || '',
      phone: document.getElementById('coa-phone')?.value.trim() || '',
      address: document.getElementById('coa-address')?.value.trim() || ''
    })
  });
  const data = await res.json();
  if (data.success) {
    showToast('Ledger Master saved!', 'success');
    ['coa-code', 'coa-name', 'coa-opening-balance', 'coa-state', 'coa-gstin', 'coa-phone', 'coa-address'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    await Promise.all([loadCoaAndPeriods(), loadCustomersDatalist()]);
  } else {
    showToast(data.error || 'Failed to create ledger', 'error');
  }
}

async function exportLedgerMastersXml(includeVouchers = false) {
  try {
    const res = await fetch('/api/accounting/ledgers/export-xml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include_vouchers: Boolean(includeVouchers) })
    });
    const data = await res.json();
    if (!data.success) {
      showToast(data.error || 'Failed to export XML', 'error');
      return;
    }
    const blob = new Blob([data.xml], { type: 'application/xml;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = data.filename || 'tally_ledger_masters.xml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    showToast(`Exported ${data.ledgerCount} ledgers (${data.createCount} Create, ${data.alterCount} Alter)`, 'success');
  } catch (err) {
    showToast('Export error: ' + err.message, 'error');
  }
}

async function pushLedgerMastersToTally() {
  try {
    const res = await fetch('/api/accounting/ledgers/push-to-tally', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Pushed Masters to Tally (${data.syncedCount || 0} ledgers marked Alter)`, 'success');
      await loadCoaAndPeriods();
    } else {
      showToast(data.error || 'TallyPrime push failed', 'error');
    }
  } catch (err) {
    showToast('Push failed: ' + err.message, 'error');
  }
}

async function seedNitiTallyPreset() {
  try {
    const res = await fetch('/api/accounting/ledgers/seed-preset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (data.success) {
      showToast(`Loaded Tally preset: ${data.seededLedgers} new ledgers, ${data.seededGroups} groups`, 'success');
      await Promise.all([loadCoaAndPeriods(), loadCustomersDatalist()]);
    } else {
      showToast(data.error || 'Preset seed failed', 'error');
    }
  } catch (err) {
    showToast('Preset error: ' + err.message, 'error');
  }
}

let _quickLedgerContext = { partyType: 'debtor', targetInputId: null, targetGstinId: null, targetPhoneId: null };

async function openQuickLedgerModal(partyType = 'debtor', targetInputId = null, targetGstinId = null, targetPhoneId = null, editLedger = null) {
  _quickLedgerContext = { partyType, targetInputId, targetGstinId, targetPhoneId };
  const modal = document.getElementById('quick-ledger-modal');
  if (!modal) return;
  document.getElementById('ql-edit-id').value = editLedger ? String(editLedger.id) : '';
  document.getElementById('ql-party-type').value = partyType || 'debtor';
  document.getElementById('ql-modal-title').innerText = editLedger ? `Edit Ledger: ${editLedger.account_name}` : `+ Add New ${partyType === 'creditor' ? 'Supplier / Creditor' : 'Customer / Party'} Ledger`;
  document.getElementById('ql-name').value = editLedger ? (editLedger.account_name || '') : '';
  document.getElementById('ql-opening-bal').value = editLedger ? String(editLedger.opening_balance || 0) : '0';
  document.getElementById('ql-opening-drcr').value = editLedger ? (editLedger.opening_dr_cr || 'DR') : (partyType === 'creditor' ? 'CR' : 'DR');
  document.getElementById('ql-state').value = editLedger ? (editLedger.state || '') : '';
  document.getElementById('ql-gstin').value = editLedger ? (editLedger.gstin || '') : '';
  document.getElementById('ql-phone').value = editLedger ? (editLedger.phone || '') : '';
  document.getElementById('ql-address').value = editLedger ? (editLedger.address || '') : '';

  const grpSel = document.getElementById('ql-group-id');
  if (grpSel) {
    if (!window._cachedCoaGroups || window._cachedCoaGroups.length === 0) {
      try {
        const gRes = await fetch('/api/accounting/ledger-groups');
        if (gRes.ok) {
          const gData = await gRes.json();
          if (Array.isArray(gData.groups)) window._cachedCoaGroups = gData.groups;
        }
      } catch (_) {}
    }
    const groups = window._cachedCoaGroups || [];
    if (groups.length > 0) {
      grpSel.innerHTML = groups.map(g => `<option value="${g.id}">${escapeHtml(g.name)} (${escapeHtml(g.primary_nature)})</option>`).join('');
      if (editLedger && editLedger.group_id) {
        grpSel.value = String(editLedger.group_id);
      } else {
        const matchPattern = partyType === 'creditor' ? /creditor/i : /debtor/i;
        const matched = groups.find(g => matchPattern.test(g.name) || matchPattern.test(g.tally_parent_name || ''));
        if (matched) grpSel.value = String(matched.id);
      }
    } else {
      const defLabel = partyType === 'creditor' ? 'Sundry Creditors' : 'Sundry Debtors';
      grpSel.innerHTML = `<option value="">${defLabel}</option>`;
    }
  }
  modal.classList.remove('hidden');
}

function openEditLedgerById(ledgerId) {
  const found = (window._cachedCoaAccounts || []).find(a => a.id === ledgerId);
  if (found) openQuickLedgerModal('general', null, null, null, found);
}

function closeQuickLedgerModal() {
  document.getElementById('quick-ledger-modal')?.classList.add('hidden');
}

async function handleQuickLedgerSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById('ql-edit-id').value;
  const payload = {
    account_name: document.getElementById('ql-name').value.trim(),
    group_id: document.getElementById('ql-group-id').value || undefined,
    party_type: document.getElementById('ql-party-type').value || 'debtor',
    opening_balance: parseFloat(document.getElementById('ql-opening-bal').value || '0') || 0,
    opening_dr_cr: document.getElementById('ql-opening-drcr').value || 'DR',
    state: document.getElementById('ql-state').value.trim(),
    gstin: document.getElementById('ql-gstin').value.trim().toUpperCase(),
    phone: document.getElementById('ql-phone').value.trim(),
    address: document.getElementById('ql-address').value.trim()
  };

  const url = editId ? `/api/accounting/coa/${editId}` : '/api/accounting/quick-ledger';
  const method = editId ? 'PUT' : 'POST';
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!data.success) {
    showToast(data.error || 'Failed to save ledger', 'error');
    return;
  }

  const saved = data.ledger;
  if (!editId && _quickLedgerContext.targetInputId) {
    const inp = document.getElementById(_quickLedgerContext.targetInputId);
    if (inp && saved) inp.value = saved.account_name;
    if (_quickLedgerContext.targetGstinId && saved?.gstin) {
      const gEl = document.getElementById(_quickLedgerContext.targetGstinId);
      if (gEl) gEl.value = saved.gstin;
    }
    if (_quickLedgerContext.targetPhoneId && saved?.phone) {
      const pEl = document.getElementById(_quickLedgerContext.targetPhoneId);
      if (pEl) pEl.value = saved.phone;
    }
  }
  closeQuickLedgerModal();
  showToast(editId ? 'Ledger updated!' : `Ledger "${saved?.account_name || payload.account_name}" created!`, 'success');
  await loadCustomersDatalist();
  if (typeof loadCoaAndPeriods === 'function' && document.getElementById('view-daybook-coa') && !document.getElementById('view-daybook-coa').classList.contains('hidden')) {
    await loadCoaAndPeriods();
  }
}

async function handlePostManualJournal(e) {
  e.preventDefault();
  const drAcc = parseInt(document.getElementById('je-debit-account').value, 10);
  const crAcc = parseInt(document.getElementById('je-credit-account').value, 10);
  const amt = parseFloat(document.getElementById('je-amount').value);
  if (!drAcc || !crAcc || drAcc === crAcc) {
    showToast('Select two different Debit and Credit ledger accounts.', 'error');
    return;
  }
  const res = await fetch('/api/accounting/journals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      voucher_type: document.getElementById('je-voucher-type').value,
      entry_date: document.getElementById('je-entry-date').value,
      narration: document.getElementById('je-narration').value.trim(),
      lines: [
        { account_id: drAcc, debit_amount: amt, credit_amount: 0 },
        { account_id: crAcc, debit_amount: 0, credit_amount: amt }
      ]
    })
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Posted ${data.entryNo} (₹${amt.toFixed(2)})`, 'success');
    document.getElementById('je-amount').value = '';
    document.getElementById('je-narration').value = '';
    loadJournalEntries();
  } else {
    showToast(data.error || 'Journal posting failed', 'error');
  }
}

async function loadJournalEntries() {
  const el = document.getElementById('journals-list-body');
  if (!el) return;
  try {
    const res = await fetch('/api/accounting/journals');
    const data = await res.json();
    const entries = data.entries || [];
    el.innerHTML = entries.length ? entries.map(e => `
      <div class="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1">
        <div class="flex justify-between items-center font-bold">
          <span><span class="font-mono text-indigo-600">${escapeHtml(e.entry_no)}</span> · ${escapeHtml(e.voucher_type)} (${escapeHtml(e.entry_date)}) <span class="text-[10px] uppercase px-1.5 rounded bg-slate-100 dark:bg-slate-800">${escapeHtml(e.status)}</span></span>
          <div class="flex items-center space-x-2">
            <span class="font-mono">₹${Number(e.total_debit || 0).toFixed(2)}</span>
            ${e.status === 'posted' ? `<button onclick="reverseJournalPrompt(${e.id})" class="text-[11px] text-rose-600 hover:underline">Reverse</button>` : ''}
          </div>
        </div>
        <div class="text-[11px] text-slate-500">${escapeHtml(e.narration)}</div>
        <div class="pl-2 border-l-2 border-indigo-200 space-y-0.5 font-mono text-[11px]">
          ${(e.lines || []).map(l => `<div class="flex justify-between"><span>${escapeHtml(l.account_code)} ${escapeHtml(l.account_name)}</span><span>${l.debit_amount > 0 ? 'Dr ₹' + l.debit_amount.toFixed(2) : 'Cr ₹' + l.credit_amount.toFixed(2)}</span></div>`).join('')}
        </div>
      </div>
    `).join('') : '<div class="text-slate-400 text-center py-4">No journal entries posted yet.</div>';
  } catch (err) {
    el.innerHTML = `<div class="text-rose-500">${escapeHtml(err.message)}</div>`;
  }
}

async function reverseJournalPrompt(entryId) {
  const res = await fetch(`/api/accounting/journals/${entryId}/reverse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'User initiated reversal' })
  });
  const data = await res.json();
  if (data.success) { showToast(`Created Reversal ${data.entryNo}`, 'success'); loadJournalEntries(); }
  else showToast(data.error || 'Reversal failed', 'error');
}

async function loadCreditDebitNotes() {
  const dInp = document.getElementById('cdn-date');
  if (dInp && !dInp.value) dInp.value = getLocalDateString();
  const listEl = document.getElementById('cdn-notes-list');
  if (!listEl) return;
  const res = await fetch('/api/accounting/notes');
  const data = await res.json();
  const notes = data.notes || [];
  listEl.innerHTML = notes.length ? notes.map(n => `
    <div class="py-2 flex justify-between items-center">
      <span><strong class="font-mono">${escapeHtml(n.note_no)}</strong> (${escapeHtml(n.note_type)}) · ${escapeHtml(n.party_name)} — ${escapeHtml(n.reason)}</span>
      <span class="font-mono font-bold">₹${Number(n.total_amount || 0).toFixed(2)}</span>
    </div>
  `).join('') : '<div class="text-slate-400 py-3 text-center">No Credit/Debit notes issued yet.</div>';
}

async function handleCreateCreditDebitNote(e) {
  e.preventDefault();
  const gstTotal = parseFloat(document.getElementById('cdn-gst').value) || 0;
  const res = await fetch('/api/accounting/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      note_type: document.getElementById('cdn-type').value,
      note_date: document.getElementById('cdn-date').value,
      party_name: document.getElementById('cdn-party').value.trim(),
      taxable_amount: parseFloat(document.getElementById('cdn-taxable').value) || 0,
      cgst_amount: gstTotal / 2,
      sgst_amount: gstTotal / 2,
      reason: document.getElementById('cdn-reason').value.trim()
    })
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Issued ${data.noteNo} (${data.entryNo})`, 'success');
    document.getElementById('cdn-party').value = '';
    document.getElementById('cdn-taxable').value = '';
    document.getElementById('cdn-gst').value = '0';
    document.getElementById('cdn-reason').value = '';
    loadCreditDebitNotes();
  } else {
    showToast(data.error || 'Failed to issue note', 'error');
  }
}

async function logout() {
  try {
    const token = localStorage.getItem('niti_auth_token') || '';
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {}
    });
  } catch (_) {}
  localStorage.removeItem('niti_auth_token');
  localStorage.removeItem('niti_auth_user');
  if (typeof showToast === 'function') showToast('Signed out cleanly');
  setTimeout(() => { window.location.reload(); }, 400);
}

// =============================================================
// PHASE 4: UNIVERSAL CONNECTOR VAULT, OUTBOX & CONFLICT QUEUE
// =============================================================
let cachedUniversalConnectorState = null;

function escConnectorText(val) {
  return String(val ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

async function loadUniversalConnectorPanel() {
  try {
    const res = await fetch('/api/accounting/connectors');
    if (!res.ok) return;
    const data = await res.json();
    if (!data.success) return;
    cachedUniversalConnectorState = data;

    const badge = document.getElementById('active-accounting-badge');
    if (badge && data.activeSoftware) {
      const activeObj = (data.connectors || []).find(c => c.id === data.activeSoftware);
      const cap = activeObj?.capability;
      const isLive = Boolean(cap?.livePushSupported);
      badge.innerText = `Active: ${activeObj?.name || data.activeSoftware} (${isLive ? (cap?.badgeText || 'Live Sync') : 'Export-Only Pack'})`;
      badge.className = isLive
        ? 'px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200'
        : 'px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200';
    }

    populateConnectorConfigForm(data.activeSoftware || 'universal');
    await Promise.all([loadUniversalSyncJobs(), loadSyncConflicts()]);
  } catch (_) {}
}

function populateConnectorConfigForm(providerId) {
  const data = cachedUniversalConnectorState;
  const provSel = document.getElementById('conn-cfg-provider');
  if (provSel && providerId) provSel.value = providerId;
  if (!data) return;

  const list = data.tenantConnectors || [];
  const conn = list.find(c => c.provider_id === providerId) || data.activeConnector;
  const capDef = (data.connectors || []).find(c => c.id === providerId)?.capability;

  const capBadge = document.getElementById('conn-cfg-capability-badge');
  const isLive = Boolean(capDef?.livePushSupported);
  if (capBadge && capDef) {
    if (providerId === 'tally') {
      capBadge.innerText = 'Live Local XML Sync (:9000)';
      capBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300';
    } else if (providerId === 'universal_erp') {
      capBadge.innerText = 'Live Signed Webhook + Pack';
      capBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300';
    } else if (isLive) {
      capBadge.innerText = 'Native Live Ledger';
      capBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    } else {
      capBadge.innerText = 'Export-Only File Pack (No Live API)';
      capBadge.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
    }
  }
  const modeBanner = document.getElementById('conn-cfg-mode-banner');
  if (modeBanner) {
    if (providerId === 'tally') {
      modeBanner.className = 'p-2.5 rounded-lg border text-[11px] bg-cyan-50 dark:bg-cyan-950/30 border-cyan-200 dark:border-cyan-800 text-cyan-900 dark:text-cyan-200';
      modeBanner.innerText = 'Live Local Sync Adapter: Syncs directly with local TallyPrime / Tally.ERP 9 XML Gateway on Port 9000 (or Local Windows Agent) + supports XML/CSV file export.';
    } else if (providerId === 'universal_erp') {
      modeBanner.className = 'p-2.5 rounded-lg border text-[11px] bg-indigo-50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200';
      modeBanner.innerText = 'Live Signed Webhook Adapter: Delivers real-time HMAC-SHA256 signed JSON vouchers with outbox retry & conflict resolution + CSV/JSON exports.';
    } else if (isLive) {
      modeBanner.className = 'p-2.5 rounded-lg border text-[11px] bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200';
      modeBanner.innerText = 'Native Built-In Ledger: Real-time double-entry & GST accounting runs directly inside this workspace with zero external sync dependency.';
    } else {
      modeBanner.className = 'p-2.5 rounded-lg border text-[11px] bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200';
      modeBanner.innerText = 'Export-Only File Pack: Live cloud API push/pull is NOT enabled for this provider. Outbox jobs queue as ExportReady — use the 1-Click Download buttons above to export CSV / .IIF / XML / GSTR-1 files.';
    }
  }
  const tallyWrap = document.getElementById('conn-cfg-tally-wrap');
  if (tallyWrap) tallyWrap.classList.toggle('hidden', providerId !== 'tally');
  const webhookFields = document.getElementById('conn-cfg-webhook-fields');
  if (webhookFields) webhookFields.classList.toggle('hidden', providerId === 'universal' || providerId === 'tally');
  const dirEl = document.getElementById('conn-cfg-direction');
  if (dirEl && conn?.sync_direction) dirEl.value = conn.sync_direction;

  const whUrlEl = document.getElementById('conn-cfg-webhook-url');
  if (whUrlEl) whUrlEl.value = conn?.credentials?.webhook_url || '';

  const secHint = document.getElementById('conn-cfg-secret-hint');
  if (secHint) secHint.innerText = conn?.credentials?.webhook_secret_configured ? `(${conn.credentials.webhook_secret_masked})` : '';
  const whSecEl = document.getElementById('conn-cfg-webhook-secret');
  if (whSecEl) whSecEl.value = '';

  const tokHint = document.getElementById('conn-cfg-token-hint');
  if (tokHint) tokHint.innerText = conn?.credentials?.api_token_configured ? `(${conn.credentials.api_token_masked})` : '';
  const tokEl = document.getElementById('conn-cfg-api-token');
  if (tokEl) tokEl.value = '';

  const orgEl = document.getElementById('conn-cfg-org-id');
  if (orgEl) orgEl.value = conn?.credentials?.organization_id || '';

  const tallyEl = document.getElementById('conn-cfg-tally-url');
  if (tallyEl) tallyEl.value = conn?.credentials?.tally_url || data.tallyUrl || 'http://127.0.0.1:9000';

  const statusMsg = document.getElementById('conn-cfg-status-msg');
  if (statusMsg) {
    statusMsg.innerText = conn?.last_test_detail
      ? `Status: ${conn.status} — ${conn.last_test_detail}`
      : (capDef?.notes || 'Credentials are encrypted at rest with AES-256-GCM and masked in API responses.');
  }
}

async function saveConnectorConfig() {
  const providerId = document.getElementById('conn-cfg-provider')?.value || 'universal';
  const payload = {
    provider_id: providerId,
    sync_direction: document.getElementById('conn-cfg-direction')?.value || 'push',
    credentials: {
      webhook_url: (document.getElementById('conn-cfg-webhook-url')?.value || '').trim(),
      webhook_secret: (document.getElementById('conn-cfg-webhook-secret')?.value || '').trim(),
      api_token: (document.getElementById('conn-cfg-api-token')?.value || '').trim(),
      organization_id: (document.getElementById('conn-cfg-org-id')?.value || '').trim(),
      tally_url: (document.getElementById('conn-cfg-tally-url')?.value || '').trim()
    }
  };
  try {
    const res = await fetch('/api/accounting/connectors/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      if (typeof showToast === 'function') showToast(data.error || 'Failed to save connector config', 'error');
      return;
    }
    if (typeof showToast === 'function') showToast(`Connector ${providerId} saved & activated`, 'success');
    await loadAccountingConnectors();
    await loadUniversalConnectorPanel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(err.message || 'Network error', 'error');
  }
}

async function testActiveConnector() {
  const providerId = document.getElementById('conn-cfg-provider')?.value || null;
  try {
    const res = await fetch('/api/accounting/connectors/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider_id: providerId })
    });
    const data = await res.json();
    const statusMsg = document.getElementById('conn-cfg-status-msg');
    if (statusMsg) statusMsg.innerText = `Test (${data.status || 'checked'}): ${data.detail || ''}`;
    if (typeof showToast === 'function') showToast(data.detail || 'Connection test finished', data.success ? 'success' : 'warning');
  } catch (err) {
    if (typeof showToast === 'function') showToast(err.message || 'Connection test failed', 'error');
  }
}

async function loadUniversalSyncJobs() {
  const tbody = document.getElementById('universal-sync-jobs-tbody');
  const summaryEl = document.getElementById('universal-sync-summary');
  if (!tbody) return;
  try {
    const res = await fetch('/api/accounting/sync-jobs?limit=20');
    if (!res.ok) return;
    const data = await res.json();
    const counts = data.stats?.counts || {};
    if (summaryEl) {
      summaryEl.innerText = `${counts.Pending || 0} pending • ${counts.Synced || 0} synced • ${counts.ExportReady || 0} export-ready • ${counts.Failed || 0} failed`;
    }
    const jobs = data.jobs || [];
    if (!jobs.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="px-2 py-3 text-center text-slate-400">No outbox jobs queued yet.</td></tr>';
      return;
    }
    tbody.innerHTML = jobs.map(j => {
      const canRetry = ['Failed', 'DeadLetter', 'Conflict'].includes(j.status);
      return `<tr>
        <td class="px-2 py-1.5 font-mono">#${escConnectorText(j.id)}</td>
        <td class="px-2 py-1.5">${escConnectorText(j.provider_id)}</td>
        <td class="px-2 py-1.5">${escConnectorText(j.entity_type)} #${escConnectorText(j.entity_id)}</td>
        <td class="px-2 py-1.5 font-semibold">${escConnectorText(j.status)}</td>
        <td class="px-2 py-1.5 text-right">${canRetry ? `<button onclick="retryUniversalSyncJob(${Number(j.id)})" class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px]">Retry</button>` : '-'}</td>
      </tr>`;
    }).join('');
  } catch (_) {}
}

async function processUniversalSyncNow() {
  try {
    const res = await fetch('/api/accounting/sync-jobs/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') {
      const r = data.result || {};
      showToast(`Processed ${r.processed || 0} job(s): ${r.synced || 0} synced, ${r.exportReady || 0} export-ready, ${r.conflicts || 0} conflicts`, 'info');
    }
    await Promise.all([loadUniversalSyncJobs(), loadSyncConflicts()]);
  } catch (_) {}
}

async function retryUniversalSyncJob(jobId) {
  try {
    const res = await fetch(`/api/accounting/sync-jobs/${Number(jobId)}/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Job #${jobId} re-queued`, 'success');
    await loadUniversalSyncJobs();
  } catch (_) {}
}

async function loadSyncConflicts() {
  const listEl = document.getElementById('universal-sync-conflicts-list');
  const countEl = document.getElementById('universal-conflicts-count');
  if (!listEl) return;
  try {
    const res = await fetch('/api/accounting/conflicts?status=open');
    if (!res.ok) return;
    const data = await res.json();
    const conflicts = data.conflicts || [];
    if (countEl) countEl.innerText = `${conflicts.length} open`;
    if (!conflicts.length) {
      listEl.innerHTML = '<div class="text-slate-400">No open sync conflicts detected.</div>';
      return;
    }
    listEl.innerHTML = conflicts.map(c => `
      <div class="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="font-bold">${escConnectorText(c.entity_type)} #${escConnectorText(c.entity_id)}</span>
          <span class="text-slate-600 dark:text-slate-300"> — ${escConnectorText(c.conflict_reason || 'Conflict')}</span>
        </div>
        <div class="flex items-center gap-1">
          <button onclick="resolveSyncConflictUi(${Number(c.id)}, 'keep_local')" class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px]">Keep Local</button>
          <button onclick="resolveSyncConflictUi(${Number(c.id)}, 'accept_external')" class="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px]">Accept External</button>
          <button onclick="resolveSyncConflictUi(${Number(c.id)}, 'ignored')" class="px-2 py-0.5 rounded bg-slate-500 text-white text-[10px]">Ignore</button>
        </div>
      </div>
    `).join('');
  } catch (_) {}
}

async function resolveSyncConflictUi(conflictId, resolutionStatus) {
  try {
    const res = await fetch(`/api/accounting/conflicts/${Number(conflictId)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution_status: resolutionStatus })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Conflict #${conflictId} resolved (${resolutionStatus})`, 'success');
    await Promise.all([loadSyncConflicts(), loadUniversalSyncJobs()]);
  } catch (_) {}
}

// =============================================================
// PHASE 5: BUSINESS GOVERNANCE, CONSENT GRANTS & PLATFORM CONSOLE
// =============================================================
async function loadBusinessGovernancePanel() {
  try {
    const [quotaRes, ctxRes, grantRes] = await Promise.all([
      fetch('/api/tenant/quotas'),
      fetch('/api/tenant/modules'),
      fetch('/api/tenant/support-grants')
    ]);
    if (quotaRes.ok) {
      const q = await quotaRes.json();
      const qEl = document.getElementById('gov-quota-summary');
      if (qEl && q.usage) {
        qEl.innerText = `Plan: ${(q.subscription?.plan_code || 'growth').toUpperCase()} (${q.subscription?.status || 'active'}) • Users: ${q.usage.activeUsers}/${q.usage.seatLimit} • Branches: ${q.usage.activeBranches}/${q.usage.branchLimit}`;
      }
    }
    if (ctxRes.ok) {
      const mData = await ctxRes.json();
      const grid = document.getElementById('gov-modules-grid');
      if (grid && Array.isArray(mData.catalog)) {
        grid.innerHTML = mData.catalog.map(mod => {
          const enabled = Boolean(mData.modules?.[mod.key]);
          return `<label class="flex items-center justify-between p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 cursor-pointer">
            <span class="font-semibold text-slate-700 dark:text-slate-200">${escConnectorText(mod.name)}</span>
            <input type="checkbox" ${enabled ? 'checked' : ''} ${mod.locked ? 'disabled' : ''} onchange="toggleTenantModuleUi('${escConnectorText(mod.key)}', this.checked)" class="w-4 h-4 text-indigo-600 rounded" />
          </label>`;
        }).join('');
      }
    }
    if (grantRes.ok) {
      const gData = await grantRes.json();
      const tbody = document.getElementById('support-grants-tbody');
      const grants = gData.grants || [];
      if (tbody) {
        if (!grants.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="px-2 py-3 text-center text-slate-400">No support consent grants issued.</td></tr>';
        } else {
          tbody.innerHTML = grants.map(g => `<tr>
            <td class="px-2 py-1.5 font-mono">#${Number(g.id)}</td>
            <td class="px-2 py-1.5">${escConnectorText(g.scope)}</td>
            <td class="px-2 py-1.5">${escConnectorText(g.reason || '-')}</td>
            <td class="px-2 py-1.5 font-mono">${escConnectorText(String(g.expires_at || '').slice(0, 16))}</td>
            <td class="px-2 py-1.5 font-bold">${escConnectorText(g.effective_status)}</td>
            <td class="px-2 py-1.5 text-right">${g.effective_status === 'active' ? `<button type="button" onclick="revokeSupportGrantUi(${Number(g.id)})" class="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px]">Revoke</button>` : '-'}</td>
          </tr>`).join('');
        }
      }
    }
    if (typeof loadBillingPanel === 'function') await loadBillingPanel();
  } catch (_) {}
}

async function toggleTenantModuleUi(moduleKey, isEnabled) {
  try {
    const res = await fetch('/api/tenant/modules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module_key: moduleKey, is_enabled: Boolean(isEnabled) })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') {
      showToast(`Module ${moduleKey} ${isEnabled ? 'enabled' : 'disabled'}`, 'success');
      await refreshTenantContextUi();
    } else if (typeof showToast === 'function') {
      showToast(data.error || 'Failed to toggle module', 'error');
    }
  } catch (_) {}
}

async function issueSupportGrantUi() {
  const scope = document.getElementById('support-grant-scope')?.value || 'read_only';
  const durationMinutes = Number(document.getElementById('support-grant-minutes')?.value || 60);
  const reason = (document.getElementById('support-grant-reason')?.value || '').trim() || 'Diagnostic support review';
  try {
    const res = await fetch('/api/tenant/support-grants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, duration_minutes: durationMinutes, reason })
    });
    const data = await res.json();
    if (data.success && data.grant?.grant_token) {
      const banner = document.getElementById('support-grant-token-banner');
      if (banner) {
        banner.classList.remove('hidden');
        banner.innerText = `One-Time Support Grant Token (copy now, shown once): ${data.grant.grant_token}`;
      }
      if (typeof showToast === 'function') showToast('Support consent grant issued', 'success');
      await loadBusinessGovernancePanel();
    } else if (typeof showToast === 'function') {
      showToast(data.error || 'Failed to issue grant', 'error');
    }
  } catch (_) {}
}

async function revokeSupportGrantUi(grantId) {
  try {
    const res = await fetch(`/api/tenant/support-grants/${Number(grantId)}/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Grant #${grantId} revoked`, 'success');
    await loadBusinessGovernancePanel();
  } catch (_) {}
}

function exportWorkspaceBundleUi() {
  window.location.href = '/api/tenant/export-workspace';
}

async function loadPlatformConsole() {
  try {
    const [ovRes, tenRes, audRes, bilRes, bkpRes, optRes] = await Promise.all([
      fetch('/api/platform/overview'),
      fetch('/api/platform/tenants'),
      fetch('/api/platform/audit-logs'),
      fetch('/api/platform/billing-settings'),
      fetch('/api/platform/backups'),
      fetch('/api/auth/onboarding-options')
    ]);
    if (ovRes.ok) {
      const ov = await ovRes.json();
      const h = ov.health || {};
      const intEl = document.getElementById('plat-health-integrity');
      if (intEl) intEl.innerText = `${String(h.database?.integrity || 'unknown').toUpperCase()} (FK: ${h.database?.fkViolations ?? 0})`;
      const tenEl = document.getElementById('plat-health-tenants');
      if (tenEl) tenEl.innerText = `${h.tenants?.active ?? 0} active / ${h.tenants?.total ?? 0} total`;
      const sesEl = document.getElementById('plat-health-sessions');
      if (sesEl) sesEl.innerText = `${h.security?.activeSessions ?? 0} live / ${h.security?.lockedUsers ?? 0} locked`;
      const grEl = document.getElementById('plat-health-grants');
      if (grEl) grEl.innerText = `${h.security?.activeSupportGrants ?? 0}`;
      const smtpEl = document.getElementById('plat-smtp-readiness-badge');
      if (smtpEl) {
        const smtpReady = Boolean(h.prerequisites?.smtpConfigured);
        smtpEl.innerText = smtpReady ? 'SMTP: Configured' : 'SMTP: Not Configured (Tokens Admin-Assisted)';
      }
    }
    if (bilRes.ok) {
      const bd = await bilRes.json();
      const cfg = bd.billingConfig || {};
      const pubOn = Number(cfg.public_registration_enabled || 0) === 1;
      const pubChk = document.getElementById('plat-pub-reg-toggle');
      const pubBadge = document.getElementById('plat-pub-reg-badge');
      if (pubChk) pubChk.checked = pubOn;
      if (pubBadge) {
        pubBadge.innerText = pubOn ? 'Public Signup: Enabled' : 'Public Signup: Disabled';
        pubBadge.className = pubOn
          ? 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
          : 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';
      }
      const trialChk = document.getElementById('plat-trial-enabled');
      const trialDaysEl = document.getElementById('plat-trial-days');
      const remDaysEl = document.getElementById('plat-reminder-days');
      if (trialChk) trialChk.checked = Number(cfg.free_trial_enabled ?? 1) === 1;
      if (trialDaysEl) trialDaysEl.value = Number(cfg.default_trial_days ?? 14);
      if (remDaysEl) remDaysEl.value = Number(cfg.renewal_reminder_days ?? 5);

      const plansBody = document.getElementById('platform-plans-tbody');
      if (plansBody) {
        const plans = bd.plans || [];
        plansBody.innerHTML = plans.map(p => {
          const code = escConnectorText(p.plan_code);
          return `<tr id="plat-plan-row-${code}">
            <td class="px-3 py-2 font-mono font-bold text-indigo-600 dark:text-cyan-400 uppercase">${code}</td>
            <td class="px-3 py-2"><input id="plat-plan-name-${code}" type="text" value="${escConnectorText(p.name)}" class="w-40 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"></td>
            <td class="px-3 py-2"><input id="plat-plan-monthly-${code}" type="number" min="0" step="1" value="${Number(p.monthly_price_inr)}" class="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"></td>
            <td class="px-3 py-2"><input id="plat-plan-annual-${code}" type="number" min="0" step="1" value="${Number(p.annual_price_inr)}" class="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"></td>
            <td class="px-3 py-2"><input id="plat-plan-seats-${code}" type="number" min="1" max="9999" value="${Number(p.seat_limit)}" class="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"></td>
            <td class="px-3 py-2"><input id="plat-plan-branches-${code}" type="number" min="1" max="999" value="${Number(p.branch_limit)}" class="w-20 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"></td>
            <td class="px-3 py-2"><input id="plat-plan-trial-${code}" type="number" min="0" max="90" value="${Number(p.trial_days)}" class="w-16 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"></td>
            <td class="px-3 py-2 text-right"><button type="button" onclick="savePlatformPlanUi('${code}')" class="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold">Save</button></td>
          </tr>`;
        }).join('') || '<tr><td colspan="8" class="px-3 py-3 text-center text-slate-400">No subscription plans configured.</td></tr>';
      }
    }
    if (bkpRes.ok) {
      const bkd = await bkpRes.json();
      const sel = document.getElementById('plat-backup-select');
      if (sel) {
        const list = bkd.backups || [];
        sel.innerHTML = '<option value="">Latest verified snapshot</option>' +
          list.map(b => `<option value="${escConnectorText(b.filename)}">${escConnectorText(b.filename)} (${escConnectorText(b.sizeFormatted)})</option>`).join('');
      }
    }
    if (optRes.ok) {
      const od = await optRes.json();
      const indSel = document.getElementById('plat-ob-industry');
      if (indSel && Array.isArray(od.industries) && indSel.options.length === 0) {
        indSel.innerHTML = od.industries.map(i => `<option value="${escConnectorText(i.id)}">${escConnectorText(i.name)}</option>`).join('');
      }
    }
    if (tenRes.ok) {
      const td = await tenRes.json();
      const tbody = document.getElementById('platform-tenants-tbody');
      const rows = td.tenants || [];
      if (tbody) {
        tbody.innerHTML = rows.map(t => `<tr>
          <td class="px-3 py-2"><div class="font-bold text-slate-800 dark:text-white">${escConnectorText(t.business_name)}</div><div class="font-mono text-[10px] text-slate-400">${escConnectorText(t.slug)} (#${Number(t.id)})</div></td>
          <td class="px-3 py-2">${escConnectorText(t.accounting_mode)} / ${escConnectorText(t.accounting_software)}</td>
          <td class="px-3 py-2">${escConnectorText(t.plan_code || 'growth')} (${Number(t.active_users)}/${Number(t.seat_limit || 10)} seats, ${Number(t.active_branches)}/${Number(t.branch_limit || 5)} br)</td>
          <td class="px-3 py-2 font-bold">${escConnectorText(t.subscription_status === 'lifetime_free' ? 'lifetime_free' : t.status)}</td>
          <td class="px-3 py-2 text-[11px]">${Number(t.telemetry?.failedJobs || 0)} failed jobs, ${Number(t.telemetry?.openConflicts || 0)} conflicts</td>
          <td class="px-3 py-2 text-right space-x-1">
            <button type="button" onclick="editTenantPlanPrompt(${Number(t.id)}, '${escConnectorText(t.plan_code || 'growth')}')" class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px]">Plan</button>
            ${t.status === 'active'
              ? `<button type="button" onclick="updateTenantStatusUi(${Number(t.id)}, 'suspended')" class="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px]">Suspend</button>`
              : `<button type="button" onclick="updateTenantStatusUi(${Number(t.id)}, 'active')" class="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px]">Activate</button>`}
          </td>
        </tr>`).join('') || '<tr><td colspan="6" class="px-3 py-4 text-center text-slate-400">No active tenant workspaces found.</td></tr>';
      }
    }
    if (audRes.ok) {
      const ad = await audRes.json();
      const tbody = document.getElementById('platform-audit-tbody');
      if (tbody) {
        tbody.innerHTML = (ad.logs || []).map(l => `<tr>
          <td class="px-2.5 py-1.5">${escConnectorText(String(l.created_at || '').slice(0, 19))}</td>
          <td class="px-2.5 py-1.5">${escConnectorText(l.actor_username)}</td>
          <td class="px-2.5 py-1.5 font-bold">${escConnectorText(l.action)}</td>
          <td class="px-2.5 py-1.5">${l.target_tenant_id ? '#' + Number(l.target_tenant_id) : '-'}</td>
          <td class="px-2.5 py-1.5 truncate max-w-[260px]">${escConnectorText(l.details_json)}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="px-3 py-3 text-center text-slate-400">No platform audit entries yet.</td></tr>';
      }
    }
  } catch (_) {}
}

async function savePlatformPolicyUi(e) {
  if (e) e.preventDefault();
  try {
    const pubReg = Boolean(document.getElementById('plat-pub-reg-toggle')?.checked);
    const trialOn = Boolean(document.getElementById('plat-trial-enabled')?.checked);
    const trialDays = parseInt(document.getElementById('plat-trial-days')?.value || '14', 10);
    const remDays = parseInt(document.getElementById('plat-reminder-days')?.value || '5', 10);
    const res = await fetch('/api/platform/billing-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        free_trial_enabled: trialOn,
        default_trial_days: trialDays,
        renewal_reminder_days: remDays,
        public_registration_enabled: pubReg
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Platform registration & trial policy saved.', 'success');
      await loadPlatformConsole();
    } else {
      showToast(data.error || 'Could not update policy', 'error');
    }
  } catch (err) {
    showToast('Policy save failed: ' + err.message, 'error');
  }
}

async function savePlatformPlanUi(planCode) {
  try {
    const payload = {
      name: document.getElementById(`plat-plan-name-${planCode}`)?.value.trim(),
      monthly_price_inr: parseFloat(document.getElementById(`plat-plan-monthly-${planCode}`)?.value || '0'),
      annual_price_inr: parseFloat(document.getElementById(`plat-plan-annual-${planCode}`)?.value || '0'),
      seat_limit: parseInt(document.getElementById(`plat-plan-seats-${planCode}`)?.value || '1', 10),
      branch_limit: parseInt(document.getElementById(`plat-plan-branches-${planCode}`)?.value || '1', 10),
      trial_days: parseInt(document.getElementById(`plat-plan-trial-${planCode}`)?.value || '14', 10)
    };
    const res = await fetch(`/api/platform/plans/${encodeURIComponent(planCode)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast(`Updated ${planCode.toUpperCase()} plan pricing & limits.`, 'success');
      await loadPlatformConsole();
    } else {
      showToast(data.error || 'Failed to save plan', 'error');
    }
  } catch (err) {
    showToast('Plan update failed: ' + err.message, 'error');
  }
}

async function createControlledTenantUi(e) {
  if (e) e.preventDefault();
  const statusEl = document.getElementById('plat-ob-status');
  if (statusEl) statusEl.innerText = 'Provisioning tenant workspace...';
  try {
    const payload = {
      business_name: document.getElementById('plat-ob-biz')?.value.trim(),
      full_name: document.getElementById('plat-ob-name')?.value.trim(),
      username: document.getElementById('plat-ob-user')?.value.trim(),
      password: document.getElementById('plat-ob-pass')?.value || '',
      industry_type: document.getElementById('plat-ob-industry')?.value || 'general',
      state_name: document.getElementById('plat-ob-state')?.value.trim() || 'Assam',
      gst_regime: document.getElementById('plat-ob-gst-regime')?.value || 'regular_gst',
      gstin: document.getElementById('plat-ob-gstin')?.value.trim().toUpperCase(),
      accounting_mode: 'built_in',
      accounting_software: 'universal'
    };
    const res = await fetch('/api/platform/tenants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      if (statusEl) statusEl.innerText = data.error || 'Failed to provision tenant';
      showToast(data.error || 'Controlled provisioning failed', 'error');
      return;
    }
    document.getElementById('plat-onboard-form')?.reset();
    const stateInp = document.getElementById('plat-ob-state');
    if (stateInp) stateInp.value = 'Assam';
    if (statusEl) statusEl.innerText = `Created "${data.tenant?.business_name}" (slug: ${data.tenant?.slug}, status: ${data.tenantContext?.subscription?.status || 'trial'})`;
    showToast(`Provisioned controlled workspace ${data.tenant?.business_name}`, 'success');
    await loadPlatformConsole();
  } catch (err) {
    if (statusEl) statusEl.innerText = err.message;
  }
}

async function runPlatformRestoreDrillUi() {
  const out = document.getElementById('plat-restore-result');
  const backupFile = document.getElementById('plat-backup-select')?.value || '';
  if (out) {
    out.classList.remove('hidden');
    out.innerText = 'Running isolated SQLite integrity & balance verification...';
  }
  try {
    const res = await fetch('/api/platform/backups/verify-restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backupFile ? { backup_file: backupFile } : {})
    });
    const data = await res.json();
    if (out) {
      out.innerText = JSON.stringify({
        success: data.success,
        backupFile: data.backupFile,
        integrity: data.integrity,
        fkViolations: data.fkViolations,
        balancedJournals: data.balancedJournals,
        tenantCount: data.tenantCount,
        drilledAt: data.drilledAt
      }, null, 2);
    }
    if (data.success) showToast('Backup restore probe verified OK', 'success');
    await loadPlatformConsole();
  } catch (err) {
    if (out) out.innerText = String(err.message || err);
  }
}

async function updateTenantStatusUi(tenantId, nextStatus) {
  try {
    const res = await fetch(`/api/platform/tenants/${Number(tenantId)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus, reason: `Platform console status change -> ${nextStatus}` })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Tenant #${tenantId} updated to ${nextStatus}`, 'success');
    await loadPlatformConsole();
  } catch (_) {}
}

async function editTenantPlanPrompt(tenantId, currentPlan) {
  const nextPlan = prompt('Enter plan tier (starter | growth | enterprise):', currentPlan || 'growth');
  if (!nextPlan) return;
  try {
    const res = await fetch(`/api/platform/tenants/${Number(tenantId)}/subscription`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: nextPlan.trim().toLowerCase() })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Updated tenant #${tenantId} to ${nextPlan}`, 'success');
    await loadPlatformConsole();
  } catch (_) {}
}

async function runPlatformBackupUi() {
  try {
    const res = await fetch('/api/platform/backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') showToast(`Verified backup created: ${data.backupFile}`, 'success');
    await loadPlatformConsole();
  } catch (_) {}
}

async function inspectWithSupportGrantUi() {
  const token = (document.getElementById('plat-support-token-input')?.value || '').trim();
  const out = document.getElementById('plat-support-result');
  try {
    const res = await fetch('/api/tenant/context', {
      headers: token ? { 'X-Support-Grant-Token': token } : {}
    });
    const data = await res.json();
    if (out) {
      out.classList.remove('hidden');
      out.innerText = JSON.stringify(data, null, 2);
    }
    if (!res.ok && typeof showToast === 'function') {
      showToast(data.error || 'Support grant rejected', 'error');
    }
  } catch (err) {
    if (out) {
      out.classList.remove('hidden');
      out.innerText = String(err.message || err);
    }
  }
}

// =============================================================
// PHASE 6: COMMERCIAL SUBSCRIPTION BILLING & RESTORE DRILL UI
// =============================================================
async function loadBillingPanel() {
  try {
    const res = await fetch('/api/tenant/billing/summary');
    if (!res.ok) return;
    const data = await res.json();
    if (!data.success) return;

    const modeBadge = document.getElementById('billing-mode-badge');
    if (modeBadge) {
      modeBadge.innerText = data.livePaymentsEnabled
        ? 'Live Payment Gateway Verified'
        : 'Sandbox Mode (Live Charges Disabled)';
    }
    const sub = data.subscription || {};
    const detail = document.getElementById('billing-status-detail');
    if (detail) {
      const trialPart = sub.effective_status === 'trial' ? ` (${sub.trial_days_remaining || 0}d left in trial)` : '';
      detail.innerText = `Current: ${String(sub.plan_code || 'growth').toUpperCase()} (${sub.effective_status || 'active'})${trialPart} • ${data.usage?.activeUsers || 0}/${data.usage?.seatLimit || 10} users, ${data.usage?.activeBranches || 0}/${data.usage?.branchLimit || 5} branches`;
    }

    const plansGrid = document.getElementById('billing-plans-grid');
    if (plansGrid && Array.isArray(data.plans)) {
      plansGrid.innerHTML = data.plans.map(p => {
        const isCurr = p.plan_code === sub.plan_code;
        return `<div class="p-3 rounded-lg border ${isCurr ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950'} space-y-1.5">
          <div class="flex items-center justify-between">
            <span class="font-bold text-slate-800 dark:text-white">${escConnectorText(p.name)}</span>
            ${isCurr ? '<span class="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px]">Current</span>' : ''}
          </div>
          <div class="text-sm font-extrabold text-indigo-600 dark:text-cyan-400">₹${Number(p.monthly_price_inr)}/mo <span class="text-[10px] font-normal text-slate-400">(+18% GST)</span></div>
          <div class="text-[11px] text-slate-500">${Number(p.seat_limit)} users • ${Number(p.branch_limit)} branches</div>
          <div class="pt-1 flex gap-1.5">
            <button type="button" onclick="createBillingCheckoutUi('${escConnectorText(p.plan_code)}', 'monthly')" class="px-2 py-1 rounded bg-slate-800 dark:bg-cyan-600 text-white text-[10px] font-bold">Checkout Monthly</button>
            <button type="button" onclick="changePlanUi('${escConnectorText(p.plan_code)}')" class="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[10px]">Switch Plan</button>
          </div>
        </div>`;
      }).join('');
    }

    const invBody = document.getElementById('billing-invoices-tbody');
    if (invBody) {
      const invs = data.invoices || [];
      invBody.innerHTML = invs.length ? invs.map(i => `<tr>
        <td class="px-2 py-1.5 font-mono">${escConnectorText(i.invoice_no)}</td>
        <td class="px-2 py-1.5">${escConnectorText(i.plan_code)} (${escConnectorText(i.billing_cycle)})</td>
        <td class="px-2 py-1.5">₹${Number(i.total_amount).toFixed(2)}</td>
        <td class="px-2 py-1.5 font-bold">${escConnectorText(i.payment_status)}</td>
        <td class="px-2 py-1.5 text-right"><a href="/api/tenant/billing/invoices/${Number(i.id)}/print" target="_blank" class="text-indigo-600 underline text-[10px]">Print GST Inv</a></td>
      </tr>`).join('') : '<tr><td colspan="5" class="px-2 py-3 text-center text-slate-400">No subscription invoices yet.</td></tr>';
    }
  } catch (_) {}
}

async function createBillingCheckoutUi(planCode, billingCycle) {
  try {
    const res = await fetch('/api/tenant/billing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: planCode, billing_cycle: billingCycle })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') {
      showToast(`Sandbox checkout invoice ${data.invoice?.invoice_no} created (Order ${data.checkout?.gateway_order_id})`, 'info');
      await loadBillingPanel();
    } else if (typeof showToast === 'function') {
      showToast(data.error || 'Checkout creation failed', 'error');
    }
  } catch (_) {}
}

async function changePlanUi(planCode) {
  try {
    const res = await fetch('/api/tenant/billing/change-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: planCode })
    });
    const data = await res.json();
    if (data.success && typeof showToast === 'function') {
      showToast(`Plan switched to ${planCode}`, 'success');
      await loadBusinessGovernancePanel();
    } else if (typeof showToast === 'function') {
      showToast(data.error || 'Plan change rejected', 'error');
    }
  } catch (_) {}
}

// ==============================================================
// SIMPLE GRADE-1-FRIENDLY BUSINESS MODE & GUIDED WIZARDS
// ==============================================================
let currentUiMode = localStorage.getItem('niti_ui_mode') || 'simple';

function applyPlainEnglishLabels() {
  const isSimple = currentUiMode === 'simple';
  document.querySelectorAll('[data-simple-text][data-adv-text]').forEach(el => {
    el.innerHTML = isSimple ? el.getAttribute('data-simple-text') : el.getAttribute('data-adv-text');
  });
}

function isBuiltInAccountingWorkspace() {
  const t = currentTenantContext?.tenant;
  if (!t) return true;
  return t.accounting_mode === 'built_in' || t.accounting_software === 'universal';
}

function applyExternalAccountingUiVisibility() {
  const isBuiltIn = isBuiltInAccountingWorkspace();
  const isSimple = currentUiMode === 'simple';
  const connEnabled = currentTenantContext?.modules?.accounting_connector !== false;
  document.querySelectorAll('[data-tally-indicator="true"]').forEach(el => {
    el.classList.toggle('hidden', isBuiltIn || isSimple || !connEnabled);
  });
  const builtinCard = document.getElementById('adv-builtin-accounting-card');
  if (builtinCard) {
    builtinCard.classList.toggle('hidden', isSimple || !isBuiltIn);
  }
}

function setUiMode(mode) {
  currentUiMode = mode === 'advanced' ? 'advanced' : 'simple';
  localStorage.setItem('niti_ui_mode', currentUiMode);
  const isSimple = currentUiMode === 'simple';

  document.getElementById('simple-home-dashboard')?.classList.toggle('hidden', !isSimple);
  document.getElementById('simple-dedicated-view')?.classList.add('hidden');
  document.getElementById('advanced-home-dashboard')?.classList.toggle('hidden', isSimple);
  document.querySelectorAll('[data-advanced-only="true"]').forEach(el => {
    el.classList.toggle('hidden', isSimple);
  });

  const lbl = document.getElementById('ui-mode-label');
  const ico = document.getElementById('ui-mode-icon');
  if (lbl) lbl.innerText = isSimple ? 'Simple Mode' : 'Advanced Accounting';
  if (ico) ico.className = isSimple ? 'ph-bold ph-sparkle text-sm' : 'ph-bold ph-chart-line-up text-sm';

  applyPlainEnglishLabels();
  const stockBtn = document.getElementById('btn-simple-my-stock');
  const gstBtn = document.getElementById('btn-simple-my-gst');
  if (stockBtn && currentTenantContext?.modules?.inventory_stock === false) stockBtn.classList.add('opacity-50');
  if (gstBtn && currentTenantContext?.modules?.gst_compliance === false) gstBtn.classList.add('opacity-50');
  if (typeof applyExternalAccountingUiVisibility === 'function') applyExternalAccountingUiVisibility();
}

function toggleUiMode() {
  setUiMode(currentUiMode === 'simple' ? 'advanced' : 'simple');
}

function openSimpleStockView() {
  openSimpleSection('stock');
}

function openSimpleReports() {
  openSimpleSection('reports');
}

function openSimpleGst() {
  openSimpleSection('gst');
}

function openSimpleCustomerAction() {
  openSimpleSection('customers');
}

function closeSimpleSection() {
  document.getElementById('simple-dedicated-view')?.classList.add('hidden');
  if (currentUiMode === 'simple') {
    document.getElementById('simple-home-dashboard')?.classList.remove('hidden');
  }
  const breadcrumb = document.getElementById('top-active-tab-title');
  if (breadcrumb) breadcrumb.innerText = 'My Business';
}

async function openSimpleSection(section) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.getElementById('tab-dashboard')?.classList.remove('hidden');
  document.getElementById('simple-home-dashboard')?.classList.add('hidden');
  document.getElementById('advanced-home-dashboard')?.classList.add('hidden');
  const wrap = document.getElementById('simple-dedicated-view');
  const titleEl = document.getElementById('simple-sec-title');
  const subEl = document.getElementById('simple-sec-subtitle');
  const actionsEl = document.getElementById('simple-sec-actions');
  const bodyEl = document.getElementById('simple-sec-body');
  if (!wrap || !bodyEl) return;
  wrap.classList.remove('hidden');
  bodyEl.innerHTML = '<div class="p-8 text-center text-sm text-slate-500">Loading...</div>';
  if (actionsEl) actionsEl.innerHTML = '';

  const mainScroll = document.getElementById('main-content-scroll');
  if (mainScroll) mainScroll.scrollTop = 0;

  try {
    if (section === 'bills') {
      if (titleEl) titleEl.innerText = 'My Bills';
      if (subEl) subEl.innerText = 'Every sale bill you made. Click Print to share or save.';
      document.getElementById('top-active-tab-title').innerText = 'My Bills';
      if (actionsEl) actionsEl.innerHTML = `<button type="button" onclick="openSimpleWizard('sale')" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm">+ New Sale</button>`;
      const res = await fetch('/api/sales?limit=50&type=all');
      const rows = await res.json();
      if (!res.ok) throw new Error(rows?.error || 'Unable to load bills');
      const list = Array.isArray(rows) ? rows : (rows.sales || []);
      bodyEl.innerHTML = list.length ? `<div class="grid grid-cols-1 gap-3">${list.map(s => `
        <div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-base font-extrabold text-slate-900 dark:text-white">${escapeHtml(s.customer_name || 'Walk in Customer')}</div>
            <div class="text-xs text-slate-500 mt-0.5">Bill #${escapeHtml(s.invoice_no)} • ${escapeHtml(s.invoice_date)} • Paid by ${escapeHtml(s.payment_mode)}</div>
          </div>
          <div class="flex items-center gap-3">
            <div class="text-lg font-black text-indigo-600 dark:text-cyan-400">₹${Number(s.total_amount || 0).toFixed(2)}</div>
            <a href="/api/invoices/${Number(s.id)}/print" target="_blank" class="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white text-xs font-bold transition">Print Bill</a>
          </div>
        </div>
      `).join('')}</div>` : '<div class="bg-white dark:bg-[#131c31] p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-3"><p class="text-base font-bold">No bills made yet.</p><button type="button" onclick="openSimpleWizard(\'sale\')" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm">Make Your First Bill</button></div>';

    } else if (section === 'customers') {
      if (titleEl) titleEl.innerText = 'My Customers';
      if (subEl) subEl.innerText = 'See who owes you money and collect payments easily.';
      document.getElementById('top-active-tab-title').innerText = 'My Customers';
      if (actionsEl) actionsEl.innerHTML = `<button type="button" onclick="openSimpleWizard('customer')" class="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-sm">+ Add Customer</button>`;
      const res = await fetch('/api/khata');
      const custs = await res.json();
      if (!res.ok) throw new Error(custs?.error || 'Unable to load customers');
      const list = Array.isArray(custs) ? custs : [];
      bodyEl.innerHTML = list.length ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${list.map(c => {
        const due = Number(c.balance_due || 0);
        return `<div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-base font-extrabold text-slate-900 dark:text-white">${escapeHtml(c.name)}</div>
              <div class="text-xs text-slate-500">${escapeHtml(c.phone || 'No phone')} ${c.address ? '• ' + escapeHtml(c.address) : ''}</div>
            </div>
            <div class="text-right">
              <div class="text-[11px] font-bold ${due > 0 ? 'text-amber-600' : 'text-emerald-600'}">${due > 0 ? 'Owes You' : 'All Clear'}</div>
              <div class="text-lg font-black">${due > 0 ? '₹' + due.toFixed(2) : '₹0.00'}</div>
            </div>
          </div>
          ${due > 0 ? `<div class="flex gap-2 pt-1">
            <input id="simple-cust-pay-${Number(c.id)}" type="number" step="0.01" min="1" value="${due.toFixed(2)}" class="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold">
            <button type="button" onclick="simpleCollectCustomerPayment(${Number(c.id)})" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Record Received</button>
          </div>` : ''}
        </div>`;
      }).join('')}</div>` : '<div class="bg-white dark:bg-[#131c31] p-8 rounded-2xl text-center font-bold">No customers yet. Click + Add Customer above.</div>';

    } else if (section === 'suppliers') {
      if (titleEl) titleEl.innerText = 'My Suppliers';
      if (subEl) subEl.innerText = 'People you buy stock from and bills you need to pay.';
      document.getElementById('top-active-tab-title').innerText = 'My Suppliers';
      const [supRes, purRes] = await Promise.all([fetch('/api/supplier-khata'), fetch('/api/purchases?limit=20')]);
      const supData = await supRes.json();
      const purData = await purRes.json();
      const vendors = supData.vendors || [];
      const payable = Number(supData.summary?.total_outstanding_payable || 0);
      const purchases = Array.isArray(purData) ? purData : (purData.purchases || []);
      bodyEl.innerHTML = `
        <div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-orange-200 dark:border-orange-900/60 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-xs font-bold text-orange-700 dark:text-orange-400">Total Money You Need to Pay Suppliers</div>
            <div class="text-2xl font-black text-slate-900 dark:text-white mt-0.5">₹${payable.toFixed(2)}</div>
          </div>
          <button type="button" onclick="openSimpleWizard('expense')" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold">+ Record Expense Paid</button>
        </div>
        <form onsubmit="simpleRecordSupplierBill(event)" class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
          <div class="text-sm font-extrabold text-slate-800 dark:text-white">Record a New Supplier Bill</div>
          <div class="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input id="sim-sup-name" required placeholder="Supplier name *" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm">
            <input id="sim-sup-amount" required type="number" min="1" step="0.01" placeholder="Bill amount ₹ *" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold">
            <select id="sim-sup-mode" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm">
              <option value="Due">Will Pay Later (Credit)</option>
              <option value="Cash">Paid Cash Now</option>
              <option value="Bank">Paid Bank/UPI Now</option>
            </select>
            <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm">Save Supplier Bill</button>
          </div>
        </form>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          ${vendors.map(v => `
            <div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
              <div class="flex items-start justify-between">
                <div>
                  <div class="text-base font-extrabold">${escapeHtml(v.vendor_name)}</div>
                  <div class="text-xs text-slate-500">${Number(v.bill_count)} bill(s) • Bought ₹${Number(v.total_purchases || 0).toFixed(2)}</div>
                </div>
                <div class="text-right">
                  <div class="text-[11px] font-bold ${Number(v.balance_due) > 0 ? 'text-rose-600' : 'text-emerald-600'}">${Number(v.balance_due) > 0 ? 'To Pay' : 'Settled'}</div>
                  <div class="text-lg font-black">₹${Number(v.balance_due || 0).toFixed(2)}</div>
                </div>
              </div>
              ${Number(v.balance_due) > 0 ? `<div class="flex gap-2">
                <input id="sim-sup-pay-${escapeHtml(v.vendor_name).replace(/[^a-zA-Z0-9]/g, '_')}" type="number" step="0.01" min="1" value="${Number(v.balance_due).toFixed(2)}" class="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold">
                <button type="button" onclick="simplePaySupplier('${escapeHtml(v.vendor_name)}', 'sim-sup-pay-${escapeHtml(v.vendor_name).replace(/[^a-zA-Z0-9]/g, '_')}')" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold">Pay Now</button>
              </div>` : ''}
            </div>
          `).join('') || `<div class="col-span-2 bg-white dark:bg-[#131c31] p-6 rounded-2xl border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">No supplier bills yet (${purchases.length} total recorded).</div>`}
        </div>`;

    } else if (section === 'products') {
      if (titleEl) titleEl.innerText = 'My Products & Services';
      if (subEl) subEl.innerText = 'Manage the prices of items or services you sell.';
      document.getElementById('top-active-tab-title').innerText = 'My Products';
      const res = await fetch('/api/services?format=full');
      const itemsPayload = await res.json();
      const list = Array.isArray(itemsPayload) ? itemsPayload : (itemsPayload.items || []);
      bodyEl.innerHTML = `
        <form onsubmit="simpleAddProduct(event)" class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
          <div class="text-sm font-extrabold">Add a New Product or Service</div>
          <div class="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
            <input id="sim-prod-name" required placeholder="Item / Service Name *" class="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm">
            <input id="sim-prod-price" required type="number" min="1" step="0.01" placeholder="Selling Price ₹ *" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-bold">
            <select id="sim-prod-type" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm">
              <option value="good">Physical Product</option>
              <option value="service">Service</option>
            </select>
            <button type="submit" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm">Save Item</button>
          </div>
        </form>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">${list.map(p => `
          <div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <div class="text-sm font-extrabold">${escapeHtml(p.name)}</div>
              <div class="text-xs text-slate-500">${p.item_type === 'good' ? 'Product' : 'Service'} • Tax ${Number(p.gst_rate || 0)}%</div>
            </div>
            <div class="text-base font-black text-indigo-600 dark:text-cyan-400">₹${Number(p.default_gross_price || 0).toFixed(2)}</div>
          </div>
        `).join('') || '<div class="col-span-3 p-6 text-center text-sm text-slate-500">No items added yet.</div>'}</div>`;

    } else if (section === 'stock') {
      if (titleEl) titleEl.innerText = 'My Stock';
      if (subEl) subEl.innerText = 'See how many products you have left and quickly update counts.';
      document.getElementById('top-active-tab-title').innerText = 'My Stock';
      if (currentTenantContext?.modules?.inventory_stock === false) {
        bodyEl.innerHTML = '<div class="bg-white dark:bg-[#131c31] p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-2"><p class="text-base font-bold">Stock tracking is turned off for your business type.</p><p class="text-xs text-slate-500">Service businesses do not need physical stock counts. You can enable Inventory anytime in Settings & Plan.</p></div>';
        return;
      }
      const res = await fetch('/api/services?format=full');
      const itemsPayload = await res.json();
      const goods = (Array.isArray(itemsPayload) ? itemsPayload : (itemsPayload.items || [])).filter(i => i.item_type === 'good');
      bodyEl.innerHTML = goods.length ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${goods.map(g => {
        const qty = Number(g.stock_quantity || 0);
        const low = qty <= Number(g.min_stock_alert || 5);
        return `<div class="bg-white dark:bg-[#131c31] p-4 rounded-2xl border ${low ? 'border-amber-300 dark:border-amber-800' : 'border-slate-200 dark:border-slate-800'} flex items-center justify-between gap-3">
          <div>
            <div class="text-base font-extrabold">${escapeHtml(g.name)}</div>
            <div class="text-xs ${low ? 'text-amber-600 font-bold' : 'text-slate-500'}">${low ? 'Low Stock Alert' : 'In Stock'} • Unit: ${escapeHtml(g.unit || 'Piece')}</div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="simpleAdjustStock(${Number(g.id)}, 'OUTWARD_DAMAGE', 1)" class="w-9 h-9 rounded-xl bg-rose-100 text-rose-700 font-black text-base">-</button>
            <div class="min-w-[48px] text-center text-xl font-black">${qty}</div>
            <button type="button" onclick="simpleAdjustStock(${Number(g.id)}, 'INWARD_ADJUST', 1)" class="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 font-black text-base">+</button>
          </div>
        </div>`;
      }).join('')}</div>` : '<div class="bg-white dark:bg-[#131c31] p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center font-bold">No physical stock products yet. Add a Physical Product in My Products first.</div>';

    } else if (section === 'reports') {
      if (titleEl) titleEl.innerText = 'My Business Reports';
      if (subEl) subEl.innerText = 'Plain-English summary of your daily cash, monthly sales, and profit.';
      document.getElementById('top-active-tab-title').innerText = 'My Reports';
      if (actionsEl) actionsEl.innerHTML = `<button type="button" onclick="window.print()" class="px-4 py-2 rounded-xl bg-slate-800 text-white font-bold text-xs">Print Summary</button><button type="button" onclick="setUiMode('advanced')" class="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-xs">Accountant Statements &rarr;</button>`;
      const today = getLocalDateString();
      const [dashRes, dayRes, pnlRes] = await Promise.all([
        fetch('/api/analytics/dashboard'),
        fetch(`/api/daybook?date=${encodeURIComponent(today)}`),
        fetch('/api/accounting/profit-loss')
      ]);
      const dash = await dashRes.json();
      const day = await dayRes.json();
      const pnl = pnlRes.ok ? await pnlRes.json() : {};
      const netProfit = Number(pnl.net_profit ?? (Number(dash.monthly?.revenue || 0) - Number(day.summary?.cashOutTotal || 0)));
      const entries = [...(day.sales || []).map(s => ({ label: `Sale #${s.invoice_no} (${s.customer_name})`, amt: `+₹${Number(s.total_amount).toFixed(2)}`, cls: 'text-emerald-600' })),
        ...(day.adjustments || []).map(a => ({ label: `${a.category} (${a.notes || ''})`, amt: `${a.type === 'CASH_IN' ? '+' : '-'}₹${Number(a.amount).toFixed(2)}`, cls: a.type === 'CASH_IN' ? 'text-emerald-600' : 'text-rose-600' }))];
      bodyEl.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-emerald-200 dark:border-emerald-900/60"><div class="text-xs font-bold text-emerald-600">Money Received Today</div><div class="text-2xl font-black mt-1">₹${Number(dash.today?.moneyReceived || 0).toFixed(2)}</div></div>
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-rose-200 dark:border-rose-900/60"><div class="text-xs font-bold text-rose-600">Money Spent Today</div><div class="text-2xl font-black mt-1">₹${Number(dash.today?.moneySpent || 0).toFixed(2)}</div></div>
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-indigo-200 dark:border-indigo-900/60"><div class="text-xs font-bold text-indigo-600">Total Sales This Month</div><div class="text-2xl font-black mt-1">₹${Number(dash.monthly?.revenue || 0).toFixed(2)}</div></div>
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-violet-200 dark:border-violet-900/60"><div class="text-xs font-bold text-violet-600">Estimated Business Profit</div><div class="text-2xl font-black mt-1">₹${netProfit.toFixed(2)}</div></div>
        </div>
        <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
          <h3 class="text-sm font-extrabold">Today's Money Activity (${escapeHtml(today)})</h3>
          ${entries.length ? entries.map(e => `<div class="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 text-sm"><span>${escapeHtml(e.label)}</span><span class="font-bold ${e.cls}">${escapeHtml(e.amt)}</span></div>`).join('') : '<p class="text-xs text-slate-500 py-3">No bills or cash entries recorded today.</p>'}
        </div>`;

    } else if (section === 'gst') {
      if (titleEl) titleEl.innerText = 'My GST Summary';
      if (subEl) subEl.innerText = 'Easy monthly summary of tax collected and tax paid.';
      document.getElementById('top-active-tab-title').innerText = 'My GST';
      if (currentTenantContext?.tenant?.tax_regime === 'unregistered') {
        bodyEl.innerHTML = '<div class="bg-white dark:bg-[#131c31] p-8 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-2"><p class="text-base font-bold">Your business is set as Unregistered (No GST Filing Needed).</p><p class="text-xs text-slate-500">Bills are generated without GST tax columns.</p></div>';
        return;
      }
      if (actionsEl) actionsEl.innerHTML = `<a href="/api/accounting/export?software=cleartax_gst&type=sales" class="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs">Download Monthly Tax Sheet</a>`;
      const res = await fetch('/api/reports/gst');
      const g = await res.json();
      if (!res.ok) throw new Error(g?.error || 'Unable to load GST report');
      const outG = Number(g.gstr1?.totals?.totalGst || 0);
      const inG = Number(g.gstr3b?.eligibleItc?.total || 0);
      const netG = Number(g.gstr3b?.netLiability?.totalNetPayable || 0);
      const taxableSales = Number(g.gstr1?.totals?.taxable || 0);
      bodyEl.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-indigo-200 dark:border-indigo-900/60">
            <div class="text-xs font-bold text-indigo-600">Tax Collected on Sales</div>
            <div class="text-2xl font-black mt-1">₹${outG.toFixed(2)}</div>
            <div class="text-[11px] text-slate-500 mt-1">On sales of ₹${taxableSales.toFixed(2)} (${Number(g.gstr1?.totalInvoices || 0)} bills)</div>
          </div>
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-emerald-200 dark:border-emerald-900/60">
            <div class="text-xs font-bold text-emerald-600">Tax Already Paid on Purchases</div>
            <div class="text-2xl font-black mt-1">₹${inG.toFixed(2)}</div>
            <div class="text-[11px] text-slate-500 mt-1">From ${Number(g.gstr3b?.eligibleItc?.billCount || 0)} supplier bills</div>
          </div>
          <div class="bg-white dark:bg-[#131c31] p-5 rounded-2xl border border-amber-200 dark:border-amber-900/60">
            <div class="text-xs font-bold text-amber-700">Estimated Net Tax to Pay</div>
            <div class="text-2xl font-black mt-1">₹${netG.toFixed(2)}</div>
            <div class="text-[11px] text-slate-500 mt-1">Tax collected minus purchase tax credit</div>
          </div>
        </div>`;
    }
  } catch (err) {
    bodyEl.innerHTML = `<div class="bg-rose-50 dark:bg-rose-950/30 p-6 rounded-2xl border border-rose-200 text-rose-700 text-sm font-bold">${escapeHtml(err.message)}</div>`;
  }
}

async function simpleCollectCustomerPayment(customerId) {
  const inp = document.getElementById(`simple-cust-pay-${customerId}`);
  const amt = parseFloat(inp?.value || '0');
  if (!(amt > 0)) return;
  const res = await fetch('/api/khata/payment', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customer_id: customerId, amount: amt, payment_mode: 'Cash', notes: 'Collected in Simple Mode' })
  });
  const data = await res.json();
  if (res.ok && data.success) {
    showToast('Customer payment recorded!', 'success');
    await loadDashboardAnalytics();
    await openSimpleSection('customers');
  } else showToast(data.error || 'Could not save payment', 'error');
}

async function simpleRecordSupplierBill(e) {
  e.preventDefault();
  const vendor_name = document.getElementById('sim-sup-name')?.value.trim();
  const amt = parseFloat(document.getElementById('sim-sup-amount')?.value || '0');
  const payment_mode = document.getElementById('sim-sup-mode')?.value || 'Due';
  const res = await fetch('/api/purchases', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bill_no: `SUP-${Date.now().toString().slice(-6)}`,
      vendor_name,
      bill_date: getLocalDateString(),
      category: 'Purchase Goods',
      payment_mode,
      taxable_amount: amt,
      gst_rate: 0
    })
  });
  const data = await res.json();
  if (res.ok && data.success) {
    showToast('Supplier bill saved!', 'success');
    await loadDashboardAnalytics();
    await openSimpleSection('suppliers');
  } else showToast(data.error || 'Could not save supplier bill', 'error');
}

async function simplePaySupplier(vendorName, inputId) {
  const amt = parseFloat(document.getElementById(inputId)?.value || '0');
  if (!(amt > 0)) return;
  const res = await fetch('/api/supplier-khata/payment', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vendor_name: vendorName, amount: amt, payment_mode: 'Cash', notes: 'Paid via Simple Mode' })
  });
  const data = await res.json();
  if (res.ok && data.success) {
    showToast('Supplier payment recorded!', 'success');
    await loadDashboardAnalytics();
    await openSimpleSection('suppliers');
  } else showToast(data.error || 'Could not pay supplier', 'error');
}

async function simpleAddProduct(e) {
  e.preventDefault();
  const name = document.getElementById('sim-prod-name')?.value.trim();
  const default_gross_price = parseFloat(document.getElementById('sim-prod-price')?.value || '0');
  const item_type = document.getElementById('sim-prod-type')?.value || 'good';
  const res = await fetch('/api/services', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, default_gross_price, item_type, gst_rate: 0, stock_quantity: item_type === 'good' ? 1 : 0 })
  });
  const data = await res.json();
  if (res.ok && data.success) {
    showToast('Product / service saved!', 'success');
    await loadServices();
    await openSimpleSection('products');
  } else showToast(data.error || 'Could not save item', 'error');
}

async function simpleAdjustStock(serviceId, movementType, qty) {
  const res = await fetch('/api/items/stock-adjust', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ service_id: serviceId, movement_type: movementType, quantity: qty, notes: 'Quick stock count in Simple Mode' })
  });
  const data = await res.json();
  if (res.ok && data.success) {
    showToast('Stock count updated!', 'success');
    await openSimpleSection('stock');
  } else showToast(data.error || 'Stock update failed', 'error');
}

function openSimpleHelpModal() {
  document.getElementById('simple-help-modal')?.classList.remove('hidden');
}

const simpleWizState = {
  type: 'sale',
  step: 1,
  maxSteps: 5,
  data: {}
};

async function openSimpleWizard(type) {
  simpleWizState.type = type;
  simpleWizState.step = 1;
  simpleWizState.data = {
    customer_name: 'Walk in Customer',
    item_name: '',
    quantity: 1,
    rate: '',
    gst_rate: currentTenantContext?.tenant?.tax_regime === 'unregistered' ? 0 : 18,
    payment_mode: 'Cash',
    expense_title: '',
    amount: '',
    phone: '',
    address: ''
  };
  if (type === 'sale') simpleWizState.maxSteps = 5;
  else if (type === 'expense') simpleWizState.maxSteps = 4;
  else if (type === 'customer') simpleWizState.maxSteps = 4;
  else simpleWizState.maxSteps = 3;

  document.getElementById('simple-wiz-error')?.classList.add('hidden');
  document.getElementById('simple-wizard-modal')?.classList.remove('hidden');
  renderSimpleWizardStep();
}

function closeSimpleWizard() {
  document.getElementById('simple-wizard-modal')?.classList.add('hidden');
}

function captureSimpleWizardInputs() {
  const getVal = id => document.getElementById(id)?.value;
  if (getVal('wiz-cust-name') !== undefined) simpleWizState.data.customer_name = getVal('wiz-cust-name');
  if (getVal('wiz-item-name') !== undefined) simpleWizState.data.item_name = getVal('wiz-item-name');
  if (getVal('wiz-qty') !== undefined) simpleWizState.data.quantity = Math.max(1, parseFloat(getVal('wiz-qty')) || 1);
  if (getVal('wiz-rate') !== undefined) simpleWizState.data.rate = parseFloat(getVal('wiz-rate')) || '';
  if (getVal('wiz-pay-mode') !== undefined) simpleWizState.data.payment_mode = getVal('wiz-pay-mode');
  if (getVal('wiz-gst-rate') !== undefined) simpleWizState.data.gst_rate = parseFloat(getVal('wiz-gst-rate')) || 0;
  if (getVal('wiz-exp-title') !== undefined) simpleWizState.data.expense_title = getVal('wiz-exp-title');
  if (getVal('wiz-amount') !== undefined) simpleWizState.data.amount = parseFloat(getVal('wiz-amount')) || '';
  if (getVal('wiz-phone') !== undefined) simpleWizState.data.phone = getVal('wiz-phone');
  if (getVal('wiz-address') !== undefined) simpleWizState.data.address = getVal('wiz-address');
}

function renderSimpleWizardStep() {
  const { type, step, maxSteps, data } = simpleWizState;
  const titles = { sale: 'New Sale', expense: 'Add Money Spent', customer: 'Add New Customer', money_in: 'Add Money Received' };
  document.getElementById('simple-wiz-title').innerText = titles[type] || 'Business Task';
  document.getElementById('simple-wiz-step-text').innerText = `Step ${step} of ${maxSteps}`;

  document.getElementById('btn-wiz-back')?.classList.toggle('hidden', step <= 1);
  document.getElementById('btn-wiz-next')?.classList.toggle('hidden', step >= maxSteps);
  document.getElementById('btn-wiz-save')?.classList.toggle('hidden', step < maxSteps);

  const body = document.getElementById('simple-wiz-body');
  if (!body) return;

  if (type === 'sale') {
    if (step === 1) {
      const custs = (window._cachedCustomers || []).map(c => `<option value="${escapeHtml(c.name)}" ${data.customer_name === c.name ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
      body.innerHTML = `<label class="block text-base font-extrabold">Step 1: Choose a customer</label>
        <p class="text-xs text-slate-500">Pick who is buying from you, or leave "Walk in Customer".</p>
        <input id="wiz-cust-name" list="wiz-cust-list" value="${escapeHtml(data.customer_name)}" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">
        <datalist id="wiz-cust-list"><option value="Walk in Customer">${custs}</datalist>`;
    } else if (step === 2) {
      const svcs = (window._cachedServices || []).map(s => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)} (₹${s.default_gross_price})</option>`).join('');
      body.innerHTML = `<label class="block text-base font-extrabold">Step 2: Add the product or service</label>
        <p class="text-xs text-slate-500">Type or pick what you are selling and how many.</p>
        <input id="wiz-item-name" list="wiz-svc-list" value="${escapeHtml(data.item_name)}" placeholder="e.g., Consultation or Store Item" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">
        <datalist id="wiz-svc-list">${svcs}</datalist>
        <label class="block text-xs font-bold mt-2">Quantity (How many?)</label>
        <input id="wiz-qty" type="number" min="1" value="${data.quantity || 1}" class="w-32 px-4 py-2.5 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">`;
    } else if (step === 3) {
      const matched = (window._cachedServices || []).find(s => s.name === data.item_name);
      const val = data.rate !== '' ? data.rate : (matched ? matched.default_gross_price : '');
      body.innerHTML = `<label class="block text-base font-extrabold">Step 3: Enter the amount (₹ per item)</label>
        <p class="text-xs text-slate-500">Enter the price and how the customer paid.</p>
        <input id="wiz-rate" type="number" min="0" step="0.01" value="${val}" placeholder="Amount in ₹" class="w-full px-4 py-3 text-lg rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-extrabold">
        <label class="block text-xs font-bold mt-3">How did the customer pay?</label>
        <select id="wiz-pay-mode" class="w-full px-4 py-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">
          <option value="Cash" ${data.payment_mode === 'Cash' ? 'selected' : ''}>Cash</option>
          <option value="UPI" ${data.payment_mode === 'UPI' ? 'selected' : ''}>UPI / GPay / PhonePe</option>
          <option value="Bank" ${data.payment_mode === 'Bank' ? 'selected' : ''}>Bank Transfer / Card</option>
          <option value="Due" ${data.payment_mode === 'Due' ? 'selected' : ''}>Customer Will Pay Later</option>
        </select>`;
    } else if (step === 4) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 4: Check the tax (GST)</label>
        <p class="text-xs text-slate-500">Choose 0% if your business does not charge GST.</p>
        <select id="wiz-gst-rate" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">
          <option value="0" ${Number(data.gst_rate) === 0 ? 'selected' : ''}>0% — No Tax</option>
          <option value="5" ${Number(data.gst_rate) === 5 ? 'selected' : ''}>5% GST</option>
          <option value="12" ${Number(data.gst_rate) === 12 ? 'selected' : ''}>12% GST</option>
          <option value="18" ${Number(data.gst_rate) === 18 ? 'selected' : ''}>18% GST</option>
          <option value="28" ${Number(data.gst_rate) === 28 ? 'selected' : ''}>28% GST</option>
        </select>`;
    } else {
      const total = (Number(data.quantity || 1) * Number(data.rate || 0)).toFixed(2);
      body.innerHTML = `<div class="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
        <div class="text-base font-extrabold text-emerald-800 dark:text-emerald-300">Step 5: Confirm &amp; Save Bill</div>
        <div class="text-sm"><strong>Customer:</strong> ${escapeHtml(data.customer_name)}</div>
        <div class="text-sm"><strong>Item / Service:</strong> ${escapeHtml(data.item_name)} × ${data.quantity}</div>
        <div class="text-sm"><strong>Payment:</strong> ${escapeHtml(data.payment_mode)}</div>
        <div class="text-sm"><strong>Tax Rate:</strong> ${data.gst_rate}%</div>
        <div class="text-xl font-black pt-2">Total Bill: ₹${total}</div>
      </div>`;
    }
  } else if (type === 'expense') {
    if (step === 1) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 1: What did you buy or pay for?</label>
        <p class="text-xs text-slate-500">Pick a quick option or type your own reason.</p>
        <div class="flex flex-wrap gap-2">${['Shop Rent', 'Electricity Bill', 'Supplies', 'Transport', 'Staff Pay', 'Tea & Snacks'].map(x => `<button type="button" onclick="document.getElementById('wiz-exp-title').value='${x}'" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold">${x}</button>`).join('')}</div>
        <input id="wiz-exp-title" value="${escapeHtml(data.expense_title)}" placeholder="e.g., Shop Rent" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">`;
    } else if (step === 2) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 2: How much did you pay?</label>
        <input id="wiz-amount" type="number" min="1" step="0.01" value="${data.amount}" placeholder="Enter ₹ amount" class="w-full px-4 py-3 text-xl rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-extrabold">`;
    } else if (step === 3) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 3: Choose payment method</label>
        <select id="wiz-pay-mode" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">
          <option value="Cash" ${data.payment_mode === 'Cash' ? 'selected' : ''}>Cash</option>
          <option value="UPI" ${data.payment_mode === 'UPI' ? 'selected' : ''}>UPI / Online</option>
          <option value="Bank" ${data.payment_mode === 'Bank' ? 'selected' : ''}>Bank Account</option>
        </select>`;
    } else {
      body.innerHTML = `<div class="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-2">
        <div class="text-base font-extrabold text-rose-800 dark:text-rose-300">Step 4: Confirm &amp; Save Expense</div>
        <div><strong>Paid For:</strong> ${escapeHtml(data.expense_title)}</div>
        <div><strong>Paid By:</strong> ${escapeHtml(data.payment_mode)}</div>
        <div class="text-xl font-black pt-1">Amount Spent: ₹${Number(data.amount || 0).toFixed(2)}</div>
      </div>`;
    }
  } else if (type === 'customer') {
    if (step === 1) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 1: Customer name</label>
        <p class="text-xs text-slate-500">Write your customer's full name.</p>
        <input id="wiz-cust-name" value="${escapeHtml(data.customer_name === 'Walk in Customer' ? '' : data.customer_name)}" placeholder="e.g., Ramesh Kumar" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">`;
    } else if (step === 2) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 2: Phone number (Optional)</label>
        <input id="wiz-phone" type="tel" value="${escapeHtml(data.phone)}" placeholder="10-digit mobile number" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">`;
    } else if (step === 3) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 3: Address (Optional)</label>
        <input id="wiz-address" value="${escapeHtml(data.address)}" placeholder="Shop/house area or city" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">`;
    } else {
      body.innerHTML = `<div class="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 space-y-2">
        <div class="text-base font-extrabold text-sky-800 dark:text-sky-300">Step 4: Confirm &amp; Save Customer</div>
        <div><strong>Name:</strong> ${escapeHtml(data.customer_name)}</div>
        <div><strong>Phone:</strong> ${escapeHtml(data.phone || 'Not entered')}</div>
        <div><strong>Address:</strong> ${escapeHtml(data.address || 'Not entered')}</div>
      </div>`;
    }
  } else {
    // money_in
    if (step === 1) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 1: What did you receive money for?</label>
        <input id="wiz-exp-title" value="${escapeHtml(data.expense_title)}" placeholder="e.g., Customer Payment or Cash Deposit" class="w-full px-4 py-3 text-base rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-bold">`;
    } else if (step === 2) {
      body.innerHTML = `<label class="block text-base font-extrabold">Step 2: How much did you receive?</label>
        <input id="wiz-amount" type="number" min="1" step="0.01" value="${data.amount}" placeholder="Enter ₹ amount" class="w-full px-4 py-3 text-xl rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-extrabold">`;
    } else {
      body.innerHTML = `<div class="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
        <div class="text-base font-extrabold text-emerald-800 dark:text-emerald-300">Step 3: Confirm &amp; Save Money Received</div>
        <div><strong>Reason:</strong> ${escapeHtml(data.expense_title || 'Money Received')}</div>
        <div class="text-xl font-black pt-1">Amount Received: ₹${Number(data.amount || 0).toFixed(2)}</div>
      </div>`;
    }
  }
}

function simpleWizardPrev() {
  captureSimpleWizardInputs();
  if (simpleWizState.step > 1) {
    simpleWizState.step--;
    renderSimpleWizardStep();
  }
}

function simpleWizardNext() {
  captureSimpleWizardInputs();
  const errEl = document.getElementById('simple-wiz-error');
  errEl?.classList.add('hidden');
  const { type, step, data } = simpleWizState;
  if (type === 'sale' && step === 2 && !String(data.item_name || '').trim()) {
    errEl.innerText = 'Please enter or select a product or service.'; errEl.classList.remove('hidden'); return;
  }
  if (type === 'sale' && step === 3 && !(Number(data.rate) > 0)) {
    errEl.innerText = 'Please enter a valid price greater than 0.'; errEl.classList.remove('hidden'); return;
  }
  if ((type === 'expense' || type === 'money_in') && step === 1 && !String(data.expense_title || '').trim()) {
    errEl.innerText = 'Please write what this money was for.'; errEl.classList.remove('hidden'); return;
  }
  if ((type === 'expense' || type === 'money_in') && step === 2 && !(Number(data.amount) > 0)) {
    errEl.innerText = 'Please enter a valid amount greater than 0.'; errEl.classList.remove('hidden'); return;
  }
  if (type === 'customer' && step === 1 && !String(data.customer_name || '').trim()) {
    errEl.innerText = 'Please write the customer name.'; errEl.classList.remove('hidden'); return;
  }
  if (simpleWizState.step < simpleWizState.maxSteps) {
    simpleWizState.step++;
    renderSimpleWizardStep();
  }
}

async function submitSimpleWizard() {
  captureSimpleWizardInputs();
  const errEl = document.getElementById('simple-wiz-error');
  errEl?.classList.add('hidden');
  const { type, data } = simpleWizState;
  try {
    let res, json;
    if (type === 'sale') {
      res = await fetch('/api/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: data.customer_name || 'Walk in Customer',
          payment_mode: data.payment_mode || 'Cash',
          pricing_type: 'inclusive',
          items: [{ service_name: data.item_name, quantity: Number(data.quantity || 1), gross_rate: Number(data.rate || 0), gst_rate: Number(data.gst_rate || 0) }]
        })
      });
      json = await res.json();
    } else if (type === 'expense' || type === 'money_in') {
      res = await fetch('/api/daybook/adjustments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adjustment_date: getLocalDateString(),
          type: type === 'expense' ? 'CASH_OUT' : 'CASH_IN',
          category: data.expense_title || (type === 'expense' ? 'Expense' : 'Income'),
          amount: Number(data.amount || 0),
          notes: `Via Simple Mode (${data.payment_mode || 'Cash'})`
        })
      });
      json = await res.json();
    } else if (type === 'customer') {
      res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: data.customer_name, phone: data.phone || '', address: data.address || '' })
      });
      json = await res.json();
    }
    if (!res.ok || !json.success) {
      if (errEl) { errEl.innerText = json?.error || 'Could not save entry'; errEl.classList.remove('hidden'); }
      return;
    }
    closeSimpleWizard();
    if (typeof showToast === 'function') showToast('Saved cleanly!', 'success');
    await loadDashboardAnalytics();
    if (type === 'sale') await loadSalesList();
    if (type === 'customer') await loadCustomersDatalist();
  } catch (err) {
    if (errEl) { errEl.innerText = err.message; errEl.classList.remove('hidden'); }
  }
}
