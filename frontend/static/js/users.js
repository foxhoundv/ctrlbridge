const USERS_UI = {
  open: false,
  users: [],
  roles: [],
  selectedUserId: null,
  mode: 'create',
  dirty: false,
  baselineSnapshot: '',
};

const USERS_UNSAVED_PROMPT = 'This user has been modified, are you sure you want to leave without saving? Select Ok if you want to leave without saving.';

const USERS_CAPABILITY_FIELDS = [
  { id: 'capViewMixer', key: 'mixer:view', label: 'View Mixer' },
  { id: 'capManageUsers', key: 'users:manage', label: 'Manage Users' },
  { id: 'capSendFader', key: 'send:fader', label: 'Send Fader' },
  { id: 'capSendMute', key: 'send:mute', label: 'Send Mute' },
  { id: 'capStripConfig', key: 'strip_config:change', label: 'Change Strip Config' },
  { id: 'capRouting', key: 'routing:change', label: 'Routing Changes' },
  { id: 'capAdvanced', key: 'advanced_customization:enabled', label: 'Advanced Customization' },
];

const USERS_STRIP_GROUPS = [
  { key: 'ch', label: 'Channels', count: 40 },
  { key: 'aux', label: 'Aux', count: 8 },
  { key: 'bus', label: 'Bus', count: 16 },
  { key: 'mtx', label: 'Matrix', count: 8 },
  { key: 'dca', label: 'DCA', count: 16 },
  { key: 'main', label: 'Main', count: 4 },
];

const USERS_STRIP_ACTIONS = [
  { key: 'fader', label: 'Fader' },
  { key: 'mute', label: 'Mute' },
  { key: 'solo', label: 'Solo' },
  { key: 'config', label: 'Config' },
];

function _usersIsAdmin() {
  return String(state.currentUser?.role || '').toLowerCase() === 'admin';
}

function _usersIsCurrentUser(user) {
  if (!user) return false;
  return Number(user.id) === Number(state.currentUser?.id);
}

function _usersRoleDefaults(roleName) {
  const found = (USERS_UI.roles || []).find((r) => String(r.name || '') === String(roleName || ''));
  return found?.permissions && typeof found.permissions === 'object' ? { ...found.permissions } : {};
}

function _usersCurrentSelectedUser() {
  return (USERS_UI.users || []).find((u) => Number(u.id) === Number(USERS_UI.selectedUserId)) || null;
}

function _usersExpandedStripDefaults(basePermissions, forceDefaults = false) {
  const perms = { ...(basePermissions || {}) };
  const faderDefault = perms['send:fader'] === true;
  const muteDefault = perms['send:mute'] === true;
  const configDefault = perms['strip_config:change'] === true;
  const roleName = String(document.getElementById('usersRoleSelect')?.value || '').toLowerCase();
  const isAdminRole = roleName === 'admin';

  USERS_STRIP_GROUPS.forEach((group) => {
    for (let n = 1; n <= group.count; n += 1) {
      const faderKey = `strip:${group.key}:${n}:fader`;
      const muteKey = `strip:${group.key}:${n}:mute`;
      const soloKey = `strip:${group.key}:${n}:solo`;
      const configKey = `strip:${group.key}:${n}:config`;

      if (forceDefaults || typeof perms[faderKey] !== 'boolean') perms[faderKey] = isAdminRole ? true : faderDefault;
      if (forceDefaults || typeof perms[muteKey] !== 'boolean') perms[muteKey] = isAdminRole ? true : muteDefault;
      if (forceDefaults || typeof perms[soloKey] !== 'boolean') perms[soloKey] = isAdminRole ? true : configDefault;
      if (forceDefaults || typeof perms[configKey] !== 'boolean') perms[configKey] = isAdminRole ? true : configDefault;
    }
  });

  return perms;
}

function _usersEnsureModal() {
  if (document.getElementById('usersManagerOverlay')) return;

  const overlay = document.createElement('div');
  overlay.id = 'usersManagerOverlay';
  overlay.className = 'users-overlay';
  overlay.innerHTML = `
    <div class="users-modal" id="usersManagerModal">
      <div class="users-header">
        <div>
          <div class="users-kicker">USER MANAGEMENT</div>
          <div class="users-title">Users</div>
        </div>
        <div class="users-header-actions">
          <span id="usersDirtyBadge" class="users-dirty-badge" style="display:none;">Unsaved changes</span>
        <button type="button" class="users-close" id="usersCloseBtn">Close</button>
        </div>
      </div>
      <div class="users-body">
        <div class="users-col users-col-list" id="usersListCol"></div>
        <div class="users-col users-col-editor" id="usersEditorCol"></div>
        <div class="users-col users-col-advanced" id="usersAdvancedCol"></div>
      </div>
    </div>
  `;

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeUsersModal();
  });
  document.body.appendChild(overlay);

  document.getElementById('usersCloseBtn')?.addEventListener('click', closeUsersModal);
}

