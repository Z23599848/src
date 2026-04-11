import express from 'express';
import cors from 'cors';
import { OpenAI } from 'openai';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

const port = process.env.PORT || 8080;

const bridgeUrl = process.env.PIKVM_BRIDGE_BASE_URL || 'http://127.0.0.1:8787';
const bridgeToken = process.env.BRIDGE_TOKEN || process.env.PIKVM_BRIDGE_TOKEN || '';
const defaultScreenWidth = Number.parseInt(process.env.PIKVM_SCREEN_WIDTH || '1920', 10) || 1920;
const defaultScreenHeight = Number.parseInt(process.env.PIKVM_SCREEN_HEIGHT || '1080', 10) || 1080;
const coordinateScale = 1000;
const resolutionCacheTtlMs = 10_000;
const activeLoopIds = new Map();
const latestResolution = {
  width: defaultScreenWidth,
  height: defaultScreenHeight,
  expiresAt: 0,
};
let openaiClient = null;


function buildBridgeUrl(route, query = {}) {
  const url = new URL(route, bridgeUrl.endsWith('/') ? bridgeUrl : `${bridgeUrl}/`);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url;
}

async function bridgeFetch(route, options = {}) {
  const { method = 'GET', data, query, headers = {} } = options;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000); // 30s hard timeout
  try {
    return await fetch(buildBridgeUrl(route, query), {
      method,
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${bridgeToken}`,
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function bridgePost(path, data) {
  const res = await bridgeFetch(path, { method: 'POST', data });
  if (!res.ok) {
    const error = new Error(`Bridge Error: ${res.status} ${res.statusText}`);
    error.status = res.status;
    throw error;
  }
  return await res.json();
}

// Retries once on 504 (HID firmware can be slow on keys like MetaLeft)
async function bridgePostWithRetry(path, data, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await bridgePost(path, data);
    } catch (err) {
      if (err.status === 504 && attempt < retries) {
        await new Promise(r => setTimeout(r, 300));
        continue;
      }
      throw err;
    }
  }
}

async function bridgeGetJson(route, query) {
  const res = await bridgeFetch(route, { query });
  if (!res.ok) {
    const error = new Error(`Bridge Error: ${res.status} ${res.statusText}`);
    error.status = res.status;
    throw error;
  }
  return await res.json();
}

async function bridgeGetBytes(route, query) {
  const res = await bridgeFetch(route, { query });
  if (!res.ok) {
    const error = new Error(`Bridge Error: ${res.status} ${res.statusText}`);
    error.status = res.status;
    throw error;
  }
  return {
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    data: Buffer.from(await res.arrayBuffer()),
  };
}

// Fetch snapshot with up to `retries` retries on 503 (streamer warmup).
async function bridgeGetBytesWithRetry(route, query, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await bridgeGetBytes(route, query);
    } catch (err) {
      lastErr = err;
      if (err.status === 503 && attempt < retries) {
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); // 1.5s, 3s
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function normalizeSessionId(value) {
  if (typeof value !== 'string' || !value.trim()) return 'default';
  return value.trim().slice(0, 128);
}

async function getScreenResolution() {
  const now = Date.now();
  if (latestResolution.expiresAt > now) {
    return { width: latestResolution.width, height: latestResolution.height };
  }

  try {
    const state = await bridgeGetJson('/state');
    const resolution = state?.streamer?.streamer?.source?.resolution;
    const width = Number.parseInt(String(resolution?.width ?? ''), 10);
    const height = Number.parseInt(String(resolution?.height ?? ''), 10);
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      latestResolution.width = width;
      latestResolution.height = height;
    }
  } catch {
    // Fall back to the last known resolution.
  }

  latestResolution.expiresAt = now + resolutionCacheTtlMs;
  return { width: latestResolution.width, height: latestResolution.height };
}

function scaleCoordinate(value, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error('Mouse coordinates must be finite numbers.');
  }
  const upperBound = Math.max(1, max - 1);
  if (numeric > coordinateScale) {
    return Math.max(0, Math.min(upperBound, Math.round(numeric)));
  }
  return Math.max(0, Math.min(upperBound, Math.round((numeric / coordinateScale) * upperBound)));
}

function mapPiKvmKey(value) {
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
  // F-keys
  const fMatch = lower.match(/^f(\d+)$/);
  if (fMatch) return `F${fMatch[1]}`;
  // Single letters/digits
  if (lower.length === 1 && /[a-z]/.test(lower)) return 'Key' + lower.toUpperCase();
  if (lower.length === 1 && /[0-9]/.test(lower)) return 'Digit' + lower;
  // Pass through anything already in USB HID format
  return key;
}

async function fetchSnapshotDataUri() {
  const snapshot = await bridgeGetBytesWithRetry('/snapshot'); // retries on 503
  const mimeType = snapshot.contentType?.split(';')[0].trim() || 'image/jpeg';
  const isImage = mimeType.startsWith('image/');
  if (!isImage) {
    const preview = snapshot.data.toString('utf8').slice(0, 200);
    throw new Error(`Bridge returned non-image content-type '${mimeType}': ${preview}`);
  }
  const b64 = snapshot.data.toString('base64');
  return `data:${mimeType};base64,${b64}`;
}

function getOpenAIClient() {
  if (openaiClient) return openaiClient;
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is required for operator and TTS requests.');
  }
  openaiClient = new OpenAI({ apiKey });
  return openaiClient;
}

app.get('/api/snapshot', async (req, res) => {
  try {
    const snapshot = await bridgeGetBytes('/snapshot');
    res.set('Content-Type', snapshot.contentType);
    res.send(snapshot.data);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

const pikvmTools = [
  {
    type: "function",
    function: {
      name: "pikvm_type_text",
      description: "Type text into the KVM.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "pikvm_mouse_move",
      description: "Move the mouse to absolute coordinates (0-1000). 0,0 is top-left.",
      parameters: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "pikvm_mouse_click",
      description: "Click a mouse button. Optional x/y coordinates use the same 0-1000 screen scale as pikvm_mouse_move.",
      parameters: {
        type: "object",
        properties: {
          button: { type: "string", enum: ["left", "right", "middle"] },
          x: { type: "number" },
          y: { type: "number" }
        },
        required: ["button"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_screen_snapshot",
      description: "Request a fresh screenshot of the KVM display. Call this frequently when navigating menus.",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function",
    function: {
      name: "pikvm_send_key",
      description: "Press a special key (e.g., 'Enter', 'Backspace', 'Tab', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Ctrl', 'Alt', 'Shift'). Use this when you need to confirm inputs or emit special keys.",
      parameters: {
        type: "object",
        properties: { key: { type: "string" } },
        required: ["key"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "pikvm_send_shortcut",
      description: "Send a multi-key shortcut. Extremely useful for quick OS interactions (e.g., 'ctrl+shift+n' opens New Folder in GNOME). Keys should be separated by a plus.",
      parameters: {
        type: "object",
        properties: { keys: { type: "string" } },
        required: ["keys"]
      }
    }
  }
];

app.post('/api/chat', async (req, res) => {
  const { messages, sessionId } = req.body;
  if (!messages) return res.status(400).json({ error: "messages array required" });

  const sessionKey = normalizeSessionId(sessionId);
  const lastMessage = messages[messages.length - 1];
  const lastUserMsg = typeof lastMessage?.content === 'string' ? lastMessage.content.trim().toLowerCase() : '';
  if (lastUserMsg === 'stop') {
      activeLoopIds.delete(sessionKey);
      res.status(200).json({ content: "Emergency Stop triggered. Execution halted." });
      return;
  }

  const loopId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  activeLoopIds.set(sessionKey, loopId);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  const sendEvent = (type, data) => {
    res.write(`data: ${JSON.stringify({ type, data })}\n\n`);
  };

  try {
    let activeMessages = [...messages];
    sendEvent('status', 'Starting new task...');

    // Auto-inject a snapshot at the beginning of the prompt to ground it
    try {
      const dataUri = await fetchSnapshotDataUri();
      activeMessages[activeMessages.length - 1].content = [
        { type: "text", text: activeMessages[activeMessages.length - 1].content },
        { type: "image_url", image_url: { url: dataUri } }
      ];
      sendEvent('snapshot', dataUri);
      sendEvent('status', 'Captured initial ground-truth snapshot.');
    } catch (error) {
        console.warn("Failed to obtain base snapshot. Bridge might be down.", error.message);
        sendEvent('status', `Warning: Could not capture initial snapshot (${error.message}). Proceeding with text only.`);
        // Keep content as plain text — do not inject a broken image
    }

    let isDone = false;
    let finalResponseText = '';
    let loopCount = 0;

    while (!isDone) {
      if (activeLoopIds.get(sessionKey) !== loopId) {
          sendEvent('error', 'Execution interrupted by new STOP or override command.');
          res.end();
          return;
      }
      
      loopCount++;
      if (loopCount > 15) {
          sendEvent('error', 'Task exceeded maximum iterations (15). Aborting loop to protect rate limits.');
          res.end();
          return;
      }

      sendEvent('status', 'Thinking...');
      const completion = await getOpenAIClient().chat.completions.create({
        model: "gpt-4o",
        messages: [
            { role: "system", content: `You are an autonomous AI Operator controlling a machine via PiKVM. You CAN and DO see screenshots.

CRITICAL DIRECTIVES:
1. BEHAVIOR: You are an intelligent Operator. Act like a human. Evaluate the visual screenshot FIRST. If your goal is to interact with the desktop, ensure it is clearly visible. If windows are in the way, close or minimize them using native OS shortcuts or the mouse. Do NOT execute hardcoded sequences blindly!
2. DESKTOP INTERACTION: If you create a folder via 'ctrl+shift+n', the OS Desktop MUST have active keyboard focus. To gain focus, explicitly left-click on an empty spot on the desktop background FIRST, then trigger the shortcut.
3. CAUSE AND EFFECT: You are strictly forbidden from chaining tool calls blindly. After EVERY interaction, you MUST call 'get_screen_snapshot' to verify the UI state changed. Do not repeat failed actions in an infinite loop! If an action fails, try a different approach.
4. COORDINATES: The screen is dynamically mapped 0 to 1000 for both X and Y.
5. SHORTCUTS: Use 'pikvm_send_shortcut' (e.g., {"keys":"win+d"}). For single keys, use 'pikvm_send_key' ({"key":"Enter"}). 

Only output ONE tool call at a time to force sequential reasoning. When the task is visually confirmed complete, answer the user.` },
            ...activeMessages
        ],
        tools: pikvmTools,
        tool_choice: "auto",
        parallel_tool_calls: false,
        max_tokens: 1024
      });

      const msg = completion.choices[0].message;
      activeMessages.push(msg);

      if (msg.tool_calls && msg.tool_calls.length > 0) {
        for (const toolCall of msg.tool_calls) {
          const name = toolCall.function.name;
          const args = JSON.parse(toolCall.function.arguments);
          let toolResult = "";

          try {
            console.log(`Executing Operator Tool: ${name}`, args);
            sendEvent('status', `Executing: ${name}(${JSON.stringify(args)})`);
            if (name === "pikvm_type_text") {
              await bridgePost('/type', { text: String(args.text ?? '') });
              toolResult = "Text typed.";
            } else if (name === "pikvm_mouse_move") {
              const resolution = await getScreenResolution();
              const scaledX = scaleCoordinate(args.x, resolution.width);
              const scaledY = scaleCoordinate(args.y, resolution.height);
              await bridgePost('/mouse/move', { to_x: scaledX, to_y: scaledY });
              toolResult = `Mouse moved to ${args.x}, ${args.y}.`;
            } else if (name === "pikvm_mouse_click") {
              const button = args.button || 'left';
              if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) {
                const resolution = await getScreenResolution();
                const scaledX = scaleCoordinate(args.x, resolution.width);
                const scaledY = scaleCoordinate(args.y, resolution.height);
                await bridgePostWithRetry('/mouse/move', { to_x: scaledX, to_y: scaledY });
                await new Promise(r => setTimeout(r, 100));
              }
              // Always ensure button is released even if press throws
              try {
                await bridgePostWithRetry('/mouse/button', { button, state: true });
                await new Promise(r => setTimeout(r, 200));
              } finally {
                await bridgePostWithRetry('/mouse/button', { button, state: false }).catch(() => {});
              }
              toolResult = `Clicked ${button}.`;
            } else if (name === "pikvm_send_key") {
              const mappedKey = mapPiKvmKey(args.key);
              // Explicit Down/Up with retry for reliability
              await bridgePostWithRetry('/key', { key: mappedKey, state: true });
              await new Promise(r => setTimeout(r, 80));
              await bridgePostWithRetry('/key', { key: mappedKey, state: false });
              toolResult = `Sent key ${args.key} (mapped: ${mappedKey}).`;
            } else if (name === "pikvm_send_shortcut") {
              const keys = args.keys.split('+').map(k => k.trim());
              const mappedKeys = keys.map(mapPiKvmKey);
              // Press all keys down (with delays for slow HID firmware like MetaLeft)
              for (const key of mappedKeys) {
                await bridgePostWithRetry('/key', { key, state: true });
                await new Promise(r => setTimeout(r, 60));
              }
              await new Promise(r => setTimeout(r, 80)); // hold chord
              // Release in reverse order
              for (const key of [...mappedKeys].reverse()) {
                await bridgePostWithRetry('/key', { key, state: false });
                await new Promise(r => setTimeout(r, 60));
              }
              toolResult = `Sent shortcut ${args.keys} (mapped: ${mappedKeys.join('+')}).`;
            } else if (name === "get_screen_snapshot") {
              try {
                const dataUri = await fetchSnapshotDataUri();
                sendEvent('snapshot', dataUri);
                sendEvent('status', `Result: Snapshot captured (${Math.round(dataUri.length/1024)}KB)`);
                // Return the snapshot as a proper image_url for OpenAI vision
                toolResult = { type: 'image', dataUri };
              } catch (snapErr) {
                toolResult = { type: 'error', message: snapErr.message };
                sendEvent('error', snapErr.message);
              }
            } else {
              toolResult = "Unknown tool.";
            }
            const statusText = typeof toolResult === 'string' 
              ? toolResult 
              : (toolResult?.type === 'image' ? 'Snapshot captured' : JSON.stringify(toolResult));
            sendEvent('status', `Result: ${statusText.substring(0, 50)}${statusText.length > 50 ? '...' : ''}`);
            

          } catch (e) {
            toolResult = `Error executing tool: ${e.message}`;
            sendEvent('error', e.message);
          }

          // Dispatch tool result back into the conversation
          if (name === "get_screen_snapshot" && toolResult?.type === 'image') {
             // Snapshot: ack in tool role, then inject as user image_url so GPT-4o vision sees it
             activeMessages.push({
                role: "tool",
                tool_call_id: toolCall.id,
                content: `Screen captured (${Math.round(toolResult.dataUri.length / 1024)}KB JPEG). The screenshot is attached below.`
             });
             activeMessages.push({
                role: "user",
                content: [{ type: "image_url", image_url: { url: toolResult.dataUri, detail: "high" } }]
             });
          } else if (name === "get_screen_snapshot" && toolResult?.type === 'error') {
             activeMessages.push({
                role: "tool",
                tool_call_id: toolCall.id,
                content: `Snapshot failed: ${toolResult.message}. The screen may not be available right now.`
             });
          } else {
             activeMessages.push({
                role: "tool",
                tool_call_id: toolCall.id,
                content: String(toolResult)
             });
          }

        }
      } else {
        isDone = true;
        finalResponseText = msg.content;
      }
    }

    sendEvent('done', finalResponseText);
    res.end();
  } catch (e) {
    console.error("Chat error:", e);
    sendEvent('error', e.message);
    res.end();
  } finally {
    if (activeLoopIds.get(sessionKey) === loopId) {
      activeLoopIds.delete(sessionKey);
    }
  }
});

app.post('/api/tts', async (req, res) => {
  try {
    getOpenAIClient();
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: "No text provided" });

    const body = JSON.stringify({
        model: "gpt-4o-audio-preview", // The new audio multimodal model supports instructions, or fallback
        voice: "echo",
        input: text,
        instructions: `Voice: Warm, upbeat, and reassuring, with a steady and confident cadence that keeps the conversation calm and productive.\n\nTone: Positive and solution-oriented, always focusing on the next steps rather than dwelling on the problem.\n\nDialect: Neutral and professional, avoiding overly casual speech but maintaining a friendly and approachable style.\n\nPronunciation: Clear and precise, with a natural rhythm that emphasizes key words to instill confidence and keep the customer engaged.\n\nFeatures: Uses empathetic phrasing, gentle reassurance, and proactive language to shift the focus from frustration to resolution.`,
        response_format: "mp3"
    });
    
    // We'll first try the new gpt-4o-mini-tts model requested by the user. If unavailable, try tts-1
    let response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: body.replace("gpt-4o-audio-preview", "gpt-4o-mini-tts")
    });

    if (!response.ok) {
        response = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: body.replace("gpt-4o-audio-preview", "tts-1") // Fallback
        });
    }

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`OpenAI TTS Error: ${response.status} ${errText}`);
    }
    
    const buffer = await response.arrayBuffer();
    res.set('Content-Type', 'audio/mpeg');
    res.send(Buffer.from(buffer));
  } catch(e) {
    console.error("TTS Error:", e);
    res.status(500).json({ error: e.message });
  }
});

app.listen(port, () => {
  console.log(`OpenAI Operator UI running on port ${port}`);
});
