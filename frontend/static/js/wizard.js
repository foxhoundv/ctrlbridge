// CtrlBridge v2027.01.01f — Setup Wizard
// ════════════════════════════════════════════════════════════════════════
// SETUP WIZARD JS
// ════════════════════════════════════════════════════════════════════════
const WIZ = {
  step: 0,
  totalSteps: 5,
  env: null,           // result from /api/setup/detect
  oscTested: false,
  oscOk: false,
  audioToggleUserSet: false,  // true once user has manually touched the toggle
  discoveredWing: null,       // result from /api/setup/discover
  detectedSampleRate: null,
  sampleRateRecording: false,
  rateDetectionId: 0,
  rateDetectionPending: false,
  applying: false,
};

function canAccessWizard() {
  const user = state?.currentUser;
  if (!user) return false;
  if (window.AUTH?.needsSetup === true) return true;
  if (user.role === 'admin') return true;
  return user.permissions?.['settings:all'] === true;
}

async function wizardFetch(url, options = {}) {
  const req = typeof authFetch === 'function' ? authFetch : fetch;
  const resp = await req(url, options);
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    throw new Error(data.detail || `Request failed (${resp.status})`);
  }
  return resp;
}

function applyDiscoveryResultToWizardUI(data) {
  const searching = document.getElementById('wiz-discovery-searching');
  const found = document.getElementById('wiz-discovery-found');
  const manual = document.getElementById('wiz-discovery-manual');
  const notFound = document.getElementById('wiz-notfound-msg');
  if (!searching || !found || !manual || !notFound) return;

  searching.style.display = 'none';
  found.style.display = 'none';
  manual.style.display = 'none';
  notFound.style.display = 'none';

  if (data?.found) {
    WIZ.discoveredWing = data;
    const ipEl = document.getElementById('wiz-ip');
    const portEl = document.getElementById('wiz-port');
    if (ipEl) ipEl.value = data.ip;
    if (portEl) portEl.value = '2223';

    const model = data.model ? ` (${data.model})` : '';
    const fw = data.firmware ? ` · fw ${data.firmware}` : '';
    const nameEl = document.getElementById('wiz-found-name');
    const detailEl = document.getElementById('wiz-found-detail');
    if (nameEl) nameEl.textContent = `${data.name || 'Wing'}${model}`;
    if (detailEl) detailEl.textContent = `IP: ${data.ip}${fw}`;
    found.style.display = 'block';
  } else {
    WIZ.discoveredWing = null;
    notFound.style.display = 'block';
    manual.style.display = 'block';
  }
}

async function runWizardAutoConnect() {
  if (!canAccessWizard()) return null;
  try {
    const preferredIp = document.getElementById('wiz-ip')?.value?.trim() || '';
    const q = preferredIp ? `&preferred_ip=${encodeURIComponent(preferredIp)}` : '';
    const r = await wizardFetch(`/api/setup/discover?t=${Date.now()}${q}`, { cache: 'no-store' });
    const data = await r.json();
    WIZ.discoveredWing = data?.found ? data : null;
    return data;
  } catch (_err) {
    WIZ.discoveredWing = null;
    return null;
  }
}

