// CtrlBridge — Effects View & FX Browser
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ── FX RACK STATE ─────────────────────────────────────────────────────────────
// Tracks what the Wing has reported (or user has provisionally set) for each slot.
// Keys: 1-16. Value: { fxId, on, label, routes:[{type:'ch'|'bus', index:number}] }
const _fxRackState = {};
for (let i = 1; i <= 16; i++) {
  _fxRackState[i] = { fxId: null, on: false, label: null, modelRaw: null, routes: [] };
}

const _FX_MODEL_RAW_TO_ID = {
  'HALL': 'hall-reverb',
  'ROOM': 'room-reverb',
  'CHAMBER': 'chamber-reverb',
  'PLATE': 'plate-reverb',
  'CONCERT': 'concert-reverb',
  'AMBI': 'ambience',
  'VSS3': 'vss3-reverb',
  'V ROOM': 'vintage-room',
  'V REV': 'vintage-reverb',
  'V PLATE': 'vintage-plate',
  'BPLATE': 'blue-plate',
  'GATED': 'gated-reverb',
  'REVERSE': 'reverse-reverb',
  'DEL REV': 'delay-reverb',
  'SHIMMER': 'shimmer-reverb',
  'SPRING': 'spring-reverb',
  'DIMCRS': 'dimension-crs',
  'CHORUS': 'stereo-chorus',
  'FLANGER': 'stereo-flanger',
  'ST DL': 'stereo-delay',
  'TAP DL': 'ultratap-delay',
  'TAPE DL': 'tape-delay',
  'OILCAN': 'oilcan-delay',
  'BBD DL': 'bbd-delay',
  'PITCH': 'stereo-pitch',
  'D PITCH': 'dual-pitch',
  'GEQ': 'graphic-eq',
  'PIA': 'pia-560-geq',
  'DOUBLE': 'double-vocal',
  'PCORR': 'pitch-fix',
  'LIMITER': 'precision-limiter',
  'DE S2': '2-band-deesser',
  'ENHANCE': 'ultra-enhancer',
  'EXCITER': 'exciter',
  'P BASS': 'psycho-bass',
  'BODY': 'bodyrez',
  'SUB': 'sub-octaver',
  'SUB M': 'sub-monster',
  'V IMG': 'velvet-imager',
  'ROTARY': 'rotary-speaker',
  'PHASER': 'phaser',
  'PANNER': 'tremolo-panner',
  'TAPE': 'tape-machine',
  'MOOD': 'mood-filter',
  'RACKAMP': 'rack-amp',
  'UKROCK': 'uk-rock-amp',
  'ANGEL': 'angel-amp',
  'JAZZC': 'jazz-clean-amp',
  'DELUXE': 'deluxe-amp',
  'SOUL': 'soul-analogue',
  'SOUL ANALOGUE': 'soul-analogue',
  'SOUL ANALOG': 'soul-analogue',
  'SSL CHANNEL STRIP': 'soul-analogue',
  'E88': 'even-88-formant',
  'E84': 'even-84',
  'F110': 'fortissimo-110',
  'PULSAR': 'pulsar',
  'MACH4': 'mach-eq4',
  'C5 CMB': 'combinator',
  'SPKMAN': 'speaker-manager',
  'DEQ3': 'triple-deq',
  'EVEN': 'even-strip',
  'EVEN CHANNEL STRIP': 'even-strip',
  'SOUL CHANNEL STRIP': 'soul-strip',
  'VINTAGE': 'vintage-strip',
  'VINTAGE CHANNEL STRIP': 'vintage-strip',
  'BUS': 'bus-strip',
  'BUS CHANNEL STRIP': 'bus-strip',
  'MASTER': 'master-strip',
  'MASTER CHANNEL STRIP': 'master-strip',
};

let _fxBrowserSelectedSlot = null;   // which slot is currently being assigned to
let _fxBrowserActiveFilter = 'all';  // 'all' | category key
const _fxRouteModalState = { slot: null };

function _fxEnsurePulseStyle() {
  if (document.getElementById('fxSlotPulseStyle')) return;
  const style = document.createElement('style');
  style.id = 'fxSlotPulseStyle';
  style.textContent = `
    @keyframes fxSlotPulse {
      0% { box-shadow: 0 0 0 1px rgba(232,130,10,.75), 0 0 0 0 rgba(232,130,10,.22); }
      50% { box-shadow: 0 0 0 1px rgba(232,130,10,.95), 0 0 0 8px rgba(232,130,10,0); }
      100% { box-shadow: 0 0 0 1px rgba(232,130,10,.75), 0 0 0 0 rgba(232,130,10,.22); }
    }
  `;
  document.head.appendChild(style);
}

function _fxIsPickerOpen() {
  const modal = document.getElementById('fxPickerModal');
  return !!(modal && modal.style.display !== 'none');
}

function _fxSendWs(payload) {
  if (!state?.ws || state.ws.readyState !== 1) return false;
  try {
    state.ws.send(JSON.stringify({ strip: 'fx', ...payload }));
    return true;
  } catch (_) {
    return false;
  }
}

