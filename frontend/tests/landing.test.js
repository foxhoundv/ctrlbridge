const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadLanding() {
  const dir = path.join(__dirname, '..', 'static', 'js');
  const classes = new Set();
  const store = {};
  const context = vm.createContext({
    window: {},
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: {
      documentElement: { classList: { add: (c) => classes.add(c) } },
      addEventListener() {},
    },
  });
  for (const file of ['mixers.js', 'landing.js']) {
    vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), context, { filename: file });
  }
  return { api: context.window.CtrlLanding, registry: context.window.MIXER_REGISTRY, classes, store, storage: context.localStorage };
}

test('registry models reference existing images and only Wing is enabled', () => {
  const { registry } = loadLanding();
  const models = registry.flatMap((b) => b.models.map((m) => ({ ...m, brand: b.id })));
  for (const m of models) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', m.image.replace('/static/', 'static/'))), m.image);
    assert.ok(m.alt);
  }
  assert.equal(models.filter((m) => m.enabled).map((m) => `${m.brand}/${m.id}`).join(','), 'behringer/wing');
});

test('picker is shown for first-time visitors and skipped once a mixer is saved', () => {
  const { api, classes, storage } = loadLanding();
  assert.equal(api.shouldShowLanding(storage), true);
  assert.ok(classes.has('landing-active'));
  assert.equal(api.saveChoice(storage, 'behringer', 'wing'), true);
  assert.equal(api.shouldShowLanding(storage), false);
});

test('coming-soon or unknown models cannot be saved', () => {
  const { api, storage } = loadLanding();
  assert.equal(api.saveChoice(storage, 'behringer', 'x32'), false);
  assert.equal(api.saveChoice(storage, 'nope', 'wing'), false);
  assert.equal(api.shouldShowLanding(storage), true);
});

test('corrupt saved value falls back to picker; existing auth session skips it', () => {
  const { api, store, storage } = loadLanding();
  store['ctrlbridge-mixer'] = '{not json';
  assert.equal(api.shouldShowLanding(storage), true);
  store.auth_token = 'abc';
  assert.equal(api.shouldShowLanding(storage), false);
});
