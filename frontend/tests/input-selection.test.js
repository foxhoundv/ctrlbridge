const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createContext() {
  const sent = [];
  const buttons = Object.fromEntries(['inputSelectMain', 'inputSelectAlt', 'inputSelectSlider'].map(id => [id, {
    classes: new Set(),
    classList: { toggle(name, on) {
      if (on) buttons[id].classes.add(name);
      else buttons[id].classes.delete(name);
    } },
    setAttribute() {},
    disabled: false,
  }]));
  const state = {
    connected: true,
    currentUser: { role: 'admin' },
    inputAltSelected: null,
    ws: { readyState: 1, send: value => sent.push(JSON.parse(value)) },
    channels: Array.from({ length: 40 }, () => ({ in_alt_selected: false })),
    aux: [], buses: [], mains: [], matrix: [], dca: [],
    _currentView: 'home',
  };
  const context = vm.createContext({
    state, console, location: { hostname: 'localhost' },
    localStorage: { getItem: () => null },
    document: { getElementById: id => buttons[id] || null },
  });
  const js = path.join(__dirname, '..', 'static', 'js');
  vm.runInContext(fs.readFileSync(path.join(js, 'routing.js'), 'utf8'), context);
  const osc = fs.readFileSync(path.join(js, 'osc.js'), 'utf8').split('// ── CLOCK')[0];
  vm.runInContext(osc, context);
  context._routingRenderTab = () => {};
  return { context, state, sent, buttons };
}

test('switch follows console state and sends only authorized changes', () => {
  const { context, state, sent, buttons } = createContext();
  context.handleServerMessage({ type: 'input_select', alt_selected: true });
  assert.equal(state.inputAltSelected, true);
  assert.equal(buttons.inputSelectSlider.classes.has('alt-selected'), true);
  assert.equal(buttons.inputSelectMain.disabled, false);
  context.selectInputSource(false);
  context.selectInputSource(true);
  assert.deepEqual(sent[0], { type: 'osc', path: '/io/altsw', value: 0 });
  assert.deepEqual(sent[1], { type: 'osc', path: '/io/altsw', value: 1 });
  state.currentUser = { role: 'guest', permissions: {} };
  context.renderInputSelect();
  assert.equal(buttons.inputSelectAlt.disabled, true);
  context.selectInputSource(false);
  assert.equal(sent.length, 2);
});

test('slider follows confirmed state and hides its thumb when unknown', () => {
  const { context, state, sent, buttons } = createContext();
  context.handleServerMessage({ type: 'input_select', alt_selected: false });
  context.selectInputSource(true);
  assert.equal(sent.length, 1);
  assert.equal(buttons.inputSelectSlider.classes.has('alt-selected'), false);
  context.handleServerMessage({ type: 'input_select', alt_selected: true });
  assert.equal(buttons.inputSelectSlider.classes.has('alt-selected'), true);
  state.inputAltSelected = null;
  context.renderInputSelect();
  assert.equal(buttons.inputSelectSlider.classes.has('unknown'), true);
  assert.equal(buttons.inputSelectMain.disabled, true);
  assert.equal(buttons.inputSelectAlt.disabled, true);
});
test('routing writes the active patch and refuses an unknown selection', () => {
  const { context, state, sent } = createContext();
  state.channels[0].in_alt_selected = true;
  vm.runInContext("_routingState.chUnlockOn = true; _routingState.chTabSelectedCh = 1; _routingState.chTabPickerGroup = 'USB';", context);
  context._routingChAssign(1);
  assert.equal(sent[0].path, '/ch/1/in/conn/altgrp');
  assert.equal(sent[1].path, '/ch/1/in/conn/altin');
  state.channels[0].in_alt_selected = null;
  sent.length = 0;
  context._routingChAssign(2);
  assert.equal(sent.length, 0);
});
