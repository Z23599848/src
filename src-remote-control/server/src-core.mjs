/**
 * src-core.mjs — Shared Semantic Remote Control (SRC) client & tool router.
 *
 * Zero external dependencies (Node.js 22+ built-ins only).
 * Supports:
 *   - "direct" mode: talks to the PiKVM SRC hardware node (e.g. https://src.yourdomain.example)
 *     via its /mcp JSON-RPC endpoint and /api/* HTTP endpoints.
 *   - "bridge" mode: talks to a local pikvm-agent-bridge (http://127.0.0.1:8787)
 *     using bearer token authentication.
 *
 * Offline-resilient: never crashes on unreachable/powered-off hardware and returns
 * structured diagnostic hints so agents know when SRC is offline.
 */

import process from "node:process";

export const PLUGIN_VERSION = "1.0.0";
export const PROTOCOL_VERSION = "2024-11-05";

const CLOUDFLARE_OFFLINE_CODES = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530,
]);

function parsePositiveInt(val, fallback) {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseBoolEnv(val, fallback = true) {
  if (val === undefined || val === null || val === "") return fallback;
  const s = String(val).trim().toLowerCase();
  if (["false", "0", "no", "off"].includes(s)) return false;
  if (["true", "1", "yes", "on"].includes(s)) return true;
  return fallback;
}

export function resolveConfig(override = {}) {
  const modeRaw = (override.mode ?? process.env.SRC_MODE ?? "direct")
    .trim()
    .toLowerCase();
  const mode = modeRaw === "bridge" ? "bridge" : "direct";

  const baseUrl = String(
    override.baseUrl ?? process.env.SRC_BASE_URL ?? "http://127.0.0.1:8080"
  ).replace(/\/+$/, "");

  const mcpUrl = String(
    override.mcpUrl ?? process.env.SRC_MCP_URL ?? `${baseUrl}/mcp`
  ).replace(/\/+$/, "");

  const bridgeBaseUrl = String(
    override.bridgeBaseUrl ??
      process.env.PIKVM_BRIDGE_BASE_URL ??
      "http://127.0.0.1:8787"
  ).replace(/\/+$/, "");

  const apiToken = String(
    override.apiToken ?? process.env.SRC_API_TOKEN ?? ""
  ).trim();

  const bridgeToken = String(
    override.bridgeToken ??
      process.env.PIKVM_BRIDGE_TOKEN ??
      process.env.BRIDGE_TOKEN ??
      ""
  ).trim();

  const timeoutMs = parsePositiveInt(
    override.timeoutMs ?? process.env.SRC_TIMEOUT_MS,
    20000
  );

  const allowBridgeExec =
    override.allowBridgeExec !== undefined
      ? Boolean(override.allowBridgeExec)
      : parseBoolEnv(process.env.SRC_ALLOW_BRIDGE_EXEC, true);

  const allowTargetExec =
    override.allowTargetExec !== undefined
      ? Boolean(override.allowTargetExec)
      : parseBoolEnv(process.env.SRC_ALLOW_TARGET_EXEC, true);

  return {
    mode,
    baseUrl,
    mcpUrl,
    bridgeBaseUrl,
    apiToken,
    bridgeToken,
    timeoutMs,
    allowBridgeExec,
    allowTargetExec,
  };
}

function buildHeaders(token, extra = {}) {
  const headers = {
    Accept: "application/json, text/plain, */*",
    "User-Agent": `src-remote-control/${PLUGIN_VERSION}`,
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function isOfflineNetworkError(err) {
  if (!err) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError") return true;
  const code = err.code || err.cause?.code || "";
  const msg = String(err.message || err.cause?.message || "").toLowerCase();
  if (
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "ENOTFOUND",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "ETIMEDOUT",
      "EAI_AGAIN",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_SOCKET",
    ].includes(code)
  ) {
    return true;
  }
  return (
    msg.includes("fetch failed") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("network")
  );
}

function makeOfflinePayload(cfg, reason, httpStatus = null) {
  const endpoint = cfg.mode === "bridge" ? cfg.bridgeBaseUrl : cfg.baseUrl;
  return {
    online: false,
    mode: cfg.mode,
    endpoint,
    http_status: httpStatus,
    reason,
    hint:
      "SRC hardware node appears to be powered off or unreachable. " +
      "Power on the Raspberry Pi SRC appliance (and verify network/Cloudflare tunnel). " +
      "Once it comes online, tool calls will succeed automatically with no restart needed.",
  };
}

function makeTextResult(data, isError = false) {
  return {
    isError,
    content: [
      {
        type: "text",
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function callUpstreamJsonRpc(cfg, method, params = undefined, timeoutOverrideMs = null) {
  const timeoutMs = timeoutOverrideMs || cfg.timeoutMs;
  const payload = {
    jsonrpc: "2.0",
    id: Date.now(),
    method,
    ...(params !== undefined ? { params } : {}),
  };

  let res;
  try {
    res = await fetchWithTimeout(
      cfg.mcpUrl,
      {
        method: "POST",
        headers: buildHeaders(cfg.apiToken, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify(payload),
      },
      timeoutMs
    );
  } catch (err) {
    if (isOfflineNetworkError(err)) {
      const offline = makeOfflinePayload(cfg, err.message || "Network unreachable");
      const wrapped = new Error(JSON.stringify(offline));
      wrapped.isOffline = true;
      wrapped.offlinePayload = offline;
      throw wrapped;
    }
    throw err;
  }

  if (CLOUDFLARE_OFFLINE_CODES.has(res.status)) {
    const offline = makeOfflinePayload(
      cfg,
      `Upstream returned HTTP ${res.status}`,
      res.status
    );
    const wrapped = new Error(JSON.stringify(offline));
    wrapped.isOffline = true;
    wrapped.offlinePayload = offline;
    throw wrapped;
  }

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`SRC upstream HTTP ${res.status}: ${text.slice(0, 400)}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`SRC upstream returned non-JSON response: ${text.slice(0, 200)}`);
  }

  if (parsed.error) {
    throw new Error(
      `SRC MCP error ${parsed.error.code ?? ""}: ${parsed.error.message || JSON.stringify(parsed.error)}`
    );
  }

  return parsed.result;
}

async function callUpstreamMcpTool(cfg, remoteToolName, args = {}) {
  const result = await callUpstreamJsonRpc(cfg, "tools/call", {
    name: remoteToolName,
    arguments: args,
  });
  return {
    isError: Boolean(result?.isError),
    content: Array.isArray(result?.content)
      ? result.content
      : [{ type: "text", text: JSON.stringify(result) }],
  };
}

async function callBridgeHttp(cfg, method, path, body = undefined, timeoutOverrideMs = null) {
  const timeoutMs = timeoutOverrideMs || cfg.timeoutMs;
  const url = `${cfg.bridgeBaseUrl}${path}`;
  let res;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method,
        headers: buildHeaders(cfg.bridgeToken, {
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        }),
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      timeoutMs
    );
  } catch (err) {
    if (isOfflineNetworkError(err)) {
      const offline = makeOfflinePayload(cfg, err.message || "Bridge unreachable");
      const wrapped = new Error(JSON.stringify(offline));
      wrapped.isOffline = true;
      wrapped.offlinePayload = offline;
      throw wrapped;
    }
    throw err;
  }

  if (CLOUDFLARE_OFFLINE_CODES.has(res.status)) {
    const offline = makeOfflinePayload(
      cfg,
      `Bridge returned HTTP ${res.status}`,
      res.status
    );
    const wrapped = new Error(JSON.stringify(offline));
    wrapped.isOffline = true;
    wrapped.offlinePayload = offline;
    throw wrapped;
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new Error(
      `Bridge HTTP ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`
    );
  }
  return data;
}

function assertNonEmptyString(val, fieldName) {
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new TypeError(`${fieldName} must be a non-empty string`);
  }
}

function assertNormalizedCoord(val, fieldName, fallback) {
  const v = val === undefined ? fallback : val;
  if (!Number.isInteger(v) || v < 0 || v > 1000) {
    throw new TypeError(`${fieldName} must be an integer between 0 and 1000`);
  }
  return v;
}

function mapBridgeKey(value) {
  const key = String(value || "").trim();
  const lower = key.toLowerCase();
  const map = {
    ctrl: "ControlLeft",
    control: "ControlLeft",
    leftctrl: "ControlLeft",
    rctrl: "ControlRight",
    rightctrl: "ControlRight",
    shift: "ShiftLeft",
    leftshift: "ShiftLeft",
    rshift: "ShiftRight",
    rightshift: "ShiftRight",
    alt: "AltLeft",
    leftalt: "AltLeft",
    ralt: "AltRight",
    rightalt: "AltRight",
    win: "MetaLeft",
    super: "MetaLeft",
    cmd: "MetaLeft",
    command: "MetaLeft",
    meta: "MetaLeft",
    enter: "Enter",
    return: "Enter",
    esc: "Escape",
    escape: "Escape",
    backspace: "Backspace",
    del: "Delete",
    delete: "Delete",
    ins: "Insert",
    insert: "Insert",
    tab: "Tab",
    space: "Space",
    home: "Home",
    end: "End",
    pageup: "PageUp",
    pgup: "PageUp",
    pagedown: "PageDown",
    pgdn: "PageDown",
    up: "ArrowUp",
    arrowup: "ArrowUp",
    down: "ArrowDown",
    arrowdown: "ArrowDown",
    left: "ArrowLeft",
    arrowleft: "ArrowLeft",
    right: "ArrowRight",
    arrowright: "ArrowRight",
  };
  if (map[lower]) return map[lower];
  const fMatch = lower.match(/^f(\d{1,2})$/);
  if (fMatch) return `F${fMatch[1]}`;
  if (lower.length === 1 && /[a-z]/.test(lower)) return `Key${lower.toUpperCase()}`;
  if (lower.length === 1 && /[0-9]/.test(lower)) return `Digit${lower}`;
  return key;
}

// ---------------------------------------------------------------------------
// Tool definitions (MCP tools/list)
// ---------------------------------------------------------------------------
export const TOOL_DEFS = [
  {
    name: "src_check_health",
    description:
      "Check whether the Semantic Remote Control (SRC) PiKVM hardware appliance is online and reachable. Safe to call anytime even when SRC is powered off; never throws on offline hardware.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "src_get_diagnostics",
    description:
      "Retrieve PiKVM flight recorder diagnostics (/api/diag?format=json): system clock, voltage health, Wi-Fi link/bitrate, router/WAN ping, DNS, Cloudflare tunnel status, and recent event logs.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "src_get_system_state",
    description:
      "Inspect dual-node SRC state: Bridge hardware (HDMI capture, USB HID gadget, temperature) and Target machine status (USB Ethernet IP 172.30.30.x, SSH port 22, passwordless auth readiness, and recommended_mode).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "src_take_screenshot",
    description:
      "Capture a live JPEG screenshot from the target machine's HDMI display. Use for visual inspection before SSH is bootstrapped or to verify GUI state.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["jpeg"],
          default: "jpeg",
        },
      },
    },
  },
  {
    name: "src_type_text",
    description:
      "Type a UTF-8 text string into the target machine using the hardware USB HID keyboard. Prefer keyboard shortcuts/keystrokes before falling back to mouse clicks.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Exact text to type on the target machine.",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "src_press_key",
    description:
      "Send a single key or keyboard shortcut via USB HID (e.g. 'enter', 'esc', 'tab', 'backspace', 'ctrl+alt+t', 'win+r', 'ctrl+c', 'alt+tab', 'f2', 'ctrl+alt+del').",
    inputSchema: {
      type: "object",
      properties: {
        key: {
          type: "string",
          description: "Key name or shortcut combination (e.g. 'enter', 'ctrl+alt+t', 'win+r').",
        },
      },
      required: ["key"],
    },
  },
  {
    name: "src_mouse_click",
    description:
      "Click the USB HID mouse at normalized screen coordinates (0-1000). (0,0) is top-left, (1000,1000) is bottom-right. Prefer keyboard navigation when possible.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", minimum: 0, maximum: 1000, default: 500 },
        y: { type: "integer", minimum: 0, maximum: 1000, default: 500 },
        button: {
          type: "string",
          enum: ["left", "right", "middle"],
          default: "left",
        },
        double_click: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "src_mouse_move",
    description:
      "Move the absolute USB HID mouse cursor to normalized screen coordinates (0-1000).",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", minimum: 0, maximum: 1000 },
        y: { type: "integer", minimum: 0, maximum: 1000 },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "src_exec_target_command",
    description:
      "Execute a fast headless shell command on the target machine over the USB-Ethernet SSH link (172.30.30.x). Preferred over HID when ssh_ready=true in src_get_system_state.",
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command to run on the target machine.",
        },
        user: {
          type: "string",
          description: "Target SSH user (e.g. 'root', 'x', or 'oem').",
          default: "root",
        },
        timeout_sec: {
          type: "integer",
          minimum: 1,
          maximum: 120,
          default: 30,
        },
      },
      required: ["command"],
    },
  },
  {
    name: "src_exec_bridge_command",
    description:
      "Execute a maintenance shell command directly on the Raspberry Pi SRC bridge itself (e.g. diagnostics, Wi-Fi, systemd services).",
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command to run on the Raspberry Pi bridge.",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "src_get_bridge_public_key",
    description:
      "Retrieve the Raspberry Pi SRC bridge's SSH public key so it can be authorized on newly attached target machines.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------
async function runCheckHealth(cfg) {
  const probeTimeout = Math.min(cfg.timeoutMs, 6000);
  const t0 = Date.now();

  if (cfg.mode === "bridge") {
    let statusHttp = null;
    let online = false;
    let healthBody = null;
    let errorMsg = null;

    try {
      const res = await fetchWithTimeout(
        `${cfg.bridgeBaseUrl}/health`,
        { method: "GET", headers: buildHeaders(cfg.bridgeToken) },
        probeTimeout
      );
      statusHttp = res.status;
      const text = await res.text();
      try {
        healthBody = text ? JSON.parse(text) : null;
      } catch {
        healthBody = text;
      }
      online = res.ok;
    } catch (err) {
      errorMsg = err.message || String(err);
    }

    return makeTextResult({
      online,
      mode: "bridge",
      endpoint: cfg.bridgeBaseUrl,
      status_http: statusHttp,
      mcp_ok: online,
      latency_ms: Date.now() - t0,
      telemetry: healthBody,
      hint: online
        ? "Local pikvm-agent-bridge is online and ready."
        : `Bridge unreachable (${errorMsg || `HTTP ${statusHttp}`}). Start pikvm-agent-bridge or switch SRC_MODE=direct.`,
    });
  }

  const statusPromise = (async () => {
    try {
      const res = await fetchWithTimeout(
        `${cfg.baseUrl}/api/status`,
        { method: "GET", headers: buildHeaders(cfg.apiToken) },
        probeTimeout
      );
      const text = await res.text();
      let telemetry = null;
      try {
        telemetry = text ? JSON.parse(text) : null;
      } catch {
        telemetry = null;
      }
      return {
        httpStatus: res.status,
        ok: res.ok && !CLOUDFLARE_OFFLINE_CODES.has(res.status),
        telemetry,
        error: null,
      };
    } catch (err) {
      return {
        httpStatus: null,
        ok: false,
        telemetry: null,
        error: err.message || String(err),
      };
    }
  })();

  const mcpPromise = (async () => {
    try {
      await callUpstreamJsonRpc(cfg, "ping", undefined, probeTimeout);
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  })();

  const [statusRes, mcpRes] = await Promise.all([statusPromise, mcpPromise]);
  const online = Boolean(statusRes.ok || mcpRes.ok);

  return makeTextResult({
    online,
    mode: "direct",
    endpoint: cfg.baseUrl,
    status_http: statusRes.httpStatus,
    mcp_ok: mcpRes.ok,
    latency_ms: Date.now() - t0,
    telemetry: statusRes.telemetry,
    hint: online
      ? "SRC hardware node is online. Call src_get_system_state to inspect bridge and target status."
      : `SRC hardware node is currently offline or unreachable (${statusRes.error || mcpRes.error || `HTTP ${statusRes.httpStatus}`}). Once powered on, calls will work automatically with no restart needed.`,
  });
}

async function runGetDiagnostics(cfg) {
  if (cfg.mode === "bridge") {
    const state = await callBridgeHttp(cfg, "GET", "/state");
    return makeTextResult({
      mode: "bridge",
      note: "Flight recorder /api/diag is specific to direct PiKVM SRC mode; returning bridge /state instead.",
      state,
    });
  }

  let res;
  try {
    res = await fetchWithTimeout(
      `${cfg.baseUrl}/api/diag?format=json`,
      { method: "GET", headers: buildHeaders(cfg.apiToken) },
      cfg.timeoutMs
    );
  } catch (err) {
    if (isOfflineNetworkError(err)) {
      return makeTextResult(
        makeOfflinePayload(cfg, err.message || "Network unreachable"),
        true
      );
    }
    throw err;
  }

  if (CLOUDFLARE_OFFLINE_CODES.has(res.status)) {
    return makeTextResult(
      makeOfflinePayload(cfg, `Upstream returned HTTP ${res.status}`, res.status),
      true
    );
  }

  const text = await res.text();
  if (!res.ok) {
    return makeTextResult(`Diagnostics HTTP ${res.status}: ${text}`, true);
  }

  try {
    return makeTextResult(JSON.parse(text));
  } catch {
    return makeTextResult(text);
  }
}

export async function takeScreenshotRaw(configOverride = {}) {
  const cfg = resolveConfig(configOverride);

  if (cfg.mode === "bridge") {
    const res = await fetchWithTimeout(
      `${cfg.bridgeBaseUrl}/snapshot?preview=false`,
      { method: "GET", headers: buildHeaders(cfg.bridgeToken) },
      cfg.timeoutMs
    );
    if (!res.ok) {
      throw new Error(`Bridge snapshot HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      base64: buf.toString("base64"),
      mimeType: "image/jpeg",
      sizeBytes: buf.length,
    };
  }

  try {
    const rpcRes = await callUpstreamMcpTool(cfg, "take_screenshot", {
      format: "jpeg",
    });
    const imgBlock = rpcRes.content.find(
      (c) => c && c.type === "image" && typeof c.data === "string" && c.data.length > 0
    );
    if (imgBlock) {
      const sizeBytes = Buffer.from(imgBlock.data, "base64").length;
      return {
        base64: imgBlock.data,
        mimeType: imgBlock.mimeType || "image/jpeg",
        sizeBytes,
      };
    }
  } catch (err) {
    if (err.isOffline) throw err;
    // Fall back to direct /api/snapshot if /mcp screenshot fails or lacks image block
  }

  let res;
  try {
    res = await fetchWithTimeout(
      `${cfg.baseUrl}/api/snapshot`,
      { method: "GET", headers: buildHeaders(cfg.apiToken) },
      cfg.timeoutMs
    );
  } catch (err) {
    if (isOfflineNetworkError(err)) {
      const offline = makeOfflinePayload(cfg, err.message || "Network unreachable");
      const wrapped = new Error(JSON.stringify(offline));
      wrapped.isOffline = true;
      wrapped.offlinePayload = offline;
      throw wrapped;
    }
    throw err;
  }

  if (CLOUDFLARE_OFFLINE_CODES.has(res.status)) {
    const offline = makeOfflinePayload(
      cfg,
      `Upstream returned HTTP ${res.status}`,
      res.status
    );
    const wrapped = new Error(JSON.stringify(offline));
    wrapped.isOffline = true;
    wrapped.offlinePayload = offline;
    throw wrapped;
  }

  if (!res.ok) {
    throw new Error(`Snapshot HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    base64: buf.toString("base64"),
    mimeType: "image/jpeg",
    sizeBytes: buf.length,
  };
}

export async function callSrcTool(name, args = {}, configOverride = {}) {
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) {
    throw new TypeError("Tool arguments must be an object");
  }
  const safeArgs = args ?? {};
  const cfg = resolveConfig(configOverride);

  try {
    switch (name) {
      case "src_check_health":
        return await runCheckHealth(cfg);

      case "src_get_diagnostics":
        return await runGetDiagnostics(cfg);

      case "src_get_system_state": {
        if (cfg.mode === "bridge") {
          const state = await callBridgeHttp(cfg, "GET", "/state");
          return makeTextResult(state);
        }
        return await callUpstreamMcpTool(cfg, "get_system_state", {});
      }

      case "src_take_screenshot": {
        const shot = await takeScreenshotRaw(configOverride);
        return {
          isError: false,
          content: [
            {
              type: "text",
              text: `Captured live HDMI screenshot (${shot.sizeBytes} bytes, ${shot.mimeType}).`,
            },
            {
              type: "image",
              data: shot.base64,
              mimeType: shot.mimeType,
            },
          ],
        };
      }

      case "src_type_text": {
        assertNonEmptyString(safeArgs.text, "text");
        if (cfg.mode === "bridge") {
          const r = await callBridgeHttp(cfg, "POST", "/type", { text: safeArgs.text });
          return makeTextResult(`Typed ${safeArgs.text.length} chars via bridge. ${JSON.stringify(r?.result || {})}`);
        }
        return await callUpstreamMcpTool(cfg, "type_text", { text: safeArgs.text });
      }

      case "src_press_key": {
        assertNonEmptyString(safeArgs.key, "key");
        if (cfg.mode === "bridge") {
          const raw = safeArgs.key.trim();
          if (raw.includes("+")) {
            const keys = raw.split("+").map((k) => mapBridgeKey(k));
            await callBridgeHttp(cfg, "POST", "/shortcut", { keys });
          } else {
            await callBridgeHttp(cfg, "POST", "/key", {
              key: mapBridgeKey(raw),
              state: true,
              finish: true,
            });
          }
          return makeTextResult(`Pressed '${raw}' via bridge.`);
        }
        return await callUpstreamMcpTool(cfg, "press_key", { key: safeArgs.key });
      }

      case "src_mouse_click": {
        const x = assertNormalizedCoord(safeArgs.x, "x", 500);
        const y = assertNormalizedCoord(safeArgs.y, "y", 500);
        const button = safeArgs.button ?? "left";
        if (!["left", "right", "middle"].includes(button)) {
          throw new TypeError("button must be 'left', 'right', or 'middle'");
        }
        const doubleClick =
          safeArgs.double_click === undefined ? false : Boolean(safeArgs.double_click);

        if (cfg.mode === "bridge") {
          const hidX = Math.round((x / 1000) * 65535 - 32768);
          const hidY = Math.round((y / 1000) * 65535 - 32768);
          await callBridgeHttp(cfg, "POST", "/mouse/move", { to_x: hidX, to_y: hidY });
          const clicks = doubleClick ? 2 : 1;
          for (let i = 0; i < clicks; i++) {
            await callBridgeHttp(cfg, "POST", "/mouse/button", { button, state: true });
            await callBridgeHttp(cfg, "POST", "/mouse/button", { button, state: false });
          }
          return makeTextResult(
            `Mouse clicked via bridge (button=${button}, x=${x}, y=${y}, double_click=${doubleClick}).`
          );
        }

        return await callUpstreamMcpTool(cfg, "mouse_click", {
          x,
          y,
          button,
          double_click: doubleClick,
        });
      }

      case "src_mouse_move": {
        const x = assertNormalizedCoord(safeArgs.x, "x", undefined);
        const y = assertNormalizedCoord(safeArgs.y, "y", undefined);

        if (cfg.mode === "bridge") {
          const hidX = Math.round((x / 1000) * 65535 - 32768);
          const hidY = Math.round((y / 1000) * 65535 - 32768);
          await callBridgeHttp(cfg, "POST", "/mouse/move", { to_x: hidX, to_y: hidY });
          return makeTextResult(`Mouse moved via bridge to (x=${x}, y=${y}).`);
        }

        return await callUpstreamMcpTool(cfg, "mouse_move", { x, y });
      }

      case "src_exec_target_command": {
        if (!cfg.allowTargetExec) {
          return makeTextResult(
            "Target shell execution is disabled by SRC_ALLOW_TARGET_EXEC=false.",
            true
          );
        }
        if (cfg.mode === "bridge") {
          return makeTextResult(
            "src_exec_target_command requires SRC_MODE=direct (USB-Ethernet SSH on the SRC appliance).",
            true
          );
        }
        assertNonEmptyString(safeArgs.command, "command");
        const user = safeArgs.user !== undefined ? String(safeArgs.user) : "root";
        const timeoutSec =
          safeArgs.timeout_sec !== undefined ? safeArgs.timeout_sec : 30;
        if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 120) {
          throw new TypeError("timeout_sec must be an integer between 1 and 120");
        }
        return await callUpstreamMcpTool(cfg, "exec_target_command", {
          command: safeArgs.command,
          user,
          timeout_sec: timeoutSec,
        });
      }

      case "src_exec_bridge_command": {
        if (!cfg.allowBridgeExec) {
          return makeTextResult(
            "Bridge shell execution is disabled by SRC_ALLOW_BRIDGE_EXEC=false.",
            true
          );
        }
        if (cfg.mode === "bridge") {
          return makeTextResult(
            "src_exec_bridge_command requires SRC_MODE=direct.",
            true
          );
        }
        assertNonEmptyString(safeArgs.command, "command");
        return await callUpstreamMcpTool(cfg, "exec_bridge_command", {
          command: safeArgs.command,
        });
      }

      case "src_get_bridge_public_key": {
        if (cfg.mode === "bridge") {
          return makeTextResult(
            "src_get_bridge_public_key requires SRC_MODE=direct.",
            true
          );
        }
        return await callUpstreamMcpTool(cfg, "get_bridge_public_key", {});
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    if (err.isOffline && err.offlinePayload) {
      return makeTextResult(err.offlinePayload, true);
    }
    return makeTextResult(`Error: ${err.message}`, true);
  }
}
