// CtrlBridge v2027.01.01f — Mixer Model, Layer Navigation, Strip Rendering
// ── MIXER MODEL ──────────────────────────────────────
// Single source of truth for all strip types, mirroring the Wing's state.
// All arrays are 1-indexed via objects keyed by string channel number.

function makeStrip(n, prefix) {
  return {
    id: n, name: `${prefix} ${n}`,
    fader: 0.75, pan: 0.0, muted: false, solo: false,
    recArmed: false, meter: [0,0], clip: [false,false], eqBands: [0,0,0,0],
    gateActive: false, dynActive: false,
  };
}

// Build full Wing mixer model
state.channels = Array.from({length:40}, (_,i) => makeStrip(i+1,'CH'));
state.aux       = Array.from({length:8},  (_,i) => makeStrip(i+1,'AUX'));
state.buses     = Array.from({length:16}, (_,i) => makeStrip(i+1,'BUS'));
state.mains     = Array.from({length:4},  (_,i) => makeStrip(i+1,'MAIN'));
state.matrix    = Array.from({length:8},  (_,i) => makeStrip(i+1,'MTX'));
state.dca       = Array.from({length:16}, (_,i) => makeStrip(i+1,'DCA'));
state.userCustomLayouts = {
  user_custom_1: Array.from({ length: 16 }, () => null),
  user_custom_2: Array.from({ length: 16 }, () => null),
};

const CUSTOM_LAYER_KEYS = ['user_custom_1', 'user_custom_2'];
const CUSTOM_SLOT_COUNT = 16;
const CUSTOM_STRIP_LIMITS = { ch: 40, aux: 8, bus: 16, dca: 16, mtx: 8, main: 4 };
const CUSTOM_LAYER_DEFAULT_LABELS = {
  user_custom_1: 'User Custom 1',
  user_custom_2: 'User Custom 2',
};
let _customLayoutSaveTimer = null;
let _customDragState = null;

// Layer config: defines what each sidebar nav item shows
const LAYERS = {
  // tabSize = max strips per tab page; slice() handles the last page being smaller
  ch:     { strips: ()=>state.channels, prefix:'CH',   tabs:['CH 1–16','CH 17–32','CH 33–40'], tabSize:16, stripType:'ch',   color:'#e8820a' },
  aux:    { strips: ()=>state.aux,      prefix:'AUX',  tabs:['AUX 1–8'],                       tabSize:8,  stripType:'aux',  color:'#4a9eff' },
  bus:    { strips: ()=>state.buses,    prefix:'BUS',  tabs:['BUS 1–8','BUS 9–16'],            tabSize:8,  stripType:'bus',  color:'#00d4d4' },
  matrix: { strips: ()=>state.matrix,  prefix:'MTX',  tabs:['MTX 1–8'],                       tabSize:8,  stripType:'mtx',  color:'#3ddc84' },
  dca:    { strips: ()=>state.dca,      prefix:'DCA',  tabs:['DCA 1–8','DCA 9–16'],            tabSize:8,  stripType:'dca',  color:'#f5a623' },
  main:   { strips: ()=>state.mains,    prefix:'MAIN', tabs:['MAINS 1–4'],                     tabSize:4,  stripType:'main', color:'#e84040' },
  user_custom_1: { strips: ()=>[], prefix:'CUS1', tabs:['USER CUSTOM 1'], tabSize:16, stripType:'user_custom_1', color:'#a170ff', isCustom:true, customKey:'user_custom_1' },
  user_custom_2: { strips: ()=>[], prefix:'CUS2', tabs:['USER CUSTOM 2'], tabSize:16, stripType:'user_custom_2', color:'#5cbcff', isCustom:true, customKey:'user_custom_2' },
};

let activeTabIndex = 0;

if (!state.userCustomLabels) {
  state.userCustomLabels = { ...CUSTOM_LAYER_DEFAULT_LABELS };
}

function _customLabelsStorageKey() {
  const user = state.currentUser || {};
  const ident = String(user.username || user.id || user.email || 'default').toLowerCase();
  return `wing_custom_layer_labels_${ident}`;
}