// ── MAIN VIEW BUILDER ──────────────────────────────────────────────────────────
function _buildEffectsView() {
  return `
<div id="fxView" style="display:flex;flex-direction:column;height:100%;overflow:hidden;">

  <!-- ── Header ──────────────────────────────────────────────────── -->
  <div style="padding:14px var(--view-panel-pad) 10px;flex-shrink:0;border-bottom:1px solid var(--border);">
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;">
      <div style="font-size:13px;font-weight:700;letter-spacing:2px;color:var(--text-dim);">
        EFFECTS — FX PROCESSORS
      </div>
      <div style="font-size:11px;color:var(--text-muted);">
        16 stereo FX buses · Slots 1–8 accept Premium or Standard · Slots 9–16 Standard only
      </div>
    </div>
  </div>

  <!-- ── FX Rack (16 slots) ──────────────────────────────────────── -->
  <div style="padding:12px var(--view-panel-pad) 10px;flex-shrink:0;border-bottom:1px solid var(--border);">
    <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:8px;">FX RACK</div>
    <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;" id="fxRackGrid">
      ${Array.from({length:16},(_,i)=>i+1).map(n => _buildFxSlotHTML(n)).join('')}
    </div>
  </div>

  <!-- ── Category filter tabs ────────────────────────────────────── -->
  <div style="padding:8px var(--view-panel-pad) 10px;flex-shrink:0;">
    <div style="font-size:10px;color:var(--text-muted);letter-spacing:.6px;line-height:1.4;">
      Select an FX processor slot to open the FX browser and assign an effect.
    </div>
  </div>

  <!-- ── Placeholder area (rack is primary, catalog opens in modal) ───────── -->
  <div style="flex:1;overflow:auto;padding:0 var(--view-panel-pad) 12px;">
    <div style="border:1px dashed var(--border);border-radius:4px;padding:16px;color:var(--text-muted);font-size:11px;">
      FX catalog is shown in the assignment modal after selecting a processor slot.
    </div>
  </div>

</div>

<div id="fxPickerModal" onclick="fxPickerBackdropClick(event)" style="display:none;position:fixed;inset:0;z-index:650;
  background:rgba(0,0,0,.55);align-items:center;justify-content:center;padding:20px;">
  <div style="width:75vw;height:75vh;max-width:1400px;max-height:900px;min-width:880px;min-height:520px;
    background:var(--bg-panel);border:1px solid var(--border-hi);border-radius:6px;
    box-shadow:0 10px 40px rgba(0,0,0,.55);display:flex;flex-direction:column;overflow:hidden;">
    <div style="padding:12px 14px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:10px;">
      <div>
        <div style="font-size:12px;font-weight:700;color:var(--text-primary);letter-spacing:1px;">
          ASSIGN FX TO SLOT <span id="fxPickerSlotLabel" style="color:var(--orange);"></span>
        </div>
        <div id="fxPickerSlotNote" style="font-size:10px;color:var(--text-muted);margin-top:2px;"></div>
      </div>
      <button onclick="fxPickerClose()" style="border:1px solid var(--border);background:var(--bg-raised);color:var(--text-dim);
        border-radius:3px;padding:4px 10px;font-size:10px;cursor:pointer;">CANCEL</button>
    </div>

    <div style="padding:10px 14px 0;flex-shrink:0;display:flex;gap:6px;flex-wrap:wrap;">
      ${['all',...FX_CATEGORIES.map(c=>c.key)].map(key => {
        const cat = FX_CATEGORIES.find(c=>c.key===key);
        const label = cat ? cat.label : 'ALL';
        return `<button
          class="fx-picker-tab${key==='all'?' active':''}"
          data-cat="${key}"
          onclick="fxSetFilter('${key}')"
          style="padding:5px 14px;border-radius:3px;border:1px solid var(--border);
            background:${key==='all'?'var(--orange)':'var(--bg-raised)'};
            color:${key==='all'?'#000':'var(--text-dim)'};
            font-size:10px;font-weight:700;letter-spacing:.8px;cursor:pointer;transition:all .1s;">
          ${label.toUpperCase()}
        </button>`;
      }).join('')}
    </div>

    <div style="flex:1;overflow-y:auto;padding:12px 14px 14px;" id="fxPickerCatalogArea">
      ${_buildFxCatalogHTML('all')}
    </div>
  </div>
</div>

<div id="fxRouteModal" style="display:none;position:fixed;inset:0;z-index:700;
  background:rgba(0,0,0,.55);align-items:center;justify-content:center;padding:20px;">
  <div style="width:min(560px,100%);background:var(--bg-panel);border:1px solid var(--border-hi);
    border-radius:6px;box-shadow:0 10px 40px rgba(0,0,0,.55);padding:14px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
      <div style="font-size:12px;font-weight:700;letter-spacing:1px;color:var(--text-primary);">
        ROUTE FX SLOT <span id="fxRouteModalSlot" style="color:var(--orange);"></span>
      </div>
      <button onclick="fxRouteModalClose()" style="border:1px solid var(--border);background:var(--bg-raised);color:var(--text-muted);
        border-radius:3px;padding:3px 8px;font-size:10px;cursor:pointer;">CLOSE</button>
    </div>

    <div id="fxRouteModalFxName" style="font-size:11px;color:var(--text-dim);margin-bottom:10px;"></div>

    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;align-items:end;">
      <label style="display:flex;flex-direction:column;gap:4px;">
        <span style="font-size:10px;color:var(--text-muted);letter-spacing:.6px;">TARGET TYPE</span>
        <select id="fxRouteTargetType" onchange="fxRouteModalTypeChanged()"
          style="height:30px;background:var(--bg-raised);border:1px solid var(--border);color:var(--text-primary);padding:0 8px;">
          <option value="">No assignment yet</option>
          <option value="ch">Channel</option>
          <option value="bus">Bus</option>
        </select>
      </label>
      <label style="display:flex;flex-direction:column;gap:4px;">
        <span style="font-size:10px;color:var(--text-muted);letter-spacing:.6px;">TARGET NUMBER</span>
        <select id="fxRouteTargetIndex"
          style="height:30px;background:var(--bg-raised);border:1px solid var(--border);color:var(--text-primary);padding:0 8px;" disabled></select>
      </label>
      <label style="display:flex;flex-direction:column;gap:4px;">
        <span style="font-size:10px;color:var(--text-muted);letter-spacing:.6px;">INSERT POSITION</span>
        <select id="fxRouteInsertSlot"
          style="height:30px;background:var(--bg-raised);border:1px solid var(--border);color:var(--text-primary);padding:0 8px;">
          <option value="1">Pre Insert</option>
          <option value="2">Post Insert</option>
        </select>
      </label>
    </div>

    <div id="fxRouteCurrentList" style="margin-top:12px;padding:8px;border:1px solid var(--border);background:var(--bg-raised);
      border-radius:4px;min-height:52px;"></div>

    <div style="display:flex;justify-content:flex-end;gap:7px;margin-top:12px;">
      <button onclick="fxRouteModalClose()" style="border:1px solid var(--border);background:var(--bg-raised);color:var(--text-dim);
        border-radius:3px;padding:6px 10px;font-size:10px;cursor:pointer;">SKIP FOR NOW</button>
      <button onclick="fxRouteModalAddRoute()" style="border:1px solid var(--orange);background:var(--orange);color:#000;
        border-radius:3px;padding:6px 10px;font-size:10px;font-weight:700;cursor:pointer;">ADD ASSIGNMENT</button>
    </div>
  </div>
</div>`;
}

