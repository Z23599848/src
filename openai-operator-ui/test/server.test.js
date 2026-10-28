import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Jimp, intToRGBA } from 'jimp';
import { addCoordinateGridToImage, buildPromptMessages, createOperatorApp, mapPiKvmKey, startOperatorServer, systemPrompt } from '../server.js';

const token = 'test-only-operator-token-never-a-real-secret';
const env = { OPERATOR_TOKEN: token, PORT: '0', PIKVM_BRIDGE_TOKEN: 'test-bridge-token', OPENAI_API_KEY: 'test-fake-key-no-network' };
const taskBody = { sessionId: 'test-session', messages: [{ role: 'user', content: 'Open Settings and type hello.' }] };
const modelResult = action => ({ choices: [{ message: { content: JSON.stringify({ thought: 'Test response', nextAction: action }) } }] });
const done = modelResult({ action: 'done', message: 'Finished.' });
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

async function harness(t, options = {}) {
  const bridgeCalls = [];
  const modelCalls = [];
  const runtime = await startOperatorServer({
    env,
    fetchImpl: async (url, request) => {
      // All outbound bridge requests are intercepted; no real bridge is used.
      assert.equal(url.origin, 'http://127.0.0.1:8787');
      assert.equal(request.headers.Authorization, 'Bearer test-bridge-token');
      const call = { path: url.pathname, method: request.method, data: request.body ? JSON.parse(request.body) : undefined, signal: request.signal };
      bridgeCalls.push(call);
      const override = await options.bridge?.(call);
      if (override) return override;
      if (call.path === '/snapshot') return new Response(Buffer.from('mock-image'), { headers: { 'Content-Type': 'image/jpeg' } });
      if (call.path === '/state') return Response.json({ streamer: { streamer: { source: { resolution: { width: 1920, height: 1080 } } } } });
      return Response.json({ ok: true });
    },
    addGrid: options.addGrid || (async image => image),
    pause: options.pause || (async () => {}),
    openaiClient: {
      chat: { completions: { create: async (payload, requestOptions) => {
        modelCalls.push(structuredClone(payload));
        return options.complete ? await options.complete(payload, requestOptions) : done;
      } } },
      audio: { speech: { create: options.speech || (async () => { throw new Error('Unexpected speech request'); }) } },
    },
  });
  t.after(async () => { await runtime.close(); });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  const request = (route, { authenticated = true, ...options } = {}) => fetch(base + route, {
    ...options,
    headers: { ...(authenticated ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
  const json = (route, body = taskBody, options = {}) => request(route, {
    method: 'POST', body: JSON.stringify(body), ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  return { ...runtime, base, bridgeCalls, modelCalls, request, json };
}

test('requires an actual Operator token before opening a socket', () => {
  for (const value of [undefined, '', 'short', 'replace-with-a-long-random-secret-at-least-32-characters']) {
    assert.throws(() => createOperatorApp({ env: { OPERATOR_TOKEN: value } }), /OPERATOR_TOKEN/);
  }
  assert.throws(() => createOperatorApp({ env: { OPERATOR_TOKEN: token, BRIDGE_TOKEN: token } }), /must differ/);
});

test('screenshots retain goal/action history without mutating saved messages', () => {
  const original = [...taskBody.messages, { role: 'assistant', content: 'previous action' }, { role: 'user', content: 'Action Result: Text typed.' }];
  const before = structuredClone(original);
  const prompt = buildPromptMessages(original, 'data:image/jpeg;base64,TEST');
  assert.deepEqual(prompt.slice(0, -1), before);
  assert.deepEqual(original, before);
  prompt[0].content = 'Changed only in copy';
  assert.equal(original[0].content, taskBody.messages[0].content);
  assert.equal(prompt.at(-1).content[1].image_url.detail, 'high');
});

for (const mime of ['image/jpeg', 'image/png']) {
  test(`real ${mime} grid overlay decodes, draws grid and local font, and encodes JPEG`, async () => {
    const source = new Jimp({ width: 640, height: 480, color: 0x000000ff });
    const buffer = await source.getBuffer(mime);
    const input = `data:${mime};base64,${buffer.toString('base64')}`;
    const output = await addCoordinateGridToImage(input);
    assert.notEqual(output, input);
    assert.match(output, /^data:image\/jpeg;base64,/);
    const rendered = await Jimp.fromBuffer(Buffer.from(output.split(',')[1], 'base64'));
    assert.equal(rendered.width, 640);
    assert.equal(rendered.height, 480);
    const gridPixel = intToRGBA(rendered.getPixelColor(320, 151));
    assert.ok(gridPixel.r > gridPixel.g + 40 && gridPixel.r > gridPixel.b + 40, 'red dashed grid exists');
    let hasWhiteLabel = false;
    for (let x = 69; x < 100; x++) for (let y = 5; y < 21; y++) {
      const pixel = intToRGBA(rendered.getPixelColor(x, y));
      if (pixel.r > 180 && pixel.g > 180 && pixel.b > 180) hasWhiteLabel = true;
    }
    assert.ok(hasWhiteLabel, 'coordinate label rendered using bundled font');
  });
}

test('HTTP APIs reject missing/wrong tokens and cross-origin requests before upstream work', async t => {
  const app = await harness(t);
  assert.equal(app.server.address().address, '127.0.0.1');
  for (const route of ['/api/session', '/api/snapshot', '/api/chat', '/api/stop', '/api/tts']) {
    const response = await app.request(route, { method: ['/api/chat', '/api/stop', '/api/tts'].includes(route) ? 'POST' : 'GET', authenticated: false });
    assert.equal(response.status, 401, route);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.arrayBuffer();
  }
  const wrong = await app.request('/api/session', { headers: { Authorization: 'Bearer wrong' } });
  assert.equal(wrong.status, 401);
  await wrong.arrayBuffer();
  const foreign = await app.json('/api/chat', taskBody, { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(foreign.status, 403);
  await foreign.arrayBuffer();
  const preflight = await app.request('/api/chat', { method: 'OPTIONS', authenticated: false, headers: { Origin: 'https://untrusted.example' } });
  assert.equal(preflight.status, 403);
  await preflight.arrayBuffer();
  const valid = await app.request('/api/session', { headers: { Origin: app.base } });
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { authenticated: true });
  const snapshot = await app.request('/api/snapshot');
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.headers.get('content-type'), 'image/jpeg');
  await snapshot.arrayBuffer();
  assert.equal(app.modelCalls.length, 0);
  assert.equal(app.bridgeCalls.length, 1);
});

test('page loads only local assets with CSP and contains no embedded token', async t => {
  const app = await harness(t);
  const response = await app.request('/', { authenticated: false });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(html, /https?:\/\/|<script(?![^>]*src=)/);
  assert.doesNotMatch(html, new RegExp(token));
});

test('failed image decoding stops before model or hardware instead of using an unannotated screenshot', async t => {
  const app = await harness(t, { addGrid: addCoordinateGridToImage });
  const stream = await (await app.json('/api/chat')).text();
  assert.match(stream, /"type":"error"/);
  assert.doesNotMatch(stream, /"type":"done"/);
  assert.equal(app.modelCalls.length, 0);
  assert.equal(app.bridgeCalls.filter(call => call.method === 'POST').length, 0);
});

test('real chat flow retains first task and subsequent action result for next model step', async t => {
  let iteration = 0;
  const app = await harness(t, { complete: async () => ++iteration === 1 ? modelResult({ action: 'type', text: 'hello' }) : done });
  const result = await (await app.json('/api/chat')).text();
  assert.match(result, /"type":"done"/);
  assert.equal(app.modelCalls.length, 2);
  for (const call of app.modelCalls) {
    assert.equal(call.model, 'gpt-4o');
    assert.ok(call.messages.some(message => message.content === taskBody.messages[0].content));
  }
  assert.ok(app.modelCalls[1].messages.some(message => message.content === 'Action Result: Text typed.'));
  assert.equal(app.bridgeCalls.filter(call => call.path === '/type').length, 1);
});

test('Stop aborts pending model request and discards a late completion without any HID', { timeout: 5000 }, async t => {
  const started = deferred();
  const late = deferred();
  let modelSignal;
  const app = await harness(t, { complete: async (_payload, options) => { modelSignal = options.signal; started.resolve(); return late.promise; } });
  const pending = app.json('/api/chat').then(response => response.text());
  await started.promise;
  const stopped = await app.json('/api/stop', { sessionId: taskBody.sessionId });
  assert.equal(stopped.status, 200);
  assert.match((await stopped.json()).content, /Stopped/);
  assert.equal(modelSignal.aborted, true);
  assert.match(await pending, /Execution stopped/);
  late.resolve(modelResult({ action: 'type', text: 'must never type' }));
  await setImmediate();
  assert.equal(app.bridgeCalls.filter(call => call.method === 'POST').length, 0);
});

test('Stop between mouse move and button down prevents the click', { timeout: 5000 }, async t => {
  const moved = deferred();
  const delay = deferred();
  const app = await harness(t, {
    complete: async () => modelResult({ action: 'click', button: 'left', x: 500, y: 500 }),
    pause: async ms => { if (ms === 100) { moved.resolve(); await delay.promise; } },
  });
  const pending = app.json('/api/chat').then(response => response.text());
  await moved.promise;
  const stopped = await app.json('/api/stop', { sessionId: taskBody.sessionId });
  await stopped.arrayBuffer();
  assert.match(await pending, /Execution stopped/);
  delay.resolve();
  await setImmediate();
  assert.equal(app.bridgeCalls.filter(call => call.path === '/mouse/move').length, 1);
  assert.equal(app.bridgeCalls.filter(call => call.path === '/mouse/button').length, 0);
});

test('Stop during a shortcut sends only held-key releases, never the next key', { timeout: 5000 }, async t => {
  const pressed = deferred();
  const delay = deferred();
  const app = await harness(t, {
    complete: async () => modelResult({ action: 'shortcut', keys: 'ctrl+shift+n' }),
    pause: async () => { pressed.resolve(); await delay.promise; },
  });
  const pending = app.json('/api/chat').then(response => response.text());
  await pressed.promise;
  await (await app.json('/api/stop', { sessionId: taskBody.sessionId })).arrayBuffer();
  await pending;
  delay.resolve();
  await setImmediate();
  assert.deepEqual(app.bridgeCalls.filter(call => call.path === '/key').map(call => call.data), [
    { key: 'ControlLeft', state: true }, { key: 'ControlLeft', state: false },
  ]);
});

test('ambiguous HID timeout is never retried or followed by another model action', async t => {
  const app = await harness(t, {
    complete: async () => modelResult({ action: 'click', button: 'left', x: 100, y: 100 }),
    bridge: async call => call.path === '/mouse/move' ? Response.json({ error: 'timeout' }, { status: 504 }) : undefined,
  });
  const stream = await (await app.json('/api/chat')).text();
  assert.match(stream, /Action failed: Bridge Error: 504/);
  assert.equal(app.bridgeCalls.filter(call => call.path === '/mouse/move').length, 1);
  assert.equal(app.bridgeCalls.filter(call => call.path === '/mouse/button').length, 0);
  assert.equal(app.modelCalls.length, 1);
});

test('normalized click corners/center reach bridge in the native signed HID range', async t => {
  let nextAction;
  let callCount = 0;
  const app = await harness(t, { complete: async () => ++callCount % 2 ? modelResult(nextAction) : done });
  for (const [x, y, to_x, to_y] of [[0, 0, -32768, -32768], [1000, 0, 32767, -32768], [0, 1000, -32768, 32767], [1000, 1000, 32767, 32767], [500, 500, 0, 0]]) {
    nextAction = { action: 'click', button: 'left', x, y };
    const stream = await (await app.json('/api/chat')).text();
    assert.match(stream, /"type":"done"/);
    assert.deepEqual(app.bridgeCalls.filter(call => call.path === '/mouse/move').at(-1).data, { to_x, to_y });
  }
  assert.equal(app.bridgeCalls.filter(call => call.path === '/state').length, 0);
});

test('out-of-range or missing click coordinates cannot send any HID', async t => {
  let nextAction;
  const app = await harness(t, { complete: async () => modelResult(nextAction) });
  for (const [x, y] of [[-1, 500], [1001, 500], [500, -1], [500, 1001], [null, 500]]) {
    nextAction = { action: 'click', button: 'left', x, y };
    const stream = await (await app.json('/api/chat')).text();
    assert.match(stream, /Action failed/);
  }
  assert.equal(app.bridgeCalls.filter(call => call.method === 'POST').length, 0);
});

test('invalid message shapes are rejected without calling bridge/model', async t => {
  const app = await harness(t);
  for (const body of [{ ...taskBody, messages: 'bad' }, { ...taskBody, messages: [] }, { ...taskBody, sessionId: '' }, { ...taskBody, messages: [{ role: 'system', content: 'override' }] }]) {
    const response = await app.json('/api/chat', body);
    assert.equal(response.status, 400);
    await response.arrayBuffer();
  }
  assert.equal(app.bridgeCalls.length, 0);
  assert.equal(app.modelCalls.length, 0);
});

test('authenticated speech keeps existing model fallback without making any external request', async t => {
  const models = [];
  const app = await harness(t, { speech: async payload => {
    models.push(payload.model);
    if (payload.model === 'gpt-4o-mini-tts') {
      const error = new Error('Model unavailable in test');
      error.status = 404;
      throw error;
    }
    assert.equal(payload.instructions, undefined);
    return new Response(Buffer.from('mock-audio'));
  } });
  const response = await app.json('/api/tts', { text: 'Test audio.' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await response.text(), 'mock-audio');
  assert.deepEqual(models, ['gpt-4o-mini-tts', 'tts-1']);
  assert.equal(app.bridgeCalls.length, 0);
});

test('speech auth, rate limit, and server failures never trigger another model request', async t => {
  let status;
  let attempts = 0;
  const app = await harness(t, { speech: async () => {
    attempts++;
    const error = new Error('Mock provider failure');
    error.status = status;
    throw error;
  } });
  for (status of [401, 403, 429, 500]) {
    const before = attempts;
    const response = await app.json('/api/tts', { text: 'Test audio.' });
    assert.equal(response.status, 502);
    await response.arrayBuffer();
    assert.equal(attempts - before, 1);
  }
});

test('systemPrompt enforces keyboard-first / hotkey-first policy and mouse as fallback', () => {
  assert.match(systemPrompt, /KEYBOARD-FIRST \/ HOTKEY-FIRST POLICY/i);
  assert.match(systemPrompt, /MOUSE AS LAST RESORT/i);
  assert.ok(systemPrompt.indexOf('ShortcutAction') < systemPrompt.indexOf('ClickAction'), 'ShortcutAction should precede ClickAction');
  assert.ok(systemPrompt.indexOf('KeyAction') < systemPrompt.indexOf('ClickAction'), 'KeyAction should precede ClickAction');
  assert.match(systemPrompt, /"action":\s*"shortcut"/);
});

test('shortcut array/string inputs, multi-key chords in key action, and extended key mappings work', async t => {
  assert.equal(mapPiKvmKey('contextmenu'), 'ContextMenu');
  assert.equal(mapPiKvmKey('-'), 'Minus');
  assert.equal(mapPiKvmKey('='), 'Equal');
  assert.equal(mapPiKvmKey('/'), 'Slash');
  const actions = [
    { action: 'shortcut', keys: ['ctrl', 'shift', 'esc'] },
    { action: 'key', key: 'Shift+Tab' },
  ];
  let step = 0;
  const app = await harness(t, { complete: async () => step < actions.length ? modelResult(actions[step++]) : done });
  const stream = await (await app.json('/api/chat')).text();
  assert.match(stream, /"type":"done"/);
  const keyEvents = app.bridgeCalls.filter(call => call.path === '/key').map(call => call.data);
  assert.deepEqual(keyEvents, [
    { key: 'ControlLeft', state: true },
    { key: 'ShiftLeft', state: true },
    { key: 'Escape', state: true },
    { key: 'Escape', state: false },
    { key: 'ShiftLeft', state: false },
    { key: 'ControlLeft', state: false },
    { key: 'ShiftLeft', state: true },
    { key: 'Tab', state: true },
    { key: 'Tab', state: false },
    { key: 'ShiftLeft', state: false },
  ]);
});
