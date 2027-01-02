// CtrlBridge v2027.01.01f — Views, View Builders, Theme Toggle
// ── VIEW SWITCHER ───────────────────────────────────
function setView(v) {
  state._currentView = v;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById(`nav-${v}`);
  if (btn) btn.classList.add('active');

  // Show/hide the main content panels
  const mixerArea  = document.getElementById('mixerArea');
  const detailPanel = document.getElementById('detailPanel');
  const viewPanel  = document.getElementById('viewPanel');

  // Views that use the mixer area (home = default strip view)
  const mixerViews = ['home'];

  if (mixerViews.includes(v)) {
    state._metersViewActive = false;
    if (mixerArea)  mixerArea.style.display  = '';
    if (detailPanel) detailPanel.style.display = '';
    if (viewPanel)  viewPanel.style.display  = 'none';
  } else {
    // When switching to a navigation view, deselect all sidebar items
    document.querySelectorAll('.sidebar-item').forEach(el => el.classList.remove('active'));
    
    if (mixerArea)  mixerArea.style.display  = 'none';
    if (detailPanel) detailPanel.style.display = 'none';
    if (viewPanel)  viewPanel.style.display  = '';
    renderViewPanel(v);
  }
}

function renderViewPanel(v) {
  const panel = document.getElementById('viewPanel');
  if (!panel) return;

  if (v === 'recording') {
    panel.innerHTML = _buildRecordingView();
    _recUpdateUI();
    _loadRecordingsList();
    return;
  }
  if (v === 'meters') {
    panel.innerHTML = _buildMetersView();
    renderMetersView();
    return;
  }
  if (v === 'effects') {
    panel.innerHTML = _buildEffectsView();
    return;
  }
  if (v === 'routing') {
    routingInit();
    return;
  }
  if (v === 'library') {
    panel.innerHTML = _buildComingSoonView();
    return;
  }
  if (v === 'utility') {
    panel.innerHTML = _buildUtilityView();
    _loadUtilityStatus();
    return;
  }
  panel.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;
    height:100%;color:var(--text-muted);font-size:14px;">${v.toUpperCase()}</div>`;
}

// ── VIEW BUILDERS ─────────────────────────────────────────────────────────────

function _buildRecordingView() {
  return `<div style="padding:20px 28px;max-width:960px;display:flex;flex-direction:column;gap:16px;">
    <div style="font-size:13px;font-weight:700;letter-spacing:2px;color:var(--text-dim)">RECORDING</div>
    <div class="rec-panel" style="border-radius:4px;border:1px solid var(--border);">
      <div class="rec-controls">
        <button class="rec-control-btn" onclick="recTransport('rew')" title="Rewind">⏮</button>
        <button class="rec-control-btn" id="btnStop2" onclick="recTransport('stop')" title="Stop">⏹</button>
        <button class="rec-control-btn" id="btnPlay2" onclick="recTransport('play')" title="Play">▶</button>
        <button class="rec-control-btn${state.recording?' rec-armed':''}" id="btnRecord2"
          onclick="recTransport('record')" title="Record">⏺</button>
      </div>
      <div class="rec-time${state.recording?' recording':''}" id="recTimer2">00:00:00</div>
      <div class="rec-info">
        <div class="rec-info-row">
          <span class="rec-badge${state.recording?' active':''}" id="recBadge2">
            ${state.recording?'● RECORDING':'REC READY'}</span>
          <span class="rec-badge" id="formatBadge2">WAV 48k / 32bit</span>
          <span class="rec-badge" id="diskBadge2">Disk: checking…</span>
        </div>
        <div class="waveform-mini"><canvas id="waveformCanvas2"></canvas></div>
      </div>
    </div>
    <!-- Recordings list -->
    <div>
      <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);
        margin-bottom:8px;">RECORDED FILES</div>
      <div id="rec-files-list" style="display:flex;flex-direction:column;gap:4px;">
        <div style="color:var(--text-muted);font-size:12px;">Loading…</div>
      </div>
    </div>
  </div>`;
}

function _buildMetersView() {
  return `<div style="padding:20px 28px;display:flex;flex-direction:column;gap:10px;">
    <div style="font-size:13px;font-weight:700;letter-spacing:2px;
      color:var(--text-dim);">METERS — LIVE HARDWARE LEVELS</div>
    
    <!-- Tabs: All, Channels, Aux, Buses, Mains, Matrix -->
    <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;border-bottom:1px solid var(--orange-dim);padding-bottom:8px;">
      <button class="meter-tab active" data-group="all" onclick="switchMeterGroup('all')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-dim);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">ALL</button>
      <button class="meter-tab" data-group="channels" onclick="switchMeterGroup('channels')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-muted);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">CHANNELS</button>
      <button class="meter-tab" data-group="aux" onclick="switchMeterGroup('aux')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-muted);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">AUX</button>
      <button class="meter-tab" data-group="buses" onclick="switchMeterGroup('buses')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-muted);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">BUSES</button>
      <button class="meter-tab" data-group="mains" onclick="switchMeterGroup('mains')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-muted);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">MAINS</button>
      <button class="meter-tab" data-group="matrix" onclick="switchMeterGroup('matrix')" style="background:transparent;border:none;padding:6px 14px;color:var(--text-muted);font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;transition:color .15s;">MATRIX</button>
    </div>
    
    <!-- Meters container with grouped sections -->
    <div id="metersContainer" style="display:flex;flex-direction:column;gap:20px;"></div>
  </div>`;
}

function _buildComingSoonView() {
  return `<div style="
      position:relative;width:100%;height:100%;
      display:flex;align-items:center;justify-content:center;overflow:hidden;">
    <!-- Greyed-out background content (blurred mixer glimpse) -->
    <div style="position:absolute;inset:0;background:var(--bg-deep);opacity:0.5;"></div>
    <!-- Frosted overlay -->
    <div style="position:absolute;inset:0;
      background:repeating-linear-gradient(
        135deg,
        rgba(0,0,0,.08) 0px, rgba(0,0,0,.08) 1px,
        transparent 1px, transparent 8px);
      opacity:.6;pointer-events:none;"></div>
    <!-- Message card -->
    <div style="position:relative;z-index:1;
      text-align:center;padding:36px 48px;
      background:var(--bg-raised);
      border:1px solid var(--border-hi);
      border-radius:6px;
      box-shadow:0 8px 32px rgba(0,0,0,.4);
      max-width:480px;">
      <div style="font-size:28px;margin-bottom:16px;opacity:.4;">⚙</div>
      <div style="font-size:13px;font-weight:600;color:var(--text-primary);
        line-height:1.7;letter-spacing:.3px;">
        This feature is in progress as a sub-project<br>to be implemented later.
      </div>
      <div style="margin-top:10px;font-size:13px;color:var(--text-dim);
        font-style:italic;letter-spacing:.3px;">
        Thanks for stopping by!
      </div>
    </div>
  </div>`;
}

