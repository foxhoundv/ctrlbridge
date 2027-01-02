const AUTH = {
  token: localStorage.getItem('auth_token') || '',
  user: null,
  needsSetup: false,
  demoAvailable: false,
  setupFormVisible: false,
  demoMode: localStorage.getItem('auth_demo_mode') === '1',
  busy: false,
  vantaEffect: null,
  exitTransitionInProgress: false,
};

const DEFAULT_WING_TARGET = {
  ip: '192.168.1.100',
  port: 2223,
};

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('auth_user') || 'null');
  } catch (_err) {
    return null;
  }
}

AUTH.user = parseStoredUser();

function authHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (AUTH.token) {
    headers.Authorization = `Bearer ${AUTH.token}`;
  }
  return headers;
}

async function authFetch(url, options = {}) {
  const headers = authHeaders(options.headers || {});
  return fetch(url, { ...options, headers });
}

function setAuthBusy(busy) {
  AUTH.busy = busy;
  const submit = document.getElementById('authSubmit');
  if (submit) submit.disabled = busy;
  const demoBtn = document.getElementById('authDemoBtn');
  const createBtn = document.getElementById('authCreateAdminBtn');
  const backBtn = document.getElementById('authBackBtn');
  if (demoBtn) demoBtn.disabled = busy;
  if (createBtn) createBtn.disabled = busy;
  if (backBtn) backBtn.disabled = busy;
}

function setAuthError(message = '') {
  const errorEl = document.getElementById('authError');
  if (errorEl) errorEl.textContent = message;
}

function focusAuthPrimaryField() {
  let targetId = 'authUsername';
  if (AUTH.needsSetup && !AUTH.setupFormVisible) {
    targetId = AUTH.demoAvailable ? 'authDemoBtn' : 'authCreateAdminBtn';
  } else if (AUTH.needsSetup) {
    targetId = 'authFirstName';
  }
  requestAnimationFrame(() => {
    document.getElementById(targetId)?.focus();
  });
}

function setAuthMode(needsSetup, demoAvailable = false) {
  AUTH.needsSetup = !!needsSetup;
  AUTH.demoAvailable = !!(AUTH.needsSetup && demoAvailable);
  if (!AUTH.needsSetup) AUTH.setupFormVisible = false;
  const shell = document.getElementById('authShell');
  const nameRow = document.getElementById('authNameRow');
  const usernameField = document.getElementById('authUsernameField');
  const passwordField = document.getElementById('authPasswordField');
  const eyebrow = document.getElementById('authEyebrow');
  const title = document.getElementById('authTitle');
  const description = document.getElementById('authDescription');
  const note = document.getElementById('authNote');
  const submit = document.getElementById('authSubmit');
  const choiceActions = document.getElementById('authChoiceActions');
  const demoBtn = document.getElementById('authDemoBtn');
  const createBtn = document.getElementById('authCreateAdminBtn');
  const backBtn = document.getElementById('authBackBtn');
  const confirmWrap = document.getElementById('authConfirmWrap');
  const password = document.getElementById('authPassword');

  if (shell) shell.classList.toggle('setup-mode', AUTH.needsSetup);

  if (AUTH.needsSetup && !AUTH.setupFormVisible) {
    if (nameRow) nameRow.style.display = 'none';
    if (usernameField) usernameField.style.display = 'none';
    if (passwordField) passwordField.style.display = 'none';
    if (confirmWrap) confirmWrap.style.display = 'none';
    if (eyebrow) eyebrow.textContent = 'First Run';
    if (title) title.textContent = 'Choose how to start';
    if (description) description.textContent = 'Use Demo to explore the app and connect to a Wing, or create the first admin to enable full user management.';
    if (note) note.textContent = 'Demo is temporary and disappears once the first admin account is created.';
    if (submit) submit.style.display = 'none';
    if (choiceActions) choiceActions.style.display = 'grid';
    if (demoBtn) demoBtn.style.display = AUTH.demoAvailable ? 'inline-flex' : 'none';
    if (createBtn) createBtn.style.display = 'inline-flex';
    if (backBtn) backBtn.style.display = 'none';
    setAuthError('');
  } else if (AUTH.needsSetup) {
    if (nameRow) nameRow.style.display = 'grid';
    if (usernameField) usernameField.style.display = 'flex';
    if (passwordField) passwordField.style.display = 'flex';
    if (eyebrow) eyebrow.textContent = 'Initial Admin Setup';
    if (title) title.textContent = 'Create the first admin';
    if (description) description.textContent = 'This first account becomes the administrator and permanently replaces demo mode with normal sign in.';
    if (note) note.textContent = 'Choose a strong password. Demo access will be removed after admin setup.';
    if (submit) {
      submit.textContent = 'Create Admin';
      submit.style.display = 'block';
    }
    if (choiceActions) choiceActions.style.display = 'none';
    if (backBtn) backBtn.style.display = AUTH.demoAvailable ? 'block' : 'none';
    if (confirmWrap) confirmWrap.style.display = 'flex';
    if (password) password.autocomplete = 'new-password';
  } else {
    if (nameRow) nameRow.style.display = 'none';
    if (usernameField) usernameField.style.display = 'flex';
    if (passwordField) passwordField.style.display = 'flex';
    if (eyebrow) eyebrow.textContent = 'Secure Console Access';
    if (title) title.textContent = 'Sign in';
    if (description) description.textContent = 'Use your account to access the mixer and user-specific settings.';
    if (note) note.textContent = 'Your session expires automatically after 4 hours.';
    if (submit) {
      submit.textContent = 'Sign in';
      submit.style.display = 'block';
    }
    if (choiceActions) choiceActions.style.display = 'none';
    if (backBtn) backBtn.style.display = 'none';
    if (confirmWrap) confirmWrap.style.display = 'none';
    if (password) password.autocomplete = 'current-password';
  }

  updateAuthPasswordIndicators();
}

