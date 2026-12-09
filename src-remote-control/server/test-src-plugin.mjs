import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createGatewayServer } from "./src-http-gateway.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..");
const MCP_SERVER_PATH = path.join(__dirname, "src-mcp-server.mjs");

const FAKE_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

function startMockSrcServer() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/api/status" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "online",
          temp_c: 44.2,
          load: [0.15, 0.12, 0.1],
          memory_mb: { total: 428, available: 280, used: 148 },
        })
      );
      return;
    }

    if (reqUrl.pathname === "/api/diag" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          state: {
            wpa_state: "COMPLETED",
            ssid: "LabXIII-5G",
            ping_wan: "PASS",
            cloudflared: "active",
          },
          recent_logs: "2026-12-02 OK",
        })
      );
      return;
    }

    if (reqUrl.pathname === "/api/snapshot" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(FAKE_JPEG_BYTES);
      return;
    }

    if (reqUrl.pathname === "/mcp" && req.method === "POST") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const { id, method, params } = body;

        if (method === "ping") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id, result: {} }));
          return;
        }

        if (method === "tools/call") {
          const { name, arguments: args } = params;
          calls.push({ name, args });

          let result;
          switch (name) {
            case "get_system_state":
              result = {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      bridge: { status: "online", hdmi_capture_ready: true, usb_hid_ready: true },
                      target: {
                        connected: true,
                        ip: "172.30.30.130",
                        port_22_open: true,
                        ssh_ready: true,
                        recommended_mode: "headless_ssh",
                      },
                    }),
                  },
                ],
              };
              break;
            case "take_screenshot":
              result = {
                content: [
                  {
                    type: "image",
                    data: FAKE_JPEG_BYTES.toString("base64"),
                    mimeType: "image/jpeg",
                  },
                ],
              };
              break;
            case "type_text":
              result = {
                content: [{ type: "text", text: `Typed ${args.text.length} chars` }],
              };
              break;
            case "press_key":
              result = {
                content: [{ type: "text", text: `Pressed ${args.key}` }],
              };
              break;
            case "mouse_click":
              result = {
                content: [
                  {
                    type: "text",
                    text: `Clicked ${args.button} at ${args.x},${args.y} double=${args.double_click}`,
                  },
                ],
              };
              break;
            case "mouse_move":
              result = {
                content: [{ type: "text", text: `Moved to ${args.x},${args.y}` }],
              };
              break;
            case "exec_target_command":
              result = {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      target_ip: "172.30.30.130",
                      user: args.user,
                      exit_code: 0,
                      stdout: `ran:${args.command}\n`,
                      stderr: "",
                    }),
                  },
                ],
              };
              break;
            case "exec_bridge_command":
              result = {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      node: "bridge (pi)",
                      exit_code: 0,
                      stdout: `bridge:${args.command}\n`,
                      stderr: "",
                    }),
                  },
                ],
              };
              break;
            case "get_bridge_public_key":
              result = {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      key_path: "/root/.ssh/id_ed25519.pub",
                      public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKey src@pikvm",
                    }),
                  },
                ],
              };
              break;
            default:
              result = {
                isError: true,
                content: [{ type: "text", text: `Unknown mock tool: ${name}` }],
              };
          }

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
          return;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: "Not found" },
          })
        );
      });
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        calls,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function spawnStdioMcp(env = {}) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdoutBuf = "";
  const pending = new Map();
  const unexpectedLines = [];

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk;
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      } else {
        unexpectedLines.push(msg);
      }
    }
  });

  let nextId = 1;
  function rpc(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 10000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  function notify(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  async function close() {
    child.kill();
    await new Promise((r) => child.once("exit", r));
  }

  return { rpc, notify, unexpectedLines, close };
}

test("1. Offline stdio MCP server initializes, ignores notifications, lists 11 tools, and handles offline SRC gracefully", async () => {
  const closedPort = await getUnusedPort();
  const client = spawnStdioMcp({
    SRC_BASE_URL: `http://127.0.0.1:${closedPort}`,
    SRC_MCP_URL: `http://127.0.0.1:${closedPort}/mcp`,
    SRC_TIMEOUT_MS: "2500",
  });

  try {
    const init = await client.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0" },
    });
    assert.equal(init.result.serverInfo.name, "src-remote-control");
    assert.equal(init.result.protocolVersion, "2024-11-05");

    // Notification must not produce any stdout response
    client.notify("notifications/initialized");
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(client.unexpectedLines.length, 0);

    const list = await client.rpc("tools/list");
    const names = list.result.tools.map((t) => t.name);
    assert.equal(names.length, 11);
    for (const expected of [
      "src_check_health",
      "src_get_diagnostics",
      "src_get_system_state",
      "src_take_screenshot",
      "src_type_text",
      "src_press_key",
      "src_mouse_click",
      "src_mouse_move",
      "src_exec_target_command",
      "src_exec_bridge_command",
      "src_get_bridge_public_key",
    ]) {
      assert.ok(names.includes(expected), `Missing tool ${expected}`);
    }

    const health = await client.rpc("tools/call", {
      name: "src_check_health",
      arguments: {},
    });
    assert.equal(health.result.isError, false);
    const healthData = JSON.parse(health.result.content[0].text);
    assert.equal(healthData.online, false);

    const state = await client.rpc("tools/call", {
      name: "src_get_system_state",
      arguments: {},
    });
    assert.equal(state.result.isError, true);
    const stateData = JSON.parse(state.result.content[0].text);
    assert.equal(stateData.online, false);
    assert.match(stateData.hint, /powered off|unreachable/i);
  } finally {
    await client.close();
  }
});

