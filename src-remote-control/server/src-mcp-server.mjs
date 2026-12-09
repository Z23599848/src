#!/usr/bin/env node
/**
 * src-mcp-server.mjs — Offline-resilient stdio MCP server for Semantic Remote Control (SRC).
 *
 * Transport: newline-delimited JSON-RPC 2.0 on stdin/stdout (logs to stderr only).
 * Starts cleanly and serves `tools/list` even when the SRC PiKVM appliance is powered off.
 */

import process from "node:process";
import {
  PLUGIN_VERSION,
  PROTOCOL_VERSION,
  TOOL_DEFS,
  callSrcTool,
} from "./src-core.mjs";

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handleRequest(req) {
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const { id, method, params } = req;
  const isNotification =
    id === undefined ||
    (typeof method === "string" && method.startsWith("notifications/"));

  if (isNotification) {
    // MCP notifications must never receive a JSON-RPC response.
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: "src-remote-control",
          version: PLUGIN_VERSION,
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: TOOL_DEFS,
      },
    };
  }

  if (method === "tools/call") {
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "tools/call params must be an object" },
      };
    }

    const { name, arguments: args } = params;
    if (typeof name !== "string" || !TOOL_DEFS.some((t) => t.name === name)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      };
    }

    try {
      const result = await callSrcTool(name, args ?? {});
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: result.content,
          isError: Boolean(result.isError),
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err.message}` }],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;

    let req;
    try {
      req = JSON.parse(line);
    } catch {
      send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      continue;
    }

    handleRequest(req)
      .then((res) => {
        if (res !== null) send(res);
      })
      .catch((err) => {
        if (req && req.id !== undefined) {
          send({
            jsonrpc: "2.0",
            id: req.id,
            error: { code: -32603, message: err.message || "Internal error" },
          });
        }
      });
  }
});

process.stderr.write(
  `src-remote-control MCP stdio server v${PLUGIN_VERSION} ready\n`
);