// _buildEffectsView() is defined in fx.js

function _buildRoutingView() {
  // Input routing summary — show source for each channel
  return `<div style="padding:20px 28px;">
    <div style="font-size:13px;font-weight:700;letter-spacing:2px;
      color:var(--text-dim);margin-bottom:14px;">ROUTING — CHANNEL SOURCES</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px;">
      ${state.channels.slice(0,40).map((ch,i) => `
        <div style="background:var(--bg-panel);border:1px solid var(--border);
          border-radius:3px;padding:8px;display:flex;align-items:center;gap:8px;">
          <div style="width:4px;height:28px;border-radius:2px;
            background:${LAYERS.ch.color};flex-shrink:0;"></div>
          <div>
            <div style="font-size:9px;color:var(--text-muted);font-weight:700;">CH ${i+1}</div>
            <div style="font-size:11px;font-weight:700;color:var(--text-primary);
              overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:100px;"
              title="${ch.name}">${ch.name ?? ('CH '+(i+1))}</div>
          </div>
        </div>`).join('')}
    </div>
    <div style="margin-top:16px;font-size:11px;color:var(--text-muted);">
      Full patch routing is managed on the Wing console.<br>
      Channel names update live from Wing via OSC.
    </div>
  </div>`;
}

function _buildLibraryView() {
  return `<div style="padding:20px 28px;display:grid;grid-template-columns:1fr 1fr;gap:20px;max-width:960px;">
    <!-- Recordings -->
    <div>
      <div style="font-size:10px;font-weight:700;letter-spacing:1.5px;
        color:var(--text-muted);margin-bottom:10px;">MULTITRACK RECORDINGS</div>
      <div id="library-rec-list" style="display:flex;flex-direction:column;gap:4px;">
        <div style="color:var(--text-muted);font-size:12px;">Loading…</div>
      </div>
    </div>
    <!-- Snapshots (Wing scenes saved to disk) -->
    <div>
      <div style="font-size:10px;font-weight:700;letter-spacing:1.5px;
        color:var(--text-muted);margin-bottom:10px;">MIXER SNAPSHOTS</div>
      <div style="display:flex;flex-direction:column;gap:6px;" id="library-snap-list">
        ${[1,2,3].map(n => `<div style="background:var(--bg-panel);border:1px solid var(--border);
          border-radius:3px;padding:10px 14px;display:flex;align-items:center;gap:10px;cursor:pointer;"
          onmouseover="this.style.borderColor='var(--border-hi)'"
          onmouseout="this.style.borderColor='var(--border)'">
          <div style="font-size:10px;font-weight:700;color:var(--text-muted);min-width:24px;">S${n}</div>
          <div style="flex:1;font-size:12px;font-weight:600;color:var(--text-primary);">Scene ${n}</div>
          <div style="font-size:9px;color:var(--text-muted);">—</div>
        </div>`).join('')}
        <div style="margin-top:8px;font-size:11px;color:var(--text-muted);">
          Snapshot save/recall via Wing console. Import/export coming soon.
        </div>
      </div>
    </div>
  </div>`;
}