function _normalizeCustomLayerLabel(value, fallback) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  if (!text) return fallback;
  return text.slice(0, 28);
}

function _normalizeCustomLayerLabels(raw) {
  return {
    user_custom_1: _normalizeCustomLayerLabel(raw?.user_custom_1, CUSTOM_LAYER_DEFAULT_LABELS.user_custom_1),
    user_custom_2: _normalizeCustomLayerLabel(raw?.user_custom_2, CUSTOM_LAYER_DEFAULT_LABELS.user_custom_2),
  };
}

function _loadCustomLayerLabels() {
  try {
    const raw = JSON.parse(localStorage.getItem(_customLabelsStorageKey()) || 'null');
    state.userCustomLabels = _normalizeCustomLayerLabels(raw || {});
  } catch (_err) {
    state.userCustomLabels = { ...CUSTOM_LAYER_DEFAULT_LABELS };
  }
}

function _saveCustomLayerLabels() {
  try {
    localStorage.setItem(_customLabelsStorageKey(), JSON.stringify(state.userCustomLabels));
  } catch (_err) {
    // best effort
  }
}

function _customLayerDisplayName(layerKey) {
  const fallback = CUSTOM_LAYER_DEFAULT_LABELS[layerKey] || 'Custom Layer';
  return _normalizeCustomLayerLabel(state.userCustomLabels?.[layerKey], fallback);
}

function _applyCustomLayerLabelsToSidebar() {
  const c1 = document.getElementById('label-user-custom-1');
  const c2 = document.getElementById('label-user-custom-2');
  if (c1) c1.textContent = _customLayerDisplayName('user_custom_1');
  if (c2) c2.textContent = _customLayerDisplayName('user_custom_2');
}

function openCustomLayerRename(layerKey) {
  if (!CUSTOM_LAYER_KEYS.includes(layerKey)) return;
  if (!_isCustomAvailableForCurrentUser()) return;
  const currentName = _customLayerDisplayName(layerKey);
  const nextName = window.prompt('Rename custom layer (leave blank to reset default name)', currentName);
  if (nextName === null) return;

  const fallback = CUSTOM_LAYER_DEFAULT_LABELS[layerKey];
  const trimmed = String(nextName || '').trim();
  if (!trimmed) {
    if (currentName !== fallback) {
      const ok = window.confirm(`Reset this layer name to "${fallback}"?`);
      if (!ok) return;
    }
    state.userCustomLabels[layerKey] = fallback;
  } else {
    state.userCustomLabels[layerKey] = _normalizeCustomLayerLabel(trimmed, fallback);
  }
  _applyCustomLayerLabelsToSidebar();
  _saveCustomLayerLabels();

  if (state.currentLayer === layerKey) {
    const navEl = document.getElementById(layerKey === 'user_custom_1' ? 'nav-user-custom-1' : 'nav-user-custom-2');
    selectLayer(layerKey, navEl);
  }
}

// ── INIT ─────────────────────────────────────────────
function initChannels() {
  refreshCustomSidebarSection();
  selectLayer('ch', document.getElementById('nav-ch'));
  animateMeters();
}

function _isCustomAvailableForCurrentUser() {
  return !!state.currentUser && String(state.currentUser.role || '').toLowerCase() !== 'guest';
}

function refreshCustomSidebarSection() {
  const section = document.getElementById('sidebarCustomUserStrip');
  if (!section) return;
  _loadCustomLayerLabels();
  _applyCustomLayerLabelsToSidebar();
  const available = _isCustomAvailableForCurrentUser();
  section.style.display = available ? '' : 'none';
  if (!available && CUSTOM_LAYER_KEYS.includes(state.currentLayer)) {
    selectLayer('ch', document.getElementById('nav-ch'));
  }
  if (available) {
    loadUserCustomLayouts();
  }
}

