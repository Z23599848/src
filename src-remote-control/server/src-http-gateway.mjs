#!/usr/bin/env node
/**
 * src-http-gateway.mjs — Universal HTTP MCP + OpenAPI 3.1.0 REST Gateway for SRC.
 *
 * Exposes the SRC hardware node to external AI chatbots & platforms:
 *   - Streamable HTTP MCP (`/mcp`) for OpenAI ChatGPT Developer Mode Connectors,
 *     OpenAI Responses API (`type: "mcp"`), LibreChat, Cursor, etc.
 *   - REST + OpenAPI 3.1.0 (`/openapi.json`, `/v1/*`) for OpenAI Custom GPT Actions
 *     and any HTTP-tool chatbot.
 */

import http from "node:http";
import crypto from "node:crypto";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  PLUGIN_VERSION,
  PROTOCOL_VERSION,
  TOOL_DEFS,
  callSrcTool,
  takeScreenshotRaw,
  resolveConfig,
} from "./src-core.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function timingSafeBearerMatch(authHeader, expectedToken) {
  if (!expectedToken) return true;
  if (typeof authHeader !== "string") return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = Buffer.from(match[1].trim(), "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function buildOpenApiSpec(serverUrl = "http://127.0.0.1:8790") {
  return {
    openapi: "3.1.0",
    info: {
      title: "Semantic Remote Control (SRC) Gateway API",
      version: PLUGIN_VERSION,
      description:
        "Control an out-of-band Raspberry Pi PiKVM SRC hardware appliance: inspect dual-node status, capture HDMI screenshots, inject USB HID keyboard/mouse events, and run fast USB-Ethernet SSH commands.",
    },
    servers: [{ url: serverUrl.replace(/\/+$/, "") }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Optional gateway bearer token (GATEWAY_TOKEN).",
        },
      },
      schemas: {
        ToolTextResponse: {
          type: "object",
          properties: {
            ok: { type: "boolean" },
            result: {},
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      "/health": {
        get: {
          operationId: "srcCheckHealth",
          security: [],
          summary: "Check whether the gateway and SRC hardware node are online",
          responses: {
            200: { description: "Gateway and SRC health probe result" },
          },
        },
      },
      "/v1/state": {
        get: {
          operationId: "srcGetSystemState",
          summary: "Get dual-node SRC state (bridge health + target USB IP & SSH readiness)",
          responses: {
            200: { description: "System state payload" },
            503: { description: "SRC hardware node is offline" },
          },
        },
      },
      "/v1/diagnostics": {
        get: {
          operationId: "srcGetDiagnostics",
          summary: "Get PiKVM flight recorder diagnostics (voltage, Wi-Fi, ping, DNS, tunnel)",
          responses: {
            200: { description: "Diagnostics payload" },
            503: { description: "SRC hardware node is offline" },
          },
        },
      },
      "/v1/screenshot": {
        get: {
          operationId: "srcTakeScreenshot",
          summary: "Capture a live JPEG screenshot from the target machine HDMI display",
          parameters: [
            {
              name: "format",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["json", "raw"], default: "json" },
              description: "Use 'json' for base64 JSON payload or 'raw' for image/jpeg bytes.",
            },
          ],
          responses: {
            200: {
              description: "Captured screenshot",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      mime_type: { type: "string" },
                      size_bytes: { type: "integer" },
                      base64_jpeg: { type: "string" },
                    },
                  },
                },
                "image/jpeg": {},
              },
            },
            503: { description: "SRC hardware node is offline" },
          },
        },
      },
      "/v1/type": {
        post: {
          operationId: "srcTypeText",
          summary: "Type a UTF-8 text string via hardware USB HID keyboard",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["text"],
                  properties: {
                    text: { type: "string", description: "Exact text to type" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Text typed" } },
        },
      },
      "/v1/key": {
        post: {
          operationId: "srcPressKey",
          summary: "Press a single key or shortcut (e.g. enter, esc, tab, ctrl+alt+t, win+r)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["key"],
                  properties: {
                    key: { type: "string", description: "Key name or hotkey combination" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Key pressed" } },
        },
      },
      "/v1/mouse/click": {
        post: {
          operationId: "srcMouseClick",
          summary: "Click the USB HID mouse at normalized coordinates (0-1000)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    x: { type: "integer", minimum: 0, maximum: 1000, default: 500 },
                    y: { type: "integer", minimum: 0, maximum: 1000, default: 500 },
                    button: { type: "string", enum: ["left", "right", "middle"], default: "left" },
                    double_click: { type: "boolean", default: false },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Mouse clicked" } },
        },
      },
      "/v1/mouse/move": {
        post: {
          operationId: "srcMouseMove",
          summary: "Move the USB HID mouse cursor to normalized coordinates (0-1000)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["x", "y"],
                  properties: {
                    x: { type: "integer", minimum: 0, maximum: 1000 },
                    y: { type: "integer", minimum: 0, maximum: 1000 },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Mouse moved" } },
        },
      },
      "/v1/exec/target": {
        post: {
          operationId: "srcExecTargetCommand",
          summary: "Execute a headless shell command on the target machine via USB-Ethernet SSH",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["command"],
                  properties: {
                    command: { type: "string" },
                    user: { type: "string", default: "root" },
                    timeout_sec: { type: "integer", minimum: 1, maximum: 120, default: 30 },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Command output (stdout, stderr, exit_code)" } },
        },
      },
      "/v1/exec/bridge": {
        post: {
          operationId: "srcExecBridgeCommand",
          summary: "Execute a maintenance shell command on the Raspberry Pi SRC bridge",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["command"],
                  properties: {
                    command: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Bridge command output" } },
        },
      },
      "/v1/pubkey": {
        get: {
          operationId: "srcGetBridgePublicKey",
          summary: "Get the Raspberry Pi SRC bridge SSH public key",
          responses: { 200: { description: "SSH public key details" } },
        },
      },
    },
  };
}

function parseToolResultForRest(toolResult) {
  const firstText = toolResult?.content?.find((c) => c.type === "text")?.text ?? "";
  let parsed = firstText;
  try {
    parsed = JSON.parse(firstText);
  } catch {
    // keep string
  }
  const isOffline = Boolean(
    parsed && typeof parsed === "object" && parsed.online === false
  );
  return {
    status: toolResult?.isError ? (isOffline ? 503 : 400) : 200,
    payload: {
      ok: !toolResult?.isError,
      result: parsed,
    },
  };
}

export function createGatewayServer(options = {}) {
  const host = options.host ?? process.env.GATEWAY_HOST ?? "127.0.0.1";
  const port = Number(options.port ?? process.env.GATEWAY_PORT ?? 8790);
  const gatewayToken = String(
    options.gatewayToken ?? process.env.GATEWAY_TOKEN ?? ""
  ).trim();
  const publicUrl = String(
    options.publicUrl ?? process.env.GATEWAY_PUBLIC_URL ?? ""
  ).trim();
  const srcConfig = options.srcConfig ?? {};

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const pathname = reqUrl.pathname;
      const method = req.method || "GET";

      if (method === "OPTIONS") {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }

      if (pathname === "/health" && method === "GET") {
        const probe = await callSrcTool("src_check_health", {}, srcConfig);
        let srcHealth = {};
        try {
          srcHealth = JSON.parse(probe.content[0]?.text || "{}");
        } catch {
          srcHealth = { raw: probe.content[0]?.text };
        }
        sendJson(res, 200, {
          gateway: "online",
          version: PLUGIN_VERSION,
          auth_required: Boolean(gatewayToken),
          src: srcHealth,
        });
        return;
      }

      if (pathname === "/openapi.json" && method === "GET") {
        const inferredBase =
          publicUrl ||
          (req.headers.host ? `http://${req.headers.host}` : `http://${host}:${port}`);
        sendJson(res, 200, buildOpenApiSpec(inferredBase));
        return;
      }

      // Authenticate /mcp and /v1/* when GATEWAY_TOKEN is configured
      if (pathname === "/mcp" || pathname.startsWith("/v1/")) {
        if (!timingSafeBearerMatch(req.headers.authorization, gatewayToken)) {
          sendJson(res, 401, {
            error: "Unauthorized",
            message: "Missing or invalid Bearer token",
          });
          return;
        }
      }

      // ---- Streamable HTTP MCP Endpoint (/mcp) ----
      if (pathname === "/mcp") {
        if (method === "GET") {
          sendJson(res, 200, {
            name: "src-remote-control",
            version: PLUGIN_VERSION,
            protocolVersion: PROTOCOL_VERSION,
            transport: "streamable-http",
            endpoints: {
              mcp: "/mcp",
              openapi: "/openapi.json",
              health: "/health",
            },
          });
          return;
        }

        if (method === "DELETE") {
          res.writeHead(204, CORS_HEADERS);
          res.end();
          return;
        }

        if (method === "POST") {
          let body;
          try {
            body = await readJsonBody(req);
          } catch (err) {
            sendJson(res, err.statusCode || 400, {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: err.message },
            });
            return;
          }

          const { id, method: rpcMethod, params } = body || {};
          const isNotification =
            id === undefined ||
            (typeof rpcMethod === "string" && rpcMethod.startsWith("notifications/"));

          if (isNotification) {
            res.writeHead(202, CORS_HEADERS);
            res.end();
            return;
          }

          const sessionId =
            req.headers["mcp-session-id"] || crypto.randomUUID();

          if (rpcMethod === "initialize") {
            sendJson(
              res,
              200,
              {
                jsonrpc: "2.0",
                id,
                result: {
                  protocolVersion: PROTOCOL_VERSION,
                  capabilities: { tools: {} },
                  serverInfo: {
                    name: "src-remote-control",
                    version: PLUGIN_VERSION,
                  },
                },
              },
              { "Mcp-Session-Id": String(sessionId) }
            );
            return;
          }

          if (rpcMethod === "ping") {
            sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
            return;
          }

          if (rpcMethod === "tools/list") {
            sendJson(res, 200, {
              jsonrpc: "2.0",
              id,
              result: { tools: TOOL_DEFS },
            });
            return;
          }

          if (rpcMethod === "tools/call") {
            if (!params || typeof params !== "object" || Array.isArray(params)) {
              sendJson(res, 200, {
                jsonrpc: "2.0",
                id,
                error: { code: -32602, message: "tools/call params must be an object" },
              });
              return;
            }
            const { name, arguments: args } = params;
            if (typeof name !== "string" || !TOOL_DEFS.some((t) => t.name === name)) {
              sendJson(res, 200, {
                jsonrpc: "2.0",
                id,
                error: { code: -32601, message: `Unknown tool: ${name}` },
              });
              return;
            }
            const result = await callSrcTool(name, args ?? {}, srcConfig);
            sendJson(res, 200, {
              jsonrpc: "2.0",
              id,
              result: {
                content: result.content,
                isError: Boolean(result.isError),
              },
            });
            return;
          }

          sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${rpcMethod}` },
          });
          return;
        }
      }

      // ---- REST Endpoints (/v1/*) ----
      if (pathname === "/v1/state" && method === "GET") {
        const r = parseToolResultForRest(
          await callSrcTool("src_get_system_state", {}, srcConfig)
        );
        sendJson(res, r.status, r.payload);
        return;
      }

      if (pathname === "/v1/diagnostics" && method === "GET") {
        const r = parseToolResultForRest(
          await callSrcTool("src_get_diagnostics", {}, srcConfig)
        );
        sendJson(res, r.status, r.payload);
        return;
      }

      if (pathname === "/v1/screenshot" && method === "GET") {
        const format = reqUrl.searchParams.get("format") || "json";
        try {
          const shot = await takeScreenshotRaw(srcConfig);
          if (format === "raw") {
            const buf = Buffer.from(shot.base64, "base64");
            res.writeHead(200, {
              ...CORS_HEADERS,
              "Content-Type": shot.mimeType,
              "Content-Length": String(buf.length),
              "Cache-Control": "no-store",
            });
            res.end(buf);
            return;
          }
          sendJson(res, 200, {
            ok: true,
            mime_type: shot.mimeType,
            size_bytes: shot.sizeBytes,
            base64_jpeg: shot.base64,
          });
        } catch (err) {
          sendJson(res, err.isOffline ? 503 : 500, {
            ok: false,
            error: err.offlinePayload || err.message,
          });
        }
        return;
      }

      if (pathname === "/v1/pubkey" && method === "GET") {
        const r = parseToolResultForRest(
          await callSrcTool("src_get_bridge_public_key", {}, srcConfig)
        );
        sendJson(res, r.status, r.payload);
        return;
      }

      if (method === "POST" && pathname.startsWith("/v1/")) {
        const body = await readJsonBody(req);
        const routeToolMap = {
          "/v1/type": "src_type_text",
          "/v1/key": "src_press_key",
          "/v1/mouse/click": "src_mouse_click",
          "/v1/mouse/move": "src_mouse_move",
          "/v1/exec/target": "src_exec_target_command",
          "/v1/exec/bridge": "src_exec_bridge_command",
        };
        const toolName = routeToolMap[pathname];
        if (toolName) {
          const r = parseToolResultForRest(
            await callSrcTool(toolName, body, srcConfig)
          );
          sendJson(res, r.status, r.payload);
          return;
        }
      }

      sendJson(res, 404, { error: "Not Found", path: pathname });
    } catch (err) {
      sendJson(res, err.statusCode || 500, {
        ok: false,
        error: err.message || "Internal Server Error",
      });
    }
  });

  return {
    server,
    start() {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({
            host: addr.address,
            port: addr.port,
            cfg: resolveConfig(srcConfig),
          });
        });
      });
    },
    stop() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const gw = createGatewayServer();
  gw.start()
    .then(({ host, port, cfg }) => {
      console.log(
        `[src-http-gateway] Listening on http://${host}:${port} (upstream: ${cfg.mode === "bridge" ? cfg.bridgeBaseUrl : cfg.mcpUrl})`
      );
      console.log(`[src-http-gateway] Streamable MCP: http://${host}:${port}/mcp`);
      console.log(`[src-http-gateway] OpenAPI spec:   http://${host}:${port}/openapi.json`);
      console.log(`[src-http-gateway] Health check:   http://${host}:${port}/health`);
    })
    .catch((err) => {
      console.error("[src-http-gateway] Fatal error:", err);
      process.exit(1);
    });
}
