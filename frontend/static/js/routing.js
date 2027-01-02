// CtrlBridge v2027.01.01f — Routing View
// ═══════════════════════════════════════════════════════════════
// Three-tab routing page:
//   Channels — which physical input feeds each channel
//   Sources  — properties of physical input sources
//   Outputs  — which source feeds each physical output
// ═══════════════════════════════════════════════════════════════

// ── Constants ────────────────────────────────────────────────────────────────

const ROUTING_IN_GROUPS = {
  LCL: 24, AUX: 8,
  A: 48, B: 48, C: 48,
  SC: 32, USB: 48, CRD: 64,
  MOD: 64, PLAY: 4, AES: 2,
  USR: 56, OSC: 2,
};

const ROUTING_IN_GROUPS_RO = {
  $BUS: 32, $MAIN: 8, $MTX: 16, $SEND: 32, $MON: 4,
};

const ROUTING_ALL_IN_GROUPS = { ...ROUTING_IN_GROUPS, ...ROUTING_IN_GROUPS_RO };

const ROUTING_OUT_GROUPS = {
  LCL: 8, AUX: 8,
  A: 48, B: 48, C: 48,
  SC: 32, USB: 48, CRD: 64,
  MOD: 64, REC: 4, AES: 2,
};

// All valid source group keys (editable + read-only) for the output picker
const ROUTING_SOURCE_GROUPS_ALL = [
  ...Object.keys(ROUTING_IN_GROUPS),
  ...Object.keys(ROUTING_IN_GROUPS_RO),
];

// Groups that support hardware preamp gain and phantom power
const ROUTING_GROUPS_WITH_GAIN = new Set(['LCL', 'A', 'B', 'C']);

// Groups that support the M / ST / M/S source mode parameter on the Wing
const ROUTING_GROUPS_WITH_MODE = new Set(['LCL', 'AUX', 'A', 'B', 'C', 'SC']);

// Groups whose properties are read-only (pushed by Wing, not settable from remote)
const ROUTING_GROUPS_RO = new Set(Object.keys(ROUTING_IN_GROUPS_RO));

// Human-readable names for each group key
const ROUTING_GROUP_LABEL = {
  LCL: 'Local', AUX: 'Aux',
  A: 'AES50 A', B: 'AES50 B', C: 'AES50 C',
  SC: 'Stage', USB: 'USB', CRD: 'Card',
  MOD: 'Module', PLAY: 'Player', AES: 'AES/EBU',
  USR: 'User', OSC: 'Oscillator',
  $BUS: 'Bus', $MAIN: 'Main', $MTX: 'Matrix',
  $SEND: 'FX Send', $MON: 'Monitor',
  BUS: 'Bus', MAIN: 'Main', MTX: 'Matrix',
  SEND: 'FX Send', MON: 'Monitor',
};

const ROUTING_RO_GROUP_TO_WING = {
  $BUS: 'BUS',
  $MAIN: 'MAIN',
  $MTX: 'MTX',
  $SEND: 'SEND',
  $MON: 'MON',
};

const ROUTING_RO_GROUP_FROM_WING = {
  BUS: '$BUS',
  MAIN: '$MAIN',
  MTX: '$MTX',
  SEND: '$SEND',
  MON: '$MON',
};

// Wing color index → hex color (indices 1–16; 0 = no colour)
const ROUTING_COLORS = [
  null,          // 0 — unset
  '#e8b800',     // 1
  '#e84040',     // 2
  '#3ddc84',     // 3
  '#4a9eff',     // 4
  '#e8820a',     // 5
  '#a855f7',     // 6
  '#00d4d4',     // 7
  '#ff69b4',     // 8
  '#8bc34a',     // 9
  '#ff5722',     // 10
  '#2196f3',     // 11
  '#9c27b0',     // 12
  '#607d8b',     // 13
  '#795548',     // 14
  '#ff9800',     // 15
  '#e91e63',     // 16
  '#ffffff',     // 17
  '#b0b8c8',     // 18
];

// ── Module State ─────────────────────────────────────────────────────────────

const _routingState = {
  tab: 'channels',

  // IO state — populated by io_snapshot and io_update messages
  ioIn: {},     // { "A": { "1": { name, col, mute, pol, vph, g, mode, tags } } }
  ioOut: {},    // { "A": { "1": { grp, in } } }

  // Channel input connections from ch_in_conn messages
  // Value is the raw conn string/integer from Wing
  chConn: {},   // { "1": "A 7", ... }

  // Sources tab
  sourceGroup: 'LCL',
  selectedSource: { group: 'LCL', n: 1 },

  // Outputs tab
  outputGroup: 'LCL',
  selectedOutput: { group: 'LCL', n: 1 },

  // Source/Output assignment picker modal
  pickerOpen: false,
  pickerContext: null,    // { kind:'ch'|'out', label, onApply }
  pickerGroup: 'A',
  pickerN: 1,

  // Channels tab inline source picker
  chTabSelectedCh: 1,
  chTabPickerGroup: 'LCL',

  // Channels tab safety/flow controls
  chLockOn: true,
  chUnlockOn: false,
  chAutoAdvance: false,
  chAssignMode: 'M', // M | ST | MS
  chRoleTag: {},     // { "3": "L", "4": "R" } or Mid/Side

  // Meter refresh timer for routing cards
  meterRefreshTimer: null,
};

const ROUTING_METER_REFRESH_MS = 90;

// ── Public Entry Points ───────────────────────────────────────────────────────

/** Called by views.js when the Routing nav button is pressed. */
function routingInit() {
  const panel = document.getElementById('viewPanel');
  if (!panel) return;
  panel.innerHTML = _routingBuildShell();
  _routingEnsureMeterRefreshLoop();
  _routingEnsureTabDefaults();
  _routingRenderTab();
}

function routingSetTab(tab) {
  _routingState.tab = tab;
  document.querySelectorAll('.routing-tab').forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.style.borderBottomColor = active ? 'var(--orange)' : 'transparent';
    b.style.color = active ? 'var(--orange)' : 'var(--text-muted)';
  });
  _routingEnsureTabDefaults();
  _routingRenderTab();
}

function routingHandleWingModelChange() {
  _routingEnsureTabDefaults();
  if (_routingState.sourceGroup === 'LCL') {
    const maxN = _routingLclInputMax();
    const sel = _routingState.selectedSource;
    if (sel && sel.group === 'LCL' && (!sel.n || sel.n < 1 || sel.n > maxN)) {
      _routingState.selectedSource = { group: 'LCL', n: 1 };
    }
  }
  if (state._currentView === 'routing') _routingRenderTab();
}

function _routingEnsureTabDefaults() {
  if (_routingState.tab === 'channels') {
    if (!_routingState.chTabSelectedCh || _routingState.chTabSelectedCh < 1 || _routingState.chTabSelectedCh > 40) {
      _routingState.chTabSelectedCh = 1;
    }
    const selCh = _routingState.chTabSelectedCh;
    const conn = _routingState.chConn[String(selCh)] ?? state.channels?.[selCh - 1]?.in_conn;
    const parsed = _routingParseConn(conn);
    if (parsed.group && ROUTING_ALL_IN_GROUPS[_routingSourceGroupFromWing(parsed.group)]) {
      _routingState.chTabPickerGroup = _routingSourceGroupFromWing(parsed.group);
    } else {
      // Channel has no valid assignment — default source picker to Local
      _routingState.chTabPickerGroup = 'LCL';
    }
    return;
  }

  if (_routingState.tab === 'sources') {
    if (!_routingState.sourceGroup || !ROUTING_ALL_IN_GROUPS[_routingState.sourceGroup]) {
      _routingState.sourceGroup = 'LCL';
    }
    const maxN = _routingSourceGroupMax(_routingState.sourceGroup);
    const sel = _routingState.selectedSource;
    if (!sel || sel.group !== _routingState.sourceGroup || !sel.n || sel.n < 1 || sel.n > maxN) {
      _routingState.selectedSource = { group: _routingState.sourceGroup, n: 1 };
    }
    return;
  }

  if (_routingState.tab === 'outputs') {
    if (!_routingState.outputGroup || !ROUTING_OUT_GROUPS[_routingState.outputGroup]) {
      _routingState.outputGroup = 'LCL';
    }
    const maxN = ROUTING_OUT_GROUPS[_routingState.outputGroup] || 1;
    const sel = _routingState.selectedOutput;
    if (!sel || sel.group !== _routingState.outputGroup || !sel.n || sel.n < 1 || sel.n > maxN) {
      _routingState.selectedOutput = { group: _routingState.outputGroup, n: 1 };
    }
  }
}

function routingHandleMeters() {
  if (state._currentView !== 'routing') return;
  _routingRefreshMeters();
}

function _routingEnsureMeterRefreshLoop() {
  if (_routingState.meterRefreshTimer) return;
  _routingState.meterRefreshTimer = setInterval(() => {
    if (state._currentView !== 'routing') {
      _routingStopMeterRefreshLoop();
      return;
    }
    _routingRefreshMeters();
  }, ROUTING_METER_REFRESH_MS);
}