function _usersBuildListColumn() {
  const users = USERS_UI.users || [];
  return `
    <button type="button" class="users-create-btn" id="usersCreateNewBtn">+ Create New User</button>
    <div class="users-list">${users.map((u) => {
      const active = Number(u.id) === Number(USERS_UI.selectedUserId);
      const isDisabled = u.is_active === false;
      const isCurrent = _usersIsCurrentUser(u);
      const disabledClass = u.is_active === false ? 'disabled' : '';
      return `<button type="button" class="users-item ${active ? 'active' : ''} ${disabledClass}" data-user-id="${u.id}">
        <span class="users-item-name-row">
          <span class="users-item-name">${u.display_name || u.username}</span>
          ${isDisabled ? '<span class="users-item-disabled-tag">DISABLED</span>' : ''}
          ${isCurrent ? '<span class="users-item-disabled-tag">CURRENT</span>' : ''}
        </span>
        <span class="users-item-role">${String(u.role || '').replace(/_/g, ' ')}</span>
      </button>`;
    }).join('') || '<div class="users-empty">No users found.</div>'}</div>
  `;
}

function _usersBuildEditorColumn(user, permissions) {
  const editMode = !!user && USERS_UI.mode === 'edit';
  const isLocked = !!(editMode && user?.is_active === false);
  const isSelf = _usersIsCurrentUser(user);
  const roleName = String(user?.role || document.getElementById('usersRoleSelect')?.value || 'guest');
  const isAdminTarget = roleName.toLowerCase() === 'admin';

  const roleOptions = (USERS_UI.roles || []).map((r) => {
    const selected = String(r.name || '') === roleName ? 'selected' : '';
    return `<option value="${r.name}" ${selected}>${String(r.name || '').replace(/_/g, ' ')}</option>`;
  }).join('');

  return `
    <form id="usersEditorForm" class="users-form">
      <div class="users-form-title">${editMode ? 'Edit User' : 'Create User'}</div>
      ${isLocked ? '<div class="users-lock-note">This user is disabled. Enable this user to allow profile or permission changes.</div>' : ''}
      <label class="users-field"><span>First Name</span><input id="usersFirstName" value="${user?.first_name || ''}" ${isLocked ? 'disabled' : ''} required></label>
      <label class="users-field"><span>Last Name</span><input id="usersLastName" value="${user?.last_name || ''}" ${isLocked ? 'disabled' : ''} required></label>
      <label class="users-field"><span>Username</span><input id="usersUsername" value="${user?.username || ''}" ${editMode || isLocked ? 'disabled' : ''} required></label>
      <label class="users-field"><span>${editMode ? 'New Password (optional)' : 'Password'}</span><input id="usersPassword" type="password" ${isLocked ? 'disabled' : ''} ${editMode ? '' : 'required'}></label>
      <label class="users-field"><span>Role</span><select id="usersRoleSelect" ${isLocked ? 'disabled' : ''}>${roleOptions}</select></label>

      <div class="users-caps-title">Role Capabilities</div>
      <div class="users-caps-grid">
        ${USERS_CAPABILITY_FIELDS.map((cap) => {
          if (cap.key === 'users:manage' && !isAdminTarget) return '';
          const checked = permissions[cap.key] === true;
          const disabled = isAdminTarget || isLocked ? 'disabled' : '';
          return `<label class="users-cap-item"><input type="checkbox" id="${cap.id}" ${checked ? 'checked' : ''} ${disabled}><span>${cap.label}</span></label>`;
        }).join('')}
      </div>

      <div id="usersFeedback" class="users-feedback"></div>
      <div class="users-actions">
        <button type="submit" class="users-primary" ${isLocked ? 'disabled' : ''}>${editMode ? 'Save Changes' : 'Create User'}</button>
        ${editMode && !isLocked ? '<button type="button" id="usersDisableBtn" class="users-secondary">Disable User</button>' : ''}
        ${editMode && isLocked ? '<button type="button" id="usersEnableBtn" class="users-secondary">Enable User</button>' : ''}
        ${editMode ? `<button type="button" id="usersDeleteBtn" class="users-danger" ${isSelf ? 'disabled' : ''}>Delete User</button>` : ''}
      </div>
    </form>
  `;
}