test("2. Online stdio MCP server executes all 11 tools and enforces SRC_ALLOW_BRIDGE_EXEC=false", async () => {
  const mock = await startMockSrcServer();
  const client = spawnStdioMcp({
    SRC_BASE_URL: mock.baseUrl,
    SRC_MCP_URL: `${mock.baseUrl}/mcp`,
    SRC_TIMEOUT_MS: "5000",
  });

  try {
    const health = await client.rpc("tools/call", { name: "src_check_health", arguments: {} });
    assert.equal(health.result.isError, false);
    const healthJson = JSON.parse(health.result.content[0].text);
    assert.equal(healthJson.online, true);
    assert.equal(healthJson.mcp_ok, true);

    const diag = await client.rpc("tools/call", { name: "src_get_diagnostics", arguments: {} });
    assert.equal(diag.result.isError, false);
    assert.equal(JSON.parse(diag.result.content[0].text).state.cloudflared, "active");

    const state = await client.rpc("tools/call", { name: "src_get_system_state", arguments: {} });
    assert.equal(state.result.isError, false);
    assert.equal(JSON.parse(state.result.content[0].text).target.recommended_mode, "headless_ssh");

    const shot = await client.rpc("tools/call", { name: "src_take_screenshot", arguments: {} });
    assert.equal(shot.result.isError, false);
    const imgBlock = shot.result.content.find((c) => c.type === "image");
    assert.ok(imgBlock, "Expected image content block");
    assert.equal(imgBlock.mimeType, "image/jpeg");
    assert.equal(imgBlock.data, FAKE_JPEG_BYTES.toString("base64"));

    const typed = await client.rpc("tools/call", {
      name: "src_type_text",
      arguments: { text: "uname -a\n" },
    });
    assert.equal(typed.result.isError, false);

    const pressed = await client.rpc("tools/call", {
      name: "src_press_key",
      arguments: { key: "ctrl+alt+t" },
    });
    assert.equal(pressed.result.isError, false);

    const clicked = await client.rpc("tools/call", {
      name: "src_mouse_click",
      arguments: { x: 250, y: 750, button: "left", double_click: true },
    });
    assert.equal(clicked.result.isError, false);

    const moved = await client.rpc("tools/call", {
      name: "src_mouse_move",
      arguments: { x: 400, y: 600 },
    });
    assert.equal(moved.result.isError, false);

    const execTarget = await client.rpc("tools/call", {
      name: "src_exec_target_command",
      arguments: { command: "id", user: "x", timeout_sec: 15 },
    });
    assert.equal(execTarget.result.isError, false);
    assert.equal(JSON.parse(execTarget.result.content[0].text).stdout, "ran:id\n");

    const execBridge = await client.rpc("tools/call", {
      name: "src_exec_bridge_command",
      arguments: { command: "uptime" },
    });
    assert.equal(execBridge.result.isError, false);
    assert.equal(JSON.parse(execBridge.result.content[0].text).stdout, "bridge:uptime\n");

    const pubkey = await client.rpc("tools/call", {
      name: "src_get_bridge_public_key",
      arguments: {},
    });
    assert.equal(pubkey.result.isError, false);
    assert.match(JSON.parse(pubkey.result.content[0].text).public_key, /^ssh-ed25519/);
  } finally {
    await client.close();
  }

  // Verify SRC_ALLOW_BRIDGE_EXEC=false guard
  const restricted = spawnStdioMcp({
    SRC_BASE_URL: mock.baseUrl,
    SRC_MCP_URL: `${mock.baseUrl}/mcp`,
    SRC_ALLOW_BRIDGE_EXEC: "false",
  });
  try {
    const blocked = await restricted.rpc("tools/call", {
      name: "src_exec_bridge_command",
      arguments: { command: "ls" },
    });
    assert.equal(blocked.result.isError, true);
    assert.match(blocked.result.content[0].text, /SRC_ALLOW_BRIDGE_EXEC=false/);
  } finally {
    await restricted.close();
    await mock.close();
  }
});

