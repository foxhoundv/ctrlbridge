const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createWizard() {
  const elements = {};
  const element = id => elements[id] ||= {
    value: '', textContent: '', innerHTML: '', className: '',
    style: {}, disabled: false, classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, appendChild() {},
  };
  element('wiz-ip').value = 'wing';
  element('wiz-port').value = '2223';
  element('wiz-sr').value = '48000';
  const context = vm.createContext({
    state: { currentUser: { role: 'admin' }, recording: false },
    document: {
      getElementById: element, querySelector: () => null,
      querySelectorAll: () => [], createElement: () => element('created'),
    },
    window: { addEventListener() {} }, console, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, json: async () => ({
      sample_rate: 44100, clock_source: 'INT', recording: false,
    }) }),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'static', 'js', 'wizard.js'), 'utf8'), context);
  return { context, elements, element };
}

test('detects console rate, warns on change and locks while recording', async () => {
  const { context, element } = createWizard();
  await context.detectWizardSampleRate();
  assert.equal(element('wiz-sr').value, '44100');
  assert.equal(element('wiz-sr').disabled, false);
  element('wiz-sr').value = '48000';
  context.updateWizardSampleRate();
  assert.equal(element('wiz-sr-warning').style.display, 'block');
  context.state.recording = true;
  context.updateWizardSampleRate();
  assert.equal(element('wiz-sr').disabled, true);
});

test('step five does not apply until Close, and failed apply does not close', async () => {
  const { context, element } = createWizard();
  let calls = 0;
  context.applyConfig = async () => { calls++; return false; };
  vm.runInContext('WIZ.step = 3', context);
  context.wizNav(1);
  assert.equal(calls, 0);
  await context.completeWizard();
  assert.equal(calls, 1);
  assert.equal(element('wizNext').disabled, false);
});

test('unreachable console leaves rate disabled', async () => {
  const { context, element } = createWizard();
  context.fetch = async () => { throw new Error('unreachable'); };
  await context.detectWizardSampleRate();
  assert.equal(element('wiz-sr').disabled, true);
  assert.match(element('wiz-sr-status').textContent, /unreachable/);
});

test('cannot advance while detection is pending and ignores an old response', async () => {
  const { context, element } = createWizard();
  let resolve;
  context.fetch = () => new Promise(r => { resolve = r; });
  vm.runInContext('WIZ.step = 3', context);
  const pending = context.detectWizardSampleRate();
  assert.equal(element('wizNext').disabled, true);
  context.wizNav(1);
  assert.equal(vm.runInContext('WIZ.step', context), 3);
  context.wizNav(-1);
  resolve({ ok: true, json: async () => ({ sample_rate: 44100, clock_source: 'INT', recording: false }) });
  await pending;
  assert.equal(vm.runInContext('WIZ.detectedSampleRate', context), null);
});