function _usersBuildAdvancedColumn(permissions) {
  const selectedUser = _usersCurrentSelectedUser();
  const isLocked = !!(USERS_UI.mode === 'edit' && selectedUser?.is_active === false);
  const roleName = String(document.getElementById('usersRoleSelect')?.value || '').toLowerCase();
  const isAdminRole = roleName === 'admin';
  const advancedEnabled = !isLocked && !isAdminRole && permissions['advanced_customization:enabled'] === true;
  const content = USERS_STRIP_GROUPS.map((group) => {
    const headerChecks = USERS_STRIP_ACTIONS.map((action) => {
      return `<label class="users-adv-master"><input type="checkbox" data-adv-group-master="${group.key}" data-adv-action-master="${action.key}" ${advancedEnabled ? '' : 'disabled'}>${action.label}</label>`;
    }).join('');

    const rows = Array.from({ length: group.count }, (_, idx) => idx + 1).map((itemNum) => {
      const checks = USERS_STRIP_ACTIONS.map((action) => {
        const key = `strip:${group.key}:${itemNum}:${action.key}`;
        const checked = permissions[key] === true;
        return `<label><input type="checkbox" data-adv-key="${key}" data-adv-group="${group.key}" data-adv-action="${action.key}" ${checked ? 'checked' : ''} ${advancedEnabled ? '' : 'disabled'}>${action.label}</label>`;
      }).join('');
      return `<div class="users-adv-row"><div class="users-adv-row-name">${group.label} ${itemNum}</div><div class="users-adv-actions">${checks}</div></div>`;
    }).join('');
    return `<details class="users-adv-group" open><summary>${group.label} 1-${group.count}</summary><div class="users-adv-master-row">${headerChecks}</div><div class="users-adv-group-body">${rows}</div></details>`;
  }).join('');

  return `
    <div class="users-adv-wrap">
      <div class="users-form-title">Advanced Customization</div>
      <div class="users-adv-note">Per-strip access for Fader, Mute, Solo, and Config.</div>
      <div class="users-adv-tree">${content}</div>
    </div>
  `;
}

function _usersCollectDraft() {
  const role = document.getElementById('usersRoleSelect')?.value || 'guest';
  const draft = {
    mode: USERS_UI.mode,
    selectedUserId: USERS_UI.selectedUserId,
    first_name: document.getElementById('usersFirstName')?.value || '',
    last_name: document.getElementById('usersLastName')?.value || '',
    username: document.getElementById('usersUsername')?.value || '',
    password: document.getElementById('usersPassword')?.value || '',
    role,
    capabilities: {},
    advanced: {},
  };

  USERS_CAPABILITY_FIELDS.forEach((cap) => {
    const el = document.getElementById(cap.id);
    if (!el) return;
    draft.capabilities[cap.key] = !!el.checked;
  });

  document.querySelectorAll('[data-adv-key]').forEach((el) => {
    const key = el.getAttribute('data-adv-key');
    if (!key) return;
    draft.advanced[key] = !!el.checked;
  });

  return draft;
}

function _usersCurrentSnapshot() {
  try {
    return JSON.stringify(_usersCollectDraft());
  } catch (_err) {
    return '';
  }
}

function _usersSetBaselineSnapshot() {
  USERS_UI.baselineSnapshot = _usersCurrentSnapshot();
  USERS_UI.dirty = false;
  _usersUpdateDirtyBadge();
}

function _usersRefreshDirtyState() {
  USERS_UI.dirty = _usersCurrentSnapshot() !== USERS_UI.baselineSnapshot;
  _usersUpdateDirtyBadge();
}

function _usersUpdateDirtyBadge() {
  const badge = document.getElementById('usersDirtyBadge');
  if (!badge) return;
  badge.style.display = USERS_UI.dirty ? 'inline-flex' : 'none';
}

function _usersConfirmDiscardChanges() {
  _usersRefreshDirtyState();
  if (!USERS_UI.dirty) return true;
  return window.confirm(USERS_UNSAVED_PROMPT);
}

