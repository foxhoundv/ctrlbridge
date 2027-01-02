// CtrlBridge v2027.01.01g — Channel Settings Panel (Option C: Card Rail + Dashboard)
// ═══════════════════════════════════════════════════════════════════════════
// CHANNEL SETTINGS PANEL
// ═══════════════════════════════════════════════════════════════════════════

let _csStripType = 'ch';
let _csId        = 1;
let _csSection   = 'home';
let _csHomeTab   = 'overview';
window._csEQSelBand = 0;

const CS_HOME_TABS = [
  { id: 'overview', label: 'OVERVIEW' },
  { id: 'icon-color', label: 'ICON / COLOR' },
  { id: 'name', label: 'NAME' },
  { id: 'tags', label: 'TAGS' },
];

const CS_COLORS = [
  '#c89800', '#d800f8', '#70f400',
  '#d0d400', '#f80090', '#00bc00',
  '#0084f0', '#e00000', '#10a880',
  '#3000d0', '#d05400', '#0088a0',
  '#380088', '#f05c78', '#605460',
  '#8800d8', '#904400', '#c8b8e0',
];

let _csIconColorGroup = 1;
let _csNameShift = false;
let _csNameCaps = true;
let _csNameCaretStart = null;
let _csNameCaretEnd = null;
let _csNameLastSent = null;
let _csNameClinkSentForStrip = '';

const CS_SECTIONS = [
  { id:'home',       label:'HOME',        badge:null    },
  { id:'gain',       label:'INPUT',       badge:null    },
  { id:'gate',       label:'GATE',        badge:'on'    },
  { id:'eq',         label:'EQ',          badge:'on'    },
  { id:'dynamics',   label:'DYNAMICS',    badge:'on'    },
  { id:'insert1',    label:'INSERT 1',    badge:'on'    },
  { id:'insert2',    label:'INSERT 2',    badge:'on'    },
  { id:'mainsends',  label:'MAIN SENDS',  badge:null    },
  { id:'bussends',   label:'BUS SENDS',   badge:null    },
];

const _CS_STRIP_STATE_KEY = { ch:'channels', aux:'aux', bus:'buses', main:'mains', mtx:'matrix', dca:'dca' };

// Sections available per strip type.
// Channels have all sections. Aux has dyn (PSE/LA combo) but only one insert (preins).
// Buses have input routing (source grids), but no gate/inserts.
// Mains and matrix have no gate, inserts, or input section.
// DCAs have only fader/mute — just home section.
const CS_SECTION_MAP = {
  ch:   ['home','gain','gate','eq','dynamics','insert1','insert2','mainsends','bussends'],
  aux:  ['home','gain','gate','eq','dynamics','insert1',           'mainsends','bussends'],
  bus:  ['home','gain',      'eq','dynamics',                      'mainsends'          ],
  main: ['home',             'eq','dynamics',                      'mainsends'          ],
  mtx:  ['home',             'eq','dynamics',                      'mainsends'          ],
  dca:  ['home'                                                                         ],
};

function _csSectionsForType() {
  const allowed = CS_SECTION_MAP[_csStripType] || CS_SECTION_MAP.ch;
  return CS_SECTIONS.filter(s => allowed.includes(s.id));
}

function _csIsSectionAvailable(sectionId) {
  const allowed = CS_SECTION_MAP[_csStripType] || CS_SECTION_MAP.ch;
  return allowed.includes(sectionId);
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function _csGetStrip() {
  const arr = state[_CS_STRIP_STATE_KEY[_csStripType]];
  return arr ? arr[_csId - 1] : null;
}
function _csGetStripArray(stripType) {
  return state[_CS_STRIP_STATE_KEY[stripType]] || [];
}
function _csSendFromStrip(stripType, id, subpath, value) {
  sendOSC(`/${stripType}/${id}/${subpath}`, value);
}
function _csGetOnState(section) {
  const ch = _csGetStrip() || {};
  if (section === 'gate')     return ch.gate?.on || false;
  if (section === 'eq')       return ch.eq?.on   || false;
  if (section === 'dynamics') return ch.dyn?.on  || false;
  if (section === 'insert1')  return ch.ins1?.on  || false;
  if (section === 'insert2')  return ch.ins2?.on  || false;
  return false;
}
function _csOSC(subpath, value) {
  sendOSC(`/${_csStripType}/${_csId}/${subpath}`, value);
}

// ── Open / Close ──────────────────────────────────────────────────────────────
function openChSettings(stripType, id) {
  _csStripType = stripType;
  _csId        = id;
  _csSection   = 'home';
  _csHomeTab   = 'overview';
  _csNameClinkSentForStrip = '';
  window._csEQSelBand = 0;

  const ch    = _csGetStrip();
  const layer = LAYERS[stripType];
  if (!ch) return;

  document.getElementById('csChId').textContent   = `${(layer?.prefix || stripType.toUpperCase())} ${id}`;
  document.getElementById('csChName').textContent = ch.name ?? `${stripType.toUpperCase()} ${id}`;
  const colorBar = document.getElementById('csColorBar');
  if (colorBar) colorBar.style.background = layer?.color || '#e8820a';

  document.getElementById('mixerArea').style.display   = 'none';
  document.getElementById('detailPanel').style.display  = 'none';
  document.getElementById('viewPanel').style.display    = 'none';
  document.getElementById('chSettingsBackdrop')?.classList.add('visible');
  document.getElementById('chSettingsPanel').classList.add('open');

  _csRenderNavRail();
  _csShowSection('home');
}

function closeChSettings() {
  document.getElementById('chSettingsBackdrop')?.classList.remove('visible');
  document.getElementById('chSettingsPanel').classList.remove('open');
  document.getElementById('mixerArea').style.display   = '';
  document.getElementById('detailPanel').style.display = '';
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('nav-home')?.classList.add('active');
}

// ── Nav Rail (Option C: card rows) ────────────────────────────────────────────
function _csRenderNavRail() {
  const rail = document.getElementById('chNavRail');
  if (!rail) return;
  rail.innerHTML = CS_SECTIONS.map(sec => {
    const isAvailable = _csIsSectionAvailable(sec.id);
    const isActive = isAvailable && sec.id === _csSection;
    let badgeHtml  = '';
    if (sec.badge === 'on') {
      const isOn = isAvailable && _csGetOnState(sec.id);
      badgeHtml = `<span class="cs-rail-badge ${isOn?'on':''}">${isOn?'ON':'OFF'}</span>`;
    }
    const disabledClass = isAvailable ? '' : ' unavailable';
    const clickAttr = isAvailable ? `onclick="_csShowSection('${sec.id}')"` : '';
    const ariaAttr = isAvailable ? '' : ' aria-disabled="true"';

    return `<div class="cs-rail-card${isActive?' active':''}${disabledClass}" ${clickAttr}${ariaAttr}>
      <canvas class="cs-rail-thumb" id="nav-thumb-${sec.id}" width="80" height="40"></canvas>
      <div class="cs-rail-label">${sec.label}</div>
      ${badgeHtml}
    </div>`;
  }).join('');

  requestAnimationFrame(_csDrawNavThumbs);
}

// ── Nav Thumbnail Drawers ─────────────────────────────────────────────────────
function _csDrawNavThumbs() {
  const ch = _csGetStrip() || {};
  const thumbs = {
    eq:        c => _csThumbEQ(c, ch.eq?.bands || []),
    gate:      c => _csThumbGate(c, ch.gate),
    dynamics:  c => _csThumbDyn(c, ch.dyn),
    home:      c => _csThumbHome(c, ch),
    gain:      c => _csThumbGain(c, ch),
    bussends:  c => _csThumbBus(c, ch),
    mainsends: c => _csThumbMain(c, ch),
    insert1:   c => _csThumbInsert(c, ch.ins1),
    insert2:   c => _csThumbInsert(c, ch.ins2),
  };
  Object.entries(thumbs).forEach(([id, fn]) => {
    const c = document.getElementById(`nav-thumb-${id}`);
    if (c) fn(c);
  });
}

function _csThumbCtx(c) {
  const ctx = c.getContext('2d');
  ctx.clearRect(0,0,c.width,c.height);
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim() || '#0e0f11';
  ctx.fillStyle = bg; ctx.fillRect(0,0,c.width,c.height);
  return ctx;
}
function _csThumbHome(c, ch) {
  const ctx = _csThumbCtx(c);
  const col = LAYERS[_csStripType]?.color || '#e8820a';
  ctx.fillStyle = col; ctx.globalAlpha = .7; ctx.fillRect(0,0,c.width,3);
  ctx.globalAlpha = .12; ctx.fillRect(0,0,c.width,c.height);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.font = 'bold 9px Barlow Condensed';
  ctx.textAlign = 'center'; ctx.fillText('HOME', c.width/2, c.height/2+4);
}
// Input Settings Rail Thumb
// Shows the six input_options pills (48V, LC, INV, HC, TILT, DLY)
// lit in accent color when enabled, dim grey when disabled.
function _csThumbGain(c, ch) {
  // Also registered as the Input Settings Rail Thumb on the backend
  const ctx = _csThumbCtx(c);
  const W = c.width, H = c.height;

  const pills = [
    { key:'phantom', label:'48V',  color:[232,184,0]   },
    { key:'locut',   label:'LC',   color:[74,158,255]  },
    { key:'invert',  label:'INV',  color:[232,64,64]   },
    { key:'hicut',   label:'HC',   color:[0,212,212]   },
    { key:'tilt',    label:'TILT', color:[61,220,132]  },
    { key:'delay',   label:'DLY',  color:[232,130,10]  },
  ];

  const cols  = 3;
  const rows  = 2;
  const pw    = Math.floor((W - 8) / cols);
  const ph    = Math.floor((H - 6) / rows);

  pills.forEach((p, i) => {
    const col   = i % cols;
    const row   = Math.floor(i / cols);
    const x     = 4 + col * pw;
    const y     = 3 + row * ph;
    const on    = !!ch[p.key];
    const [r,g,b] = p.color;

    // Pill background
    ctx.fillStyle = on
      ? `rgba(${r},${g},${b},0.25)`
      : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.roundRect(x, y, pw - 2, ph - 2, 2);
    ctx.fill();

    // Pill border
    ctx.strokeStyle = on
      ? `rgba(${r},${g},${b},0.8)`
      : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Label
    ctx.fillStyle = on
      ? `rgb(${r},${g},${b})`
      : 'rgba(255,255,255,0.25)';
    ctx.font = `bold ${p.label.length > 3 ? 7 : 8}px Barlow Condensed, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, x + (pw - 2) / 2, y + (ph - 2) / 2);
  });
}
function _csThumbGate(c, gate) {
  const ctx = _csThumbCtx(c);
  const W=c.width, H=c.height, on=gate?.on;
  const thr = gate?.thr ?? -40;
  const tx  = W * (1 - Math.abs(thr)/80);
  ctx.strokeStyle = on ? '#4a9eff' : '#3a3d45'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(tx,H*0.2); ctx.lineTo(W,0); ctx.stroke();
  if (on) {
    ctx.fillStyle = 'rgba(74,158,255,.12)';
    ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(tx,H*0.2); ctx.lineTo(W,0); ctx.lineTo(W,H); ctx.closePath(); ctx.fill();
  }
}
function _csThumbDyn(c, dyn) {
  const ctx = _csThumbCtx(c);
  const W=c.width, H=c.height, on=dyn?.on;
  const thr = dyn?.thr ?? -20;
  const ratio = parseFloat(dyn?.ratio) || 4;
  const tx = W * (1 + thr/60);
  ctx.strokeStyle = on ? '#e8820a' : '#3a3d45'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(tx,H-tx); ctx.lineTo(W,H-tx-(W-tx)/ratio); ctx.stroke();
  if (on) {
    ctx.fillStyle = 'rgba(232,130,10,.1)';
    ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(tx,H-tx); ctx.lineTo(W,H-tx-(W-tx)/ratio); ctx.lineTo(W,H); ctx.closePath(); ctx.fill();
  }
}
function _csThumbEQ(c, bands) {
  drawEqMini(c, bands, LAYERS[_csStripType]?.color || '#e8820a');
}
function _csThumbBus(c, ch) {
  const ctx = _csThumbCtx(c);
  const sends = ch.sends || {};
  const bw = (c.width-8)/16;
  for (let i=1;i<=16;i++) {
    const s = sends[String(i)] || {lvl:0,on:false};
    const h = (c.height-6)*(s.lvl||0);
    ctx.fillStyle = s.on ? '#e8820a' : '#2a2d34';
    ctx.fillRect(4+(i-1)*bw, c.height-3-h, bw-1, h);
  }
}
function _csThumbMain(c, ch) {
  const ctx = _csThumbCtx(c);
  const pan = ch.pan || 0;
  const px  = c.width/2 + pan*(c.width/2-6);
  ctx.beginPath(); ctx.arc(px, c.height/2, 5, 0, Math.PI*2);
  ctx.fillStyle = '#4a9eff'; ctx.fill();
  ctx.strokeStyle = '#1a1c20'; ctx.lineWidth=1; ctx.stroke();
}
function _csThumbInsert(c, ins) {
  const ctx = _csThumbCtx(c);
  ctx.fillStyle = ins?.on ? '#a855f7' : '#2a2d34';
  ctx.fillRect(4, 4, c.width-8, c.height-8);
  ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = 'bold 8px Barlow Condensed';
  ctx.textAlign = 'center'; ctx.fillText(ins?.type || 'NONE', c.width/2, c.height/2+3);
}

// ── Section Router ────────────────────────────────────────────────────────────
function _csShowSection(sectionId) {
  _csCommitNameOnViewExit();
  if (!_csIsSectionAvailable(sectionId)) return;
  _csSection = sectionId;
  _csRenderNavRail();
  const contentEl = document.getElementById('chSettingsContent');
  if (!contentEl) return;
  contentEl.innerHTML = '';
  const ch = _csGetStrip() || {};
  switch (sectionId) {
    case 'home':       _csRenderHome(contentEl, ch);      break;
    case 'gain':       _csRenderGain(contentEl, ch);      break;
    case 'gate':       _csRenderGate(contentEl, ch);      break;
    case 'eq':         _csRenderEQ(contentEl, ch);        break;
    case 'dynamics':   _csRenderDynamics(contentEl, ch);  break;
    case 'insert1':    _csRenderInsert(contentEl, ch, 1); break;
    case 'insert2':    _csRenderInsert(contentEl, ch, 2); break;
    case 'mainsends':  _csRenderMainSends(contentEl, ch); break;
    case 'bussends':   _csRenderBusSends(contentEl, ch);  break;
  }
}

// ── Toggle helper ─────────────────────────────────────────────────────────────
// Default values for each sub-object so toggling ON never loses existing params
const _CS_DEFAULTS = {
  gate: {on:false, thr:-40, range:60, att:0, rel:100},
  dyn:  {on:false, thr:-20, ratio:'4.0', att:10, hld:20, rel:100, knee:0, gain:0},
  eq:   {on:false, bands:[]},
  ins1: {on:false, type:'NONE'},
  ins2: {on:false, type:'NONE'},
};

function _csSendToggle(subpath, newState) {
  const ch    = _csGetStrip();
  const parts = subpath.split('/');
  if (ch) {
    if (parts.length === 2) {
      // Merge with defaults so we never lose thr/range/att/rel etc.
      const key     = parts[0];
      const defVals = _CS_DEFAULTS[key] || {};
      ch[key] = Object.assign({}, defVals, ch[key] || {});
      ch[key][parts[1]] = newState;
    } else if (parts.length === 1) {
      ch[parts[0]] = newState;
    }
  }

  // Keep strip LEDs in sync immediately when toggling gate/comp from settings.
  if (ch && parts.length === 2 && parts[1] === 'on') {
    if (parts[0] === 'gate') {
      ch.gateActive = !!newState;
      document.getElementById(`led-gate-${_csStripType}-${_csId}`)
        ?.classList.toggle('gate-active', !!newState);
      refreshStripIfVisible(_csStripType, _csId);
    } else if (parts[0] === 'dyn') {
      ch.dynActive = !!newState;
      document.getElementById(`led-dyn-${_csStripType}-${_csId}`)
        ?.classList.toggle('dyn-active', !!newState);
      refreshStripIfVisible(_csStripType, _csId);
    }
  }

  _csOSC(subpath, newState ? 1 : 0);
  const contentEl = document.getElementById('chSettingsContent');
  if (!contentEl) return;
  contentEl.innerHTML = '';
  const freshCh = _csGetStrip() || {};
  switch (_csSection) {
    case 'gate':     _csRenderGate(contentEl, freshCh);     break;
    case 'eq':       _csRenderEQ(contentEl, freshCh);       break;
    case 'dynamics': _csRenderDynamics(contentEl, freshCh); break;
    case 'insert1':  _csRenderInsert(contentEl, freshCh,1); break;
    case 'insert2':  _csRenderInsert(contentEl, freshCh,2); break;
    default: _csShowSection(_csSection); return;
  }
  _csRenderNavRail();
}

// ── Tile helper ───────────────────────────────────────────────────────────────
// Returns a themed inset panel div (bg-deep, border, rounded)
function _csTile(content, extraStyle='') {
  return `<div style="background:var(--bg-deep);border:1px solid var(--border);
    border-radius:4px;padding:12px;${extraStyle}">${content}</div>`;
}
function _csTileLabel(text) {
  return `<div style="font-size:9px;font-weight:700;letter-spacing:1.2px;
    color:var(--text-muted);text-transform:uppercase;margin-bottom:8px;">${text}</div>`;
}
// Param block: label + monospace value + slider
function _csParamBlock(label, valId, valText, sliderPct, onInput, color='var(--cyan)') {
  return `<div>
    <div style="font-size:9px;font-weight:700;letter-spacing:.8px;color:var(--text-muted);
      text-transform:uppercase;margin-bottom:2px;">${label}</div>
    <div id="${valId}" style="font-size:13px;font-weight:700;color:${color};
      font-family:'Share Tech Mono',monospace;margin-bottom:4px;">${valText}</div>
    <input type="range" class="cs-slider" min="0" max="100" value="${sliderPct}"
      oninput="${onInput}">
  </div>`;
}

// ═══════════════════════════════════════════════════════════════════════════
// HOME
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderHome(el, ch) {
  const tabRow = `<div class="ch-home-tabs">
    ${CS_HOME_TABS.map(tab => `<div class="ch-home-tab${_csHomeTab===tab.id?' active':''}"
      onclick="_csSetHomeTab('${tab.id}')">${tab.label}</div>`).join('')}
  </div>`;
  el.innerHTML = tabRow + '<div id="csHomeBody"></div>';
  const body   = document.getElementById('csHomeBody');
  if      (_csHomeTab === 'overview')   _csRenderHomeOverview(body, ch);
  else if (_csHomeTab === 'icon-color') _csRenderHomeIconColor(body, ch);
  else if (_csHomeTab === 'name')       _csRenderHomeName(body, ch);
  else if (_csHomeTab === 'tags')       _csRenderHomeTags(body, ch);
  else                                   _csRenderHomeOverview(body, ch);
}

function _csSetHomeTab(tabId) {
  _csCommitNameOnViewExit();
  _csHomeTab = tabId;
  _csRenderHome(document.getElementById('chSettingsContent'), _csGetStrip() || {});
}

function _csGetSoloCfg() {
  const src = state.soloConfig || {};
  return {
    mode: src.mode || 'normal',
    dim_level: Number(src.dim_level ?? -12),
    mono: !!src.mono,
    flip: !!src.flip,
    tap: src.tap || 'ch',
  };
}

function _csSendSoloConfigPatch(patch) {
  state.soloConfig = Object.assign({}, _csGetSoloCfg(), patch || {});
  _csRefreshSoloHomeTab();

  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'solo_config', strip: 'cfg', value: patch }));
  if (typeof refreshSoloConfigUI === 'function') refreshSoloConfigUI();
}