// ── SELECT LAYER (sidebar click) ─────────────────────
function selectLayer(layerKey, navEl) {
  if (CUSTOM_LAYER_KEYS.includes(layerKey) && !_isCustomAvailableForCurrentUser()) {
    return;
  }

  // First, switch to home view (deselects any active navigation view)
  setView('home');
  
  state.currentLayer = layerKey;
  activeTabIndex = 0;

  // Update sidebar active state
  document.querySelectorAll('.sidebar-item').forEach(el => el.classList.remove('active'));
  if (navEl) navEl.classList.add('active');

  const layer = LAYERS[layerKey];
  if (!layer) return;

  const tabLabels = layer.isCustom
    ? [_customLayerDisplayName(layer.customKey).toUpperCase()]
    : layer.tabs;

  // Build layer tabs
  const tabsEl = document.getElementById('layerTabs');
  tabsEl.innerHTML = tabLabels.map((label, i) => `
    <div class="layer-tab ${i===0?'active':''}" onclick="selectTab(${i})">${label}</div>
  `).join('');
  if (layer.isCustom) {
    _renderCustomLayerActions(tabsEl, layer.customKey);
  }

  renderCurrentStrips();
}

function _renderCustomLayerActions(tabsEl, layerKey) {
  const actions = document.createElement('div');
  actions.className = 'custom-layer-actions';
  const sourceLayerKey = layerKey === 'user_custom_1' ? 'user_custom_2' : 'user_custom_1';
  const sourceLabel = _customLayerDisplayName(sourceLayerKey);
  actions.innerHTML = `
    <button class="custom-layer-action-btn" type="button" id="customCopyFromOtherBtn">Copy from ${sourceLabel}</button>
    <button class="custom-layer-action-btn danger" type="button" id="customClearLayerBtn">Clear This Layer</button>
  `;
  tabsEl.appendChild(actions);

  const copyBtn = actions.querySelector('#customCopyFromOtherBtn');
  const clearBtn = actions.querySelector('#customClearLayerBtn');

  copyBtn?.addEventListener('click', () => {
    const source = Array.isArray(state.userCustomLayouts[sourceLayerKey])
      ? state.userCustomLayouts[sourceLayerKey]
      : [];
    const copied = source.slice(0, CUSTOM_SLOT_COUNT).map((entry) => {
      if (!entry) return null;
      return { strip_type: entry.strip_type, id: Number(entry.id) };
    });
    while (copied.length < CUSTOM_SLOT_COUNT) copied.push(null);
    state.userCustomLayouts[layerKey] = copied;
    renderCurrentStrips();
    scheduleUserCustomLayoutSave();
    if (typeof addNotification === 'function') {
      addNotification('success', 'Custom layout copied', `Copied slots from ${sourceLabel}.`, []);
    }
  });

  clearBtn?.addEventListener('click', () => {
    const hasAny = (state.userCustomLayouts[layerKey] || []).some((entry) => !!entry);
    if (!hasAny) return;
    const ok = window.confirm('Clear all 16 slots in this custom layer?');
    if (!ok) return;
    state.userCustomLayouts[layerKey] = Array.from({ length: CUSTOM_SLOT_COUNT }, () => null);
    renderCurrentStrips();
    scheduleUserCustomLayoutSave();
  });
}

// ── SELECT TAB (page within a layer) ─────────────────
function selectTab(idx) {
  activeTabIndex = idx;
  document.querySelectorAll('.layer-tab').forEach((t,i) => t.classList.toggle('active', i===idx));
  renderCurrentStrips();
}

// ── RENDER STRIPS FOR CURRENT LAYER + TAB ────────────
function renderCurrentStrips() {
  const layer     = LAYERS[state.currentLayer];
  if (!layer) return;
  const container = document.getElementById('stripsScroll');
  if (!container) return;

  if (layer.isCustom) {
    renderCustomLayer(layer, container);
    return;
  }

  const allStrips = layer.strips();
  const start     = activeTabIndex * layer.tabSize;
  const page      = allStrips.slice(start, start + layer.tabSize);
  container.innerHTML = '';

  page.forEach((ch, pageIdx) => {
    const globalIdx = start + pageIdx;
    const el = createStrip(ch, globalIdx, layer.stripType, layer.color);
    container.appendChild(el);
  });
}

// ── RENDER STRIPS (legacy alias used by snapshot handler) ──
function renderStrips() { renderCurrentStrips(); }