function _buildUtilityView() {
  const currentUser = state.currentUser;
  const canOpenWizard = !!currentUser && (
    window.AUTH?.needsSetup === true ||
    currentUser.role === 'admin' ||
    currentUser.permissions?.['settings:all'] === true
  );
  const canRunDataTreeCrawl = !!currentUser && (
    currentUser.role === 'admin' ||
    currentUser.permissions?.['settings:all'] === true
  );
  const isAdmin = String(currentUser?.role || '').toLowerCase() === 'admin';
  return `<div style="padding:20px 28px;max-width:1140px;display:flex;flex-direction:column;gap:16px;">
    <div style="font-size:13px;font-weight:700;letter-spacing:2px;color:var(--text-dim)">UTILITY</div>
    <div style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(340px,1fr);gap:16px;align-items:start;">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0;">
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:10px;">CONNECTION STATUS</div>
          <div id="utility-status" style="display:flex;flex-direction:column;gap:6px;font-size:12px;"></div>
        </div>
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:10px;">CONFIGURATION</div>
          <button onclick="openWizard()" ${canOpenWizard ? '' : 'disabled'} style="padding:8px 20px;background:${canOpenWizard ? 'var(--amber)' : 'var(--bg-raised)'};
            color:${canOpenWizard ? '#000' : 'var(--text-muted)'};font-weight:700;border:none;border-radius:3px;cursor:${canOpenWizard ? 'pointer' : 'not-allowed'};
            font-size:11px;letter-spacing:1px;opacity:${canOpenWizard ? '1' : '.75'};">OPEN SETUP WIZARD</button>
          <div style="margin-top:8px;font-size:11px;color:var(--text-muted);">
            ${canOpenWizard ? 'Configure Wing IP address, OSC ports, audio recording settings.' : 'Only users with setup permissions can access setup wizard configuration.'}
          </div>
        </div>
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">WING DATA TREE</div>
          <button id="utilityTreeCrawlBtn" onclick="_runWingDataTreeCrawl()" ${canRunDataTreeCrawl ? '' : 'disabled'} style="height:34px;padding:0 14px;background:${canRunDataTreeCrawl ? 'var(--bg-raised)' : 'var(--bg-surface)'};border:1px solid var(--border);border-radius:4px;color:${canRunDataTreeCrawl ? 'var(--text-primary)' : 'var(--text-muted)'};font-size:11px;font-weight:700;letter-spacing:.8px;cursor:${canRunDataTreeCrawl ? 'pointer' : 'not-allowed'};align-self:flex-start;">CRAWL + EXPORT HASHES</button>
          <div id="utilityTreeCrawlStatus" style="color:var(--text-muted);font-size:11px;line-height:1.6;">${canRunDataTreeCrawl ? 'Ready. Run after connecting to Wing.' : 'Setup permission required.'}</div>
        </div>
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
            <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">SOLO CONFIGURATION</div>
            <button onclick="refreshSoloConfigFromWing()" style="padding:5px 10px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-dim);font-size:10px;cursor:pointer;">REFRESH</button>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:center;">
            <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.5px;">MODE</div>
            <select id="utilSoloMode" onchange="setSoloMode(this.value)" style="height:30px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 8px;font-size:12px;">
              <option value="normal">Normal</option>
              <option value="dim">Dim</option>
              <option value="mono">Mono</option>
              <option value="flip">Flip</option>
            </select>

            <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.5px;">DIM LEVEL</div>
            <div style="display:flex;align-items:center;gap:8px;">
              <input id="utilSoloDim" type="range" min="-40" max="0" step="1" value="-12"
                oninput="setSoloDim(this.value)" style="flex:1;">
              <div id="utilSoloDimVal" style="min-width:50px;text-align:right;color:var(--text-primary);font-family:monospace;font-size:11px;">-12 dB</div>
            </div>

            <div style="font-size:10px;color:var(--text-muted);font-weight:700;letter-spacing:.5px;">TAP SOURCE</div>
            <select id="utilSoloTap" onchange="setSoloTap(this.value)" style="height:30px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 8px;font-size:12px;">
              <option value="ch">Channels</option>
              <option value="bus">Buses</option>
              <option value="main">Mains</option>
              <option value="mtx">Matrix</option>
            </select>
          </div>
          <div id="utilSoloStatus" style="margin-top:10px;font-size:11px;color:var(--text-muted);">Ready</div>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0;">
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);margin-bottom:10px;">SYSTEM</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;" id="utility-system"></div>
        </div>
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">USER MANAGEMENT</div>
          ${isAdmin
            ? `<button onclick="openUsersModal()" style="height:34px;padding:0 14px;background:var(--bg-raised);border:1px solid var(--border);border-radius:4px;color:var(--text-primary);font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;align-self:flex-start;">OPEN USERS</button>
               <div style="color:var(--text-muted);font-size:11px;line-height:1.6;">Manage accounts and advanced role customization from the dedicated Users modal.</div>`
            : `<div style="color:var(--text-muted);font-size:11px;line-height:1.6;">Only administrators can manage users.</div>`}
        </div>
        ${isAdmin ? `
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">AUDIT LOG</div>
          <button onclick="_openUtilityAuditModal()" style="height:34px;padding:0 14px;background:var(--bg-raised);border:1px solid var(--border);border-radius:4px;color:var(--text-primary);font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;align-self:flex-start;">OPEN AUDIT LOG</button>
          <div style="color:var(--text-muted);font-size:11px;line-height:1.6;">Open the full activity trail in a dedicated modal view.</div>
        </div>` : ''}
        ${isAdmin ? `
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:4px;padding:16px;display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-size:10px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">ROUTING IO DIAGNOSTICS</div>
            <button onclick="_refreshUtilityRoutingDiagnostics()" style="height:28px;padding:0 10px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-dim);font-size:10px;cursor:pointer;">REFRESH</button>
          </div>
          <div id="utility-routing-diag" style="font-family:monospace;font-size:11px;line-height:1.5;color:var(--text-muted);white-space:pre-wrap;word-break:break-word;">Loading routing diagnostics...</div>
          <div style="color:var(--text-muted);font-size:11px;line-height:1.6;">Shows normalized UI values and Wing write tokens for routing troubleshooting.</div>
        </div>` : ''}
      </div>
    </div>
  </div>`;
}

// Load recordings list for Library and Recording views
async function _loadRecordingsList() {
  try {
    const r   = await fetch('/api/recordings');
    const recs = await r.json();
    const html = recs.length === 0
      ? '<div style="color:var(--text-muted);font-size:12px;">No recordings yet.</div>'
      : recs.map(f => `
        <div style="background:var(--bg-panel);border:1px solid var(--border);border-radius:3px;
          padding:8px 12px;display:flex;align-items:center;gap:8px;">
          <div style="flex:1;min-width:0;">
            <div style="font-size:11px;font-weight:600;color:var(--text-primary);
              overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${f.name}</div>
            <div style="font-size:9px;color:var(--text-muted);">${f.size_mb} MB · ${f.modified.slice(0,16).replace('T',' ')}</div>
          </div>
          <a href="/api/recordings/${encodeURIComponent(f.name)}" download
            style="padding:3px 10px;background:var(--bg-raised);border:1px solid var(--border);
            border-radius:2px;color:var(--text-dim);font-size:9px;text-decoration:none;
            font-weight:700;letter-spacing:.5px;">DL</a>
          <button onclick="_deleteRecording('${f.name}')"
            style="padding:3px 10px;background:var(--bg-raised);border:1px solid var(--border);
            border-radius:2px;color:var(--red-dim);font-size:9px;cursor:pointer;
            font-weight:700;letter-spacing:.5px;line-height:1;">✕</button>
        </div>`).join('');
    // Update whichever container exists
    ['rec-files-list','library-rec-list'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    });
  } catch(e) {
    console.warn('Could not load recordings:', e);
  }
}

async function _deleteRecording(filename) {
  if (!confirm(`Delete ${filename}?`)) return;
  await fetch(`/api/recordings/${encodeURIComponent(filename)}`, {method:'DELETE'});
  _loadRecordingsList();
}

