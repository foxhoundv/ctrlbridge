// CtrlBridge Notification System
// Handles update notifications, wizard completion tracking, and GitHub version checking

const NOTIFIER = {
  notifications: [],
  currentVersion: '2027.01.01f',
  checkInterval: null,
  unreadCount: 0,
  updatePolling: false,
};

function normalizeVersion(v) {
  return String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0];
}

async function syncCurrentVersion() {
  try {
    const resp = await fetch(`/api/system/version?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) return NOTIFIER.currentVersion;
    const data = await resp.json();
    const liveVersion = normalizeVersion(data?.version);
    if (liveVersion) NOTIFIER.currentVersion = liveVersion;
  } catch (e) {
    // Keep existing fallback version when backend version endpoint is unreachable.
  }
  return NOTIFIER.currentVersion;
}

// ─────────────────────────────────────────────────────────────────────────
// INITIALIZATION
// ─────────────────────────────────────────────────────────────────────────

function initNotifier() {
  // Load notifications from localStorage
  const saved = localStorage.getItem('notifications');
  if (saved) {
    try {
      NOTIFIER.notifications = JSON.parse(saved);
      updateNotifUI();
    } catch (e) {
      console.error('Failed to load notifications:', e);
    }
  }

  // Check if wizard was previously completed
  const wizardCompleted = localStorage.getItem('wizardCompleted');
  if (!wizardCompleted && NOTIFIER.notifications.length === 0) {
    // Only show wizard on first visit if no notifications exist
    // The checkAndLaunchWizard() in wizard.js will handle this
  }

  // Start hourly update checking
  checkForUpdates();
  NOTIFIER.checkInterval = setInterval(checkForUpdates, 3600000); // 1 hour
}

// ─────────────────────────────────────────────────────────────────────────
// NOTIFICATION MANAGEMENT
// ─────────────────────────────────────────────────────────────────────────

function addNotification(type, title, description, actions = []) {
  const notif = {
    id: Date.now() + Math.random(),
    type: type, // 'update', 'wizard', 'info'
    title: title,
    description: description,
    actions: actions,
    unread: true,
    timestamp: new Date().toISOString(),
  };

  NOTIFIER.notifications.unshift(notif);
  saveNotifications();
  updateNotifUI();

  // Show bell badge
  updateBellBadge();

  return notif.id;
}

function markAsRead(notifId) {
  const notif = NOTIFIER.notifications.find(n => n.id === notifId);
  if (notif) {
    notif.unread = false;
    saveNotifications();
    updateNotifUI();
    updateBellBadge();
  }
}

function removeNotification(notifId) {
  NOTIFIER.notifications = NOTIFIER.notifications.filter(n => n.id !== notifId);
  saveNotifications();
  updateNotifUI();
  updateBellBadge();
}

function clearAllNotifications() {
  NOTIFIER.notifications = [];
  saveNotifications();
  updateNotifUI();
  updateBellBadge();
}

function saveNotifications() {
  try {
    localStorage.setItem('notifications', JSON.stringify(NOTIFIER.notifications));
  } catch (e) {
    console.error('Failed to save notifications:', e);
  }
}

// ─────────────────────────────────────────────────────────────────────────
// UI UPDATES
// ─────────────────────────────────────────────────────────────────────────

function notificationActions(notif) {
  // Update notifications derive their buttons at render time so they react to
  // recording state and to the updater being installed after the notice was saved.
  if (notif.type !== 'update' || !notif.updateVersion || notif.installing) return notif.actions;
  const dismiss = { label: 'Dismiss', onclick: 'dismissUpdateNotif' };
  const canUpdate = notif.updaterAvailable && !state.recording;
  return canUpdate ? [{ label: 'Update Now', onclick: 'performUpdate', primary: true }, dismiss] : [dismiss];
}

function notificationDescription(notif) {
  if (notif.type !== 'update' || !notif.updateVersion || notif.installing) return notif.description;
  if (!notif.updaterAvailable) {
    return `${notif.description} The update service is not installed on the server, so the update must be installed manually (see UPDATE-INSTALLATION.md).`;
  }
  if (state.recording) return `${notif.description} Stop recording to enable Update Now.`;
  return notif.description;
}

function updateNotifUI() {
  const content = document.getElementById('notifPanelContent');
  if (!content) return;

  const clearAllBtn = document.getElementById('notifClearAll');
  if (NOTIFIER.notifications.length === 0) {
    if (clearAllBtn) clearAllBtn.style.display = 'none';
    content.innerHTML = '<div class="notif-empty">No notifications</div>';
    return;
  }

  if (clearAllBtn) clearAllBtn.style.display = 'inline-flex';

  content.innerHTML = NOTIFIER.notifications.map(notif => {
    const actions = notificationActions(notif);
    return `
    <div class="notif-item ${notif.unread ? 'unread' : ''}" id="notif-${notif.id}" data-notif-id="${notif.id}">
      <div class="notif-item-header">
        <span class="notif-item-type ${notif.type}">${notif.type.toUpperCase()}</span>
        <span class="notif-item-date">${formatDate(notif.timestamp)}</span>
        <button class="notif-dismiss-btn" data-dismiss-id="${notif.id}" title="Dismiss">✕</button>
      </div>
      <div class="notif-item-title">${escapeNotificationText(notif.title)}</div>
      <div class="notif-item-desc">${escapeNotificationText(notificationDescription(notif))}</div>
      ${actions.length > 0 ? `
        <div class="notif-item-actions">
          ${actions.map(action => `
            <button class="notif-btn-action ${action.primary ? 'primary' : ''}" 
                    onclick="${action.onclick}(${notif.id})">
              ${action.label}
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `;
  }).join('');
}

function escapeNotificationText(value) {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

function updateBellBadge() {
  const unread = NOTIFIER.notifications.filter(n => n.unread).length;
  NOTIFIER.unreadCount = unread;
  const badge = document.getElementById('notifBadge');
  const bell = document.getElementById('bellIcon');
  const bellBtn = document.getElementById('notifBell');
  if (!badge || !bell || !bellBtn) return;
  
  if (unread > 0) {
    badge.textContent = unread;
    badge.style.display = 'flex';
    bell.className = 'mdi mdi-bell-ring'; // Animated bell
    bellBtn.classList.add('has-unread');
  } else {
    badge.style.display = 'none';
    bell.className = 'mdi mdi-bell-outline'; // Normal bell
    bellBtn.classList.remove('has-unread');
  }
}

function toggleNotifications() {
  const panel = document.getElementById('notifPanel');
  if (!panel) return;
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) updateNotifUI();
}

// Keep update buttons in sync with recording state while the panel is open.
setInterval(() => {
  const panel = document.getElementById('notifPanel');
  if (panel && panel.classList.contains('open')) updateNotifUI();
}, 2000);

function formatDate(isoString) {
  const date = new Date(isoString);
  const now = new Date();
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;

  return date.toLocaleDateString();
}

// ─────────────────────────────────────────────────────────────────────────
// UPDATE CHECKING
// ─────────────────────────────────────────────────────────────────────────

async function checkForUpdates() {
  if (state.currentUser?.role !== 'admin') {
    return {ok: false, hasUpdate: false, message: 'Only administrators can check for application updates.'};
  }
  const savedJob = localStorage.getItem('updateJob');
  if (savedJob && !NOTIFIER.updatePolling) {
    try {
      const job = JSON.parse(savedJob);
      if (typeof job.id !== 'string') throw new Error('Invalid saved update job.');
      NOTIFIER.updatePolling = true;
      pollUpdateJob(job.id, job.notifId);
    } catch (error) {
      localStorage.removeItem('updateJob');
      console.error('Could not resume update monitoring:', error);
    }
  }
  try {
    const response = await authFetch('/api/system/updates', {cache: 'no-store'});
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Update check failed.');
    const currentVersion = data.current_version;
    NOTIFIER.currentVersion = currentVersion;
    const latestVersion = data.release?.version;
    if (data.has_update) {
      // Check if we already have a notification for this version
      const existingUpdate = NOTIFIER.notifications.find(
        n => n.type === 'update' && n.updateVersion === latestVersion
      );

      if (existingUpdate) {
        existingUpdate.updaterAvailable = !!data.updater_available;
        saveNotifications();
        updateNotifUI();
      } else {
        const notifId = addNotification(
          'update',
          `New Version Available: v${latestVersion}`,
          `Current: v${currentVersion}. ${data.release.release_notes || 'A new release is available.'}`,
          []
        );

        // Store additional data on the notification
        const notif = NOTIFIER.notifications.find(n => n.id === notifId);
        if (notif) {
          notif.updateVersion = latestVersion;
          notif.releaseNotes = data.release.release_notes;
          notif.updaterAvailable = !!data.updater_available;
          saveNotifications();
          updateNotifUI();
        }
      }

      return {
        ok: true,
        hasUpdate: true,
        currentVersion,
        latestVersion,
        message: `Update available: v${latestVersion}`,
      };
    }

    return {
      ok: true,
      hasUpdate: false,
      currentVersion,
      latestVersion,
      message: data.release ? 'Already on latest version' : 'No stable releases have been published.',
    };
  } catch (e) {
    console.error('Error checking for updates:', e);
    return {
      ok: false,
      hasUpdate: false,
      currentVersion: normalizeVersion(NOTIFIER.currentVersion),
      message: e.message || 'Unknown error checking updates',
    };
  }
}

window.manualUpdateCheck = async function() {
  return await checkForUpdates();
};

function isNewerVersion(newer, current) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)([b-z]?)$/.exec(normalizeVersion(v));
    if (!m) return [0, 0, 0, 0];
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? m[4].charCodeAt(0) - 96 : 0];
  };
  const newParts = parse(newer);
  const curParts = parse(current);

  for (let i = 0; i < 4; i++) {
    if (newParts[i] > curParts[i]) return true;
    if (newParts[i] < curParts[i]) return false;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────────
// WIZARD COMPLETION TRACKING
// ─────────────────────────────────────────────────────────────────────────

function markWizardAsCompleted() {
  localStorage.setItem('wizardCompleted', JSON.stringify({
    completed: true,
    timestamp: new Date().toISOString()
  }));

  // Remove any wizard-related notifications
  NOTIFIER.notifications = NOTIFIER.notifications.filter(n => n.type !== 'wizard');
  saveNotifications();
  updateNotifUI();
  updateBellBadge();
}

function isWizardCompleted() {
  return localStorage.getItem('wizardCompleted') !== null;
}

function checkWizardCompletion() {
  // Check if wizard has been run before
  const completed = isWizardCompleted();
  
  // If not completed, we might want to add a notification
  if (!completed && NOTIFIER.notifications.length === 0) {
    // Show setup wizard on first visit (handled by checkAndLaunchWizard in wizard.js)
  }

  return completed;
}

// ─────────────────────────────────────────────────────────────────────────
// EVENT HANDLING
// ─────────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', function() {
  // Initialize notifier after DOM is ready
  setTimeout(initNotifier, 100);
});

// Close notification panel when clicking outside
document.addEventListener('click', function(e) {
  const panel = document.getElementById('notifPanel');
  const bell = document.getElementById('notifBell');
  if (!panel || !bell) return;

  // Mark a notification as read only when user clicks that item.
  // Dismiss button — remove notification (counts as read if unread)
  const dismissBtn = e.target.closest('.notif-dismiss-btn');
  if (dismissBtn && panel.contains(dismissBtn)) {
    e.stopPropagation();
    const id = Number(dismissBtn.dataset.dismissId);
    if (!Number.isNaN(id)) removeNotification(id);
    return;
  }

  const item = e.target.closest('.notif-item');
  if (item && panel.contains(item) && !e.target.closest('.notif-btn-action')) {
    const id = Number(item.dataset.notifId);
    if (!Number.isNaN(id)) markAsRead(id);
  }
  
  if (panel && !panel.contains(e.target) && !bell.contains(e.target)) {
    panel.classList.remove('open');
  }
});


// Notification action handlers
window.dismissUpdateNotif = function(notifId) {
  removeNotification(notifId);
};

window.reloadPage = function(notifId) {
  removeNotification(notifId);
  setTimeout(() => location.reload(), 500);
};

window.performUpdate = async function(notifId) {
  const notif = NOTIFIER.notifications.find(n => n.id === notifId);
  if (!notif) return;
  if (state.currentUser?.role !== 'admin') {
    addNotification('error', 'Update unavailable', 'Only administrators can install updates.', []);
    return;
  }
  if (state.recording) {
    addNotification('error', 'Update blocked', 'Stop recording before updating.', []);
    return;
  }
  if (!window.confirm(`Install v${notif.updateVersion}? CtrlBridge will briefly disconnect. Settings and recordings will be preserved. Failed startup will trigger rollback.`)) return;

  try {
    // Mark notification as pending
    notif.installing = true;
    notif.title = 'Installing Update...';
    notif.description = 'Please wait while the new version is being installed.';
    notif.actions = [];
    updateNotifUI();

    // Update via backend API
    const response = await authFetch('/api/system/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: notif.updateVersion,
        confirmed: true,
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.detail || 'Update failed');
    }

    const result = await response.json();
    
    if (!result.job?.id) throw new Error('The server did not return an update job.');
    localStorage.setItem('updateJob', JSON.stringify({id: result.job.id, notifId}));
    notif.description = result.job.message;
    saveNotifications();
    NOTIFIER.updatePolling = true;
    showUpdateOverlay(notif.updateVersion, result.job.status || 'queued', result.job.message, false);
    pollUpdateJob(result.job.id, notifId);
  } catch (e) {
    // Show error notification
    addNotification(
      'error',
      'Update Failed',
      e.message || 'Failed to install update. Check console for details.'
    );
    console.error('Update error:', e);
    
    // Re-show the update notification
    notif.installing = false;
    notif.title = `New Version Available: v${notif.updateVersion}`;
    notif.description = `A new version of CtrlBridge is available. Current: v${NOTIFIER.currentVersion}`;
    notif.actions = [];
    updateNotifUI();
  }
};

const UPDATE_STEPS = [
  {label: 'Downloading the update', statuses: ['queued', 'checking', 'pulling']},
  {label: 'Applying the update', statuses: ['deploying']},
  {label: 'Finishing up', statuses: ['verifying']},
  {label: 'Done', statuses: ['succeeded']},
];

function updateStepStates(status) {
  const current = UPDATE_STEPS.findIndex(s => s.statuses.includes(status));
  return UPDATE_STEPS.map((step, i) => {
    if (status === 'succeeded') return 'done';
    if (current < 0) return 'pending';
    return i < current ? 'done' : i === current ? 'active' : 'pending';
  });
}

function showUpdateOverlay(version, status, message, failed) {
  if (typeof document === 'undefined' || !document.body || !document.createElement) return;
  let overlay = document.getElementById('updateOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'updateOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(10,12,16,0.96);' +
      'display:flex;align-items:center;justify-content:center;font-family:inherit;color:#e8eaed;';
    document.body.appendChild(overlay);
  }
  const states = updateStepStates(status);
  const icons = {done: '\u2611', active: '\u25B6', pending: '\u2610'};
  const rows = UPDATE_STEPS.map((step, i) =>
    `<li style="padding:6px 0;opacity:${states[i] === 'pending' ? 0.5 : 1};font-weight:${states[i] === 'active' ? 600 : 400}">` +
    `<span style="display:inline-block;width:1.6em">${icons[states[i]]}</span>${step.label}</li>`).join('');
  const title = failed ? 'Update did not complete' : status === 'succeeded' ? 'Update complete' : 'Updating CtrlBridge';
  const footer = failed ? 'Close' : status === 'succeeded' ? 'Reloading...' : 'Do not close this page. It will reload automatically.';
  overlay.innerHTML = `<div style="background:#1b1f27;border:1px solid #333a46;border-radius:12px;padding:28px 32px;min-width:320px;max-width:440px">` +
    `<h2 style="margin:0 0 4px;font-size:18px">${title}</h2>` +
    `<div style="font-size:13px;opacity:.7;margin-bottom:14px">Version ${escapeNotificationText(version || '')}</div>` +
    (failed ? '' : `<ul style="list-style:none;margin:0 0 14px;padding:0;font-size:14px">${rows}</ul>`) +
    `<div style="font-size:12px;opacity:.75">${escapeNotificationText(failed ? message : footer)}</div>` +
    (failed ? `<button onclick="hideUpdateOverlay()" style="margin-top:14px;padding:6px 14px">Close</button>` : '') +
    `</div>`;
}

window.hideUpdateOverlay = function() {
  const overlay = typeof document !== 'undefined' && document.getElementById ? document.getElementById('updateOverlay') : null;
  if (overlay) overlay.remove();
};

async function pollUpdateJob(id, notifId) {
  if (state.currentUser?.role !== 'admin') {
    NOTIFIER.updatePolling = false;
    return;
  }
  let retry = false;
  try {
    const response = await authFetch('/api/system/update', {cache: 'no-store'});
    if (!response.ok) throw new Error('Updater status unavailable.');
    const {job} = await response.json();
    if (!job || job.id !== id) {
      NOTIFIER.updatePolling = false;
      localStorage.removeItem('updateJob');
      window.hideUpdateOverlay();
      addNotification('error', 'Update status changed', 'Update job no longer matches. Check the server update log.', []);
      return;
    }
    showUpdateOverlay(job.version, job.status, job.message, ['failed', 'rolled_back'].includes(job.status));
    const notif = NOTIFIER.notifications.find(n => n.id === notifId);
    if (notif) {
      notif.title = `Update v${job.version}: ${job.status}`;
      notif.description = job.message;
      updateNotifUI();
    }
    if (['succeeded', 'failed', 'rolled_back'].includes(job.status)) {
      NOTIFIER.updatePolling = false;
      localStorage.removeItem('updateJob');
      if (notif) removeNotification(notifId);
      if (job.status === 'succeeded') {
        setTimeout(() => location.reload(), 2500);
        return;
      }
      addNotification(job.status === 'succeeded' ? 'info' : 'error',
        job.status === 'succeeded' ? 'Update verified' : 'Update did not complete',
        job.message, job.status === 'succeeded' ? [{label: 'Reload Now', onclick: 'reloadPage'}] : []);
      return;
    }
    retry = true;
  } catch (error) {
    const notif = NOTIFIER.notifications.find(n => n.id === notifId);
    if (notif) {
      notif.description = `Waiting for server reconnection. ${error.message}`;
      updateNotifUI();
    }
    retry = true;
  }
  if (retry) setTimeout(() => pollUpdateJob(id, notifId), 2000);
}