function storeAuthSession(token, user, options = {}) {
  AUTH.token = token;
  AUTH.user = user;
  AUTH.demoMode = !!options.demoMode;
  localStorage.setItem('auth_token', token);
  localStorage.setItem('auth_user', JSON.stringify(user));
  localStorage.setItem('auth_demo_mode', AUTH.demoMode ? '1' : '0');
  state.authToken = token;
  state.currentUser = user;
  if (user?.role === 'admin' && typeof checkForUpdates === 'function') {
    checkForUpdates();
  }
}

function clearAuthSession() {
  AUTH.token = '';
  AUTH.user = null;
  AUTH.demoMode = false;
  localStorage.removeItem('auth_token');
  localStorage.removeItem('auth_user');
  localStorage.removeItem('auth_demo_mode');
  state.authToken = '';
  state.currentUser = null;
}

function showSetupChoice() {
  AUTH.setupFormVisible = false;
  setAuthMode(true, AUTH.demoAvailable);
  focusAuthPrimaryField();
}

function showCreateAdminForm() {
  AUTH.setupFormVisible = true;
  setAuthMode(true, AUTH.demoAvailable);
  focusAuthPrimaryField();
}

function releaseAuthBootGate() {
  document.getElementById('bootGuardStyle')?.remove();
  document.body?.classList.remove('auth-booting');
}

function resetPostLoginLanding() {
  // Every new login starts from Home + Channels 1-40.
  const navCh = document.getElementById('nav-ch');
  if (typeof selectLayer === 'function') {
    selectLayer('ch', navCh);
    if (typeof selectChannel === 'function') {
      selectChannel(0, 'ch');
    }
    return;
  }
  if (typeof setView === 'function') {
    setView('home');
  }
}

function toggleAuthShell(show) {
  const shell = document.getElementById('authShell');
  if (!shell) return;

  shell.classList.remove('auth-pending');
  document.body?.classList.toggle('auth-active', !!show);

  if (show) {
    shell.classList.remove('auth-exiting', 'auth-exit-card', 'auth-exit-bg');
    AUTH.exitTransitionInProgress = false;
  }

  shell.classList.toggle('hidden', !show);
  shell.setAttribute('aria-hidden', String(!show));

  if (show) {
    ensureAuthBackgroundEffect();
  } else {
    destroyAuthBackgroundEffect();
  }
}

