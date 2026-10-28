#!/usr/bin/env node
/**
 * open-operator-pikvm-mcp — MCP server exposing PiKVM hardware control to AI agents.
 *
 * Transport: stdio (JSON-RPC 2.0), the standard MCP client contract.
 * Upstream: a running pikvm-agent-bridge (HTTP, bearer-token auth). This server
 * NEVER touches PiKVM credentials — the bridge is the security boundary.
 *
 * Tools:
 *   1. pikvm_get_state        2. pikvm_capture_snapshot   3. pikvm_ocr_screen
 *   4. pikvm_type_text        5. pikvm_send_key          6. pikvm_send_shortcut
 *   7. pikvm_mouse_move       8. pikvm_mouse_click       9. pikvm_mouse_wheel
 *  10. pikvm_hid_reset       11. pikvm_power_action     12. pikvm_supervisor_assess_machine
 *  13. pikvm_supervisor_run_mission
 *
 * Supervisor layer: higher-level orchestration with dry-run/execute policy and
 * run logs, so an agent can reason about the whole machine rather than one keystroke.
 */
import process from "node:process";
import { readFileSync } from "node:fs";

const MCP_SERVER_VERSION = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
).version;

const PROTOCOL_VERSION = "2024-11-05"; // current MCP protocol revision
const BRIDGE_BASE_URL = (
  process.env.PIKVM_BRIDGE_BASE_URL || "http://127.0.0.1:8787"
).replace(/\/+$/, "");
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || process.env.PIKVM_BRIDGE_TOKEN || "";

// ---------------------------------------------------------------------------
// Bridge HTTP client
// ---------------------------------------------------------------------------
async function bridge(method, path, { query, body } = {}) {
  const url = new URL(path, BRIDGE_BASE_URL + "/");
  for (const [k, v] of Object.entries(query || {})) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  const headers = {
    Authorization: `Bearer ${BRIDGE_TOKEN}`,
    "Content-Type": "application/json",
  };
  const res = await fetch(url.toString(), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const err = new Error(
      `bridge ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`
    );
    err.code = res.status;
    throw err;
  }
  return data;
}

function snapshotAsDataUrl() {
  // The bridge returns raw JPEG bytes for /snapshot; fetch as arrayBuffer and
  // base64-encode so the model can receive an image content block.
  return fetch(`${BRIDGE_BASE_URL}/snapshot?preview=false`, {
    headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
  })
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`snapshot ${r.status}`))))
    .then((buf) => "data:image/jpeg;base64," + Buffer.from(buf).toString("base64"));
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------
function mouseInteger(value, name) {
  if (!Number.isInteger(value)) throw new TypeError(`${name} must be an integer`); return value; }
