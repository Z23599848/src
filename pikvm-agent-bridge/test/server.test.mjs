/**
 * server.test.mjs — Integration test suite for pikvm-agent-bridge.
 *
 * Uses only Node.js built-ins: node:test, node:assert, node:http.
 * A mock PiKVM HTTP server is spawned in-process, so no real hardware is needed.
 *
 * Run:  node --test test/server.test.mjs
 */

import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createServer, loadConfig } from "../server.mjs";
import { createRateLimiter } from "../rate-limiter.mjs";

// ── helpers ──────────────────────────────────────────────────────────────────

function listen(server, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, host, () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function req(port, pathname, { method = "GET", token = null, body = null } = {}) {
  const url = `http://127.0.0.1:${port}${pathname}`;
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";

  const res = await fetch(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get("content-type") || "";
  let data;
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else if (contentType.includes("image/")) {
    data = Buffer.from(await res.arrayBuffer());
  } else {
    data = await res.text();
  }

  return { status: res.status, headers: res.headers, data };
}

// ── mock PiKVM server ─────────────────────────────────────────────────────────
// Responds to every endpoint the real PiKVM v2 API exposes.

const JPEG_STUB = Buffer.from([0xff, 0xd8, 0xff, 0xe0]); // minimal JPEG magic bytes
const OK_JSON   = { ok: true, result: {} };

function createMockPiKvm() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const jp  = (payload) => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    };

    switch (url.pathname) {
      case "/api/auth/check":
        return jp({ ok: true });

      case "/api/info":
        return jp({ ok: true, result: { auth: {}, hw: {}, meta: {}, system: {} } });

      case "/api/hid":
        return jp({ ok: true, result: { keyboard: { online: true }, mouse: { online: true } } });

      case "/api/streamer":
        return jp({ ok: true, result: { state: "online", fps: 30 } });

      case "/api/atx":
        return jp({ ok: true, result: { power: false } });

      case "/api/streamer/snapshot":
        // When OCR is requested, return plain-text (the bridge wraps it in JSON).
        if (url.searchParams.has("ocr")) {
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("BIOS Setup Utility\nBoot Device Priority\nF1 Help  F10 Save");
        } else {
          res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": JPEG_STUB.length });
          res.end(JPEG_STUB);
        }
        return;

      case "/api/hid/print":
      case "/api/hid/events/send_shortcut":
      case "/api/hid/events/send_key":
      case "/api/hid/events/send_mouse_button":
      case "/api/hid/events/send_mouse_move":
      case "/api/hid/events/send_mouse_relative":
      case "/api/hid/events/send_mouse_wheel":
      case "/api/hid/reset":
      case "/api/hid/set_connected":
      case "/api/atx/power":
      case "/api/msd":
      case "/api/msd/write_remote":
      case "/api/msd/set_params":
      case "/api/msd/set_connected":
      case "/api/msd/remove":
      case "/api/msd/reset":
        return jp(OK_JSON);

      default:
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "mock: route not found" }));
    }
  });
}

// ── base test config (bypasses env-var requirements) ─────────────────────────

const TOKEN = "test-bridge-token-abc123";

function buildCfg(mockPort, overrides = {}) {
  return {
    baseUrl:         new URL(`http://127.0.0.1:${mockPort}/`),
    username:        "test",
    password:        "testpass",
    totpSecret:      "",
    insecureTls:     false,
    allowPublicHost: false,   // 127.0.0.1 is private — no override needed
    allowPower:      false,
    host:            "127.0.0.1",
    port:            0,
    token:           TOKEN,
    tokenGenerated:  false,
    maxTextChars:    500,
    timeoutMs:       5000,
    maxRpm:          120,     // generous; rate-limit tests use their own server
    ...overrides,
  };
}

async function withRecordedBridge(run, { statusFor = () => 200, ...overrides } = {}) {
  const calls = [];
  const upstream = http.createServer(async (incoming, response) => {
    const url = new URL(incoming.url, "http://localhost");
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const call = { route: url.pathname, query: Object.fromEntries(url.searchParams), body: Buffer.concat(chunks).toString("utf8") };
    calls.push(call);
    const status = statusFor(call);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(status < 400 ? OK_JSON : { ok: false, error: "injected upstream failure" }));
  });
  const upstreamPort = await listen(upstream);
  const bridge = createServer(buildCfg(upstreamPort, overrides));
  const port = await listen(bridge);
  try {
    await run({ port, calls });
  } finally {
    await closeServer(bridge);
    await closeServer(upstream);
  }
}

// ── suite ─────────────────────────────────────────────────────────────────────