function _csSetSoloMode(mode) {
  _csSendSoloConfigPatch({ mode });
}

function _csSetSoloDim(v) {
  const dim = Number(v);
  _csSendSoloConfigPatch({ dim_level: Number.isFinite(dim) ? dim : -12 });
}

function _csSetSoloTap(tap) {
  _csSendSoloConfigPatch({ tap });
}

function _csRefreshSoloFromWing() {
  sendOSC('/cfg/solo/$dim', null);
  sendOSC('/cfg/solo/$mono', null);
  sendOSC('/cfg/solo/$flip', null);
  sendOSC('/cfg/solo/$srcsolo', null);
}

function _csRefreshSoloHomeTab() {
  const cfg = _csGetSoloCfg();
  const modeEl = document.getElementById('cs-solo-mode');
  const dimEl = document.getElementById('cs-solo-dim');
  const dimVal = document.getElementById('cs-solo-dim-val');
  const tapEl = document.getElementById('cs-solo-tap');
  const statusEl = document.getElementById('cs-solo-status');
  if (!modeEl || !dimEl || !dimVal || !tapEl) return;

  modeEl.value = cfg.mode;
  dimEl.value = String(Math.max(-40, Math.min(0, Math.round(cfg.dim_level))));
  dimVal.textContent = `${dimEl.value} dB`;
  tapEl.value = cfg.tap;
  if (statusEl) {
    statusEl.textContent = `Mode ${cfg.mode.toUpperCase()} · Tap ${cfg.tap.toUpperCase()} · Mono ${cfg.mono ? 'ON' : 'OFF'} · Flip ${cfg.flip ? 'ON' : 'OFF'}`;
  }
}