test("3. HTTP Gateway serves OpenAPI 3.1.0, enforces Bearer auth, and bridges Streamable MCP + REST /v1/*", async () => {
  const mock = await startMockSrcServer();
  const token = "test-gateway-token-12345";
  const gw = createGatewayServer({
    host: "127.0.0.1",
    port: 0,
    gatewayToken: token,
    srcConfig: {
      baseUrl: mock.baseUrl,
      mcpUrl: `${mock.baseUrl}/mcp`,
      timeoutMs: 5000,
    },
  });

  const info = await gw.start();
  const base = `http://127.0.0.1:${info.port}`;

  try {
    // /openapi.json unauthenticated
    const specRes = await fetch(`${base}/openapi.json`);
    assert.equal(specRes.status, 200);
    const spec = await specRes.json();
    assert.equal(spec.openapi, "3.1.0");
    assert.ok(spec.paths["/v1/state"]);
    assert.ok(spec.paths["/v1/screenshot"]);

    // Unauthorized checks
    const unauthRest = await fetch(`${base}/v1/state`);
    assert.equal(unauthRest.status, 401);

    const unauthMcp = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(unauthMcp.status, 401);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // Streamable HTTP MCP: initialize
    const mcpInit = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    assert.equal(mcpInit.status, 200);
    assert.ok(mcpInit.headers.get("mcp-session-id"));

    // Streamable HTTP MCP: notification -> 202
    const mcpNotif = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(mcpNotif.status, 202);

    // Streamable HTTP MCP: tools/list & tools/call
    const mcpList = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    }).then((r) => r.json());
    assert.equal(mcpList.result.tools.length, 11);

    const mcpCall = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "src_get_system_state", arguments: {} },
      }),
    }).then((r) => r.json());
    assert.equal(mcpCall.result.isError, false);

    // REST endpoints
    const stateRes = await fetch(`${base}/v1/state`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(stateRes.ok, true);
    assert.equal(stateRes.result.target.ip, "172.30.30.130");

    const shotRes = await fetch(`${base}/v1/screenshot`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(shotRes.ok, true);
    assert.equal(shotRes.base64_jpeg, FAKE_JPEG_BYTES.toString("base64"));

    const typeRes = await fetch(`${base}/v1/type`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ text: "hello" }),
    }).then((r) => r.json());
    assert.equal(typeRes.ok, true);

    const keyRes = await fetch(`${base}/v1/key`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ key: "enter" }),
    }).then((r) => r.json());
    assert.equal(keyRes.ok, true);

    const clickRes = await fetch(`${base}/v1/mouse/click`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ x: 500, y: 500, button: "left" }),
    }).then((r) => r.json());
    assert.equal(clickRes.ok, true);

    const execRes = await fetch(`${base}/v1/exec/target`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ command: "whoami", user: "root" }),
    }).then((r) => r.json());
    assert.equal(execRes.ok, true);
    assert.equal(execRes.result.stdout, "ran:whoami\n");
  } finally {
    await gw.stop();
    await mock.close();
  }
});

test("4. Plugin manifests and JSON integration templates are valid JSON with expected fields", () => {
  const jsonFiles = [
    "plugin.json",
    "mcp_config.json",
    path.join("integrations", "openai-custom-gpt-openapi.json"),
    path.join("integrations", "claude-desktop.json"),
  ];

  for (const rel of jsonFiles) {
    const raw = readFileSync(path.join(PLUGIN_ROOT, rel), "utf8");
    const parsed = JSON.parse(raw);
    assert.ok(parsed && typeof parsed === "object", `${rel} should parse as an object`);
  }

  const plugin = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, "plugin.json"), "utf8"));
  assert.equal(plugin.name, "src-remote-control");
  assert.equal(plugin.logo, "assets/logo.svg");
  assert.equal(plugin.suggestedPrompts.length, 3);

  const allowedKeys = new Set([
    "name",
    "displayName",
    "description",
    "version",
    "author",
    "homepage",
    "repository",
    "logo",
    "suggestedPrompts",
    "disabled",
  ]);
  for (const key of Object.keys(plugin)) {
    assert.ok(allowedKeys.has(key), `Unexpected top-level field in plugin.json: ${key}`);
  }
});
