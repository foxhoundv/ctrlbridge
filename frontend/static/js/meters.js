// CtrlBridge v2027.01.01g — Meter Animation, EQ Drawing Helpers
// ── METER STATE & ANIMATION ──────────────────────────────────────────────────
// Meter values come from the Wing via WebSocket (fader positions + subscription).
// We smooth-interpolate toward target values each animation frame.
const meterTargets = {};  // { "1": 0.75, ... } keyed by 1-based channel number

const METER_ZONE_DEFAULTS = {
  minDb: -60,
  maxDb: 10,
  yellowDb: -22,
  redDb: 0,
};

function _clampMeter(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Decode signed 16-bit big-endian meter values used by Wing meter collections.
function wingDecodeSignedInt16BE(byteHi, byteLo) {
  const u = ((Number(byteHi) & 0xff) << 8) | (Number(byteLo) & 0xff);
  return (u & 0x8000) ? (u - 0x10000) : u;
}

// Generic 1/256 dB conversion (most meter/gain values).
function wingDbFromRaw1256(rawValue) {
  return Number(rawValue) / 256;
}

// FX band gain reduction conversion: dB = raw * 6.0 / 2048.
function wingFxBandGainReductionDb(rawValue) {
  return Number(rawValue) * 6.0 / 2048;
}

function meterPercentFromDb(db, minDb, maxDb) {
  if (!Number.isFinite(db) || !Number.isFinite(minDb) || !Number.isFinite(maxDb) || maxDb <= minDb) {
    return 0;
  }
  const n = (db - minDb) / (maxDb - minDb);
  return _clampMeter(n, 0, 1) * 100;
}

function applyMeterZoneThresholdsFromDb(config = {}) {
  const minDb = Number.isFinite(config.minDb) ? config.minDb : METER_ZONE_DEFAULTS.minDb;
  const maxDb = Number.isFinite(config.maxDb) ? config.maxDb : METER_ZONE_DEFAULTS.maxDb;
  const yellowDb = Number.isFinite(config.yellowDb) ? config.yellowDb : METER_ZONE_DEFAULTS.yellowDb;
  const redDb = Number.isFinite(config.redDb) ? config.redDb : METER_ZONE_DEFAULTS.redDb;

  const yellowPct = meterPercentFromDb(yellowDb, minDb, maxDb);
  const redPct = meterPercentFromDb(redDb, minDb, maxDb);
  const safeYellow = _clampMeter(yellowPct, 0, 100);
  const safeRed = _clampMeter(Math.max(redPct, safeYellow), 0, 100);

  const rootStyle = document?.documentElement?.style;
  if (!rootStyle) return;
  rootStyle.setProperty('--meter-yellow-start', `${safeYellow.toFixed(2)}%`);
  rootStyle.setProperty('--meter-red-start', `${safeRed.toFixed(2)}%`);
}

// Initialize Wing-like defaults: yellow around -22 dB, red at 0 dB.
applyMeterZoneThresholdsFromDb();

// Expose utilities for local calibration/debugging from browser console.
window.applyMeterZoneThresholdsFromDb = applyMeterZoneThresholdsFromDb;
window.wingDecodeSignedInt16BE = wingDecodeSignedInt16BE;
window.wingDbFromRaw1256 = wingDbFromRaw1256;
window.wingFxBandGainReductionDb = wingFxBandGainReductionDb;

function applyMeterValues(levels) {
  // levels keys from backend:
  //   "ch-1"       → output_L VU level (0.0–1.0)
  //   "ch-1-r"     → output_R VU level
  //   "ch-1-in"    → input_L level (pre-fader)
  //   "ch-1-gate"  → gate state (0 or 1)
  //   "ch-1-dyn"   → dyn/comp state (0 or 1)
  if (!levels || Object.keys(levels).length === 0) return;

  // Mark that real hardware data is now flowing
  _metersHaveLiveData = true;

  const smap = {ch:'channels', aux:'aux', bus:'buses', main:'mains', mtx:'matrix', matrix:'matrix'};
  const stripAlias = { matrix: 'mtx' };

  Object.entries(levels).forEach(([key, val]) => {
    const clamped = Math.max(0, Math.min(1, val));
    const normKey = String(key).trim();
    const parts   = normKey.split('-');
    const rawStripKey = parts[0];
    const stripKey = stripAlias[rawStripKey] || rawStripKey;
    const suffixRaw = parts.length > 2 ? parts[parts.length - 1] : null;
    const suffix  = suffixRaw ? suffixRaw.toLowerCase() : null;

    if (suffix === 'gate' || suffix === 'dyn') {
      // LED state
      const id = parseInt(parts[1]);
      const arr = smap[rawStripKey] ? state[smap[rawStripKey]] : (smap[stripKey] ? state[smap[stripKey]] : null);
      const strip    = arr ? arr[id - 1] : null;
      if (suffix === 'gate' && strip) {
        // Prefer configured ON/OFF state; fallback to activity if unavailable.
        strip.gateActive = (strip.gate && typeof strip.gate.on !== 'undefined')
          ? !!strip.gate.on
          : val > 0;
        document.getElementById(`led-gate-${stripKey}-${id}`)
          ?.classList.toggle('gate-active', strip.gateActive);
      } else if (suffix === 'dyn' && strip) {
        // Prefer configured ON/OFF state; fallback to activity if unavailable.
        strip.dynActive = (strip.dyn && typeof strip.dyn.on !== 'undefined')
          ? !!strip.dyn.on
          : val > 0;
        document.getElementById(`led-dyn-${stripKey}-${id}`)
          ?.classList.toggle('dyn-active', strip.dynActive);
      }
    } else if (suffix === 'in') {
      // Pre-fader input level — store in meterTargets with -in suffix for future use
      meterTargets[`${stripKey}-${parts[1]}-in`] = clamped;
    } else {
      // Primary output_L or output_R — both go into meterTargets
      // animateMeters reads ch-N for left and ch-N-r for right
      const rightSuffix = suffix === 'r' ? '-r' : '';
      meterTargets[`${stripKey}-${parts[1]}${rightSuffix}`] = clamped;
    }
  });
}

// Track whether we have received at least one real meter packet from Wing
let _metersHaveLiveData = false;

const METER_LED_COUNT = 17;

// clip-path that reveals only the LEDs whose threshold the level (0..1) has reached.
function ledClipPath(level, horizontal) {
  const lit = Math.max(0, Math.min(METER_LED_COUNT, Math.floor((Number(level) || 0) * METER_LED_COUNT + 1e-6)));
  const off = ((METER_LED_COUNT - lit) / METER_LED_COUNT) * 100;
  return { lit, clip: horizontal ? `inset(0 ${off}% 0 0)` : `inset(${off}% 0 0 0)` };
}

function setLedMeter(el, level, horizontal) {
  if (!el) return;
  const { lit, clip } = ledClipPath(level, horizontal);
  if (el._lit === lit) return;
  el._lit = lit;
  el.style.clipPath = clip;
}

function animateMeters() {
  const layer = LAYERS[state.currentLayer];
  if (!layer) { requestAnimationFrame(animateMeters); return; }

  const start      = activeTabIndex * layer.tabSize;
  let meterEntries;

  if (layer.isCustom) {
    const slots = state.userCustomLayouts[layer.customKey] || [];
    const pageSlots = slots.slice(start, start + layer.tabSize);
    meterEntries = pageSlots
      .map((entry) => {
        if (!entry) return null;
        const stripType = String(entry.strip_type || '').toLowerCase();
        const id = Number(entry.id || 0);
        const arr = typeof _stripArrayByType === 'function' ? _stripArrayByType(stripType) : null;
        const strip = arr ? arr[id - 1] : null;
        if (!strip) return null;
        return {
          strip,
          key: `${stripType}-${id}`,
          color: (typeof _stripColorByType === 'function') ? _stripColorByType(stripType) : layer.color,
        };
      })
      .filter(Boolean);
  } else {
    const allStrips = layer.strips();
    const page = allStrips.slice(start, start + layer.tabSize);
    meterEntries = page.map((strip) => ({
      strip,
      key: `${layer.stripType}-${strip.id}`,
      color: layer.color,
    }));
  }

  const wingConnected = state.ws && state.ws.readyState === 1;

  meterEntries.forEach((entry) => {
    const ch = entry.strip;
    const chKey = entry.key;
    let target;

    if (_metersHaveLiveData && meterTargets[chKey] !== undefined) {
      // Live hardware level from Wing binary meter engine
      target = meterTargets[chKey];
    } else if (!wingConnected) {
      // Wing offline — show gentle fake animation so strips look alive
      const t = Date.now() / 1000;
      target = ch.muted ? 0 : ch.fader * (0.45 + 0.28 * Math.sin(t * 1.9 + ch.id * 0.7));
    } else {
      // Connected but meter data not yet flowing — decay to zero
      target = 0;
    }

    // Smooth interpolation tuned for lower perceived lag.
    const current = ch.meter[0] || 0;
    const diff    = target - current;
    ch.meter[0]   = current + diff * (diff > 0 ? 0.72 : 0.22);

    const fl = document.getElementById(`fill-l-${chKey}`);
    setLedMeter(fl, ch.meter[0]);

    // Right channel — smooth the same way using ch.meter[1]
    const rKey    = `${chKey}-r`;
    const rTarget = (_metersHaveLiveData && meterTargets[rKey] !== undefined)
      ? meterTargets[rKey] : ch.meter[0];
    const rCurrent = ch.meter[1] || 0;
    const rDiff    = rTarget - rCurrent;
    ch.meter[1]    = rCurrent + rDiff * (rDiff > 0 ? 0.72 : 0.22);
    const fr = document.getElementById(`fill-r-${chKey}`);
    setLedMeter(fr, ch.meter[1]);

    // Clip LEDs — light when either channel peaks above -1 dBFS (≈ 0.983)
    const clipping = ch.meter[0] > 0.983 || ch.meter[1] > 0.983;
    ch.clip[0] = clipping;
    document.getElementById(`clip-l-${chKey}`)?.classList.toggle('active', clipping);
    document.getElementById(`clip-r-${chKey}`)?.classList.toggle('active', clipping);

    // EQ mini canvas
    const eqC = document.getElementById(`eq-mini-${chKey}`);
    if (eqC) drawEqMini(eqC, ch.eqBands, entry.color);
  });

  // Meters view — update all visible mv-* bars directly from live targets
  if (state._metersViewActive) {
    Object.entries(meterTargets).forEach(([key, val]) => {
      let elId = null;
      if (key.endsWith('-r')) {
        elId = `mv-${key.slice(0, -2)}-R`;
      } else if (!key.endsWith('-in') && !key.endsWith('-gate') && !key.endsWith('-dyn')) {
        elId = `mv-${key}-L`;
      }
      const el = elId ? document.getElementById(elId) : null;
      setLedMeter(el, val);
    });
  }

  // Channel settings panel meters (horizontal LEDs for the open strip)
  const csMeters = document.querySelectorAll('.led-fill[data-cs-meter]');
  if (csMeters.length && typeof _csStripType !== 'undefined') {
    const csKey = `${_csStripType}-${_csId}`;
    const csStrip = typeof _csGetStrip === 'function' ? _csGetStrip() : null;
    const liveL = _metersHaveLiveData ? meterTargets[csKey] : undefined;
    const liveR = _metersHaveLiveData ? meterTargets[`${csKey}-r`] : undefined;
    const lvlL = liveL !== undefined ? liveL : (csStrip?.meter?.[0] || 0);
    const lvlR = liveR !== undefined ? liveR : (liveL !== undefined ? liveL : (csStrip?.meter?.[1] ?? lvlL));
    csMeters.forEach((el) => setLedMeter(el, el.dataset.csMeter === 'R' ? lvlR : lvlL, true));
  }

  requestAnimationFrame(animateMeters);
}
// ── EQ DRAWING ───────────────────────────────────────
function drawEqMini(canvas, bands, color) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = color || 'var(--cyan)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let x = 0; x <= W; x++) {
    const freq = 20 * Math.pow(1000, x / W);
    const y = H/2 - getEqCurve(freq, bands) * (H / 30);
    x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
  // Zero line
  ctx.strokeStyle = 'rgba(255,255,255,.08)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, H/2); ctx.lineTo(W, H/2); ctx.stroke();
}