function _csRenderHomeSolo(el) {
  const cfg = _csGetSoloCfg();
  const dim = Math.max(-40, Math.min(0, Math.round(cfg.dim_level)));

  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">GLOBAL SOLO CONFIGURATION</div>
      <button class="cs-toggle" style="padding:4px 12px;font-size:10px;" onclick="_csRefreshSoloFromWing()">REFRESH</button>
    </div>
    <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:center;">
      <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.6px;">MODE</div>
      <select id="cs-solo-mode" onchange="_csSetSoloMode(this.value)"
        style="height:30px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 8px;font-size:12px;">
        <option value="normal" ${cfg.mode==='normal'?'selected':''}>Normal</option>
        <option value="dim" ${cfg.mode==='dim'?'selected':''}>Dim</option>
        <option value="mono" ${cfg.mode==='mono'?'selected':''}>Mono</option>
        <option value="flip" ${cfg.mode==='flip'?'selected':''}>Flip</option>
      </select>

      <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.6px;">DIM LEVEL</div>
      <div style="display:flex;align-items:center;gap:8px;">
        <input id="cs-solo-dim" type="range" min="-40" max="0" step="1" value="${dim}" oninput="_csSetSoloDim(this.value)" style="flex:1;">
        <div id="cs-solo-dim-val" style="min-width:52px;text-align:right;color:var(--text-primary);font-family:'Share Tech Mono',monospace;font-size:12px;">${dim} dB</div>
      </div>

      <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.6px;">TAP SOURCE</div>
      <select id="cs-solo-tap" onchange="_csSetSoloTap(this.value)"
        style="height:30px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 8px;font-size:12px;">
        <option value="ch" ${cfg.tap==='ch'?'selected':''}>Channels</option>
        <option value="bus" ${cfg.tap==='bus'?'selected':''}>Buses</option>
        <option value="main" ${cfg.tap==='main'?'selected':''}>Mains</option>
        <option value="mtx" ${cfg.tap==='mtx'?'selected':''}>Matrix</option>
      </select>
    </div>
    <div id="cs-solo-status" style="font-size:11px;color:var(--text-muted);">Mode ${cfg.mode.toUpperCase()} · Tap ${cfg.tap.toUpperCase()} · Mono ${cfg.mono ? 'ON' : 'OFF'} · Flip ${cfg.flip ? 'ON' : 'OFF'}</div>
  </div>`;
}

// Horizontal 17-LED meter; meters.js animateMeters() keeps it live.
function _csLedMeterHtml(side, level) {
  const { clip } = ledClipPath(level, true);
  return `<div class="cs-meter led-meter led-h"><div class="led-fill" data-cs-meter="${side}" style="clip-path:${clip}"></div></div>`;
}

function _csRenderHomeOverview(el, ch) {
  const eq = ch.eq || { on: false, bands: [] };
  const gateOn = !!(ch.gate?.on || ch.gateActive);
  const dynOn = !!(ch.dyn?.on || ch.dynActive);
  const ins1On = !!(ch.ins1?.on);
  const ins2On = !!(ch.ins2?.on);
  const meterL = Math.max(0, Math.min(1, Number(ch.meter?.[0] || 0)));
  const meterR = Math.max(0, Math.min(1, Number(ch.meter?.[1] || meterL)));
  const faderPct = Math.round(Math.max(0, Math.min(100, Number(ch.fader || 0) * 100)));
  const faderDb = faderToDb(ch.fader || 0);
  const pan = Number(ch.pan || 0);

  const gain = Number.isFinite(ch.gain) ? ch.gain : 0;
  const trim = Number.isFinite(ch.trim) ? ch.trim : 0;
  const gainPct = Math.round(Math.max(0, Math.min(100, ((gain + 10) / 75) * 100)));
  const trimPct = Math.round(Math.max(0, Math.min(100, ((trim + 18) / 36) * 100)));

  const iconVariant = _csThemeIconVariant();
  const iconId = _csNormalizeIconId(ch.iconId ?? ch.icon ?? '');
  const iconSrc = _csIconSrc(iconId, iconVariant);

  el.innerHTML = `<div class="cs-home-wrap stack">
    <div class="cs-ov-grid">
      <div class="cs-card">
        <div class="cs-card-title"><span>CHANNEL</span></div>
        <div class="cs-ov-tiles">
          <div class="cs-tile span-3">
            <div class="cs-row" style="justify-content:space-between;flex-wrap:nowrap;">
              <div style="font-size:12px;font-weight:700;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${ch.name ?? `${_csStripType.toUpperCase()} ${_csId}`}</div>
              <div class="cs-swatch-dot" style="background:${ch.color || 'var(--orange)'}"></div>
            </div>
            <div class="cs-row" style="flex-wrap:nowrap;">
              <div class="cs-icon-box">${iconSrc ? `<img src="${iconSrc}" alt="icon" onerror="this.style.opacity='.2';this.onerror=null;">` : 'ICON'}</div>
              <div style="display:flex;flex-direction:column;gap:4px;">
                <div style="font-size:10px;color:var(--text-muted)">Mode: ${ch.mode || 'Stereo'}</div>
                <button class="cs-toggle cs-mini-btn${ch.phantom?' on':''}" onclick="_csHomeToggleInput('phantom')">+48V</button>
              </div>
            </div>
            <div style="font-size:10px;color:var(--text-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Source: ${ch.source || 'Local In'}</div>
            <button class="cs-toggle cs-mini-btn${ch.muted?' on':''}" onclick="_csHomeToggleMute()">INPUT MUTE</button>
          </div>

          <div class="cs-tile">
            <div class="cs-tile-label">GAIN</div>
            <div class="cs-tile-val">${gain.toFixed(1)} dB</div>
            <div class="cs-knob" style="background:conic-gradient(from 180deg, var(--orange) ${Math.round(gainPct * 1.8)}deg, var(--bg-deep) 0deg);"></div>
          </div>
          <div class="cs-tile">
            <div class="cs-tile-label">TRIM</div>
            <div class="cs-tile-val">${trim>=0?'+':''}${trim.toFixed(1)} dB</div>
            <div class="cs-knob" style="background:conic-gradient(from 180deg, var(--blue) ${Math.round(trimPct * 1.8)}deg, var(--bg-deep) 0deg);"></div>
          </div>

          <div class="cs-tile center"><span class="cs-state${gateOn?' on-green':''}">GATE ${gateOn?'ON':'OFF'}</span></div>
          <div class="cs-tile center"><span class="cs-state${dynOn?' on-orange':''}">DYN ${dynOn?'ON':'OFF'}</span></div>
          <div class="cs-tile center"><span class="cs-state${ins1On?' on-green':''}">INSERT 1 ${ins1On?'ON':'OFF'}</span></div>
          <div class="cs-tile center"><span class="cs-state${ins2On?' on-green':''}">INSERT 2 ${ins2On?'ON':'OFF'}</span></div>
        </div>
      </div>

      <div class="cs-card">
        <div class="cs-card-title"><span>FILTER</span></div>
        <button class="cs-toggle${ch.locut?' on':''}" style="padding:8px;" onclick="_csHomeToggleInput('locut')">LOW CUT</button>
        <button class="cs-toggle${ch.hicut?' on':''}" style="padding:8px;" onclick="_csHomeToggleInput('hicut')">HIGH CUT</button>
        <button class="cs-toggle${ch.tilt?' on':''}" style="padding:8px;" onclick="_csHomeToggleInput('tilt')">TILT / EQ</button>
      </div>

      <div class="cs-card">
        <div class="cs-card-title"><span>LEVEL</span><span class="cs-tile-val">${faderDb}</span></div>
        <div style="display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;">
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${_csLedMeterHtml('L', meterL)}
            ${_csLedMeterHtml('R', meterR)}
          </div>
          <input type="range" min="0" max="100" value="${faderPct}" style="writing-mode:vertical-lr;direction:rtl;width:8px;height:90px;" oninput="_csHomeSetFader(this.value)">
        </div>
        <div class="cs-row" style="justify-content:space-between;">
          <button class="cs-toggle cs-mini-btn${ch.muted?' on':''}" onclick="_csHomeToggleMute()">MUTE</button>
          <button class="cs-toggle cs-mini-btn${ch.solo?' on':''}" onclick="_csHomeToggleSolo()">SOLO</button>
        </div>
        <div class="cs-tile center" style="height:44px;padding:4px;">
          <canvas id="cs-overview-pan-fan" width="90" height="34"></canvas>
        </div>
      </div>
    </div>

    <div class="cs-card">
      <div class="cs-card-title"><span>PARAMETRIC EQ / RTA</span>
        <button class="cs-toggle cs-mini-btn${eq.on?' on':''}" onclick="_csSendToggle('eq/on',${!eq.on})">${eq.on?'EQ ON':'EQ OFF'}</button>
      </div>
      <canvas id="cs-overview-eq" class="cs-graph" height="150" onclick="_csShowSection('eq')" style="cursor:pointer"></canvas>
    </div>
  </div>`;

  requestAnimationFrame(() => {
    const eqC = document.getElementById('cs-overview-eq');
    if (eqC) {
      eqC.width = eqC.offsetWidth;
      _csDrawEQCurve(eqC, eq.bands || []);
    }
    _csHomeDrawPanFan('cs-overview-pan-fan', pan);
  });
}

function _csHomeToggleInput(key) {
  const ch = _csGetStrip(); if (!ch) return;
  ch[key] = !ch[key];
  _csOSC(key, ch[key] ? 1 : 0);
  _csRenderHomeOverview(document.getElementById('csHomeBody'), ch);
}

function _csHomeSetFader(v) {
  const ch = _csGetStrip(); if (!ch) return;
  const next = Math.max(0, Math.min(1, Number(v) / 100));
  ch.fader = next;
  if (typeof sendFader === 'function') sendFader(_csStripType, _csId, next);
  _csRenderHomeOverview(document.getElementById('csHomeBody'), ch);
}

function _csHomeToggleMute() {
  const ch = _csGetStrip(); if (!ch) return;
  if (typeof toggleMute === 'function') {
    toggleMute(_csStripType, _csId);
  } else {
    ch.muted = !ch.muted;
    _csOSC('mute', ch.muted ? 1 : 0);
  }
  _csRenderHomeOverview(document.getElementById('csHomeBody'), _csGetStrip() || ch);
}

function _csHomeToggleSolo() {
  const ch = _csGetStrip(); if (!ch) return;
  if (typeof toggleSolo === 'function') {
    toggleSolo(_csStripType, _csId);
  } else {
    ch.solo = !ch.solo;
    _csOSC('solo', ch.solo ? 1 : 0);
  }
  _csRenderHomeOverview(document.getElementById('csHomeBody'), _csGetStrip() || ch);
}

function _csHomeDrawPanFan(canvasId, pan) {
  const c = document.getElementById(canvasId); if (!c) return;
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  const css = getComputedStyle(document.documentElement);
  const cyan = css.getPropertyValue('--cyan').trim() || '#00d4d4';
  ctx.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H + 12;
  const r = Math.min(W * 0.45, H + 6);
  ctx.strokeStyle = 'rgba(255,255,255,.15)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 2 * Math.PI); ctx.stroke();
  const angle = Math.PI + (Math.max(-1, Math.min(1, pan)) + 1) * (Math.PI / 2);
  const x = cx + Math.cos(angle) * r;
  const y = cy + Math.sin(angle) * r;
  ctx.strokeStyle = cyan;
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
}

function _csHomeLevelsPanelHtml(ch) {
  const meterL = Math.max(0, Math.min(1, Number(ch.meter?.[0] || 0)));
  const meterR = Math.max(0, Math.min(1, Number(ch.meter?.[1] || meterL)));
  const faderPct = Math.round(Math.max(0, Math.min(100, Number(ch.fader || 0) * 100)));
  const faderDb = faderToDb(ch.fader || 0);
  return `<div class="cs-card">
    <div class="cs-card-title"><span>LEVELS</span><span class="cs-tile-val">${faderDb}</span></div>
    ${_csLedMeterHtml('L', meterL)}
    ${_csLedMeterHtml('R', meterR)}
    <input type="range" class="cs-slider" min="0" max="100" value="${faderPct}" oninput="_csHomeSetFader(this.value)">
    <div class="cs-row" style="justify-content:space-between;">
      <button class="cs-toggle cs-mini-btn${ch.muted?' on':''}" onclick="_csHomeToggleMute()">MUTE</button>
      <button class="cs-toggle cs-mini-btn${ch.solo?' on':''}" onclick="_csHomeToggleSolo()">SOLO</button>
    </div>
  </div>`;
}

const CS_ICON_GROUP_RANGES = {
  0: [1, 14],
  1: [1, 15],
  2: [0, 24],
  3: [0, 19],
  4: [0, 9],
  5: [0, 24],
  6: [0, 14],
};

const CS_ICON_IDS = Object.entries(CS_ICON_GROUP_RANGES).flatMap(([group, range]) => {
  const [start, end] = range;
  const ids = [];
  for (let i = start; i <= end; i += 1) ids.push(`${group}.${i}`);
  return ids;
});

function _csThemeIconVariant() {
  const root = document.documentElement;
  if (root.classList.contains('light')) return 'l';
  if (root.classList.contains('mid')) return 'mg';
  return 'd';
}

function _csIconIdFromNumericIndex(num) {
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

function _csIconIdIsValid(id) {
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

function _csNormalizeIconId(value) {
  if (value === null || typeof value === 'undefined') return '';
  const raw = String(value).trim();
  if (!raw || raw === '0') return '';
  if (raw.includes('.')) return _csIconIdIsValid(raw) ? raw : '';

  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num)) return '';
  return _csIconIdFromNumericIndex(num);
}

function _csIconIdToOscIndex(iconId) {
  const normalized = _csNormalizeIconId(iconId);
  if (!normalized) return 0;
  const m = normalized.match(/^(\d+)\.(\d+)$/);
  if (!m) {
    const numeric = Number(normalized);
    return Number.isFinite(numeric) ? numeric : 0;
  }

  const group = Number(m[1]);
  const offset = Number(m[2]);
  if (!Number.isInteger(group) || !Number.isInteger(offset)) return 0;

  if (group === 0 && offset >= 1 && offset <= 14) return offset;
  if (group === 1 && offset >= 1 && offset <= 15) return 99 + offset;
  if (group === 2 && offset >= 0 && offset <= 24) return 200 + offset;
  if (group === 3 && offset >= 0 && offset <= 19) return 300 + offset;
  if (group === 4 && offset >= 0 && offset <= 9) return 400 + offset;
  if (group === 5 && offset >= 0 && offset <= 24) return 500 + offset;
  if (group === 6 && offset >= 0 && offset <= 14) return 600 + offset;
  return 0;
}

function _csIconSrc(iconId, variant) {
  const id = _csNormalizeIconId(iconId);
  if (!id) return '';
  return `/static/images/icons/${id}-${variant}.svg`;
}

function _csRenderHomeIconColor(el, ch) {
  const currentColor = ch.color || CS_COLORS[0];
  const currentIcon  = _csNormalizeIconId(ch.iconId ?? ch.icon ?? '');
  const iconVariant  = _csThemeIconVariant();
  const previewSrc   = _csIconSrc(currentIcon, iconVariant);
  const levelsHtml = _csHomeLevelsPanelHtml(ch);
  const groupLabel = ['0.1', '1.0', '2.0', '3.0', '4.7', '5.3', 'mdi-cog'][_csIconColorGroup - 1] || '0.1';
  const groupIcons = _csIconIdsForGroup(_csIconColorGroup);
  const linkSupported = (_csStripType === 'ch' || _csStripType === 'aux');

  const dis = linkSupported ? '' : ' disabled';
  el.innerHTML = `<div class="cs-home-wrap with-levels">
    <div class="cs-col">
      <div class="cs-row">
        <button class="cs-toggle${ch.linkIconColorToSource?' on':''}"${dis} ${linkSupported?"onclick=\"_csSetLinkToSource()\"":''}>LINK CUSTOMIZATION TO SOURCE</button>
        <button class="cs-toggle"${dis} ${linkSupported?"onclick=\"_csSetAllLinkToSource(false)\"":''}>NONE</button>
        <button class="cs-toggle"${dis} ${linkSupported?"onclick=\"_csSetAllLinkToSource(true)\"":''}>ALL</button>
      </div>

      <div class="cs-card">
        <div class="cs-card-title"><span>ICON GROUP ${_csIconColorGroup} · ${groupLabel}</span></div>
        <div class="cs-icon-layout">
          <div class="cs-group-list">
            ${[1,2,3,4,5,6,7].map(g => `<button class="cs-seg${_csIconColorGroup===g?' on':''}" onclick="_csIconColorGroup=${g};_csRenderHomeIconColor(document.getElementById('csHomeBody'),_csGetStrip()||{})">Group ${g}</button>`).join('')}
          </div>
          <div class="cs-icon-grid">
            ${groupIcons.map(iconId => {
              const isPlaceholder = _csIconColorGroup === 7;
              const isSelected = !isPlaceholder && iconId === currentIcon;
              const src = _csIconSrc(iconId, iconVariant);
              return `<div class="cs-icon-cell${isSelected?' selected':''}${isPlaceholder?' disabled':''}" ${isPlaceholder ? '' : `onclick="_csSetIcon('${iconId}')"`} title="${isPlaceholder ? 'MDI Gear placeholder' : iconId}">
                ${src ? `<img src="${src}" alt="${iconId}" onerror="this.style.opacity='.2';this.onerror=null;">` : '<i class="mdi mdi-cog" style="font-size:18px;color:var(--text-muted)"></i>'}
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>

      <div class="cs-color-icon-row">
        <div class="cs-card">
          <div class="cs-card-title"><span>COLOR</span></div>
          <div class="cs-color-grid">
            ${CS_COLORS.map(c => `<div class="cs-color-cell${c===currentColor?' selected':''}" onclick="_csSetColor('${c}')" style="background:${c}"></div>`).join('')}
          </div>
        </div>
        <div class="cs-card">
          <div class="cs-card-title"><span>PREVIEW</span></div>
          <div class="cs-preview-strip">
            <div class="cs-preview-bar" style="background:${currentColor}"></div>
            ${previewSrc ? `<img src="${previewSrc}" alt="preview" onerror="this.style.opacity='.2';this.onerror=null;">` : ''}
            <div class="cs-preview-name">${ch.name ?? ('CH '+_csId)}</div>
          </div>
        </div>
      </div>
    </div>
    ${levelsHtml}
  </div>`;
}

function _csIconIdsForGroup(group) {
  if (group === 7) return Array.from({ length: 25 }, () => '');
  const range = CS_ICON_GROUP_RANGES[group - 1];
  if (!range) return Array.from({ length: 25 }, () => '');
  const [start, end] = range;
  const ids = [];
  for (let i = start; i <= end; i += 1) ids.push(`${group - 1}.${i}`);
  while (ids.length < 25) ids.push('');
  return ids.slice(0, 25);
}

function _csSetLinkToSource() {
  const ch = _csGetStrip(); if (!ch) return;
  if (!(_csStripType === 'ch' || _csStripType === 'aux')) return;
  ch.linkIconColorToSource = !ch.linkIconColorToSource;
  _csRenderHomeIconColor(document.getElementById('csHomeBody'), ch);
}

function _csSetAllLinkToSource(on) {
  if (!(_csStripType === 'ch' || _csStripType === 'aux')) return;
  ['channels', 'aux'].forEach(key => {
    (state[key] || []).forEach(s => {
      if (s) s.linkIconColorToSource = !!on;
    });
  });
  _csRenderHomeIconColor(document.getElementById('csHomeBody'), _csGetStrip() || {});
}
function _csSetIcon(iconId) {
  const ch = _csGetStrip(); if (!ch) return;
  const normalized = _csNormalizeIconId(iconId);
  const wireValue = _csIconIdToOscIndex(normalized);
  ch.iconId = normalized;
  ch.icon = normalized;
  _csOSC('icon', wireValue);
  if (typeof refreshStripIfVisible === 'function') refreshStripIfVisible(_csStripType, _csId);
  _csRenderHomeIconColor(document.getElementById('csHomeBody'), ch);
  _csRenderNavRail();
}
function _csSetColor(hex) {
  const ch = _csGetStrip(); if (ch) ch.color = hex;
  const bar = document.getElementById(`strip-${_csStripType}-${_csId}`)?.querySelector('.ch-color-bar');
  if (bar) bar.style.background = hex;
  _csOSC('color', hex);
  _csRenderHomeIconColor(document.getElementById('csHomeBody'), _csGetStrip()||{});
  _csRenderNavRail();
}

function _csRenderHomeName(el, ch) {
  const levelsHtml = _csHomeLevelsPanelHtml(ch);
  const linkSupported = (_csStripType === 'ch' || _csStripType === 'aux');
  _csNameLastSent = (ch?.name || '');
  
  // Keyboard with primary and alternate keys
  const row1 = [
    {p:'1', a:'!'}, {p:'2', a:"\'"}, {p:'3', a:'#'}, {p:'4', a:'$'}, {p:'5', a:'%'},
    {p:'6', a:'='}, {p:'7', a:'&'}, {p:'8', a:'*'}, {p:'9', a:'+'}, {p:'0', a:'|'}, {p:'Backspace'}
  ];
  const row2 = [{p:'Q'}, {p:'W'}, {p:'E'}, {p:'R'}, {p:'T'}, {p:'Y'}, {p:'U'}, {p:'I'}, {p:'O'}, {p:'P'}, {p:'-', a:'_'}];
  const row3 = [{p:'A'}, {p:'S'}, {p:'D'}, {p:'F'}, {p:'G'}, {p:'H'}, {p:'J'}, {p:'K'}, {p:'L'}, {p:'(', a:'['}, {p:')', a:']'}];
  const row4 = [{p:'Caps Lock'}, {p:'Z'}, {p:'X'}, {p:'C'}, {p:'V'}, {p:'B'}, {p:'N'}, {p:'M'}, {p:',', a:'<'}, {p:'.', a:'>'}, {p:'/', a:':'}];

  function getDisplayChar(char) {
    if (/^[A-Z]$/.test(char)) {
        return (_csNameCaps || _csNameShift) ? char : char.toLowerCase();
    }
    return char;
  }

  function keyBtn(key, wide = false) {
    if (typeof key === 'string') {
      return `<button class="cs-key" onclick="_csNameKey('${key.replace(/'/g, "\\'")}')">${key}</button>`;
    }
    const {p, a} = key;
    if (p === 'Caps Lock') {
      return `<button class="cs-key${_csNameCaps ? ' amber' : ''}" onclick="_csNameKey('Caps Lock')">${p}</button>`;
    }
    if (p === 'Shift') {
      return `<button class="cs-key${_csNameShift ? ' cyan' : ''}" onclick="_csNameKey('Shift')">${p}</button>`;
    }
    const esc = p.replace(/'/g, "\\'");
    if (a) {
      // Shift swaps which character is emphasised (bottom) vs dimmed (top)
      const topChar = _csNameShift ? getDisplayChar(p) : a;
      const bottomChar = _csNameShift ? a : getDisplayChar(p);
      return `<button class="cs-key" onclick="_csNameKey('${esc}')"><small>${topChar}</small><span>${bottomChar}</span></button>`;
    }
    return `<button class="cs-key" onclick="_csNameKey('${esc}')">${getDisplayChar(p)}</button>`;
  }

  const dis = linkSupported ? '' : ' disabled';
  const kbRow = (keys, wideIdx) => `<div class="cs-kb-row" style="grid-template-columns:repeat(11,minmax(0,1fr));">${keys.map((k,i)=>keyBtn(k, i===wideIdx)).join('')}</div>`;
  el.innerHTML = `<div class="cs-home-wrap with-levels">
    <div class="cs-col">
      <div class="cs-row">
        <button class="cs-toggle${ch.linkIconColorToSource?' on':''}"${dis} ${linkSupported?"onclick=\"_csSetLinkToSource()\"":''}>LINK CUSTOMIZATION TO SOURCE</button>
      </div>
      <div class="cs-card">
        <div class="cs-card-title"><span>CHANNEL NAME</span><span style="font-weight:400;letter-spacing:.5px;color:var(--text-muted);">MAX 32</span></div>
        <input type="text" id="cs-name-input" class="cs-name-input" value="${(ch.name||'').replace(/"/g,'&quot;')}" maxlength="32"
          oninput="_csNameChanged(this.value)" onblur="_csCommitNameOnViewExit()" autofocus>
      </div>

      <div class="cs-card">
        <div class="cs-kb">
          ${kbRow(row1, 10)}
          ${kbRow(row2, -1)}
          ${kbRow(row3, -1)}
          ${kbRow(row4, 0)}
          <div class="cs-kb-row" style="grid-template-columns:1fr 3fr 1fr;">
            ${keyBtn({p:'Shift'}, true)}
            ${keyBtn('Space Bar', true)}
            <button class="cs-key accent" onclick="_csNameApplyAndNext()">Next</button>
          </div>
        </div>
      </div>
    </div>
    ${levelsHtml}
  </div>`;
  requestAnimationFrame(() => {
    const input = document.getElementById('cs-name-input');
    if (!input) return;
    input.focus();
    if (_csNameCaretStart !== null && _csNameCaretEnd !== null) {
      const len = input.value.length;
      const start = Math.max(0, Math.min(_csNameCaretStart, len));
      const end = Math.max(0, Math.min(_csNameCaretEnd, len));
      input.setSelectionRange(start, end);
      _csNameCaretStart = null;
      _csNameCaretEnd = null;
    }
  });
}
function _csNameChanged(val) {
  const ch = _csGetStrip(); if (!ch) return;
  // On Wing, clink can make displayed $name follow source and ignore /name.
  // Disable it once per strip edit session before sending name updates.
  if (_csStripType === 'ch' || _csStripType === 'aux') {
    const stripKey = `${_csStripType}:${_csId}`;
    if (_csNameClinkSentForStrip !== stripKey) {
      _csOSC('clink', 0);
      ch.linkIconColorToSource = false;
      _csNameClinkSentForStrip = stripKey;
    }
  }
  ch.name = val;
  const nameEl = document.getElementById(`name-${_csStripType}-${_csId}`);
  if (nameEl) nameEl.textContent = (val ?? `${_csStripType.toUpperCase()} ${_csId}`);
  document.getElementById('csChName').textContent = (val ?? `${_csStripType.toUpperCase()} ${_csId}`);
  _csOSC('name', val);
  _csNameLastSent = val;
}

function _csCommitNameOnViewExit() {
  if (!(_csSection === 'home' && _csHomeTab === 'name')) return;
  const input = document.getElementById('cs-name-input');
  if (!input) return;
  const current = input.value || '';
  if (_csNameLastSent !== current) _csNameChanged(current);
}

function _csRenderHomeNamePreserveCaret(input) {
  if (input) {
    _csNameCaretStart = input.selectionStart;
    _csNameCaretEnd = input.selectionEnd;
  }
  const ch = _csGetStrip();
  const body = document.getElementById('csHomeBody');
  if (ch && body) _csRenderHomeName(body, ch);
}

function _csNameKey(label) {
  const input = document.getElementById('cs-name-input');
  if (!input) return;

  const shiftMap = {
    '1': '!', '2': "'", '3': '#', '4': '$', '5': '%', '6': '=', '7': '&', '8': '*', '9': '+', '0': '|',
    '-': '_', '(': '[', ')': ']', ',': '<', '.': '>', '/': ':',
  };

  const maxLen = Math.max(0, input.maxLength || 32);
  const selStart = input.selectionStart ?? input.value.length;
  const selEnd = input.selectionEnd ?? input.value.length;

  function insertAtCursor(text) {
    const current = input.value;
    const next = current.slice(0, selStart) + text + current.slice(selEnd);
    if (maxLen > 0 && next.length > maxLen) return false;
    input.value = next;
    const cursor = selStart + text.length;
    input.setSelectionRange(cursor, cursor);
    return true;
  }

  function backspaceAtCursor() {
    const current = input.value;
    if (selStart !== selEnd) {
      input.value = current.slice(0, selStart) + current.slice(selEnd);
      input.setSelectionRange(selStart, selStart);
      return;
    }
    if (selStart <= 0) return;
    input.value = current.slice(0, selStart - 1) + current.slice(selStart);
    input.setSelectionRange(selStart - 1, selStart - 1);
  }

  if (label === 'Backspace') {
    backspaceAtCursor();
  } else if (label === 'Caps Lock') {
    _csNameCaps = !_csNameCaps;
    _csRenderHomeNamePreserveCaret(input);
    return;
  } else if (label === 'Shift') {
    _csNameShift = !_csNameShift;
    _csRenderHomeNamePreserveCaret(input);
    return;
  } else if (label === 'Space Bar') {
    insertAtCursor(' ');
  } else {
    const hasAlt = Object.prototype.hasOwnProperty.call(shiftMap, label);
    let out = label;
    if (_csNameShift && hasAlt) out = shiftMap[label];
    else if (/^[A-Z]$/.test(label)) out = (_csNameCaps || _csNameShift) ? label : label.toLowerCase();
    const inserted = insertAtCursor(out);
    if (!inserted) {
      _csNameChanged(input.value);
      input.focus();
      return;
    }
    
    // After typing a character with Shift, reset Shift and re-render (only when Caps Lock is off)
    if (_csNameShift && !_csNameCaps) {
      _csNameChanged(input.value);
      _csNameShift = false;
      _csRenderHomeNamePreserveCaret(input);
      return;
    }
  }

  _csNameChanged(input.value);
  input.focus();
}

function _csNameApplyAndNext() {
  _csCommitNameOnViewExit();

  const arr = _csGetStripArray(_csStripType);
  if (!Array.isArray(arr) || !arr.length) return;
  let nextId = _csId + 1;
  if (nextId > arr.length) nextId = 1;
  openChSettings(_csStripType, nextId);
  _csHomeTab = 'name';
  _csShowSection('home');
}

function _csRenderHomeTags(el, ch) {
  const dcas = state.dca || [];
  const levelsHtml = _csHomeLevelsPanelHtml(ch);
  const talkCards = [
    'Talk · SOLO', 'Talk · ON',
    'Talk A · SOLO', 'Talk A · ON',
    'Talk B · SOLO', 'Talk B · ON',
  ];

  el.innerHTML = `<div class="cs-home-wrap with-levels">
    <div class="cs-col">
      <div class="cs-card">
        <div class="cs-card-title"><span>DCA</span></div>
        <div class="cs-tag-grid" style="grid-template-columns:repeat(4,1fr);">
          ${Array.from({ length: 16 }).map((_, i) => {
            const n = i + 1;
            const dca = dcas[i] || {};
            const inGrp = ch.dcaGroups?.includes(n) || false;
            return `<div class="cs-tag${inGrp ? ' sel-amber' : ''}" onclick="_csToggleDCA(${n})">
              <div class="cs-tag-name">${(dca.name ?? `DCA ${n}`).slice(0, 14)}</div>
              <div class="cs-tag-main"><span>D${n}</span><i class="mdi mdi-account-voice"></i></div>
            </div>`;
          }).join('')}
        </div>
      </div>

      <div class="cs-card">
        <div class="cs-card-title"><span>MUTE GROUPS</span></div>
        <div class="cs-tag-grid" style="grid-template-columns:repeat(4,1fr);">
          ${[1,2,3,4,5,6,7,8].map(n => {
            const inGrp = ch.muteGroups?.includes(n)||false;
            return `<div class="cs-tag${inGrp ? ' sel-red' : ''}" onclick="_csToggleMuteGroup(${n})">
              <div class="cs-tag-name">Mute Group ${n}</div>
              <div class="cs-tag-main"><span>MGRP.${n}</span></div>
            </div>`;
          }).join('')}
        </div>
      </div>

      <div class="cs-card">
        <div class="cs-card-title"><span>TALKBACK</span><span style="font-weight:400;letter-spacing:.5px;color:var(--text-muted);">INACTIVE FOR NOW</span></div>
        <div class="cs-tag-grid" style="grid-template-columns:repeat(6,1fr);">
          ${talkCards.map(label => `<div class="cs-tag inactive">
            <div class="cs-tag-name">${label.split(' · ')[0]}</div>
            <div class="cs-tag-main"><span>${label.split(' · ')[1]}</span></div>
          </div>`).join('')}
        </div>
      </div>
    </div>
    ${levelsHtml}
  </div>`;
}
function _csToggleDCA(n) {
  const ch = _csGetStrip(); if (!ch) return;
  ch.dcaGroups = ch.dcaGroups || [];
  const i = ch.dcaGroups.indexOf(n);
  if (i>=0) ch.dcaGroups.splice(i,1); else ch.dcaGroups.push(n);
  _csRenderHomeTags(document.getElementById('csHomeBody'), ch);
}
function _csToggleMuteGroup(n) {
  const ch = _csGetStrip(); if (!ch) return;
  ch.muteGroups = ch.muteGroups || [];
  const i = ch.muteGroups.indexOf(n);
  if (i>=0) ch.muteGroups.splice(i,1); else ch.muteGroups.push(n);
  _csRenderHomeTags(document.getElementById('csHomeBody'), ch);
}

// ═══════════════════════════════════════════════════════════════════════════
// GAIN
// ═══════════════════════════════════════════════════════════════════════════
// input_options pills — the 6 status indicators shown at top-left of the Wing screen
function _csRenderInputOptions(ch) {
  const opts = [
    { key:'phantom', label:'48V',  color:'var(--amber)',  active: !!ch.phantom },
    { key:'locut',   label:'LC',   color:'var(--blue)',   active: !!ch.locut   },
    { key:'invert',  label:'INV',  color:'var(--red)',    active: !!ch.invert  },
    { key:'hicut',   label:'HC',   color:'var(--cyan)',   active: !!ch.hicut   },
    { key:'tilt',    label:'TILT', color:'var(--green)',  active: !!ch.tilt    },
    { key:'delay',   label:'DLY',  color:'var(--orange)', active: !!ch.delay   },
  ];
  return `<div style="display:flex;gap:5px;margin-bottom:12px;">
    ${opts.map(o => `<div onclick="_csToggleBool('${o.key}');_csShowSection('gain')"
      title="${o.key}"
      style="padding:3px 8px;border-radius:3px;cursor:pointer;font-size:10px;font-weight:700;
        letter-spacing:.8px;border:1px solid;transition:all .15s;
        color:${o.active?o.color:'var(--text-muted)'};
        background:${o.active?o.color.replace('var(--','rgba(').replace(')',',.15)'):'var(--bg-surface)'};
        border-color:${o.active?o.color:'var(--border)'};"
      >${o.label}</div>`).join('')}
  </div>`;
}

function _csRenderGain(el, ch) {
  if (_csStripType === 'bus') {
    _csRenderBusInput(el);
    return;
  }

  const gain = ch.gain ?? 0;
  const trim = ch.trim ?? 0;
  const pan  = ch.pan  ?? 0;
  const gPct = Math.round(Math.max(0,Math.min(100,((gain+10)/75)*100)));
  const tPct = Math.round(Math.max(0,Math.min(100,((trim+18)/36)*100)));
  const pPct = Math.round((pan+1)*50);

  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <!-- input_options status pill row — 48V, LC, INV, HC, TILT, DLY -->
    ${_csRenderInputOptions(ch)}
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;">
      <!-- Channel Input (gain + pad) -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('CHANNEL INPUT')}
        ${_csParamBlock('GAIN','cs-gain-val',gain.toFixed(1)+' dB',gPct,
          "_csSliderVal('gain',this.value,-10,65,'cs-gain-val',v=>v.toFixed(1)+' dB')")}
        <div style="margin-top:10px;">
          <button class="cs-toggle${ch.pad?' on':''}"
            onclick="_csToggleBool('pad');_csShowSection('gain')">PAD</button>
        </div>
      </div>
      <!-- Trim & Balance -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('TRIM &amp; BALANCE')}
        ${_csParamBlock('TRIM','cs-trim-val',trim.toFixed(1)+' dB',tPct,
          "_csSliderVal('trim',this.value,-18,18,'cs-trim-val',v=>v.toFixed(1)+' dB')")}
        <div style="margin-top:10px;">
          ${_csParamBlock('BALANCE / PAN','cs-pan-val',pan===0?'C':((pan>0?'R':'L')+Math.abs(Math.round(pan*100))),pPct,
            '_csPanSlider(this.value)')}
        </div>
      </div>
      <!-- Filter detail -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('FILTER')}
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button class="cs-toggle${ch.locut?' on':''}"
            onclick="_csToggleBool('locut');_csShowSection('gain')">LO CUT</button>
          <button class="cs-toggle${ch.hicut?' on':''}"
            onclick="_csToggleBool('hicut');_csShowSection('gain')">HI CUT</button>
          <button class="cs-toggle${ch.tilt?' on':''}"
            onclick="_csToggleBool('tilt');_csShowSection('gain')">TILT EQ</button>
          <button class="cs-toggle${ch.delay?' on':''}"
            onclick="_csToggleBool('delay');_csShowSection('gain')">DELAY</button>
        </div>
      </div>
    </div>
  </div>`;
}
function _csSliderVal(key, sliderVal, min, max, labelId, fmt) {
  const raw = min + (sliderVal/100)*(max-min);
  const ch  = _csGetStrip(); if (!ch) return;
  ch[key] = raw;
  const label = document.getElementById(labelId);
  if (label) label.textContent = fmt(raw);
  _csOSC(key, raw);
}
function _csToggleBool(key) {
  const ch = _csGetStrip(); if (!ch) return;
  ch[key] = !ch[key];
}
function _csPanSlider(v) {
  const pan = (v/50-1);
  const ch  = _csGetStrip(); if (!ch) return;
  ch.pan = pan;
  const l = document.getElementById('cs-pan-val');
  if (l) l.textContent = pan===0?'C':((pan>0?'R':'L')+Math.abs(Math.round(pan*100)));
  sendPan(_csStripType, _csId, pan);
}

function _csSourceSendsToBus(sourceType, sourceId, targetBusId) {
  const src = _csGetStripArray(sourceType)[sourceId - 1] || {};
  const send = src.sends?.[String(targetBusId)];
  return !!(send && send.on);
}

function _csToggleSourceSendToBus(sourceType, sourceId, targetBusId) {
  if (sourceType === 'bus' && sourceId === targetBusId) return;

  const srcArr = _csGetStripArray(sourceType);
  const src = srcArr[sourceId - 1];
  if (!src) return;

  src.sends = src.sends || {};
  const key = String(targetBusId);
  const current = src.sends[key] || { on:false, lvl:0, tap:5, panLink:false };
  const nextOn = !current.on;
  src.sends[key] = Object.assign({}, current, { on: nextOn });

  _csSendFromStrip(sourceType, sourceId, `send/${targetBusId}/on`, nextOn ? 1 : 0);
  _csShowSection('gain');
}

function _csRenderBusInputGrid(title, sourceType, targetBusId, fallbackCount) {
  const arr = _csGetStripArray(sourceType);
  const count = Math.max(arr.length, fallbackCount);
  const cells = Array.from({ length: count }, (_, i) => {
    const id = i + 1;
    const disabled = sourceType === 'bus' && id === targetBusId;
    const on = !disabled && _csSourceSendsToBus(sourceType, id, targetBusId);
    const classes = ['cs-route-cell'];
    if (on) classes.push('active');
    if (disabled) classes.push('disabled');
    const click = disabled ? '' : `onclick="_csToggleSourceSendToBus('${sourceType}',${id},${targetBusId})"`;
    const titleTxt = disabled ? 'Bus cannot send to itself' : `${sourceType.toUpperCase()} ${id} -> BUS ${targetBusId}`;
    return `<button class="${classes.join(' ')}" ${click} title="${titleTxt}">${id}</button>`;
  }).join('');

  return `<div class="cs-route-group">
    <div class="cs-route-title">${title}</div>
    <div class="cs-route-grid">${cells}</div>
  </div>`;
}

function _csRenderBusInput(el) {
  const targetBusId = _csId;
  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">BUS INPUT ROUTING</div>
      <div style="font-size:10px;color:var(--text-dim);">Active routes are green</div>
    </div>
    ${_csRenderBusInputGrid('CHANNEL', 'ch', targetBusId, 32)}
    ${_csRenderBusInputGrid('AUX', 'aux', targetBusId, 16)}
    ${_csRenderBusInputGrid('BUS', 'bus', targetBusId, 16)}
  </div>`;
}

// ═══════════════════════════════════════════════════════════════════════════
// GATE — graph is 50% larger than before (height 270 vs 180)
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderGate(el, ch) {
  const gate   = ch.gate || {on:false, thr:-40, range:60, att:0, rel:100};
  const thrPct = Math.round(((gate.thr+80)/80)*100);
  const rngPct = Math.round((gate.range/60)*100);
  const attPct = Math.round((gate.att/120)*100);
  const relPct = Math.round(Math.log10(Math.max(4,gate.rel)/4)/Math.log10(1000)*100);

  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <!-- Header -->
    <div style="display:flex;align-items:center;gap:10px;">
      <button class="cs-toggle${gate.on?' on':''}" style="padding:6px 24px;font-size:13px;"
        onclick="_csSendToggle('gate/on',${!gate.on})">${gate.on?'ON':'OFF'}</button>
      <span style="font-size:12px;font-weight:700;color:var(--text-dim);letter-spacing:1px">WING GATE</span>
    </div>
    <!-- Graph + params row -->
    <div style="display:grid;grid-template-columns:1fr auto;gap:14px;align-items:start;">
      <!-- Transfer curve — 50% larger: height 270 -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:10px;">
        ${_csTileLabel('TRANSFER CURVE')}
        <canvas id="cs-gate-graph" class="cs-graph" height="270"></canvas>
        <div style="display:flex;justify-content:space-between;margin-top:3px;font-size:8px;color:var(--text-muted);">
          <span>-80 dB</span><span>-60</span><span>-40</span><span>-20</span><span>0 dB</span>
        </div>
      </div>
      <!-- Params -->
      <div style="display:flex;flex-direction:column;gap:12px;min-width:160px;">
        ${_csParamBlock('THRESHOLD','cs-gate-thr-val',gate.thr.toFixed(1)+' dB',thrPct,
          "_csGateParam('thr',this.value,-80,0,'cs-gate-thr-val',v=>v.toFixed(1)+' dB')")}
        ${_csParamBlock('RANGE','cs-gate-range-val',gate.range.toFixed(1)+' dB',rngPct,
          "_csGateParam('range',this.value,3,60,'cs-gate-range-val',v=>v.toFixed(1)+' dB')")}
        ${_csParamBlock('ATTACK','cs-gate-att-val',gate.att.toFixed(1)+' ms',attPct,
          "_csGateParam('att',this.value,0,120,'cs-gate-att-val',v=>v.toFixed(1)+' ms')")}
        ${_csParamBlock('RELEASE','cs-gate-rel-val',gate.rel.toFixed(0)+' ms',relPct,
          "_csGateParam('rel',this.value,4,4000,'cs-gate-rel-val',v=>v.toFixed(0)+' ms')")}
      </div>
    </div>
  </div>`;

  requestAnimationFrame(() => {
    const c = document.getElementById('cs-gate-graph');
    if (c) { c.width = c.offsetWidth; _csDrawGateGraph(c, gate); }
  });
}

function _csDrawGateGraph(canvas, gate) {
  const c = canvas || document.getElementById('cs-gate-graph'); if (!c) return;
  if (!canvas) c.width = c.offsetWidth;
  const ctx = c.getContext('2d'), W=c.width, H=c.height;
  ctx.clearRect(0,0,W,H);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim()||'#0e0f11';
  ctx.fillRect(0,0,W,H);

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth=1;
  for (let i=1;i<5;i++) { ctx.beginPath();ctx.moveTo(0,i*H/5);ctx.lineTo(W,i*H/5);ctx.stroke(); }
  for (let i=1;i<5;i++) { ctx.beginPath();ctx.moveTo(i*W/5,0);ctx.lineTo(i*W/5,H);ctx.stroke(); }

  // 1:1 unity line
  ctx.strokeStyle='rgba(255,255,255,.12)'; ctx.setLineDash([4,4]);
  ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(W,0); ctx.stroke(); ctx.setLineDash([]);

  // Threshold
  const thr = gate?.thr ?? -40;
  const tx  = W * (Math.abs(thr)/80);
  ctx.strokeStyle='rgba(255,255,255,.25)'; ctx.setLineDash([3,3]);
  ctx.beginPath(); ctx.moveTo(tx,0); ctx.lineTo(tx,H); ctx.stroke(); ctx.setLineDash([]);

  // Transfer curve: below threshold → range (attenuated), above → pass
  const on    = gate?.on;
  const range = gate?.range ?? 60;
  const rangeRatio = 1 - range/80;  // how far down the attenuated section goes

  // Below threshold: output is at rangeRatio
  const ty = H * (1 - rangeRatio);
  ctx.strokeStyle = on ? '#4a9eff' : '#3a3d45'; ctx.lineWidth = 2.5;
  const fillCol = on ? 'rgba(74,158,255,.15)' : 'rgba(58,61,69,.08)';

  ctx.beginPath();
  ctx.moveTo(0, H);           // bottom-left
  ctx.lineTo(tx, H);          // flat along bottom — full attenuation below threshold
  ctx.lineTo(tx, ty);         // knee — jumps up at threshold
  ctx.lineTo(W, 0);           // 1:1 above threshold
  ctx.stroke();

  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.moveTo(0,H); ctx.lineTo(tx,H); ctx.lineTo(tx,ty); ctx.lineTo(W,0); ctx.lineTo(W,H); ctx.closePath();
  ctx.fill();

  // Knee dot
  ctx.beginPath(); ctx.arc(tx,ty,5,0,Math.PI*2);
  ctx.fillStyle=on?'#4a9eff':'#3a3d45'; ctx.fill();

  // Axis labels
  ctx.fillStyle='rgba(255,255,255,.35)'; ctx.font='bold 10px Barlow Condensed';
  ctx.textAlign='left';
  [-10,-20,-30,-40,-50,-60,-70].forEach(db => {
    const y = H*(1-Math.abs(db)/80);
    if (y>8&&y<H-4) ctx.fillText(`${db}`, 4, y+3);
  });
  ctx.textAlign='right';
  ctx.fillStyle='rgba(255,255,255,.2)'; ctx.font='9px Barlow Condensed';
  ctx.fillText('IN →',W-4,H-4);
  ctx.textAlign='left';
  ctx.fillText('↑ OUT',4,12);
}

function _csGateParam(key, sliderVal, min, max, labelId, fmt) {
  const raw = min + (sliderVal/100)*(max-min);
  const ch  = _csGetStrip(); if (!ch) return;
  ch.gate   = ch.gate || {};
  ch.gate[key] = raw;
  const label = document.getElementById(labelId);
  if (label) label.textContent = fmt(raw);
  _csOSC(`gate/${key}`, raw);
  const c = document.getElementById('cs-gate-graph');
  if (c) { c.width=c.offsetWidth; _csDrawGateGraph(c, ch.gate); }
}

// ═══════════════════════════════════════════════════════════════════════════
// EQ — graph height 195 (50% larger than 130)
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderEQ(el, ch) {
  const eq    = ch.eq || {on:false, bands:[]};
  const bands = eq.bands || [];
  if (typeof _csEQSelBand === 'undefined') window._csEQSelBand = 0;

  const headerDiv  = document.createElement('div');
  headerDiv.style.cssText = 'padding:10px 18px 8px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;flex-shrink:0;';
  const toggleBtn  = document.createElement('button');
  toggleBtn.className = 'cs-toggle' + (eq.on?' on':'');
  toggleBtn.style.cssText = 'padding:5px 20px;font-size:12px;';
  toggleBtn.textContent   = 'EQ ' + (eq.on?'ON':'OFF');
  toggleBtn.addEventListener('click', () => _csSendToggle('eq/on', !eq.on));
  const infoSpan = document.createElement('span');
  infoSpan.style.cssText = 'font-size:10px;color:var(--text-muted);letter-spacing:1px';
  infoSpan.textContent   = 'WING EQ — ' + (bands.length||6) + ' BANDS';
  headerDiv.appendChild(toggleBtn); headerDiv.appendChild(infoSpan);

  const graphDiv = document.createElement('div');
  graphDiv.style.cssText = 'padding:10px 18px 4px;';
  graphDiv.innerHTML = '<canvas class="cs-graph" id="cs-eq-main-graph" height="195"></canvas>'
    + '<div style="display:flex;justify-content:space-between;padding:3px 0;font-size:9px;color:var(--text-muted);">'
    + '<span>20</span><span>50</span><span>100</span><span>200</span><span>500</span>'
    + '<span>1k</span><span>2k</span><span>5k</span><span>10k</span><span>20k</span></div>';

  const tabsDiv  = document.createElement('div');
  tabsDiv.style.cssText = 'display:flex;border-bottom:1px solid var(--border);padding:0 18px;gap:4px;';
  tabsDiv.id = 'cs-eq-band-tabs';

  const detailDiv = document.createElement('div');
  detailDiv.style.cssText = 'padding:14px 18px;';
  detailDiv.id = 'cs-eq-band-detail';

  el.innerHTML = '';
  el.appendChild(headerDiv); el.appendChild(graphDiv);
  el.appendChild(tabsDiv);   el.appendChild(detailDiv);

  _csEQRenderBandTabs(bands);
  _csEQRenderBandDetail(bands, window._csEQSelBand);

  requestAnimationFrame(() => {
    const c = document.getElementById('cs-eq-main-graph');
    if (c) { c.width = c.offsetWidth; _csDrawEQCurve(c, bands); }
  });
}

// Accurate EQ curve using biquad filter response calculation
function _csDrawEQCurve(canvas, bands) {
  const c = canvas; if (!c) return;
  const ctx = c.getContext('2d'), W=c.width, H=c.height;
  ctx.clearRect(0,0,W,H);
  const bgColor = getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim()||'#0e0f11';
  ctx.fillStyle = bgColor; ctx.fillRect(0,0,W,H);

  // Grid: dB lines at -15,-12,-9,-6,-3,0,+3,+6,+9,+12,+15
  ctx.strokeStyle='rgba(255,255,255,.05)'; ctx.lineWidth=1;
  [-12,-9,-6,-3,0,3,6,9,12].forEach(db => {
    const y = H/2 - db*(H/30);
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y);
    if (db===0) ctx.strokeStyle='rgba(255,255,255,.15)';
    ctx.stroke(); ctx.strokeStyle='rgba(255,255,255,.05)';
  });
  // Vertical freq lines
  [50,100,200,500,1000,2000,5000,10000].forEach(f => {
    const x = Math.log10(f/20)/Math.log10(20000/20)*W;
    ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke();
  });

  // dB labels on zero line
  ctx.fillStyle='rgba(255,255,255,.3)'; ctx.font='9px Barlow Condensed'; ctx.textAlign='right';
  [-12,-6,0,6,12].forEach(db => {
    const y = H/2 - db*(H/30);
    ctx.fillText((db>0?'+':'')+db, W-3, y+3);
  });

  // Curve
  if (!bands || bands.length===0) {
    ctx.strokeStyle='rgba(255,255,255,.15)'; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(0,H/2); ctx.lineTo(W,H/2); ctx.stroke();
    return;
  }
  const color = LAYERS[_csStripType]?.color || '#e8820a';
  const grad  = ctx.createLinearGradient(0,0,0,H);
  grad.addColorStop(0,  color.replace('#','rgba(').replace(/^rgba\(/,'rgba(')+'40)'.replace('rgba(','').replace('40)','') );
  // simpler fill
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  const points = [];
  for (let px=0; px<=W; px++) {
    const freq = 20 * Math.pow(20000/20, px/W);
    let gain = 0;
    bands.forEach(b => {
      if (!b) return;
      const g = b.g||0, f = b.f||1000, q = b.q||0.7;
      if (g===0) return;
      const ratio = freq/f;
      gain += g / (1 + Math.pow(Math.log2(ratio)*Math.max(0.1,q), 2));
    });
    points.push([px, H/2 - gain*(H/30)]);
  }
  // Fill
  ctx.beginPath();
  ctx.moveTo(points[0][0], H/2);
  points.forEach(([x,y]) => ctx.lineTo(x,y));
  ctx.lineTo(W,H/2); ctx.closePath();
  ctx.fillStyle = color.replace('#','').length===6
    ? `rgba(${parseInt(color.slice(1,3),16)},${parseInt(color.slice(3,5),16)},${parseInt(color.slice(5,7),16)},0.12)`
    : 'rgba(232,130,10,0.12)';
  ctx.fill();
  // Line
  ctx.beginPath();
  points.forEach(([x,y],i) => i===0 ? ctx.moveTo(x,y) : ctx.lineTo(x,y));
  ctx.stroke();

  // Band handle dots
  ctx.lineWidth=1.5;
  bands.forEach((b,i) => {
    if (!b) return;
    const f = b.f||1000, g = b.g||0;
    const x = Math.log10(f/20)/Math.log10(20000/20)*W;
    const y = H/2 - g*(H/30);
    const isSelected = i === window._csEQSelBand;
    ctx.beginPath(); ctx.arc(x,y, isSelected?7:5, 0, Math.PI*2);
    ctx.fillStyle   = isSelected ? color : 'var(--bg-raised)';
    ctx.strokeStyle = color;
    ctx.fill(); ctx.stroke();
  });
}

const _CS_EQ_BAND_NAMES = ['Low Shelf','PEQ 1','PEQ 2','PEQ 3','PEQ 4','High Shelf'];

function _csEQRenderBandTabs(bands) {
  const tabsEl = document.getElementById('cs-eq-band-tabs'); if (!tabsEl) return;
  tabsEl.innerHTML = _CS_EQ_BAND_NAMES.map((name,i) => {
    const b = bands[i]||{g:0}, g=b.g||0;
    const col = g>0.5?'var(--green)':g<-0.5?'var(--red)':'var(--text-muted)';
    const active = window._csEQSelBand===i;
    return `<div onclick="_csEQSelBand=${i};_csEQRenderBandTabs(_csGetStrip()?.eq?.bands||[]);_csEQRenderBandDetail(_csGetStrip()?.eq?.bands||[],${i});const cv=document.getElementById('cs-eq-main-graph');if(cv){cv.width=cv.offsetWidth;_csDrawEQCurve(cv,_csGetStrip()?.eq?.bands||[]);}"
      style="padding:8px 12px;font-size:9px;font-weight:700;letter-spacing:.5px;cursor:pointer;
      border-bottom:2px solid ${active?'var(--orange)':'transparent'};
      color:${active?'var(--orange)':col};transition:all .1s;white-space:nowrap">${name}</div>`;
  }).join('');
}