async function _loadUtilityStatus() {
  const userPanelPromise = _loadUserManagementPanel();
  try {
    const r    = await fetch('/api/status');
    const data = await r.json();
    const statusEl = document.getElementById('utility-status');
    if (statusEl) {
      statusEl.innerHTML = [
        ['Wing IP',         data.wing_ip],
        ['OSC Port',        data.wing_port],
        ['Wing Connected',  data.wing_connected ? '✓ YES' : '✗ NO'],
        ['Local OSC Port',  data.local_port],
        ['Browser Clients', data.ws_clients],
        ['Sample Rate',     (data.sample_rate||48000)+' Hz'],
        ['Bit Depth',       (data.bit_depth||32)+'-bit'],
        ['Audio Available', data.audio_available ? '✓ YES' : '✗ NO'],
      ].map(([k,v]) => `
        <div style="display:contents;">
          <div style="color:var(--text-muted);font-weight:700;letter-spacing:.5px;font-size:10px;">${k}</div>
          <div style="color:var(--text-primary);font-family:monospace;font-size:11px;">${v}</div>
        </div>`).join('');
    }
    const sysEl = document.getElementById('utility-system');
    if (sysEl) {
      sysEl.innerHTML = `
        <div style="color:var(--text-muted);font-size:10px;font-weight:700">VERSION</div>
        <div style="color:var(--text-primary);font-family:monospace;font-size:11px;">${typeof NOTIFIER !== 'undefined' ? NOTIFIER.currentVersion : ''}</div>
        <div style="color:var(--text-muted);font-size:10px;font-weight:700">RECORDING</div>
        <div style="color:var(--text-primary);font-family:monospace;font-size:11px;">${data.recording?'● ACTIVE':'IDLE'}</div>`;
    }
    await userPanelPromise;
    refreshSoloConfigUI();
    _refreshUtilityRoutingDiagnostics();
  } catch(e) {
    await userPanelPromise;
    _refreshUtilityRoutingDiagnostics();
  }
}

function _refreshUtilityRoutingDiagnostics() {
  const el = document.getElementById('utility-routing-diag');
  if (!el) return;

  const currentUser = state.currentUser;
  const isAdmin = String(currentUser?.role || '').toLowerCase() === 'admin';
  if (!isAdmin) {
    el.textContent = 'Admin role required.';
    return;
  }

  if (typeof routingGetDiagnosticsSnapshot !== 'function') {
    el.textContent = 'Routing diagnostics unavailable (routing module not loaded yet).';
    return;
  }

  try {
    const d = routingGetDiagnosticsSnapshot();
    const firstConn = d.firstChannelConn
      ? `CH ${d.firstChannelConn.ch}: ${d.firstChannelConn.raw} -> ${d.firstChannelConn.label}`
      : 'none';
    const sampleLines = (d.outputSamples || []).length
      ? d.outputSamples.map(s => `${s.out}: ${s.uiGroup} ${s.input} (Wing grp=${s.wingGroup})`).join('\n')
      : 'none';

    el.textContent = [
      `at: ${d.at}`,
      `active tab: ${d.activeTab}`,
      `channel connections cached: ${d.channelConnCount}`,
      `first active channel conn: ${firstConn}`,
      `source groups seen: ${d.sourceGroupsSeen}`,
      `source slots seen: ${d.sourceSlotsSeen}`,
      `output groups seen: ${d.outputGroupsSeen}`,
      `active output routes: ${d.outputRoutesActive}`,
      'output samples:',
      sampleLines,
    ].join('\n');
  } catch (err) {
    el.textContent = `Failed to render routing diagnostics: ${err}`;
  }
}

async function _runWingDataTreeCrawl() {
  const btn = document.getElementById('utilityTreeCrawlBtn');
  const statusEl = document.getElementById('utilityTreeCrawlStatus');
  if (!btn || !statusEl) return;

  btn.disabled = true;
  const originalLabel = btn.textContent;
  btn.textContent = 'CRAWLING...';
  statusEl.style.color = 'var(--text-muted)';
  statusEl.textContent = 'Crawling Wing data tree. This can take a few seconds...';

  try {
    const resp = await authFetch('/api/utility/wing-data-tree-crawl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));

    if (!resp.ok) {
      statusEl.style.color = 'var(--red)';
      statusEl.textContent = data.detail || 'Wing data tree crawl failed.';
      return;
    }

    const downloadResp = await authFetch('/api/utility/wing-data-tree-crawl/download', {
      cache: 'no-store',
    });
    if (!downloadResp.ok) {
      statusEl.style.color = 'var(--amber)';
      statusEl.textContent = 'Crawl finished, but automatic download failed.';
      return;
    }

    const blob = await downloadResp.blob();
    const blobUrl = URL.createObjectURL(blob);
    const dl = document.createElement('a');
    dl.href = blobUrl;
    dl.download = data.filename || 'wing-data-tree-hashes.json';
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);

    const totals = data.totals || {};
    statusEl.style.color = 'var(--green)';
    statusEl.textContent = `Downloaded ${data.filename || 'wing-data-tree-hashes.json'} with ${totals.hashed_nodes || 0} hashes from ${totals.visited_nodes || 0} nodes in ${data.duration_sec || 0}s.`;
  } catch (_err) {
    statusEl.style.color = 'var(--red)';
    statusEl.textContent = 'Wing data tree crawl failed. Check backend connectivity.';
  } finally {
    btn.disabled = false;
    btn.textContent = originalLabel || 'CRAWL + EXPORT HASHES';
  }
}

const _utilityDeleteState = {
  targetUser: null,
};

function _closeUtilityDeleteModal() {
  const overlay = document.getElementById('utilityDeleteOverlay');
  if (overlay) overlay.remove();
  _utilityDeleteState.targetUser = null;
}

