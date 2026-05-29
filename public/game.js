// ============================================================================
// The Infinite Archive — terminal client
// ----------------------------------------------------------------------------
// • Joins a session (POST /api/join) and stores the token in localStorage.
// • Sends commands (POST /api/cmd); private results print immediately.
// • Short-polls /api/state every POLL_MS to sync room, roster, inventory, and
//   the shared chat/event stream (deduped by global chat id).
// ============================================================================

const API = '/api';
const POLL_MS = 2000;
const TOKEN_KEY = 'ta_token';

const el = {
  gate: document.getElementById('gate'),
  gateForm: document.getElementById('gate-form'),
  gateName: document.getElementById('gate-name'),
  gateError: document.getElementById('gate-error'),
  screen: document.getElementById('screen'),
  form: document.getElementById('prompt-form'),
  input: document.getElementById('prompt-input'),
  barRoom: document.getElementById('bar-room'),
  barStatus: document.getElementById('bar-status'),
  panelRoom: document.getElementById('panel-room'),
  panelSelf: document.getElementById('panel-self'),
  panelViewport: document.getElementById('panel-viewport'),
  panelPlayers: document.getElementById('panel-players'),
  panelInv: document.getElementById('panel-inv'),
};

const state = {
  token: null,
  name: null,
  roomId: null,
  cursor: 0, // highest chat id seen
  history: [], // command history
  histIdx: -1,
  pollTimer: null,
  polling: false,
};

const ITEM_LABELS = { page: 'a torn page', mirror: 'the foxed mirror' };

// --- rendering -------------------------------------------------------------

function atBottom() {
  const s = el.screen;
  return s.scrollHeight - s.scrollTop - s.clientHeight < 40;
}

function scrollToBottom() {
  el.screen.scrollTop = el.screen.scrollHeight;
}

function printLine(text, cls = 'line') {
  const stick = atBottom();
  const div = document.createElement('div');
  div.className = cls;
  if (text === '' || text == null) {
    div.className = 'line-blank';
  } else {
    div.textContent = text;
  }
  el.screen.appendChild(div);
  if (stick) scrollToBottom();
}

function printLines(lines, cls) {
  if (!lines || !lines.length) return;
  for (const l of lines) printLine(l, cls);
}

function printSay(name, message) {
  const stick = atBottom();
  const div = document.createElement('div');
  div.className = 'line line-say';
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = name;
  div.appendChild(who);
  div.appendChild(document.createTextNode(`: ${message}`));
  el.screen.appendChild(div);
  if (stick) scrollToBottom();
}

function setStatus(label, stateName) {
  el.barStatus.textContent = label;
  el.barStatus.dataset.state = stateName;
}

// --- API -------------------------------------------------------------------

async function api(path, opts) {
  const res = await fetch(`${API}${path}`, opts);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    err.data = data;
    throw err;
  }
  return res.json();
}

async function join(name) {
  return api('/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

async function sendCommand(command) {
  return api('/cmd', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: state.token, command }),
  });
}

async function fetchState() {
  const params = new URLSearchParams({ token: state.token, since: String(state.cursor) });
  return api(`/state?${params.toString()}`, { method: 'GET' });
}

// --- session lifecycle -----------------------------------------------------

function showGate(message) {
  el.gate.classList.remove('hidden');
  if (message) el.gateError.textContent = message;
  el.gateName.focus();
}

function hideGate() {
  el.gate.classList.add('hidden');
  el.input.focus();
}

async function beginSession(name) {
  setStatus('◌ connecting', 'offline');
  let info;
  try {
    info = await join(name);
  } catch (err) {
    showGate(`The Archive could not admit you: ${err.message}`);
    setStatus('○ offline', 'error');
    return;
  }

  state.token = info.token;
  state.name = info.name;
  state.roomId = info.roomId;
  state.cursor = Number(info.cursor) || 0;
  localStorage.setItem(TOKEN_KEY, info.token);

  hideGate();
  el.screen.innerHTML = '';
  printLines(
    [
      'THE INFINITE ARCHIVE',
      'A philosophical-horror escape — for one reader, or many.',
      '',
      `You are admitted as ${info.name}. Type "help" for your verbs.`,
      '',
    ],
    'line line-meta'
  );

  // Initial room description via a real look command.
  await runCommand('look', { echo: false });
  setStatus('● online', 'online');
  startPolling();
}

async function resumeSession(token) {
  state.token = token;
  setStatus('◌ resuming', 'offline');
  try {
    const snap = await fetchState();
    state.name = snap.player.name;
    state.roomId = snap.player.roomId;
    hideGate();
    el.screen.innerHTML = '';
    printLines(
      [`Welcome back, ${snap.player.name}. The shelves remember you.`, ''],
      'line line-meta'
    );
    applyState(snap, { silentChat: true });
    await runCommand('look', { echo: false });
    setStatus('● online', 'online');
    startPolling();
  } catch (err) {
    // Stale token — fall back to the gate.
    localStorage.removeItem(TOKEN_KEY);
    state.token = null;
    showGate();
    setStatus('○ offline', 'offline');
  }
}

