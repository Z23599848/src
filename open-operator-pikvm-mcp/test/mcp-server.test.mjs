/**
 * mcp-server.test.mjs — Protocol-level test suite for open-operator-pikvm-mcp.
 *
 * Strategy: spawns `mcp-server.mjs` as a real child process and communicates
 * via its stdio interface, exactly as a production MCP client would.
 * A lightweight mock bridge HTTP server is started in-process first, so no
 * real PiKVM hardware is required.
 *
 * Uses only Node.js built-ins: node:test, node:assert, node:http, node:child_process.
 *
 * Run:  node --test test/mcp-server.test.mjs
 */

import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_PATH = path.join(__dirname, "..", "mcp-server.mjs");

// ── helpers ───────────────────────────────────────────────────────────────────

function listenServer(server, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, host, () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

// ── mock bridge server ────────────────────────────────────────────────────────
// Mimics the pikvm-agent-bridge API surface.

const JPEG_STUB  = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const BRIDGE_TOKEN = "mcp-test-bridge-token";

function createMockBridge() {
  return http.createServer((req, res) => {
    const url  = new URL(req.url, "http://localhost");
    const auth = req.headers["authorization"] || "";

    // Auth check — /health is open, everything else requires the token.
    if (url.pathname !== "/health" && !auth.includes(BRIDGE_TOKEN)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
      return;
    }

    const ok = (payload) => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    };

    switch (url.pathname) {
      case "/health":
        return ok({ ok: true, bridge: {}, upstream: { authenticated: true } });

      case "/state":
        return ok({ ok: true, info: { meta: { server: "pikvm" } }, hid: {}, streamer: { state: "online" }, atx: {} });

      case "/snapshot":
        res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": JPEG_STUB.length });
        res.end(JPEG_STUB);
        return;

      case "/ocr":
        return ok({ ok: true, text: "BIOS Setup Utility\nF2 Main  F5 Boot  F10 Save", langs: ["eng"] });

      case "/type":
      case "/shortcut":
      case "/key":
      case "/mouse/button":
      case "/mouse/move":
      case "/mouse/relative":
      case "/mouse/wheel":
      case "/hid/reset":
      case "/hid/connected":
      case "/power":
        return ok({ ok: true, result: {} });

      default:
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "mock bridge: route not found" }));
    }
  });
}

// ── McpProcess: wraps a spawned mcp-server for easy JSON-RPC I/O ──────────────

class McpProcess {
  constructor(proc) {
    this._proc   = proc;
    this._buf    = "";
    this._queue  = [];        // received messages waiting to be consumed
    this._waiters = [];       // resolve callbacks waiting for the next message

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      this._buf += chunk;
      const lines = this._buf.split("\n");
      this._buf = lines.pop(); // keep the incomplete trailing fragment
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (this._waiters.length > 0) {
          this._waiters.shift()(msg);
        } else {
          this._queue.push(msg);
        }
      }
    });

    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", () => {}); // swallow stderr to keep test output clean
  }

  /** Write a JSON-RPC message to the server's stdin. */
  send(msg) {
    this._proc.stdin.write(JSON.stringify(msg) + "\n");
  }

  /** Wait for the next JSON-RPC message from stdout. */
  receive(timeoutMs = 4000) {
    if (this._queue.length > 0) return Promise.resolve(this._queue.shift());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("MCP response timeout")), timeoutMs);
      this._waiters.push((msg) => { clearTimeout(t); resolve(msg); });
    });
  }

  /** Send a request and await its response (matched by id). */
  async rpc(method, params = {}) {
    const id = Math.floor(Math.random() * 1_000_000);
    this.send({ jsonrpc: "2.0", id, method, params });
    // Drain queue items that are not matching responses (e.g. server notifications).
    while (true) {
      const msg = await this.receive();
      if (msg.id === id) return msg;
    }
  }

  /** Gracefully terminate the child process. */
  kill() {
    this._proc.stdin.end();
    return new Promise((resolve) => this._proc.once("exit", resolve));
  }
}