function _openUtilityDeleteModal(user) {
  if (!user) return;
  _utilityDeleteState.targetUser = user;

  _closeUtilityDeleteModal();

  const fullName = `${(user.first_name || '').trim()} ${(user.last_name || '').trim()}`.trim() || user.display_name || user.username;
  const username = user.username || '';
  const overlay = document.createElement('div');
  overlay.id = 'utilityDeleteOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:25000;background:rgba(6,8,11,.38);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;';
  overlay.innerHTML = `
    <div id="utilityDeleteDialog" style="width:min(520px,calc(100vw - 24px));background:var(--bg-panel);border:1px solid var(--border-hi);border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,.45);padding:18px;display:flex;flex-direction:column;gap:12px;">
      <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">CONFIRM USER DELETION</div>
      <div style="font-size:13px;line-height:1.55;color:var(--text-primary);">Are you sure you want to delete ${fullName} from having access?</div>
      <div style="font-size:11px;color:var(--text-muted);font-family:monospace;">Username: ${username}</div>
      <label style="display:flex;flex-direction:column;gap:6px;">
        <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">ADMIN PASSWORD</span>
        <input id="utilityDeleteAdminPassword" type="password" autocomplete="current-password" style="height:36px;background:var(--bg-raised);border:1px solid var(--border);border-radius:4px;color:var(--text-primary);padding:0 10px;">
      </label>
      <div id="utilityDeleteError" style="min-height:16px;color:var(--red);font-size:11px;"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button id="utilityDeleteCancel" type="button" style="height:34px;padding:0 12px;background:var(--bg-raised);color:var(--text-primary);border:1px solid var(--border);border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;">CANCEL</button>
        <button id="utilityDeleteConfirm" type="button" style="height:34px;padding:0 12px;background:var(--red);color:#fff;border:none;border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;">CONFIRM</button>
      </div>
    </div>`;

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) _closeUtilityDeleteModal();
  });

  document.body.appendChild(overlay);
  document.getElementById('utilityDeleteCancel')?.addEventListener('click', _closeUtilityDeleteModal);
  document.getElementById('utilityDeleteConfirm')?.addEventListener('click', _confirmUtilityDeleteUser);
  const passwordEl = document.getElementById('utilityDeleteAdminPassword');
  if (passwordEl) {
    passwordEl.focus();
    passwordEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        _confirmUtilityDeleteUser();
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        _closeUtilityDeleteModal();
      }
    });
  }
}