function _routingStopMeterRefreshLoop() {
  if (!_routingState.meterRefreshTimer) return;
  clearInterval(_routingState.meterRefreshTimer);
  _routingState.meterRefreshTimer = null;
}

// ── Message Handler (called from osc.js handleServerMessage) ─────────────────

function routingHandleMessage(msg) {
  const type = msg.type;

  if (type === 'io_snapshot') {
    _routingState.ioIn  = msg.in  || {};
    _routingState.ioOut = msg.out || {};
    Object.keys(_routingState.ioOut).forEach(outGroup => {
      const groupMap = _routingState.ioOut[outGroup] || {};
      Object.keys(groupMap).forEach(idx => {
        const row = groupMap[idx];
        if (!row || typeof row !== 'object') return;
        row.grp = _routingSourceGroupFromWing(row.grp || 'OFF');
      });
    });
    if (state._currentView === 'routing') _routingRenderTab();
    return;
  }

  if (type === 'io_update') {
    const { kind, group, n, param, value } = msg;
    if (kind === 'in') {
      if (!_routingState.ioIn[group]) _routingState.ioIn[group] = {};
      if (!_routingState.ioIn[group][n]) _routingState.ioIn[group][n] = {};
      _routingState.ioIn[group][n][param] = value;
    } else if (kind === 'out') {
      if (!_routingState.ioOut[group]) _routingState.ioOut[group] = {};
      if (!_routingState.ioOut[group][n]) _routingState.ioOut[group][n] = { grp: 'OFF', in: 1 };
      _routingState.ioOut[group][n][param] = (param === 'grp')
        ? _routingSourceGroupFromWing(value)
        : value;
    }
    if (state._currentView === 'routing') _routingPartialUpdate(kind, group, n);
    return;
  }

  if (type === 'ch_in_conn') {
    _routingState.chConn[String(msg.ch)] = msg.value;
    const chIdx = parseInt(msg.ch, 10) - 1;
    if (chIdx >= 0 && state.channels?.[chIdx]) {
      state.channels[chIdx].in_conn = msg.value;
      if (msg.alt_selected !== undefined) state.channels[chIdx].in_alt_selected = msg.alt_selected;
    }
    if (state._currentView === 'routing' && _routingState.tab === 'channels') {
      const el = document.getElementById(`routing-ch-src-${msg.ch}`);
      if (el) {
        el.textContent = _routingConnLabelWithRole(msg.ch, msg.value);
        el.style.color = _routingChSrcLabelColor(msg.ch, msg.value, !msg.value || msg.value === 'OFF');
      }
      if (Number(msg.ch) === _routingState.chTabSelectedCh) {
        const parsed = _routingParseConn(msg.value);
        if (parsed.group) _routingState.chTabPickerGroup = _routingSourceGroupFromWing(parsed.group);
        _routingRenderTab();
      }
    }
    if (state._currentView === 'routing') _routingRefreshMeters();
    return;
  }
}

function routingSyncChannelSnapshot() {
  state.channels.forEach((channel, index) => {
    _routingState.chConn[String(index + 1)] = channel.in_conn;
  });
  if (state._currentView === 'routing' && _routingState.tab === 'channels') {
    _routingEnsureTabDefaults();
    _routingRenderTab();
  }
}

function routingHandleChannelAppearance(ch) {
  if (state._currentView !== 'routing' || _routingState.tab !== 'channels') return;
  const channel = state.channels?.[Number(ch) - 1];
  if (!channel) return;
  const name = channel.name ?? `CH ${ch}`;
  const nameEl = document.getElementById(`routing-ch-name-${ch}`);
  const colorEl = document.getElementById(`routing-ch-color-${ch}`);
  if (nameEl) { nameEl.textContent = name; nameEl.title = name; }
  if (colorEl) colorEl.style.background = ROUTING_COLORS[channel.colorIdx || channel.color || 0] || '#4a4e5a';
  const selectedEl = document.getElementById('routing-selected-channel');
  if (selectedEl && Number(ch) === _routingState.chTabSelectedCh) {
    selectedEl.textContent = `CH ${ch} — ${name}`;
  }
}

function _routingChannelConnField(ch, field) {
  const alt = state.channels?.[ch - 1]?.in_alt_selected;
  if (typeof alt !== 'boolean') return null;
  return alt ? `alt${field}` : field;
}

// ── Shell HTML ────────────────────────────────────────────────────────────────

function _routingBuildShell() {
  return `
<div style="display:flex;flex-direction:column;height:100%;overflow:hidden;">
  <!-- Tab bar -->
  <div style="display:flex;gap:0;padding:0;border-bottom:1px solid var(--border);flex-shrink:0;background:var(--bg-panel);">
    ${['channels','sources','outputs'].map(t => `
      <button class="routing-tab${_routingState.tab === t ? ' active' : ''}"
        data-tab="${t}"
        onclick="routingSetTab('${t}')"
        style="background:transparent;border:none;border-bottom:2px solid ${_routingState.tab === t ? 'var(--orange)' : 'transparent'};
          padding:10px 22px;font-size:11px;font-weight:700;letter-spacing:1.5px;
          color:${_routingState.tab === t ? 'var(--orange)' : 'var(--text-muted)'};
          cursor:pointer;transition:color .15s,border-color .15s;text-transform:uppercase;">
        ${t}
      </button>`).join('')}
  </div>
  <!-- Content -->
  <div id="routingContent" style="flex:1;overflow:auto;"></div>
  <!-- Picker modal backdrop -->
  <div id="routingPickerBackdrop" onclick="_routingClosePicker()"
    style="display:none;position:fixed;inset:0;z-index:800;background:rgba(0,0,0,.55);">
  </div>
  <!-- Picker modal -->
  <div id="routingPickerModal"
    style="display:none;position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
      z-index:801;background:var(--bg-raised);border:1px solid var(--border-hi);
      border-radius:6px;padding:20px 24px;min-width:280px;box-shadow:0 8px 32px rgba(0,0,0,.5);">
    <div style="font-size:10px;font-weight:700;letter-spacing:1.5px;color:var(--text-muted);margin-bottom:12px;"
      id="routingPickerTitle">ASSIGN SOURCE</div>
    <label style="display:block;font-size:11px;color:var(--text-dim);margin-bottom:4px;">SOURCE GROUP</label>
    <select id="routingPickerGroup" onchange="_routingPickerGroupChanged()"
      style="width:100%;background:var(--bg-surface);border:1px solid var(--border);
        color:var(--text-primary);padding:6px 8px;border-radius:3px;font-size:12px;margin-bottom:10px;">
      <option value="OFF">OFF — No source</option>
      ${ROUTING_SOURCE_GROUPS_ALL.map(g =>
        `<option value="${g}">${ROUTING_GROUP_LABEL[g] || g}</option>`
      ).join('')}
    </select>
    <label style="display:block;font-size:11px;color:var(--text-dim);margin-bottom:4px;">INPUT NUMBER</label>
    <select id="routingPickerN"
      style="width:100%;background:var(--bg-surface);border:1px solid var(--border);
        color:var(--text-primary);padding:6px 8px;border-radius:3px;font-size:12px;margin-bottom:16px;">
    </select>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button onclick="_routingClosePicker()"
        style="border:1px solid var(--border);background:var(--bg-surface);color:var(--text-dim);
          padding:6px 16px;border-radius:3px;font-size:11px;cursor:pointer;">CANCEL</button>
      <button onclick="_routingPickerApply()"
        style="border:1px solid var(--orange);background:var(--orange);color:#000;
          padding:6px 16px;border-radius:3px;font-size:11px;font-weight:700;cursor:pointer;">APPLY</button>
    </div>
  </div>
</div>`;
}

// ── Tab Rendering ─────────────────────────────────────────────────────────────

function _routingRenderTab() {
  const content = document.getElementById('routingContent');
  if (!content) return;
  _routingEnsureMeterRefreshLoop();
  if (_routingState.tab === 'channels') {
    content.innerHTML = _routingBuildChannels();
  } else if (_routingState.tab === 'sources') {
    content.innerHTML = _routingBuildSources();
  } else if (_routingState.tab === 'outputs') {
    content.innerHTML = _routingBuildOutputs();
  }
  _routingRefreshMeters();
}

