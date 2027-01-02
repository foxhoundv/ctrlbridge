// CtrlBridge v2027.01.01d — WebSocket, OSC, Wing Status, Message Handler, Clock, Touch, Init
// ── WEBSOCKET AUTO-CONNECT ───────────────────────────
// The WebSocket to our backend opens automatically on page load.
// The backend's wing_probe_loop() handles Wing connectivity and broadcasts
// wing_status messages which applyWingStatus() applies to the UI.
// The Connect button is kept for manual re-trigger / force reconnect.

let wsReconnectTimer = null;
let wsAllowReconnect = true;
let _wsSessionId = '';
const _wsSeq = { control: 0, meters: 0, status: 0 };
let _wsResyncInFlight = false;
const _wsGapWarnAt = { control: 0, meters: 0, status: 0 };
const _isLocalDevHost = /^(localhost|127\.0\.0\.1|::1)$/i.test(location.hostname);
const _meterGapLogPref = localStorage.getItem('wing.logMeterSequenceGaps');
const _logMeterSequenceGaps = _meterGapLogPref === null ? _isLocalDevHost : _meterGapLogPref === '1';

function _resetWsSeqState(sessionId = '') {
  _wsSessionId = sessionId || _wsSessionId || '';
  _wsSeq.control = 0;
  _wsSeq.meters = 0;
  _wsSeq.status = 0;
}

async function _requestStateSnapshot(reason = 'sequence_gap') {
  if (_wsResyncInFlight) return;
  if (!state.authToken) return;
  _wsResyncInFlight = true;
  try {
    const url = `/api/state/snapshot?reason=${encodeURIComponent(reason)}`;
    const snapshotRes = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${state.authToken}` },
      credentials: 'same-origin',
    });
    if (!snapshotRes.ok) throw new Error(`snapshot HTTP ${snapshotRes.status}`);
    const data = await snapshotRes.json();
    if (data?.session_id) {
      _resetWsSeqState(String(data.session_id));
    }
    if (data?.stream_seq && typeof data.stream_seq === 'object') {
      _wsSeq.control = Number(data.stream_seq.control || 0);
      _wsSeq.meters = Number(data.stream_seq.meters || 0);
      _wsSeq.status = Number(data.stream_seq.status || 0);
    }
    if (data?.snapshot) handleServerMessage(data.snapshot);
    if (data?.wing_status) handleServerMessage(data.wing_status);
    if (data?.fx_snapshot) handleServerMessage(data.fx_snapshot);
    if (data?.io_snapshot) handleServerMessage(data.io_snapshot);
    console.info('[CtrlBridge] Snapshot resync complete:', reason);
  } catch (err) {
    console.warn('[CtrlBridge] Snapshot resync failed:', err);
  } finally {
    _wsResyncInFlight = false;
  }
}

function _messageStream(msg) {
  if (msg?.stream) return msg.stream;
  if (msg?.type === 'meters') return 'meters';
  if (msg?.type === 'wing_status' || msg?.type === 'setup_applied' || msg?.type === 'resync_required') return 'status';
  return 'control';
}

function _shouldProcessMessage(msg) {
  const stream = _messageStream(msg);
  const seq = Number(msg?.seq || 0);
  const incomingSession = (msg?.session_id || '').toString();

  if (incomingSession && incomingSession !== _wsSessionId) {
    _resetWsSeqState(incomingSession);
    _requestStateSnapshot('session_rollover');
    if (msg?.type !== 'snapshot' && msg?.type !== 'wing_status') {
      return false;
    }
  }

  if (!seq) return true;
  const last = Number(_wsSeq[stream] || 0);
  if (seq <= last) return false;
  if (last > 0 && seq > last + 1) {
    const now = Date.now();
    const warnEveryMs = stream === 'meters' ? 15000 : 5000;
    if (now - Number(_wsGapWarnAt[stream] || 0) >= warnEveryMs) {
      if (stream === 'meters') {
        if (_logMeterSequenceGaps) {
          console.info(`[CtrlBridge] ${stream} sequence gap: expected ${last + 1}, got ${seq} (continuing)`);
        }
      } else {
        console.warn(`[CtrlBridge] ${stream} sequence gap: expected ${last + 1}, got ${seq}`);
      }
      _wsGapWarnAt[stream] = now;
    }

    // Meters are high-rate and can drop frames under load/network jitter.
    // Accept the newest frame and continue without forcing a full snapshot.
    if (stream === 'meters') {
      _wsSeq[stream] = seq;
      return true;
    }

    _requestStateSnapshot(`${stream}_gap_${last + 1}_to_${seq}`);
    return false;
  }
  _wsSeq[stream] = seq;
  return true;
}

function connectWebSocket() {
  if (!state.authToken) return;
  if (state.ws && state.ws.readyState <= 1) return;  // already open/connecting
  try {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${scheme}://${location.host}/ws?token=${encodeURIComponent(state.authToken)}`;
    state.ws = new WebSocket(wsUrl);
    state.ws.onopen = () => {
      renderInputSelect();
      _resetWsSeqState('');
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }
      console.log('[CtrlBridge] WebSocket connected to backend');
      document.getElementById('wsDot')?.classList.remove('offline');
      const lbl = document.getElementById('wsLabel');
      if (lbl) lbl.textContent = 'Server Online';
      // Immediately fetch current Wing status — don't wait for next probe cycle
      fetchAndApplyStatus();
    };
    state.ws.onclose = () => {
      state.ws = null;
      renderInputSelect();
      document.getElementById('wsDot')?.classList.add('offline');
      const lbl = document.getElementById('wsLabel');
      if (!state.authToken || !wsAllowReconnect) {
        if (lbl) lbl.textContent = 'Sign in required';
        return;
      }
      console.warn('[CtrlBridge] WebSocket closed — retrying in 3s');
      if (lbl) lbl.textContent = 'Server Offline';
      wsReconnectTimer = setTimeout(connectWebSocket, 3000);  // auto-reconnect
    };
    state.ws.onerror = (e) => console.warn('[WS error]', e);
    state.ws.onmessage = (evt) => {
      try { handleServerMessage(JSON.parse(evt.data)); }
      catch(e) { console.warn('WS parse error', e); }
    };
  } catch(e) { console.warn('WebSocket failed:', e); }
}

