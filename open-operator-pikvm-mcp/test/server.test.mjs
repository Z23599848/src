import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createServer } from "../../pikvm-agent-bridge/server.mjs";
import { RpcClient, startServer } from "./rpc-client.mjs";

test("initialize returns protocol + server info", async (t) => {
  const client = startServer(t);
  const res = await client.request("initialize", {});
  assert.equal(res.jsonrpc, "2.0");
  assert.ok(res.result.protocolVersion);
  assert.equal(res.result.serverInfo.name, "open-operator-pikvm-mcp");
  assert.ok(res.result.capabilities.tools);
});

test("concurrent ping requests resolve independently", async (t) => {
  const client = startServer(t);
  const responses = await Promise.all(Array.from({ length: 8 }, () => client.request("ping")));
  assert.equal(new Set(responses.map((res) => res.id)).size, responses.length);
  for (const res of responses) assert.deepEqual(res.result, {});
});

test("tools/list returns all 13 tools with accurate mouse schemas", async (t) => {
  const client = startServer(t);
  const res = await client.request("tools/list");
  assert.equal(res.result.tools.length, 13);
  for (const tool of res.result.tools) {
    assert.ok(tool.name);
    assert.ok(tool.description, `tool ${tool.name} has description`);
    assert.equal(tool.inputSchema.type, "object");
  }
  const move = res.result.tools.find((tool) => tool.name === "pikvm_mouse_move").inputSchema;
  assert.deepEqual(move.required, ["x", "y"]);
  assert.equal(move.properties.x.type, "integer");
  assert.equal(move.properties.y.type, "integer");
  assert.equal(move.properties.relative.type, "boolean");
  const wheel = res.result.tools.find((tool) => tool.name === "pikvm_mouse_wheel").inputSchema;
  assert.deepEqual(wheel.required, ["delta"]);
  assert.equal(wheel.properties.delta.type, "integer");
});

test("unknown tools and malformed call params return structured errors", async (t) => {
  const client = startServer(t);
  const unknown = await client.request("tools/call", { name: "nope", arguments: {} });
  assert.equal(unknown.error.code, -32601);
  for (const params of [null, [], "invalid"]) {
    const malformed = await client.request("tools/call", params);
    assert.equal(malformed.error.code, -32602);
  }
  assert.deepEqual((await client.request("ping")).result, {});
});

function listen(server) {
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve(server.address().port);
    });
  });
}

async function closeServer(server) {
  if (!server.listening) return;
  const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  server.closeAllConnections();
  await closed;
}

async function localStack(t) {
  const upstreamCalls = [];
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    upstreamCalls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams) });
    assert.equal(req.headers["x-kvmd-user"], "mock-user");
    assert.equal(req.headers["x-kvmd-passwd"], "mock-password");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, result: {} }));
  });
  t.after(() => closeServer(mock));
  const mockPort = await listen(mock);
  const token = "mouse-integration-token";
  const bridge = createServer({
    baseUrl: new URL(`http://127.0.0.1:${mockPort}/`),
    username: "mock-user",
    password: "mock-password",
    totpSecret: "",
    insecureTls: false,
    allowPublicHost: false,
    allowPower: false,
    host: "127.0.0.1",
    port: 0,
    token,
    tokenGenerated: false,
    maxTextChars: 500,
    timeoutMs: 1000,
    maxRpm: 1000,
  });
  t.after(() => closeServer(bridge));
  const bridgeCalls = [];
  bridge.on("request", (req) => bridgeCalls.push(req.url));
  const bridgePort = await listen(bridge);
  const client = startServer(t, { bridgeUrl: `http://127.0.0.1:${bridgePort}`, token });
  await client.request("initialize");
  return { client, upstreamCalls, bridgeCalls };
}

test("mouse tools cross MCP, the real bridge, and a local mock PiKVM", { timeout: 15000 }, async (t) => {
  const { client, upstreamCalls, bridgeCalls } = await localStack(t);
  const cases = [
    {
      name: "absolute move",
      tool: "pikvm_mouse_move",
      args: { x: 12345, y: -23456 },
      bridgePath: "/mouse/move",
      path: "/api/hid/events/send_mouse_move",
      query: { to_x: "12345", to_y: "-23456" },
    },
    {
      name: "relative move",
      tool: "pikvm_mouse_move",
      args: { x: -12, y: 34, relative: true },
      bridgePath: "/mouse/relative",
      path: "/api/hid/events/send_mouse_relative",
      query: { delta_x: "-12", delta_y: "34" },
    },
    {
      name: "vertical wheel",
      tool: "pikvm_mouse_wheel",
      args: { delta: -3 },
      bridgePath: "/mouse/wheel",
      path: "/api/hid/events/send_mouse_wheel",
      query: { delta_x: "0", delta_y: "-3" },
    },
    {
      name: "zero wheel is preserved",
      tool: "pikvm_mouse_wheel",
      args: { delta: 0 },
      bridgePath: "/mouse/wheel",
      path: "/api/hid/events/send_mouse_wheel",
      query: { delta_x: "0", delta_y: "0" },
    },
  ];
  for (const example of cases) {
    await t.test(example.name, async () => {
      const before = upstreamCalls.length;
      const response = await client.request("tools/call", { name: example.tool, arguments: example.args });
      assert.equal(response.result.isError, false, JSON.stringify(response));
      assert.equal(upstreamCalls.length, before + 1, "exactly one hardware API request is sent");
      assert.equal(bridgeCalls.at(-1), example.bridgePath);
      assert.deepEqual(upstreamCalls.at(-1), { method: "POST", path: example.path, query: example.query });
    });
  }
});