// Open / close
function openWizard() {
  if (!canAccessWizard()) {
    if (typeof addNotification === 'function') {
      addNotification('auth', 'Access denied', 'You do not have permission to open the setup wizard.', []);
    }
    return;
  }

  document.getElementById('wizardOverlay').classList.add('visible');
  // Always reset wizard navigation state on open so Next/step labels are deterministic.
  WIZ.step = 0;
  WIZ.detectedSampleRate = null;
  WIZ.rateDetectionId++;
  WIZ.rateDetectionPending = false;
  WIZ.sampleRateRecording = false;
  for (let i = 0; i < WIZ.totalSteps; i++) {
    document.getElementById(`panel-${i}`)?.classList.toggle('active', i === 0);
    document.getElementById(`tab-${i}`)?.classList.remove('done');
    document.getElementById(`tab-${i}`)?.classList.toggle('active', i === 0);
  }
  document.getElementById('wizBack').style.visibility = 'hidden';
  document.getElementById('wizStepLabel').textContent = `Step 1 of ${WIZ.totalSteps}`;
  const nextBtn = document.getElementById('wizNext');
  nextBtn.disabled = false;
  nextBtn.textContent = 'Next →';
  nextBtn.className = 'wiz-nav-btn wiz-btn-next';
  nextBtn.onclick = () => wizNav(1);

  syncWizardBodyHeight();
  // Hydrate immediately from cached detection data when available,
  // then always refresh from backend so cards are never stale/blank.
  if (WIZ.env) {
    populateDetection(WIZ.env);
  } else {
    setDetCard('det-status', 'Scanning…', '');
  }
  runDetection();
  // If auto-connect already discovered a Wing, show it immediately.
  // Otherwise run live discovery now.
  if (WIZ.discoveredWing) {
    applyDiscoveryResultToWizardUI(WIZ.discoveredWing);
    syncWizardBodyHeight();
  } else {
    runWingDiscovery();
  }
}

function refreshStatusAfterWizardClose() {
  // Refresh top-bar connection indicators right after wizard dismiss.
  if (typeof fetchAndApplyStatus === 'function') {
    fetchAndApplyStatus();
    setTimeout(fetchAndApplyStatus, 700);
  }

  // Keep Utility status cards in sync when that panel is open.
  if (typeof _loadUtilityStatus === 'function') {
    setTimeout(() => {
      try { _loadUtilityStatus(); } catch (_err) {}
    }, 400);
  }
}

function closeWizard() {
  if (WIZ.applying) return;
  document.getElementById('wizardOverlay').classList.remove('visible');
  refreshStatusAfterWizardClose();
}

// Mark wizard as completed and track in localStorage
async function completeWizard() {
  if (WIZ.applying) return;
  WIZ.applying = true;
  document.getElementById('wizNext').disabled = true;
  document.getElementById('wizBack').disabled = true;
  const applied = await applyConfig();
  WIZ.applying = false;
  document.getElementById('wizNext').disabled = false;
  document.getElementById('wizBack').disabled = false;
  if (!applied) return;
  if (typeof markWizardAsCompleted === 'function') {
    markWizardAsCompleted();
  }
  closeWizard();
  // Show completion notification
  if (typeof addNotification === 'function') {
    addNotification(
      'wizard',
      'Setup Wizard Complete',
      'CtrlBridge is now configured. You can re-open the setup wizard anytime via Setup button.',
      []
    );
  }
}

// Auto-launch if Wing IP is still default or first visit
async function checkAndLaunchWizard() {
  if (!canAccessWizard()) return;

  try {
    const r = await wizardFetch('/api/setup/detect');
    const data = await r.json();
    WIZ.env = data;

    // Check if wizard was already completed
    if (typeof isWizardCompleted === 'function' && isWizardCompleted()) {
      return; // Skip wizard if already completed
    }
   
    const effectiveTarget = data.effective_wing_target || {};
    const ip = effectiveTarget.wing_ip || data.current_env?.WING_IP || '192.168.1.100';
    const hasSavedWingTarget = !!effectiveTarget.persisted;
    const newInstall = !!data.env_matches_example && !hasSavedWingTarget;
    // Launch wizard if still on default IP or no audio configured
    if (newInstall || ip === '192.168.1.100' || !data.compose_audio_enabled) {
      openWizard();   // openWizard also calls runWingDiscovery()
      populateDetection(data);
    }
  } catch(e) {
    // Server not yet reachable (demo mode) — don't open wizard
  }
}

// Nav button: add to topbar
// Setup button is now part of the static topbar HTML