// --- command handling ------------------------------------------------------

async function runCommand(command, { echo = true } = {}) {
  if (echo) printLine(`> ${command}`, 'line line-echo');
  try {
    const res = await sendCommand(command);
    printLines(res.lines, 'line');
    // Pull shared events (including our own speech) right away for snappiness.
    await poll();
  } catch (err) {
    if (err.status === 401 || err.code === 'NO_SESSION') {
      handleLostSession();
      return;
    }
    printLine(`The Archive falters: ${err.message}`, 'line line-error');
  }
}

function handleLostSession() {
  stopPolling();
  localStorage.removeItem(TOKEN_KEY);
  state.token = null;
  setStatus('○ offline', 'error');
  printLine('Your thread to the Archive has frayed. Re-enter to continue.', 'line line-error');
  showGate('Your session expired. Enter a name to return.');
}

// --- polling / sync --------------------------------------------------------

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(poll, POLL_MS);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function poll() {
  if (!state.token || state.polling) return;
  state.polling = true;
  try {
    const snap = await fetchState();
    applyState(snap);
    if (el.barStatus.dataset.state !== 'online') setStatus('● online', 'online');
  } catch (err) {
    if (err.status === 401 || err.code === 'NO_SESSION') {
      handleLostSession();
    } else {
      setStatus('● reconnecting', 'error');
    }
  } finally {
    state.polling = false;
  }
}

function applyState(snap, { silentChat = false } = {}) {
  // Room header + panel.
  state.roomId = snap.room.id;
  el.barRoom.textContent = snap.room.name;
  el.panelRoom.textContent = snap.room.name;
  el.panelSelf.textContent = snap.player.name;
  el.panelViewport.textContent =
    snap.player.viewport ? `${snap.player.viewport} strokes` : '';

  // Roster.
  renderList(
    el.panelPlayers,
    snap.players,
    (name) => name,
    (name) => name === snap.player.name,
    'no one yet'
  );

  // Inventory.
  renderList(
    el.panelInv,
    snap.player.inventory || [],
    (item) => ITEM_LABELS[item] || item,
    () => false,
    'nothing'
  );

  // Chat / event stream (deduped by global id).
  if (snap.chat && snap.chat.length) {
    for (const c of snap.chat) {
      if (c.id > state.cursor) state.cursor = c.id;
      if (silentChat) continue;
      if (c.type === 'say') printSay(c.name, c.message);
      else if (c.type === 'system') printLine(c.message, 'line line-system');
      else printLine(c.message, 'line');
    }
  }
}

function renderList(ul, items, label, isSelf, emptyText) {
  ul.innerHTML = '';
  if (!items || !items.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = emptyText;
    ul.appendChild(li);
    return;
  }
  for (const item of items) {
    const li = document.createElement('li');
    if (isSelf(item)) li.className = 'you';
    li.textContent = label(item);
    ul.appendChild(li);
  }
}

// --- input wiring ----------------------------------------------------------

el.form.addEventListener('submit', (e) => {
  e.preventDefault();
  const command = el.input.value.trim();
  el.input.value = '';
  if (!command) return;
  state.history.push(command);
  if (state.history.length > 100) state.history.shift();
  state.histIdx = state.history.length;
  runCommand(command);
});

el.input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp') {
    if (state.histIdx > 0) {
      state.histIdx -= 1;
      el.input.value = state.history[state.histIdx] || '';
      moveCaretToEnd(el.input);
      e.preventDefault();
    }
  } else if (e.key === 'ArrowDown') {
    if (state.histIdx < state.history.length - 1) {
      state.histIdx += 1;
      el.input.value = state.history[state.histIdx] || '';
    } else {
      state.histIdx = state.history.length;
      el.input.value = '';
    }
    e.preventDefault();
  }
});

function moveCaretToEnd(input) {
  const v = input.value;
  input.value = '';
  input.value = v;
}

el.gateForm.addEventListener('submit', (e) => {
  e.preventDefault();
  el.gateError.textContent = '';
  const name = el.gateName.value.trim();
  beginSession(name);
});

// Keep focus on the prompt when clicking anywhere in the terminal body.
document.getElementById('terminal').addEventListener('click', (e) => {
  if (window.getSelection().toString()) return; // don't steal text selection
  if (e.target.tagName !== 'INPUT') el.input.focus();
});

// Pause polling while hidden; resume (and catch up) when visible again.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopPolling();
  } else if (state.token) {
    poll();
    startPolling();
  }
});

window.addEventListener('beforeunload', stopPolling);

// --- boot ------------------------------------------------------------------

(function boot() {
  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved) {
    resumeSession(saved);
  } else {
    showGate();
  }
})();