async function _confirmUtilityDeleteUser() {
  const targetUser = _utilityDeleteState.targetUser;
  if (!targetUser) return;

  const passwordEl = document.getElementById('utilityDeleteAdminPassword');
  const confirmBtn = document.getElementById('utilityDeleteConfirm');
  const errorEl = document.getElementById('utilityDeleteError');
  const feedbackEl = document.getElementById('utility-user-feedback');
  const adminPassword = passwordEl?.value || '';

  if (!adminPassword) {
    if (errorEl) errorEl.textContent = 'Admin password is required.';
    return;
  }

  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'CONFIRMING...';
  }
  if (errorEl) errorEl.textContent = '';

  try {
    const resp = await authFetch(`/api/auth/users/${targetUser.id}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ admin_password: adminPassword }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (errorEl) errorEl.textContent = data.detail || 'Could not delete user.';
      return;
    }

    _closeUtilityDeleteModal();
    if (feedbackEl) feedbackEl.textContent = `Deleted ${data.deleted_user?.username || targetUser.username}.`;
    await _loadUserManagementPanel();
  } catch (_err) {
    if (errorEl) errorEl.textContent = 'Could not delete user.';
  } finally {
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'CONFIRM';
    }
  }
}

function _closeUtilityAuditModal() {
  const overlay = document.getElementById('utilityAuditOverlay');
  if (overlay) overlay.remove();
}

function _renderAuditLogEntries(el, entries) {
  if (!el) return;

  if (!entries.length) {
    el.innerHTML = '<div style="color:var(--text-muted);font-size:11px;text-align:center;padding:18px 0;">No audit entries yet.</div>';
    return;
  }

  const ACTION_COLOR = {
    login: 'var(--green)',
    login_failed: 'var(--red)',
    logout: 'var(--text-muted)',
    demo_login: 'var(--amber)',
    bootstrap: 'var(--blue)',
    user_created: 'var(--blue)',
    user_deleted: 'var(--red)',
    user_updated: 'var(--blue)',
    user_disabled: 'var(--red)',
    password_reset: 'var(--amber)',
    custom_strips_updated: 'var(--text-dim)',
    audit_log_viewed: 'var(--text-dim)',
    auth_denied: 'var(--red)',
    ws_auth_failed: 'var(--red)',
    permission_denied: 'var(--red)',
  };

  el.innerHTML = entries.map((entry) => {
    const ts = new Date(entry.timestamp);
    const timeStr = ts.toLocaleDateString(undefined, { month: '2-digit', day: '2-digit', year: '2-digit' })
      + ' ' + ts.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const actor = entry.actor_username || 'system';
    const color = ACTION_COLOR[entry.action] || 'var(--text-dim)';
    const label = entry.action.replace(/_/g, ' ').toUpperCase();
    let detail = '';
    if (entry.detail) detail = entry.detail;
    else if (entry.target_username) detail = entry.target_username;

    return `<div style="display:grid;grid-template-columns:minmax(0,1.3fr) minmax(110px,.45fr) minmax(150px,.6fr);gap:10px;padding:10px 12px;background:var(--bg-surface);border:1px solid var(--border);border-radius:4px;align-items:start;">
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
        <div style="color:${color};font-weight:700;font-size:10px;letter-spacing:.8px;">${label}</div>
        <div style="color:var(--text-muted);font-size:11px;line-height:1.45;word-break:break-word;">${detail || 'No additional detail'}</div>
      </div>
      <div style="color:var(--text-dim);font-family:monospace;font-size:10px;word-break:break-word;">${actor}</div>
      <div style="color:var(--text-muted);font-family:monospace;font-size:10px;white-space:nowrap;">${timeStr}</div>
    </div>`;
  }).join('');
}

async function _loadAuditLog(targetEl = document.getElementById('utilityAuditEntries')) {
  const el = targetEl;
  if (!el) return;

  el.innerHTML = '<div style="color:var(--text-muted);font-size:11px;text-align:center;padding:18px 0;">Loading audit log…</div>';
  try {
    const resp = await authFetch('/api/audit-log?limit=100', { cache: 'no-store' });
    if (!resp.ok) {
      el.innerHTML = '<div style="color:var(--red);font-size:11px;text-align:center;padding:18px 0;">Could not load audit log.</div>';
      return;
    }
    const data = await resp.json();
    _renderAuditLogEntries(el, data.entries || []);
  } catch (_err) {
    el.innerHTML = '<div style="color:var(--red);font-size:11px;text-align:center;padding:18px 0;">Could not load audit log.</div>';
  }
}

function _openUtilityAuditModal() {
  if (state.currentUser?.role !== 'admin') return;

  _closeUtilityAuditModal();

  const overlay = document.createElement('div');
  overlay.id = 'utilityAuditOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:25010;background:rgba(6,8,11,.38);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:20px;';
  overlay.innerHTML = `
    <div id="utilityAuditDialog" style="width:min(980px,calc(100vw - 24px));max-height:min(78vh,900px);background:var(--bg-panel);border:1px solid var(--border-hi);border-radius:8px;box-shadow:0 20px 60px rgba(0,0,0,.45);padding:18px;display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
          <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:var(--text-muted);">AUDIT LOG</div>
          <div style="font-size:13px;line-height:1.5;color:var(--text-primary);">Recent authentication and user-management activity.</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button id="utilityAuditRefresh" type="button" style="height:34px;padding:0 12px;background:var(--bg-raised);color:var(--text-primary);border:1px solid var(--border);border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;">REFRESH</button>
          <button id="utilityAuditClose" type="button" style="height:34px;padding:0 12px;background:transparent;color:var(--text-primary);border:1px solid var(--border);border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.8px;cursor:pointer;">CLOSE</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:minmax(0,1.3fr) minmax(110px,.45fr) minmax(150px,.6fr);gap:10px;padding:0 12px 6px 12px;color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;">
        <div>Action</div>
        <div>Actor</div>
        <div>Timestamp</div>
      </div>
      <div id="utilityAuditEntries" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:2px;"></div>
    </div>`;

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) _closeUtilityAuditModal();
  });

  document.body.appendChild(overlay);

  document.getElementById('utilityAuditClose')?.addEventListener('click', _closeUtilityAuditModal);
  document.getElementById('utilityAuditRefresh')?.addEventListener('click', () => _loadAuditLog());

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      _closeUtilityAuditModal();
    }
  };
  overlay.addEventListener('keydown', onKeyDown);
  overlay.tabIndex = -1;
  overlay.focus();

  _loadAuditLog();
}

async function _loadUserManagementPanel() {
  const authEl = document.getElementById('utility-auth');
  if (!authEl) return;

  const currentUser = state.currentUser;
  if (!currentUser) {
    authEl.innerHTML = '<div style="color:var(--text-muted);">Sign in to manage users.</div>';
    return;
  }

  if (currentUser.role !== 'admin') {
    authEl.innerHTML = `
      <div style="display:grid;grid-template-columns:140px 1fr;gap:8px;align-items:center;">
        <div style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">SIGNED IN AS</div>
        <div style="color:var(--text-primary);font-family:monospace;">${currentUser.display_name || currentUser.username} (${currentUser.role})</div>
      </div>
      <div style="color:var(--text-muted);line-height:1.6;">Only administrators can create and review users.</div>`;
    return;
  }

  try {
    const [usersResp, rolesResp] = await Promise.all([
      authFetch('/api/auth/users', { cache: 'no-store' }),
      authFetch('/api/auth/roles', { cache: 'no-store' }),
    ]);
    const usersData = usersResp.ok ? await usersResp.json() : { users: [] };
    const rolesData = rolesResp.ok ? await rolesResp.json() : { roles: [] };
    const roles = rolesData.roles || [];
    const users = usersData.users || [];

    authEl.innerHTML = `
      <div style="display:grid;grid-template-columns:140px 1fr;gap:8px;align-items:center;">
        <div style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">ADMIN</div>
        <div style="color:var(--text-primary);font-family:monospace;">${currentUser.display_name || currentUser.username}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(users.length ? users : []).map(user => `
          <div style="display:grid;grid-template-columns:1.6fr .8fr .7fr auto;gap:8px;padding:8px 10px;background:var(--bg-surface);border:1px solid var(--border);border-radius:3px;align-items:center;">
            <div>
              <div style="color:var(--text-primary);font-weight:600;">${user.display_name || user.username}</div>
              <div style="color:var(--text-muted);font-family:monospace;font-size:10px;">${user.username}</div>
            </div>
            <div style="color:var(--text-dim);text-transform:uppercase;font-size:10px;letter-spacing:1px;">${user.role}</div>
            <div style="color:${user.is_active ? 'var(--green)' : 'var(--red)'};font-size:10px;font-weight:700;letter-spacing:1px;">${user.is_active ? 'ACTIVE' : 'DISABLED'}</div>
            ${user.role === 'admin' ? '<div style="width:28px;height:28px;"></div>' : `<button type="button" class="utility-user-delete-btn" data-user-id="${user.id}" style="height:28px;width:28px;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:1px solid var(--border);border-radius:4px;color:var(--text-dim);cursor:pointer;transition:color .16s ease,border-color .16s ease,box-shadow .16s ease,transform .16s ease;" title="Delete ${user.display_name || user.username}"><i class="mdi mdi-trash-can-outline" style="font-size:15px;"></i></button>`}
          </div>
        `).join('') || '<div style="color:var(--text-muted);">No users found.</div>'}
      </div>
      <form id="utility-user-create-form" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:end;">
        <label style="display:flex;flex-direction:column;gap:4px;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">FIRST NAME</span>
          <input id="utility-user-first-name" type="text" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 10px;">
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">LAST NAME</span>
          <input id="utility-user-last-name" type="text" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 10px;">
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">USERNAME</span>
          <input id="utility-user-name" type="text" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 10px;">
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;position:relative;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">PASSWORD</span>
          <input id="utility-user-password" type="password" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 32px 0 10px;">
          <i class="mdi auth-field-icon" id="utilityUserPasswordIcon" style="right:10px;bottom:8px;"></i>
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">ROLE</span>
          <select id="utility-user-role" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 10px;">
            ${roles.map(role => `<option value="${role.name}">${role.name}</option>`).join('')}
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;position:relative;">
          <span style="color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:1px;">RE-ENTER PASSWORD</span>
          <input id="utility-user-password-confirm" type="password" style="height:34px;background:var(--bg-raised);border:1px solid var(--border);border-radius:3px;color:var(--text-primary);padding:0 32px 0 10px;">
          <i class="mdi auth-field-icon" id="utilityUserPasswordConfirmIcon" style="right:10px;bottom:8px;"></i>
        </label>
        <div style="display:flex;align-items:end;justify-content:flex-end;">
          <button type="submit" style="height:34px;padding:0 14px;background:var(--amber);color:#000;border:none;border-radius:3px;font-size:11px;font-weight:700;letter-spacing:1px;cursor:pointer;">CREATE</button>
        </div>
      </form>
      <div id="utility-user-feedback" style="font-size:11px;color:var(--text-muted);"></div>`;

    document.getElementById('utility-user-create-form')?.addEventListener('submit', _createUtilityUser);
    document.getElementById('utility-user-password')?.addEventListener('input', _syncUtilityUserPasswordIndicators);
    document.getElementById('utility-user-password-confirm')?.addEventListener('input', _syncUtilityUserPasswordIndicators);
    document.querySelectorAll('.utility-user-delete-btn').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        btn.style.borderColor = 'var(--red)';
        btn.style.color = 'var(--red)';
        btn.style.boxShadow = '0 0 0 2px rgba(255,77,77,.14), 0 0 14px rgba(255,77,77,.22)';
        btn.style.transform = 'translateY(-1px)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.borderColor = 'var(--border)';
        btn.style.color = 'var(--text-dim)';
        btn.style.boxShadow = 'none';
        btn.style.transform = 'none';
      });
      btn.addEventListener('click', () => {
        const userId = Number(btn.getAttribute('data-user-id') || 0);
        const targetUser = users.find((u) => Number(u.id) === userId);
        if (!targetUser) return;
        _openUtilityDeleteModal(targetUser);
      });
    });
  } catch (_err) {
    authEl.innerHTML = '<div style="color:var(--red);">Could not load user management.</div>';
  }
}

function _syncUtilityUserPasswordIndicators() {
  const password = document.getElementById('utility-user-password')?.value || '';
  const confirm = document.getElementById('utility-user-password-confirm')?.value || '';
  const passIcon = document.getElementById('utilityUserPasswordIcon');
  const confirmIcon = document.getElementById('utilityUserPasswordConfirmIcon');

  if (typeof setFieldIcon === 'function') {
    setFieldIcon(passIcon, password ? 'valid' : '');
    setFieldIcon(confirmIcon, !confirm ? '' : password === confirm ? 'valid' : 'invalid');
  }
}

async function _createUtilityUser(event) {
  event.preventDefault();
  const feedbackEl = document.getElementById('utility-user-feedback');
  const firstName = document.getElementById('utility-user-first-name')?.value.trim() || '';
  const lastName = document.getElementById('utility-user-last-name')?.value.trim() || '';
  const username = document.getElementById('utility-user-name')?.value.trim() || '';
  const password = document.getElementById('utility-user-password')?.value || '';
  const passwordConfirm = document.getElementById('utility-user-password-confirm')?.value || '';
  const role = document.getElementById('utility-user-role')?.value || 'guest';

  if (!firstName || !lastName || !username || !password) {
    if (feedbackEl) feedbackEl.textContent = 'First name, last name, username, and password are required.';
    return;
  }

  if (password !== passwordConfirm) {
    if (feedbackEl) feedbackEl.textContent = 'Passwords do not match.';
    return;
  }

  try {
    const resp = await authFetch('/api/auth/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ first_name: firstName, last_name: lastName, username, password, role }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (feedbackEl) feedbackEl.textContent = data.detail || 'Could not create user.';
      return;
    }
    if (feedbackEl) feedbackEl.textContent = `Created ${data.user.username}.`;
    document.getElementById('utility-user-create-form')?.reset();
    await _loadUserManagementPanel();
  } catch (_err) {
    if (feedbackEl) feedbackEl.textContent = 'Could not create user.';
  }
}

function _getSoloCfg() {
  const src = state.soloConfig || {};
  return {
    mode: src.mode || 'normal',
    dim_level: Number(src.dim_level ?? -12),
    mono: !!src.mono,
    flip: !!src.flip,
    tap: src.tap || 'ch',
  };
}

function refreshSoloConfigUI() {
  const cfg = _getSoloCfg();
  const modeEl = document.getElementById('utilSoloMode');
  const dimEl = document.getElementById('utilSoloDim');
  const dimValEl = document.getElementById('utilSoloDimVal');
  const tapEl = document.getElementById('utilSoloTap');
  const statusEl = document.getElementById('utilSoloStatus');
  if (!modeEl || !dimEl || !dimValEl || !tapEl) return;

  modeEl.value = cfg.mode;
  dimEl.value = String(Math.max(-40, Math.min(0, Math.round(cfg.dim_level))));
  dimValEl.textContent = `${dimEl.value} dB`;
  tapEl.value = cfg.tap;

  if (statusEl) {
    statusEl.textContent = `Mode ${cfg.mode.toUpperCase()} · Tap ${cfg.tap.toUpperCase()} · Mono ${cfg.mono ? 'ON' : 'OFF'} · Flip ${cfg.flip ? 'ON' : 'OFF'}`;
  }
}

function _sendSoloConfigPatch(patch) {
  state.soloConfig = Object.assign({}, _getSoloCfg(), patch || {});
  refreshSoloConfigUI();
  if (!state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ type: 'solo_config', strip: 'cfg', value: patch }));
}

function setSoloMode(mode) {
  _sendSoloConfigPatch({ mode });
}

function setSoloDim(dim) {
  const v = Number(dim);
  _sendSoloConfigPatch({ dim_level: Number.isFinite(v) ? v : -12 });
}

function setSoloTap(tap) {
  _sendSoloConfigPatch({ tap });
}

function refreshSoloConfigFromWing() {
  sendOSC('/cfg/solo/$dim', null);
  sendOSC('/cfg/solo/$mono', null);
  sendOSC('/cfg/solo/$flip', null);
  sendOSC('/cfg/solo/$srcsolo', null);
}

window.refreshSoloConfigUI = refreshSoloConfigUI;
window.setSoloMode = setSoloMode;
window.setSoloDim = setSoloDim;
window.setSoloTap = setSoloTap;
window.refreshSoloConfigFromWing = refreshSoloConfigFromWing;

function renderMetersView() {
  const container = document.getElementById('metersContainer');
  if (!container) return;

  const currentGroup = window._currentMeterGroup || 'all';

  // Helper: build one VU bar (stereo pair with label)
  function stereoMeterPair(key, stripName, shortLabel, height, accent) {
    const lvlL = (meterTargets[key] || meterTargets[`${key}-L`] || 0) * 100;
    const lvlR = (meterTargets[`${key}-r`] || meterTargets[`${key}-R`] || 0) * 100;
    return `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
      <div style="font-size:8px;font-weight:700;color:var(--text-muted);letter-spacing:0.5px;height:10px;">${shortLabel}</div>
      <div style="display:flex;gap:2px;">
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
          <div style="width:11px;height:${height}px;background:var(--meter-bg);border-radius:2px;
            border:1px solid var(--border);overflow:hidden;display:flex;align-items:flex-end;">
            <div id="mv-${key}-L" style="width:100%;height:${lvlL}%;
              background:linear-gradient(to top,${accent} 0%,${accent} 70%,var(--amber) 85%,var(--red) 100%);
              transition:height .04s linear;"></div>
          </div>
          <div style="font-size:7px;color:var(--text-muted);text-align:center;width:11px;">L</div>
        </div>
        <div style="width:2px;"></div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
          <div style="width:11px;height:${height}px;background:var(--meter-bg);border-radius:2px;
            border:1px solid var(--border);overflow:hidden;display:flex;align-items:flex-end;">
            <div id="mv-${key}-R" style="width:100%;height:${lvlR}%;
              background:linear-gradient(to top,${accent} 0%,${accent} 70%,var(--amber) 85%,var(--red) 100%);
              transition:height .04s linear;"></div>
          </div>
          <div style="font-size:7px;color:var(--text-muted);text-align:center;width:11px;">R</div>
        </div>
      </div>
    </div>`;
  }

  // Build a section with meters, max 16 per row
  function buildSection(sectionLabel, strips, key, shortLabelFn, height, accent) {
    if (strips.length === 0) return '';
    
    const metersHTML = [];
    for (let i = 0; i < strips.length; i += 16) {
      const row = strips.slice(i, i + 16);
      const rowMeters = row.map(strip => {
        const meterKey = `${key}-${strip.id}`;
        const shortLabel = shortLabelFn(strip.id);
        return stereoMeterPair(meterKey, strip.name, shortLabel, height, accent);
      }).join('');
      metersHTML.push(`<div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;">${rowMeters}</div>`);
    }
    
    return `<div style="display:flex;flex-direction:column;gap:12px;">
      <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:var(--text-dim);">${sectionLabel}</div>
      <div style="display:flex;flex-direction:column;gap:8px;">${metersHTML.join('')}</div>
      <div style="height:1px;background:var(--border);margin-top:8px;"></div>
    </div>`;
  }

  const sections = [
    { group: 'channels', name: 'CHANNELS', strips: state.channels, key:'ch',   labelFn: (id) => `CH${id}`, height:140, accent:'var(--orange)' },
    { group: 'aux',      name: 'AUXILIARY INPUTS', strips: state.aux,      key:'aux',  labelFn: (id) => `AUX${id}`, height:140, accent:'var(--blue)'   },
    { group: 'buses',    name: 'MIX BUSES', strips: state.buses,    key:'bus',  labelFn: (id) => `B${id}`, height:140, accent:'var(--cyan)'   },
    { group: 'mains',    name: 'MAIN OUTPUTS', strips: state.mains,    key:'main', labelFn: (id) => `M${id}`, height:140, accent:'var(--red)'    },
    { group: 'matrix',   name: 'MATRIX', strips: state.matrix,   key:'mtx',  labelFn: (id) => `MX${id}`, height:140, accent:'var(--green)'  },
  ];

  // Filter sections based on current group
  let visibleSections;
  if (currentGroup === 'all') {
    visibleSections = sections;
  } else {
    visibleSections = sections.filter(s => s.group === currentGroup);
  }

  const html = visibleSections
    .map(sec => buildSection(sec.name, sec.strips, sec.key, sec.labelFn, sec.height, sec.accent))
    .join('');
  
  container.innerHTML = html;
  state._metersViewActive = true;
}