async function runAuthExitTransition() {
  const shell = document.getElementById('authShell');
  if (!shell || AUTH.exitTransitionInProgress) {
    toggleAuthShell(false);
    return;
  }

  AUTH.exitTransitionInProgress = true;
  shell.classList.add('auth-exiting', 'auth-exit-card');
  await wait(140);
  shell.classList.add('auth-exit-bg');
  await wait(180);
  toggleAuthShell(false);
}

function ensureAuthBackgroundEffect() {
  const background = document.getElementById('authVantaBg');
  if (!background) return;
  if (AUTH.vantaEffect) {
    AUTH.vantaEffect.resize?.();
    return;
  }
  if (!window.THREE || !window.VANTA || typeof window.VANTA.CELLS !== 'function') {
    return;
  }

  try {
    AUTH.vantaEffect = window.VANTA.CELLS({
      el: background,
      mouseControls: true,
      touchControls: true,
      gyroControls: false,
      minHeight: 200,
      minWidth: 200,
      scale: 1,
      scaleMobile: 1,
      color1: 0x6e3402,
      color2: 0xac7d00,
      size: 1.5,
      speed: 1,
    });
  } catch (_err) {
    AUTH.vantaEffect = null;
  }
}

function destroyAuthBackgroundEffect() {
  if (!AUTH.vantaEffect) return;
  AUTH.vantaEffect.destroy();
  AUTH.vantaEffect = null;
}

function updateUserPill() {
  const pill = document.getElementById('userPill');
  const name = document.getElementById('userPillName');
  const role = document.getElementById('userPillRole');
  const usersNavBtn = document.getElementById('nav-users');
  if (!pill || !name || !role) return;

  if (!AUTH.user) {
    pill.hidden = true;
    if (usersNavBtn) usersNavBtn.style.display = 'none';
    if (typeof window.refreshCustomSidebarSection === 'function') {
      window.refreshCustomSidebarSection();
    }
    return;
  }

  pill.hidden = false;
  name.textContent = AUTH.user.display_name || AUTH.user.username;
  role.textContent = AUTH.user.role.replace(/_/g, ' ');
  if (usersNavBtn) {
    usersNavBtn.style.display = String(AUTH.user.role || '').toLowerCase() === 'admin' ? 'inline-flex' : 'none';
  }
  if (typeof window.refreshCustomSidebarSection === 'function') {
    window.refreshCustomSidebarSection();
  }
  if (typeof window.loadUserCustomLayouts === 'function') {
    window.loadUserCustomLayouts();
  }
}

function setFieldIcon(iconEl, stateName) {
  if (!iconEl) return;
  iconEl.className = 'mdi auth-field-icon';
  if (!stateName) return;
  iconEl.classList.add('visible');
  if (stateName === 'valid') {
    iconEl.classList.add('valid', 'mdi-check-circle');
  } else if (stateName === 'invalid') {
    iconEl.classList.add('invalid', 'mdi-close-circle');
  }
}

function updateAuthPasswordIndicators() {
  const password = document.getElementById('authPassword')?.value || '';
  const confirm = document.getElementById('authPasswordConfirm')?.value || '';
  const passwordIcon = document.getElementById('authPasswordIcon');
  const confirmIcon = document.getElementById('authPasswordConfirmIcon');

  if (!AUTH.needsSetup) {
    setFieldIcon(passwordIcon, '');
    setFieldIcon(confirmIcon, '');
    return;
  }

  setFieldIcon(passwordIcon, password ? 'valid' : '');
  if (!confirm) {
    setFieldIcon(confirmIcon, '');
    return;
  }
  setFieldIcon(confirmIcon, password === confirm ? 'valid' : 'invalid');
}

function showFirstRunGuide(guide) {
  if (!guide || typeof guide !== 'object') return;

  const guest = guide.guest || {};
  const guestUser = guest.username || 'guest';
  const guestPass = guest.password || '(already exists - password unchanged)';
  const message = guide.message || 'First-run setup complete.';

  const body = [
    message,
    '',
    `Guest login: ${guestUser} / ${guestPass}`,
    'Recommendation: change the admin password immediately.',
  ].join('\n');

  if (typeof addNotification === 'function') {
    addNotification('info', 'First-run guide', body);
  }

  window.alert(body);
}