function _usersReadCapabilityOverrides() {
  const result = {};
  const selectedRole = String(document.getElementById('usersRoleSelect')?.value || '').toLowerCase();
  const isAdminRole = selectedRole === 'admin';
  USERS_CAPABILITY_FIELDS.forEach((cap) => {
    const el = document.getElementById(cap.id);
    if (el) result[cap.key] = !!el.checked;
  });

  if (!isAdminRole) {
    result['users:manage'] = false;
  }

  const canManage = result['users:manage'] === true;
  result['users:view'] = canManage;
  result['users:create'] = canManage;
  result['users:edit'] = canManage;
  result['users:disable'] = canManage;
  return result;
}

function _usersReadAdvancedOverrides() {
  const result = {};
  document.querySelectorAll('[data-adv-key]').forEach((el) => {
    const key = el.getAttribute('data-adv-key');
    if (!key) return;
    result[key] = !!el.checked;
  });
  return result;
}

function _usersSetGroupMasterState(groupKey, actionKey) {
  const master = document.querySelector(`input[data-adv-group-master="${groupKey}"][data-adv-action-master="${actionKey}"]`);
  if (!master) return;
  const children = Array.from(document.querySelectorAll(`input[data-adv-group="${groupKey}"][data-adv-action="${actionKey}"]`));
  if (!children.length) {
    master.checked = false;
    master.indeterminate = false;
    return;
  }
  const checkedCount = children.filter((el) => el.checked).length;
  if (checkedCount === 0) {
    master.checked = false;
    master.indeterminate = false;
  } else if (checkedCount === children.length) {
    master.checked = true;
    master.indeterminate = false;
  } else {
    master.checked = false;
    master.indeterminate = true;
  }
}

function _usersRefreshAllGroupMasters() {
  USERS_STRIP_GROUPS.forEach((group) => {
    USERS_STRIP_ACTIONS.forEach((action) => {
      _usersSetGroupMasterState(group.key, action.key);
    });
  });
}

function _usersBindAdvancedMasterHandlers() {
  document.querySelectorAll('input[data-adv-group-master][data-adv-action-master]').forEach((master) => {
    master.addEventListener('change', () => {
      const groupKey = master.getAttribute('data-adv-group-master');
      const actionKey = master.getAttribute('data-adv-action-master');
      if (!groupKey || !actionKey) return;
      document.querySelectorAll(`input[data-adv-group="${groupKey}"][data-adv-action="${actionKey}"]`).forEach((el) => {
        el.checked = !!master.checked;
      });
      _usersSetGroupMasterState(groupKey, actionKey);
      _usersRefreshDirtyState();
    });
  });

  document.querySelectorAll('input[data-adv-group][data-adv-action]').forEach((child) => {
    child.addEventListener('change', () => {
      const groupKey = child.getAttribute('data-adv-group');
      const actionKey = child.getAttribute('data-adv-action');
      if (!groupKey || !actionKey) return;
      _usersSetGroupMasterState(groupKey, actionKey);
      _usersRefreshDirtyState();
    });
  });

  _usersRefreshAllGroupMasters();
}

function _usersApplyRoleDefaultsToForm(roleName) {
  const selectedUser = _usersCurrentSelectedUser();
  if (USERS_UI.mode === 'edit' && selectedUser?.is_active === false) return;

  const role = String(roleName || 'guest');
  const defaults = _usersExpandedStripDefaults(_usersRoleDefaults(role), true);
  const isAdminRole = role === 'admin';
  const advancedEnabled = !isAdminRole && defaults['advanced_customization:enabled'] === true;

  USERS_CAPABILITY_FIELDS.forEach((cap) => {
    const el = document.getElementById(cap.id);
    if (!el) return;
    el.checked = defaults[cap.key] === true;
    el.disabled = isAdminRole;
  });

  document.querySelectorAll('[data-adv-key]').forEach((el) => {
    const key = el.getAttribute('data-adv-key');
    if (!key) return;
    el.checked = defaults[key] === true;
    el.disabled = !advancedEnabled;
  });

  document.querySelectorAll('input[data-adv-group-master][data-adv-action-master]').forEach((master) => {
    master.disabled = !advancedEnabled;
  });

  _usersRefreshAllGroupMasters();
  _usersRefreshDirtyState();
}

function _usersBindDirtyTracking() {
  document.querySelectorAll('#usersEditorForm input, #usersEditorForm select, [data-adv-key]').forEach((el) => {
    el.addEventListener('input', _usersRefreshDirtyState);
    el.addEventListener('change', _usersRefreshDirtyState);
  });
}