// Switch meter group tab
function switchMeterGroup(group) {
  window._currentMeterGroup = group;
  
  // Update tab styling
  document.querySelectorAll('.meter-tab').forEach(tab => {
    const isActive = tab.dataset.group === group;
    tab.style.color = isActive ? 'var(--text-dim)' : 'var(--text-muted)';
  });
  
  // Re-render meters view
  renderMetersView();
}

// ── THEME TOGGLE — cycles: dark → mid → light → dark ──────────────────────────
// Themes: 'dark' (default), 'mid' (medium grey), 'light'
const THEMES = ['dark', 'mid', 'light'];

function _currentTheme() {
  const root = document.documentElement;
  if (root.classList.contains('light')) return 'light';
  if (root.classList.contains('mid'))   return 'mid';
  return 'dark';
}

function toggleTheme() {
  const cur   = _currentTheme();
  const next  = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  const root  = document.documentElement;
  root.classList.remove('dark', 'mid', 'light');
  if (next !== 'dark') root.classList.add(next);
  _applyThemeIcon(next);
  if (typeof _csSection !== 'undefined' && _csSection === 'home' && typeof _csHomeTab !== 'undefined' && _csHomeTab === 'icon-color') {
    const body = document.getElementById('csHomeBody');
    if (body && typeof _csRenderHomeIconColor === 'function' && typeof _csGetStrip === 'function') {
      _csRenderHomeIconColor(body, _csGetStrip() || {});
    }
  }
  try { localStorage.setItem('wing-theme', next); } catch(e) {}
}