function shutdownAuthenticatedWebSocket() {
  _resetWsSeqState('');
  wsAllowReconnect = false;
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  const socket = state.ws;
  state.ws = null;
  if (socket && socket.readyState <= 1) {
    socket.close();
  }
  document.getElementById('wsDot')?.classList.add('offline');
  const lbl = document.getElementById('wsLabel');
  if (lbl) lbl.textContent = 'Sign in required';
}

function reconnectAuthenticatedWebSocket() {
  _resetWsSeqState('');
  wsAllowReconnect = true;
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  const socket = state.ws;
  if (socket && socket.readyState <= 1) {
    socket.close();
    return;
  }
  connectWebSocket();
}

function toggleConnect() {
  // Manual button: override Wing IP/port from the UI fields and
  // send a re-configure request to the backend, then wait for probe result
  const ip   = document.getElementById('wingIP')?.value.trim();
  const port = parseInt(document.getElementById('wingPort')?.value) || 2223;
  if (!ip) return;

  // Push new config to backend via REST
  fetch('/api/setup/apply', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ wing_ip: ip, wing_osc_port: port }),
  }).then(r => r.json()).then(d => {
    console.log('[CtrlBridge] Config applied', d);
    // Immediately refresh status display — new IP takes effect right away
    setTimeout(fetchAndApplyStatus, 800);
  }).catch(e => console.warn('Config apply failed', e));

  // Show "probing…" state
  const oscLabel = document.getElementById('oscLabel');
  if (oscLabel) oscLabel.textContent = 'Probing Wing…';
}

// ── WING CONNECTION STATUS ───────────────────────────

// Poll /api/status immediately on load/reconnect — don't wait for probe loop
async function fetchAndApplyStatus() {
  try {
    const r    = await fetch('/api/status');
    const data = await r.json();
    applyWingStatus(data.wing_connected, data.wing_ip, data.wing_port, data.wing_target_source, data.wing_model);
    const ipEl   = document.getElementById('wingIP');
    const portEl = document.getElementById('wingPort');
    if (ipEl   && data.wing_ip)   ipEl.value   = data.wing_ip;
    if (portEl && data.wing_port) portEl.value = data.wing_port;
  } catch(e) {
    console.warn('[CtrlBridge] Could not fetch status:', e);
  }
}