describe("pikvm-agent-bridge", async () => {
  let mockPiKvm, mockPort, bridge, bridgePort;

  before(async () => {
    mockPiKvm  = createMockPiKvm();
    mockPort   = await listen(mockPiKvm);
    bridge     = createServer(buildCfg(mockPort));
    bridgePort = await listen(bridge);
  });

  after(async () => {
    await closeServer(bridge);
    await closeServer(mockPiKvm);
  });

  // ── authentication ─────────────────────────────────────────────────────────

  test("GET /health responds 200 without a bearer token", async () => {
    const { status, data } = await req(bridgePort, "/health");
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.ok("bridge" in data, "response should include bridge info");
    assert.ok("upstream" in data, "response should include upstream info");
  });

  test("GET /openapi.json responds 200 without a bearer token", async () => {
    const { status } = await req(bridgePort, "/openapi.json");
    assert.equal(status, 200);
  });

  test("GET /state returns 401 when token is absent", async () => {
    const { status, data } = await req(bridgePort, "/state");
    assert.equal(status, 401);
    assert.equal(data.ok, false);
  });

  test("GET /state returns 401 when token is wrong", async () => {
    const { status, data } = await req(bridgePort, "/state", { token: "wrong-token" });
    assert.equal(status, 401);
    assert.equal(data.ok, false);
  });

  // ── routes ─────────────────────────────────────────────────────────────────

  test("GET / returns service metadata and route list", async () => {
    const { status, data } = await req(bridgePort, "/", { token: TOKEN });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.service, "pikvm-agent-bridge");
    assert.ok(Array.isArray(data.routes));
    for (const expected of ["/health", "/snapshot", "/ocr", "/power"]) {
      assert.ok(data.routes.includes(expected), `routes should include ${expected}`);
    }
    for (const expected of ["/msd", "/msd/write_remote", "/msd/params", "/msd/connected"]) {
      assert.ok(data.routes.includes(expected), `routes should include ${expected}`);
    }
  });

  test("GET /state returns combined PiKVM state with 4 sub-objects", async () => {
    const { status, data } = await req(bridgePort, "/state", { token: TOKEN });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    for (const key of ["info", "hid", "streamer", "atx"]) {
      assert.ok(key in data, `state should contain '${key}'`);
    }
  });

  test("GET /snapshot returns JPEG binary (correct magic bytes)", async () => {
    const { status, data } = await req(bridgePort, "/snapshot", { token: TOKEN });
    assert.equal(status, 200);
    assert.equal(data[0], 0xff, "first byte should be 0xFF (JPEG SOI marker)");
    assert.equal(data[1], 0xd8, "second byte should be 0xD8 (JPEG SOI marker)");
  });

  test("POST /ocr returns recognized text wrapped in JSON", async () => {
    const { status, data } = await req(bridgePort, "/ocr", {
      method: "POST",
      token:  TOKEN,
      body:   { langs: ["eng"] },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.ok(typeof data.text === "string");
    assert.ok(Array.isArray(data.langs));
  });

  test("POST /type sends text to target machine", async () => {
    const { status, data } = await req(bridgePort, "/type", {
      method: "POST",
      token:  TOKEN,
      body:   { text: "hello world" },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /type preserves command newlines, indentation, and whitespace-only input", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      for (const text of ["  echo hello\n", "\tprint('π')\n\n", " \n\t"]) {
        const { status } = await req(port, "/type", { method: "POST", token: TOKEN, body: { text } });
        assert.equal(status, 200);
        const sent = calls.at(-1);
        assert.equal(sent.route, "/api/hid/print");
        assert.equal(sent.body, text);
        assert.equal(sent.query.limit, String(text.length));
      }
    });
  });

  test("POST /type validates the original string length and rejects empty or non-string input", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      for (const text of ["", null, 123, " " + "a".repeat(500)]) {
        const { status } = await req(port, "/type", { method: "POST", token: TOKEN, body: { text } });
        assert.equal(status, 400);
      }
      assert.equal(calls.length, 0, "invalid input must not reach the hardware API");
    });
  });

  test("POST routes reject non-object JSON bodies with 400", async () => {
    for (const body of [[], "invalid", 5, true]) {
      const { status, data } = await req(bridgePort, "/type", { method: "POST", token: TOKEN, body });
      assert.equal(status, 400);
      assert.equal(data.error, "JSON body must be an object");
    }
  });

  test("POST /shortcut sends key combination", async () => {
    const { status, data } = await req(bridgePort, "/shortcut", {
      method: "POST",
      token:  TOKEN,
      body:   { keys: ["CtrlLeft", "AltLeft", "Delete"] },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.deepEqual(data.keys, ["CtrlLeft", "AltLeft", "Delete"]);
  });

  test("POST /shortcut releases keys in reverse order after success", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      const { status } = await req(port, "/shortcut", { method: "POST", token: TOKEN, body: { keys: ["ControlLeft", "KeyC"] } });
      assert.equal(status, 200);
      assert.deepEqual(calls.map(({ query }) => query), [
        { key: "ControlLeft", state: "true", finish: "false" },
        { key: "KeyC", state: "true", finish: "false" },
        { key: "KeyC", state: "false", finish: "false" },
        { key: "ControlLeft", state: "false", finish: "true" },
      ]);
    });
  });

  test("POST /shortcut releases even an uncertain keydown after an upstream error", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      const { status } = await req(port, "/shortcut", { method: "POST", token: TOKEN, body: { keys: ["ControlLeft", "KeyC", "KeyV"] } });
      assert.equal(status, 503);
      assert.deepEqual(calls.map(({ query }) => [query.key, query.state]), [
        ["ControlLeft", "true"], ["KeyC", "true"], ["KeyC", "false"], ["ControlLeft", "false"],
      ]);
    }, { statusFor: ({ query }) => query.key === "KeyC" && query.state === "true" ? 503 : 200 });
  });

  test("POST /shortcut continues releases and resets HID if a release fails", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      const { status } = await req(port, "/shortcut", { method: "POST", token: TOKEN, body: { keys: ["ControlLeft", "KeyC"] } });
      assert.equal(status, 502);
      assert.deepEqual(calls.map(({ route, query }) => [route, query.key, query.state]), [
        ["/api/hid/events/send_key", "ControlLeft", "true"],
        ["/api/hid/events/send_key", "KeyC", "true"],
        ["/api/hid/events/send_key", "KeyC", "false"],
        ["/api/hid/events/send_key", "ControlLeft", "false"],
        ["/api/hid/reset", undefined, undefined],
      ]);
    }, { statusFor: ({ query }) => query.key === "KeyC" && query.state === "false" ? 502 : 200 });
  });

  test("POST /shortcut preserves the original error and reports failure to reset HID", async () => {
    await withRecordedBridge(async ({ port, calls }) => {
      const { status, data } = await req(port, "/shortcut", { method: "POST", token: TOKEN, body: { keys: ["ControlLeft", "KeyC"] } });
      assert.equal(status, 503, "the initial keydown failure must remain the reported error");
      assert.equal(data.details.hid_cleanup_failed, true);
      assert.equal(calls.at(-1).route, "/api/hid/reset");
      assert.ok(calls.some(({ query }) => query.key === "ControlLeft" && query.state === "false"));
    }, { statusFor: ({ route, query }) => {
      if (query.key === "KeyC" && query.state === "true") return 503;
      if (query.key === "KeyC" && query.state === "false") return 502;
      return route === "/api/hid/reset" ? 500 : 200;
    } });
  });

  test("POST /key sends a single key event", async () => {
    const { status, data } = await req(bridgePort, "/key", {
      method: "POST",
      token:  TOKEN,
      body:   { key: "Enter", state: true, finish: true },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /mouse/move sends absolute coordinates", async () => {
    const { status, data } = await req(bridgePort, "/mouse/move", {
      method: "POST",
      token:  TOKEN,
      body:   { to_x: 640, to_y: 480 },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /mouse/relative sends relative delta", async () => {
    const { status, data } = await req(bridgePort, "/mouse/relative", {
      method: "POST",
      token:  TOKEN,
      body:   { delta_x: 10, delta_y: -5 },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /mouse/button sends left-click event", async () => {
    const { status, data } = await req(bridgePort, "/mouse/button", {
      method: "POST",
      token:  TOKEN,
      body:   { button: "left", state: true },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /mouse/wheel sends scroll event", async () => {
    const { status, data } = await req(bridgePort, "/mouse/wheel", {
      method: "POST",
      token:  TOKEN,
      body:   { delta_x: 0, delta_y: 3 },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /hid/reset resets HID state", async () => {
    const { status, data } = await req(bridgePort, "/hid/reset", {
      method: "POST",
      token:  TOKEN,
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /hid/connected sets HID connected=true", async () => {
    const { status, data } = await req(bridgePort, "/hid/connected", {
      method: "POST",
      token:  TOKEN,
      body:   { connected: true },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.connected, true);
  });

  test("GET /msd returns virtual media state", async () => {
    const { status, data } = await req(bridgePort, "/msd", { token: TOKEN });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  test("POST /msd/write_remote forwards the remote image URL", async () => {
    const { status, data } = await req(bridgePort, "/msd/write_remote", {
      method: "POST",
      token: TOKEN,
      body: { url: "https://example.invalid/ubuntu.iso", image: "ubuntu.iso" },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.image, "ubuntu.iso");
  });

  test("POST /msd/params updates virtual media parameters", async () => {
    const { status, data } = await req(bridgePort, "/msd/params", {
      method: "POST",
      token: TOKEN,
      body: { image: "ubuntu.iso", cdrom: true, rw: false },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.image, "ubuntu.iso");
    assert.equal(data.cdrom, true);
    assert.equal(data.rw, false);
  });

  test("POST /msd/connected toggles virtual media connectivity", async () => {
    const { status, data } = await req(bridgePort, "/msd/connected", {
      method: "POST",
      token: TOKEN,
      body: { connected: true },
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.connected, true);
  });

  test("GET /nonexistent-route returns 404", async () => {
    const { status, data } = await req(bridgePort, "/does-not-exist", { token: TOKEN });
    assert.equal(status, 404);
    assert.equal(data.ok, false);
  });

  // ── power control ──────────────────────────────────────────────────────────

  test("POST /power returns 403 when allowPower=false (default)", async () => {
    const { status, data } = await req(bridgePort, "/power", {
      method: "POST",
      token:  TOKEN,
      body:   { action: "reset_hard" },
    });
    assert.equal(status, 403);
    assert.equal(data.ok, false);
  });

  test("POST /power returns 200 when allowPower=true", async () => {
    const powerBridge = createServer(buildCfg(mockPort, { allowPower: true }));
    const powerPort   = await listen(powerBridge);
    try {
      const { status, data } = await req(powerPort, "/power", {
        method: "POST",
        token:  TOKEN,
        body:   { action: "reset_hard" },
      });
      assert.equal(status, 200);
      assert.equal(data.ok, true);
    } finally {
      await closeServer(powerBridge);
    }
  });

  // ── rate limiting ──────────────────────────────────────────────────────────

  test("rate limiter returns 429 with Retry-After after maxRpm requests", async () => {
    const rlBridge = createServer(buildCfg(mockPort, { maxRpm: 3 }));
    const rlPort   = await listen(rlBridge);
    try {
      // Exhaust the 3-request budget.
      for (let i = 0; i < 3; i++) {
        const { status } = await req(rlPort, "/", { token: TOKEN });
        assert.equal(status, 200, `request ${i + 1} should succeed`);
      }
      // 4th request must be rejected.
      const { status, data, headers } = await req(rlPort, "/", { token: TOKEN });
      assert.equal(status, 429);
      assert.equal(data.ok, false);
      assert.ok(headers.get("retry-after"), "Retry-After header must be present on 429");
    } finally {
      await closeServer(rlBridge);
    }
  });

  test("rate-limit response headers are present on allowed authenticated requests", async () => {
    const { status, headers } = await req(bridgePort, "/", { token: TOKEN });
    assert.equal(status, 200);
    assert.ok(headers.get("x-ratelimit-limit"),     "X-RateLimit-Limit header missing");
    assert.ok(headers.get("x-ratelimit-remaining") !== null, "X-RateLimit-Remaining header missing");
  });

  test("maxRpm=0 disables rate limiting while keeping authentication required", async () => {
    await withRecordedBridge(async ({ port }) => {
      const unauthenticated = await req(port, "/");
      assert.equal(unauthenticated.status, 401);
      for (let i = 0; i < 8; i++) {
        const { status, headers } = await req(port, "/", { token: TOKEN });
        assert.equal(status, 200);
        assert.equal(headers.get("retry-after"), null);
        assert.equal(headers.get("x-ratelimit-limit"), null);
      }
    }, { maxRpm: 0 });
  });
});

test("disabled rate limiter accepts requests without retaining token entries", () => {
  const limiter = createRateLimiter({ maxRequests: 0 });
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(limiter.check(`token-${i}`), { allowed: true, remaining: 0, retryAfterSeconds: 0 });
  }
  assert.equal(limiter.size(), 0);
});

test("rate limiter rejects invalid limits and windows", () => {
  for (const maxRequests of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createRateLimiter({ maxRequests }), /maxRequests must be a non-negative integer/);
  }
  for (const windowMs of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(() => createRateLimiter({ windowMs }), /windowMs must be a positive integer/);
  }
});

test("configuration accepts zero rate limit and rejects invalid integer settings", () => {
  const env = { PIKVM_BASE_URL: "http://127.0.0.1", PIKVM_USERNAME: "test", PIKVM_PASSWORD: "testpass", BRIDGE_TOKEN: TOKEN };
  assert.equal(loadConfig({ ...env, BRIDGE_RATE_LIMIT_RPM: "0" }).maxRpm, 0);
  assert.equal(loadConfig(env).maxRpm, 60);
  for (const [name, values] of Object.entries({
    BRIDGE_RATE_LIMIT_RPM: ["-1", "60junk", "0.5", "NaN", "Infinity"],
    BRIDGE_PORT: ["0", "-1", "65536", "8787junk"],
    BRIDGE_MAX_TEXT_CHARS: ["0", "-1", "2.5"],
    PIKVM_REQUEST_TIMEOUT_MS: ["0", "-1", "2147483648"],
  })) {
    for (const value of values) assert.throws(() => loadConfig({ ...env, [name]: value }), new RegExp(name));
  }
});
