const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createNotifier() {
  const storage = new Map();
  const requests = [];
  const timers = [];
  const context = vm.createContext({
    state: {currentUser: {role: 'admin'}, recording: false},
    window: {addEventListener() {}, confirm: () => true},
    document: {addEventListener() {}, getElementById: () => null},
    localStorage: {getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k)},
    console, setTimeout: f => timers.push(f), setInterval() {}, clearInterval() {},
    authFetch: async (url, options) => {
      requests.push({url, options});
      return {ok: true, json: async () => ({current_version: '2.4.9', has_update: true, updater_available: true,
        release: {version: '2.5.0', release_notes: 'New release'}})};
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'static', 'js', 'notifier.js'), 'utf8'), context);
  return {context, storage, requests, timers};
}

test('release checks use the authenticated backend and do not fetch archives', async () => {
  const {context, requests} = createNotifier();
  const result = await context.checkForUpdates();
  assert.equal(result.hasUpdate, true);
  assert.equal(requests[0].url, '/api/system/updates');
  assert.equal(vm.runInContext('NOTIFIER.notifications[0].downloadUrl', context), undefined);
});

test('recording and declined confirmation never queue deployment', async () => {
  const {context, requests} = createNotifier();
  await context.checkForUpdates();
  const id = vm.runInContext('NOTIFIER.notifications[0].id', context);
  requests.length = 0;
  context.state.recording = true;
  await context.window.performUpdate(id);
  assert.equal(requests.length, 0);
  context.state.recording = false;
  context.window.confirm = () => false;
  await context.window.performUpdate(id);
  assert.equal(requests.length, 0);
});

test('queued update is not reported as installed and sends only version and confirmation', async () => {
  const {context, requests, storage} = createNotifier();
  await context.checkForUpdates();
  const id = vm.runInContext('NOTIFIER.notifications[0].id', context);
  context.authFetch = async (url, options) => {
    requests.push({url, options});
    return {ok: true, json: async () => ({job: {id: 'job1', status: 'queued', message: 'Queued', version: '2.5.0'}})};
  };
  await context.window.performUpdate(id);
  await new Promise(resolve => setImmediate(resolve));
  const request = requests.find(r => r.options?.method === 'POST');
  assert.deepEqual(JSON.parse(request.options.body), {version: '2.5.0', confirmed: true});
  assert.ok(storage.has('updateJob'));
  assert.equal(vm.runInContext("NOTIFIER.notifications.some(n => n.title === 'Update verified')", context), false);
  assert.equal(context.escapeNotificationText('<script>'), '&lt;script&gt;');
});

test('Update Now is offered only when the updater exists and nothing is recording', async () => {
  const {context} = createNotifier();
  await context.checkForUpdates();
  const labels = () => vm.runInContext('notificationActions(NOTIFIER.notifications[0])', context).map(a => a.label).join(',');
  assert.equal(labels(), 'Update Now,Dismiss');
  context.state.recording = true;
  assert.equal(labels(), 'Dismiss');
  context.state.recording = false;
  vm.runInContext('NOTIFIER.notifications[0].updaterAvailable = false', context);
  assert.equal(labels(), 'Dismiss');
});

test('update progress checklist follows the job status', () => {
  const {context} = createNotifier();
  const steps = s => vm.runInContext(`updateStepStates('${s}').join(',')`, context);
  assert.equal(steps('pulling'), 'active,pending,pending,pending');
  assert.equal(steps('deploying'), 'done,active,pending,pending');
  assert.equal(steps('verifying'), 'done,done,active,pending');
  assert.equal(steps('succeeded'), 'done,done,done,done');
});