// ── SLOT HTML ──────────────────────────────────────────────────────────────────
function _buildFxSlotHTML(n) {
  const slot = _fxRackState[n];
  const isPremiumCapable = n <= 8;
  const fx = slot.fxId ? FX_BY_ID[slot.fxId] : null;
  const modelRawNorm = String(slot.modelRaw || '').trim().toUpperCase();
  const cat = fx ? FX_CATEGORIES.find(c=>c.key===fx.category) : null;
  const catColor = cat ? cat.color : 'var(--text-muted)';
  const isSelected = _fxBrowserSelectedSlot === n;
  const isPickerActiveSlot = isSelected && _fxIsPickerOpen();
  const routes = Array.isArray(slot.routes) ? slot.routes : [];
  const hasRoutes = routes.length > 0;
  const routesEnabled = hasRoutes ? routes.some(r => r.enabled !== false) : false;
  const hasAssignedFx = !!(fx || (modelRawNorm && !['NONE', 'EXT'].includes(modelRawNorm)));
    const isDoubleAssigned = hasAssignedFx && hasRoutes;
  const slotToggleOn = hasRoutes ? routesEnabled : slot.on;
  const hasFxContent = hasAssignedFx || hasRoutes;
  const fxThumb = fx && fx.img
    ? `<div style="width:100%;height:64px;border:1px solid var(--border);border-radius:2px;overflow:hidden;background:var(--bg-raised);">
         <img src="${fx.img}" alt="${fx.name}" loading="lazy"
           onerror="this.parentElement.style.display='none'"
           style="display:block;width:100%;height:100%;object-fit:cover;object-position:center;">
       </div>`
    : '';
  const fxNameDisplay = fx ? fx.name : (slot.label || slot.modelRaw || 'Unknown FX');
  const fxSubDisplay = fx ? (fx.model || cat?.label || '') : (slot.modelRaw || 'External / Unmapped');
  const routeSummary = routes.length ? routes.map(_fxRouteLabel).join(' · ') : 'Not assigned to channel/bus';
  const routeBadges = routes.slice(0, 2).map(r => {
    const type = r.type || r.target_type;
    const index = Number(r.index ?? r.target);
    const ins = Number(r.insert_slot || 1) === 2 ? 'POST' : 'PRE';
    const prefix = type === 'bus' ? 'BUS' : (type === 'aux' ? 'AUX' : 'CH');
    return `<span style="font-size:12px;padding:1px 4px;border-radius:2px;border:1px solid #3ddc8455;background:#3ddc8422;color:#3ddc84;">${prefix} ${index} (${ins})</span>`;
  }).join('');
  const routeBadgeOverflow = routes.length > 2
    ? `<span style="font-size:12px;color:var(--text-muted);">+${routes.length - 2}</span>`
    : '';
  const routeTone = routes.length ? '#3ddc84' : (hasFxContent ? 'var(--text-muted)' : '#f5a623');

  return `<div id="fxSlot${n}"
    onclick="fxSelectSlot(${n})"
    title="${isPremiumCapable ? 'Slot '+n+' — Premium or Standard' : 'Slot '+n+' — Standard only'}"
    style="background:var(--bg-panel);border:1px solid ${isSelected?'var(--orange)':'var(--border)'};
      border-radius:3px;padding:9px 10px;cursor:pointer;transition:border-color .1s;
      min-height:194px;display:flex;flex-direction:column;gap:4px;
      ${isSelected?'box-shadow:0 0 0 1px var(--orange);':''}
      ${isPickerActiveSlot?'animation:fxSlotPulse 1.25s ease-in-out infinite;':''}"
    onmouseover="if(${!isSelected}){this.style.borderColor='var(--border-hi)'}"
    onmouseout="if(${!isSelected}){this.style.borderColor='var(--border)'}">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:2px;">
      <span style="font-size:13px;font-weight:700;color:var(--text-muted);letter-spacing:.5px;">FX ${n}</span>
      ${isPremiumCapable
        ? '<span style="font-size:11px;padding:1px 4px;background:rgba(232,130,10,.13);border:1px solid rgba(232,130,10,.3);border-radius:1px;color:#e8820a;letter-spacing:.3px;">PRE</span>'
        : '<span style="font-size:11px;padding:1px 4px;background:rgba(74,158,255,.1);border:1px solid rgba(74,158,255,.25);border-radius:1px;color:#4a9eff;letter-spacing:.3px;">STD</span>'}
    </div>
    ${hasFxContent
      ? `${fxThumb}
         <div style="font-size:16px;font-weight:700;color:var(--text-primary);line-height:1.2;
           overflow:hidden;white-space:nowrap;text-overflow:ellipsis;"
           title="${fxNameDisplay}">${fxNameDisplay}</div>
         <div style="font-size:14px;color:${catColor};letter-spacing:.3px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">${fxSubDisplay}</div>
         <div style="font-size:13px;color:${routeTone};line-height:1.2;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;"
           title="${routeSummary}">${routeSummary}</div>
         <div style="display:flex;align-items:center;gap:4px;min-height:16px;overflow:hidden;">${routeBadges}${routeBadgeOverflow}</div>
         <div style="margin-top:auto;padding-top:5px;border-top:1px dashed var(--border);display:flex;align-items:center;justify-content:space-between;gap:6px;">
           ${isDoubleAssigned
             ? `<button onclick="event.stopPropagation();fxToggleSlotRoutes(${n})" title="${hasRoutes ? 'Toggle route insert on/off' : 'No route assignment to toggle'}"
           style="font-size:12px;padding:1px 4px;display:inline-block;border-radius:1px;cursor:${hasRoutes?'pointer':'not-allowed'};
           background:${slotToggleOn?'var(--green)':'var(--bg-raised)'};
           border:1px solid ${slotToggleOn?'var(--green)':'var(--border)'};
           color:${slotToggleOn?'#000':'var(--text-muted)'};opacity:${hasRoutes?'1':'.65'};">${slotToggleOn?'ON':'OFF'}</button>`
             : '<span></span>'}
           <div style="display:flex;gap:4px;">
             <button onclick="event.stopPropagation();fxOpenRouteModal(${n})" style="font-size:8px;padding:2px 5px;border:1px solid var(--border);background:var(--bg-raised);color:var(--text-dim);border-radius:2px;cursor:pointer;">ROUTE</button>
             ${hasAssignedFx
               ? `<button onclick="event.stopPropagation();fxClearSlot(${n})" style="font-size:8px;padding:2px 5px;border:1px solid #b74242;background:rgba(183,66,66,.15);color:#ff8c8c;border-radius:2px;cursor:pointer;">REMOVE</button>`
               : ''}
           </div>
         </div>`
      : `<div style="font-size:14px;color:var(--text-muted);font-style:italic;margin-top:2px;">— empty —</div>
         <div style="font-size:13px;color:${routeTone};line-height:1.2;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;"
           title="${routeSummary}">${routeSummary}</div>
         <div style="margin-top:auto;padding-top:5px;border-top:1px dashed var(--border);display:flex;justify-content:flex-end;">
           <button onclick="event.stopPropagation();fxOpenRouteModal(${n})" style="font-size:8px;padding:2px 5px;border:1px solid var(--border);background:var(--bg-raised);color:var(--text-dim);border-radius:2px;cursor:pointer;">ROUTE</button>
         </div>`
    }
  </div>`;
}