// Re-render a single strip if it is currently visible on screen.
// Called by WS handlers after they update the state array so the strip
// immediately reflects the new attribute without a full re-render.
function refreshStripIfVisible(stripType, id) {
  const layer = LAYERS[state.currentLayer];
  if (!layer || layer.stripType !== stripType) return;  // wrong layer shown
  const allStrips = layer.strips();
  const start     = activeTabIndex * layer.tabSize;
  const page      = allStrips.slice(start, start + layer.tabSize);
  const globalIdx = allStrips.findIndex(ch => ch.id === id);
  if (globalIdx < start || globalIdx >= start + page.length) return;  // not on this page
  const ch    = allStrips[globalIdx];
  const oldEl = document.getElementById(`strip-${stripType}-${id}`);
  if (!oldEl) return;
  const newEl = createStrip(ch, globalIdx, stripType, layer.color);
  oldEl.replaceWith(newEl);
}

function _stripThemeIconVariant() {
  const root = document.documentElement;
  if (root.classList.contains('light')) return 'l';
  if (root.classList.contains('mid')) return 'mg';
  return 'd';
}

function _stripIconIdFromNumericIndex(num) {
  if (!Number.isFinite(num) || !Number.isInteger(num)) return '';
  if (num >= 1 && num <= 14) return `0.${num}`;
  if (num >= 100 && num <= 114) return `1.${num - 99}`;
  if (num >= 200 && num <= 224) return `2.${num - 200}`;
  if (num >= 300 && num <= 319) return `3.${num - 300}`;
  if (num >= 400 && num <= 409) return `4.${num - 400}`;
  if (num >= 500 && num <= 524) return `5.${num - 500}`;
  if (num >= 600 && num <= 614) return `6.${num - 600}`;
  return '';
}

function _stripIconIdIsValid(id) {
  const m = String(id || '').trim().match(/^(\d+)\.(\d+)$/);
  if (!m) return false;
  const group = Number(m[1]);
  const offset = Number(m[2]);
  if (group === 0) return offset >= 1 && offset <= 14;
  if (group === 1) return offset >= 1 && offset <= 15;
  if (group === 2) return offset >= 0 && offset <= 24;
  if (group === 3) return offset >= 0 && offset <= 19;
  if (group === 4) return offset >= 0 && offset <= 9;
  if (group === 5) return offset >= 0 && offset <= 24;
  if (group === 6) return offset >= 0 && offset <= 14;
  return false;
}

function _stripNormalizeIconId(value) {
  if (value === null || typeof value === 'undefined') return '';
  const raw = String(value).trim();
  if (!raw || raw === '0') return '';
  if (raw.includes('.')) return _stripIconIdIsValid(raw) ? raw : '';

  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num)) return '';
  return _stripIconIdFromNumericIndex(num);
}

function _stripIconSrc(iconId) {
  const id = _stripNormalizeIconId(iconId);
  if (!id) return '';
  return `/static/images/icons/${id}-${_stripThemeIconVariant()}.svg`;
}

