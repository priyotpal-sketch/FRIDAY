'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (n) => '<svg aria-hidden="true"><use href="/icons.svg#' + n + '"></use></svg>';
const square = (n, c = 'blue') => '<span class="square ' + c + '">' + icon(n) + '</span>';
const btn = (act, title, ic = '', style = '', v = '') =>
  '<button type="button" class="btn ' +
  style +
  '" data-action="' +
  act +
  '" data-v="' +
  esc(v) +
  '">' +
  (ic ? icon(ic) : '') +
  esc(title) +
  '</button>';
const mini = (act, title, ic, v = '', on = false) =>
  '<button type="button" title="' +
  esc(title) +
  '" aria-label="' +
  esc(title) +
  '" class="plain ' +
  (on ? 'on' : '') +
  '" data-action="' +
  act +
  '" data-v="' +
  esc(v) +
  '">' +
  icon(ic) +
  '</button>';
const head = (title, sub, action = '') =>
  '<div class="pagehead"><div><h2>' +
  esc(title) +
  '</h2><p>' +
  esc(sub) +
  '</p></div>' +
  action +
  '</div>';
const empty = (ic, title, sub) =>
  '<div class="empty">' + icon(ic) + '<h3>' + esc(title) + '</h3><p>' + esc(sub) + '</p></div>';
const item = (ic, title, sub, actions = '', color) =>
  '<div class="item">' +
  square(ic, color) +
  '<div class="desc"><b>' +
  esc(title) +
  '</b><small>' +
  esc(sub) +
  '</small></div><div class="tools">' +
  actions +
  '</div></div>';
const option = (val, label, selected) =>
  '<option value="' + esc(val) + '" ' + (selected ? 'selected' : '') + '>' + esc(label) + '</option>';
const check = (id, label, checked = false) =>
  '<label class="check"><input type="checkbox" id="' +
  id +
  '" ' +
  (checked ? 'checked' : '') +
  '>' +
  esc(label) +
  '</label>';
const when = (ms) =>
  new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const pages = {
  home: ['MessageSquareText', 'Assistant'],
  apps: ['LayoutGrid', 'Applications'],
  files: ['FolderSearch', 'File search'],
  routines: ['Workflow', 'Routines'],
  reminders: ['CalendarClock', 'Reminders'],
  memory: ['Brain', 'Memory'],
  history: ['History', 'Activity'],
  settings: ['Settings', 'Settings'],
};
const nav = (names) =>
  names
    .map(
      (id) =>
        '<button data-page="' +
        id +
        '">' +
        icon(pages[id][0]) +
        pages[id][1] +
        '<span id="count-' +
        id +
        '" class="count"></span></button>',
    )
    .join('');
