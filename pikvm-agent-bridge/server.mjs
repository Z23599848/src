import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { logger } from "./logger.mjs";
import { createRateLimiter } from "./rate-limiter.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OPENAPI_PATH = path.join(__dirname, "openapi.json");
const _pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
const BRIDGE_VERSION = _pkg.version;
const TRUE = new Set(["1", "true", "yes", "on"]);
const FALSE = new Set(["0", "false", "no", "off"]);

class HttpError extends Error {
  constructor(message, status = 400, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const boolish = (value, fallback = false) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return fallback;
  const v = value.trim().toLowerCase();
  if (TRUE.has(v)) return true;
  if (FALSE.has(v)) return false;
  return fallback;
};

const optionalBool = (value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (TRUE.has(v)) return true;
    if (FALSE.has(v)) return false;
  }
  throw new HttpError("Expected a boolean field");
};

const configInteger = (value, name, fallback, min, max = Number.MAX_SAFE_INTEGER) => {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const raw = String(value).trim();
  const n = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new HttpError(`${name} must be an integer between ${min} and ${max}`, 500);
  }
  return n;
};

const stringy = (value, name, max = 256) => {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(`${name} must be a non-empty string`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(`${name} must be <= ${max} characters`);
  return trimmed;
};

const textArg = (value, max) => {
  if (typeof value !== "string" || value.length === 0) throw new HttpError("text must be a non-empty string");
  if (value.length > max) throw new HttpError(`text must be <= ${max} characters`);
  return value;
};

const integer = (value, name, min = undefined, max = undefined) => {
  if (!Number.isInteger(value)) throw new HttpError(`${name} must be an integer`);
  if (min !== undefined && value < min) throw new HttpError(`${name} must be >= ${min}`);
  if (max !== undefined && value > max) throw new HttpError(`${name} must be <= ${max}`);
  return value;
};

const optionalInt = (value, name, min = undefined, max = undefined) =>
  value === undefined || value === null ? undefined : integer(value, name, min, max);

function json(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload, null, 2));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJson(req, limit = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new HttpError(`Request body exceeds ${limit} bytes`, 413);
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new HttpError("JSON body must be an object");
    }
    return value;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(`Invalid JSON body: ${error.message}`);
  }
}

const isPrivateV4 = (host) => {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  const p = host.split(".").map((n) => Number.parseInt(n, 10));
  if (p.some((n) => n < 0 || n > 255)) return false;
  return (
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
  );
};

const isPrivateHost = (host) => {
  const h = host.trim().toLowerCase();
  return (
    h === "localhost" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".lan") ||
    h.endsWith(".internal") ||
    h.endsWith(".home.arpa") ||
    h.endsWith(".ts.net") ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    isPrivateV4(h)
  );
};

export function loadConfig(env = process.env) {
  let baseUrl;
  try {
    baseUrl = new URL(env.PIKVM_BASE_URL || "");
  } catch {
    throw new HttpError("PIKVM_BASE_URL is required and must be a valid URL", 500);
  }
  if (!["http:", "https:"].includes(baseUrl.protocol)) throw new HttpError("PIKVM_BASE_URL must use http or https", 500);
  if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/";

  const cfg = {
    baseUrl,
    username: env.PIKVM_USERNAME?.trim(),
    password: env.PIKVM_PASSWORD?.trim(),
    totpSecret: env.PIKVM_TOTP_SECRET?.trim() || "",
    insecureTls: boolish(env.PIKVM_INSECURE_TLS, false),
    allowPublicHost: boolish(env.PIKVM_ALLOW_PUBLIC_HOST, false),
    allowPower: boolish(env.PIKVM_ALLOW_POWER, false),
    host: env.BRIDGE_HOST?.trim() || "127.0.0.1",
    port: configInteger(env.BRIDGE_PORT, "BRIDGE_PORT", 8787, 1, 65535),
    token: env.BRIDGE_TOKEN?.trim() || randomBytes(24).toString("hex"),
    tokenGenerated: !env.BRIDGE_TOKEN?.trim(),
    maxTextChars: configInteger(env.BRIDGE_MAX_TEXT_CHARS, "BRIDGE_MAX_TEXT_CHARS", 500, 1),
    timeoutMs: configInteger(env.PIKVM_REQUEST_TIMEOUT_MS, "PIKVM_REQUEST_TIMEOUT_MS", 15000, 1, 2147483647),
    maxRpm: configInteger(env.BRIDGE_RATE_LIMIT_RPM, "BRIDGE_RATE_LIMIT_RPM", 60, 0),
  };

  if (!cfg.username) throw new HttpError("PIKVM_USERNAME is required", 500);
  if (!cfg.password) throw new HttpError("PIKVM_PASSWORD is required", 500);
  if (!cfg.allowPublicHost && !isPrivateHost(cfg.baseUrl.hostname)) {
    throw new HttpError(
      `Refusing public PiKVM host '${cfg.baseUrl.hostname}'. Use VPN/private access first or set PIKVM_ALLOW_PUBLIC_HOST=true to override.`,
      500,
    );
  }
  return cfg;
}