function createStrip(ch, globalIdx, stripType, accentColor) {
  // globalIdx = position in the full layer array (0-based)
  // ch.id     = 1-based Wing channel number
  const stripType_ = stripType || 'ch';
  const color      = accentColor || '#e8820a';
  const isSelected = (stripType_ === state.currentLayer && globalIdx === state.selectedChannel);

  const div = document.createElement('div');
  div.className = 'channel-strip'
    + (isSelected ? ' selected' : '')
    + (ch.muted  ? ' muted'    : '');
  div.id = `strip-${stripType_}-${ch.id}`;
  div.onclick = () => selectChannel(globalIdx, stripType_);

  const faderPct = Math.round(ch.fader * 100);
  const dbVal    = faderToDb(ch.fader);
  const panVal   = Math.round(ch.pan * 100);
  // Hide rec arm and EQ for strips that don't support it
  const hasPan   = stripType_ !== 'dca';
  const hasRec   = stripType_ === 'ch' || stripType_ === 'aux';
  const hasEQ    = stripType_ === 'ch' || stripType_ === 'aux' || stripType_ === 'bus';
  const gateLedOn = (typeof ch.gateActive !== 'undefined') ? !!ch.gateActive : !!ch.gate?.on;
  const dynLedOn  = (typeof ch.dynActive  !== 'undefined') ? !!ch.dynActive  : !!ch.dyn?.on;
  const stripIconSrc = _stripIconSrc(ch.iconId ?? ch.icon ?? '');

  div.innerHTML = `
    <div class="ch-color-bar" style="background:${color}"></div>
    <div class="ch-number">${String(ch.id).padStart(2,'0')}</div>
    <div class="strip-label-area"
      onclick="event.stopPropagation();openChSettings('${stripType_}',${ch.id})"
      title="Click to open channel settings">
      <div class="ch-name-box" id="name-${stripType_}-${ch.id}">${ch.name}</div>
      <div class="ch-strip-icon" id="icon-${stripType_}-${ch.id}">
        ${stripIconSrc
          ? `<img src="${stripIconSrc}" alt="${stripType_.toUpperCase()} icon" draggable="false" onerror="this.style.display='none';this.removeAttribute('src');this.onerror=null;">`
          : ''}
      </div>
    </div>

    <div class="meter-wrap">
      <div class="meter-bar"><div class="meter-fill" id="fill-l-${stripType_}-${ch.id}"></div>
        <div class="meter-clip" id="clip-l-${stripType_}-${ch.id}"></div></div>
      <div class="meter-bar"><div class="meter-fill" id="fill-r-${stripType_}-${ch.id}"></div>
        <div class="meter-clip" id="clip-r-${stripType_}-${ch.id}"></div></div>
    </div>

    ${(hasEQ || hasPan) ? `<div class="strip-leds">
      <div class="strip-led ${gateLedOn?'gate-active':''}" id="led-gate-${stripType_}-${ch.id}">G</div>
      <div class="strip-led ${dynLedOn?'dyn-active':''}"  id="led-dyn-${stripType_}-${ch.id}">D</div>
    </div>` : ''}

    ${hasEQ ? `<div class="eq-thumb" onclick="event.stopPropagation();selectChannel(${globalIdx},'${stripType_}')">
      <canvas id="eq-mini-${stripType_}-${ch.id}" width="56" height="30"></canvas>
    </div>` : ''}

    ${hasPan ? `<div class="pan-section">
      <div class="pan-label">PAN</div>
      <div class="knob" id="pan-${stripType_}-${ch.id}" style="transform:rotate(${panVal*1.35}deg)"
        onmousedown="startKnobDrag(event,'pan','${stripType_}',${ch.id})"></div>
    </div>` : ''}

    <div class="ch-buttons">
      <button class="ch-btn mute-btn ${ch.muted?'active':''}"
        onclick="event.stopPropagation();toggleMute('${stripType_}',${ch.id})">M</button>
      <button class="ch-btn solo-btn ${ch.solo?'active':''}"
        onclick="event.stopPropagation();toggleSolo('${stripType_}',${ch.id})">S</button>
      ${hasRec ? `<button class="ch-btn rec-btn ${ch.recArmed?'active':''}"
        onclick="event.stopPropagation();toggleRec('${stripType_}',${ch.id})">R</button>` : ''}
    </div>

    <div class="fader-section">
      <div class="fader-track" id="fader-track-${stripType_}-${ch.id}"
        onmousedown="startFaderDrag(event,'${stripType_}',${ch.id})"
        ontouchstart="startFaderDragTouch(event,'${stripType_}',${ch.id})">
        <div class="fader-0db"></div>
        <div class="fader-fill" id="fader-fill-${stripType_}-${ch.id}" style="height:${faderPct}%"></div>
        <div class="fader-handle" id="fader-handle-${stripType_}-${ch.id}"
          style="bottom:calc(${faderPct}% - 7px)"></div>
      </div>
      <div class="fader-db" id="fader-db-${stripType_}-${ch.id}">${dbVal}</div>
    </div>
  `;
  return div;
}

