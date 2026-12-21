'use strict';

// Each connection has a separate model catalog. Keep chat context within a single selection.
const AI_NAMES = { ollama: 'Ollama', chatgpt: 'ChatGPT', claude: 'Claude API', openai: 'OpenAI API' };
const usageLink =
  '<a target="_blank" rel="noreferrer" href="https://chatgpt.com/settings/usage">Manage usage</a>';
const aiCloud = () => pref.provider !== 'ollama';
const aiLabel = () => (aiCloud() ? AI_NAMES[pref.provider] : 'Local AI');
const selection = () => [pref.provider, pref.account, pref.model].join('|');
const providerAccounts = () => data.cloud?.accounts || [];
const accountLabel = (id) => providerAccounts().find((a) => a.id === id)?.label || '';
let authorizedChat = '',
  pendingCloud = null,
  paneProvider = 'ollama',
  paneAccount = '',
  providerVersion = 0;
let lastConnections = '';
const modelCache = new Map();

function resetHistory() {
  conversation = [];
  authorizedChat = '';
  pendingCloud = null;
}
function connected(provider, id) {
  if (provider === 'ollama') return true;
  if (!id) return false;
  if (provider === 'chatgpt') return providerAccounts().some((a) => a.id === id && a.connected);
  return data.cloud?.keys?.[provider] === id;
}
function updateBadge() {
  const badge = $('aiBadge');
  const active = pref.mode === 'ai' && pref.model;
  badge.hidden = !active;
  if (!active) {
    badge.textContent = '';
    return;
  }
  const plan = pref.provider === 'chatgpt';
  const label = plan ? 'Using ChatGPT plan' : aiCloud() ? aiLabel() + ' · metered' : 'On this PC';
  badge.innerHTML =
    icon(aiCloud() ? 'Globe' : 'Cpu') +
    '<span class="trunc">' +
    esc(label) +
    ' · ' +
    esc(pref.model) +
    '</span>' +
    (plan ? usageLink : '') +
    '<button class="small" data-action="providers">Change</button>';
}
function providerPanel() {
  return (
    '<div class="panel providers"><div class="row"><h3>AI provider</h3><span id="currentAI"></span></div>' +
    '<p>Choose where questions go. Desktop commands stay on this PC.</p>' +
    '<div class="providerTabs">' +
    Object.entries(AI_NAMES)
      .map(
        ([p, name]) =>
          '<button data-action="providerTab" data-v="' +
          p +
          '" aria-pressed="false">' +
          icon({ ollama: 'Cpu', chatgpt: 'MessageCircle', claude: 'Sparkles', openai: 'CodeXml' }[p]) +
          esc(name) +
          '</button>',
      )
      .join('') +
    '</div><div id="providerBody"></div></div>'
  );
}
function initialAccount(p) {
  if (p === 'chatgpt') {
    return pref.provider === 'chatgpt' && providerAccounts().some((a) => a.id === pref.account)
      ? pref.account
      : data.cloud?.last || providerAccounts()[0]?.id || '';
  }
  return data.cloud?.keys?.[p] || '';
}
function initProviders() {
  paneProvider = pref.provider;
  paneAccount = initialAccount(paneProvider);
  lastConnections = JSON.stringify(data.cloud);
  drawProvider();
}
function providersChanged() {
  const snapshot = JSON.stringify(data.cloud);
  if (snapshot === lastConnections) return;
  lastConnections = snapshot;
  if (!$('providerBody')) return;
  if (paneProvider === 'chatgpt') {
    if (data.cloud?.last) paneAccount = data.cloud.last;
    drawProvider();
  }
}
function drawProvider() {
  if (!$('providerBody')) return;
  providerVersion++;
  const p = paneProvider,
    acct = paneAccount,
    plan = p === 'chatgpt',
    local = p === 'ollama';
  const linked = connected(p, acct);
  const current = pref.model && connected(pref.provider, pref.account);
  $('currentAI').textContent = current ? 'Selected · ' + aiLabel() : 'Commands available';
  document
    .querySelectorAll('.providerTabs button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === p)));
  let top = '';
  if (local) {
    top =
      '<h3>Local AI</h3><p>Ask questions using models installed on this PC. To get started, install ' +
      '<a href="https://ollama.com/download/windows" target="_blank" rel="noreferrer">Ollama</a> and run <code>ollama pull qwen2.5:3b</code> in PowerShell.</p>';
  } else if (plan) {
    const pending = data.cloud?.connecting;
    const accounts = providerAccounts();
    top =
      '<h3>Use your ChatGPT plan</h3><p>Sign in through OpenAI in your browser. Eligible accounts can allow FRIDAY to use their plan limits or credits. ' +
      usageLink +
      '</p>' +
      (accounts.length
        ? '<label>ChatGPT account<select id="chatAccount">' +
          accounts
            .map((a) => option(a.id, a.label + (a.connected ? '' : ' · signed out'), a.id === acct))
            .join('') +
          option('', 'Add another account', !acct) +
          '</select></label>'
        : '') +
      '<div class="tools">' +
      (pending
        ? btn('signinCancel', 'Cancel sign-in', 'X')
        : btn(
            'signin',
            acct ? 'Reconnect ChatGPT' : 'Continue with ChatGPT',
            'ArrowUpRight',
            linked ? '' : 'primary',
          )) +
      (linked ? btn('disconnectAI', 'Sign out', 'LogOut') : '') +
      '</div>' +
      '<p>Windows protects your saved session. Sign-in verification uses Node.js 18+ in Program Files.</p>' +
      (data.cloud?.message ? '<p class="connectionNote">' + esc(data.cloud.message) + '</p>' : '');
  } else {
    const claude = p === 'claude';
    const url = claude
      ? 'https://platform.claude.com/settings/keys'
      : 'https://platform.openai.com/api-keys';
    top =
      '<h3>' +
      AI_NAMES[p] +
      '</h3><p>API usage is billed separately from your ' +
      (claude ? 'Claude' : 'ChatGPT') +
      ' subscription. <a href="' +
      url +
      '" target="_blank" rel="noreferrer">Get an API key</a></p>' +
      (linked
        ? '<div class="tools"><span class="connected">Connected for this session</span>' +
          btn('disconnectAI', 'Disconnect', 'LogOut') +
          '</div>'
        : '<label>API key<input type="password" autocomplete="off" autocapitalize="off" spellcheck="false" id="providerKey" maxlength="760" placeholder="' +
          (claude ? 'sk-ant-…' : 'sk-…') +
          '"></label>' +
          '<p>Use a developer key only. FRIDAY keeps it in server memory until you disconnect or close the terminal.</p>' +
          '<div class="tools">' +
          btn('connectAI', 'Connect & load models', 'ArrowRight', 'primary') +
          '</div>');
  }
  const rows = modelCache.get(p + '|' + acct) || [];
  const active = pref.provider === p && pref.account === acct ? pref.model : '';
  const pick = rows.some((m) => m.id === active) ? active : '';
  $('providerBody').innerHTML =
    top +
    (linked
      ? '<div class="tools">' +
        btn(
          'loadAI',
          local ? 'Find models' : rows.length ? 'Refresh models' : 'Load models',
          'RefreshCw',
        ) +
        '</div>'
      : '') +
    (linked && rows.length
      ? '<label>Model<select id="providerModel">' +
        option('', 'Select a model', !pick) +
        rows.map((m) => option(m.id, m.name, m.id === pick)).join('') +
        '</select></label><div class="tools">' +
        btn('useAI', 'Use selected model', 'Check', 'primary') +
        '</div>'
      : '') +
    (local
      ? check('useMemory', 'Include my 12 latest notes in local AI questions', pref.useMemory)
      : '<p>Cloud requests send the question and recent chat context to ' +
        (p === 'claude' ? 'Anthropic' : 'OpenAI') +
        '. Saved notes stay local. Screen sharing requires confirmation.</p>') +
    '<p id="providerStatus" role="status"></p>';
  if ($('chatAccount'))
    $('chatAccount').onchange = (e) => {
      paneAccount = e.target.value;
      drawProvider();
    };
  if ($('useMemory')) $('useMemory').onchange = (e) => save({ useMemory: e.target.checked }).catch(fail);
  if ($('providerKey'))
    $('providerKey').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        document.querySelector('[data-action="connectAI"]').click();
      }
    };
  if (data.preview) {
    $('providerStatus').textContent = 'Provider connections are disabled in preview mode.';
    $('providerBody')
      .querySelectorAll('input,button')
      .forEach((el) => (el.disabled = true));
  }
}
async function providerAction(action, v) {
  if (action === 'providers') {
    closeModal();
    show('settings');
    return;
  }
  if (action === 'providerTab') {
    paneProvider = v;
    paneAccount = initialAccount(v);
    drawProvider();
    return;
  }
  if (busy) throw Error('Wait for the current answer to finish.');
  const p = paneProvider,
    acct = paneAccount,
    status = $('providerStatus'),
    version = providerVersion;
  const current = () => providerVersion === version && status === $('providerStatus');
  const params = { provider: p, account: acct };
  try {
    if (action === 'signin' || action === 'signinCancel') {
      status.textContent = action === 'signin' ? 'Opening OpenAI sign-in…' : 'Cancelling…';
      const r = await api(action === 'signin' ? 'signin' : 'signincancel', params);
      data.cloud = { ...data.cloud, ...r };
      providersChanged();
      return;
    }
    if (action === 'disconnectAI') {
      status.textContent = 'Disconnecting…';
      const r = await api('disconnect', params);
      modelCache.delete(p + '|' + acct);
      if (p === pref.provider && acct === pref.account) {
        resetHistory();
        await save({ provider: 'ollama', model: '', account: '', mode: 'commands' });
      }
      await refresh();
      if (paneProvider === p && p !== 'chatgpt') paneAccount = '';
      drawProvider();
      toast(r.message);
      return;
    }
    if (action === 'useAI') {
      const model = $('providerModel').value;
      if (!model) throw Error('Select one of the available models.');
      const old = selection();
      await save({ ...params, model, mode: 'ai' });
      if (old !== selection()) resetHistory();
      show('home');
      toast(aiLabel() + ' selected.');
      return;
    }
    let rows,
      id = acct;
    status.textContent = 'Checking available models…';
    if (p === 'ollama') {
      rows = (await api('models')).models.map((m) => ({ id: m, name: m }));
    } else if (action === 'connectAI') {
      const key = $('providerKey').value.trim();
      if (!key) throw Error('Enter a developer API key.');
      $('providerKey').value = '';
      const r = await api('connect', { provider: p, key });
      id = r.account;
      rows = r.models;
      await refresh();
    } else {
      rows = (await api('cloudmodels', params)).models;
    }
    modelCache.set(p + '|' + id, rows);
    if (!current()) return;
    paneAccount = id;
    drawProvider();
    $('providerStatus').textContent = rows.length
      ? 'Choose a model and press Use selected model.'
      : 'No models found. Download an Ollama model first.';
  } catch (e) {
    if (current()) status.textContent = e.message;
    else fail(e);
  }
}
function confirmCloud(text, extra, command, propose) {
  const screen = !!(extra?.image || extra?.context);
  const plan = pref.provider === 'chatgpt';
  const provider = aiLabel();
  const who = pref.provider === 'claude' ? 'Anthropic' : 'OpenAI';
  const context = propose
    ? 'Only this task will be shared. Your installed app list stays on this computer. Review proposed actions before they run.'
    : screen
      ? 'This sends your question, recent AI messages, selected screen text' +
        (extra.image ? ' and the selected image' : '') +
        '.'
      : 'This sends your messages and up to six previous messages from this AI conversation. Your saved notes stay on this PC.';
  const cost = plan
    ? 'Using ChatGPT plan · ' + esc(accountLabel(pref.account)) + ' · ' + usageLink
    : 'This uses separately billed API credits.';
  dialog(
    'Send to ' + who + '?',
    '<p>' +
      esc(provider) +
      ' · ' +
      esc(pref.model) +
      '</p><p>' +
      esc(context) +
      '</p><p>' +
      cost +
      '</p>' +
      (!screen && !propose
        ? check(
            'rememberCloud',
            'Allow regular messages in this chat until I change model or start a new chat',
            true,
          )
        : ''),
    btn('dismiss', 'Cancel') + btn('confirmCloud', 'Send to ' + who, 'ArrowUpRight', 'primary'),
  );
  pendingCloud = { text, extra, command, propose, selection: selection() };
}
async function allowCloud() {
  const s = pendingCloud;
  if (!s || s.selection !== selection() || !connected(pref.provider, pref.account))
    throw Error('The active account changed. Choose it again.');
  if ($('rememberCloud')?.checked) authorizedChat = s.selection;
  closeModal();
  await send(s.text, s.extra, s.command, s.propose, true);
}