function _csEQRenderBandDetail(bands, idx) {
  const el = document.getElementById('cs-eq-band-detail'); if (!el) return;
  const b       = bands[idx]||{g:0,f:1000,q:0.7};
  const g       = typeof b.g==='number'?b.g:0;
  const freq    = typeof b.f==='number'?b.f:1000;
  const q       = typeof b.q==='number'?b.q:0.7;
  const gPct    = Math.round(((g+15)/30)*100);
  const fPct    = Math.round(Math.log10(freq/20)/Math.log10(20000/20)*100);
  const qPct    = Math.round(((q-0.1)/(8-0.1))*100);
  const fDisp   = freq>=1000?(freq/1000).toFixed(2)+'k Hz':freq.toFixed(0)+' Hz';
  const isShelf = (idx===0||idx===5);
  const isLo    = idx===0, isHi=idx===5;
  const ch      = _csGetStrip()||{};
  const gCol    = g>0.5?'var(--green)':g<-0.5?'var(--red)':'var(--text-dim)';
  const gLbl    = isLo?'GAIN L':isHi?'GAIN H':'GAIN '+idx;
  const fLbl    = isLo?'FREQ L':isHi?'FREQ H':'FREQ '+idx;

  const div = document.createElement('div');
  div.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:14px;max-width:680px;';

  // Filter col for shelves
  if (isLo||isHi) {
    const key     = isLo?'locut':'hicut';
    const enabled = isLo?!!ch.locut:!!ch.hicut;
    const label   = isLo?'LO-CUT':'HI-CUT';
    const desc    = isLo?(enabled?'Cutting below '+fDisp:'Lo-cut filter off')
                       :(enabled?'Cutting above '+fDisp:'Hi-cut filter off');
    const col  = document.createElement('div');
    col.className = 'cs-param';
    const statusSpan = document.createElement('span');
    statusSpan.style.color = enabled?'var(--green)':'var(--text-muted)';
    statusSpan.textContent = enabled?'ENABLED':'DISABLED';
    const lbl = document.createElement('div'); lbl.className='cs-param-label';
    lbl.appendChild(document.createTextNode(label+' '));
    lbl.appendChild(statusSpan);
    const btn = document.createElement('button');
    btn.className = 'cs-toggle'+(enabled?' on':'');
    btn.textContent = label+(enabled?' ON':' OFF');
    btn.addEventListener('click', () => { const ch2=_csGetStrip();if(!ch2)return;ch2[key]=!ch2[key];_csShowSection('eq'); });
    const descDiv = document.createElement('div');
    descDiv.style.cssText='font-size:10px;color:var(--text-muted);margin-top:4px';
    descDiv.textContent=desc;
    col.appendChild(lbl);col.appendChild(btn);col.appendChild(descDiv);
    div.appendChild(col);
  }

  // Gain col
  const gDiv = document.createElement('div'); gDiv.className='cs-param';
  gDiv.innerHTML = '<div class="cs-param-label">'+gLbl+'</div>'
    +'<div class="cs-param-val" id="cs-eq-g-disp" style="color:'+gCol+'">'+(g>=0?'+':'')+g.toFixed(1)+' dB</div>'
    +'<input type="range" class="cs-slider" min="0" max="100" value="'+gPct+'">'
    +'<div style="display:flex;justify-content:space-between;font-size:9px;color:var(--text-muted);margin-top:2px">'
    +'<span>-15 dB</span><span>0</span><span>+15 dB</span></div>';
  gDiv.querySelector('input').addEventListener('input', function(){ _csEQBand(idx,'g',this.value); });
  div.appendChild(gDiv);

  // Freq col
  const fDiv = document.createElement('div'); fDiv.className='cs-param';
  fDiv.innerHTML = '<div class="cs-param-label">'+fLbl+'</div>'
    +'<div class="cs-param-val" id="cs-eq-f-disp" style="color:var(--cyan)">'+fDisp+'</div>'
    +'<input type="range" class="cs-slider" min="0" max="100" value="'+fPct+'">'
    +'<div style="display:flex;justify-content:space-between;font-size:9px;color:var(--text-muted);margin-top:2px">'
    +'<span>20Hz</span><span>1kHz</span><span>20kHz</span></div>';
  fDiv.querySelector('input').addEventListener('input', function(){ _csEQBand(idx,'f',this.value); });
  div.appendChild(fDiv);

  // Q col (PEQ only)
  if (!isShelf) {
    const qDiv = document.createElement('div'); qDiv.className='cs-param';
    qDiv.innerHTML = '<div class="cs-param-label">Q '+idx+'</div>'
      +'<div class="cs-param-val" id="cs-eq-q-disp" style="color:var(--amber)">'+q.toFixed(2)+'</div>'
      +'<input type="range" class="cs-slider" min="0" max="100" value="'+qPct+'">'
      +'<div style="display:flex;justify-content:space-between;font-size:9px;color:var(--text-muted);margin-top:2px">'
      +'<span>0.1</span><span>Narrow</span><span>8.0</span></div>';
    qDiv.querySelector('input').addEventListener('input', function(){ _csEQBand(idx,'q',this.value); });
    div.appendChild(qDiv);
  }

  el.innerHTML=''; el.appendChild(div);
}