function mapPiKvmKey(value) {
  const key = String(value || "").trim();
  const lower = key.toLowerCase();
  if (["ctrl", "control", "leftctrl"].includes(lower)) return "ControlLeft";
  if (["rctrl", "rightctrl"].includes(lower)) return "ControlRight";
  if (["shift", "leftshift"].includes(lower)) return "ShiftLeft";
  if (["rshift", "rightshift"].includes(lower)) return "ShiftRight";
  if (["alt", "leftalt", "option", "leftoption"].includes(lower)) return "AltLeft";
  if (["ralt", "rightalt", "altgr", "rightoption"].includes(lower)) return "AltRight";
  if (["win", "super", "cmd", "command", "leftmeta", "meta"].includes(lower)) return "MetaLeft";
  if (["rwin", "rcmd", "rightmeta"].includes(lower)) return "MetaRight";
  if (["enter", "return"].includes(lower)) return "Enter";
  if (["esc", "escape"].includes(lower)) return "Escape";
  if (["backspace", "bsp", "back"].includes(lower)) return "Backspace";
  if (["del", "delete"].includes(lower)) return "Delete";
  if (["ins", "insert"].includes(lower)) return "Insert";
  if (["tab"].includes(lower)) return "Tab";
  if (["space", "spacebar"].includes(lower)) return "Space";
  if (["home"].includes(lower)) return "Home";
  if (["end"].includes(lower)) return "End";
  if (["pgup", "pageup"].includes(lower)) return "PageUp";
  if (["pgdn", "pgdown", "pagedown"].includes(lower)) return "PageDown";
  if (["up", "arrowup"].includes(lower)) return "ArrowUp";
  if (["down", "arrowdown"].includes(lower)) return "ArrowDown";
  if (["left", "arrowleft"].includes(lower)) return "ArrowLeft";
  if (["right", "arrowright"].includes(lower)) return "ArrowRight";
  if (["capslock", "caps"].includes(lower)) return "CapsLock";
  if (["printscreen", "prtsc", "sysrq"].includes(lower)) return "PrintScreen";
  if (["scrolllock"].includes(lower)) return "ScrollLock";
  if (["pause", "break"].includes(lower)) return "Pause";
  if (["numlock"].includes(lower)) return "NumLock";
  if (["contextmenu", "menu", "apps"].includes(lower)) return "ContextMenu";
  if (["-", "minus", "hyphen"].includes(lower)) return "Minus";
  if (["=", "equal", "equals", "plus"].includes(lower)) return "Equal";
  if (["[", "bracketleft", "lbracket"].includes(lower)) return "BracketLeft";
  if (["]", "bracketright", "rbracket"].includes(lower)) return "BracketRight";
  if (["\\", "backslash"].includes(lower)) return "Backslash";
  if ([";", "semicolon"].includes(lower)) return "Semicolon";
  if (["'", "quote", "apostrophe"].includes(lower)) return "Quote";
  if (["`", "backquote", "grave", "tilde"].includes(lower)) return "Backquote";
  if ([",", "comma"].includes(lower)) return "Comma";
  if ([".", "period", "dot"].includes(lower)) return "Period";
  if (["/", "slash", "forwardslash"].includes(lower)) return "Slash";
  const fMatch = lower.match(/^f(\d+)$/);
  if (fMatch) return `F${fMatch[1]}`;
  if (lower.length === 1 && /[a-z]/.test(lower)) return "Key" + lower.toUpperCase();
  if (lower.length === 1 && /[0-9]/.test(lower)) return "Digit" + lower;
  return key;
}
function _noop() {
  return value;
}