function decodeBase32(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const ch of clean) {
    const index = alphabet.indexOf(ch);
    if (index < 0) throw new HttpError("PIKVM_TOTP_SECRET is not valid base32", 500);
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totp(secret, epoch = Math.floor(Date.now() / 1000)) {
  const counter = Math.floor(epoch / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", decodeBase32(secret)).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

const upstreamPassword = (cfg) => (cfg.totpSecret ? `${cfg.password}${totp(cfg.totpSecret)}` : cfg.password);

function upstreamUrl(cfg, route, query = {}) {
  const url = new URL(cfg.baseUrl.toString());
  const base = cfg.baseUrl.pathname.replace(/\/+$/, "");
  const child = route.replace(/^\/+/, "");
  url.pathname = `${base}/${child}`.replace(/\/{2,}/g, "/");
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return url;
}

const shouldRetryPiKvmError = (method, error, attempt, maxAttempts) => {
  if (method !== "GET" || attempt >= maxAttempts) return false;
  if (!(error instanceof HttpError)) return false;
  const upstreamStatus = Number(error.details?.status ?? error.status);
  return upstreamStatus >= 500 || upstreamStatus === 0 || upstreamStatus === 502;
};

async function requestPiKvm(cfg, method, route, { query, body, headers } = {}) {
  const url = upstreamUrl(cfg, route, query);
  const transport = url.protocol === "https:" ? https : http;
  const raw = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.isBuffer(body) ? body : undefined;
  const requestHeaders = {
    "X-KVMD-User": cfg.username,
    "X-KVMD-Passwd": upstreamPassword(cfg),
    "User-Agent": "pikvm-agent-bridge/1.0",
    ...headers,
  };
  if (raw && !requestHeaders["Content-Length"]) requestHeaders["Content-Length"] = raw.length;

  const maxAttempts = method === "GET" ? 3 : 1;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await new Promise((resolve, reject) => {
        const req = transport.request(
          {
            protocol: url.protocol,
            hostname: url.hostname,
            port: url.port || (url.protocol === "https:" ? 443 : 80),
            path: `${url.pathname}${url.search}`,
            method,
            headers: requestHeaders,
            rejectUnauthorized: !cfg.insecureTls,
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
              const payload = Buffer.concat(chunks);
              const status = res.statusCode || 500;
              if (status >= 400) {
                reject(new HttpError("PiKVM request failed", status < 500 ? 502 : status, { route, status, body: payload.toString("utf8") }));
                return;
              }
              resolve({ status, headers: res.headers, body: payload, type: String(res.headers["content-type"] || "") });
            });
          },
        );
        req.setTimeout(cfg.timeoutMs, () => req.destroy(new HttpError("PiKVM request timed out", 504, { route })));
        req.on("error", (error) => reject(error instanceof HttpError ? error : new HttpError(error.message, 502, { route })));
        if (raw) req.write(raw);
        req.end();
      });
    } catch (error) {
      lastError = error instanceof HttpError ? error : new HttpError(error.message, 502, { route });
      if (!shouldRetryPiKvmError(method, lastError, attempt, maxAttempts)) {
        throw lastError;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }

  throw lastError ?? new HttpError("PiKVM request failed", 502, { route });
}

async function jsonPiKvm(cfg, method, route, options = {}) {
  const response = await requestPiKvm(cfg, method, route, options);
  try {
    return JSON.parse(response.body.toString("utf8"));
  } catch (error) {
    throw new HttpError(`PiKVM returned invalid JSON: ${error.message}`, 502, { route });
  }
}

function bridgeAuthOk(req, res, cfg) {
  if (req.url === "/health" || req.url === "/openapi.json") return true;
  const auth = String(req.headers.authorization || "");
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : String(req.headers["x-bridge-token"] || "").trim();
  const a = Buffer.from(token);
  const b = Buffer.from(cfg.token);
  if (!token || a.length !== b.length || !timingSafeEqual(a, b)) {
    logger.warn(
      { method: req.method, url: req.url, ip: req.socket?.remoteAddress ?? "unknown" },
      "auth_failure: missing or invalid bearer token"
    );
    json(res, 401, { ok: false, error: "Missing or invalid bearer token" });
    return false;
  }
  return true;
}

const keysArg = (value) =>
  Array.isArray(value)
    ? value.map((item) => stringy(item, "keys[]", 64))
    : stringy(value, "keys", 256).split(",").map((item) => stringy(item, "keys", 64));

export function createServer(cfg = loadConfig()) {
  // One rate-limiter instance per server — shared across all requests.
  // Keyed by HMAC of the bearer token so raw credentials are never stored in memory.
  const limiter = createRateLimiter({
    maxRequests: cfg.maxRpm,
    windowMs: 60_000,
    secret: cfg.token, // use the bridge token as the HMAC key for the rate-limit store
  });

  return http.createServer(async (req, res) => {
    const startMs = Date.now();
    // Per-request child logger — every log line from this request carries method + url.
    const reqLog = logger.child({
      method: req.method,
      url: req.url,
      ip: req.socket?.remoteAddress ?? "unknown",
    });

    // Patch res.writeHead so we can capture the final status code for the audit line.
    let statusCode = 200;
    const _origWriteHead = res.writeHead.bind(res);
    res.writeHead = (code, ...rest) => { statusCode = code; return _origWriteHead(code, ...rest); };

    res.on("finish", () => {
      const durationMs = Date.now() - startMs;
      const level = statusCode >= 500 ? "error" : statusCode >= 400 ? "warn" : "info";
      reqLog[level]({ status: statusCode, durationMs }, "request");
    });

    try {
      if (!req.url) throw new HttpError("Missing request URL");
      if (!bridgeAuthOk(req, res, cfg)) return;

      // Rate-limit check (skip for unauthenticated endpoints — health/openapi bypass auth entirely).
      // Extract the token the same way bridgeAuthOk does so we can key the limiter.
      const _auth = String(req.headers.authorization || "");
      const _token = _auth.startsWith("Bearer ") ? _auth.slice(7).trim() : String(req.headers["x-bridge-token"] || "").trim();
      if (_token && cfg.maxRpm !== 0) {
        const rl = limiter.check(_token);
        res.setHeader("X-RateLimit-Limit", cfg.maxRpm);
        res.setHeader("X-RateLimit-Remaining", rl.remaining);
        if (!rl.allowed) {
          res.setHeader("Retry-After", rl.retryAfterSeconds);
          reqLog.warn({ retryAfterSeconds: rl.retryAfterSeconds }, "rate_limit_exceeded");
          json(res, 429, { ok: false, error: `Rate limit exceeded. Retry after ${rl.retryAfterSeconds}s.` });
          return;
        }
      }

      const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);

      if (url.pathname === "/") {
        json(res, 200, {
          ok: true,
          service: "pikvm-agent-bridge",
          routes: [
            "/health",
            "/openapi.json",
            "/state",
            "/snapshot",
            "/ocr",
            "/type",
            "/shortcut",
            "/key",
            "/mouse/button",
            "/mouse/move",
            "/mouse/relative",
            "/mouse/wheel",
            "/hid/reset",
            "/hid/connected",
            "/power",
            "/msd",
            "/msd/write_remote",
            "/msd/params",
            "/msd/connected",
            "/msd/remove",
            "/msd/reset",
          ],
        });
        return;
      }

      if (url.pathname === "/openapi.json") {
        const body = fs.readFileSync(OPENAPI_PATH);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store" });
        res.end(body);
        return;
      }

      if (url.pathname === "/health" && req.method === "GET") {
        const auth = await requestPiKvm(cfg, "GET", "/api/auth/check");
        json(res, 200, {
          ok: true,
          bridge: { host: cfg.host, port: cfg.port, token_generated: cfg.tokenGenerated, allow_power: cfg.allowPower, allow_public_host: cfg.allowPublicHost },
          upstream: { base_url: cfg.baseUrl.toString(), authenticated: auth.status === 200 },
        });
        return;
      }

      if (url.pathname === "/state" && req.method === "GET") {
        const [info, hid, streamer, atx] = await Promise.all([
          jsonPiKvm(cfg, "GET", "/api/info", { query: { fields: "auth,hw,meta,system" } }),
          jsonPiKvm(cfg, "GET", "/api/hid"),
          jsonPiKvm(cfg, "GET", "/api/streamer"),
          jsonPiKvm(cfg, "GET", "/api/atx"),
        ]);
        json(res, 200, { ok: true, info: info.result ?? {}, hid: hid.result ?? {}, streamer: streamer.result ?? {}, atx: atx.result ?? {} });
        return;
      }

      if (url.pathname === "/snapshot" && req.method === "GET") {
        const response = await requestPiKvm(cfg, "GET", "/api/streamer/snapshot", {
          query: {
            preview: url.searchParams.get("preview") ?? "true",
            allow_offline: url.searchParams.get("allow_offline") ?? "true",
            preview_quality: url.searchParams.get("preview_quality") ?? "70",
            preview_max_width: url.searchParams.get("preview_max_width") ?? "1440",
            preview_max_height: url.searchParams.get("preview_max_height") ?? "900",
          },
        });
        res.writeHead(200, { "Content-Type": response.type || "image/jpeg", "Content-Length": response.body.length, "Cache-Control": "no-store" });
        res.end(response.body);
        return;
      }

      if (url.pathname === "/ocr" && req.method === "POST") {
        const body = await readJson(req, 16 * 1024);
        const langs = body.langs ? (Array.isArray(body.langs) ? body.langs : [body.langs]) : ["eng"];
        const response = await requestPiKvm(cfg, "GET", "/api/streamer/snapshot", {
          query: {
            ocr: true,
            allow_offline: body.allow_offline ?? true,
            ocr_langs: langs.map((item) => stringy(item, "langs[]", 16)),
            ocr_left: optionalInt(body.left, "left", 0),
            ocr_top: optionalInt(body.top, "top", 0),
            ocr_right: optionalInt(body.right, "right", 0),
            ocr_bottom: optionalInt(body.bottom, "bottom", 0),
          },
        });
        json(res, 200, { ok: true, text: response.body.toString("utf8"), langs });
        return;
      }

      if (url.pathname === "/type" && req.method === "POST") {
        const body = await readJson(req, cfg.maxTextChars * 4 + 8192);
        const text = textArg(body.text, cfg.maxTextChars);
        const delay = body.delay === undefined ? undefined : Number(body.delay);
        if (delay !== undefined && (!Number.isFinite(delay) || delay < 0 || delay > 5)) throw new HttpError("delay must be between 0 and 5 seconds");
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/print", {
          query: {
            keymap: body.keymap ? stringy(body.keymap, "keymap", 32) : undefined,
            slow: optionalBool(body.slow),
            delay,
            limit: body.limit === undefined ? text.length : integer(body.limit, "limit", 1, cfg.maxTextChars),
          },
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: text,
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/shortcut" && req.method === "POST") {
        const body = await readJson(req, 16 * 1024);
        const keys = keysArg(body.keys);
        
        const attemptedKeys = [];
        let pressError;
        let releaseError;
        try {
          for (const key of keys) {
            // A timed-out request may already have reached the device.
            attemptedKeys.push(key);
            await jsonPiKvm(cfg, "POST", "/api/hid/events/send_key", { query: { key, state: true, finish: false } });
          }
        } catch (error) {
          pressError = error;
        } finally {
          for (let i = attemptedKeys.length - 1; i >= 0; i--) {
            try {
              await jsonPiKvm(cfg, "POST", "/api/hid/events/send_key", { query: { key: attemptedKeys[i], state: false, finish: i === 0 } });
            } catch (error) {
              releaseError ??= error;
            }
          }
          if (releaseError) {
            try {
              await jsonPiKvm(cfg, "POST", "/api/hid/reset");
            } catch {
              const originalError = pressError || releaseError;
              originalError.details = { ...originalError.details, hid_cleanup_failed: true };
            }
          }
        }
        if (pressError || releaseError) throw pressError || releaseError;
        json(res, 200, { ok: true, keys, result: { message: "Shortcut emulated successfully" } });
        return;
      }

      if (url.pathname === "/key" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/events/send_key", {
          query: {
            key: stringy(body.key, "key", 64),
            state: optionalBool(body.state),
            finish: body.finish === undefined ? true : optionalBool(body.finish),
          },
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/mouse/button" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/events/send_mouse_button", {
          query: { button: stringy(body.button, "button", 16), state: optionalBool(body.state) },
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/mouse/move" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/events/send_mouse_move", {
          query: { to_x: integer(body.to_x, "to_x"), to_y: integer(body.to_y, "to_y") },
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/mouse/relative" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/events/send_mouse_relative", {
          query: { delta_x: integer(body.delta_x, "delta_x"), delta_y: integer(body.delta_y, "delta_y") },
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/mouse/wheel" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/events/send_mouse_wheel", {
          query: { delta_x: integer(body.delta_x, "delta_x"), delta_y: integer(body.delta_y, "delta_y") },
        });
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/hid/reset" && req.method === "POST") {
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/reset");
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/hid/connected" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const connected = optionalBool(body.connected);
        if (connected === undefined) throw new HttpError("connected is required");
        const response = await jsonPiKvm(cfg, "POST", "/api/hid/set_connected", { query: { connected } });
        json(res, 200, { ok: true, connected, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/msd" && req.method === "GET") {
        const response = await jsonPiKvm(cfg, "GET", "/api/msd");
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/msd/write_remote" && req.method === "POST") {
        const body = await readJson(req, 16 * 1024);
        const remoteUrl = stringy(body.url, "url", 2048);
        const image = body.image === undefined ? undefined : stringy(body.image, "image", 256);
        const timeout = body.timeout === undefined ? undefined : integer(body.timeout, "timeout", 0, 86_400);
        const response = await jsonPiKvm(cfg, "POST", "/api/msd/write_remote", {
          query: { url: remoteUrl, image, timeout },
        });
        json(res, 200, { ok: true, result: response.result ?? {}, url: remoteUrl, ...(image ? { image } : {}) });
        return;
      }

      if (url.pathname === "/msd/params" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const image = body.image === undefined ? undefined : stringy(body.image, "image", 256);
        const cdrom = optionalBool(body.cdrom);
        const rw = optionalBool(body.rw);
        if (image === undefined && cdrom === undefined && rw === undefined) {
          throw new HttpError("At least one of image, cdrom, or rw must be provided");
        }
        const response = await jsonPiKvm(cfg, "POST", "/api/msd/set_params", {
          query: { image, cdrom, rw },
        });
        json(res, 200, { ok: true, result: response.result ?? {}, ...(image ? { image } : {}), ...(cdrom !== undefined ? { cdrom } : {}), ...(rw !== undefined ? { rw } : {}) });
        return;
      }

      if (url.pathname === "/msd/connected" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const connected = optionalBool(body.connected);
        if (connected === undefined) throw new HttpError("connected is required");
        const response = await jsonPiKvm(cfg, "POST", "/api/msd/set_connected", {
          query: { connected },
        });
        json(res, 200, { ok: true, connected, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/msd/remove" && req.method === "POST") {
        const body = await readJson(req, 8 * 1024);
        const image = stringy(body.image, "image", 256);
        const response = await jsonPiKvm(cfg, "POST", "/api/msd/remove", {
          query: { image },
        });
        json(res, 200, { ok: true, image, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/msd/reset" && req.method === "POST") {
        const response = await jsonPiKvm(cfg, "POST", "/api/msd/reset");
        json(res, 200, { ok: true, result: response.result ?? {} });
        return;
      }

      if (url.pathname === "/power" && req.method === "POST") {
        if (!cfg.allowPower) throw new HttpError("Power control is disabled. Set PIKVM_ALLOW_POWER=true to enable it.", 403);
        const body = await readJson(req, 8 * 1024);
        const action = stringy(body.action, "action", 16);
        if (!new Set(["on", "off", "off_hard", "reset_hard"]).has(action)) {
          throw new HttpError("action must be one of: on, off, off_hard, reset_hard");
        }
        const response = await jsonPiKvm(cfg, "POST", "/api/atx/power", { query: { action, wait: optionalBool(body.wait) } });
        json(res, 200, { ok: true, action, result: response.result ?? {} });
        return;
      }

      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Cache-Control": "no-store" });
        res.end();
        return;
      }

      json(res, 404, { ok: false, error: "Route not found" });
    } catch (error) {
      json(res, error.status || 500, { ok: false, error: error.message, ...(error.details ? { details: error.details } : {}) });
    }
  });
}

function start() {
  const cfg = loadConfig();
  const server = createServer(cfg);
  server.listen(cfg.port, cfg.host, () => {
    logger.info(
      {
        version: BRIDGE_VERSION,
        host: cfg.host,
        port: cfg.port,
        upstream: cfg.baseUrl.toString(),
        allowPower: cfg.allowPower,
        tokenGenerated: cfg.tokenGenerated,
      },
      `pikvm-agent-bridge v${BRIDGE_VERSION} listening on http://${cfg.host}:${cfg.port}`
    );
    if (cfg.tokenGenerated) {
      logger.warn(
        {},
        "BRIDGE_TOKEN was not set — ephemeral token generated. Set BRIDGE_TOKEN in .env for a persistent token."
      );
    }
    if (cfg.insecureTls) logger.warn({}, "PIKVM_INSECURE_TLS=true — upstream TLS certificate verification is DISABLED.");
    if (cfg.allowPublicHost) logger.warn({}, "PIKVM_ALLOW_PUBLIC_HOST=true — PiKVM is reachable via a public IP address.");
    if (!cfg.allowPower) logger.info({}, "Power control is disabled. Set PIKVM_ALLOW_POWER=true to enable ATX actions.");
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) start();