async function _usersLoadData() {
  const [usersResp, rolesResp] = await Promise.all([
    authFetch('/api/auth/users', { cache: 'no-store' }),
    authFetch('/api/auth/roles', { cache: 'no-store' }),
  ]);
  if (!usersResp.ok || !rolesResp.ok) {
    throw new Error('Could not load users data');
  }
  USERS_UI.users = (await usersResp.json()).users || [];
  USERS_UI.roles = (await rolesResp.json()).roles || [];
}

function _usersRender() {
  const listEl = document.getElementById('usersListCol');
  const editorEl = document.getElementById('usersEditorCol');
  const advEl = document.getElementById('usersAdvancedCol');
  if (!listEl || !editorEl || !advEl) return;

  const selectedUser = _usersCurrentSelectedUser();
  const roleName = selectedUser?.role || 'guest';
  const defaultPermissions = _usersRoleDefaults(roleName);
  const mergedPermissions = _usersExpandedStripDefaults({
    ...defaultPermissions,
    ...(selectedUser?.permissions || {}),
  });

  listEl.innerHTML = _usersBuildListColumn();
  editorEl.innerHTML = _usersBuildEditorColumn(selectedUser, mergedPermissions);
  advEl.innerHTML = _usersBuildAdvancedColumn(mergedPermissions);

  document.getElementById('usersCreateNewBtn')?.addEventListener('click', () => {
    if (!_usersConfirmDiscardChanges()) return;
    USERS_UI.mode = 'create';
    USERS_UI.selectedUserId = null;
    _usersRender();
  });

  document.querySelectorAll('.users-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!_usersConfirmDiscardChanges()) return;
      USERS_UI.mode = 'edit';
      USERS_UI.selectedUserId = Number(btn.getAttribute('data-user-id'));
      _usersRender();
    });
  });

  document.getElementById('usersEditorForm')?.addEventListener('submit', _usersSubmitForm);
  document.getElementById('usersRoleSelect')?.addEventListener('change', () => {
    const role = document.getElementById('usersRoleSelect')?.value || 'guest';
    _usersApplyRoleDefaultsToForm(role);
  });

  _usersBindAdvancedMasterHandlers();
  _usersBindDirtyTracking();
  _usersSetBaselineSnapshot();

  const disableBtn = document.getElementById('usersDisableBtn');
  if (disableBtn) disableBtn.addEventListener('click', _usersDisableSelectedUser);
  const enableBtn = document.getElementById('usersEnableBtn');
  if (enableBtn) enableBtn.addEventListener('click', _usersEnableSelectedUser);
  const deleteBtn = document.getElementById('usersDeleteBtn');
  if (deleteBtn) deleteBtn.addEventListener('click', _usersDeleteSelectedUser);
}