const tools = {
  async pikvm_get_state() {
    const s = await bridge("GET", "/state");
    return {
      content: [
        { type: "text", text: JSON.stringify({
          power: s.atx?.leds ?? null,
          hid_connected: s.hid?.connected ?? null,
          streamer_online: s.streamer?.online ?? null,
          meta: s.info?.meta ?? null,
          hw: s.info?.hw ?? null,
        }, null, 2) },
      ],
    };
  },

  async pikvm_capture_snapshot() {
    const dataUrl = await snapshotAsDataUrl();
    return {
      content: [
        { type: "text", text: "Snapshot captured. Image below." },
        { type: "image", data: dataUrl.split(",")[1], mimeType: "image/jpeg" },
      ],
    };
  },

  async pikvm_ocr_screen({ langs = ["eng"], left, top, right, bottom } = {}) {
    const r = await bridge("POST", "/ocr", {
      body: {
        langs: Array.isArray(langs) ? langs : [langs],
        left, top, right, bottom,
      },
    });
    const text = (r.text || "").trim();
    return {
      content: [
        {
          type: "text",
          text: text
            ? `OCR result:\n${text}`
            : "OCR returned no text (low confidence). Fall back to snapshot-based visual reasoning.",
        },
      ],
    };
  },

  async pikvm_type_text({ text, delay, slow = false, limit }) {
    const r = await bridge("POST", "/type", {
      body: { text, delay, slow, limit },
    });
    return { content: [{ type: "text", text: `Typed ${text.length} chars. ${JSON.stringify(r.result || {})}` }] };
  },

  async pikvm_send_key({ key, state = true, finish = true }) {
    if (typeof key !== "string" || !key.trim()) throw new TypeError("key must be a non-empty string");
    const mappedKey = mapPiKvmKey(key);
    const r = await bridge("POST", "/key", { body: { key: mappedKey, state, finish } });
    return { content: [{ type: "text", text: `Key ${key} state=${state}.` }] };
  },

  async pikvm_send_shortcut({ keys }) {
    if (!Array.isArray(keys) && typeof keys !== "string") throw new TypeError("keys must be an array or string");
    const rawKeys = Array.isArray(keys) ? keys : String(keys).split(/[+,]/);
    const k = rawKeys.map((item) => {
      if (typeof item !== "string" || !item.trim()) throw new TypeError("each key must be a non-empty string");
      return mapPiKvmKey(item);
    });
    if (!k.length) throw new TypeError("keys must not be empty");
    const r = await bridge("POST", "/shortcut", { body: { keys: k } });
    return { content: [{ type: "text", text: `Shortcut [${k.join("+")}] sent.` }] };
  },

  async pikvm_mouse_move({ x, y, relative = false }) {
    mouseInteger(x, "x");
    mouseInteger(y, "y");
    if (typeof relative !== "boolean") throw new TypeError("relative must be a boolean");
    const path = relative ? "/mouse/relative" : "/mouse/move";
    const r = await bridge("POST", path, {
      body: relative ? { delta_x: x, delta_y: y } : { to_x: x, to_y: y },
    });
    return { content: [{ type: "text", text: `Mouse moved to ${x},${y} (relative=${relative}).` }] };
  },

  async pikvm_mouse_click({ button = "left", state = true }) {
    const r = await bridge("POST", "/mouse/button", { body: { button, state } });
    return { content: [{ type: "text", text: `Mouse ${button} state=${state}.` }] };
  },

  async pikvm_mouse_wheel({ delta }) {
    mouseInteger(delta, "delta");
    const r = await bridge("POST", "/mouse/wheel", { body: { delta_x: 0, delta_y: delta } });
    return { content: [{ type: "text", text: `Wheel delta=${delta}.` }] };
  },

  async pikvm_hid_reset() {
    const r = await bridge("POST", "/hid/reset");
    return { content: [{ type: "text", text: "HID state reset." }] };
  },

  async pikvm_power_action({ action }) {
    if (!["on", "off", "off_hard", "reset", "reset_hard", "power"].includes(action)) {
      throw new Error(`invalid power action: ${action}`);
    }
    try {
      const bridgeAction = action === "reset" ? "reset_hard" : action === "power" ? "on" : action;
      const r = await bridge("POST", "/power", { body: { action: bridgeAction } });
      return { content: [{ type: "text", text: `Power action '${action}' issued.` }] };
    } catch (e) {
      if (e.code === 403) {
        return { content: [{ type: "text", text: "Power control disabled on bridge (PIKVM_ALLOW_POWER=false)." }] };
      }
      throw e;
    }
  },

  // ---- Supervisor layer (higher-level orchestration) ----
  async pikvm_supervisor_assess_machine() {
    const state = await bridge("GET", "/state");
    const snapshot = await snapshotAsDataUrl().catch(() => null);
    const assessment = {
      online: state.streamer?.online ?? null,
      hid_connected: state.hid?.connected ?? null,
      power_leds: state.atx?.leds ?? null,
      meta: state.info?.meta ?? null,
      recommendation: state.streamer?.online
        ? "Machine is reachable. Capture a snapshot + OCR to read the current screen before acting. KEYBOARD-FIRST POLICY: Always use keyboard shortcuts (pikvm_send_shortcut), keystrokes (pikvm_send_key: Tab, Enter, Escape, Space, Arrow keys, F-keys), and typing (pikvm_type_text) as much as possible; only use mouse tools when an action cannot be done via keyboard."
        : "Machine appears offline. Check power state; use pikvm_power_action only if bridge allows it.",
    };
    const content = [{ type: "text", text: JSON.stringify(assessment, null, 2) }];
    if (snapshot) content.push({ type: "image", data: snapshot.split(",")[1], mimeType: "image/jpeg" });
    return { content };
  },

  async pikvm_supervisor_run_mission({ mission, dry_run = true }) {
    // A mission is free-form agent instructions; we log it and (when not dry-run)
    // perform a safe assess step. Actual multi-step execution is delegated to the
    // agent loop which calls individual tools. This enforces an explicit
    // dry-run/execute policy so nothing physical happens by accident.
    const log = {
      mission,
      dry_run,
      executed_at: new Date().toISOString(),
      status: dry_run ? "simulated" : "authorized",
      note: dry_run
        ? "Dry run only — no physical action taken. Set dry_run=false to authorize execution."
        : "Execution authorized. Agent should now call individual tools to fulfil the mission. KEYBOARD-FIRST POLICY: Prioritize pikvm_send_shortcut, pikvm_send_key, and pikvm_type_text as much as possible; only use mouse tools (pikvm_mouse_move, pikvm_mouse_click, pikvm_mouse_wheel) as a fallback when keyboard navigation cannot accomplish the step.",
    };
    return { content: [{ type: "text", text: JSON.stringify(log, null, 2) }] };
  },
};