// ── Detection ─────────────────────────────────────────────────────────
async function runDetection() {
  setDetCard('det-status', 'Scanning…', '');
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await wizardFetch('/api/setup/detect', { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    WIZ.env = await r.json();
    populateDetection(WIZ.env);
  } catch(e) {
    if (e.name === 'AbortError') {
      setDetCard('det-status', 'Detection timeout', 'warn');
    } else {
      setDetCard('det-status', 'Server unreachable', 'err');
    }
  }
}

function populateDetection(d) {
  const audioDevices = Array.isArray(d?.audio_devices) ? d.audio_devices : [];
  const sndDevices = Array.isArray(d?.dev_snd_devices) ? d.dev_snd_devices : [];

  setDetCard('det-status', 'Complete', 'ok');
  setDetCard('det-platform', d?.platform || 'linux', d?.platform === 'wsl' ? 'warn' : 'ok');
  setDetCard('det-snd',
    d?.dev_snd_exists ? `${sndDevices.length} devices` : 'Not found',
    d?.dev_snd_exists ? 'ok' : 'warn');
  setDetCard('det-audio',
    audioDevices.length > 0 ? `${audioDevices.length} input(s)` : 'None found',
    audioDevices.length > 0 ? 'ok' : 'warn');
  setDetCard('det-docker', d?.docker_socket ? 'Available' : 'Not mounted', d?.docker_socket ? 'ok' : 'warn');
  setDetCard('det-audiogrp', d?.audio_group ? 'In group' : 'Not in group', d?.audio_group ? 'ok' : 'warn');

  const env = d?.current_env || {};
  setDetCard('cfg-ip',   env.WING_IP       || '192.168.1.100', '');
  setDetCard('cfg-port', env.WING_OSC_PORT || '2223', '');
  setDetCard('cfg-sr',   env.SAMPLE_RATE   || '48000', '');
  setDetCard('cfg-bd',   (env.BIT_DEPTH    || '24') + '-bit', '');

  // Pre-fill network step
  document.getElementById('wiz-ip').value        = env.WING_IP       || '192.168.1.100';
  document.getElementById('wiz-port').value       = env.WING_OSC_PORT || '2223';
  document.getElementById('wiz-localport').value  = env.LOCAL_OSC_PORT|| '2224';

  // Pre-fill recording step
  const srEl = document.getElementById('wiz-sr');
  if (env.SAMPLE_RATE && WIZ.detectedSampleRate === null) {
    srEl.value = env.SAMPLE_RATE;
    // If stored value doesn't match any option, default to 48000
    if (!srEl.value) srEl.value = '48000';
  }
  const bdEl = document.getElementById('wiz-bd');
  if (env.BIT_DEPTH) bdEl.value = env.BIT_DEPTH;
  if (!bdEl.value) bdEl.value = '24';
  const chEl = document.getElementById('wiz-ch');
  if (env.RECORD_CHANNELS) chEl.value = env.RECORD_CHANNELS;
  if (!chEl.value) chEl.value = '48';

  // Audio step
  populateAudioStep({ ...d, audio_devices: audioDevices, dev_snd_devices: sndDevices });
  updateDiskEstimate();
  syncWizardBodyHeight();
}

function setDetCard(id, text, cls) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'detect-card-val' + (cls ? ' ' + cls : '');
}

// ── Audio step ────────────────────────────────────────────────────────
function populateAudioStep(d) {
  const audioDevices = Array.isArray(d?.audio_devices) ? d.audio_devices : [];
  const tog   = document.getElementById('tog-audio');
  const badge = document.getElementById('snd-badge');
  const warn  = document.getElementById('no-snd-warning');
  const list  = document.getElementById('deviceList');

  // Always enable the toggle — user can configure passthrough even before
  // the Wing USB is connected. /dev/snd just tells us the current state.
  tog.disabled = false;

  if (d?.dev_snd_exists) {
    badge.textContent  = 'DETECTED';
    badge.className    = 'wiz-toggle-badge badge-detected';
    warn.style.display = 'none';
  } else {
    badge.textContent  = 'NOT YET';
    badge.className    = 'wiz-toggle-badge badge-na';
    warn.style.display = 'block';
  }

  // Only set the toggle state on the FIRST population (initial detect).
  // On rescan we preserve whatever the user has chosen — indicated by
  // WIZ.audioToggleUserSet being true.
  if (!WIZ.audioToggleUserSet) {
    tog.checked = !!d?.compose_audio_enabled;
  }

  // Device list
  if (audioDevices.length === 0) {
    list.innerHTML = `
      <div class="device-item">
        <div class="device-item-name" style="color:var(--text-muted)">
          No audio input devices detected
        </div>
        <div class="device-item-ch">Connect Wing via USB, then click ↻ Rescan</div>
      </div>`;
  } else {
    list.innerHTML = audioDevices.map((dev, i) => `
      <div class="device-item ${i===0?'selected':''}" onclick="selectDevice(this,${dev.index})">
        <div class="device-item-name">${dev.name}</div>
        <div class="device-item-ch">${dev.max_input_ch}ch · ${dev.default_sr/1000}kHz</div>
      </div>
    `).join('');
  }
}