async function loadAuthVersion() {
  const versionEl = document.getElementById('authVersion');
  if (!versionEl) return;
  try {
    const resp = await fetch('/api/system/version?t=' + Date.now(), { cache: 'no-store' });
    if (!resp.ok) return;
    const data = await resp.json();
    versionEl.textContent = `Version ${data.version || '2027.01.01g'}`;
  } catch (_err) {
    // Keep fallback text when backend version endpoint is unavailable.
  }
}

async function restoreSession() {
  if (!AUTH.token) return false;
  try {
    const resp = await authFetch('/api/auth/me', { cache: 'no-store' });
    if (!resp.ok) {
      clearAuthSession();
      return false;
    }
    const data = await resp.json();
    AUTH.user = data.user;
    AUTH.demoMode = AUTH.needsSetup && data.user?.role === 'guest';
    localStorage.setItem('auth_demo_mode', AUTH.demoMode ? '1' : '0');
    state.authToken = AUTH.token;
    state.currentUser = AUTH.user;
    if (AUTH.user?.role === 'admin' && typeof checkForUpdates === 'function') {
      checkForUpdates();
    }
    updateUserPill();
    if (typeof window.reconnectAuthenticatedWebSocket === 'function') {
      window.reconnectAuthenticatedWebSocket();
    }
    releaseAuthBootGate();
    toggleAuthShell(false);
    return true;
  } catch (_err) {
    clearAuthSession();
    return false;
  }
}

async function refreshAuthState() {
  const shell = document.getElementById('authShell');
  try {
    const resp = await fetch('/api/auth/status?t=' + Date.now(), { cache: 'no-store' });
    const status = resp.ok ? await resp.json() : { needs_setup: false, demo_available: false };
    if (!status.needs_setup) {
      AUTH.demoMode = false;
      localStorage.setItem('auth_demo_mode', '0');
    }
    if (status.needs_setup) {
      AUTH.setupFormVisible = false;
    }
    setAuthMode(status.needs_setup, status.demo_available);
  } catch (_err) {
    setAuthMode(false, false);
  }

  const restored = await restoreSession();
  if (restored) return;

  if (AUTH.needsSetup && window.CtrlLanding?.promptFirstRun) {
    window.CtrlLanding.promptFirstRun();
  }

  shell?.classList.remove('auth-pending');
  updateUserPill();
  toggleAuthShell(true);
  releaseAuthBootGate();
  focusAuthPrimaryField();
}

async function submitAuthForm(event) {
  event.preventDefault();
  if (AUTH.busy) return;

  setAuthError('');

  const username = document.getElementById('authUsername')?.value.trim() || '';
  const firstName = document.getElementById('authFirstName')?.value.trim() || '';
  const lastName = document.getElementById('authLastName')?.value.trim() || '';
  const password = document.getElementById('authPassword')?.value || '';
  const confirm = document.getElementById('authPasswordConfirm')?.value || '';

  if (!username || !password) {
    setAuthError('Username and password are required.');
    return;
  }
  if (AUTH.needsSetup && (!firstName || !lastName)) {
    setAuthError('First and last name are required.');
    return;
  }
  if (AUTH.needsSetup && password !== confirm) {
    setAuthError('Passwords do not match.');
    return;
  }

  setAuthBusy(true);
  try {
    const wasBootstrapSetup = AUTH.needsSetup;
    const endpoint = AUTH.needsSetup ? '/api/auth/bootstrap' : '/api/auth/login';
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, first_name: firstName, last_name: lastName }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setAuthError(data.detail || 'Authentication failed.');
      return;
    }

    storeAuthSession(data.token, data.user, { demoMode: false });
    updateUserPill();
    if (typeof window.reconnectAuthenticatedWebSocket === 'function') {
      window.reconnectAuthenticatedWebSocket();
    }
    // Prepare default landing behind the auth overlay before fade-out begins.
    resetPostLoginLanding();
    await runAuthExitTransition();
    document.getElementById('authForm')?.reset();
    AUTH.setupFormVisible = false;
    setAuthMode(false, false);
    updateAuthPasswordIndicators();

    if (wasBootstrapSetup && typeof openWizard === 'function') {
      if (typeof window.runWizardAutoConnect === 'function') {
        await window.runWizardAutoConnect();
      }
      setTimeout(() => openWizard(), 80);
    }
  } catch (_err) {
    setAuthError('Unable to reach the authentication service.');
  } finally {
    setAuthBusy(false);
  }
}