test("invalid mouse arguments fail before any bridge or hardware call", { timeout: 15000 }, async (t) => {
  const { client, upstreamCalls, bridgeCalls } = await localStack(t);
  const invalid = [
    ["pikvm_mouse_move", {}, /x must be an integer/],
    ["pikvm_mouse_move", { x: 1 }, /y must be an integer/],
    ["pikvm_mouse_move", { x: "1", y: 2 }, /x must be an integer/],
    ["pikvm_mouse_move", { x: 1, y: 2.5 }, /y must be an integer/],
    ["pikvm_mouse_move", { x: null, y: 2 }, /x must be an integer/],
    ["pikvm_mouse_move", { x: 1, y: 2, relative: "false" }, /relative must be a boolean/],
    ["pikvm_mouse_move", { x: 1.5, y: 2, relative: true }, /x must be an integer/],
    ["pikvm_mouse_move", [], /arguments must be an object/],
    ["pikvm_mouse_wheel", {}, /delta must be an integer/],
    ["pikvm_mouse_wheel", { delta: 1.5 }, /delta must be an integer/],
    ["pikvm_mouse_wheel", { delta: "1" }, /delta must be an integer/],
    ["pikvm_mouse_wheel", null, /arguments must be an object/],
  ];
  for (const [name, args, expected] of invalid) {
    const response = await client.request("tools/call", { name, arguments: args });
    assert.equal(response.result.isError, true, JSON.stringify(response));
    assert.match(response.result.content[0].text, expected);
  }
  assert.deepEqual(bridgeCalls, []);
  assert.deepEqual(upstreamCalls, []);
  assert.deepEqual((await client.request("ping")).result, {});
});

function fakeProcess() {
  const proc = new EventEmitter();
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  return proc;
}

test("RPC reader handles split UTF-8 frames, joined replies, and out-of-order IDs", async () => {
  const proc = fakeProcess();
  const client = new RpcClient(proc);
  const first = client.request("first");
  const second = client.request("second");
  const frames = Buffer.from('{"jsonrpc":"2.0","id":2,"result":"雪"}\n{"jsonrpc":"2.0","id":1,"result":"first"}\n');
  const split = frames.indexOf(Buffer.from("雪")) + 1;
  proc.stdout.write(frames.subarray(0, split));
  proc.stdout.write(frames.subarray(split, split + 1));
  proc.stdout.write(frames.subarray(split + 1));
  assert.equal((await first).result, "first");
  assert.equal((await second).result, "雪");
  assert.equal(client.pending.size, 0);
  proc.emit("close", 0, null);
});

test("RPC deadlines and child failures reject pending calls and clear timers", async () => {
  const proc = fakeProcess();
  const client = new RpcClient(proc, { timeoutMs: 30 });
  await assert.rejects(client.request("unanswered"), /timed out/);
  assert.equal(client.pending.size, 0);
  const pending = assert.rejects(client.request("interrupted"), /MCP exited/);
  proc.emit("close", 1, null);
  await pending;
  assert.equal(client.pending.size, 0);
  await assert.rejects(client.request("after-exit"), /MCP exited/);
});

test("invalid RPC stdout rejects pending requests instead of crashing the test reader", async () => {
  const proc = fakeProcess();
  const client = new RpcClient(proc);
  const pending = assert.rejects(client.request("broken"), /Invalid JSON from MCP stdout/);
  proc.stdout.write("invalid-json\n");
  await pending;
  assert.equal(client.pending.size, 0);
  proc.emit("close", 0, null);
});

test("tools/list and keyboard tools enforce keyboard-first policy and normalize key names", { timeout: 15000 }, async (t) => {
  const { client, upstreamCalls } = await localStack(t);
  const list = await client.request("tools/list");
  const byName = Object.fromEntries(list.result.tools.map((tool) => [tool.name, tool]));
  assert.match(byName.pikvm_send_shortcut.description, /PRIMARY \/ PREFERRED/);
  assert.match(byName.pikvm_send_key.description, /PRIMARY \/ PREFERRED/);
  assert.match(byName.pikvm_type_text.description, /PRIMARY \/ PREFERRED/);
  assert.match(byName.pikvm_mouse_move.description, /FALLBACK ONLY/);
  assert.match(byName.pikvm_mouse_click.description, /FALLBACK ONLY/);
  assert.match(byName.pikvm_mouse_wheel.description, /FALLBACK ONLY/);

  const keyRes = await client.request("tools/call", { name: "pikvm_send_key", arguments: { key: "enter" } });
  assert.equal(keyRes.result.isError, false);
  assert.deepEqual(upstreamCalls.at(-1), {
    method: "POST",
    path: "/api/hid/events/send_key",
    query: { key: "Enter", state: "true", finish: "true" },
  });

  for (const keys of [["ctrl", "c"], "ctrl+c", "ctrl,c"]) {
    const before = upstreamCalls.length;
    const scRes = await client.request("tools/call", { name: "pikvm_send_shortcut", arguments: { keys } });
    assert.equal(scRes.result.isError, false);
    assert.deepEqual(upstreamCalls.slice(before).map((c) => c.query), [
      { key: "ControlLeft", state: "true", finish: "false" },
      { key: "KeyC", state: "true", finish: "false" },
      { key: "KeyC", state: "false", finish: "false" },
      { key: "ControlLeft", state: "false", finish: "true" },
    ]);
  }
});