// ---------------------------------------------------------------------------
// Tool schema (sent in tools/list)
// ---------------------------------------------------------------------------
const TOOL_DEFS = [
  { name: "pikvm_get_state", description: "Get PiKVM machine state: power LEDs, HID connection, streamer online, hardware/meta info.", inputSchema: { type: "object", properties: {} } },
  { name: "pikvm_capture_snapshot", description: "Capture the current screen as an image the agent can see.", inputSchema: { type: "object", properties: {} } },
  { name: "pikvm_ocr_screen", description: "Run OCR on the current screen and return extracted text.", inputSchema: { type: "object", properties: { langs: { type: "array", items: { type: "string" }, description: "OCR languages, e.g. ['eng']" }, left: { type: "integer" }, top: { type: "integer" }, right: { type: "integer" }, bottom: { type: "integer" } } } },
  { name: "pikvm_type_text", description: "PRIMARY / PREFERRED: Type text into the target machine as if at a hardware keyboard. Focus fields using keyboard shortcuts or Tab before typing whenever possible.", inputSchema: { type: "object", properties: { text: { type: "string" }, delay: { type: "number", description: "per-char delay seconds 0-5" }, slow: { type: "boolean" }, limit: { type: "integer" } }, required: ["text"] } },
  { name: "pikvm_send_key", description: "PRIMARY / PREFERRED: Press/release a single key (e.g. 'Enter', 'Tab', 'Escape', 'Space', 'ArrowDown', 'F2', 'Backspace'). Always prefer keyboard navigation over mouse clicks whenever possible.", inputSchema: { type: "object", properties: { key: { type: "string" }, state: { type: "boolean", description: "true=down, false=up" }, finish: { type: "boolean" } }, required: ["key"] } },
  { name: "pikvm_send_shortcut", description: "PRIMARY / PREFERRED: Send a keyboard shortcut or hotkey combination, e.g. ['ctrl','c'], ['win','r'], ['alt','tab'], ['ctrl','shift','esc'], or 'ctrl+c'. Always prefer keyboard shortcuts and hotkeys over mouse actions whenever possible.", inputSchema: { type: "object", properties: { keys: { type: "array", items: { type: "string" } } }, required: ["keys"] } },
  { name: "pikvm_mouse_move", description: "FALLBACK ONLY (use keyboard shortcuts/keystrokes first; only use mouse when keyboard cannot reach the target): Move mouse using native signed PiKVM HID absolute coordinates (-32768 to 32767 on each axis; 0,0 is screen center), or relative pixel deltas when relative=true. Absolute values are not screen pixels or a 0-1000 grid.", inputSchema: { type: "object", properties: { x: { type: "integer", description: "Absolute native HID X (-32768 to 32767), or horizontal pixel delta when relative=true." }, y: { type: "integer", description: "Absolute native HID Y (-32768 to 32767), or vertical pixel delta when relative=true." }, relative: { type: "boolean", default: false, description: "false: native absolute HID coordinates; true: relative pixel movement." } }, required: ["x", "y"] } },
  { name: "pikvm_mouse_click", description: "FALLBACK ONLY (use keyboard shortcuts, Enter, Space, or Tab navigation first; only click when keyboard cannot trigger the target): Press/release a mouse button (left/right/middle).", inputSchema: { type: "object", properties: { button: { type: "string", default: "left" }, state: { type: "boolean" } }, required: ["button"] } },
  { name: "pikvm_mouse_wheel", description: "FALLBACK ONLY (prefer PageDown, PageUp, Space, Home, End, or Arrow keys first): Scroll the vertical mouse wheel by an integer number of PiKVM wheel steps; horizontal scrolling is zero.", inputSchema: { type: "object", properties: { delta: { type: "integer", description: "Signed vertical wheel steps, passed unchanged to PiKVM delta_y; delta_x is zero." } }, required: ["delta"] } },
  { name: "pikvm_hid_reset", description: "Reset the emulated HID (keyboard/mouse) state.", inputSchema: { type: "object", properties: {} } },
  { name: "pikvm_power_action", description: "Issue a power action (on/off/reset). Requires bridge PIKVM_ALLOW_POWER=true.", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["on", "off", "off_hard", "reset", "reset_hard", "power"] } }, required: ["action"] } },
  { name: "pikvm_supervisor_assess_machine", description: "Higher-level: assess machine reachability + power + a live snapshot, with a recommended next step.", inputSchema: { type: "object", properties: {} } },
  { name: "pikvm_supervisor_run_mission", description: "Higher-level: record a mission with an explicit dry-run/execute policy. Never performs physical action unless dry_run=false.", inputSchema: { type: "object", properties: { mission: { type: "string", description: "Free-form goal, e.g. 'install Ubuntu Server'" }, dry_run: { type: "boolean", default: true } }, required: ["mission"] } },
];