async function _usersSubmitForm(event) {
  event.preventDefault();

  const feedbackEl = document.getElementById('usersFeedback');
  const firstName = document.getElementById('usersFirstName')?.value.trim() || '';
  const lastName = document.getElementById('usersLastName')?.value.trim() || '';
  const username = document.getElementById('usersUsername')?.value.trim() || '';
  const password = document.getElementById('usersPassword')?.value || '';
  const role = document.getElementById('usersRoleSelect')?.value || 'guest';

  if (!firstName || !lastName || !role) {
    if (feedbackEl) feedbackEl.textContent = 'First name, last name, and role are required.';
    return;
  }

  if (USERS_UI.mode === 'create' && (!username || !password)) {
    if (feedbackEl) feedbackEl.textContent = 'Username and password are required for new users.';
    return;
  }

  const permissionsOverride = {
    ..._usersReadCapabilityOverrides(),
    ..._usersReadAdvancedOverrides(),
  };

  try {
    if (USERS_UI.mode === 'create') {
      const resp = await authFetch('/api/auth/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          username,
          password,
          role,
          permissions_override: permissionsOverride,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (feedbackEl) feedbackEl.textContent = data.detail || 'Could not create user.';
        return;
      }
    } else {
      const selectedUser = _usersCurrentSelectedUser();
      if (!selectedUser) return;
      if (selectedUser.is_active === false) {
        if (feedbackEl) feedbackEl.textContent = 'Disabled users must be enabled before editing.';
        return;
      }

      const patchResp = await authFetch(`/api/auth/users/${selectedUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          role,
          permissions_override: permissionsOverride,
        }),
      });
      const patchData = await patchResp.json().catch(() => ({}));
      if (!patchResp.ok) {
        if (feedbackEl) feedbackEl.textContent = patchData.detail || 'Could not save user.';
        return;
      }

      if (password) {
        const resetResp = await authFetch('/api/auth/password-reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: selectedUser.id, new_password: password }),
        });
        const resetData = await resetResp.json().catch(() => ({}));
        if (!resetResp.ok) {
          if (feedbackEl) feedbackEl.textContent = resetData.detail || 'User saved, but password reset failed.';
          return;
        }
      }
    }

    if (feedbackEl) feedbackEl.textContent = USERS_UI.mode === 'create' ? 'User created.' : 'User updated.';
    await _usersLoadData();
    if (USERS_UI.mode === 'create') {
      USERS_UI.mode = 'create';
      USERS_UI.selectedUserId = null;
    }
    _usersRender();
    USERS_UI.dirty = false;
  } catch (_err) {
    if (feedbackEl) feedbackEl.textContent = 'User operation failed.';
  }
}

async function _usersDisableSelectedUser() {
  const selectedUser = _usersCurrentSelectedUser();
  if (!selectedUser) return;
  if (!confirm(`Disable ${selectedUser.display_name || selectedUser.username}?`)) return;

  const resp = await authFetch(`/api/auth/users/${selectedUser.id}/disable`, { method: 'POST' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const feedbackEl = document.getElementById('usersFeedback');
    if (feedbackEl) feedbackEl.textContent = data.detail || 'Could not disable user.';
    return;
  }

  await _usersLoadData();
  USERS_UI.selectedUserId = Number(selectedUser.id);
  USERS_UI.mode = 'edit';
  _usersRender();
}

async function _usersEnableSelectedUser() {
  const selectedUser = _usersCurrentSelectedUser();
  if (!selectedUser) return;
  if (!confirm(`Enable ${selectedUser.display_name || selectedUser.username}?`)) return;

  const resp = await authFetch(`/api/auth/users/${selectedUser.id}/enable`, { method: 'POST' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const feedbackEl = document.getElementById('usersFeedback');
    if (feedbackEl) feedbackEl.textContent = data.detail || 'Could not enable user.';
    return;
  }

  await _usersLoadData();
  USERS_UI.selectedUserId = Number(selectedUser.id);
  USERS_UI.mode = 'edit';
  _usersRender();
}

async function _usersDeleteSelectedUser() {
  const selectedUser = _usersCurrentSelectedUser();
  if (!selectedUser) return;
  if (_usersIsCurrentUser(selectedUser)) {
    const feedbackEl = document.getElementById('usersFeedback');
    if (feedbackEl) feedbackEl.textContent = 'You cannot delete your own account.';
    return;
  }
  const adminPassword = prompt(`Enter admin password to delete ${selectedUser.username}:`);
  if (!adminPassword) return;

  const resp = await authFetch(`/api/auth/users/${selectedUser.id}/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ admin_password: adminPassword }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const feedbackEl = document.getElementById('usersFeedback');
    if (feedbackEl) feedbackEl.textContent = data.detail || 'Could not delete user.';
    return;
  }

  await _usersLoadData();
  USERS_UI.selectedUserId = null;
  USERS_UI.mode = 'create';
  _usersRender();
}

async function openUsersModal() {
  if (!_usersIsAdmin()) return;

  _usersEnsureModal();
  const overlay = document.getElementById('usersManagerOverlay');
  if (!overlay) return;

  overlay.classList.add('open');
  USERS_UI.open = true;
  USERS_UI.mode = USERS_UI.selectedUserId ? 'edit' : 'create';

  try {
    await _usersLoadData();
    _usersRender();
  } catch (_err) {
    const listEl = document.getElementById('usersListCol');
    if (listEl) listEl.innerHTML = '<div class="users-empty">Could not load users.</div>';
  }
}

function closeUsersModal() {
  if (!_usersConfirmDiscardChanges()) return;
  const overlay = document.getElementById('usersManagerOverlay');
  if (overlay) overlay.classList.remove('open');
  USERS_UI.open = false;
  USERS_UI.dirty = false;
  USERS_UI.baselineSnapshot = '';
  _usersUpdateDirtyBadge();
}

window.openUsersModal = openUsersModal;
window.closeUsersModal = closeUsersModal;