function createMasterStrip() {
  const div = document.createElement('div');
  div.className = 'channel-strip master';
  div.style.marginLeft = '12px';
  div.innerHTML = `
    <div class="ch-color-bar" style="background:var(--orange)"></div>
    <div class="ch-number" style="color:var(--orange)">LR</div>
    <div class="ch-name-box" style="color:var(--orange)">MASTER</div>
    <div class="meter-wrap">
      <div class="meter-bar" id="meter-l-master"><div class="meter-fill"       id="fill-l-master" style="clip-path:inset(35% 0 0 0)"></div><div class="meter-clip" id="clip-l-master"></div></div>
            <div class="meter-bar" id="meter-r-master"><div class="meter-fill" id="fill-r-master" style="clip-path:inset(41% 0 0 0)"></div><div class="meter-clip" id="clip-r-master"></div></div>
    </div>
    <div class="fader-section" style="min-height:140px">
      <div class="fader-track" id="fader-track-master" onmousedown="startFaderDrag(event,'master')">
        <div class="fader-0db"></div>
        <div class="fader-fill" id="fader-fill-master" style="height:75%"></div>
        <div class="fader-handle" id="fader-handle-master" style="bottom:calc(75% - 7px)"></div>
      </div>
      <div class="fader-db" id="fader-db-master">0.0 dB</div>
    </div>
  `;
  return div;
}

function _defaultCustomLayouts() {
  return {
    user_custom_1: Array.from({ length: CUSTOM_SLOT_COUNT }, () => null),
    user_custom_2: Array.from({ length: CUSTOM_SLOT_COUNT }, () => null),
  };
}

function _normalizeCustomLayouts(raw) {
  const out = _defaultCustomLayouts();
  if (!raw || typeof raw !== 'object') return out;

  CUSTOM_LAYER_KEYS.forEach((key) => {
    const src = Array.isArray(raw[key]) ? raw[key] : [];
    const normalized = [];
    src.slice(0, CUSTOM_SLOT_COUNT).forEach((item) => {
      if (!item || typeof item !== 'object') {
        normalized.push(null);
        return;
      }
      const stripType = String(item.strip_type || '').toLowerCase();
      const id = Number(item.id || 0);
      const max = CUSTOM_STRIP_LIMITS[stripType];
      if (!max || !Number.isInteger(id) || id < 1 || id > max) {
        normalized.push(null);
        return;
      }
      normalized.push({ strip_type: stripType, id });
    });
    while (normalized.length < CUSTOM_SLOT_COUNT) normalized.push(null);
    out[key] = normalized;
  });

  return out;
}

function _stripColorByType(stripType) {
  return {
    ch: '#e8820a',
    aux: '#4a9eff',
    bus: '#00d4d4',
    dca: '#f5a623',
    mtx: '#3ddc84',
    main: '#e84040',
  }[stripType] || '#888';
}

function _stripArrayByType(stripType) {
  const map = { ch: state.channels, aux: state.aux, bus: state.buses, dca: state.dca, mtx: state.matrix, main: state.mains };
  return map[stripType] || null;
}

function _layoutRefInUse(ref, layerKey, excludeSlot) {
  const slots = state.userCustomLayouts[layerKey] || [];
  return slots.some((entry, idx) => {
    if (!entry) return false;
    if (idx === excludeSlot) return false;
    return entry.strip_type === ref.strip_type && Number(entry.id) === Number(ref.id);
  });
}

function renderCustomLayer(layer, container) {
  container.innerHTML = '';
  const slots = state.userCustomLayouts[layer.customKey] || _defaultCustomLayouts()[layer.customKey];

  slots.forEach((entry, idx) => {
    if (!entry) {
      const empty = createCustomEmptySlot(layer.customKey, idx);
      _attachCustomSlotDragAndDrop(empty, layer.customKey, idx, true);
      container.appendChild(empty);
      return;
    }

    const arr = _stripArrayByType(entry.strip_type);
    const srcStrip = arr ? arr[Number(entry.id) - 1] : null;
    if (!srcStrip) {
      const empty = createCustomEmptySlot(layer.customKey, idx);
      _attachCustomSlotDragAndDrop(empty, layer.customKey, idx, true);
      container.appendChild(empty);
      return;
    }

    const srcType = entry.strip_type;
    const srcIdx = Number(entry.id) - 1;
    const stripEl = createStrip(srcStrip, srcIdx, srcType, _stripColorByType(srcType));
    const manageBtn = document.createElement('button');
    manageBtn.className = 'custom-slot-manage';
    manageBtn.textContent = 'EDIT';
    manageBtn.onclick = (ev) => {
      ev.stopPropagation();
      openCustomStripPicker(layer.customKey, idx);
    };
    stripEl.appendChild(manageBtn);
    _attachCustomSlotDragAndDrop(stripEl, layer.customKey, idx, false);
    container.appendChild(stripEl);
  });
}