function _applyThemeIcon(theme) {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;
  // Tooltip cycles with the theme
  const labels = { dark: 'Dark  →  Switch to Mid Grey', mid: 'Mid Grey  →  Switch to Light', light: 'Light  →  Switch to Dark' };
  btn.title = labels[theme] || 'Toggle theme';
  // Highlight the active segment
  const segSun  = document.getElementById('iconSegSun');
  const segMid  = document.getElementById('iconSegMid');
  const segMoon = document.getElementById('iconSegMoon');
  if (segSun)  segSun.style.opacity  = theme === 'light' ? '1' : '0.35';
  if (segMid)  segMid.style.opacity  = theme === 'mid'   ? '1' : '0.35';
  if (segMoon) segMoon.style.opacity = theme === 'dark'  ? '1' : '0.35';
}

// Apply saved theme on load (before first paint)
(function() {
  try {
    const saved = localStorage.getItem('wing-theme');
    const root  = document.documentElement;
    if (saved === 'light') root.classList.add('light');
    else if (saved === 'mid') root.classList.add('mid');
    // dark is the default — no class needed
  } catch(e) {}
})();

// Apply icon state after DOM ready (called from init)
function initThemeIcon() {
  _applyThemeIcon(_currentTheme());
}
// selectLayer is now defined above in the mixer model section