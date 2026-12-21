'use strict';
// Unit-test the browser controller against a small in-memory view and a mock API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
  const views = new Map(),
    requests = [];
  const nop = () => {};
  function view() {
    return {
      value: '',
      style: {},
      dataset: {},
      checked: false,
      hidden: false,
      innerHTML: '',
      textContent: '',
      append: nop,
      remove: nop,
      focus: nop,
      setAttribute: nop,
      replaceChildren: nop,
      insertAdjacentHTML: nop,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: nop,
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      classList: { add: nop, remove: nop, toggle: nop },
    };
  }
  function get(id) {
    if (!views.has(id)) views.set(id, view());
    return views.get(id);
  }
  const state = {
    apps: [],
    reminders: [],
    settings: {},
    cloud: { accounts: [], keys: {} },
    speech: { state: 'idle' },
  };
  const runtime = vm.createContext({
    document: {
      getElementById: get,
      createElement: view,
      body: view(),
      querySelector: () => view(),
      querySelectorAll: () => [],
      addEventListener: nop,
    },
    window: { addEventListener: nop },
    location: { hash: '' },
    sessionStorage: { getItem: () => 'test' },
    setTimeout: nop,
    clearTimeout: nop,
    setInterval: nop,
    fetch: async (url, opts) => {
      assert.match(url, /^\/api\/[a-z]+$/);
      const data = JSON.parse(opts.body),
        route = url.split('/').pop();
      requests.push({ route, data });
      let reply = {};
      if (route === 'state') reply = state;
      if (route === 'settings') state.settings = data;
      if (route === 'connect') {
        state.cloud.keys[data.provider] = 'test-connection';
        reply = { models: [{ id: 'test-model', name: 'Chat model' }], account: 'test-connection' };
      }
      if (route === 'cloudmodels')
        reply = { models: [{ id: 'test-model', name: 'Chat model' }], account: data.account };
      if (route === 'chat') reply = { kind: 'info', message: 'received' };
      return { ok: true, json: async () => JSON.parse(JSON.stringify(reply)) };
    },
  });
  const run = (expr) => vm.runInContext(expr, runtime);
  for (const f of ['voice.js', 'providers.js', 'app.js']) {
    run(fs.readFileSync(path.join(__dirname, '../ui/', f), 'utf8'));
  }
  return { run, requests, get, state };
}
async function selectProvider(ui, provider) {
  const { run, get } = ui;
  await run('refresh()');
  run("show('settings')");
  await run("providerAction('providerTab','" + provider + "')");
  get('providerKey').value = 'dummy test value';
  await run("providerAction('connectAI')");
  assert.equal(get('providerKey').value, '');
  assert.match(get('providerBody').innerHTML, /Use selected model/);
  get('providerModel').value = 'test-model';
  await run("providerAction('useAI')");
  assert.equal(run('pref.mode'), 'ai');
  assert.equal(run('pref.provider'), provider);
}
test('confirmation, context separation and switching providers', async () => {
  const ui = harness();
  const { run, requests, get } = ui;
  const chats = () => requests.filter((q) => q.route === 'chat');
  await selectProvider(ui, 'openai');
  await run("send('first message')");
  assert.equal(chats().length, 0);
  assert.match(get('modalbox').innerHTML, /Send to OpenAI/);
  get('rememberCloud').checked = true;
  await run('allowCloud()');
  assert.equal(chats().length, 1);
  assert.equal(chats()[0].data.useMemory, false);
  await run("send('second message')");
  assert.equal(chats().at(-1).data.conversation.length, 2);
  await selectProvider(ui, 'claude');
  await run("send('third message')");
  assert.equal(chats().length, 2);
  assert.match(get('modalbox').innerHTML, /Send to Anthropic/);
  await run('allowCloud()');
  assert.equal(chats()[2].data.conversation.length, 0);
  assert.equal(chats()[2].data.provider, 'claude');
  assert.equal(
    requests
      .filter((q) => q.route !== 'connect')
      .some((q) => JSON.stringify(q).includes('dummy test value')),
    false,
  );
});
test('screen and planning have separate gates even after approving ordinary chats', async () => {
  const ui = harness();
  const { run, get, requests } = ui;
  await selectProvider(ui, 'claude');
  get('rememberCloud').checked = true;
  await run("send('hello')");
  await run('allowCloud()');
  await run("send('explain',{context:'text',image:'pixels'})");
  assert.match(get('modalbox').innerHTML, /selected image/);
  assert.equal(requests.filter((q) => q.route === 'chat').length, 1);
  await run('closeModal()');
  await run("send('open calculator',null,false,true)");
  assert.match(get('modalbox').innerHTML, /installed app list stays/);
  await run('closeModal()');
  assert.equal(requests.filter((q) => q.route === 'propose').length, 0);
});
test('ChatGPT plan uses available account and shows usage link', async () => {
  const { run, get, state } = harness();
  state.cloud.accounts = [{ connected: true, id: 'registered', label: 'Account 1' }];
  await run('refresh()');
  run("show('settings')");
  await run("providerAction('providerTab','chatgpt')");
  await run("providerAction('loadAI')");
  get('providerModel').value = 'test-model';
  await run("providerAction('useAI')");
  assert.match(get('aiBadge').innerHTML, /Using ChatGPT plan/);
  assert.match(get('aiBadge').innerHTML, /Manage usage/);
  assert.equal(run('pref.account'), 'registered');
  state.cloud.accounts[0].connected = false;
  await run('refresh()');
  assert.equal(run('pref.mode'), 'commands');
});