function applyWingStatus(connected, ip, port, source, model) {
  state.connected = connected;
  renderInputSelect();
  const prevModel = state.wingModel;
  if (model) state.wingModel = model;
  if (model && model !== prevModel && typeof routingHandleWingModelChange === 'function') {
    routingHandleWingModelChange();
  }
  state.wingTargetSource = source || state.wingTargetSource || '';

  const srcLabel = state.wingTargetSource
    ? ` · ${String(state.wingTargetSource).replace(/_/g, ' ')}`
    : '';

  const oscDot   = document.getElementById('oscDot');
  const oscLabel = document.getElementById('oscLabel');
  const wsDot    = document.getElementById('wsDot');
  const wsLabel  = document.getElementById('wsLabel');
  const btn      = document.getElementById('connectBtn');

  if (connected) {
    oscDot?.classList.remove('offline');
    if (oscLabel) oscLabel.textContent = `OSC Connected · ${ip}${srcLabel}`;
    wsDot?.classList.remove('offline');
    if (wsLabel) wsLabel.textContent = 'Wing Active';
    if (btn) { btn.textContent = 'Disconnect'; btn.classList.add('connected'); }
    // Update IP/port fields to match what backend is using
    const ipEl   = document.getElementById('wingIP');
    const portEl = document.getElementById('wingPort');
    if (ipEl   && ip)   ipEl.value   = ip;
    if (portEl && port) portEl.value = port;
  } else {
    oscDot?.classList.add('offline');
    if (oscLabel) oscLabel.textContent = `Wing Unreachable${srcLabel}`;
    wsDot?.classList.add('offline');
    if (wsLabel) wsLabel.textContent = 'Waiting for Wing…';
    if (btn) { btn.textContent = 'Connect'; btn.classList.remove('connected'); }
  }
}

// ── WING OSC PATH HELPERS (correct Wing protocol) ───
// Wing uses /ch/{n}/fdr  NOT /ch/01/mix/fader (that's X32)
// Wing uses /ch/{n}/mute NOT /ch/01/mix/on
// Wing pan: -100 to +100; mute: "ON"=unmuted "OFF"=muted
const WING = {
  fader:     (ch) => `/ch/${ch}/fdr`,
  mute:      (ch) => `/ch/${ch}/mute`,
  pan:       (ch) => `/ch/${ch}/pan`,
  busFader:  (b)  => `/bus/${b}/fdr`,
  mainFader: (n)  => `/main/${n||1}/fdr`,   // main 1 = L/R stereo
  subscribe: '/*S',   // correct Wing subscription command
};

// ── OSC SEND (via WebSocket to backend) ─────────────
function sendOSC(path, value) {
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'osc', path, value }));
  console.log(`[OSC] ${path} = ${value}`);
}
function renderInputSelect() {
  const user = state.currentUser;
  const permissions = user?.permissions || {};
  const canChange = user?.role === 'admin' || permissions['mixer:all'] === true || permissions['routing:change'] === true;
  const known = typeof state.inputAltSelected === 'boolean';
  const disabled = !state.connected || !state.ws || state.ws.readyState !== 1 || !canChange || !known;
  const slider = document.getElementById('inputSelectSlider');
  if (slider) {
    slider.classList.toggle('alt-selected', state.inputAltSelected === true);
    slider.classList.toggle('unknown', !known);
    slider.classList.toggle('disabled', disabled);
  }
  for (const [id, alt] of [['inputSelectMain', false], ['inputSelectAlt', true]]) {
    const button = document.getElementById(id);
    if (!button) continue;
    const active = state.inputAltSelected === alt;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = disabled;
  }
}

function selectInputSource(alt) {
  const user = state.currentUser;
  const permissions = user?.permissions || {};
  if (!state.connected || !state.ws || state.ws.readyState !== 1 ||
      !(user?.role === 'admin' || permissions['mixer:all'] === true || permissions['routing:change'] === true)) return;
  sendOSC('/io/altsw', alt ? 1 : 0);
}
function sendFader(strip, ch, val) {
  // strip = 'ch'|'aux'|'bus'|'main'|'mtx'|'dca'
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'fader', strip: strip||'ch', ch: String(ch), value: val }));
}
function sendMute(strip, ch, muted) {
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'mute', strip: strip||'ch', ch, value: muted }));
}
function sendMuteToggle(strip, ch) {
  // Efficient toggle — Wing handles 0↔1 flip with integer -1
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'mute_toggle', strip: strip||'ch', ch }));
}
function sendPan(strip, ch, val) {
  // val = -1.0..1.0 from UI; backend sends *100 to Wing (-100..100)
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'pan', strip: strip||'ch', ch, value: val }));
}

const DEEP_QUERY_BUFFER_TYPES = new Set([
  'input_options',
  'icon',
  'color',
  'insert',
  'eq_on',
  'eq_band',
  'dyn',
  'gate',
  'send',
  'solo_config',
]);