function _attachCustomSlotDragAndDrop(el, layerKey, slotIdx, isEmptySlot) {
  if (!el) return;
  el.classList.add('custom-slot');
  el.dataset.customLayer = layerKey;
  el.dataset.customSlot = String(slotIdx);

  if (!isEmptySlot) {
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', (ev) => {
      _customDragState = { layerKey, slotIdx };
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', `${layerKey}:${slotIdx}`);
      el.classList.add('custom-slot-dragging');
    });
    el.addEventListener('dragend', () => {
      _customDragState = null;
      document.querySelectorAll('.custom-slot-drop-target').forEach((target) => {
        target.classList.remove('custom-slot-drop-target');
      });
      el.classList.remove('custom-slot-dragging');
    });
  }

  el.addEventListener('dragover', (ev) => {
    if (!_customDragState || _customDragState.layerKey !== layerKey || _customDragState.slotIdx === slotIdx) {
      return;
    }
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'move';
    el.classList.add('custom-slot-drop-target');
  });

  el.addEventListener('dragleave', () => {
    el.classList.remove('custom-slot-drop-target');
  });

  el.addEventListener('drop', (ev) => {
    if (!_customDragState || _customDragState.layerKey !== layerKey || _customDragState.slotIdx === slotIdx) {
      return;
    }
    ev.preventDefault();
    el.classList.remove('custom-slot-drop-target');

    const slots = state.userCustomLayouts[layerKey] || [];
    const sourceIdx = _customDragState.slotIdx;
    const targetIdx = slotIdx;
    const sourceEntry = slots[sourceIdx] || null;
    if (!sourceEntry) return;

    const targetEntry = slots[targetIdx] || null;
    slots[targetIdx] = sourceEntry;
    slots[sourceIdx] = targetEntry;

    state.userCustomLayouts[layerKey] = slots;
    renderCurrentStrips();
    scheduleUserCustomLayoutSave();
  });
}

function createCustomEmptySlot(layerKey, slotIdx) {
  const el = document.createElement('div');
  el.className = 'channel-strip custom-slot-empty';
  el.innerHTML = `
    <div class="custom-slot-label">SLOT ${slotIdx + 1}</div>
    <button class="custom-slot-add" type="button" title="Add strip">+</button>
  `;
  el.querySelector('.custom-slot-add')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    openCustomStripPicker(layerKey, slotIdx);
  });
  return el;
}