async function rescanAudio() {
  const list  = document.getElementById('deviceList');
  const badge = document.getElementById('snd-badge');
  list.innerHTML = '<div class="device-item"><div class="device-item-name" style="color:var(--text-muted)"><span class="spinner"></span> Scanning…</div></div>';
  badge.textContent = '…';
  badge.className   = 'wiz-toggle-badge badge-na';
  try {
    const r    = await wizardFetch('/api/setup/detect');
    const data = await r.json();
    WIZ.env    = data;
    populateAudioStep(data);
    // Update the detection step cards too
    populateDetection(data);
  } catch(e) {
    list.innerHTML = '<div class="device-item"><div class="device-item-name" style="color:var(--red)">Rescan failed — server unreachable</div></div>';
  }
}

function selectDevice(el, idx) {
  document.querySelectorAll('.device-item').forEach(d => d.classList.remove('selected'));
  el.classList.add('selected');
}

function onAudioToggle() {
  // Mark that the user has explicitly set this — rescan won't override it
  WIZ.audioToggleUserSet = true;
  updateDiskEstimate();
}

// ── Wing Auto-Discovery ───────────────────────────────────────────────
async function runWingDiscovery() {
  // Show spinner, hide other panels
  document.getElementById('wiz-discovery-searching').style.display = 'block';
  document.getElementById('wiz-discovery-found').style.display    = 'none';
  document.getElementById('wiz-discovery-manual').style.display   = 'none';
  document.getElementById('wiz-notfound-msg').style.display       = 'none';
  WIZ.discoveredWing = null;

  try {
    // The backend uses its own configured WING_IP for unicast discovery.
    const preferredIp = document.getElementById('wiz-ip')?.value?.trim() || '';
    const q = preferredIp ? `&preferred_ip=${encodeURIComponent(preferredIp)}` : '';
    const r    = await wizardFetch(`/api/setup/discover?t=${Date.now()}${q}`, { cache: 'no-store' });
    const data = await r.json();
    applyDiscoveryResultToWizardUI(data);
    syncWizardBodyHeight();
  } catch(e) {
    applyDiscoveryResultToWizardUI({ found: false });
    syncWizardBodyHeight();
  }
}

function rescanWingDiscovery() {
  runWingDiscovery();
}

function showManualEntry() {
  // User chose to enter manually instead of using discovered Wing
  document.getElementById('wiz-discovery-found').style.display   = 'none';
  document.getElementById('wiz-notfound-msg').style.display      = 'none';
  document.getElementById('wiz-discovery-manual').style.display  = 'block';
  syncWizardBodyHeight();
}

async function applyDiscoveredWing() {
  if (!WIZ.discoveredWing) return;
  wizNav(1);
}