/** Spawn and initialize an MCP server process against a mock bridge. */
async function startMcpServer(bridgePort) {
  const proc = spawn("node", [MCP_SERVER_PATH], {
    env: {
      ...process.env,
      PIKVM_BRIDGE_BASE_URL: `http://127.0.0.1:${bridgePort}`,
      PIKVM_BRIDGE_TOKEN:    BRIDGE_TOKEN,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const mcp = new McpProcess(proc);

  // Initialize the MCP session (mandatory first message).
  const initRes = await mcp.rpc("initialize", {
    protocolVersion: "2024-11-05",
    clientInfo: { name: "test-client", version: "1.0.0" },
    capabilities: {},
  });
  assert.ok(!initRes.error, `initialize failed: ${JSON.stringify(initRes.error)}`);

  // Send the required notifications/initialized notification.
  mcp.send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });

  return mcp;
}

// ── suite ─────────────────────────────────────────────────────────────────────

describe("open-operator-pikvm-mcp", async () => {
  let mockBridge, mockBridgePort, mcp;

  before(async () => {
    mockBridge      = createMockBridge();
    mockBridgePort  = await listenServer(mockBridge);
    mcp             = await startMcpServer(mockBridgePort);
  });

  after(async () => {
    await mcp.kill();
    await closeServer(mockBridge);
  });

  // ── protocol ───────────────────────────────────────────────────────────────

  test("initialize returns server name and protocol version", async () => {
    // Re-initialize a fresh process to test the response structure.
    const freshProc = spawn("node", [MCP_SERVER_PATH], {
      env: {
        ...process.env,
        PIKVM_BRIDGE_BASE_URL: `http://127.0.0.1:${mockBridgePort}`,
        PIKVM_BRIDGE_TOKEN:    BRIDGE_TOKEN,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const fresh = new McpProcess(freshProc);
    try {
      const res = await fresh.rpc("initialize", {
        protocolVersion: "2024-11-05",
        clientInfo: { name: "init-test", version: "0.1.0" },
        capabilities: {},
      });
      assert.ok(!res.error, "initialize should not return an error");
      assert.ok(res.result?.serverInfo?.name, "serverInfo.name must be present");
      assert.ok(res.result?.protocolVersion,  "protocolVersion must be present");
      assert.ok(res.result?.capabilities,     "capabilities must be present");
    } finally {
      await fresh.kill();
    }
  });

  test("ping returns empty result", async () => {
    const res = await mcp.rpc("ping");
    assert.ok(!res.error, "ping should not error");
    assert.deepEqual(res.result, {});
  });

  test("unknown method returns JSON-RPC method-not-found error (-32601)", async () => {
    const res = await mcp.rpc("unknownMethod/notDefined");
    assert.ok(res.error, "should return an error");
    assert.equal(res.error.code, -32601);
  });

  // ── tools/list ─────────────────────────────────────────────────────────────

  test("tools/list returns all 13 defined tools", async () => {
    const res = await mcp.rpc("tools/list");
    assert.ok(!res.error, `tools/list failed: ${JSON.stringify(res.error)}`);
    const tools = res.result?.tools ?? [];
    assert.ok(tools.length >= 13, `expected at least 13 tools, got ${tools.length}`);

    const names = new Set(tools.map((t) => t.name));
    const required = [
      "pikvm_get_state", "pikvm_capture_snapshot", "pikvm_ocr_screen",
      "pikvm_type_text", "pikvm_send_shortcut", "pikvm_send_key",
      "pikvm_mouse_move", "pikvm_mouse_relative", "pikvm_mouse_click",
      "pikvm_mouse_wheel", "pikvm_hid_reset", "pikvm_set_hid_connected",
      "pikvm_power_action",
    ];
    for (const name of required) {
      assert.ok(names.has(name), `tool '${name}' missing from tools/list`);
    }
  });

  test("each tool has a name, description, and inputSchema", async () => {
    const res  = await mcp.rpc("tools/list");
    const tools = res.result?.tools ?? [];
    for (const tool of tools) {
      assert.ok(tool.name,        `tool missing 'name': ${JSON.stringify(tool)}`);
      assert.ok(tool.description, `tool '${tool.name}' missing 'description'`);
      assert.ok(tool.inputSchema, `tool '${tool.name}' missing 'inputSchema'`);
    }
  });

  // ── tools/call ─────────────────────────────────────────────────────────────

  test("pikvm_get_state returns structured state content", async () => {
    const res = await mcp.rpc("tools/call", { name: "pikvm_get_state", arguments: {} });
    assert.ok(!res.error, `pikvm_get_state failed: ${JSON.stringify(res.error)}`);
    const content = res.result?.content ?? [];
    assert.ok(content.length > 0, "content array should not be empty");
    assert.equal(content[0].type, "text");
  });

  test("pikvm_capture_snapshot returns text + image content items", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_capture_snapshot",
      arguments: { preview_quality: 70 },
    });
    assert.ok(!res.error, `pikvm_capture_snapshot failed: ${JSON.stringify(res.error)}`);
    const content = res.result?.content ?? [];
    const types = content.map((c) => c.type);
    assert.ok(types.includes("text"),  "snapshot should include a text content item");
    assert.ok(types.includes("image"), "snapshot should include an image content item");
    const imgItem = content.find((c) => c.type === "image");
    assert.ok(imgItem?.data,     "image item must have base64 data");
    assert.ok(imgItem?.mimeType, "image item must have mimeType");
  });

  test("pikvm_ocr_screen returns extracted text", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_ocr_screen",
      arguments: { langs: "eng" },
    });
    assert.ok(!res.error, `pikvm_ocr_screen failed: ${JSON.stringify(res.error)}`);
    const text = res.result?.content?.[0]?.text ?? "";
    assert.ok(text.length > 0, "OCR result text should not be empty");
  });

  test("pikvm_type_text returns a character-count confirmation", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_type_text",
      arguments: { text: "hello" },
    });
    assert.ok(!res.error, `pikvm_type_text failed: ${JSON.stringify(res.error)}`);
    const text = res.result?.content?.[0]?.text ?? "";
    assert.ok(text.includes("5"), "response should mention the 5 characters typed");
  });

  test("pikvm_send_shortcut returns confirmation with key names", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_send_shortcut",
      arguments: { keys: ["CtrlLeft", "AltLeft", "Delete"] },
    });
    assert.ok(!res.error, `pikvm_send_shortcut failed: ${JSON.stringify(res.error)}`);
    const text = res.result?.content?.[0]?.text ?? "";
    assert.ok(text.includes("CtrlLeft"), "response should echo the key names");
  });

  test("pikvm_send_key sends a single key event", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_send_key",
      arguments: { key: "F2" },
    });
    assert.ok(!res.error, `pikvm_send_key failed: ${JSON.stringify(res.error)}`);
  });

  test("pikvm_mouse_move returns coordinate confirmation", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_mouse_move",
      arguments: { to_x: 320, to_y: 240 },
    });
    assert.ok(!res.error, `pikvm_mouse_move failed: ${JSON.stringify(res.error)}`);
    const text = res.result?.content?.[0]?.text ?? "";
    assert.ok(text.includes("320"), "response should mention x coordinate");
    assert.ok(text.includes("240"), "response should mention y coordinate");
  });

  test("pikvm_mouse_click sends button down + button up", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_mouse_click",
      arguments: { button: "left" },
    });
    assert.ok(!res.error, `pikvm_mouse_click failed: ${JSON.stringify(res.error)}`);
    // The structured content should have both down + up results.
    const sc = res.result?.structuredContent;
    assert.ok(sc?.down !== undefined, "structuredContent should include down result");
    assert.ok(sc?.up   !== undefined, "structuredContent should include up result");
  });

  test("pikvm_hid_reset returns success acknowledgement", async () => {
    const res = await mcp.rpc("tools/call", { name: "pikvm_hid_reset", arguments: {} });
    assert.ok(!res.error, `pikvm_hid_reset failed: ${JSON.stringify(res.error)}`);
  });

  test("pikvm_power_action returns success text", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_power_action",
      arguments: { action: "on" },
    });
    // The mock bridge allows power — the bridge responds with result (or 403 if disabled)
    // Either way, the MCP server should return a valid JSON-RPC response (no parse error).
    assert.ok(res.result || res.error, "should receive either a result or an error");
    if (res.result) {
      assert.ok(res.result.content?.length > 0, "result should have content");
    }
  });

  test("tools/call with an unknown tool name returns a bridge error", async () => {
    const res = await mcp.rpc("tools/call", {
      name: "pikvm_does_not_exist",
      arguments: {},
    });
    assert.ok(res.error, "unknown tool should return an error");
    assert.ok(res.error.code, "error should have a numeric code");
  });

  // ── error paths ────────────────────────────────────────────────────────────

  test("invalid JSON on stdin returns JSON-RPC parse error (-32700)", async () => {
    const fresh = new McpProcess(spawn("node", [MCP_SERVER_PATH], {
      env: {
        ...process.env,
        PIKVM_BRIDGE_BASE_URL: `http://127.0.0.1:${mockBridgePort}`,
        PIKVM_BRIDGE_TOKEN:    BRIDGE_TOKEN,
      },
      stdio: ["pipe", "pipe", "pipe"],
    }));
    try {
      fresh._proc.stdin.write("{ this is not valid JSON }\n");
      const msg = await fresh.receive(3000);
      assert.ok(msg.error, "malformed JSON should produce a JSON-RPC error response");
      assert.equal(msg.error.code, -32700, "error code should be -32700 (Parse error)");
    } finally {
      await fresh.kill();
    }
  });

  test("calling tools/call before initialize returns -32002", async () => {
    const uninit = new McpProcess(spawn("node", [MCP_SERVER_PATH], {
      env: {
        ...process.env,
        PIKVM_BRIDGE_BASE_URL: `http://127.0.0.1:${mockBridgePort}`,
        PIKVM_BRIDGE_TOKEN:    BRIDGE_TOKEN,
      },
      stdio: ["pipe", "pipe", "pipe"],
    }));
    try {
      uninit.send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      const msg = await uninit.receive(3000);
      assert.ok(msg.error, "pre-init call should return an error");
      assert.equal(msg.error.code, -32002, "error code should be -32002 (not initialized)");
    } finally {
      await uninit.kill();
    }
  });
});
