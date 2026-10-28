const byId = id => document.getElementById(id);
const chatMessages = byId('chat-messages');
const chatInput = byId('chat-input');
const sendBtn = byId('send-btn');
const stopBtn = byId('stop-btn');
const lockBtn = byId('lock-btn');
const streamImg = byId('pikvm-stream');
const streamPlaceholder = byId('stream-placeholder');
const refreshBtn = byId('refresh-sync-btn');
const loader = byId('loader-overlay');
const statusText = byId('operator-status-text');
const authPanel = byId('auth-panel');
const authError = byId('auth-error');
const tokenInput = byId('operator-token');
const connectionBadge = byId('connection-status');
const quickPrompts = byId('quick-prompts');
const tokenStorage = 'operatorToken';
const sessionStorageKey = 'operatorSessionId';
let operatorToken = window.sessionStorage.getItem(tokenStorage) || '';
const sessionId = window.sessionStorage.getItem(sessionStorageKey) || window.crypto.randomUUID();
window.sessionStorage.setItem(sessionStorageKey, sessionId);
const messageHistory = [];
let running = false;
let connected = false;
let snapshotPending = false;
let snapshotUrl;

function updateControls() {
  chatInput.disabled = !connected || running;
  sendBtn.disabled = !connected || running;
  stopBtn.disabled = !connected || !running;
  refreshBtn.disabled = !connected;
  lockBtn.disabled = !connected || running;
  loader.classList.toggle('hidden', !running);
}

function lock() {
  connected = false;
  operatorToken = '';
  window.sessionStorage.removeItem(tokenStorage);
  authPanel.classList.remove('hidden');
  connectionBadge.textContent = 'Locked';
  connectionBadge.classList.remove('connected');
  streamImg.removeAttribute('src');
  if (streamPlaceholder) streamPlaceholder.classList.remove('hidden');
  if (snapshotUrl) URL.revokeObjectURL(snapshotUrl);
  snapshotUrl = undefined;
  updateControls();
}

async function apiFetch(route, options = {}) {
  const response = await fetch(route, {
    ...options, cache: 'no-store', credentials: 'omit',
    headers: { ...options.headers, Authorization: `Bearer ${operatorToken}` },
  });
  if (!response.ok) {
    if (response.status === 401) lock();
    let message = `Request failed (${response.status}).`;
    try { message = (await response.json()).error || message; } catch { /* Keep status fallback. */ }
    throw new Error(message);
  }
  return response;
}

async function refreshSnapshot() {
  if (!connected || snapshotPending) return;
  snapshotPending = true;
  try {
    const response = await apiFetch('/api/snapshot');
    const blob = await response.blob();
    if (!connected) return;
    const nextUrl = URL.createObjectURL(blob);
    streamImg.src = nextUrl;
    if (streamPlaceholder) streamPlaceholder.classList.add('hidden');
    if (snapshotUrl) URL.revokeObjectURL(snapshotUrl);
    snapshotUrl = nextUrl;
    connectionBadge.textContent = 'Connected to PiKVM';
    connectionBadge.classList.add('connected');
  } catch (error) {
    connectionBadge.textContent = connected ? 'Screen unavailable' : 'Locked';
    connectionBadge.classList.remove('connected');
    statusText.textContent = error.message;
  } finally { snapshotPending = false; }
}

function addMessage(role, text) {
  const wrapper = document.createElement('div');
  const classMap = {
    user: 'user-message',
    error: 'error-message',
    trace: 'trace-message',
    ai: 'ai-message',
  };
  wrapper.className = `message ${classMap[role] || 'ai-message'}`;
  const content = document.createElement('div');
  content.className = 'message-content';
  content.textContent = text;
  wrapper.appendChild(content);
  chatMessages.appendChild(wrapper);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function connect() {
  await apiFetch('/api/session');
  window.sessionStorage.setItem(tokenStorage, operatorToken);
  connected = true;
  authPanel.classList.add('hidden');
  tokenInput.value = '';
  authError.textContent = '';
  updateControls();
  await refreshSnapshot();
  chatInput.focus();
}

byId('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  operatorToken = tokenInput.value.trim();
  byId('connect-btn').disabled = true;
  try { await connect(); }
  catch (error) { authError.textContent = error.message; }
  finally { byId('connect-btn').disabled = false; }
});

async function stopTask() {
  if (!connected || !running) return;
  stopBtn.disabled = true;
  statusText.textContent = 'Stopping task...';
  try {
    const response = await apiFetch('/api/stop', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }),
    });
    addMessage('ai', (await response.json()).content);
  } catch (error) { addMessage('error', error.message); }
  finally { updateControls(); }
}

byId('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !connected || running) return;
  if (text.toLowerCase() === 'stop') { await stopTask(); return; }
  running = true;
  statusText.textContent = 'Starting task...';
  updateControls();
  addMessage('user', text);
  messageHistory.push({ role: 'user', content: text });
  chatInput.value = '';
  try {
    const response = await apiFetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: messageHistory, sessionId }),
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        const event = JSON.parse(part.slice(6));
        if (event.type === 'status') {
          statusText.textContent = event.data;
          if (typeof event.data === 'string' && (event.data.startsWith('Executing:') || event.data.startsWith('Result:'))) {
            addMessage('trace', event.data);
          }
        } else if (event.type === 'done') {
          addMessage('ai', event.data);
          messageHistory.push({ role: 'assistant', content: event.data });
        } else if (event.type === 'error') addMessage('error', event.data);
      }
    }
  } catch (error) { addMessage('error', error.message); }
  finally {
    running = false;
    updateControls();
    await refreshSnapshot();
    chatInput.focus();
  }
});

if (quickPrompts) {
  quickPrompts.addEventListener('click', event => {
    const chip = event.target.closest('.prompt-chip');
    if (!chip || !connected || running) return;
    chatInput.value = chip.getAttribute('data-prompt') || '';
    chatInput.focus();
  });
}

stopBtn.addEventListener('click', stopTask);
lockBtn.addEventListener('click', lock);
refreshBtn.addEventListener('click', refreshSnapshot);
setInterval(() => { if (!running) refreshSnapshot(); }, 1500);
if (operatorToken) connect().catch(error => { lock(); authError.textContent = error.message; });