// ── OSC Test ──────────────────────────────────────────────────────────
async function testOSC() {
  const ip   = document.getElementById('wiz-ip').value.trim();
  const port = parseInt(document.getElementById('wiz-port').value) || 2223;
  const btn  = document.getElementById('oscTestBtn');
  const res  = document.getElementById('oscTestResult');

  btn.disabled = true;
  res.className = 'wiz-test-result';
  res.innerHTML = '<span class="spinner"></span>Testing…';

  // Update reminder
  document.getElementById('wiz-remind-ip').textContent = ip;
  document.getElementById('wiz-remind-port').textContent =
    document.getElementById('wiz-localport').value || '2224';

  try {
    const r = await wizardFetch('/api/setup/test-osc', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ip, port}),
    });
    const data = await r.json();
    WIZ.oscTested = true;
    WIZ.oscOk = data.success;
    res.textContent = data.message;
    res.className   = 'wiz-test-result ' + (data.success ? 'ok' : 'err');
  } catch(e) {
    res.textContent = 'Could not reach backend server';
    res.className   = 'wiz-test-result err';
  }
  btn.disabled = false;
}

// ── Disk estimate ─────────────────────────────────────────────────────
function updateDiskEstimate() {
  const sr  = parseInt(document.getElementById('wiz-sr')?.value  || 48000);
  const bd  = parseInt(document.getElementById('wiz-bd')?.value  || 24);
  const ch  = parseInt(document.getElementById('wiz-ch')?.value  || 48);
  const bytesPerHour = sr * (bd / 8) * ch * 3600;
  const gb = (bytesPerHour / 1e9).toFixed(1);
  const el = document.getElementById('diskEstimate');
  if (el) el.textContent = `~${gb} GB / hour`;
}
function updateWizardSampleRate() {
  const select = document.getElementById('wiz-sr');
  const status = document.getElementById('wiz-sr-status');
  const warning = document.getElementById('wiz-sr-warning');
  const recording = WIZ.sampleRateRecording || state.recording === true;
  select.disabled = WIZ.detectedSampleRate === null || recording;
  warning.style.display = WIZ.detectedSampleRate !== null &&
    Number(select.value) !== WIZ.detectedSampleRate ? 'block' : 'none';
  if (recording) status.textContent = 'Sample rate cannot be changed while recording.';
  updateDiskEstimate();
}

async function detectWizardSampleRate() {
  const detectionId = ++WIZ.rateDetectionId;
  WIZ.rateDetectionPending = true;
  WIZ.detectedSampleRate = null;
  const select = document.getElementById('wiz-sr');
  const status = document.getElementById('wiz-sr-status');
  document.getElementById('wizNext').disabled = true;
  status.textContent = 'Detecting Wing sample rate…';
  updateWizardSampleRate();
  try {
    const ip = document.getElementById('wiz-ip').value.trim();
    const port = document.getElementById('wiz-port').value || '2223';
    const response = await wizardFetch(`/api/setup/sample-rate?ip=${encodeURIComponent(ip)}&port=${encodeURIComponent(port)}`, {cache: 'no-store'});
    const data = await response.json();
    if (detectionId !== WIZ.rateDetectionId) return;
    WIZ.detectedSampleRate = data.sample_rate;
    WIZ.sampleRateRecording = data.recording;
    select.value = String(data.sample_rate);
    status.textContent = `Detected Wing rate: ${data.sample_rate} Hz (clock: ${data.clock_source}).`;
  } catch (e) {
    if (detectionId !== WIZ.rateDetectionId) return;
    status.textContent = `Could not detect the Wing sample rate: ${e.message}. The existing rate will not be changed.`;
  } finally {
    if (detectionId === WIZ.rateDetectionId) {
      WIZ.rateDetectionPending = false;
      document.getElementById('wizNext').disabled = false;
    }
  }
  updateWizardSampleRate();
}

document.getElementById('wiz-sr')?.addEventListener('change', updateWizardSampleRate);
document.getElementById('wiz-bd')?.addEventListener('change', updateDiskEstimate);
document.getElementById('wiz-ch')?.addEventListener('change', updateDiskEstimate);