// ── HANDLE SERVER → BROWSER MESSAGES ───────────────
function handleServerMessage(msg) {
  if (!_shouldProcessMessage(msg)) return;

  const type = msg.type;

  if (type === 'resync_required') {
    _requestStateSnapshot(msg.reason || 'backend_resync_required');
    return;
  }

  if (type === 'deep_query_batch') {
    const batch = Array.isArray(msg.messages) ? msg.messages : [];
    const wasDeepQueryActive = !!state.deepQueryActive;
    state.deepQueryActive = false;
    for (const entry of batch) {
      handleServerMessage(entry);
    }
    state.deepQueryActive = wasDeepQueryActive;
    renderCurrentStrips();
    return;
  }

  if (type === 'deep_query') {
    if (msg.status === 'start') {
      state.deepQueryActive = true;
      state.deepQueryBuffer = [];
    } else if (msg.status === 'complete') {
      const buffered = Array.isArray(state.deepQueryBuffer) ? state.deepQueryBuffer : [];
      state.deepQueryActive = false;
      state.deepQueryBuffer = [];
      for (const bufferedMsg of buffered) {
        handleServerMessage(bufferedMsg);
      }
      renderCurrentStrips();
    }
    return;
  }

  if (state.deepQueryActive && DEEP_QUERY_BUFFER_TYPES.has(type)) {
    if (!Array.isArray(state.deepQueryBuffer)) {
      state.deepQueryBuffer = [];
    }
    state.deepQueryBuffer.push(msg);
    return;
  }

  if (type === 'fx_snapshot') {
    if (typeof fxApplySnapshot === 'function') fxApplySnapshot(msg);
    return;
  }

  if (type === 'fx_slot_update') {
    if (typeof fxApplySlotUpdate === 'function') fxApplySlotUpdate(msg);
    return;
  }

  if (type === 'fx_route_update') {
    if (typeof fxApplySlotUpdate === 'function') fxApplySlotUpdate(msg);
    return;
  }

  if (type === 'input_select' || type === 'io_snapshot') {
    state.inputAltSelected = typeof msg.alt_selected === 'boolean' ? msg.alt_selected : null;
    renderInputSelect();
    if (type === 'input_select') return;
  }
  if (type === 'io_snapshot' || type === 'io_update' || type === 'ch_in_conn') {
    if (typeof routingHandleMessage === 'function') routingHandleMessage(msg);
    return;
  }

  if (type === 'snapshot') {
    // Full mixer snapshot on connect — populate all strip arrays from Wing state
    const sectionMap = {
      channels: {arr: state.channels, type:'ch'},
      aux:      {arr: state.aux,      type:'aux'},
      buses:    {arr: state.buses,    type:'bus'},
      main:     {arr: state.mains,    type:'main'},
      matrix:   {arr: state.matrix,   type:'matrix'},
      dca:      {arr: state.dca,      type:'dca'},
    };
    const sectionAliases = {
      channels: ['channels', 'ch'],
      aux:      ['aux'],
      buses:    ['buses', 'bus'],
      main:     ['main', 'mains'],
      matrix:   ['matrix', 'mtx'],
      dca:      ['dca'],
    };
    Object.entries(sectionMap).forEach(([section, {arr, type:stype}]) => {
      const aliasKeys = sectionAliases[section] || [section];
      let data = {};
      for (const key of aliasKeys) {
        if (msg.mixer?.[key] && typeof msg.mixer[key] === 'object') {
          data = msg.mixer[key];
          break;
        }
      }
      Object.entries(data).forEach(([ch, d]) => {
        const i = parseInt(ch) - 1;
        if (i < 0 || i >= arr.length) return;
        if (d.fader      !== undefined) arr[i].fader      = d.fader;
        if (d.mute       !== undefined) arr[i].muted      = d.mute;
        if (d.pan        !== undefined) arr[i].pan        = d.pan;
        if (d.name       !== undefined && d.name !== null) arr[i].name = String(d.name);
        if (d.solo       !== undefined) arr[i].solo       = d.solo;
        if (d.gateActive !== undefined) arr[i].gateActive = d.gateActive;
        if (d.dynActive  !== undefined) arr[i].dynActive  = d.dynActive;
        // Input options
        const boolKeys = ['phantom','invert','locut','hicut','tilt','delay'];
        boolKeys.forEach(k => { if (d[k] !== undefined) arr[i][k] = d[k]; });
        const numKeys  = ['gain','trim','locut_freq','hicut_freq','delay_time'];
        numKeys.forEach(k => { if (d[k] !== undefined) arr[i][k] = d[k]; });
        // Icon, color, inserts, EQ, dynamics, gate, sends
        if (d.iconId    !== undefined) arr[i].iconId    = d.iconId;
        if (d.icon      !== undefined) arr[i].iconId    = d.icon;
        if (d.colorIdx  !== undefined) arr[i].colorIdx  = d.colorIdx;
        if (d.color     !== undefined) arr[i].colorIdx  = d.color;
        if (section === 'channels' && d.in_conn !== undefined) arr[i].in_conn = d.in_conn;
        if (section === 'channels' && d.in_alt_selected !== undefined) arr[i].in_alt_selected = d.in_alt_selected;
        if (d.ins1      !== undefined) arr[i].ins1      = d.ins1;
        if (d.ins2      !== undefined) arr[i].ins2      = d.ins2;
        if (d.eq        !== undefined) arr[i].eq        = d.eq;
        if (d.dyn       !== undefined) {
          arr[i].dyn       = d.dyn;
          // LED tracks ON/OFF state (not momentary activity).
          arr[i].dynActive = d.dyn?.on ? 1 : 0;
        }
        if (d.gate      !== undefined) {
          arr[i].gate      = d.gate;
          // LED tracks ON/OFF state (not momentary activity).
          arr[i].gateActive = d.gate?.on ? 1 : 0;
        }
        if (d.sends     !== undefined) arr[i].sends     = d.sends;
        if (d.mainSends !== undefined) arr[i].mainSends = d.mainSends;
      });
    });
    if (typeof routingSyncChannelSnapshot === 'function') routingSyncChannelSnapshot();
    if (msg.mixer?.solo_config && typeof msg.mixer.solo_config === 'object') {
      state.soloConfig = {
        mode: msg.mixer.solo_config.mode || 'normal',
        dim_level: Number(msg.mixer.solo_config.dim_level ?? -12),
        mono: !!msg.mixer.solo_config.mono,
        flip: !!msg.mixer.solo_config.flip,
        tap: msg.mixer.solo_config.tap || 'ch',
      };
      if (typeof refreshSoloConfigUI === 'function') refreshSoloConfigUI();
    }
    // Re-render current layer to reflect new values
    renderCurrentStrips();
  } else if (type === 'meters') {
    // Real hardware VU levels from Wing binary meter protocol
    // msg.levels: { "ch-1": 0.75, "aux-1": 0.4, "bus-1": 0.6, ... }
    applyMeterValues(msg.levels || msg.channels || {});
    if (typeof routingHandleMeters === 'function') routingHandleMeters(msg.levels || msg.channels || {});
  } else if (type === 'fader') {
    const sectionMap = {ch:'channels',aux:'aux',bus:'buses',main:'mains',mtx:'matrix',dca:'dca'};
    const arrKey = sectionMap[msg.strip] || 'channels';
    const i = parseInt(msg.ch) - 1;
    if (i >= 0 && state[arrKey]?.[i]) {
      const key = `${msg.strip}-${msg.ch}`;
      // Suppress incoming push if user is currently dragging this fader
      if (typeof activeDrags !== 'undefined' && activeDrags.has(key)) return;
      state[arrKey][i].fader = msg.value;
      // Fast in-place DOM update for smooth fader movement
      const fill   = document.getElementById(`fader-fill-${key}`);
      const handle = document.getElementById(`fader-handle-${key}`);
      const dbEl   = document.getElementById(`fader-db-${key}`);
      if (fill)   { fill.style.height   = (msg.value * 100) + '%'; }
      if (handle) { handle.style.bottom = `calc(${msg.value * 100}% - 7px)`; }
      if (dbEl)   { dbEl.textContent    = faderToDb(msg.value); }
      // If no DOM element found, strip isn't rendered — refresh it
      if (!fill) refreshStripIfVisible(msg.strip, parseInt(msg.ch));
    }
  } else if (type === 'mute') {
    const sectionMap = {ch:'channels',aux:'aux',bus:'buses',main:'mains',mtx:'matrix',dca:'dca'};
    const arrKey = sectionMap[msg.strip] || 'channels';
    const i = parseInt(msg.ch) - 1;
    if (i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i].muted = msg.value;
      const key     = `${msg.strip}-${msg.ch}`;
      const stripEl = document.getElementById(`strip-${key}`);
      if (stripEl) {
        stripEl.classList.toggle('muted', msg.value);
        stripEl.querySelector('.mute-btn')?.classList.toggle('active', msg.value);
      } else {
        refreshStripIfVisible(msg.strip, parseInt(msg.ch));
      }
      if (msg.value) meterTargets[key] = 0;
    }
  } else if (type === 'pan') {
    const sectionMap = {ch:'channels',aux:'aux',bus:'buses',main:'mains',mtx:'matrix'};
    const arrKey = sectionMap[msg.strip] || 'channels';
    const i = parseInt(msg.ch) - 1;
    if (i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i].pan = msg.value;
      const knob = document.getElementById(`pan-${msg.strip}-${msg.ch}`);
      if (knob) { knob.style.transform = `rotate(${msg.value * 135}deg)`; }
      else      { refreshStripIfVisible(msg.strip, parseInt(msg.ch)); }
    }
  } else if (type === 'wing_status') {
    // Auto-connection status from backend probe loop
    applyWingStatus(msg.connected, msg.wing_ip, msg.wing_port, msg.wing_target_source, msg.wing_model);

  } else if (type === 'input_options') {
    // Physical Wing change to gain, trim, phantom, locut, hicut, delay, invert
    const smap = {ch:'channels', aux:'aux'};
    const arrKey = smap[msg.strip];
    const i = parseInt(msg.ch) - 1;
    if (arrKey && i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i][msg.key] = msg.value;
      // If channel settings panel is open for this strip, refresh input section
      if (typeof _csSection !== 'undefined' && _csSection === 'gain'
          && _csStripType === msg.strip && _csId === parseInt(msg.ch)) {
        const el = document.getElementById('chSettingsContent');
        if (el) _csShowSection('gain');
      }
      // Refresh the nav rail thumb if ch-settings is open for this strip
      if (typeof _csStripType !== 'undefined'
          && _csStripType === msg.strip && _csId === parseInt(msg.ch)) {
        _csRenderNavRail();
      }
    }

  } else if (type === 'icon') {
    const smap = {ch:'channels', aux:'aux'};
    const arrKey = smap[msg.strip];
    const i = parseInt(msg.ch) - 1;
    if (arrKey && i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i].iconId = msg.value;
      state[arrKey][i].icon = msg.value;
      if (typeof refreshStripIfVisible === 'function') {
        refreshStripIfVisible(msg.strip, parseInt(msg.ch));
      }
      if (typeof _csStripType !== 'undefined'
          && _csStripType === msg.strip && _csId === parseInt(msg.ch)) {
        _csRenderNavRail();
      }
    }

  } else if (type === 'color') {
    const smap = {ch:'channels', aux:'aux'};
    const arrKey = smap[msg.strip];
    const i = parseInt(msg.ch) - 1;
    if (arrKey && i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i].colorIdx = msg.value;
      state[arrKey][i].color = msg.value;
      // Update the color bar on the strip itself
      const bar = document.querySelector(`#strip-${msg.strip}-${msg.ch} .ch-color-bar`);
      if (bar && typeof CS_COLORS !== 'undefined') bar.style.background = CS_COLORS[msg.value % CS_COLORS.length] || '#e8820a';
      if (msg.strip === 'ch' && typeof routingHandleChannelAppearance === 'function') routingHandleChannelAppearance(msg.ch);
    }

  } else if (type === 'insert') {
    const smap = {ch:'channels', aux:'aux'};
    const arrKey = smap[msg.strip];
    const i = parseInt(msg.ch) - 1;
    if (arrKey && i >= 0 && state[arrKey]?.[i]) {
      const slot = `ins${msg.slot}`;
      state[arrKey][i][slot] = state[arrKey][i][slot] || {};
      state[arrKey][i][slot][msg.key] = msg.value;
      if (typeof _csSection !== 'undefined'
          && (_csSection === `insert${msg.slot}`)
          && _csStripType === msg.strip && _csId === parseInt(msg.ch)) {
        const el = document.getElementById('chSettingsContent');
        if (el) _csShowSection(_csSection);
      }
    }

  } else if (type === 'main_fader') {
    const fill   = document.getElementById('fader-fill-master');
    const handle = document.getElementById('fader-handle-master');
    const dbEl   = document.getElementById('fader-db-master');
    if (fill)   fill.style.height   = (msg.value * 100) + '%';
    if (handle) handle.style.bottom = `calc(${msg.value * 100}% - 7px)`;
    if (dbEl)   dbEl.textContent    = faderToDb(msg.value);
  } else if (type === 'name') {
    const sectionMap = {ch:'channels',aux:'aux',bus:'buses',main:'mains',mtx:'matrix',dca:'dca'};
    const arrKey = sectionMap[msg.strip];
    if (arrKey) {
      const i = parseInt(msg.ch) - 1;
      if (i >= 0 && state[arrKey]?.[i]) {
        const newName = (msg.value !== undefined && msg.value !== null)
          ? String(msg.value)
          : state[arrKey][i].name;
        state[arrKey][i].name = newName;
        if (msg.strip === 'ch' && typeof routingHandleChannelAppearance === 'function') routingHandleChannelAppearance(msg.ch);
        const nameEl = document.getElementById(`name-${msg.strip}-${msg.ch}`);
        if (nameEl) { nameEl.textContent = newName; }
        else        { refreshStripIfVisible(msg.strip, parseInt(msg.ch)); }
      }
    }
    if (msg.strip === state.selectedStripType &&
        parseInt(msg.ch) - 1 === state.selectedChannel) {
      if (msg.value !== undefined && msg.value !== null) {
        document.getElementById('detailTitle').textContent = String(msg.value);
      }
    }
  } else if (type === 'solo') {
    const smap = {ch:'channels',aux:'aux',bus:'buses',main:'mains',mtx:'matrix',dca:'dca'};
    const arrKey = smap[msg.strip] || 'channels';
    const i = parseInt(msg.ch) - 1;
    if (i >= 0 && state[arrKey]?.[i]) {
      state[arrKey][i].solo = msg.value;
      const soloBtn = document.getElementById(`strip-${msg.strip}-${msg.ch}`)
                               ?.querySelector('.solo-btn');
      if (soloBtn) { soloBtn.classList.toggle('active', msg.value); }
      else         { refreshStripIfVisible(msg.strip, parseInt(msg.ch)); }
    }
  } else if (type === 'solo_config') {
    if (msg.solo_config && typeof msg.solo_config === 'object') {
      state.soloConfig = {
        mode: msg.solo_config.mode || 'normal',
        dim_level: Number(msg.solo_config.dim_level ?? -12),
        mono: !!msg.solo_config.mono,
        flip: !!msg.solo_config.flip,
        tap: msg.solo_config.tap || 'ch',
      };
      if (typeof refreshSoloConfigUI === 'function') refreshSoloConfigUI();
      if (typeof _csSection !== 'undefined' && typeof _csHomeTab !== 'undefined'
          && _csSection === 'home' && _csHomeTab === 'solo') {
        const body = document.getElementById('csHomeBody');
        if (body && typeof _csRefreshSoloHomeTab === 'function') {
          _csRefreshSoloHomeTab();
        }
      }
    }
  } else if (type === 'eq_on') {
    const smap = {ch:'channels',aux:'aux',bus:'buses',main:'mains'};
    const arr = state[smap[msg.strip]];
    if (arr) {
      const ch = arr[parseInt(msg.ch)-1];
      if (ch) { ch.eq = ch.eq || {}; ch.eq.on = msg.value; }
    }
    if (msg.strip===state.selectedStripType && parseInt(msg.ch)-1===state.selectedChannel) {
      const badge = document.getElementById('eq-on-badge');
      if (badge) { badge.textContent=msg.value?'ON':'OFF';
        badge.style.color=msg.value?'var(--cyan)':'var(--text-muted)'; }
    }
  } else if (type === 'eq_band') {
    const smap = {ch:'channels',aux:'aux',bus:'buses',main:'mains'};
    const arr = state[smap[msg.strip]];
    if (arr) {
      const ch = arr[parseInt(msg.ch)-1];
      if (ch) {
        ch.eq = ch.eq || {on:false, bands:[]};
        while (ch.eq.bands.length < msg.band) ch.eq.bands.push({g:0,f:1000,q:0.7});
        ch.eq.bands[msg.band-1][msg.attr] = msg.value;
      }
    }
    // Refresh detail panel if this channel is selected
    if (msg.strip===state.selectedStripType && parseInt(msg.ch)-1===state.selectedChannel) {
      const layer = LAYERS[state.selectedStripType];
      if (layer) {
        const ch = layer.strips()[state.selectedChannel];
        if (ch) populateDetailPanel(ch, state.selectedStripType);
      }
    }
  } else if (type === 'dyn') {
    const smap = {ch:'channels',aux:'aux',bus:'buses',main:'mains'};
    const arr = state[smap[msg.strip]];
    if (arr) {
      const ch = arr[parseInt(msg.ch)-1];
      if (ch) {
        ch.dyn = msg.dyn;
        // Update LED state: light up if dynamics is ON
        ch.dynActive = msg.dyn?.on ? 1 : 0;
        // Update DOM LED element
        const led = document.getElementById(`led-dyn-${msg.strip}-${msg.ch}`);
        if (led) led.classList.toggle('dyn-active', msg.dyn?.on || false);
      }
    }
    if (msg.strip===state.selectedStripType && parseInt(msg.ch)-1===state.selectedChannel) {
      const layer = LAYERS[state.selectedStripType];
      if (layer) { const ch=layer.strips()[state.selectedChannel]; if(ch) populateDetailPanel(ch,msg.strip); }
    }
  } else if (type === 'gate') {
    const smap = {ch:'channels',aux:'aux',bus:'buses',main:'mains'};
    const arr = state[smap[msg.strip]];
    const i = parseInt(msg.ch)-1;
    if (arr && arr[i]) {
      arr[i].gate = msg.gate;
      // Update LED state: light up if gate is ON
      arr[i].gateActive = msg.gate?.on ? 1 : 0;
      // Update DOM LED element
      const led = document.getElementById(`led-gate-${msg.strip}-${msg.ch}`);
      if (led) led.classList.toggle('gate-active', msg.gate?.on || false);
    }
    if (msg.strip===state.selectedStripType && i===state.selectedChannel) {
      const layer = LAYERS[state.selectedStripType];
      if (layer) { const ch=layer.strips()[i]; if(ch) populateDetailPanel(ch,msg.strip); }
    }
  } else if (type === 'send') {
    const smap = {ch:'channels',aux:'aux'};
    const arr = state[smap[msg.strip]];
    if (arr) {
      const ch = arr[parseInt(msg.ch)-1];
      if (ch) { ch.sends = ch.sends||{}; ch.sends[msg.bus] = msg.send; }
    }
    if (msg.strip===state.selectedStripType && parseInt(msg.ch)-1===state.selectedChannel) {
      // Update just the specific send row
      const lvlEl = document.querySelector(`#busSends .param-item:nth-child(${msg.bus})`);
      if (!lvlEl) { // full refresh if can't find row
        const layer = LAYERS[state.selectedStripType];
        if (layer) { const ch=layer.strips()[state.selectedChannel]; if(ch) populateDetailPanel(ch,msg.strip); }
      }
    }
  } else if (type === 'record_status') {
    if (msg.status === 'recording') {
      state.recording = true;
      state.recSeconds = 0;
      clearInterval(state.recInterval);
      state.recInterval = setInterval(() => { state.recSeconds++; _recUpdateUI(); }, 1000);
    } else if (msg.status === 'stopped') {
      state.recording = false;
      clearInterval(state.recInterval);
      setTimeout(_loadRecordingsList, 500);
    }
    _recUpdateUI();
    if (typeof updateWizardSampleRate === 'function') {
      WIZ.sampleRateRecording = state.recording === true;
      updateWizardSampleRate();
    }
  }
}