function _routingReadMeterValue(key) {
  if (typeof meterTargets !== 'object' || !meterTargets) return 0;
  const val = Number(meterTargets[key]);
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function _routingMeterPct(level) {
  return (Math.max(0, Math.min(1, Number(level) || 0)) * 100).toFixed(1);
}

function _routingGetChannelInputMeter(ch) {
  const chNum = parseInt(ch, 10);
  if (!Number.isFinite(chNum) || chNum <= 0) return 0;
  const inputLevel = _routingReadMeterValue(`ch-${chNum}-in`);
  if (inputLevel > 0) return inputLevel;
  return _routingReadMeterValue(`ch-${chNum}`);
}

function _routingGetSourceMeter(group, n) {
  const srcGroup = _routingSourceGroupFromWing(String(group || '').toUpperCase());
  const srcN = parseInt(n, 10);
  if (!srcGroup || srcGroup === 'OFF' || !Number.isFinite(srcN) || srcN <= 0) return 0;

  // Oscillator sources are internal generators; show a persistent live signal
  // in Routing meters even when they are not currently patched to a channel.
  if (srcGroup === 'OSC') {
    const t = Date.now() / 1000;
    const phase = (srcN - 1) * 1.17;
    const animated = 0.42 + (0.08 * Math.sin((t * 2.6) + phase));
    return Math.max(0.2, Math.min(0.8, animated));
  }

  let maxLevel = 0;
  for (let ch = 1; ch <= 40; ch++) {
    const connFromState = _routingState.chConn[String(ch)];
    const connFallback = state.channels?.[ch - 1]?.in_conn;
    const conn = connFromState ?? connFallback;
    const parsed = _routingParseConn(conn);
    if (!parsed.group || !parsed.n) continue;

    const connGroup = _routingSourceGroupFromWing(parsed.group);
    if (connGroup !== srcGroup || parseInt(parsed.n, 10) !== srcN) continue;

    const chLevel = _routingGetChannelInputMeter(ch);
    if (chLevel > maxLevel) maxLevel = chLevel;
  }
  return maxLevel;
}

function _routingRefreshMeters() {
  if (state._currentView !== 'routing') return;
  const fills = document.querySelectorAll('#routingContent .routing-meter-fill');
  if (!fills.length) return;

  fills.forEach((fill) => {
    const kind = fill.dataset.meterKind;
    let level = 0;

    if (kind === 'ch') {
      level = _routingGetChannelInputMeter(fill.dataset.meterCh);
    } else if (kind === 'source' || kind === 'output') {
      level = _routingGetSourceMeter(fill.dataset.meterGroup, fill.dataset.meterN);
    }

    const axis = fill.dataset.meterAxis || 'x';
    const pct = `${_routingMeterPct(level)}%`;
    if (axis === 'y') {
      fill.style.height = pct;
    } else {
      fill.style.width = pct;
    }
    fill.style.opacity = level > 0.005 ? '1' : '0.35';
  });
}

function _routingSourceGroupFromWing(group) {
  const g = String(group || '').trim().toUpperCase();
  return ROUTING_RO_GROUP_FROM_WING[g] || g;
}

function _routingSourceGroupToWing(group) {
  const g = String(group || '').trim().toUpperCase();
  return ROUTING_RO_GROUP_TO_WING[g] || g;
}

function _routingLclInputMax() {
  // Console-local mic preamp inputs vary by Wing model.
  if (state.wingModel === 'compact' || state.wingModel === 'rack') return 24;
  return 8; // fullsize (and safe default while model is unknown)
}

function _routingSourceGroupMax(group) {
  const uiGroup = _routingSourceGroupFromWing(group);
  const key = (ROUTING_ALL_IN_GROUPS[uiGroup] !== undefined) ? uiGroup : group;
  if (key === 'LCL') return _routingLclInputMax();
  return ROUTING_ALL_IN_GROUPS[key] || 1;
}

// ── Channels Tab ──────────────────────────────────────────────────────────────

function _routingBuildChannels() {
  const chState = state.channels || [];
  const selectedCh = _routingState.chTabSelectedCh;
  const group = _routingState.chTabPickerGroup;
  const maxN = _routingSourceGroupMax(group);
  const groupData = _routingState.ioIn[group] || {};
  const canAssign = !!selectedCh && _routingState.chUnlockOn && _routingChannelConnField(selectedCh, 'grp') !== null;
  const pairMode = _routingState.chAssignMode === 'ST' || _routingState.chAssignMode === 'MS';
  const selectedConn = _routingParseConn(_routingState.chConn[String(selectedCh)] ?? chState[selectedCh - 1]?.in_conn);
  const selectedConnGroup = _routingSourceGroupFromWing(selectedConn.group || '');
  const selectedConnN = parseInt(selectedConn.n, 10);
  const nextConn = _routingParseConn(_routingState.chConn[String((selectedCh || 0) + 1)] ?? chState[(selectedCh || 1)]?.in_conn);
  const nextConnGroup = _routingSourceGroupFromWing(nextConn.group || '');
  const nextConnN = parseInt(nextConn.n, 10);
  const hasValidPairSelection = !!(
    pairMode &&
    selectedCh &&
    selectedCh < 40 &&
    selectedConnGroup &&
    Number.isFinite(selectedConnN) &&
    selectedConnN > 0 &&
    selectedConnN < _routingSourceGroupMax(selectedConnGroup) &&
    nextConnGroup === selectedConnGroup &&
    Number.isFinite(nextConnN) &&
    nextConnN === selectedConnN + 1
  );
  const selectedCh2 = hasValidPairSelection ? (selectedCh + 1) : null;

  const lockBtnStyle = _routingState.chLockOn
    ? 'border-color:#e84040;background:rgba(232,64,64,.16);color:#e84040;'
    : 'border-color:var(--border);background:var(--bg-surface);color:var(--text-muted);';
  const unlockBtnStyle = _routingState.chUnlockOn
    ? 'border-color:#3ddc84;background:rgba(61,220,132,.16);color:#3ddc84;'
    : 'border-color:var(--border);background:var(--bg-surface);color:var(--text-muted);';
  const autoBtnStyle = _routingState.chAutoAdvance
    ? 'border-color:var(--orange);background:rgba(232,184,0,.16);color:#e8b800;'
    : 'border-color:var(--border);background:var(--bg-surface);color:var(--text-muted);';
  const noneBtnStyle = canAssign
    ? 'border-color:var(--border-hi);background:var(--bg-surface);color:var(--text-primary);cursor:pointer;'
    : 'border-color:var(--border);background:var(--bg-surface);color:var(--text-muted);cursor:not-allowed;opacity:.65;';

  const modeBtnStyle = (mode) => {
    const on = _routingState.chAssignMode === mode;
    if (!canAssign) {
      return `border:1px solid var(--border);background:${on ? 'rgba(232,130,10,.12)' : 'var(--bg-surface)'};color:${on ? 'var(--orange)' : 'var(--text-muted)'};opacity:.65;cursor:not-allowed;`;
    }
    return `border:1px solid ${on ? 'var(--orange)' : 'var(--border)'};background:${on ? 'rgba(232,130,10,.18)' : 'var(--bg-surface)'};color:${on ? 'var(--orange)' : 'var(--text-dim)'};cursor:pointer;`;
  };

  const srcSelectedN = (() => {
    if (!selectedCh) return [];
    const conn1 = _routingParseConn(_routingState.chConn[String(selectedCh)] ?? chState[selectedCh - 1]?.in_conn);
    if (!conn1.group || _routingSourceGroupFromWing(conn1.group) !== group) return [];
    const n1 = parseInt(conn1.n, 10);
    if (!Number.isFinite(n1) || n1 < 1) return [];
    const picks = [n1];
    if (hasValidPairSelection && n1 < maxN) picks.push(n1 + 1);
    return picks.filter((v) => Number.isFinite(v) && v >= 1 && v <= maxN);
  })();

  // Left: channel cards
  const chCards = [];
  for (let i = 1; i <= 40; i++) {
    const ch = chState[i - 1] || {};
    const name = ch.name ?? `CH ${i}`;
    const colorIdx = ch.colorIdx || ch.color || 0;
    const color = ROUTING_COLORS[colorIdx] || '#4a4e5a';
    const conn = _routingState.chConn[String(i)] ?? ch.in_conn;
    if (conn !== undefined && conn !== null && _routingState.chConn[String(i)] === undefined) {
      _routingState.chConn[String(i)] = conn;
    }
    const label = conn ? _routingConnLabelWithRole(i, conn) : 'NONE';
    const isSelected = selectedCh === i || selectedCh2 === i;
    const isNone = !conn || label === 'NONE';
    const srcLabelColor = _routingChSrcLabelColor(i, conn, isNone);

    chCards.push(`
      <div onclick="_routingChSelectCh(${i})"
        style="width:100%;min-height:58px;box-sizing:border-box;background:var(--bg-panel);
          border:1px solid ${isSelected ? 'var(--orange)' : 'var(--border)'};
          border-radius:4px;padding:6px;cursor:pointer;"
        onmouseover="this.style.borderColor='${isSelected ? 'var(--orange)' : 'var(--border-hi)'}'"
        onmouseout="this.style.borderColor='${isSelected ? 'var(--orange)' : 'var(--border)'}'">
        <div style="display:flex;align-items:center;gap:5px;margin-bottom:3px;">
          <div id="routing-ch-color-${i}" style="width:4px;height:16px;border-radius:1px;background:${color};flex-shrink:0;"></div>
          <div style="font-size:9px;font-weight:700;color:var(--text-muted);">CH ${i}</div>
        </div>
        <div id="routing-ch-name-${i}" style="font-size:10px;font-weight:600;color:var(--text-primary);
          overflow:hidden;white-space:nowrap;text-overflow:ellipsis;" title="${name}">${name}</div>
        <div id="routing-ch-src-${i}" style="font-size:9px;font-weight:700;margin-top:2px;
          color:${srcLabelColor};
          overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">${label}</div>
      </div>`);
  }

  // Right: source item cards
  const srcItems = [];
  const hasGain = ROUTING_GROUPS_WITH_GAIN.has(group);
  for (let n = 1; n <= maxN; n++) {
    const src = groupData[String(n)] || {};
    const srcName = src.name || '';
    const colorHex = ROUTING_COLORS[src.col || 0] || null;
    const srcLevel = _routingGetSourceMeter(group, n);
    const srcSelected = srcSelectedN.includes(n);
    const gainVal = Number(src.g);
    const gainStr = hasGain && Number.isFinite(gainVal) ? `${gainVal.toFixed(1)} dB` : null;
    const gainColor = (gainStr && Math.abs(gainVal) > 0.0001) ? '#c94a4a' : 'var(--text-muted)';
    const vphOn = hasGain && !!src.vph;
    const muteOn = !!src.mute;
    const pillBg   = (on) => on ? '#b00020' : 'var(--bg-surface)';
    const pillClr  = (on) => on ? '#fff'    : 'var(--text-muted)';
    const pillBdr  = (on) => on ? '#b00020' : 'var(--border)';
    srcItems.push(`
      <div onclick="_routingChAssign(${n})"
        style="width:100%;min-height:58px;box-sizing:border-box;background:${srcSelected ? 'var(--bg-surface)' : 'var(--bg-panel)'};
          border:1px solid ${srcSelected ? 'var(--orange-dim)' : 'var(--border)'};border-radius:4px;padding:6px;
          display:flex;align-items:stretch;gap:4px;
          cursor:${canAssign ? 'pointer' : 'default'};opacity:${selectedCh ? '1' : '0.45'};"
        onmouseover="${canAssign ? `this.style.borderColor='${srcSelected ? 'var(--orange)' : 'var(--border-hi)'}'` : ''}"
        onmouseout="${canAssign ? `this.style.borderColor='${srcSelected ? 'var(--orange-dim)' : 'var(--border)'}'` : ''}">
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;">
          <div style="display:flex;align-items:center;gap:5px;margin-bottom:3px;">
            ${colorHex ? `<div style="width:4px;height:16px;border-radius:1px;background:${colorHex};flex-shrink:0;"></div>` : ''}
            <div style="font-size:9px;font-weight:700;color:var(--text-muted);">${n}</div>
          </div>
          <div style="font-size:10px;font-weight:600;
            color:${srcName ? 'var(--text-primary)' : 'var(--text-muted)'};
            overflow:hidden;white-space:nowrap;text-overflow:ellipsis;"
            title="${srcName}">${srcName || '—'}</div>
          ${gainStr ? `<div style="font-size:10px;color:${gainColor};margin-top:auto;padding-top:2px;">${gainStr}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;flex-shrink:0;">
          ${hasGain ? `<span style="font-size:7px;font-weight:700;line-height:1;padding:2px 3px;border-radius:2px;
            background:${pillBg(vphOn)};color:${pillClr(vphOn)};border:1px solid ${pillBdr(vphOn)};">48V</span>` : ''}
          <span style="font-size:7px;font-weight:700;line-height:1;padding:2px 4px;border-radius:2px;
            background:${pillBg(muteOn)};color:${pillClr(muteOn)};border:1px solid ${pillBdr(muteOn)};">M</span>
        </div>
        <div style="width:6px;border-radius:999px;background:var(--bg-surface);overflow:hidden;display:flex;align-items:flex-end;">
          <div class="routing-meter-fill" data-meter-kind="source" data-meter-group="${group}" data-meter-n="${n}" data-meter-axis="y"
            style="width:100%;height:${_routingMeterPct(srcLevel)}%;
              opacity:${srcLevel > 0.005 ? '1' : '0.35'};
              background:linear-gradient(180deg,var(--green,#3ddc84),#00d4d4);transition:height .09s linear,opacity .12s;"></div>
        </div>
      </div>`);
  }

  const selLabel = selectedCh
    ? `CH ${selectedCh} \u2014 ${((chState[selectedCh - 1] || {}).name ?? `CH ${selectedCh}`)}`
    : null;

  return `
<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);height:100%;overflow:hidden;">
  <!-- Left: channel list -->
  <div style="min-width:0;display:flex;flex-direction:column;overflow:hidden;">
    <div style="padding:10px 10px 8px;min-height:62px;box-sizing:border-box;flex-shrink:0;border-bottom:1px solid var(--border);display:flex;align-items:flex-start;justify-content:space-between;gap:8px;background:var(--bg-panel);">
      <div style="font-size:14px;font-weight:700;letter-spacing:1px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        ${selLabel
          ? `CHANNELS &mdash; <span id="routing-selected-channel" style="color:var(--orange)">${selLabel}</span>`
          : 'CHANNELS &mdash; select a channel'}
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button onclick="_routingToggleChAuto()"
          style="border:1px solid var(--border);${autoBtnStyle}
            padding:3px 8px;border-radius:3px;font-size:10px;font-weight:700;
            letter-spacing:.4px;cursor:${_routingState.chUnlockOn ? 'pointer' : 'not-allowed'};${_routingState.chUnlockOn ? '' : 'opacity:.65;'}">+1 Auto</button>
        <button onclick="_routingToggleChLock()"
          style="border:1px solid var(--border);${lockBtnStyle}
            width:26px;height:22px;border-radius:3px;cursor:pointer;display:flex;align-items:center;justify-content:center;">
          <i class="mdi mdi-lock" style="font-size:14px;line-height:1;"></i>
        </button>
        <button onclick="_routingToggleChUnlock()"
          style="border:1px solid var(--border);${unlockBtnStyle}
            width:26px;height:22px;border-radius:3px;cursor:pointer;display:flex;align-items:center;justify-content:center;">
          <i class="mdi mdi-lock-open-variant" style="font-size:14px;line-height:1;"></i>
        </button>
      </div>
    </div>
    <div style="flex:1;overflow:auto;padding:12px;">
      <div style="display:grid;grid-template-columns:repeat(8,minmax(82px,1fr));gap:6px;">
        ${chCards.join('')}
      </div>
    </div>
  </div>
  <!-- Right: source picker -->
  <div style="min-width:0;display:flex;flex-direction:column;overflow:hidden;background:var(--bg-panel);border-left:1px solid var(--border);">
    <div style="padding:10px 10px 8px;min-height:62px;box-sizing:border-box;flex-shrink:0;border-bottom:1px solid var(--border);display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
      <div style="width:50%;min-width:0;">
        <div style="font-size:9px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:6px;">SOURCE GROUP</div>
        <select onchange="_routingChSetGroup(this.value)"
          style="width:100%;background:var(--bg-surface);border:1px solid var(--border);
            color:var(--text-primary);padding:5px 8px;border-radius:3px;font-size:11px;box-sizing:border-box;">
          ${ROUTING_SOURCE_GROUPS_ALL.map(g =>
            `<option value="${g}"${g === group ? ' selected' : ''}>${ROUTING_GROUP_LABEL[g] || g}</option>`
          ).join('')}
        </select>
      </div>
      <div style="display:flex;align-items:flex-start;gap:8px;flex-shrink:0;">
        <div style="display:flex;align-items:center;gap:4px;">
          <button onclick="_routingChAssignNone()" style="${noneBtnStyle}border:1px solid var(--border);padding:3px 7px;border-radius:3px;font-size:10px;font-weight:700;">⊘ NONE</button>
          <button onclick="_routingSetChAssignMode('M')" style="${modeBtnStyle('M')}padding:3px 7px;border-radius:3px;font-size:10px;font-weight:700;">M</button>
          <button onclick="_routingSetChAssignMode('ST')" style="${modeBtnStyle('ST')}padding:3px 7px;border-radius:3px;font-size:10px;font-weight:700;">ST</button>
          <button onclick="_routingSetChAssignMode('MS')" style="${modeBtnStyle('MS')}padding:3px 7px;border-radius:3px;font-size:10px;font-weight:700;">M/S</button>
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
          <div style="font-size:8px;font-weight:700;letter-spacing:.8px;color:var(--text-muted);">Copy Customization</div>
          <div style="display:flex;align-items:center;gap:4px;">
            <button disabled style="border:1px solid var(--border);background:var(--bg-surface);color:var(--text-muted);opacity:.45;padding:3px 6px;border-radius:3px;font-size:9px;font-weight:700;cursor:not-allowed;">SRC→CH</button>
            <button disabled style="border:1px solid var(--border);background:var(--bg-surface);color:var(--text-muted);opacity:.45;padding:3px 6px;border-radius:3px;font-size:9px;font-weight:700;cursor:not-allowed;">CH→SRC</button>
          </div>
        </div>
      </div>
    </div>
    <div style="flex:1;overflow:auto;padding:8px 10px;">
      <div style="display:grid;grid-template-columns:repeat(8,minmax(82px,1fr));gap:6px;">
        ${srcItems.join('')}
      </div>
    </div>
  </div>
</div>`;
}

function _routingChSelectCh(ch) {
  if (_routingState.chTabSelectedCh === ch) {
    _routingState.chTabSelectedCh = null;
  } else {
    _routingState.chTabSelectedCh = ch;
    // Sync the source picker group to the channel's current assignment;
    // if unassigned, default to Local so picker resets cleanly.
    const conn = _routingState.chConn[String(ch)];
    if (conn && conn !== 'OFF') {
      const m = String(conn).trim().toUpperCase().match(/^([A-Z$]+)\s+(\d+)$/);
      _routingState.chTabPickerGroup = (m ? m[1] : null) || 'LCL';
    } else {
      _routingState.chTabPickerGroup = 'LCL';
    }
  }
  _routingRenderTab();
}

function _routingChSetGroup(group) {
  _routingState.chTabPickerGroup = group;
  _routingRenderTab();
}

function _routingSetChAssignMode(mode) {
  if (!_routingState.chUnlockOn) return;
  if (!['M', 'ST', 'MS'].includes(mode)) return;
  const ch = _routingState.chTabSelectedCh;
  if (!ch || !_routingChannelConnField(ch, 'grp')) { _routingRenderTab(); return; }
  if (mode !== 'M' && ch < 40 && !_routingChannelConnField(ch + 1, 'grp')) return;
  _routingState.chAssignMode = mode;

  const conn = _routingParseConn(_routingState.chConn[String(ch)] ?? state.channels?.[ch - 1]?.in_conn);
  const connGroup = _routingSourceGroupFromWing(conn.group || '');
  const connN = parseInt(conn.n, 10);
  const wingModeStr = mode === 'MS' ? 'M/S' : mode;

  // Always send the mode for the primary source so the Wing reflects M/ST/M/S
  if (connGroup && Number.isFinite(connN) && connN > 0 && ROUTING_GROUPS_WITH_MODE.has(connGroup)) {
    sendOSC(`/io/in/${connGroup}/${connN}/mode`, wingModeStr);
    if (!_routingState.ioIn[connGroup]) _routingState.ioIn[connGroup] = {};
    if (!_routingState.ioIn[connGroup][String(connN)]) _routingState.ioIn[connGroup][String(connN)] = {};
    _routingState.ioIn[connGroup][String(connN)].mode = wingModeStr;
  }

  if (mode === 'ST' || mode === 'MS') {
    // Switching into pair mode: enforce ch+1 = source+1 immediately
    const maxN = _routingSourceGroupMax(connGroup || _routingState.chTabPickerGroup);
    if (connGroup && Number.isFinite(connN) && connN > 0 && connN < maxN && ch < 40 && _routingChannelConnField(ch + 1, 'grp')) {
      const ch2 = ch + 1;
      const n2 = connN + 1;
      sendOSC(`/ch/${ch2}/in/conn/${_routingChannelConnField(ch2, 'grp')}`, connGroup);
      sendOSC(`/ch/${ch2}/in/conn/${_routingChannelConnField(ch2, 'in')}`, n2);
      _routingState.chConn[String(ch2)] = `${connGroup} ${n2}`;
      _routingState.chTabPickerGroup = connGroup;
    }
    if (mode === 'ST') {
      _routingState.chRoleTag[String(ch)] = 'L';
      _routingState.chRoleTag[String(ch + 1)] = 'R';
    } else {
      _routingState.chRoleTag[String(ch)] = 'Mid';
      _routingState.chRoleTag[String(ch + 1)] = 'Side';
    }
  } else {
    // Switching back to mono — clear pair roles
    delete _routingState.chRoleTag[String(ch)];
    delete _routingState.chRoleTag[String(ch + 1)];
  }

  _routingRenderTab();
}

function _routingChAssignNone() {
  if (!_routingState.chUnlockOn) return;
  const ch = _routingState.chTabSelectedCh;
  if (!ch || !_routingChannelConnField(ch, 'grp')) return;
  sendOSC(`/ch/${ch}/in/conn/${_routingChannelConnField(ch, 'grp')}`, 'OFF');
  _routingState.chConn[String(ch)] = 'OFF';
  delete _routingState.chRoleTag[String(ch)];
  delete _routingState.chRoleTag[String(ch + 1)];
  _routingRenderTab();
}

function _routingToggleChLock() {
  _routingState.chLockOn = !_routingState.chLockOn;
  if (_routingState.chLockOn) {
    _routingState.chUnlockOn = false;
    _routingState.chAutoAdvance = false;
    _routingState.chAssignMode = 'M';
  }
  _routingRenderTab();
}

function _routingToggleChUnlock() {
  _routingState.chUnlockOn = !_routingState.chUnlockOn;
  if (_routingState.chUnlockOn) {
    _routingState.chLockOn = false;
  } else {
    _routingState.chAutoAdvance = false;
    _routingState.chAssignMode = 'M';
  }
  _routingRenderTab();
}

function _routingToggleChAuto() {
  if (!_routingState.chUnlockOn) {
    _routingState.chAutoAdvance = false;
    _routingRenderTab();
    return;
  }
  _routingState.chAutoAdvance = !_routingState.chAutoAdvance;
  _routingRenderTab();
}

function _routingChAssign(n) {
  const ch = _routingState.chTabSelectedCh;
  if (!ch) return;
  if (!_routingState.chUnlockOn) return;
  const group = _routingState.chTabPickerGroup;
  const mode = _routingState.chAssignMode || 'M';
  const nInt = parseInt(n, 10);
  if (!Number.isFinite(nInt) || nInt < 1) return;
  const maxN = _routingSourceGroupMax(group);
  if ((mode === 'ST' || mode === 'MS') && ch < 40 && nInt < maxN &&
      !_routingChannelConnField(ch + 1, 'grp')) return;

  const applyConn = (targetCh, targetN) => {
    if (targetCh < 1 || targetCh > 40) return false;
    if (!Number.isFinite(targetN) || targetN < 1 || targetN > maxN) return false;
    if (!_routingChannelConnField(targetCh, 'grp')) return false;
    sendOSC(`/ch/${targetCh}/in/conn/${_routingChannelConnField(targetCh, 'grp')}`, group);
    sendOSC(`/ch/${targetCh}/in/conn/${_routingChannelConnField(targetCh, 'in')}`, parseInt(targetN, 10));
    _routingState.chConn[String(targetCh)] = `${group} ${targetN}`;
    return true;
  };

  if (!applyConn(ch, nInt)) return;

  // Send source mode to Wing for groups that support M / ST / M/S
  const wingModeStr = mode === 'MS' ? 'M/S' : mode;
  if (ROUTING_GROUPS_WITH_MODE.has(group)) {
    sendOSC(`/io/in/${group}/${nInt}/mode`, wingModeStr);
    if (!_routingState.ioIn[group]) _routingState.ioIn[group] = {};
    if (!_routingState.ioIn[group][String(nInt)]) _routingState.ioIn[group][String(nInt)] = {};
    _routingState.ioIn[group][String(nInt)].mode = wingModeStr;
  }

  delete _routingState.chRoleTag[String(ch)];
  delete _routingState.chRoleTag[String(ch + 1)];

  let advanceBy = 1;
  if ((mode === 'ST' || mode === 'MS') && ch < 40) {
    const ch2 = ch + 1;
    const n2 = nInt + 1;
    const pairedApplied = applyConn(ch2, n2);
    if (pairedApplied) {
      if (mode === 'ST') {
        _routingState.chRoleTag[String(ch)] = 'L';
        _routingState.chRoleTag[String(ch2)] = 'R';
      } else {
        _routingState.chRoleTag[String(ch)] = 'Mid';
        _routingState.chRoleTag[String(ch2)] = 'Side';
      }
      advanceBy = 2;
    }
  }

  if (_routingState.chAutoAdvance && _routingState.chUnlockOn) {
    _routingState.chTabSelectedCh = Math.min(40, ch + advanceBy);
  }

  _routingRenderTab();
}

function _routingChSrcLabelColor(ch, conn, isNone) {
  if (isNone || !conn || conn === 'OFF') return 'var(--text-muted)';

  const parsed = _routingParseConn(conn);
  if (!parsed.group) return 'var(--orange)';

  const uiGroup = _routingSourceGroupFromWing(parsed.group);
  const n = parseInt(parsed.n, 10);
  const sourceMode = ((_routingState.ioIn[uiGroup] || {})[String(n)] || {}).mode || null;

  // If this channel is the second member of an adjacent pair, drive color from
  // the primary source mode so returning to M resets both labels consistently.
  if (Number.isFinite(n) && n > 1) {
    const prevConn = _routingParseConn(_routingState.chConn[String(ch - 1)] || state.channels?.[ch - 2]?.in_conn);
    const prevGroup = _routingSourceGroupFromWing(prevConn.group || '');
    const prevN = parseInt(prevConn.n, 10);
    const isSecondOfPair = prevGroup === uiGroup && Number.isFinite(prevN) && prevN === (n - 1);
    if (isSecondOfPair) {
      const prevMode = ((_routingState.ioIn[uiGroup] || {})[String(n - 1)] || {}).mode || null;
      if (prevMode === 'ST') return '#00b0c0';
      if (prevMode === 'M/S') return '#c86400';
      return 'var(--orange)';
    }
  }

  if (sourceMode === 'ST') return '#00b0c0';
  if (sourceMode === 'M/S') return '#c86400';

  return 'var(--orange)';
}

function _routingConnLabelWithRole(ch, conn) {
  const base = _routingConnLabel(conn);
  if (!base || base === 'NONE') return base;
  let role = _routingState.chRoleTag[String(ch)] || '';
  if (!role) {
    const selected = _routingState.chTabSelectedCh;
    const mode = _routingState.chAssignMode || 'M';
    if ((mode === 'ST' || mode === 'MS') && selected && (ch === selected || ch === selected + 1)) {
      role = (mode === 'ST')
        ? (ch === selected ? 'L' : 'R')
        : (ch === selected ? 'Mid' : 'Side');
    }
  }
  return role ? `${base} (${role})` : base;
}

function _routingConnLabel(conn) {
  if (!conn || conn === 'OFF' || conn === '0') return 'NONE';
  // If already "GROUP N" string format, return as-is
  const str = String(conn).trim().toUpperCase();
  // Try to parse "GROUP N" (e.g. "A 7", "LCL 3")
  const m = str.match(/^([A-Z$]+)\s+(\d+)$/);
  if (m) {
    const group = m[1];
    const friendly = {
      A: 'AES A',
      B: 'AES B',
      C: 'AES C',
      LCL: 'LOCAL',
      AUX: 'AUX',
      SC: 'STAGE',
      CRD: 'CARD',
      USR: 'USER',
      PLAY: 'PLAYER',
    }[group] || group;
    return `${friendly} ${m[2]}`;
  }
  // Integer or unknown — just show raw
  return str;
}

function _routingOpenChPicker(ch) {
  const conn = _routingState.chConn[String(ch)] || '';
  const parsed = _routingParseConn(conn);
  const chName = (state.channels[ch - 1] || {}).name ?? `CH ${ch}`;
  _routingOpenPicker({
    title: `CH ${ch} — ${chName}`,
    initialGroup: parsed.group || 'A',
    initialN: parsed.n || 1,
    onApply: (group, n) => {
      if (!_routingChannelConnField(ch, 'grp')) return;
      const value = group === 'OFF' ? 'OFF' : `${group} ${n}`;
      // Wing expects nested conn fields for channel source assignment.
      sendOSC(`/ch/${ch}/in/conn/${_routingChannelConnField(ch, 'grp')}`, group);
      if (group !== 'OFF') sendOSC(`/ch/${ch}/in/conn/${_routingChannelConnField(ch, 'in')}`, parseInt(n, 10));
      _routingState.chConn[String(ch)] = value;
      const el = document.getElementById(`routing-ch-src-${ch}`);
      if (el) {
        const label = _routingConnLabel(value);
        el.textContent = label;
        el.style.color = value === 'OFF' ? 'var(--text-muted)' : 'var(--orange)';
      }
    },
  });
}

function _routingParseConn(conn) {
  if (!conn) return { group: null, n: null };
  const m = String(conn).trim().toUpperCase().match(/^([A-Z$]+)\s+(\d+)$/);
  if (m) return { group: m[1], n: parseInt(m[2]) };
  return { group: null, n: null };
}

// ── Sources Tab ───────────────────────────────────────────────────────────────

function _routingBuildSources() {
  const group = _routingState.sourceGroup;
  const selected = _routingState.selectedSource;
  const isRO = ROUTING_GROUPS_RO.has(group);
  const isUSR = group === 'USR';
  const maxN = _routingSourceGroupMax(group);
  const groupData = _routingState.ioIn[group] || {};

  const groupTabs = Object.keys(ROUTING_IN_GROUPS).map(g => `
    <button onclick="_routingSetSourceGroup('${g}')"
      style="border:none;border-bottom:2px solid ${g === group ? 'var(--orange)' : 'transparent'};
        background:transparent;padding:6px 12px;font-size:10px;font-weight:700;
        letter-spacing:1px;color:${g === group ? 'var(--orange)' : 'var(--text-muted)'};
        cursor:pointer;white-space:nowrap;transition:color .12s,border-color .12s;">
      ${ROUTING_GROUP_LABEL[g] || g}
    </button>`).join('');

  // Source cards
  const cards = [];
  for (let n = 1; n <= maxN; n++) {
    const src = groupData[String(n)] || {};
    const name = src.name || '';
    const colorHex = ROUTING_COLORS[src.col || 0] || null;
    const isSelected = selected && selected.group === group && selected.n === n;
    const hasPhantom = ROUTING_GROUPS_WITH_GAIN.has(group) && src.vph;
    const isMuted = src.mute;
    const hasPol = src.pol;
    const srcLevel = _routingGetSourceMeter(group, n);

    cards.push(`
      <div onclick="_routingSelectSource('${group}',${n})"
        style="background:${isSelected ? 'var(--bg-surface)' : 'var(--bg-panel)'};
          border:1px solid ${isSelected ? 'var(--orange-dim)' : 'var(--border)'};
          border-radius:3px;padding:8px 10px;min-height:68px;cursor:pointer;transition:border-color .12s;
          display:flex;align-items:center;gap:8px;"
        onmouseover="this.style.borderColor='${isSelected ? 'var(--orange)' : 'var(--border-hi)'}'"
        onmouseout="this.style.borderColor='${isSelected ? 'var(--orange-dim)' : 'var(--border)'}'">
        <div style="width:3px;height:28px;border-radius:1px;
          background:${colorHex || 'var(--border-hi)'};flex-shrink:0;"></div>
        <div style="font-size:9px;font-weight:700;color:var(--text-muted);min-width:22px;">${n}</div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:11px;font-weight:600;color:${name ? 'var(--text-primary)' : 'var(--text-muted)'};
            overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">${name || '—'}</div>
          <div style="display:flex;gap:4px;margin-top:2px;">
            ${hasPhantom ? `<span style="font-size:8px;background:#1a3a2a;color:#3ddc84;border-radius:2px;padding:1px 4px;">48V</span>` : ''}
            ${isMuted ? `<span style="font-size:8px;background:#3a1a1a;color:#e84040;border-radius:2px;padding:1px 4px;">MUTE</span>` : ''}
            ${hasPol ? `<span style="font-size:8px;background:#1a1a3a;color:#4a9eff;border-radius:2px;padding:1px 4px;">POL</span>` : ''}
          </div>
        </div>
        <div style="width:6px;align-self:stretch;border-radius:999px;background:var(--bg-surface);overflow:hidden;display:flex;align-items:flex-end;">
          <div class="routing-meter-fill" data-meter-kind="source" data-meter-group="${group}" data-meter-n="${n}" data-meter-axis="y"
            style="width:100%;height:${_routingMeterPct(srcLevel)}%;
              opacity:${srcLevel > 0.005 ? '1' : '0.35'};
              background:linear-gradient(180deg,var(--green,#3ddc84),#00d4d4);transition:height .09s linear,opacity .12s;"></div>
        </div>
      </div>`);
  }

  // Inline editor panel
  let editorHtml = '';
  if (selected && selected.group === group) {
    editorHtml = _routingBuildSourceEditor(group, selected.n, isRO, isUSR);
  }

  return `
<div style="display:flex;flex-direction:column;height:100%;">
  <!-- Group tab strip -->
  <div style="display:flex;overflow-x:auto;border-bottom:1px solid var(--border);
    padding:0 16px;flex-shrink:0;background:var(--bg-panel);scrollbar-width:none;">
    ${groupTabs}
  </div>
  <!-- Main area -->
  <div style="display:grid;grid-template-columns:66% 33%;flex:1;overflow:hidden;">
    <!-- Source list -->
    <div style="flex:1;overflow:auto;padding:12px 16px;">
      <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:8px;">
        ${ROUTING_GROUP_LABEL[group] || group} INPUTS${isRO ? ' — READ ONLY' : ''}
        ${isUSR ? ' — (USR sub-routing: future implementation)' : ''}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(106px,106px));gap:5px;
        max-width:883px;justify-content:flex-start;">
        ${cards.join('')}
      </div>
    </div>
    <!-- Editor -->
    <div style="border-left:1px solid var(--border);overflow:auto;padding:12px 16px;background:var(--bg-panel);">
      ${editorHtml || '<div style="font-size:10px;color:var(--text-muted);font-style:italic;">Select a source card to view details.</div>'}
    </div>
  </div>
</div>`;
}

function _routingBuildSourceEditor(group, n, isRO, isUSR) {
  const src = (_routingState.ioIn[group] || {})[String(n)] || {};
  const hasGain = ROUTING_GROUPS_WITH_GAIN.has(group);
  const colorHex = ROUTING_COLORS[src.col || 0];
  const gainDb = typeof src.g === 'number' ? src.g.toFixed(1) : '0.0';

  const roNote = isRO
    ? `<div style="font-size:10px;color:var(--text-muted);font-style:italic;margin-bottom:10px;">
        Properties controlled by Wing — read only.</div>`
    : '';
  const usrNote = isUSR
    ? `<div style="font-size:10px;color:var(--text-muted);font-style:italic;margin-bottom:10px;">
        User Signal/Patch sub-routing: future implementation.</div>`
    : '';

  const field = (label, id, type, value, extra = '') => `
    <label style="display:block;margin-bottom:8px;">
      <div style="font-size:9px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:3px;">${label}</div>
      <input type="${type}" id="${id}" value="${_esc(String(value))}" ${isRO ? 'disabled' : ''}
        ${extra}
        style="width:100%;box-sizing:border-box;background:var(--bg-surface);border:1px solid var(--border);
          color:var(--text-primary);padding:5px 8px;border-radius:3px;font-size:11px;
          ${isRO ? 'opacity:.5;cursor:not-allowed;' : ''}">
    </label>`;

  const toggle = (label, param, checked) => `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
      <div style="font-size:10px;color:var(--text-dim);">${label}</div>
      <button onclick="${isRO ? '' : `_routingToggleSource('${group}',${n},'${param}',${!checked})`}"
        style="border:1px solid ${checked ? 'var(--orange)' : 'var(--border)'};
          background:${checked ? 'rgba(232,130,10,.15)' : 'var(--bg-surface)'};
          color:${checked ? 'var(--orange)' : 'var(--text-muted)'};
          padding:2px 10px;border-radius:2px;font-size:10px;font-weight:700;
          cursor:${isRO ? 'not-allowed' : 'pointer'};${isRO ? 'opacity:.5;' : ''}">
        ${checked ? 'ON' : 'OFF'}
      </button>
    </div>`;

  return `
<div style="font-size:10px;font-weight:700;letter-spacing:1.5px;color:var(--text-muted);margin-bottom:10px;">
  ${ROUTING_GROUP_LABEL[group] || group} ${n}
  <button onclick="_routingState.selectedSource=null;_routingRenderTab()"
    style="float:right;border:none;background:none;color:var(--text-muted);cursor:pointer;font-size:12px;">✕</button>
</div>
${roNote}${usrNote}

${field('NAME', `rsrc-name-${group}-${n}`, 'text', src.name || '', `maxlength="16" onblur="_routingSetSourceProp('${group}',${n},'name',this.value)"`)}

<div style="margin-bottom:8px;">
  <div style="font-size:9px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:4px;">COLOR</div>
  <div style="display:flex;flex-wrap:wrap;gap:3px;">
    ${ROUTING_COLORS.slice(1).map((hex, i) => `
      <div onclick="${isRO ? '' : `_routingSetSourceProp('${group}',${n},'col',${i + 1})`}"
        style="width:16px;height:16px;border-radius:2px;background:${hex};cursor:${isRO ? 'not-allowed' : 'pointer'};
          border:2px solid ${(src.col || 0) === i + 1 ? '#fff' : 'transparent'};
          ${isRO ? 'opacity:.4;' : ''}box-sizing:border-box;">
      </div>`).join('')}
    <div onclick="${isRO ? '' : `_routingSetSourceProp('${group}',${n},'col',0)`}"
      style="width:16px;height:16px;border-radius:2px;background:var(--border-hi);cursor:${isRO ? 'not-allowed' : 'pointer'};
        border:2px solid ${(src.col || 0) === 0 ? '#fff' : 'transparent'};
        ${isRO ? 'opacity:.4;' : ''}box-sizing:border-box;" title="No color">
    </div>
  </div>
</div>

${toggle('MUTE', 'mute', !!src.mute)}
${!ROUTING_GROUPS_RO.has(group) ? toggle('POLARITY', 'pol', !!src.pol) : ''}
${hasGain ? toggle('PHANTOM 48V', 'vph', !!src.vph) : ''}
${hasGain ? field('GAIN (dB)', `rsrc-gain-${group}-${n}`, 'number', gainDb, `min="-3" max="45.5" step="0.5" onblur="_routingSetSourceProp('${group}',${n},'g',parseFloat(this.value))"`) : ''}

${field('TAGS', `rsrc-tags-${group}-${n}`, 'text', src.tags || '', `maxlength="80" onblur="_routingSetSourceProp('${group}',${n},'tags',this.value)"`)}`;
}

function _routingSetSourceGroup(group) {
  _routingState.sourceGroup = group;
  _routingState.selectedSource = null;
  _routingRenderTab();
}

function _routingSelectSource(group, n) {
  const cur = _routingState.selectedSource;
  if (cur && cur.group === group && cur.n === n) {
    _routingState.selectedSource = null;
  } else {
    _routingState.selectedSource = { group, n };
  }
  _routingRenderTab();
}

function _routingSetSourceProp(group, n, param, value) {
  if (ROUTING_GROUPS_RO.has(group)) return;
  const grpData = _routingState.ioIn[group] = _routingState.ioIn[group] || {};
  const entry = grpData[String(n)] = grpData[String(n)] || {};
  entry[param] = value;

  const oscParam = param === 'vph' ? 'vph' : param;  // keep as-is
  sendOSC(`/io/in/${group}/${n}/${oscParam}`, value);
  _routingRenderTab();
}

function _routingToggleSource(group, n, param, newVal) {
  _routingSetSourceProp(group, n, param, newVal ? 1 : 0);
}

// ── Outputs Tab ───────────────────────────────────────────────────────────────

function _routingBuildOutputs() {
  const group = _routingState.outputGroup;
  const selected = _routingState.selectedOutput;
  const maxN = ROUTING_OUT_GROUPS[group] || 0;
  const groupData = _routingState.ioOut[group] || {};

  const groupTabs = Object.keys(ROUTING_OUT_GROUPS).map(g => `
    <button onclick="_routingSetOutputGroup('${g}')"
      style="border:none;border-bottom:2px solid ${g === group ? 'var(--orange)' : 'transparent'};
        background:transparent;padding:6px 12px;font-size:10px;font-weight:700;
        letter-spacing:1px;color:${g === group ? 'var(--orange)' : 'var(--text-muted)'};
        cursor:pointer;white-space:nowrap;transition:color .12s,border-color .12s;">
      ${ROUTING_GROUP_LABEL[g] || g}
    </button>`).join('');

  const cards = [];
  for (let n = 1; n <= maxN; n++) {
    const out = groupData[String(n)] || { grp: 'OFF', in: 1 };
    const srcGrp = out.grp || 'OFF';
    const srcN = out.in || 1;
    const isOff = srcGrp === 'OFF';
    const isSelected = !!selected && selected.group === group && selected.n === n;
    const srcLabel = isOff ? 'OFF' : `${ROUTING_GROUP_LABEL[srcGrp] || srcGrp} ${srcN}`;
    const outLevel = isOff ? 0 : _routingGetSourceMeter(srcGrp, srcN);

    cards.push(`
      <div onclick="_routingOpenOutPicker('${group}',${n})"
        style="background:${isSelected ? 'var(--bg-surface)' : 'var(--bg-panel)'};
          border:1px solid ${isSelected ? 'var(--orange-dim)' : 'var(--border)'};border-radius:3px;
          padding:8px 10px;cursor:pointer;transition:border-color .12s;display:flex;
          flex-direction:column;gap:4px;"
        onmouseover="this.style.borderColor='${isSelected ? 'var(--orange)' : 'var(--border-hi)'}'"
        onmouseout="this.style.borderColor='${isSelected ? 'var(--orange-dim)' : 'var(--border)'}'">
        <div style="font-size:9px;font-weight:700;color:var(--text-muted);">
          OUT ${n}
        </div>
        <div style="font-size:11px;font-weight:700;color:${isOff ? 'var(--text-muted)' : 'var(--orange)'};"
          id="routing-out-src-${group}-${n}">
          ${srcLabel}
        </div>
        <div style="height:4px;border-radius:999px;background:var(--bg-surface);overflow:hidden;">
          <div id="routing-out-meter-${group}-${n}" class="routing-meter-fill" data-meter-kind="output" data-meter-group="${srcGrp}" data-meter-n="${srcN}"
            style="height:100%;width:${_routingMeterPct(outLevel)}%;
              opacity:${outLevel > 0.005 ? '1' : '0.35'};
              background:linear-gradient(90deg,#00d4d4,var(--green,#3ddc84));transition:width .09s linear,opacity .12s;"></div>
        </div>
        <div style="font-size:8px;color:var(--text-muted);">↓ click to assign</div>
      </div>`);
  }

  return `
<div style="display:flex;flex-direction:column;height:100%;">
  <div style="display:flex;overflow-x:auto;border-bottom:1px solid var(--border);
    padding:0 16px;flex-shrink:0;background:var(--bg-panel);scrollbar-width:none;">
    ${groupTabs}
  </div>
  <div style="flex:1;overflow:auto;padding:12px 16px;">
    <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:8px;">
      ${ROUTING_GROUP_LABEL[group] || group} OUTPUTS — click an output to assign its source
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:5px;">
      ${cards.join('')}
    </div>
  </div>
</div>`;
}

function _routingSetOutputGroup(group) {
  _routingState.outputGroup = group;
  _routingState.selectedOutput = { group, n: 1 };
  _routingRenderTab();
}

function _routingOpenOutPicker(outGroup, outN) {
  _routingState.selectedOutput = { group: outGroup, n: outN };
  const cur = (_routingState.ioOut[outGroup] || {})[String(outN)] || { grp: 'A', in: 1 };
  _routingOpenPicker({
    title: `${ROUTING_GROUP_LABEL[outGroup] || outGroup} OUT ${outN}`,
    initialGroup: _routingSourceGroupFromWing(cur.grp || 'A'),
    initialN: cur.in || 1,
    onApply: (srcGroup, srcN) => {
      const uiGroup = _routingSourceGroupFromWing(srcGroup);
      const wingGroup = _routingSourceGroupToWing(srcGroup);
      if (!_routingState.ioOut[outGroup]) _routingState.ioOut[outGroup] = {};
      if (!_routingState.ioOut[outGroup][String(outN)]) _routingState.ioOut[outGroup][String(outN)] = { grp: 'OFF', in: 1 };
      _routingState.ioOut[outGroup][String(outN)].grp = uiGroup;
      _routingState.ioOut[outGroup][String(outN)].in  = srcN;
      sendOSC(`/io/out/${outGroup}/${outN}/grp`, wingGroup);
      if (wingGroup !== 'OFF') sendOSC(`/io/out/${outGroup}/${outN}/in`, srcN);
      const el = document.getElementById(`routing-out-src-${outGroup}-${outN}`);
      if (el) {
        const isOff = uiGroup === 'OFF';
        el.textContent = isOff ? 'OFF' : `${ROUTING_GROUP_LABEL[uiGroup] || uiGroup} ${srcN}`;
        el.style.color = isOff ? 'var(--text-muted)' : 'var(--orange)';
      }
      const meterEl = document.getElementById(`routing-out-meter-${outGroup}-${outN}`);
      if (meterEl) {
        meterEl.dataset.meterGroup = uiGroup;
        meterEl.dataset.meterN = String(srcN);
      }
      _routingRefreshMeters();
    },
  });
}

// ── Assignment Picker Modal ────────────────────────────────────────────────────

function _routingOpenPicker({ title, initialGroup, initialN, onApply }) {
  _routingState.pickerOpen   = true;
  _routingState.pickerContext = onApply;
  _routingState.pickerGroup  = initialGroup || 'A';
  _routingState.pickerN      = initialN || 1;

  const titleEl = document.getElementById('routingPickerTitle');
  if (titleEl) titleEl.textContent = title;

  const groupSel = document.getElementById('routingPickerGroup');
  if (groupSel) groupSel.value = _routingState.pickerGroup;

  _routingPickerGroupChanged();

  const nSel = document.getElementById('routingPickerN');
  if (nSel) nSel.value = String(_routingState.pickerN);

  document.getElementById('routingPickerBackdrop').style.display = '';
  document.getElementById('routingPickerModal').style.display = '';
}

function _routingPickerGroupChanged() {
  const groupSel = document.getElementById('routingPickerGroup');
  const nSel     = document.getElementById('routingPickerN');
  if (!groupSel || !nSel) return;

  const group = groupSel.value;
  _routingState.pickerGroup = group;

  nSel.innerHTML = '';
  if (group === 'OFF') {
    const opt = document.createElement('option');
    opt.value = '0'; opt.textContent = '—';
    nSel.appendChild(opt);
    nSel.disabled = true;
    return;
  }

  nSel.disabled = false;
  const maxN = _routingSourceGroupMax(group);
  const curN = _routingState.pickerN;
  for (let i = 1; i <= maxN; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    const srcName = ((_routingState.ioIn[group] || {})[String(i)] || {}).name || '';
    opt.textContent = srcName ? `${i} — ${srcName}` : String(i);
    if (i === curN) opt.selected = true;
    nSel.appendChild(opt);
  }
}

function _routingPickerApply() {
  const groupSel = document.getElementById('routingPickerGroup');
  const nSel     = document.getElementById('routingPickerN');
  if (!groupSel) return;
  const group = groupSel.value;
  const n = group === 'OFF' ? 0 : parseInt(nSel?.value || '1');
  if (typeof _routingState.pickerContext === 'function') {
    _routingState.pickerContext(group, n);
  }
  _routingClosePicker();
}

function _routingClosePicker() {
  _routingState.pickerOpen    = false;
  _routingState.pickerContext = null;
  const backdrop = document.getElementById('routingPickerBackdrop');
  const modal    = document.getElementById('routingPickerModal');
  if (backdrop) backdrop.style.display = 'none';
  if (modal)    modal.style.display    = 'none';
}

// ── Partial DOM Updates (without full re-render) ──────────────────────────────

function _routingPartialUpdate(kind, group, n) {
  if (_routingState.tab === 'sources' && kind === 'in'
      && group === _routingState.sourceGroup) {
    // Only full re-render if the selected source changed
    if (_routingState.selectedSource &&
        _routingState.selectedSource.group === group &&
        _routingState.selectedSource.n === n) {
      _routingRenderTab();
    }
    // Otherwise, just update the card badges
    // (full re-render is simpler and fast enough for the grid)
    else {
      _routingRenderTab();
    }
  } else if (_routingState.tab === 'outputs' && kind === 'out'
             && group === _routingState.outputGroup) {
    const out = (_routingState.ioOut[group] || {})[String(n)] || { grp: 'OFF', in: 1 };
    const el  = document.getElementById(`routing-out-src-${group}-${n}`);
    if (el) {
      const isOff = (out.grp || 'OFF') === 'OFF';
      el.textContent = isOff ? 'OFF' : `${ROUTING_GROUP_LABEL[out.grp] || out.grp} ${out.in}`;
      el.style.color = isOff ? 'var(--text-muted)' : 'var(--orange)';
    }
    const meterEl = document.getElementById(`routing-out-meter-${group}-${n}`);
    if (meterEl) {
      meterEl.dataset.meterGroup = String(out.grp || 'OFF');
      meterEl.dataset.meterN = String(out.in || 1);
    }
    _routingRefreshMeters();
  }
}

// ── Utility ───────────────────────────────────────────────────────────────────

function _esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Admin-only utility diagnostics snapshot.
function routingGetDiagnosticsSnapshot() {
  const chConnEntries = Object.entries(_routingState.chConn || {});
  const ioOut = _routingState.ioOut || {};
  const ioIn = _routingState.ioIn || {};

  const firstConn = chConnEntries
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .find(([, v]) => v && String(v).toUpperCase() !== 'OFF');

  const outputSamples = [];
  Object.keys(ioOut).forEach(outGroup => {
    const groupMap = ioOut[outGroup] || {};
    Object.keys(groupMap).forEach(n => {
      const row = groupMap[n] || {};
      const uiGrp = String(row.grp || 'OFF').toUpperCase();
      if (uiGrp === 'OFF') return;
      outputSamples.push({
        out: `${outGroup} ${n}`,
        uiGroup: uiGrp,
        wingGroup: _routingSourceGroupToWing(uiGrp),
        input: Number(row.in || 1),
      });
    });
  });

  const sourceGroupCount = Object.values(ioIn).reduce((acc, groupMap) => {
    if (!groupMap || typeof groupMap !== 'object') return acc;
    return acc + Object.keys(groupMap).length;
  }, 0);

  return {
    at: new Date().toISOString(),
    activeTab: _routingState.tab,
    channelConnCount: chConnEntries.length,
    firstChannelConn: firstConn
      ? {
          ch: Number(firstConn[0]),
          raw: firstConn[1],
          label: _routingConnLabel(firstConn[1]),
        }
      : null,
    sourceGroupsSeen: Object.keys(ioIn).length,
    sourceSlotsSeen: sourceGroupCount,
    outputGroupsSeen: Object.keys(ioOut).length,
    outputRoutesActive: outputSamples.length,
    outputSamples: outputSamples.slice(0, 8),
  };
}