// ── Apply ─────────────────────────────────────────────────────────────
async function applyConfig() {
  const log = document.getElementById('applyLog');
  const restart = document.getElementById('restartNotice');
  log.innerHTML = '';

  function logLine(text, cls='') {
    const line = document.createElement('div');
    line.className = cls ? 'log-' + cls : '';
    line.textContent = text;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  logLine('Starting configuration…', 'info');

  const payload = {
    wing_ip:                document.getElementById('wiz-ip').value.trim(),
    wing_osc_port:          parseInt(document.getElementById('wiz-port').value) || 2223,
    local_osc_port:         parseInt(document.getElementById('wiz-localport').value) || 2224,
    bit_depth:              parseInt(document.getElementById('wiz-bd').value) || 24,
    record_channels:        parseInt(document.getElementById('wiz-ch').value) || 48,
    enable_audio_passthrough: document.getElementById('tog-audio').checked,
  };
  if (WIZ.detectedSampleRate !== null) {
    payload.sample_rate = Number(document.getElementById('wiz-sr').value);
    payload.expected_wing_sample_rate = WIZ.detectedSampleRate;
  }

  logLine(`Wing IP → ${payload.wing_ip}:${payload.wing_osc_port}`);
  logLine(`Sample rate → ${payload.sample_rate ?? 'unchanged'} Hz / ${payload.bit_depth}-bit`);
  logLine(`Record channels → ${payload.record_channels}`);
  logLine(`Audio passthrough → ${payload.enable_audio_passthrough ? 'ENABLED' : 'DISABLED'}`);

  try {
    const r = await wizardFetch('/api/setup/apply', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify(payload),
    });
    const data = await r.json();

    if (data.env?.success) {
      logLine('✓ .env configuration written', 'ok');
    } else {
      logLine(`✗ .env write failed: ${data.env?.message}`, 'err');
      return false;
    }

    if (data.audio?.success) {
      const changed = data.audio.changed;
      logLine(`✓ Audio passthrough preference ${changed ? 'updated' : 'unchanged'}`, 'ok');
    } else {
      logLine(`✗ Audio passthrough update failed: ${data.audio?.message}`, 'err');
      return false;
    }

    if (data.osc_client?.success) {
      logLine(`✓ Live OSC client updated → ${payload.wing_ip}:${payload.wing_osc_port}`, 'ok');
    } else {
      logLine(`⚠ OSC client update: ${data.osc_client?.message}`, 'warn');
      return false;
    }

    if (data.restart_required) {
      logLine('⚠ Container restart required to activate audio changes', 'warn');
      restart.classList.add('visible');
    } else {
      logLine('✓ All changes applied. No restart needed.', 'ok');
      logLine('Setup complete! You can close this wizard.', 'info');
    }

    // Update topbar connection fields
    document.getElementById('wingIP').value   = payload.wing_ip;
    document.getElementById('wingPort').value = payload.wing_osc_port;
    if (typeof fetchAndApplyStatus === 'function') {
      setTimeout(fetchAndApplyStatus, 250);
    }

  } catch(e) {
    logLine(`✗ Apply failed: ${e.message}`, 'err');
    syncWizardBodyHeight();
    return false;
  }
  syncWizardBodyHeight();
  return true;
}

function syncWizardBodyHeight() {
  const body = document.querySelector('.wizard-body');
  const panels = Array.from(document.querySelectorAll('.wizard-panel'));
  if (!body || panels.length === 0) return;

  let maxHeight = 0;
  panels.forEach((panel) => {
    const prevDisplay = panel.style.display;
    const prevVisibility = panel.style.visibility;
    const prevPosition = panel.style.position;

    panel.style.display = 'block';
    panel.style.visibility = 'hidden';
    panel.style.position = 'absolute';
    maxHeight = Math.max(maxHeight, panel.scrollHeight);

    panel.style.display = prevDisplay;
    panel.style.visibility = prevVisibility;
    panel.style.position = prevPosition;
  });

  if (maxHeight > 0) {
    body.style.minHeight = `${maxHeight}px`;
  }
}