function _csEQBand(idx, attr, sliderVal) {
  const ch = _csGetStrip(); if (!ch) return;
  ch.eq = ch.eq||{on:false,bands:[]};
  while (ch.eq.bands.length<=idx) ch.eq.bands.push({g:0,f:1000,q:0.7});
  const band = ch.eq.bands[idx];
  let raw;
  if (attr==='f') raw = 20*Math.pow(20000/20, sliderVal/100);
  else if (attr==='g') raw = -15+(sliderVal/100)*30;
  else raw = 0.1+(sliderVal/100)*(8-0.1);
  band[attr] = raw;
  _csOSC(`eq/${idx+1}${attr}`, raw);
  if (attr==='g') {
    const el=document.getElementById('cs-eq-g-disp');
    if(el){el.textContent=(raw>=0?'+':'')+raw.toFixed(1)+' dB';el.style.color=raw>0.5?'var(--green)':raw<-0.5?'var(--red)':'var(--text-dim)';}
  } else if (attr==='f') {
    const el=document.getElementById('cs-eq-f-disp');
    if(el) el.textContent=raw>=1000?(raw/1000).toFixed(2)+'k Hz':raw.toFixed(0)+' Hz';
  } else if (attr==='q') {
    const el=document.getElementById('cs-eq-q-disp');
    if(el) el.textContent=raw.toFixed(2);
  }
  const c=document.getElementById('cs-eq-main-graph');
  if(c){c.width=c.offsetWidth;_csDrawEQCurve(c,ch.eq.bands);}
  _csEQRenderBandTabs(ch.eq.bands);
}

