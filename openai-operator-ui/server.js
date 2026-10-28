import express from 'express';
import { OpenAI } from 'openai';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Jimp, loadFont } from 'jimp';
import { SANS_16_WHITE } from 'jimp/fonts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const systemPrompt = "You are an autonomous AI Operator controlling a machine via PiKVM. You CAN and DO see screenshots.\nThe screenshot is overlaid with a red dashed 10x10 Coordinate Grid scaling from 0 to 1000 in both X and Y axis.\n\nCRITICAL DIRECTIVES:\n1. Evaluate the visual screenshot completely.\n2. Formulate a 'thought' about what to do next based on your goal.\n3. KEYBOARD-FIRST / HOTKEY-FIRST POLICY (MANDATORY): Always use keyboard shortcuts (ShortcutAction), keystrokes (KeyAction), and typing (TypeAction) as much as possible. Hardware keyboard HID injection is deterministic and resolution-independent.\n   - Prefer OS and app hotkeys (e.g., 'win', 'win+r', 'alt+tab', 'alt+f4', 'ctrl+shift+esc', 'ctrl+alt+t', 'ctrl+c', 'ctrl+v', 'ctrl+l', 'ctrl+t', 'ctrl+w', 'ctrl+s', 'ctrl+f', 'shift+tab').\n   - Prefer keyboard UI navigation (e.g., 'Tab', 'shift+tab', 'Enter', 'Space', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F1'-'F12') to focus fields, activate buttons, and navigate menus, terminals, installers, or BIOS.\n   - MOUSE AS LAST RESORT: Only use ClickAction when a target element cannot be reached, focused, or triggered via keyboard shortcuts or keystrokes. When mouse use is unavoidable, use the 10x10 dashed Grid to estimate coordinates (0 to 1000).\n4. Decide on exactly ONE 'nextAction' from the allowed Types:\n   - ShortcutAction (PREFERRED): { \"action\": \"shortcut\", \"keys\": \"ctrl+c\" }\n   - KeyAction (PREFERRED): { \"action\": \"key\", \"key\": \"Enter|Escape|Tab|Space|ArrowDown|F2|...\" }\n   - TypeAction (PREFERRED): { \"action\": \"type\", \"text\": \"string\" }\n   - ClickAction (FALLBACK ONLY when keyboard cannot accomplish the step): { \"action\": \"click\", \"button\": \"left|right\", \"x\": number, \"y\": number }\n   - DoneAction: { \"action\": \"done\", \"message\": \"Task complete.\" }\n\nOUTPUT FORMAT (JSON Object):\n{\n  \"thought\": \"I should use the win+r keyboard shortcut to open the Run dialog directly instead of using the mouse.\",\n  \"nextAction\": { \"action\": \"shortcut\", \"keys\": \"win+r\" }\n}";

function stoppedError() {
  return new DOMException('Execution stopped. No further actions will be started.', 'AbortError');
}

// Stop even if an injected client ignores AbortSignal. Its eventual response
// remains handled and can never dispatch another physical input.
async function cancellable(promise, signal) {
  if (!signal) return await promise;
  signal.throwIfAborted();
  let onAbort;
  const cancellation = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason || stoppedError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const result = await Promise.race([promise, cancellation]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function buildPromptMessages(messages, screenshot) {
  // Screenshots are temporary messages, never replacements for the goal,
  // previous assistant actions, or action results in the saved history.
  return [...structuredClone(messages), {
    role: 'user',
    content: [
      { type: 'text', text: '(Latest Desktop Appearance attached below)' },
      { type: 'image_url', image_url: { url: screenshot, detail: 'high' } },
    ],
  }];
}

function scaleCoordinate(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 1000) throw new Error('Mouse coordinates must be between 0 and 1000.');
  // PiKVM /hid/events/send_mouse_move_abs uses the signed USB HID range;
  // screenshot dimensions are unrelated to the wire coordinates.
  return Math.round((numeric / 1000) * 65535) - 32768;
}

export function mapPiKvmKey(value) {
  const key = String(value || '').trim();
  const lower = key.toLowerCase();

  if (['ctrl', 'control', 'leftctrl'].includes(lower)) return 'ControlLeft';
  if (['rctrl', 'rightctrl'].includes(lower)) return 'ControlRight';
  if (['shift', 'leftshift'].includes(lower)) return 'ShiftLeft';
  if (['rshift', 'rightshift'].includes(lower)) return 'ShiftRight';
  if (['alt', 'leftalt'].includes(lower)) return 'AltLeft';
  if (['ralt', 'rightalt', 'altgr'].includes(lower)) return 'AltRight';
  if (['win', 'super', 'cmd', 'leftmeta', 'meta'].includes(lower)) return 'MetaLeft';
  if (['rwin', 'rightmeta'].includes(lower)) return 'MetaRight';
  if (['enter', 'return'].includes(lower)) return 'Enter';
  if (['esc', 'escape'].includes(lower)) return 'Escape';
  if (['backspace', 'bsp', 'back'].includes(lower)) return 'Backspace';
  if (['del', 'delete'].includes(lower)) return 'Delete';
  if (['ins', 'insert'].includes(lower)) return 'Insert';
  if (['tab'].includes(lower)) return 'Tab';
  if (['space', 'spacebar'].includes(lower)) return 'Space';
  if (['home'].includes(lower)) return 'Home';
  if (['end'].includes(lower)) return 'End';
  if (['pgup', 'pageup'].includes(lower)) return 'PageUp';
  if (['pgdn', 'pgdown', 'pagedown'].includes(lower)) return 'PageDown';
  if (['up', 'arrowup'].includes(lower)) return 'ArrowUp';
  if (['down', 'arrowdown'].includes(lower)) return 'ArrowDown';
  if (['left', 'arrowleft'].includes(lower)) return 'ArrowLeft';
  if (['right', 'arrowright'].includes(lower)) return 'ArrowRight';
  if (['capslock', 'caps'].includes(lower)) return 'CapsLock';
  if (['printscreen', 'prtsc'].includes(lower)) return 'PrintScreen';
  if (['scrolllock'].includes(lower)) return 'ScrollLock';
  if (['pause', 'break'].includes(lower)) return 'Pause';
  if (['numlock'].includes(lower)) return 'NumLock';
  if (['contextmenu', 'menu', 'apps'].includes(lower)) return 'ContextMenu';
  if (['-', 'minus', 'hyphen'].includes(lower)) return 'Minus';
  if (['=', 'equal', 'equals', 'plus'].includes(lower)) return 'Equal';
  if (['[', 'bracketleft', 'lbracket'].includes(lower)) return 'BracketLeft';
  if ([']', 'bracketright', 'rbracket'].includes(lower)) return 'BracketRight';
  if (['\\', 'backslash'].includes(lower)) return 'Backslash';
  if ([';', 'semicolon'].includes(lower)) return 'Semicolon';
  if (["'", 'quote', 'apostrophe'].includes(lower)) return 'Quote';
  if (['`', 'backquote', 'grave', 'tilde'].includes(lower)) return 'Backquote';
  if ([',', 'comma'].includes(lower)) return 'Comma';
  if (['.', 'period', 'dot'].includes(lower)) return 'Period';
  if (['/', 'slash', 'forwardslash'].includes(lower)) return 'Slash';
  // F-keys
  const fMatch = lower.match(/^f(\d+)$/);
  if (fMatch) return `F${fMatch[1]}`;
  // Single letters/digits
  if (lower.length === 1 && /[a-z]/.test(lower)) return 'Key' + lower.toUpperCase();
  if (lower.length === 1 && /[0-9]/.test(lower)) return 'Digit' + lower;
  // Pass through anything already in USB HID format
  return key;
}


let gridFont;
export async function addCoordinateGridToImage(base64DataUri) {
    const b64 = base64DataUri.split(',')[1];
    const buffer = Buffer.from(b64, 'base64');
    const image = await Jimp.fromBuffer(buffer);
    const w = image.bitmap.width;
    const h = image.bitmap.height;
    for (let x = 1; x < 10; x++) {
      const px = Math.floor((w * x) / 10);
      for (let y = 0; y < h; y += 15) {
        for (let offset = 0; offset < 5 && y + offset < h; offset++) image.setPixelColor(0xFF0000FF, px, y + offset);
      }
    }
    for (let y = 1; y < 10; y++) {
      const py = Math.floor((h * y) / 10);
      for (let x = 0; x < w; x += 15) {
        for (let offset = 0; offset < 5 && x + offset < w; offset++) image.setPixelColor(0xFF0000FF, x + offset, py);
      }
    }
    const font = await (gridFont ||= loadFont(SANS_16_WHITE));
    for (let i = 1; i <= 9; i++) {
       image.print({ font, x: Math.floor((w * i) / 10) + 5, y: 5, text: `${i}00` });
       image.print({ font, x: 5, y: Math.floor((h * i) / 10) + 5, text: `${i}00` });
    }
    const outBuffer = await image.getBuffer('image/jpeg', { quality: 90 });
    return `data:image/jpeg;base64,${outBuffer.toString('base64')}`;
}



export function createOperatorApp(options = {}) {
  const env = options.env || process.env;
  const token = env.OPERATOR_TOKEN?.trim() || '';
  if (token.length < 32 || /^(replace|your[-_ ]|change[-_ ]|example|placeholder)/i.test(token)) {
    throw new Error('Set OPERATOR_TOKEN to a random secret of at least 32 characters.');
  }
  const bridgeUrl = env.PIKVM_BRIDGE_BASE_URL || 'http://127.0.0.1:8787';
  const bridgeToken = env.BRIDGE_TOKEN || env.PIKVM_BRIDGE_TOKEN || '';
  if (bridgeToken && token === bridgeToken) throw new Error('OPERATOR_TOKEN must differ from the bridge token.');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const addGrid = options.addGrid || addCoordinateGridToImage;
  const pause = options.pause || ((ms, signal) => sleep(ms, undefined, { signal }));
  const activeTasks = new Map();
  let openaiClient = options.openaiClient;

  function getOpenAIClient() {
    if (openaiClient) return openaiClient;
    const apiKey = env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new Error('OPENAI_API_KEY is required for operator and TTS requests.');
    openaiClient = new OpenAI({ apiKey });
    return openaiClient;
  }

  async function bridgeRequest(route, { method = 'GET', data, signal, bytes = false } = {}) {
    signal?.throwIfAborted();
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
    const response = await cancellable(fetchImpl(new URL(route, bridgeUrl), {
      method, signal: requestSignal,
      headers: { Authorization: `Bearer ${bridgeToken}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    }), requestSignal);
    if (!response.ok) {
      const error = new Error(`Bridge Error: ${response.status}`);
      error.status = response.status;
      throw error;
    }
    if (bytes) return {
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      data: Buffer.from(await cancellable(response.arrayBuffer(), requestSignal)),
    };
    return await cancellable(response.json(), requestSignal);
  }

  async function fetchSnapshot(signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        const snapshot = await bridgeRequest('/snapshot', { bytes: true, signal });
        const mimeType = snapshot.contentType.split(';')[0].trim();
        if (!mimeType.startsWith('image/')) throw new Error('Bridge returned a non-image snapshot.');
        return { ...snapshot, dataUri: `data:${mimeType};base64,${snapshot.data.toString('base64')}` };
      } catch (error) {
        signal?.throwIfAborted();
        if (error.status !== 503 || attempt >= 2) throw error;
        await cancellable(pause(1500 * (attempt + 1), signal), signal);
      }
    }
  }

  function assertActive(task) {
    task.controller.signal.throwIfAborted();
    if (activeTasks.get(task.sessionId) !== task) throw stoppedError();
  }

  // A timeout cannot tell us whether the target received a physical action.
  // Never retry HID input: duplicate clicks/keys may have destructive effects.
  async function postAction(task, route, data) {
    assertActive(task);
    return await bridgeRequest(route, { method: 'POST', data, signal: task.controller.signal });
  }

  async function releaseHeld(task) {
    const failures = [];
    // Releases remain allowed after cancellation. Only key/button up events
    // can pass through this cleanup path, never new actions.
    for (const key of [...task.heldKeys].reverse()) {
      try {
        await bridgeRequest('/key', { method: 'POST', data: { key, state: false }, signal: AbortSignal.timeout(3_000) });
        task.heldKeys.delete(key);
      } catch { failures.push(`key ${key}`); }
    }
    for (const button of task.heldButtons) {
      try {
        await bridgeRequest('/mouse/button', { method: 'POST', data: { button, state: false }, signal: AbortSignal.timeout(3_000) });
        task.heldButtons.delete(button);
      } catch { failures.push(`mouse ${button}`); }
    }
    return failures;
  }

  async function performAction(task, action) {
    const signal = task.controller.signal;
    assertActive(task);
    if (action.action === 'type') {
      if (typeof action.text !== 'string' || !action.text) throw new Error('Type action needs non-empty text.');
      await postAction(task, '/type', { text: action.text });
      return 'Text typed.';
    }
    if (action.action === 'click') {
      const button = action.button || 'left';
      if (!['left', 'right', 'middle'].includes(button)) throw new Error('Invalid mouse button.');
      if (!Number.isFinite(action.x) || !Number.isFinite(action.y)) throw new Error('Click action needs x/y coordinates.');
      await postAction(task, '/mouse/move', { to_x: scaleCoordinate(action.x), to_y: scaleCoordinate(action.y) });
      await cancellable(pause(100, signal), signal);
      assertActive(task);
      task.heldButtons.add(button);
      try {
        await postAction(task, '/mouse/button', { button, state: true });
        await cancellable(pause(200, signal), signal);
      } finally {
        const failures = await releaseHeld(task);
        if (failures.length) throw new Error(`Could not release ${failures.join(', ')}. Check the target controls.`);
      }
      assertActive(task);
      return `Clicked ${button}.`;
    }
    if (action.action === 'key' || action.action === 'shortcut') {
      if (action.action === 'shortcut' && typeof action.keys !== 'string' && !Array.isArray(action.keys)) throw new Error('Shortcut needs keys separated by +.');
      const keys = action.action === 'key' ? (typeof action.key === 'string' && action.key.includes('+') && action.key.trim() !== '+' ? action.key.split('+').map(key => key.trim()) : [action.key]) : (Array.isArray(action.keys) ? action.keys.map(key => typeof key === 'string' ? key.trim() : key) : action.keys.split('+').map(key => key.trim()));
      if (!keys.length || keys.some(key => typeof key !== 'string' || !key.trim())) throw new Error('Key action needs a key.');
      if (keys.length > 8) throw new Error('A shortcut supports at most 8 keys.');
      try {
        for (const key of keys.map(mapPiKvmKey)) {
          assertActive(task);
          task.heldKeys.add(key);
          await postAction(task, '/key', { key, state: true });
          await cancellable(pause(80, signal), signal);
        }
      } finally {
        const failures = await releaseHeld(task);
        if (failures.length) throw new Error(`Could not release ${failures.join(', ')}. Check the target controls.`);
      }
      assertActive(task);
      const shortcutLabel = Array.isArray(action.keys) ? action.keys.join('+') : action.keys;
      return action.action === 'key' ? `Sent key ${action.key}.` : `Sent shortcut ${shortcutLabel}.`;
    }
    throw new Error('Unknown action type.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const expectedOrigin = `${req.protocol}://${req.get('host')}`;
    if (req.get('origin') && req.get('origin') !== expectedOrigin) return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    const supplied = req.get('authorization') || '';
    const expected = `Bearer ${token}`;
    if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ error: 'Operator token required.' });
    }
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/api/session', (_req, res) => res.json({ authenticated: true }));
  app.get('/api/snapshot', async (_req, res) => {
    try {
      const snapshot = await fetchSnapshot();
      res.type(snapshot.contentType).send(snapshot.data);
    } catch (error) { res.status(error.status || 502).json({ error: error.message }); }
  });

  async function stopTask(sessionId) {
    const task = activeTasks.get(sessionId);
    if (!task) return [];
    task.controller.abort(stoppedError());
    return await task.finished;
  }

  app.post('/api/stop', async (req, res) => {
    const sessionId = req.body?.sessionId;
    if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 128) return res.status(400).json({ error: 'A sessionId of 1–128 characters is required.' });
    const failures = await stopTask(sessionId);
    res.json({ content: failures.length ? `Stopped, but could not release ${failures.join(', ')}. Check the target controls.` : 'Stopped. Pending work canceled; inputs already sent cannot be undone.' });
  });

  app.post('/api/chat', async (req, res) => {
    const { messages, sessionId } = req.body || {};
    if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 128) return res.status(400).json({ error: 'A sessionId of 1–128 characters is required.' });
    if (!Array.isArray(messages) || !messages.length || messages.length > 100 || messages.some(message => !message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim())) return res.status(400).json({ error: 'messages must contain 1–100 user/assistant text messages.' });
    if (messages.at(-1).role !== 'user') return res.status(400).json({ error: 'The final message must be from the user.' });
    if (messages.at(-1).content.trim().toLowerCase() === 'stop') {
      const failures = await stopTask(sessionId);
      return res.json({ content: failures.length ? 'Stopped; check the target for held controls.' : 'Stopped. Pending work canceled; inputs already sent cannot be undone.' });
    }
    // One target has one keyboard/mouse. Do not interleave unrelated sessions
    // and their cleanup releases on the same physical controls.
    if (activeTasks.size) return res.status(409).json({ error: 'Another task is running. Stop it before starting a new task.' });
    let finish;
    const task = { sessionId, controller: new AbortController(), heldKeys: new Set(), heldButtons: new Set(), finished: new Promise(resolve => { finish = resolve; }) };
    activeTasks.set(sessionId, task);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.flushHeaders();
    const sendEvent = (type, data) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify({ type, data })}\n\n`); };
    const disconnected = () => { if (!res.writableEnded) task.controller.abort(stoppedError()); };
    res.on('close', disconnected);
    let releaseFailures = [];
    try {
      const activeMessages = structuredClone(messages);
      sendEvent('status', 'Starting new task...');
      for (let loopCount = 0; loopCount < 15; loopCount++) {
        assertActive(task);
        sendEvent('status', 'Thinking...');
        const snapshot = await fetchSnapshot(task.controller.signal);
        const screenshot = await cancellable(addGrid(snapshot.dataUri), task.controller.signal);
        assertActive(task);
        const completion = await cancellable(getOpenAIClient().chat.completions.create({
          model: 'gpt-4o',
          messages: [{ role: 'system', content: systemPrompt }, ...buildPromptMessages(activeMessages, screenshot)],
          response_format: { type: 'json_object' }, max_tokens: 1024,
        }, { signal: task.controller.signal, maxRetries: 0 }), task.controller.signal);
        assertActive(task);
        let parsed;
        try { parsed = JSON.parse(completion.choices[0].message.content); }
        catch { throw new Error('AI returned invalid JSON.'); }
        const action = parsed?.nextAction;
        if (!action || typeof action.action !== 'string') throw new Error('AI returned no valid nextAction.');
        if (action.action === 'done') {
          sendEvent('done', `${parsed.thought || ''}${action.message ? ` - ${action.message}` : ''}`);
          return;
        }
        sendEvent('status', `Executing: ${action.action}`);
        let result;
        try {
          result = await performAction(task, action);
          sendEvent('status', `Result: ${result}`);
        } catch (error) {
          assertActive(task);
          throw new Error(`Action failed: ${error.message}`);
        }
        activeMessages.push({ role: 'assistant', content: JSON.stringify(parsed) });
        activeMessages.push({ role: 'user', content: `Action Result: ${result}` });
      }
      throw new Error('Task exceeded maximum iterations (15).');
    } catch (error) {
      sendEvent('error', task.controller.signal.aborted ? 'Execution stopped. No further actions will be started.' : error.message);
    } finally {
      releaseFailures = await releaseHeld(task);
      if (releaseFailures.length) sendEvent('error', `Could not release ${releaseFailures.join(', ')}. Check the target controls.`);
      if (activeTasks.get(sessionId) === task) activeTasks.delete(sessionId);
      res.off('close', disconnected);
      res.end();
      finish(releaseFailures);
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text } = req.body || {};
      if (typeof text !== 'string' || !text.trim() || text.length > 4096) return res.status(400).json({ error: 'text must contain 1–4096 characters.' });
      const payload = {
        model: 'gpt-4o-mini-tts', voice: 'echo', input: text,
        instructions: 'Warm, upbeat, reassuring, with a steady professional cadence.', response_format: 'mp3',
      };
      const requestOptions = { signal: AbortSignal.timeout(30_000), maxRetries: 0 };
      let audio;
      try {
        audio = await getOpenAIClient().audio.speech.create(payload, requestOptions);
      } catch (error) {
        if (![400, 404, 422].includes(error.status)) throw error;
        const { instructions, ...fallback } = payload;
        audio = await getOpenAIClient().audio.speech.create({ ...fallback, model: 'tts-1' }, requestOptions);
      }
      res.type('audio/mpeg').send(Buffer.from(await audio.arrayBuffer()));
    } catch (error) { res.status(502).json({ error: error.message }); }
  });
  app.locals.stopAll = async () => {
    for (const task of activeTasks.values()) task.controller.abort(stoppedError());
    await Promise.all([...activeTasks.values()].map(task => task.finished));
  };
  return app;
}

export async function startOperatorServer(options = {}) {
  if (!options.env) {
    dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
    dotenv.config({ path: path.join(__dirname, '.env') });
  }
  const env = options.env || process.env;
  const app = createOperatorApp({ ...options, env });
  const host = env.OPERATOR_HOST || '127.0.0.1';
  const port = env.PORT === undefined ? 8080 : Number(env.PORT);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(port, host, () => resolve(instance));
    instance.once('error', reject);
  });
  return { app, server, close: async () => {
    await app.locals.stopAll();
    await new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeIdleConnections(); });
  } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startOperatorServer().then(({ server, close }) => {
    console.log(`OpenAI Operator UI running on ${server.address().address}:${server.address().port}`);
    const shutdown = () => close().then(() => process.exit(0), () => process.exit(1));
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