function _fxRouteLabel(route) {
  if (!route) return '';
  const type = route.type || route.target_type;
  const index = route.index ?? route.target;
  if (!type || !index) return '';
  const prefix = type === 'bus' ? 'BUS' : (type === 'aux' ? 'AUX' : 'CH');
  const ins = Number(route.insert_slot || 1);
  return `${prefix} ${index} · INS ${ins}`;
}

function _fxNormalizeRoute(route) {
  if (!route || typeof route !== 'object') return null;
  const type = route.type || route.target_type;
  const idx = Number(route.index ?? route.target);
  const insertSlot = Number(route.insert_slot || 1);
  if (!type || !Number.isFinite(idx) || idx < 1) return null;
  return {
    type: type === 'bus' ? 'bus' : (type === 'aux' ? 'aux' : 'ch'),
    index: idx,
    insert_slot: insertSlot === 2 ? 2 : 1,
    enabled: route.enabled !== false,
  };
}

function _fxResolveIdFromModelRaw(modelRaw) {
  if (typeof modelRaw !== 'string') return null;
  const normalized = modelRaw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  if (!normalized) return null;
  const fxId = _FX_MODEL_RAW_TO_ID[normalized] || _FX_MODEL_RAW_TO_ID[normalized.replace(/ /g, '')] || null;
  return fxId && FX_BY_ID[fxId] ? fxId : null;
}