async function loginAsDemoGuest() {
  if (AUTH.busy) return;
  setAuthError('');
  setAuthBusy(true);
  try {
    const resp = await fetch('/api/auth/demo-login', { method: 'POST' });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setAuthError(data.detail || 'Demo mode is unavailable.');
      return;
    }

    storeAuthSession(data.token, data.user, { demoMode: true });
    updateUserPill();
    if (typeof window.reconnectAuthenticatedWebSocket === 'function') {
      window.reconnectAuthenticatedWebSocket();
    }
    // Prepare default landing behind the auth overlay before fade-out begins.
    resetPostLoginLanding();
    await runAuthExitTransition();
    document.getElementById('authForm')?.reset();
  } catch (_err) {
    setAuthError('Unable to start demo mode.');
  } finally {
    setAuthBusy(false);
  }
}

async function resetWingTargetToDefaults() {
  const ipEl = document.getElementById('wingIP');
  const portEl = document.getElementById('wingPort');
  if (ipEl) ipEl.value = DEFAULT_WING_TARGET.ip;
  if (portEl) portEl.value = String(DEFAULT_WING_TARGET.port);

  try {
    await fetch('/api/setup/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wing_ip: DEFAULT_WING_TARGET.ip,
        wing_osc_port: DEFAULT_WING_TARGET.port,
      }),
    });
  } catch (_err) {
    // Keep client reset even if backend apply fails.
  }

  if (typeof applyWingStatus === 'function') {
    applyWingStatus(false, DEFAULT_WING_TARGET.ip, DEFAULT_WING_TARGET.port);
  }
  if (typeof fetchAndApplyStatus === 'function') {
    setTimeout(fetchAndApplyStatus, 800);
  }
}

async function logoutCurrentUser() {
  const wasDemoMode = !!(AUTH.needsSetup && AUTH.user?.role === 'guest');

  // Capture token before clearing local auth so server-side revoke can still run.
  const tokenForLogout = AUTH.token;

  // Immediate client-side teardown for snappy UX.
  if (typeof window.shutdownAuthenticatedWebSocket === 'function') {
    window.shutdownAuthenticatedWebSocket();
  }
  clearAuthSession();
  updateUserPill();
  document.getElementById('authForm')?.reset();
  if (state._currentView && state._currentView !== 'home' && typeof renderViewPanel === 'function') {
    renderViewPanel(state._currentView);
  }

  // Re-show auth shell right away, then refresh mode/state in background.
  toggleAuthShell(true);
  focusAuthPrimaryField();

  // Best-effort server logout in background; never block UI.
  if (tokenForLogout) {
    fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenForLogout}` },
    }).catch(() => {
      // Ignore network/server errors on logout revoke.
    });
  }

  if (wasDemoMode) {
    resetWingTargetToDefaults();
  }

  refreshAuthState();
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('authForm')?.addEventListener('submit', submitAuthForm);
  document.getElementById('userLogoutBtn')?.addEventListener('click', logoutCurrentUser);
  document.getElementById('authDemoBtn')?.addEventListener('click', loginAsDemoGuest);
  document.getElementById('authCreateAdminBtn')?.addEventListener('click', showCreateAdminForm);
  document.getElementById('authBackBtn')?.addEventListener('click', showSetupChoice);
  document.getElementById('authPassword')?.addEventListener('input', updateAuthPasswordIndicators);
  document.getElementById('authPasswordConfirm')?.addEventListener('input', updateAuthPasswordIndicators);
  ensureAuthBackgroundEffect();
  loadAuthVersion();
  refreshAuthState();
});

window.AUTH = AUTH;
window.authFetch = authFetch;
window.logoutCurrentUser = logoutCurrentUser;