async function triggerRestart() {
  const btn = document.getElementById('restartBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Restarting…';

  try {
    const r = await wizardFetch('/api/setup/restart', { method: 'POST' });
    const data = await r.json();
    const log = document.getElementById('applyLog');
    if (data.success) {
      log.innerHTML += '<div class="log-ok">✓ Restart initiated — page will reload in 8 seconds…</div>';
      setTimeout(() => location.reload(), 8000);
    } else {
      log.innerHTML += `<div class="log-warn">⚠ Auto-restart failed: ${data.message}</div>`;
      log.innerHTML += `<div class="log-info">Run manually: <code>docker compose restart ctrlbridge</code></div>`;
      btn.disabled = false;
      btn.textContent = '⟳ Retry Restart';
    }
  } catch(e) {
    document.getElementById('applyLog').innerHTML +=
      '<div class="log-warn">⚠ Could not contact server — the restart may be in progress. Reloading…</div>';
    setTimeout(() => location.reload(), 5000);
  }
}

async function checkUpdatesNowFromWizard() {
  const btn = document.getElementById('wizUpdateCheckBtn');
  const res = document.getElementById('wizUpdateCheckResult');
  if (!btn || !res) return;

  btn.disabled = true;
  res.className = 'wiz-test-result';
  res.innerHTML = '<span class="spinner"></span>Checking GitHub now…';

  try {
    if (typeof manualUpdateCheck !== 'function') {
      throw new Error('Update checker is unavailable');
    }

    const out = await manualUpdateCheck();
    if (!out.ok) {
      res.textContent = out.message || 'Update check failed';
      res.className = 'wiz-test-result err';
    } else if (out.hasUpdate) {
      res.textContent = `Update available: v${out.latestVersion}`;
      res.className = 'wiz-test-result ok';
    } else {
      res.textContent = `No update available (current v${out.currentVersion})`;
      res.className = 'wiz-test-result ok';
    }
  } catch (e) {
    res.textContent = `Update check failed: ${e.message}`;
    res.className = 'wiz-test-result err';
  }

  btn.disabled = false;
}

// ── Step navigation ────────────────────────────────────────────────────
function wizNav(dir) {
  const newStep = WIZ.step + dir;
  if (newStep < 0 || newStep >= WIZ.totalSteps) return;
  if (dir > 0 && WIZ.step === 3 && WIZ.rateDetectionPending) return;
  if (dir < 0 && WIZ.step === 3) {
    WIZ.rateDetectionId++;
    WIZ.rateDetectionPending = false;
    document.getElementById('wizNext').disabled = false;
  }

  // Leave current
  document.getElementById(`panel-${WIZ.step}`).classList.remove('active');
  document.getElementById(`tab-${WIZ.step}`).classList.remove('active');
  document.getElementById(`tab-${WIZ.step}`).classList.add('done');

  WIZ.step = newStep;

  document.getElementById(`panel-${WIZ.step}`).classList.add('active');
  document.getElementById(`tab-${WIZ.step}`).classList.add('active');
  document.getElementById(`tab-${WIZ.step}`).classList.remove('done');

  // Re-run network discovery whenever entering Network step
  if (WIZ.step === 1) {
    runWingDiscovery();
  }
  if (WIZ.step === 3) detectWizardSampleRate();
  if (WIZ.step === 4) {
    document.getElementById('applyLog').textContent = 'Select Close to apply your settings.';
  }

  // Footer
  document.getElementById('wizBack').style.visibility = WIZ.step === 0 ? 'hidden' : 'visible';
  document.getElementById('wizStepLabel').textContent = `Step ${WIZ.step+1} of ${WIZ.totalSteps}`;

  const nextBtn = document.getElementById('wizNext');
  if (WIZ.step === WIZ.totalSteps - 1) {
    nextBtn.textContent = 'Close ✓';
    nextBtn.className = 'wiz-nav-btn wiz-btn-finish';
    nextBtn.onclick = completeWizard;
  } else {
    nextBtn.textContent = 'Next →';
    nextBtn.className = 'wiz-nav-btn wiz-btn-next';
    nextBtn.onclick = () => wizNav(1);
  }

  syncWizardBodyHeight();
}

// Init footer state
document.getElementById('wizBack').style.visibility = 'hidden';
window.addEventListener('load', syncWizardBodyHeight);
window.runWizardAutoConnect = runWizardAutoConnect;