// ═══════════════════════════════════════════════════════════════════════════
// DYNAMICS — transfer curve height 240, envelope height 210 (50% larger)
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderDynamics(el, ch) {
  const dyn    = ch.dyn||{on:false,thr:-20,ratio:'4.0',att:10,hld:20,rel:100,knee:0,gain:0};
  const thr    = typeof dyn.thr==='number'?dyn.thr:-20;
  const ratio  = parseFloat(dyn.ratio)||4;
  const att    = typeof dyn.att==='number'?dyn.att:10;
  const hld    = typeof dyn.hld==='number'?dyn.hld:20;
  const rel    = typeof dyn.rel==='number'?dyn.rel:100;
  const knee   = typeof dyn.knee==='number'?dyn.knee:0;
  const gain   = typeof dyn.gain==='number'?dyn.gain:0;
  const thrPct   = Math.round(((thr+60)/60)*100);
  const ratioPct = Math.round(Math.log(ratio/1.1)/Math.log(100/1.1)*100);
  const attPct   = Math.round((att/200)*100);
  const hldPct   = Math.round((hld/2000)*100);
  const relPct   = Math.round(Math.log(rel/4)/Math.log(3000/4)*100);
  const kneePct  = Math.round((knee/5)*100);

  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <!-- Header -->
    <div style="display:flex;align-items:center;gap:10px;">
      <button class="cs-toggle${dyn.on?' on':''}" style="padding:6px 24px;font-size:13px;"
        onclick="_csSendToggle('dyn/on',${!dyn.on})">COMP ${dyn.on?'ON':'OFF'}</button>
      <span style="font-size:12px;font-weight:700;color:var(--text-dim);letter-spacing:1px">WING COMPRESSOR</span>
    </div>
    <!-- Two-column: transfer curve + envelope -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <!-- Transfer curve — height 240 -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('TRANSFER CURVE')}
        <canvas id="cs-dyn-graph" class="cs-graph" height="240"></canvas>
        <div style="display:flex;justify-content:space-between;margin-top:3px;font-size:8px;color:var(--text-muted);">
          <span>-60 dB IN</span><span>-40</span><span>-20</span><span>0 dB</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
          ${_csParamBlock('THRESHOLD','cs-dyn-thr-val',thr.toFixed(1)+' dB',thrPct,
            "_csDynParam('thr',this.value,-60,0,'cs-dyn-thr-val',v=>v.toFixed(1)+' dB')")}
          ${_csParamBlock('RATIO','cs-dyn-ratio-val',ratio.toFixed(1)+':1',ratioPct,
            "_csDynParam('ratio',this.value,1.1,100,'cs-dyn-ratio-val',v=>v.toFixed(1)+':1')")}
          ${_csParamBlock('KNEE','cs-dyn-knee-val',String(knee),kneePct,
            "_csDynParam('knee',this.value,0,5,'cs-dyn-knee-val',v=>Math.round(v).toString())")}
          ${gain!==0?_csParamBlock('MAKE-UP','cs-dyn-gain-val',(gain>=0?'+':'')+gain.toFixed(1)+' dB',50,'',
            'var(--green)'):''}
        </div>
      </div>
      <!-- Envelope — height 210 -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('ENVELOPE')}
        <canvas id="cs-env-graph" class="cs-graph" height="210"></canvas>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:10px;">
          ${_csParamBlock('ATTACK','cs-dyn-att-val',att.toFixed(1)+' ms',attPct,
            "_csDynEnvParam('att',this.value,0,200,'cs-dyn-att-val',v=>v.toFixed(1)+' ms')","var(--blue)")}
          ${_csParamBlock('HOLD','cs-dyn-hld-val',hld.toFixed(0)+' ms',hldPct,
            "_csDynEnvParam('hld',this.value,0,2000,'cs-dyn-hld-val',v=>v.toFixed(0)+' ms')","var(--amber)")}
          ${_csParamBlock('RELEASE','cs-dyn-rel-val',rel.toFixed(0)+' ms',relPct,
            "_csDynEnvParam('rel',this.value,4,3000,'cs-dyn-rel-val',v=>v.toFixed(0)+' ms')","var(--cyan)")}
        </div>
      </div>
    </div>
  </div>`;

  requestAnimationFrame(() => {
    const dc = document.getElementById('cs-dyn-graph');
    const ec = document.getElementById('cs-env-graph');
    if (dc) { dc.width=dc.offsetWidth; _csDrawDynGraph(dc, dyn); }
    if (ec) { ec.width=ec.offsetWidth; _csDrawEnvelopeGraph(ec, dyn); }
  });
}

function _csDrawDynGraph(canvas, dyn) {
  const c = canvas; if (!c) return;
  const ctx=c.getContext('2d'), W=c.width, H=c.height;
  ctx.clearRect(0,0,W,H);
  const bg=getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim()||'#0e0f11';
  ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);

  // Grid
  ctx.strokeStyle='rgba(255,255,255,.05)'; ctx.lineWidth=1;
  for(let i=1;i<5;i++){ctx.beginPath();ctx.moveTo(0,i*H/5);ctx.lineTo(W,i*H/5);ctx.stroke();}
  for(let i=1;i<5;i++){ctx.beginPath();ctx.moveTo(i*W/5,0);ctx.lineTo(i*W/5,H);ctx.stroke();}

  // 1:1 unity line
  ctx.strokeStyle='rgba(255,255,255,.12)'; ctx.setLineDash([4,4]);
  ctx.beginPath(); ctx.moveTo(0,H); ctx.lineTo(W,0); ctx.stroke(); ctx.setLineDash([]);

  const thr   = dyn?.thr??-20;
  const ratio = parseFloat(dyn?.ratio)||4;
  const on    = dyn?.on;
  const tx    = W*(1+thr/60);  // x position of threshold on input axis
  const ty    = H*(1+thr/60);  // y position of threshold on output axis (1:1 below)

  // Threshold line
  ctx.strokeStyle='rgba(255,255,255,.2)'; ctx.setLineDash([3,3]);
  ctx.beginPath(); ctx.moveTo(tx,0); ctx.lineTo(tx,H); ctx.stroke(); ctx.setLineDash([]);

  const col = on?'#e8820a':'#3a3d45';

  // Transfer curve: below threshold 1:1, above threshold compressed
  // Input axis = left→right (0 dB at right, -60 dB at left)
  // Output axis = bottom→top
  // Below threshold: y = H - (x/W)*H  → 1:1 line
  // At threshold (tx,H-tx): slope changes to 1/ratio
  const outThr = H - ty; // output value at threshold = same as input (1:1 below)
  // Above threshold: output = outThr + (input-thr)/ratio
  const txOut = H - tx;  // output at threshold point
  const endOut= txOut - (W-tx)/ratio;  // output at max input (0 dB)

  ctx.strokeStyle=col; ctx.lineWidth=2.5;
  ctx.beginPath();
  ctx.moveTo(0,H);       // -60dB in → -60dB out
  ctx.lineTo(tx, H-tx);  // threshold (1:1 line)
  ctx.lineTo(W, endOut); // compressed above threshold
  ctx.stroke();

  ctx.fillStyle = on?'rgba(232,130,10,.1)':'rgba(58,61,69,.06)';
  ctx.beginPath();
  ctx.moveTo(0,H); ctx.lineTo(tx,H-tx); ctx.lineTo(W,endOut); ctx.lineTo(W,H); ctx.closePath();
  ctx.fill();

  // Knee dot
  ctx.beginPath(); ctx.arc(tx,H-tx,5,0,Math.PI*2);
  ctx.fillStyle=col; ctx.fill();

  // Y-axis output dB labels (left side)
  ctx.fillStyle='rgba(255,255,255,.3)'; ctx.font='bold 10px Barlow Condensed'; ctx.textAlign='left';
  [-10,-20,-30,-40,-50].forEach(db=>{
    const y=H*(1-(db+60)/60);
    if(y>8&&y<H-4) ctx.fillText(`${db}`,4,y+3);
  });
  // X-axis input dB labels (bottom) — these match where the threshold vertical line is drawn
  ctx.fillStyle='rgba(255,255,255,.3)'; ctx.font='9px Barlow Condensed'; ctx.textAlign='center';
  [-10,-20,-30,-40,-50].forEach(db=>{
    const x = W*(1+db/60);
    if(x>14&&x<W-4) ctx.fillText(`${db}`, x, H-3);
  });
  ctx.textAlign='right'; ctx.fillStyle='rgba(255,255,255,.2)'; ctx.font='9px Barlow Condensed';
  ctx.fillText('IN →',W-4,H-14);
  ctx.textAlign='left';
  ctx.fillText('↑ OUT',4,12);
}

function _csDrawEnvelopeGraph(canvas, dyn) {
  const c = canvas; if (!c) return;
  const ctx=c.getContext('2d'), W=c.width, H=c.height;
  ctx.clearRect(0,0,W,H);
  const bg=getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim()||'#0e0f11';
  ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);

  ctx.strokeStyle='rgba(255,255,255,.04)'; ctx.lineWidth=1;
  for(let i=1;i<5;i++){ctx.beginPath();ctx.moveTo(0,i*H/5);ctx.lineTo(W,i*H/5);ctx.stroke();}

  const att   = typeof dyn?.att==='number'?dyn.att:10;
  const hld   = typeof dyn?.hld==='number'?dyn.hld:20;
  const rel   = typeof dyn?.rel==='number'?dyn.rel:100;
  const total = att+hld+rel;
  const usableW = W-24;
  const aW  = (att/total)*usableW;
  const hW  = (hld/total)*usableW;
  const rW  = (rel/total)*usableW;
  const top = H*0.12;
  const bot = H*0.88;
  const x0=12, x1=x0+aW, x2=x1+hW, x3=x2+rW;

  // Fill
  const grad=ctx.createLinearGradient(0,top,0,bot);
  grad.addColorStop(0,'rgba(61,220,132,.3)'); grad.addColorStop(1,'rgba(61,220,132,.06)');
  ctx.fillStyle=grad;
  ctx.beginPath(); ctx.moveTo(x0,bot); ctx.lineTo(x1,top); ctx.lineTo(x2,top); ctx.lineTo(x3,bot); ctx.closePath(); ctx.fill();

  // Outline
  ctx.strokeStyle='#3ddc84'; ctx.lineWidth=2.5;
  ctx.beginPath(); ctx.moveTo(x0,bot); ctx.lineTo(x1,top); ctx.lineTo(x2,top); ctx.lineTo(x3,bot); ctx.stroke();

  // Control points
  [[x0,bot],[x1,top],[x2,top],[x3,bot]].forEach(([x,y])=>{
    ctx.beginPath(); ctx.arc(x,y,6,0,Math.PI*2);
    ctx.fillStyle=bg; ctx.fill();
    ctx.strokeStyle='#3ddc84'; ctx.lineWidth=2.5; ctx.stroke();
  });

  // Segment separators
  ctx.strokeStyle='rgba(255,255,255,.12)'; ctx.lineWidth=1; ctx.setLineDash([2,3]);
  [x1,x2].forEach(x=>{ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();});
  ctx.setLineDash([]);

  // Labels
  ctx.fillStyle='rgba(255,255,255,.45)'; ctx.font='bold 10px Barlow Condensed'; ctx.textAlign='center';
  ctx.fillText('ATK', x0+aW/2, H-5);
  ctx.fillText('HLD', x1+hW/2, H-5);
  ctx.fillText('REL', x2+rW/2, H-5);

  // Value labels
  ctx.fillStyle='rgba(255,255,255,.3)'; ctx.font='9px Barlow Condensed';
  ctx.fillText(att.toFixed(0)+'ms', x0+aW/2, top-4);
  ctx.fillText(hld.toFixed(0)+'ms', x1+hW/2, top-4);
  ctx.fillText(rel.toFixed(0)+'ms', x2+rW/2, top-4);
}

function _csDynParam(key, sliderVal, min, max, labelId, fmt) {
  const raw = min+(sliderVal/100)*(max-min);
  const ch  = _csGetStrip(); if (!ch) return;
  ch.dyn    = ch.dyn||{};
  ch.dyn[key] = raw;
  const label = document.getElementById(labelId);
  if (label) label.textContent = fmt(raw);
  _csOSC(`dyn/${key}`, raw);
  const dc=document.getElementById('cs-dyn-graph');
  if(dc){dc.width=dc.offsetWidth;_csDrawDynGraph(dc,ch.dyn);}
}
function _csDynEnvParam(key, sliderVal, min, max, labelId, fmt) {
  let raw;
  if (key==='rel') raw=4*Math.pow(3000/4,sliderVal/100);
  else raw=min+(sliderVal/100)*(max-min);
  const ch=_csGetStrip(); if(!ch) return;
  ch.dyn=ch.dyn||{};
  ch.dyn[key]=raw;
  const label=document.getElementById(labelId);
  if(label) label.textContent=fmt(raw);
  _csOSC(`dyn/${key}`,raw);
  const ec=document.getElementById('cs-env-graph');
  if(ec){ec.width=ec.offsetWidth;_csDrawEnvelopeGraph(ec,ch.dyn);}
}

// ═══════════════════════════════════════════════════════════════════════════
// INSERT
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderInsert(el, ch, num) {
  const ins = ch[`ins${num}`]||{on:false,type:'NONE'};
  el.innerHTML = `<div style="padding:18px;display:flex;flex-direction:column;gap:12px;">
    <div style="display:flex;align-items:center;gap:12px;">
      <button class="cs-toggle${ins.on?' on':''}" style="padding:6px 24px;font-size:13px;"
        onclick="_csToggleInsert(${num})">${ins.on?'ON':'OFF'}</button>
      <span style="font-size:13px;font-weight:700;color:var(--text-dim)">FX PROCESSOR — INSERT ${num}</span>
    </div>
    <div style="background:var(--bg-surface);border:1px solid var(--border);border-radius:4px;padding:14px 18px;
      display:flex;align-items:center;gap:14px;">
      <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);min-width:70px;">FX TYPE</div>
      <div style="font-size:15px;font-weight:700;color:var(--text-primary)">${ins.type||'NONE'}</div>
    </div>
    <div style="font-size:12px;color:var(--text-muted)">
      FX processor assignment is managed from the Wing console directly.<br>
      Enable / disable the insert point here.
    </div>
  </div>`;
}
function _csToggleInsert(num) {
  const ch=_csGetStrip(); if(!ch) return;
  const key=`ins${num}`;
  ch[key]=ch[key]||{on:false,type:'NONE'};
  ch[key].on=!ch[key].on;
  _csShowSection(`insert${num}`); _csRenderNavRail();
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN SENDS — pan scope height 210 (50% larger than 140)
// ═══════════════════════════════════════════════════════════════════════════
function _csRenderMainSends(el, ch) {
  const mains = state.mains || [];
  el.innerHTML = `<div style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;">
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;">
      <!-- Main faders -->
      <div style="background:var(--bg-deep);border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('MAIN SENDS')}
        <div style="display:flex;gap:12px;align-items:flex-end;">
          ${mains.slice(0,4).map((m,i) => {
            const n=i+1, send=ch.mainSends?.[n]||{on:true,lvl:0.75};
            const lvlPct=Math.round((send.lvl||0.75)*100), db=faderToDb(send.lvl||0.75);
            return `<div style="display:flex;flex-direction:column;align-items:center;gap:5px;width:56px;">
              <div style="font-size:9px;font-weight:700;color:var(--text-muted)">M${n}</div>
              <div id="cs-msend-val-${n}" style="font-size:10px;color:var(--cyan);font-family:monospace;
                width:52px;text-align:center;overflow:hidden;background:var(--bg-raised);
                border:1px solid var(--border);border-radius:2px;padding:2px 0;">${db}</div>
              <div style="height:140px;display:flex;justify-content:center;width:100%;">
                <input type="range" min="0" max="100" value="${lvlPct}"
                  style="writing-mode:vertical-lr;direction:rtl;width:8px;height:140px;
                  cursor:pointer;background:var(--fader-track);border-radius:4px;outline:none;"
                  oninput="_csMainSend(${n},this.value)">
              </div>
              <button class="cs-bus-on${send.on?' active':''}" id="cs-msend-on-${n}"
                style="width:52px;" onclick="_csMainSendOn(${n})">${send.on?'ON':'OFF'}</button>
              <div style="font-size:9px;color:var(--text-muted);text-align:center;
                overflow:hidden;text-overflow:ellipsis;white-space:nowrap;width:52px;">
                ${m.name ?? ('MAIN '+n)}</div>
            </div>`;
          }).join('')}
        </div>
      </div>
      <!-- Pan scope — height 210 -->
      <div style="flex:1;min-width:220px;max-width:340px;background:var(--bg-deep);
        border:1px solid var(--border);border-radius:4px;padding:12px;">
        ${_csTileLabel('STEREO PAN')}
        <canvas id="cs-pan-canvas" class="cs-graph" height="210"
          style="display:block;width:100%;"></canvas>
        <div style="margin-top:8px;">
          <div style="font-size:9px;font-weight:700;letter-spacing:.8px;color:var(--text-muted);
            text-transform:uppercase;margin-bottom:4px;">PAN —
            <span id="cs-msend-pan-val" style="color:var(--cyan)">
              ${ch.pan===0?'CENTER':((ch.pan>0?'R ':'L ')+Math.abs(Math.round((ch.pan||0)*100)))}</span></div>
          <input type="range" class="cs-slider" min="0" max="100"
            value="${Math.round(((ch.pan||0)+1)*50)}"
            oninput="_csMainPan(this.value)">
        </div>
      </div>
    </div>
  </div>`;
  requestAnimationFrame(() => _csDrawPanScope(ch.pan||0));
}

function _csMainPan(sliderVal) {
  const pan=(sliderVal/50)-1;
  const ch=_csGetStrip(); if(!ch) return;
  ch.pan=pan;
  const label=document.getElementById('cs-msend-pan-val');
  if(label) label.textContent=pan===0?'CENTER':((pan>0?'R ':'L ')+Math.abs(Math.round(pan*100)));
  sendPan(_csStripType,_csId,pan);
  _csDrawPanScope(pan);
}

function _csDrawPanScope(pan) {
  const c=document.getElementById('cs-pan-canvas'); if(!c) return;
  c.width=c.offsetWidth||300; c.height=c.offsetHeight||210;
  const ctx=c.getContext('2d'), W=c.width, H=c.height;
  ctx.clearRect(0,0,W,H);
  const bg=getComputedStyle(document.documentElement).getPropertyValue('--bg-deep').trim()||'#0e0f11';
  ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);

  // Stereo field visualisation: a rounded arc/semicircle showing L/R balance
  const cx=W/2, cy=H*0.55, r=Math.min(cx,cy)*0.75;

  // Background semicircle
  ctx.beginPath(); ctx.arc(cx,cy,r,-Math.PI,0);
  ctx.strokeStyle='rgba(255,255,255,.08)'; ctx.lineWidth=20; ctx.stroke();

  // Filled arc from centre to pan position
  const startAngle = -Math.PI;
  const endAngle   = -Math.PI + Math.PI*(pan+1); // pan -1=left, 0=centre, +1=right
  const midAngle   = -Math.PI/2; // top = centre
  ctx.beginPath(); ctx.arc(cx,cy,r,startAngle,endAngle);
  ctx.strokeStyle='#4a9eff'; ctx.lineWidth=20; ctx.stroke();

  // Centre tick
  ctx.strokeStyle='rgba(255,255,255,.3)'; ctx.lineWidth=2;
  ctx.beginPath(); ctx.moveTo(cx,cy-r-10); ctx.lineTo(cx,cy-r+10); ctx.stroke();

  // Pan puck
  const puckAngle = -Math.PI + Math.PI*(pan+1);
  const puckX=cx+Math.cos(puckAngle)*r, puckY=cy+Math.sin(puckAngle)*r;
  ctx.beginPath(); ctx.arc(puckX,puckY,10,0,Math.PI*2);
  ctx.fillStyle='#4a9eff'; ctx.fill();
  ctx.strokeStyle=bg; ctx.lineWidth=2.5; ctx.stroke();

  // L / R / C labels
  ctx.fillStyle='rgba(255,255,255,.55)'; ctx.font='bold 13px Barlow Condensed'; ctx.textAlign='center';
  ctx.fillText('L',cx-r-16,cy+5);
  ctx.fillText('R',cx+r+16,cy+5);
  ctx.fillText('C',cx,cy-r-18);

  // Pan value
  const panLabel=pan===0?'CENTER':((pan>0?'R':'L')+Math.abs(Math.round(pan*100)));
  ctx.fillStyle='rgba(255,255,255,.7)'; ctx.font='bold 11px Barlow Condensed';
  ctx.fillText(panLabel, cx, cy+r*0.45);
}

function _csMainSend(mainNum, sliderVal) {
  const lvl=sliderVal/100, ch=_csGetStrip(); if(!ch) return;
  ch.mainSends=ch.mainSends||{};
  ch.mainSends[mainNum]=ch.mainSends[mainNum]||{on:true};
  ch.mainSends[mainNum].lvl=lvl;
  const label=document.getElementById(`cs-msend-val-${mainNum}`);
  if(label) label.textContent=faderToDb(lvl);
  _csOSC(`send/${mainNum}/lvl`,lvl);
}
function _csMainSendOn(mainNum) {
  const ch=_csGetStrip(); if(!ch) return;
  ch.mainSends=ch.mainSends||{};
  ch.mainSends[mainNum]=ch.mainSends[mainNum]||{on:true,lvl:0.75};
  ch.mainSends[mainNum].on=!ch.mainSends[mainNum].on;
  const btn=document.getElementById(`cs-msend-on-${mainNum}`);
  if(btn){btn.textContent=ch.mainSends[mainNum].on?'ON':'OFF';btn.classList.toggle('active',ch.mainSends[mainNum].on);}
  _csOSC(`send/${mainNum}/on`,ch.mainSends[mainNum].on?1:0);
}

// ═══════════════════════════════════════════════════════════════════════════
// BUS SENDS — vertical strips (unchanged layout, consistent styling)
// ═══════════════════════════════════════════════════════════════════════════
const _CS_BUS_TAP_POINT_LABELS = {
  1: 'INPUT',
  2: 'FILTER->GATE',
  3: 'GATE->EQ',
  4: 'EQ->DYN',
  5: 'DYN->INS1',
  6: 'INS1->FADER',
  7: 'FADER->INS2',
  8: 'INS2->WIDTH',
};

function _csTapPointFromValue(rawTap) {
  if (Number.isInteger(rawTap)) return Math.max(1, Math.min(8, rawTap));
  if (rawTap === 'pre') return 6;
  if (rawTap === 'post') return 7;
  return 5;
}

function _csRenderBusSends(el, ch) {
  const sends = ch.sends || {};
  const fader = Math.max(0, Math.min(1, ch.fader ?? 0.75));
  const faderPct = Math.round(fader * 100);
  const faderDb = faderToDb(fader);

  el.innerHTML=`<div style="padding:10px 18px 6px;border-bottom:1px solid var(--border);
    display:flex;align-items:center;justify-content:space-between;gap:12px;">
    <span style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted)">BUS SENDS — 16 BUSES</span>
    <span style="font-size:10px;color:var(--text-dim)">Tap default: 5 (DYN->INS1)</span>
  </div>
  <div style="padding:10px 18px 8px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:8px;">
    <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">SIGNAL FLOW (TAP POINTS)</div>
    <div class="cs-tap-flow">
      ${Array.from({ length: 8 }, (_, i) => {
        const n = i + 1;
        return `<span class="cs-tap-chip">${n}: ${_CS_BUS_TAP_POINT_LABELS[n]}</span>`;
      }).join('')}
    </div>
    <div>
      <div style="display:flex;justify-content:space-between;font-size:9px;color:var(--text-muted);margin-bottom:4px;">
        <span>FADER IN FLOW</span><span>${faderDb}</span>
      </div>
      <div class="cs-flow-fader-track"><div class="cs-flow-fader-fill" style="width:${faderPct}%;"></div></div>
    </div>
  </div>
  <div style="display:flex;gap:2px;padding:12px 18px;overflow-x:auto;align-items:flex-end;min-height:320px;">
    ${Array.from({length:16},(_,i)=>{
      const n=String(i+1), s=sends[n]||{on:false,lvl:0,tap:5,panLink:false};
      const lvlPct=Math.round((s.lvl||0)*100), db=faderToDb(s.lvl||0);
      const busName=(state.buses?.[i]?.name ?? ('BUS '+(i+1)));
      const tap = _csTapPointFromValue(s.tap);
      const panLnk=s.panLink||false;
      return `<div style="display:flex;flex-direction:column;align-items:center;gap:3px;
        width:60px;min-width:60px;background:var(--bg-panel);
        border:1px solid var(--border);border-radius:3px;padding:5px 3px 6px;flex-shrink:0;">
        <div style="font-size:8px;font-weight:700;color:var(--cyan);letter-spacing:.5px;
          overflow:hidden;white-space:nowrap;text-overflow:ellipsis;width:100%;text-align:center;"
          title="${busName}">${busName}</div>
        <div onclick="_csBusTap('${n}')"
          style="font-size:8px;font-weight:700;padding:2px 0;width:100%;text-align:center;
          border-radius:2px;cursor:pointer;border:1px solid var(--border);
          background:rgba(74,158,255,.15);color:var(--blue)">
          TAP ${tap}</div>
        <div style="font-size:7px;color:var(--text-muted);width:100%;text-align:center;line-height:1.1;">${_CS_BUS_TAP_POINT_LABELS[tap]}</div>
        <div id="cs-bus-val-${n}"
          style="font-size:9px;font-family:monospace;color:var(--cyan);
          width:54px;text-align:center;background:var(--bg-deep);
          border:1px solid var(--border);border-radius:2px;padding:1px 0;
          overflow:hidden;white-space:nowrap;">${db}</div>
        <div style="height:120px;display:flex;align-items:center;justify-content:center;width:100%;margin:2px 0;">
          <input type="range" min="0" max="100" value="${lvlPct}"
            style="writing-mode:vertical-lr;direction:rtl;width:8px;height:120px;
            cursor:pointer;background:var(--fader-track);border-radius:4px;outline:none;"
            oninput="_csBusSend('${n}',this.value)">
        </div>
        <div class="cs-bus-on${s.on?' active':''}" id="cs-bus-on-${n}"
          style="width:54px;text-align:center;" onclick="_csBusOn('${n}')">${s.on?'ON':'OFF'}</div>
        <div onclick="_csBusPanLink('${n}')"
          style="font-size:8px;font-weight:700;padding:2px 0;width:100%;text-align:center;
          border-radius:2px;cursor:pointer;border:1px solid var(--border);margin-top:2px;
          background:${panLnk?'rgba(61,220,132,.15)':'var(--bg-raised)'};
          color:${panLnk?'var(--green)':'var(--text-muted)'}">
          PAN LNK</div>
      </div>`;
    }).join('')}
  </div>`;
}
function _csBusTap(busNum) {
  const ch=_csGetStrip(); if(!ch) return;
  ch.sends=ch.sends||{};
  ch.sends[busNum]=ch.sends[busNum]||{on:false,lvl:0,tap:5,panLink:false};
  const current = _csTapPointFromValue(ch.sends[busNum].tap);
  const next = current >= 8 ? 1 : current + 1;
  ch.sends[busNum].tap = next;
  _csOSC(`send/${busNum}/tap`, next);
  _csShowSection('bussends');
}
function _csBusPanLink(busNum) {
  const ch=_csGetStrip(); if(!ch) return;
  ch.sends=ch.sends||{};
  ch.sends[busNum]=ch.sends[busNum]||{on:false,lvl:0,tap:5,panLink:false};
  ch.sends[busNum].panLink=!ch.sends[busNum].panLink;
  _csShowSection('bussends');
}
function _csBusSend(busNum, sliderVal) {
  const lvl=sliderVal/100, ch=_csGetStrip(); if(!ch) return;
  ch.sends=ch.sends||{};
  ch.sends[busNum]=ch.sends[busNum]||{on:false,tap:5,panLink:false};
  ch.sends[busNum].lvl=lvl;
  const label=document.getElementById(`cs-bus-val-${busNum}`);
  if(label) label.textContent=faderToDb(lvl);
  _csOSC(`send/${busNum}/lvl`,lvl);
}
function _csBusOn(busNum) {
  const ch=_csGetStrip(); if(!ch) return;
  ch.sends=ch.sends||{};
  ch.sends[busNum]=ch.sends[busNum]||{on:false,lvl:0,tap:5,panLink:false};
  ch.sends[busNum].on=!ch.sends[busNum].on;
  const btn=document.getElementById(`cs-bus-on-${busNum}`);
  if(btn){btn.textContent=ch.sends[busNum].on?'ON':'OFF';btn.classList.toggle('active',ch.sends[busNum].on);}
  _csOSC(`send/${busNum}/on`,ch.sends[busNum].on?1:0);
}