$('nav').innerHTML = nav(['home', 'apps', 'files', 'routines']);
$('personal').innerHTML = nav(['reminders', 'memory', 'history']);
document.querySelectorAll('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
const token = location.hash.slice(1) || sessionStorage.getItem('fridayKey');
if (location.hash) {
  sessionStorage.setItem('fridayKey', token);
  history.replaceState(null, '', '/');
}
let data = { apps: [], sites: [], roots: [], reminders: [], memory: [], routines: [], history: [] };
let pref = {
  pins: [],
  provider: 'ollama',
  account: '',
  voice: 'windows',
  pace: 'quick',
  language: 'en-IN',
  sound: false,
  mode: 'commands',
  model: '',
  useMemory: false,
};
let tab = 'home',
  appTab = 'Installed',
  busy = false,
  listening = false,
  conversation = [],
  toastTimer,
  activePlan,
  modalId = 0,
  screenData = '',
  ready = false,
  seq = 0,
  utterance;
const modal = $('modal'),
  page = $('page'),
  input = $('input');
async function api(route, d = {}) {
  if (!token) throw Error('Open Start-FRIDAY.cmd to start a new session.');
  let r;
  try {
    r = await fetch('/api/' + route, {
      method: 'POST',
      keepalive: route === 'voicestop',
      headers: { 'Content-Type': 'application/json', 'X-Friday': token },
      body: JSON.stringify(d),
    });
  } catch {
    throw Error('FRIDAY is offline. Reopen Start-FRIDAY.cmd and keep its terminal open.');
  }
  const o = await r.json();
  if (!r.ok) throw Error(o.error || 'Please try again.');
  return o;
}
function toast(t) {
  clearTimeout(toastTimer);
  $('toast').textContent = t;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4800);
}
function fail(e) {
  if (modal.open && $('dialogError')) {
    $('dialogError').textContent = e.message;
    return;
  }
  toast(e.message);
}
function closeModal() {
  pendingCloud = null;
  modalId++;
  if (modal.open) modal.close();
  if (activePlan) {
    api('cancel', { ticket: activePlan.ticket }).catch(() => {});
    activePlan = null;
    if (tab === 'home') message('Cancelled. No actions ran.');
  }
  $('modalbox').replaceChildren();
  screenData = '';
}
modal.addEventListener('cancel', (ev) => {
  ev.preventDefault();
  closeModal();
});
function dialog(title, html, foot = '') {
  closeModal();
  $('modalbox').innerHTML =
    '<div class="modalhead row"><h2>' +
    esc(title) +
    '</h2>' +
    mini('dismiss', 'Close', 'X') +
    '</div>' +
    html +
    '<div class="error" id="dialogError" role="alert"></div>' +
    (foot ? '<div class="foot">' + foot + '</div>' : '');
  modal.showModal();
  $('modalbox').querySelector('input:not([type=checkbox]),textarea')?.focus();
  return modalId;
}
function syncControls() {
  const ai = pref.mode === 'ai';
  updateBadge();
  $('mode').innerHTML =
    icon(ai ? 'Sparkles' : 'Zap') + (ai ? aiLabel() : 'Commands') + icon('ChevronDown');
  $('sound').innerHTML = icon(pref.sound ? 'Volume2' : 'VolumeX');
  $('sound').classList.toggle('on', pref.sound);
  $('sound').setAttribute('aria-pressed', String(pref.sound));
  $('send').disabled = busy || listening || !ready;
  $('mic').disabled = busy || !ready;
  $('mic').innerHTML = listening ? icon('Square') + ' Stop' : icon('Mic');
  $('mic').title = listening ? 'Stop and keep words (Enter)' : 'Start voice input (Ctrl + M)';
  $('mic').setAttribute('aria-label', listening ? 'Stop voice input' : 'Start voice input');
  $('speechBar').hidden = !listening;
  $('screen').disabled = $('mode').disabled = listening;
  input.readOnly = listening;
  input.placeholder = listening
    ? 'Your words will appear here…'
    : ai
      ? 'Ask ' + aiLabel() + '…'
      : 'Ask FRIDAY anything…';
  document.body.classList.toggle('listening', listening);
  document.body.classList.toggle('busy', busy);
}
async function save(changes) {
  const next = { ...pref, ...changes };
  await api('settings', next);
  pref = next;
  syncControls();
  paintPins();
}
function clock() {
  const d = new Date();
  $('clock').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('greeting').textContent =
    'Good ' + (d.getHours() < 12 ? 'morning' : d.getHours() < 17 ? 'afternoon' : 'evening') + '.';
}
function badges() {
  $('count-reminders').textContent = data.reminders.length || '';
  const due = data.reminders.find((t) => t.due <= Date.now());
  $('bell').classList.toggle('alert', !!due);
  $('notice').hidden = !due;
  $('notice').innerHTML = due
    ? icon('BellRing') +
      '<strong>' +
      esc(due.text) +
      '</strong><button class="small" data-action="snooze" data-v="' +
      due.id +
      '">Snooze 10 min</button><button class="small" data-action="done" data-v="' +
      due.id +
      '">Done</button>'
    : '';
}
async function refresh() {
  const n = ++seq;
  const next = await api('state');
  if (n !== seq) return;
  const changed = next.loading !== data.loading || next.apps.join('|') !== data.apps.join('|');
  if (!ready) {
    Object.assign(pref, next.settings);
    ready = true;
    syncControls();
  }
  data = next;
  if (pref.model && aiCloud() && !connected(pref.provider, pref.account)) {
    resetHistory();
    pref = { ...pref, mode: 'commands', model: '', account: '' };
    syncControls();
  }
  providersChanged();
  updateSpeechSettings();
  badges();
  paintPins();
  $('device').textContent = data.preview ? 'Interface preview' : 'Local session';
  document.querySelector('.light').style.background = '';
  if (changed && tab === 'apps' && appTab === 'Installed') drawApps();
}
function paintPins() {
  const all = [
    ...new Set([
      ...pref.pins,
      'VS Code',
      'Google Chrome',
      'Notepad',
      'Calculator',
      'Microsoft Edge',
      'File Explorer',
      ...data.apps,
    ]),
  ];
  $('pins').innerHTML = all
    .filter((n) => data.apps.includes(n))
    .slice(0, 4)
    .map((n) => tile(n))
    .join('');
}
function tile(name, site = false) {
  const types = [
    [/vs code|studio|ide|git/i, 'CodeXml', 'blue'],
    [/chrome|firefox|edge|brave/i, 'Globe2', 'purple'],
    [/note|word|doc/i, 'NotebookPen', 'green'],
    [/calc/i, 'Calculator', 'amber'],
    [/file|folder|explorer/i, 'Folder', 'amber'],
    [/music|spotify/i, 'Music', 'green'],
    [/youtube|video|vlc/i, 'Play', 'pink'],
    [/chat|claude|discord|teams/i, 'MessageSquareText', 'purple'],
  ];
  const [, ic, col] = types.find((t) => t[0].test(name)) || [0, site ? 'Globe' : 'AppWindow', 'blue'];
  return (
    '<button class="tile" data-action="' +
    (site ? 'site' : 'app') +
    '" data-v="' +
    esc(name) +
    '" title="' +
    esc(name) +
    '">' +
    square(ic, col) +
    '<span class="trunc">' +
    esc(name) +
    '</span></button>'
  );
}
function show(id) {
  if (id !== 'home' && listening) voiceInput.cancel();
  tab = id;
  document.body.classList.remove('shown');
  document
    .querySelectorAll('[data-page]')
    .forEach((x) => x.classList.toggle('active', x.dataset.page === id));
  $('section').textContent = pages[id][1];
  $('home').hidden = id !== 'home';
  page.hidden = id === 'home';
  page.innerHTML = '';
  page.scrollTop = 0;
  if (id === 'home') {
    input.focus();
    return;
  }
  if (id === 'apps') apps();
  else if (id === 'files') files();
  else if (id === 'settings') settings();
  else personal();
}
function speak(text) {
  if (!pref.sound || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  utterance = new SpeechSynthesisUtterance(text.slice(0, 750));
  const voice = speechSynthesis.getVoices().find((v) => v.localService && v.lang.startsWith('en'));
  if (!voice) {
    toast('No local English voice available. Check Windows voice settings.');
    return;
  }
  utterance.voice = voice;
  speechSynthesis.speak(utterance);
}
function message(s, mine = false, label = 'FRIDAY') {
  $('home').classList.add('chat');
  $('thread').hidden = false;
  const div = document.createElement('div');
  div.className = 'message ' + (mine ? 'you' : 'ai');
  if (!mine)
    div.innerHTML =
      '<div class="msgtitle">' +
      esc(label) +
      ' <small>' +
      esc($('clock').textContent) +
      '</small>' +
      mini('copy', 'Copy message', 'Copy') +
      '</div>';
  const span = document.createElement('span');
  span.textContent = s;
  div.append(span);
  $('thread').append(div);
  $('thread').scrollTop = $('thread').scrollHeight;
  return div;
}
function compose(s) {
  closeModal();
  show('home');
  input.value = s;
  resize();
  input.focus();
}
function preview(p) {
  const warn = p.steps.some((s) => s.title.startsWith('Close ·'));
  dialog(
    p.steps.length === 1 ? 'Approve action?' : 'Approve ' + p.steps.length + ' actions?',
    '<p>' +
      (p.proposed ? 'Suggested by ' + esc(aiLabel()) + '. ' : '') +
      'Check each target before you continue. This preview expires in 3 minutes.</p>' +
      p.steps
        .map(
          (s, i) =>
            '<div class="step"><span class="square blue">' +
            (i + 1) +
            '</span><div><b>' +
            esc(s.title) +
            '</b><small>' +
            esc(s.detail) +
            '</small></div></div>',
        )
        .join('') +
      (warn ? '<p>Save your work before closing a window.</p>' : '') +
      (data.preview ? '<p>Preview mode blocks desktop changes.</p>' : ''),
    btn('dismiss', 'Cancel') + btn('approve', 'Approve & run', 'Check', warn ? 'danger' : 'primary'),
  );
  activePlan = p;
}
async function approve() {
  if (!activePlan) return;
  const { ticket } = activePlan;
  activePlan = null;
  closeModal();
  const response = await api('confirm', { ticket });
  const report =
    response.results.map((r) => (r.ok ? '✓ ' : 'Failed · ') + r.title + '\n' + r.message).join('\n\n') +
    (response.skipped ? '\n\nSkipped ' + response.skipped + ' remaining step(s).' : '');
  if (tab === 'home') {
    message(report);
    speak(report);
  } else if (response.results.some((r) => !r.ok) || report.length > 160)
    dialog('Action report', '<p class="report">' + esc(report) + '</p>');
  else toast(report);
  await refresh();
  if (tab === 'apps' && appTab === 'Windows') drawApps();
}
async function send(
  text = input.value.trim(),
  extra = null,
  command = false,
  propose = false,
  confirmed = false,
) {
  if (!text || busy || listening) return;
  voiceMessage('');
  const useAI = propose || !!extra || (!command && pref.mode === 'ai');
  if (useAI && !pref.model) {
    show('settings');
    toast('Select a provider and model first.');
    return;
  }
  const remote = useAI && aiCloud();
  const screen = !!(extra?.context || extra?.image);
  if (remote && !confirmed && (propose || screen || authorizedChat !== selection())) {
    confirmCloud(text, extra, command, propose);
    return;
  }
  const routeAI = {
    model: pref.model,
    provider: pref.provider,
    account: pref.account,
    allowCloud: remote,
    allowScreen: screen && confirmed,
  };
  const target = selection();
  show('home');
  busy = true;
  syncControls();
  input.value = '';
  resize();
  message(text, true);
  const waiting = message(
    useAI ? (remote ? 'Waiting for ' + aiLabel() + '…' : 'Thinking locally…') : 'Checking…',
  );
  waiting.classList.add('dots');
  try {
    const r = propose
      ? await api('propose', { text, ...routeAI })
      : useAI
        ? await api('chat', {
            text,
            ...routeAI,
            conversation,
            useMemory: !remote && pref.useMemory,
            ...(extra || {}),
          })
        : await api('plan', { text });
    waiting.remove();
    if (useAI && selection() !== target)
      throw Error('The active connection changed. Start a new request.');
    if (r.kind === 'plan') {
      preview(r);
    } else if (r.kind === 'files') {
      show('files');
      files(r);
    } else if (r.kind === 'screen') screenPicker();
    else if (r.kind === 'windows') {
      appTab = 'Windows';
      show('apps');
    } else if (pages[r.kind]) show(r.kind);
    else {
      if (useAI) {
        conversation.push({ role: 'user', content: text }, { role: 'assistant', content: r.message });
        conversation = conversation.slice(-6);
      }
      const node = message(r.message, false, useAI ? aiLabel() + ' · ' + pref.model : 'FRIDAY');
      if (r.kind === 'chat')
        node.insertAdjacentHTML(
          'beforeend',
          '<div class="tools">' +
            btn('help', 'Command guide', 'BookOpen') +
            btn('askAI', pref.model ? 'Ask ' + aiLabel() : 'Set up AI', 'Sparkles', '', text) +
            (pref.model ? btn('propose', 'Plan with AI', 'Workflow', '', text) : '') +
            '</div>',
        );
      speak(r.message);
    }
  } catch (e) {
    waiting.remove();
    const node = message(e.message);
    if (remote && routeAI.provider === 'chatgpt')
      node.insertAdjacentHTML('beforeend', '<div class="tools">' + usageLink + '</div>');
    if (!useAI && pref.model)
      node.insertAdjacentHTML(
        'beforeend',
        '<div class="tools">' + btn('propose', 'Plan with AI', 'Workflow', '', text) + '</div>',
      );
  } finally {
    busy = false;
    syncControls();
  }
}
function resize() {
  input.style.height = 'auto';
  input.style.height = Math.min(160, input.scrollHeight) + 'px';
}
input.addEventListener('input', resize);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (e.repeat) return;
    send();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'i' && !modal.open) {
    e.preventDefault();
    newChat();
  }
});
function newChat() {
  if (busy || listening) return;
  $('voiceNote').hidden = true;
  window.speechSynthesis?.cancel();
  $('home').classList.remove('chat');
  $('thread').replaceChildren();
  $('thread').hidden = true;
  resetHistory();
  compose('');
}
function apps() {
  page.innerHTML =
    head(
      'Applications',
      'Launch an app, manage a window or control playback.',
      btn('refreshApps', 'Refresh', 'RefreshCw'),
    ) +
    '<div class="segment">' +
    ['Installed', 'Windows', 'Websites', 'Media']
      .map(
        (t) =>
          '<button class="' +
          (t === appTab ? 'active' : '') +
          '" data-action="appTab" data-v="' +
          t +
          '">' +
          t +
          '</button>',
      )
      .join('') +
    '</div>' +
    '<div class="tools" id="appFilter"><input type="search" id="appQuery" placeholder="Search applications" aria-label="Filter applications"></div><p class="hint" id="appHint"></p><div id="appList"></div>';
  $('appQuery').oninput = drawApps;
  drawApps();
}
async function drawApps() {
  const target = $('appList');
  if (!target) return;
  const query = $('appQuery').value.trim().toLowerCase();
  const matches = (t) => t.toLowerCase().includes(query);
  $('appFilter').hidden = ['Media', 'Windows'].includes(appTab);
  if (appTab === 'Windows') {
    $('appHint').textContent = 'Select a command next to the exact window you want to control.';
    target.innerHTML = '<p>Checking open windows…</p>';
    try {
      const { windows } = await api('windows');
      target.innerHTML =
        windows
          .map((w) =>
            item(
              'AppWindow',
              w.title,
              w.app,
              '<select aria-label="Window action">' +
                [
                  ['focus', 'Focus'],
                  ['minimize', 'Minimize'],
                  ['maximize', 'Maximize'],
                  ['restore', 'Restore'],
                  ['left', 'Snap left'],
                  ['right', 'Snap right'],
                  ['close', 'Close'],
                ]
                  .map(([v, t]) => option(v, t))
                  .join('') +
                '</select>' +
                mini('window', 'Preview action', 'ArrowRight', w.id),
            ),
          )
          .join('') ||
        empty('Monitor', 'No controllable windows', 'Open an application and click Refresh.');
    } catch (e) {
      target.textContent = e.message;
    }
  } else if (appTab === 'Media') {
    $('appHint').textContent = 'Send a media key to the active player or adjust system volume.';
    target.innerHTML =
      '<div class="tools">' +
      [
        ['Previous track', 'ArrowLeft'],
        ['Play pause', 'Play'],
        ['Next track', 'ArrowRight'],
        ['Volume down', 'VolumeX'],
        ['Volume up', 'Volume2'],
        ['Toggle mute', 'VolumeX'],
      ]
        .map(([t, ic]) => btn('media', t, ic, '', t))
        .join('') +
      '</div>';
  } else {
    const site = appTab === 'Websites',
      names = (site ? data.sites : data.apps).filter(matches);
    $('appQuery').placeholder = site ? 'Search websites' : 'Search installed apps';
    $('appHint').textContent = site
      ? 'Open in your default browser.'
      : (data.loading
          ? 'Discovering Start menu apps… '
          : data.warning || data.apps.length + ' applications · ') +
        'Pin your favourites to Quick launch.';
    target.innerHTML = names.length
      ? '<div class="grid">' +
        names
          .map(
            (n) =>
              '<div class="app">' +
              tile(n, site) +
              (site
                ? ''
                : mini(
                    'pin',
                    pref.pins.includes(n) ? 'Unpin' : 'Pin to Quick launch',
                    'Pin',
                    n,
                    pref.pins.includes(n),
                  )) +
              '</div>',
          )
          .join('') +
        '</div>'
      : empty('Search', 'No matches', 'Try a shorter name or refresh your app list.');
  }
}
function files(r, content = false) {
  page.innerHTML =
    head('File search', 'Look through your personal folders on this PC.') +
    '<div class="tools"><input id="fileText" type="search" aria-label="File query" maxlength="180" placeholder="Try DSA notes, PDFs or recent images" value="' +
    esc(r?.query) +
    '"><select id="folder" aria-label="Folder"><option value="">All personal folders</option>' +
    data.roots.map((n) => option(n, n, n === r?.folder)).join('') +
    '</select>' +
    btn('searchFiles', 'Search', 'Search', 'primary') +
    '</div>' +
    check('content', 'Also check the first 160 KB of supported plain text files', content) +
    '<div id="fileRows"></div>';
  $('fileText').onkeydown = (e) => {
    if (e.key === 'Enter') document.querySelector('[data-action="searchFiles"]').click();
  };
  $('fileRows').innerHTML = r
    ? '<p class="hint">' +
      r.rows.length +
      ' results shown' +
      (r.partial ? ' · Search limit reached. Try a specific folder.' : ' · Up to 30 matches') +
      '</p>' +
      (r.rows
        .map((f) =>
          item(
            'FileText',
            f.name,
            f.path + ' · ' + when(f.modified),
            (f.open ? btn('openFile', 'Open', '', '', f.token) : '') +
              mini('reveal', 'Show in Explorer', 'FolderOpen', f.token),
          ),
        )
        .join('') ||
        empty('FolderSearch', 'No matching files', 'Check the spelling or change the folder.'))
    : empty(
        'FolderSearch',
        'Find a file by name',
        'Select a folder to narrow your search. Scripts and programs can only be shown in Explorer.',
      );
  if (!r) $('fileText').focus();
}
const pageInfo = {
  memory: [
    'Keep notes here for later recall.',
    'New note',
    'Nothing saved yet',
    'Try “Remember that my preferred language is C++”.',
  ],
  reminders: [
    'Keep FRIDAY running for on-time alerts.',
    'New reminder',
    'No upcoming reminders',
    'Ask FRIDAY to remind you at a time or after a delay.',
  ],
  routines: [
    'Combine frequent commands under one name.',
    'New routine',
    'Create your first routine',
    'Start your study session with one request and one approval.',
  ],
  history: [
    'The last 40 completed actions on this device.',
    '',
    'No activity yet',
    'Approved actions appear here. Chat transcripts are kept out of this list.',
  ],
};
function personal() {
  const [desc, add, title, sub] = pageInfo[tab];
  page.innerHTML =
    head(
      pages[tab][1],
      desc,
      add
        ? btn('add', add, 'Plus', 'primary')
        : data.history.length
          ? btn('clear', 'Clear activity', 'Trash2')
          : '',
    ) +
    (data[tab]
      .map((r) => {
        const del = mini('remove', 'Delete', 'Trash2', r.id);
        if (tab === 'routines')
          return item(
            'Workflow',
            r.name,
            r.commands,
            btn('run', 'Run', 'Play', '', r.id) + del,
            'purple',
          );
        if (tab === 'reminders')
          return item(
            'Bell',
            r.text,
            (r.due <= Date.now() ? 'Due · ' : '') + when(r.due),
            mini('snooze', 'Snooze 10 minutes', 'Clock3', r.id) +
              mini('done', 'Mark done', 'Check', r.id) +
              del,
            'amber',
          );
        return item(pages[tab][0], r.text, when(r.created), del, tab === 'history' ? 'blue' : 'purple');
      })
      .join('') || empty(pages[tab][0], title, sub));
}
function editor() {
  const routine = tab === 'routines',
    alarm = tab === 'reminders';
  const d = new Date(Date.now() + 1800000);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  dialog(
    pageInfo[tab][1],
    (routine
      ? '<label>Routine name<input id="routineName" maxlength="60" placeholder="Study mode"></label>'
      : '') +
      '<label>' +
      (routine ? 'Commands' : alarm ? 'Remind me to' : 'Note') +
      '<textarea id="entry" rows="3" maxlength="' +
      (routine ? 1200 : alarm ? 320 : 2000) +
      '" placeholder="' +
      (routine
        ? 'Open VS Code and Calculator and remind me in 45 minutes to rest'
        : alarm
          ? 'Revise graphs'
          : 'My preferred language is C++') +
      '"></textarea></label>' +
      (alarm
        ? '<label>Local date and time<input type="datetime-local" id="due" value="' +
          local +
          '"></label>'
        : '') +
      (routine ? '<p>Use “and” between commands. FRIDAY will ask before running the routine.</p>' : ''),
    btn('dismiss', 'Cancel') + btn('saveEntry', 'Save', 'Check', 'primary'),
  );
}
async function update(route, payload = {}) {
  const r = await api(route, payload);
  closeModal();
  toast(r.message);
  await refresh();
  if (pageInfo[tab]) personal();
}
function settings() {
  page.innerHTML =
    head('Settings', 'Choose how FRIDAY listens, speaks and answers.') +
    providerPanel() +
    '<div class="panel" id="voicePanel"><h3>Voice</h3><label>Microphone engine<select id="voice">' +
    option('windows', 'Windows · offline', pref.voice === 'windows') +
    option('browser', 'Browser · may use the internet', pref.voice === 'browser') +
    '</select></label>' +
    '<p id="voiceStatus"></p><div id="windowsOptions"><label>Pauses between words<select id="pace">' +
    option('quick', 'Quick · short commands', pref.pace !== 'relaxed') +
    option('relaxed', 'Longer pauses · dictation', pref.pace === 'relaxed') +
    '</select></label><div class="tools">' +
    btn('retryVoice', 'Check Windows speech', 'RefreshCw') +
    '</div></div>' +
    '<label id="browserOptions">Recognition language<select id="language">' +
    [
      ['en-IN', 'English (India)'],
      ['en-US', 'English (United States)'],
      ['en-GB', 'English (United Kingdom)'],
    ]
      .map(([id, name]) => option(id, name, pref.language === id))
      .join('') +
    '</select></label><p>Browser dictation may send audio to your browser’s speech service. Use the microphone or Ctrl + M to start, Enter to stop and Esc to discard. Review the words before sending.</p>' +
    check('speak', 'Speak replies using a local English voice', pref.sound) +
    '</div>' +
    '<div class="panel"><h3>Device permissions</h3><p>Review each desktop action before it runs. File searches stay within your personal folders. Screen reading captures one frame you choose. No background screen or microphone monitoring.</p><p>Notes, routines, reminders and activity are stored in a local SQLite database. Avoid saving secrets.</p></div>';
  initProviders();
  $('voice').onchange = async (e) => {
    try {
      await save({ voice: e.target.value });
      updateSpeechSettings();
      await refresh();
    } catch (error) {
      if ($('voice')) $('voice').value = pref.voice;
      fail(error);
    }
  };
  $('language').onchange = (e) => save({ language: e.target.value }).catch(fail);
  $('pace').onchange = (e) => save({ pace: e.target.value }).catch(fail);
  updateSpeechSettings();
  $('speak').onchange = (e) => save({ sound: e.target.checked }).catch(fail);
}
function choice(action, ic, title, desc, v = '') {
  return (
    '<button class="choice" data-action="' +
    action +
    '" data-v="' +
    esc(v) +
    '">' +
    square(ic) +
    '<div class="desc"><b>' +
    esc(title) +
    '</b><small>' +
    esc(desc) +
    '</small></div>' +
    icon('ChevronRight') +
    '</button>'
  );
}
function guide() {
  const prompts = [
    'Open VS Code and Calculator',
    'Show windows',
    'Snap VS Code left',
    'Maximize Notepad',
    'Open Documents',
    'Open GitHub in Chrome',
    'Open Notepad and write My study plan for today',
    'Search YouTube for graph algorithms',
    'Find my DSA notes in Downloads',
    'Remember that my preferred language is C++',
    'What is my preferred language?',
    'Remind me to revise graphs at 8 PM',
    'Create a React project named Atlas in VS Code',
    'Volume down',
    'Calculate 18% of 1200',
  ];
  dialog(
    'Command guide',
    '<p>Pick an example to edit it in Commands mode. Use the Applications page for exact names.</p><div class="examples">' +
      prompts
        .map(
          (t) =>
            '<button class="example" data-action="example" data-v="' +
            esc(t) +
            '">' +
            esc(t) +
            icon('ArrowUpRight') +
            '</button>',
        )
        .join('') +
      '</div>',
  );
}
function screenPicker() {
  dialog(
    'Read screen',
    '<p>Choose a single frame. Avoid passwords, private messages and payment details. Windows reads the text locally.</p>' +
      choice('capture', 'Monitor', 'Share a window or screen', 'Capture one frame, then stop sharing.') +
      choice('browse', 'FileImage', 'Choose an image', 'Read a screenshot saved on this computer.') +
      '<input hidden id="imageFile" type="file" accept="image/png,image/jpeg,image/webp">',
  );
  $('imageFile').onchange = () => {
    const f = $('imageFile').files[0];
    if (f) readFrame(f).catch(fail);
  };
}
async function readFrame(file) {
  const ref = modalId;
  let source, stream, encoded;
  try {
    if (file) {
      if (file.size > 16000000) throw Error('Choose an image under 16 MB.');
      source = await createImageBitmap(file);
    } else {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw Error('Screen sharing is unavailable here. Choose a saved screenshot.');
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      source = document.createElement('video');
      source.muted = true;
      source.srcObject = stream;
      await source.play();
    }
    if (ref !== modalId) return;
    const w = source.videoWidth || source.width,
      h = source.videoHeight || source.height;
    if (!w || !h) throw Error('No frame captured. Please try again.');
    const scale = Math.min(1, 1800 / Math.max(w, h)),
      c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    encoded = c.toDataURL('image/png').split(',')[1];
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
    if (file) source?.close();
  }
  if (ref !== modalId) return;
  const n = dialog(
    'Screen review',
    '<img id="frame" class="frame" alt="Selected frame"><label>Detected text<textarea id="readText" rows="5" placeholder="Reading with Windows OCR…"></textarea></label>' +
      (pref.model
        ? '<label>Question<input maxlength="1500" id="question" value="Explain what is on this screen and suggest the next steps."></label>' +
          check('useImage', 'Include the frame as well as text (requires a vision model)')
        : '<p>Choose an AI provider in Settings to ask questions about this text.</p>'),
    '<div class="tools">' +
      btn('copyScreen', 'Copy text', 'Copy') +
      btn('excerpts', 'Key excerpts', 'ScanText') +
      (pref.model ? btn('askScreen', 'Ask ' + aiLabel(), 'Sparkles', 'primary') : '') +
      '</div>',
  );
  $('frame').src = 'data:image/png;base64,' + encoded;
  screenData = encoded;
  $('readText').readOnly = true;
  try {
    const r = await api('ocr', { image: encoded });
    if (n === modalId) {
      $('readText').value = r.text;
      $('readText').placeholder = 'No text detected.';
    }
  } catch (e) {
    if (n === modalId) {
      $('readText').placeholder = 'Paste text here if needed.';
      fail(e);
    }
  } finally {
    if (n === modalId) $('readText').readOnly = false;
  }
}
const SpeechEngine = window.SpeechRecognition || window.webkitSpeechRecognition;
function updateSpeechSettings() {
  if (!$('voiceStatus')) return;
  const browser = pref.voice === 'browser',
    engine = data.speech || {};
  $('windowsOptions').hidden = browser;
  $('browserOptions').hidden = !browser;
  $('voiceStatus').textContent = data.preview
    ? 'Microphone disabled in the interface preview.'
    : browser
      ? SpeechEngine
        ? 'Live text is enabled. Choose the accent that fits you best.'
        : 'Unavailable in this browser. Choose Windows or try Win + H.'
      : engine.state === 'ready'
        ? 'Ready · ' + engine.language + '. The microphone is off until you start dictation.'
        : engine.state === 'missing'
          ? 'No English Windows speech recognizer found. Install an English speech pack or choose Browser above.'
          : engine.state === 'error'
            ? 'Windows speech could not start. Check again or choose Browser above.'
            : 'Preparing Windows speech with the microphone off…';
}
let originalDraft = '';
function voiceMessage(msg, offerSettings = false, once = false) {
  $('browserOnce').hidden = !(once && SpeechEngine);
  $('voiceFeedback').textContent =
    msg + ($('browserOnce').hidden ? '' : ' Browser dictation may send audio to a speech service.');
  $('voiceNote').hidden = !msg;
  $('voiceFix').hidden = !offerSettings;
}
function renderWords(words) {
  const prefix = originalDraft + (originalDraft && !/\s$/.test(originalDraft) && words ? ' ' : '');
  input.value = (prefix + words).slice(0, input.maxLength);
  resize();
  input.scrollTop = input.scrollHeight;
}
const voiceInput = FridayVoice.create({
  api,
  Engine: SpeechEngine,
  getId: () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(
      '',
    ),
  changed({ status, text, level, engine }) {
    const label = {
      warming: 'Preparing Windows speech…',
      starting: 'Starting microphone…',
      listening: 'Listening',
      hearing: 'Hearing speech',
      finishing: 'Finishing…',
      cancelling: 'Cancelling…',
    }[status];
    if ($('speechLabel').textContent !== label) $('speechLabel').textContent = label;
    $('signal').hidden = engine !== 'windows' || status !== 'listening';
    $('signal').value = level;
    if (text !== voiceInput.previous) {
      renderWords(text);
      voiceInput.previous = text;
    }
  },
  complete({ result, text, reason, engine }) {
    listening = false;
    voiceInput.previous = '';
    syncControls();
    const words = pref.mode === 'commands' ? FridayVoice.cleanCommand(text) : text;
    renderWords(words);
    const truncated =
      originalDraft.length + words.length + (originalDraft && !/\s$/.test(originalDraft) ? 1 : 0) >
      input.maxLength;
    originalDraft = '';
    if (result === 'cancelled') voiceMessage('');
    else if (truncated) voiceMessage('Message limit reached. Check the last words before sending.');
    else if (result === 'error') voiceMessage(reason, true, engine === 'windows');
    else if (result === 'uncertain')
      voiceMessage('Check these words before sending. Some may be incomplete.');
    else voiceMessage('');
    if (!document.hidden && tab === 'home' && !modal.open) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  },
});
function dictate(voice = pref.voice) {
  if (listening) {
    voiceInput.finish();
    return;
  }
  if (busy || !ready || modal.open || tab !== 'home') return;
  if (data.preview) {
    voiceMessage('Microphone disabled in this preview. Open FRIDAY from the desktop launcher.');
    return;
  }
  if (input.value.length >= input.maxLength) {
    voiceMessage('This draft is full. Shorten it before adding more words.');
    return;
  }
  window.speechSynthesis?.cancel();
  originalDraft = input.value;
  voiceMessage('');
  listening = true;
  syncControls();
  voiceInput.start({ ...pref, voice });
}
document.addEventListener(
  'keydown',
  (e) => {
    if (e.isComposing || modal.open || tab !== 'home') return;
    const toggle = e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'm';
    if (
      toggle ||
      (listening && (e.key === 'Escape' || (e.key === 'Enter' && e.target !== $('discard'))))
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === 'Escape') voiceInput.cancel();
      else dictate();
    }
  },
  true,
);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) voiceInput.cancel();
});
window.addEventListener('pagehide', () => voiceInput.cancel());
input.addEventListener('input', () => voiceMessage(''));
async function action(a, v, b) {
  switch (a) {
    case 'sidebar':
      document.body.classList.toggle(matchMedia('(max-width:860px)').matches ? 'shown' : 'collapsed');
      break;
    case 'sound':
      await save({ sound: !pref.sound });
      if (!pref.sound) window.speechSynthesis?.cancel();
      else speak('Spoken replies enabled.');
      toast(pref.sound ? 'Spoken replies on' : 'Spoken replies off');
      break;
    case 'new':
      newChat();
      break;
    case 'send':
      await send();
      break;
    case 'help':
      guide();
      break;
    case 'example':
      await save({ mode: 'commands' });
      compose(v);
      break;
    case 'dismiss':
      closeModal();
      break;
    case 'mode':
      dialog(
        'Choose a mode',
        choice('setMode', 'Zap', 'Commands', 'Control this PC with reviewed actions.', 'commands') +
          choice(
            'setMode',
            'Sparkles',
            pref.model ? aiLabel() : 'Chat with AI',
            pref.model || 'Choose a provider in Settings.',
            'ai',
          ) +
          choice(
            'propose',
            'Workflow',
            'Plan with AI',
            'Turn your message into proposed actions for review.',
          ) +
          choice('providers', 'Settings', 'AI providers', 'ChatGPT, Claude API, OpenAI API or Ollama'),
      );
      break;
    case 'propose': {
      if (!pref.model) {
        closeModal();
        show('settings');
        toast('Choose an AI model to plan actions.');
        break;
      }
      const text = v || input.value.trim();
      if (!text) throw Error('Type a task in the message box first, then choose Plan with AI.');
      closeModal();
      await send(text, null, false, true);
      break;
    }
    case 'excerpts': {
      const n = modalId,
        r = await api('highlights', { text: $('readText').value });
      if (n !== modalId) return;
      let p = $('highlights');
      if (!p) {
        p = document.createElement('p');
        p.id = 'highlights';
        p.className = 'report';
        $('readText').parentElement.after(p);
      }
      p.textContent = r.message;
      break;
    }
    case 'setMode':
      closeModal();
      if (v === 'ai' && !pref.model) show('settings');
      else await save({ mode: v });
      break;
    case 'askAI':
      if (pref.model) await send(v, {});
      else {
        input.value = v;
        resize();
        show('settings');
      }
      break;
    case 'mic':
      dictate();
      break;
    case 'browserOnce':
      dictate('browser');
      break;
    case 'discard':
      voiceInput.cancel();
      break;
    case 'clearVoice':
      $('voiceNote').hidden = true;
      break;
    case 'voiceSettings':
      show('settings');
      $('voicePanel').scrollIntoView({ block: 'center' });
      $('voice').focus();
      break;
    case 'retryVoice':
      data.speech = await api('voiceprepare');
      updateSpeechSettings();
      break;
    case 'screen':
      screenPicker();
      break;
    case 'capture':
      await readFrame();
      break;
    case 'browse':
      $('imageFile').click();
      break;
    case 'copy':
    case 'copyScreen': {
      const s =
        a === 'copy' ? b.closest('.message').querySelector('span').textContent : $('readText').value;
      if (!s) throw Error('There is no text yet.');
      await navigator.clipboard.writeText(s);
      if (modal.open) $('dialogError').textContent = 'Copied.';
      else toast('Copied.');
      break;
    }
    case 'askScreen': {
      const text = $('question').value.trim(),
        context = $('readText').value.trim(),
        image = $('useImage').checked ? screenData : undefined;
      if (busy || listening) throw Error('Wait for the current request to finish.');
      if (!text || !(context || image)) throw Error('Include a question and the text or frame.');
      closeModal();
      await send(text, { context, image });
      break;
    }
    case 'approve':
      await approve();
      break;
    case 'site':
    case 'app':
      preview(await api('launch', { kind: a, name: v }));
      break;
    case 'refreshApps':
      if (appTab === 'Installed') {
        await api('refresh');
        await refresh();
      }
      await drawApps();
      break;
    case 'appTab':
      appTab = v;
      apps();
      break;
    case 'window':
      preview(await api('window', { id: v, action: b.previousElementSibling.value }));
      break;
    case 'media':
      preview(await api('plan', { text: v }));
      break;
    case 'pin': {
      const was = pref.pins.includes(v);
      await save({ pins: was ? pref.pins.filter((n) => n !== v) : [v, ...pref.pins].slice(0, 4) });
      drawApps();
      toast(was ? 'Unpinned. Unused spaces show default apps.' : 'Pinned to Quick launch.');
      break;
    }
    case 'searchFiles': {
      const content = $('content').checked,
        rows = $('fileRows');
      rows.textContent = 'Searching…';
      try {
        const r = await api('files', {
          text: $('fileText').value,
          folder: $('folder').value,
          contents: content,
        });
        if (rows === $('fileRows')) files(r, content);
      } catch (e) {
        rows.textContent = e.message;
      }
      break;
    }
    case 'openFile':
    case 'reveal':
      preview(await api('file', { token: v, mode: a === 'reveal' ? 'reveal' : 'open' }));
      break;
    case 'add':
      editor();
      break;
    case 'saveEntry':
      await update({ routines: 'routine', reminders: 'reminder', memory: 'note' }[tab], {
        text: $('entry').value,
        name: $('routineName')?.value,
        due: new Date($('due')?.value).getTime() || 0,
      });
      break;
    case 'done':
    case 'snooze':
      await update(a, { id: Number(v) });
      break;
    case 'run':
      await send('Run ' + data.routines.find((t) => String(t.id) === v).name, null, true);
      break;
    case 'remove':
    case 'clear':
      dialog(
        a === 'clear' ? 'Clear activity?' : 'Delete this entry?',
        '<p>This removes ' +
          (a === 'clear' ? 'your activity list' : 'the selected entry') +
          ' from FRIDAY on this device.</p>',
        btn('dismiss', 'Cancel') + btn('delete', 'Delete', 'Trash2', 'danger', v),
      );
      break;
    case 'delete':
      await update(v ? 'remove' : 'clear', {
        id: Number(v),
        table: tab === 'history' ? 'actions' : tab,
      });
      break;
    case 'confirmCloud':
      await allowCloud();
      break;
    case 'providers':
    case 'providerTab':
    case 'signin':
    case 'signinCancel':
    case 'disconnectAI':
    case 'connectAI':
    case 'useAI':
    case 'loadAI':
      await providerAction(a, v);
      break;
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled || b.dataset.working) return;
  if (listening && !['mic', 'discard', 'sidebar', 'sound'].includes(b.dataset.action))
    voiceInput.cancel();
  if (b.dataset.page) {
    show(b.dataset.page);
    return;
  }
  if (!b.dataset.action) return;
  b.dataset.working = '1';
  try {
    await action(b.dataset.action, b.dataset.v || '', b);
  } catch (e) {
    fail(e);
  } finally {
    delete b.dataset.working;
  }
});
function offline(e) {
  $('device').textContent = 'Disconnected';
  document.querySelector('.light').style.background = '#ec8979';
  if (!ready) {
    $('subtitle').textContent = e.message;
    toast(e.message);
  }
}
clock();
syncControls();
window.speechSynthesis?.getVoices();
show('home');
refresh().catch(offline);
setInterval(() => {
  clock();
  badges();
}, 1000);
setInterval(() => {
  if (!document.hidden) refresh().catch(offline);
}, 6000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh().catch(offline);
});