function _fxApplySlotFromBackend(slotNumber, data) {
  const slot = Number(slotNumber);
  if (!Number.isFinite(slot) || slot < 1 || slot > 16 || !_fxRackState[slot]) return;
  const modelRaw = typeof data?.model_raw === 'string' ? data.model_raw.trim() : null;
  const fxId = typeof data?.fx_id === 'string' && FX_BY_ID[data.fx_id]
    ? data.fx_id
    : _fxResolveIdFromModelRaw(modelRaw);
  const loaded = data?.loaded !== undefined
    ? !!data.loaded
    : !!(fxId || (modelRaw && !['NONE', 'EXT'].includes(modelRaw.toUpperCase())));
  const routes = Array.isArray(data?.routes)
    ? data.routes.map(_fxNormalizeRoute).filter(Boolean).slice(0, 1)
    : _fxRackState[slot].routes;

  _fxRackState[slot] = {
    ..._fxRackState[slot],
    fxId,
    on: loaded,
    label: fxId ? FX_BY_ID[fxId]?.name || modelRaw : modelRaw,
    modelRaw,
    routes,
  };
}

function _fxRefreshIfVisible() {
  if (!document.getElementById('fxView')) return;
  _fxRefreshView();
  if (_fxRouteModalState.slot) _fxRenderRouteList(_fxRouteModalState.slot);
}

function fxApplySnapshot(msg) {
  const slots = msg?.slots;
  if (!slots || typeof slots !== 'object') return;
  Object.entries(slots).forEach(([slot, data]) => _fxApplySlotFromBackend(slot, data));
  _fxRefreshIfVisible();
}

function fxApplySlotUpdate(msg) {
  const slot = Number(msg?.slot);
  if (!Number.isFinite(slot)) return;
  _fxApplySlotFromBackend(slot, msg);
  _fxRefreshIfVisible();
}

// ── CATALOG HTML ───────────────────────────────────────────────────────────────
function _buildFxCatalogHTML(filter) {
  const cats = filter === 'all' ? FX_CATEGORIES : FX_CATEGORIES.filter(c=>c.key===filter);
  const html = [];

  for (const cat of cats) {
    const items = FX_CATALOG.filter(fx => fx.category === cat.key);
    if (!items.length) continue;

    // Group by subcategory
    const subGroups = {};
    for (const fx of items) {
      if (!subGroups[fx.subcategory]) subGroups[fx.subcategory] = [];
      subGroups[fx.subcategory].push(fx);
    }

    html.push(`<div style="margin-bottom:18px;">
      <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px;">
        <div style="font-size:10px;font-weight:700;letter-spacing:1.2px;color:${cat.color};">${cat.label.toUpperCase()}</div>
        <div style="font-size:9px;color:var(--text-muted);">${cat.note}</div>
      </div>`);

    for (const [sub, fxList] of Object.entries(subGroups)) {
      if (Object.keys(subGroups).length > 1) {
        html.push(`<div style="font-size:9px;font-weight:700;letter-spacing:.8px;
          color:var(--text-muted);margin:6px 0 5px;text-transform:uppercase;">${sub}</div>`);
      }
      html.push(`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,170px));gap:8px;width:100%;max-width:1060px;justify-content:center;margin:0 auto;">`);
      for (const fx of fxList) {
        html.push(_buildFxCard(fx, cat));
      }
      html.push(`</div>`);
    }
    html.push(`</div>`);
  }

  return html.join('') || `<div style="color:var(--text-muted);font-size:12px;padding:20px 0;">No effects in this category.</div>`;
}