function updateFaderUI(stripType, id, val) {
  const key    = `${stripType}-${id}`;
  const fill   = document.getElementById(`fader-fill-${key}`);
  const handle = document.getElementById(`fader-handle-${key}`);
  const dbEl   = document.getElementById(`fader-db-${key}`);
  if (fill)   fill.style.height   = (val * 100) + '%';
  if (handle) handle.style.bottom = `calc(${val * 100}% - 7px)`;
  if (dbEl)   dbEl.textContent    = faderToDb(val);
}

// ── CLOCK ────────────────────────────────────────────
function updateClock() {
  const now = new Date();
  const pad = n => String(n).padStart(2,'0');
  const frames = pad(Math.floor(now.getMilliseconds() / 1000 * 30));
  document.getElementById('clockDisplay').textContent =
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}:${frames}`;
}
setInterval(updateClock, 33);

// ── TOUCH FADER ──────────────────────────────────────
function startFaderDragTouch(e, stripType, id) {
  e.preventDefault();
  const touch = e.touches[0];
  const track = document.getElementById(`fader-track-${stripType}-${id}`);
  const ch    = _getStrip(stripType, id) || {fader:0.75};
  dragState   = { stripType, id, track, startY: touch.clientY, startFader: ch.fader };
  document.addEventListener('touchmove', onTouchFader, { passive: false });
  document.addEventListener('touchend', endTouchFader);
}
function onTouchFader(e) {
  if (!dragState) return;
  e.preventDefault();
  const touch = e.touches[0];
  const rect  = dragState.track.getBoundingClientRect();
  const val   = Math.max(0, Math.min(1, 1 - (touch.clientY - rect.top) / rect.height));
  setFader(dragState.stripType, dragState.id, val);
}
function endTouchFader() {
  dragState = null;
  document.removeEventListener('touchmove', onTouchFader);
  document.removeEventListener('touchend', endTouchFader);
}

// ── INIT ─────────────────────────────────────────────
initChannels();
animateWaveform();
// Apply saved theme icon now that SVG elements exist in DOM
try {
  _applyThemeIcon(localStorage.getItem('wing-theme') === 'light');
} catch(e) {}
// Connect WebSocket to backend immediately on page load
connectWebSocket();
// Also fetch status via REST immediately — WebSocket wing_status may take 5-15s
setTimeout(fetchAndApplyStatus, 500);
setTimeout(() => {
  selectChannel(0, 'ch');
  drawDynGraph(-18, 4);
  // Set home as the active view explicitly
  setView('home');
  // Apply theme icon to match the restored localStorage theme
  if (typeof initThemeIcon === 'function') initThemeIcon();
  // Auto-launch setup wizard on first load (if Wing IP is still default)
  checkAndLaunchWizard();
}, 100);

window.shutdownAuthenticatedWebSocket = shutdownAuthenticatedWebSocket;
window.reconnectAuthenticatedWebSocket = reconnectAuthenticatedWebSocket;