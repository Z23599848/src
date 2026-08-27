import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, "..", "mcp-server.mjs");

function rpc(proc, method, params) {
  return new Promise((resolve, reject) => {
    const id = Math.random();
    const onData = (chunk) => {
      for (const line of chunk.toString().split("\n")) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id === id) {
          proc.stdout.off("data", onData);
          resolve(msg);
        }
      }
    };
    proc.stdout.on("data", onData);
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

function startServer() {
  const p = spawn("node", [SERVER], { env: { ...process.env, BRIDGE_TOKEN: "test-token" } });
  p.stderr.on("data", () => {}); // silence startup banner
  return p;
}

test("initialize returns protocol + server info", async () => {
  const p = startServer();
  try {
    const res = await rpc(p, "initialize", {});
    assert.equal(res.jsonrpc, "2.0");
    assert.ok(res.result.protocolVersion);
    assert.equal(res.result.serverInfo.name, "open-operator-pikvm-mcp");
    assert.ok(res.result.capabilities.tools);
  } finally {
    p.kill();
  }
});

test("ping works", async () => {
  const p = startServer();
  try {
    const res = await rpc(p, "ping", {});
    assert.equal(res.result !== undefined, true);
  } finally {
    p.kill();
  }
});

test("tools/list returns all 13 tools with schemas", async () => {
  const p = startServer();
  try {
    const res = await rpc(p, "tools/list", {});
    assert.equal(res.result.tools.length, 13);
    for (const t of res.result.tools) {
      assert.ok(t.name, "tool has name");
      assert.ok(t.description, `tool ${t.name} has description`);
      assert.equal(t.inputSchema.type, "object");
    }
  } finally {
    p.kill();
  }
});

test("unknown tool returns error", async () => {
  const p = startServer();
  try {
    const res = await rpc(p, "tools/call", { params: { name: "nope", arguments: {} } });
    // unknown tool returns a JSON-RPC error OR a result with isError=true
    assert.ok(res.error || (res.result && res.result.isError), "expected error response");
  } finally {
    p.kill();
  }
});

test("pre-init call returns -32002-style error or is ignored gracefully", async () => {
  // tools/call before initialize: server still answers (stateless stdio), so we
  // just ensure it does not crash and returns a structured response.
  const p = startServer();
  try {
    const res = await rpc(p, "tools/call", { params: { name: "pikvm_hid_reset", arguments: {} } });
    assert.ok(res.result || res.error);
  } finally {
    p.kill();
  }
});