// ── FX CARD ────────────────────────────────────────────────────────────────────
function _buildFxCard(fx, cat) {
  const assignedSlot = Object.entries(_fxRackState).find(([_,s])=>s.fxId===fx.id);
  const assignedLabel = assignedSlot ? `FX ${assignedSlot[0]}` : '';

  return `<div
    id="fxCard_${fx.id}"
    onclick="fxCardClick('${fx.id}')"
    title="${fx.name}${fx.model?' — modeled after '+fx.model:''}${fx.isNew?' (New in '+fx.newIn+')':''}"
    style="--fx-border-default:${assignedSlot?cat.color:'var(--border)'};
      background:var(--bg-panel);border:1px solid var(--fx-border-default);
      border-radius:3px;overflow:hidden;cursor:pointer;transition:border-color .1s;
      display:flex;flex-direction:column;min-height:208px;
      transform:scale(1);transition:border-color .12s, transform .12s, opacity .12s;"
    onmouseover="this.style.borderColor='${cat.color}';this.style.transform='scale(1.02)';this.style.opacity='.97'"
    onmouseout="this.style.borderColor='var(--fx-border-default)';this.style.transform='scale(1)';this.style.opacity='1'">
    ${fx.img
      ? `<div style="width:100%;aspect-ratio:16/7;overflow:hidden;background:var(--bg-deep);">
           <img src="${fx.img}" alt="${fx.name}" loading="lazy"
             style="width:100%;height:100%;object-fit:cover;object-position:center top;
               display:block;filter:brightness(.9);" />
         </div>`
      : `<div style="width:100%;aspect-ratio:16/7;background:var(--bg-deep);
           display:flex;align-items:center;justify-content:center;">
           <span style="font-size:18px;opacity:.18;">⚙</span>
         </div>`}
    <div style="padding:8px 10px 9px;display:flex;flex-direction:column;gap:4px;min-height:86px;">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:3px;">
        <div style="font-size:17px;font-weight:700;color:var(--text-primary);
          line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${fx.name}</div>
        ${fx.isNew ? `<span style="flex-shrink:0;font-size:10px;padding:1px 4px;
          background:rgba(61,220,132,.15);border:1px solid rgba(61,220,132,.35);
          border-radius:1px;color:#3ddc84;white-space:nowrap;">NEW</span>` : ''}
      </div>
      <div style="font-size:15px;color:var(--text-muted);
        overflow:hidden;white-space:nowrap;text-overflow:ellipsis;min-height:14px;">${fx.model || '&nbsp;'}</div>
      <div style="min-height:18px;display:flex;align-items:flex-end;">
        ${assignedLabel ? `<span style="font-size:10px;padding:1px 4px;
          display:inline-block;border-radius:1px;
          background:${cat.color}22;border:1px solid ${cat.color}55;
          color:${cat.color};">${assignedLabel}</span>` : ''}
      </div>
    </div>
  </div>`;
}

// ── ACTIONS ────────────────────────────────────────────────────────────────────

function fxSelectSlot(n) {
  if (_fxBrowserSelectedSlot === n) {
    _fxBrowserSelectedSlot = null;
    fxPickerClose();
  } else {
    _fxBrowserSelectedSlot = n;
    fxPickerOpen(n);
  }
  // Re-render slots
  const rack = document.getElementById('fxRackGrid');
  if (rack) {
    rack.innerHTML = Array.from({length:16},(_,i)=>i+1).map(n=>_buildFxSlotHTML(n)).join('');
  }
}

function fxPickerOpen(slot) {
  const modal = document.getElementById('fxPickerModal');
  if (!modal) return;
  _fxEnsurePulseStyle();
  const slotLabel = document.getElementById('fxPickerSlotLabel');
  const slotNote = document.getElementById('fxPickerSlotNote');
  if (slotLabel) slotLabel.textContent = String(slot);
  if (slotNote) {
    slotNote.textContent = slot <= 8
      ? 'Premium or Standard effects are allowed on this slot.'
      : 'Standard effects only on this slot.';
  }
  modal.style.display = 'flex';
  _fxRefreshView();
}

function fxPickerClose() {
  const modal = document.getElementById('fxPickerModal');
  if (modal) modal.style.display = 'none';
  _fxRefreshView();
}

function fxPickerBackdropClick(event) {
  if (!event || event.target?.id !== 'fxPickerModal') return;
  fxPickerClose();
  _fxBrowserSelectedSlot = null;
  const rack = document.getElementById('fxRackGrid');
  if (rack) rack.innerHTML = Array.from({length:16},(_,i)=>i+1).map(n=>_buildFxSlotHTML(n)).join('');
}

function fxCardClick(fxId) {
  if (_fxBrowserSelectedSlot === null) {
    // No slot selected — just open the detail (info link)
    const fx = FX_BY_ID[fxId];
    if (fx?.url) {
      window.open(fx.url, '_blank', 'noopener,noreferrer');
    }
    return;
  }

  // Assign to selected slot
  const slot = _fxBrowserSelectedSlot;
  const fx = FX_BY_ID[fxId];
  if (!fx) return;

  // Validate: Standard-only slots can't take Premium effects
  if (slot > 8 && fx.category === 'premium') {
    _fxShowToast(`Slot ${slot} only accepts Standard FX (slots 1–8 support Premium)`);
    return;
  }

  // Clear previous assignment of this fx from any slot
  for (let i = 1; i <= 16; i++) {
    if (_fxRackState[i].fxId === fxId) {
      _fxRackState[i] = { ..._fxRackState[i], fxId: null, on: false, label: null };
    }
  }

  _fxRackState[slot] = { ..._fxRackState[slot], fxId: fxId, on: true, label: fx.name, modelRaw: fx.name };
  _fxSendWs({ type: 'fx_assign_model', slot, fx_id: fxId });
  _fxBrowserSelectedSlot = null;
  fxPickerClose();

  // Re-render
  _fxRefreshView();
  fxOpenRouteModal(slot);
}

function fxClearSlot(slot) {
  if (!_fxRackState[slot]) return;
  _fxRackState[slot] = { ..._fxRackState[slot], fxId: null, on: false, label: null, modelRaw: null };
  _fxSendWs({ type: 'fx_clear_model', slot });
  if (_fxBrowserSelectedSlot === slot) {
    _fxBrowserSelectedSlot = null;
    _fxHideAssignHint();
  }
  _fxRefreshView();
  _fxShowToast(`Removed FX from slot ${slot}`);
}

function fxToggleSlotRoutes(slot) {
  const slotState = _fxRackState[slot];
  if (!slotState || !Array.isArray(slotState.routes) || !slotState.routes.length) {
    _fxShowToast('No channel/bus route to toggle on this slot.');
    return;
  }

  const currentEnabled = slotState.routes.some(r => r.enabled !== false);
  const nextEnabled = !currentEnabled;

  slotState.routes = slotState.routes.map(route => ({ ...route, enabled: nextEnabled }));
  _fxSendWs({ type: 'fx_set_slot_routes_enabled', slot, enabled: nextEnabled });
  _fxRefreshView();
  if (_fxRouteModalState.slot === slot) {
    _fxRenderRouteList(slot);
  }
}

function fxOpenRouteModal(slot) {
  const modal = document.getElementById('fxRouteModal');
  if (!modal || !_fxRackState[slot]) return;

  _fxRouteModalState.slot = slot;
  const slotState = _fxRackState[slot];
  const fx = _fxRackState[slot].fxId ? FX_BY_ID[_fxRackState[slot].fxId] : null;
  const slotEl = document.getElementById('fxRouteModalSlot');
  const fxNameEl = document.getElementById('fxRouteModalFxName');
  if (slotEl) slotEl.textContent = `FX ${slot}`;
  if (fxNameEl) {
    fxNameEl.textContent = fx
      ? `Assigned FX: ${fx.name}. Optionally assign this bank to channels/buses.`
      : 'No FX assigned to this bank yet. You can still pre-assign channel/bus routes.';
  }

  const typeSel = document.getElementById('fxRouteTargetType');
  const existingRoute = Array.isArray(slotState.routes) && slotState.routes.length ? slotState.routes[0] : null;
  if (typeSel) typeSel.value = existingRoute?.type || '';
  const insSel = document.getElementById('fxRouteInsertSlot');
  if (insSel) insSel.value = String(Number(existingRoute?.insert_slot || 1) === 2 ? 2 : 1);
  fxRouteModalTypeChanged();
  const idxSel = document.getElementById('fxRouteTargetIndex');
  if (idxSel && existingRoute?.index) {
    idxSel.value = String(existingRoute.index);
  }
  _fxRenderRouteList(slot);
  modal.style.display = 'flex';
}

function fxRouteModalClose() {
  const modal = document.getElementById('fxRouteModal');
  if (modal) modal.style.display = 'none';
  _fxRouteModalState.slot = null;
}

function fxRouteModalTypeChanged() {
  const typeSel = document.getElementById('fxRouteTargetType');
  const idxSel = document.getElementById('fxRouteTargetIndex');
  const insSel = document.getElementById('fxRouteInsertSlot');
  if (!typeSel || !idxSel || !insSel) return;
  const targetType = typeSel.value;
  idxSel.innerHTML = '';
  if (!targetType) {
    idxSel.disabled = true;
    insSel.disabled = true;
    return;
  }
  const max = targetType === 'bus' ? (state?.buses?.length || 16) : (state?.channels?.length || 40);
  for (let i = 1; i <= max; i++) {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = `${targetType === 'bus' ? 'BUS' : 'CH'} ${i}`;
    idxSel.appendChild(option);
  }
  idxSel.disabled = false;
  insSel.disabled = false;
}

function fxRouteModalAddRoute() {
  const slot = _fxRouteModalState.slot;
  if (!slot || !_fxRackState[slot]) return;

  const typeSel = document.getElementById('fxRouteTargetType');
  const idxSel = document.getElementById('fxRouteTargetIndex');
  const insSel = document.getElementById('fxRouteInsertSlot');
  if (!typeSel || !idxSel || !insSel) return;

  const targetType = typeSel.value;
  const targetIndex = parseInt(idxSel.value, 10);
  const insertSlot = Number(insSel.value || 1) === 2 ? 2 : 1;
  if (!targetType || !Number.isFinite(targetIndex) || targetIndex < 1) {
    fxRouteModalClose();
    _fxShowToast('FX assigned. Route assignment skipped for now.');
    return;
  }

  const slotState = _fxRackState[slot];
  if (!Array.isArray(slotState.routes)) slotState.routes = [];
  const existingRoutes = [...slotState.routes];
  const exists = existingRoutes.some(r =>
    r.type === targetType
    && Number(r.index) === targetIndex
    && Number(r.insert_slot || 1) === insertSlot
  );

  // Enforce one channel/bus assignment per FX slot.
  existingRoutes.forEach((route) => {
    if (!route) return;
    _fxSendWs({
      type: 'fx_remove_route',
      slot,
      target_type: route.type,
      target: route.index,
      insert_slot: Number(route.insert_slot || 1),
    });
  });
  slotState.routes = [];

  if (!exists) {
    slotState.routes.push({ type: targetType, index: targetIndex, insert_slot: insertSlot });
  }
  _fxSendWs({
    type: 'fx_assign_route',
    slot,
    target_type: targetType,
    target: targetIndex,
    insert_slot: insertSlot,
  });
  _fxRenderRouteList(slot);
  _fxRefreshView();
}

function fxRemoveRoute(slot, routeIndex) {
  const slotState = _fxRackState[slot];
  if (!slotState || !Array.isArray(slotState.routes)) return;
  const route = slotState.routes[routeIndex];
  slotState.routes.splice(routeIndex, 1);
  if (route) {
    _fxSendWs({
      type: 'fx_remove_route',
      slot,
      target_type: route.type,
      target: route.index,
      insert_slot: Number(route.insert_slot || 1),
    });
  }
  _fxRenderRouteList(slot);
  _fxRefreshView();
}

function _fxRenderRouteList(slot) {
  const list = document.getElementById('fxRouteCurrentList');
  if (!list || !_fxRackState[slot]) return;
  const routes = Array.isArray(_fxRackState[slot].routes) ? _fxRackState[slot].routes : [];

  if (!routes.length) {
    list.innerHTML = `<div style="font-size:10px;color:var(--text-muted);">No channel/bus assignments yet.</div>`;
    return;
  }

  list.innerHTML = routes.map((route, idx) => `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--border);">
      <span style="font-size:11px;color:var(--text-primary);">${_fxRouteLabel(route)}</span>
      <button onclick="fxRemoveRoute(${slot}, ${idx})" style="font-size:9px;padding:1px 5px;border:1px solid #b74242;background:rgba(183,66,66,.15);color:#ff8c8c;border-radius:2px;cursor:pointer;">REMOVE</button>
    </div>
  `).join('');
}

function fxSetFilter(key) {
  _fxBrowserActiveFilter = key;

  // Update tab styles
  document.querySelectorAll('.fx-picker-tab').forEach(btn => {
    const active = btn.dataset.cat === key;
    btn.style.background = active ? 'var(--orange)' : 'var(--bg-raised)';
    btn.style.color = active ? '#000' : 'var(--text-dim)';
    btn.style.borderColor = active ? 'var(--orange)' : 'var(--border)';
  });

  const area = document.getElementById('fxPickerCatalogArea');
  if (area) area.innerHTML = _buildFxCatalogHTML(key);
}

function _fxRefreshView() {
  const rack = document.getElementById('fxRackGrid');
  if (rack) rack.innerHTML = Array.from({length:16},(_,i)=>i+1).map(n=>_buildFxSlotHTML(n)).join('');

  const area = document.getElementById('fxPickerCatalogArea');
  if (area) area.innerHTML = _buildFxCatalogHTML(_fxBrowserActiveFilter);
}

function _fxShowToast(msg) {
  let toast = document.getElementById('fxToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'fxToast';
    toast.style.cssText = `position:fixed;bottom:24px;right:24px;
      background:var(--bg-raised);border:1px solid var(--border-hi);
      color:var(--text-primary);font-size:11px;padding:8px 14px;
      border-radius:3px;box-shadow:0 4px 16px rgba(0,0,0,.5);z-index:600;
      transition:opacity .3s;`;
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toast.style.opacity = '0'; }, 3000);
}

// Cancel slot selection on Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const pickerModal = document.getElementById('fxPickerModal');
    if (pickerModal && pickerModal.style.display !== 'none') {
      fxPickerClose();
      _fxBrowserSelectedSlot = null;
      const rack = document.getElementById('fxRackGrid');
      if (rack) rack.innerHTML = Array.from({length:16},(_,i)=>i+1).map(n=>_buildFxSlotHTML(n)).join('');
      return;
    }
    const routeModal = document.getElementById('fxRouteModal');
    if (routeModal && routeModal.style.display !== 'none') {
      fxRouteModalClose();
      return;
    }
  }
  if (e.key === 'Escape' && _fxBrowserSelectedSlot !== null) {
    _fxBrowserSelectedSlot = null;
    fxPickerClose();
    const rack = document.getElementById('fxRackGrid');
    if (rack) rack.innerHTML = Array.from({length:16},(_,i)=>i+1).map(n=>_buildFxSlotHTML(n)).join('');
  }
});