function getEqCurve(freq, bands) {
  // bands can be either:
  //   array of numbers [g0, g1, ...]  (legacy from eqBands)
  //   array of objects [{g, f, q}, ...]  (from Wing EQ data)
  let gain = 0;
  bands.forEach((band, i) => {
    let g, fc, q;
    if (typeof band === 'object' && band !== null) {
      g  = band.g || 0;
      fc = band.f || [100, 400, 2000, 8000][i] || 1000;
      q  = band.q || 0.7;
    } else {
      g  = band || 0;
      fc = [100, 400, 2000, 8000][i] || 1000;
      q  = 0.7;
    }
    if (g === 0) return;
    // Parametric EQ bell curve approximation
    const ratio = freq / fc;
    const bw    = q > 0 ? 1 / q : 1;
    gain += g / (1 + Math.pow(Math.log2(ratio) * bw, 2));
  });
  return gain;
}

function drawEqMain(bands) {
  const canvas = document.getElementById('eqCanvas');
  if (!canvas) return;
  canvas.width = canvas.offsetWidth || 280;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Grid
  ctx.strokeStyle = 'rgba(255,255,255,.04)';
  ctx.lineWidth = 1;
  [25, 50, 75].forEach(y => {
    ctx.beginPath(); ctx.moveTo(0, y/100*H); ctx.lineTo(W, y/100*H); ctx.stroke();
  });

  // Curve fill
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(0,212,212,.25)');
  grad.addColorStop(1, 'rgba(0,212,212,.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  for (let x = 0; x <= W; x++) {
    const freq = 20 * Math.pow(1000, x / W);
    const y = H/2 - getEqCurve(freq, bands) * (H / 30);
    x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();

  // Curve line
  ctx.strokeStyle = 'var(--cyan,#00d4d4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= W; x++) {
    const freq = 20 * Math.pow(1000, x / W);
    const y = H/2 - getEqCurve(freq, bands) * (H / 30);
    x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawDynGraph(thresh, ratio) {
  const canvas = document.getElementById('dynCanvas');
  if (!canvas) return;
  canvas.width = canvas.offsetWidth || 280;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const t = (thresh / -60) * W; // threshold x
  ctx.strokeStyle = 'rgba(255,255,255,.05)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(t, 0); ctx.lineTo(t, H); ctx.stroke();

  const grad = ctx.createLinearGradient(0, H, W, 0);
  grad.addColorStop(0, 'rgba(232,130,10,.1)');
  grad.addColorStop(1, 'rgba(232,130,10,.35)');
  ctx.fillStyle = grad;
  ctx.strokeStyle = 'var(--orange,#e8820a)';
  ctx.lineWidth = 2;
  // Fill
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(t, H - t);
  ctx.lineTo(W, H - t - (W - t) / ratio);
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();

  // Stroke line
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(t, H - t);
  ctx.lineTo(W, H - t - (W - t) / ratio);
  ctx.stroke();
}