// ---------------------------------------------------------------------------
// JSON-RPC transport (stdio)
// ---------------------------------------------------------------------------
function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handleRequest(req) {
  const { id, method, params } = req;
  if (method === "initialize") {
    return { id, result: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "open-operator-pikvm-mcp", version: MCP_SERVER_VERSION },
    } };
  }
  if (method === "ping") return { id, result: {} };
  if (method === "tools/list") {
    return { id, result: { tools: TOOL_DEFS } };
  }
  if (method === "tools/call") {
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return { id, error: { code: -32602, message: "tools/call params must be an object" } };
    }
    const { name, arguments: args } = params;
    const fn = tools[name];
    if (!fn) {
      return { id, error: { code: -32601, message: `Unknown tool: ${name}` } };
    }
    try {
      if (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args))) {
        throw new TypeError("Tool arguments must be an object");
      }
      const result = await fn(args ?? {});
      return { id, result: { content: result.content, isError: false } };
    } catch (e) {
      return { id, result: { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true } };
    }
  }
  return { id, error: { code: -32601, message: `Method not found: ${method}` } };
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    handleRequest(req).then((res) => {
      if (res) send({ jsonrpc: "2.0", ...res });
    }).catch((e) => {
      send({ jsonrpc: "2.0", id: req.id, error: { code: -32603, message: e.message } });
    });
  }
});

process.stderr.write(`open-operator-pikvm-mcp v${MCP_SERVER_VERSION} started (stdio)\n`);