function _ensureCustomPickerModal() {
  let overlay = document.getElementById('customStripPickerOverlay');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'customStripPickerOverlay';
  overlay.className = 'custom-picker-overlay hidden';
  overlay.innerHTML = `
    <div class="custom-picker-modal">
      <div class="custom-picker-title">Assign Custom Strip</div>
      <label class="custom-picker-field">Strip Type
        <select id="customPickerType">
          <option value="ch">Channels</option>
          <option value="aux">Aux</option>
          <option value="bus">Buses</option>
          <option value="dca">DCA</option>
          <option value="mtx">Matrix</option>
          <option value="main">Main</option>
        </select>
      </label>
      <label class="custom-picker-field">Strip
        <select id="customPickerId"></select>
      </label>
      <div class="custom-picker-actions">
        <button id="customPickerClear" type="button">Clear Slot</button>
        <button id="customPickerCancel" type="button">Cancel</button>
        <button id="customPickerSave" type="button">Save</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) overlay.classList.add('hidden');
  });
  return overlay;
}

function _populatePickerIdOptions(typeValue, selectedId) {
  const idSel = document.getElementById('customPickerId');
  if (!idSel) return;
  const strips = _stripArrayByType(typeValue) || [];
  const max = CUSTOM_STRIP_LIMITS[typeValue] || 0;
  idSel.innerHTML = '';
  for (let i = 1; i <= max; i += 1) {
    const opt = document.createElement('option');
    const strip = strips[i - 1] || null;
    const stripName = String(strip?.name || '').trim();
    opt.value = String(i);
    opt.textContent = stripName ? `${i} - ${stripName}` : `${i}`;
    idSel.appendChild(opt);
  }
  if (selectedId && selectedId >= 1 && selectedId <= max) {
    idSel.value = String(selectedId);
  }
}

function openCustomStripPicker(layerKey, slotIdx) {
  if (!_isCustomAvailableForCurrentUser()) return;
  const overlay = _ensureCustomPickerModal();
  overlay.classList.remove('hidden');

  const typeSel = document.getElementById('customPickerType');
  const saveBtn = document.getElementById('customPickerSave');
  const clearBtn = document.getElementById('customPickerClear');
  const cancelBtn = document.getElementById('customPickerCancel');

  const current = (state.userCustomLayouts[layerKey] || [])[slotIdx] || null;
  typeSel.value = current?.strip_type || 'ch';
  _populatePickerIdOptions(typeSel.value, current?.id || 1);

  typeSel.onchange = () => _populatePickerIdOptions(typeSel.value, 1);

  saveBtn.onclick = () => {
    const idSel = document.getElementById('customPickerId');
    const ref = {
      strip_type: String(typeSel.value || '').toLowerCase(),
      id: Number(idSel?.value || 0),
    };
    if (!CUSTOM_STRIP_LIMITS[ref.strip_type] || !Number.isInteger(ref.id) || ref.id < 1 || ref.id > CUSTOM_STRIP_LIMITS[ref.strip_type]) {
      return;
    }
    if (_layoutRefInUse(ref, layerKey, slotIdx)) {
      if (typeof addNotification === 'function') {
        addNotification('info', 'Strip already assigned', 'That strip is already used in this custom layer.', []);
      }
      return;
    }
    state.userCustomLayouts[layerKey][slotIdx] = ref;
    overlay.classList.add('hidden');
    renderCurrentStrips();
    scheduleUserCustomLayoutSave();
  };

  clearBtn.onclick = () => {
    state.userCustomLayouts[layerKey][slotIdx] = null;
    overlay.classList.add('hidden');
    renderCurrentStrips();
    scheduleUserCustomLayoutSave();
  };

  cancelBtn.onclick = () => overlay.classList.add('hidden');
}

async function loadUserCustomLayouts() {
  if (!_isCustomAvailableForCurrentUser() || !state.authToken) return;
  try {
    const req = typeof authFetch === 'function' ? authFetch : fetch;
    const resp = await req('/api/user/custom-strips', { cache: 'no-store' });
    if (!resp.ok) return;
    const data = await resp.json();
    state.userCustomLayouts = _normalizeCustomLayouts(data.layout || {});
    if (CUSTOM_LAYER_KEYS.includes(state.currentLayer)) {
      renderCurrentStrips();
    }
  } catch (_err) {
    // best effort
  }
}

function scheduleUserCustomLayoutSave() {
  if (!_isCustomAvailableForCurrentUser() || !state.authToken) return;
  if (_customLayoutSaveTimer) clearTimeout(_customLayoutSaveTimer);
  _customLayoutSaveTimer = setTimeout(saveUserCustomLayouts, 200);
}

async function saveUserCustomLayouts() {
  if (!_isCustomAvailableForCurrentUser() || !state.authToken) return;
  try {
    const req = typeof authFetch === 'function' ? authFetch : fetch;
    await req('/api/user/custom-strips', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ layout: state.userCustomLayouts }),
    });
  } catch (_err) {
    // best effort
  }
}

window.refreshCustomSidebarSection = refreshCustomSidebarSection;
window.loadUserCustomLayouts = loadUserCustomLayouts;
window.openCustomLayerRename = openCustomLayerRename;