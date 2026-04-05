import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bridge, BridgeError } from "./bridge-client.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const _pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));

const SERVER_NAME = _pkg.name;          // "open-operator-pikvm-mcp"
const SERVER_VERSION = _pkg.version;    // read from package.json — bump there to update everywhere
// MCP specification version: https://spec.modelcontextprotocol.io/specification/
// This must match the version string defined by the MCP spec release being targeted.
const PROTOCOL_VERSION = "2024-11-05";

let initialized = false;
let inputBuffer = "";
let queue = Promise.resolve();

const tools = [
  {
    name: "pikvm_get_state",
    title: "Get PiKVM State",
    description: "Fetch combined PiKVM state including system, HID, streamer, and ATX information.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pikvm_capture_snapshot",
    title: "Capture Snapshot",
    description: "Capture a JPEG snapshot from PiKVM. Use this before visual decisions.",
    inputSchema: {
      type: "object",
      properties: {
        preview_quality: { type: "integer", minimum: 1, maximum: 100 },
        preview_max_width: { type: "integer", minimum: 1 },
        preview_max_height: { type: "integer", minimum: 1 },
        allow_offline: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_ocr_screen",
    title: "OCR Screen",
    description: "Run OCR on the whole screen or a rectangular region.",
    inputSchema: {
      type: "object",
      properties: {
        langs: {
          oneOf: [
            { type: "string" },
            { type: "array", items: { type: "string" } },
          ],
        },
        left: { type: "integer", minimum: 0 },
        top: { type: "integer", minimum: 0 },
        right: { type: "integer", minimum: 0 },
        bottom: { type: "integer", minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_type_text",
    title: "Type Text",
    description: "Type text on the target machine using PiKVM HID emulation.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", minLength: 1, maxLength: 500 },
        keymap: { type: "string" },
        slow: { type: "boolean" },
        delay: { type: "number", minimum: 0, maximum: 5 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_send_shortcut",
    title: "Send Shortcut",
    description: "Send a keyboard shortcut such as Ctrl+Alt+Del.",
    inputSchema: {
      type: "object",
      required: ["keys"],
      properties: {
        keys: {
          oneOf: [
            { type: "string" },
            { type: "array", items: { type: "string" }, minItems: 1 },
          ],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_send_key",
    title: "Send Key",
    description: "Send a single key event.",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: { type: "string" },
        state: { type: "boolean" },
        finish: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_mouse_move",
    title: "Move Mouse",
    description: "Move the mouse to absolute coordinates.",
    inputSchema: {
      type: "object",
      required: ["to_x", "to_y"],
      properties: {
        to_x: { type: "integer" },
        to_y: { type: "integer" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_mouse_relative",
    title: "Move Mouse Relative",
    description: "Move the mouse by a relative offset.",
    inputSchema: {
      type: "object",
      required: ["delta_x", "delta_y"],
      properties: {
        delta_x: { type: "integer" },
        delta_y: { type: "integer" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_mouse_click",
    title: "Click Mouse Button",
    description: "Click a mouse button. Use for left, right, or middle click.",
    inputSchema: {
      type: "object",
      required: ["button"],
      properties: {
        button: { type: "string", enum: ["left", "right", "middle"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_mouse_wheel",
    title: "Scroll Mouse Wheel",
    description: "Send a mouse wheel scroll event.",
    inputSchema: {
      type: "object",
      required: ["delta_x", "delta_y"],
      properties: {
        delta_x: { type: "integer" },
        delta_y: { type: "integer" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_hid_reset",
    title: "Reset HID",
    description: "Reset the keyboard and mouse HID state.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "pikvm_set_hid_connected",
    title: "Set HID Connected",
    description: "Connect or disconnect PiKVM HID devices from the target machine.",
    inputSchema: {
      type: "object",
      required: ["connected"],
      properties: {
        connected: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pikvm_power_action",
    title: "Power Action",
    description: "Request an ATX power action. This only works if power control is enabled on the bridge.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["on", "off", "off_hard", "reset_hard"] },
        wait: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
];

function writeMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function writeResult(id, result) {
  writeMessage({ jsonrpc: "2.0", id, result });
}

function writeError(id, code, message, data = undefined) {
  writeMessage({
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  });
}

function asTextResult(text, structuredContent = undefined) {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

function asImageResult(mimeType, data, text, structuredContent = undefined) {
  return {
    content: [
      { type: "text", text },
      { type: "image", mimeType, data: data.toString("base64") },
    ],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

async function callTool(name, args = {}) {
  switch (name) {
    case "pikvm_get_state": {
      const state = await bridge.getState();
      return asTextResult("Fetched PiKVM state.", state);
    }
    case "pikvm_capture_snapshot": {
      const image = await bridge.getSnapshot(args);
      return asImageResult(image.mimeType || "image/jpeg", image.data, "Captured a PiKVM snapshot.", {
        mimeType: image.mimeType || "image/jpeg",
        byteLength: image.data.length,
      });
    }
    case "pikvm_ocr_screen": {
      const result = await bridge.getOcr(args);
      const rawText = result.text || "";

      // Low-confidence heuristic: if the OCR result is very short (< 10 chars)
      // for what was likely a full-screen capture, Tesseract may be struggling
      // with the BIOS font or contrast. Append a standard advisory so the LLM
      // knows to fall back to snapshot-based visual reasoning.
      const isRegionQuery = args.left != null || args.top != null || args.right != null || args.bottom != null;
      const LOW_CONF_THRESHOLD = 10;
      const isLowConfidence = !isRegionQuery && rawText.trim().length < LOW_CONF_THRESHOLD;

      const text = isLowConfidence
        ? `${rawText}\n\n[OCR_LOW_CONFIDENCE: The OCR result is unusually short for a full-screen capture. ` +
          `The screen may use a graphical BIOS theme, an unsupported font, or low contrast. ` +
          `Use pikvm_capture_snapshot to obtain the raw image and describe what you see visually.]`
        : rawText;

      return asTextResult(text, result);
    }
    case "pikvm_type_text": {
      const result = await bridge.typeText(args);
      return asTextResult(`Typed ${String(args.text || "").length} characters on the target machine.`, result);
    }
    case "pikvm_send_shortcut": {
      const result = await bridge.sendShortcut(args);
      return asTextResult(`Sent shortcut ${Array.isArray(args.keys) ? args.keys.join("+") : String(args.keys)}.`, result);
    }
    case "pikvm_send_key": {
      const result = await bridge.sendKey(args);
      return asTextResult(`Sent key '${args.key}'.`, result);
    }
    case "pikvm_mouse_move": {
      const result = await bridge.mouseMove(args);
      return asTextResult(`Moved mouse to (${args.to_x}, ${args.to_y}).`, result);
    }
    case "pikvm_mouse_relative": {
      const result = await bridge.mouseRelative(args);
      return asTextResult(`Moved mouse relatively by (${args.delta_x}, ${args.delta_y}).`, result);
    }
    case "pikvm_mouse_click": {
      const down = await bridge.mouseButton({ button: args.button, state: true });
      const up = await bridge.mouseButton({ button: args.button, state: false });
      return asTextResult(`Clicked mouse button '${args.button}'.`, { down, up });
    }
    case "pikvm_mouse_wheel": {
      const result = await bridge.mouseWheel(args);
      return asTextResult(`Scrolled mouse wheel by (${args.delta_x}, ${args.delta_y}).`, result);
    }
    case "pikvm_hid_reset": {
      const result = await bridge.hidReset();
      return asTextResult("Reset PiKVM HID state.", result);
    }
    case "pikvm_set_hid_connected": {
      const result = await bridge.setHidConnected(args);
      return asTextResult(`Set HID connected to ${args.connected}.`, result);
    }
    case "pikvm_power_action": {
      const result = await bridge.power(args);
      return asTextResult(`Requested power action '${args.action}'.`, result);
    }
    default:
      throw new BridgeError(`Unknown tool '${name}'`, 404);
  }
}

async function handleRequest(message) {
  const { id, method, params = {} } = message;

  if (method === "initialize") {
    initialized = true;
    writeResult(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: {},
      },
      serverInfo: {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      instructions:
        "Use snapshot and OCR before visually sensitive actions. Avoid power actions unless the user explicitly requested them.",
    });
    return;
  }

  if (method === "notifications/initialized") {
    return;
  }

  if (!initialized) {
    writeError(id ?? null, -32002, "Server not initialized");
    return;
  }

  if (method === "ping") {
    writeResult(id, {});
    return;
  }

  if (method === "tools/list") {
    writeResult(id, { tools });
    return;
  }

  if (method === "tools/call") {
    try {
      const result = await callTool(params.name, params.arguments || {});
      writeResult(id, result);
    } catch (error) {
      if (error instanceof BridgeError) {
        writeError(id, -32010, error.message, { status: error.status, details: error.details });
        return;
      }
      writeError(id, -32603, error.message || "Unexpected tool failure");
    }
    return;
  }

  writeError(id, -32601, `Method '${method}' not found`);
}

async function handleLine(line) {
  if (!line.trim()) {
    return;
  }

  let message;
  try {
    message = JSON.parse(line);
  } catch (error) {
    writeError(null, -32700, `Invalid JSON input: ${error.message}`);
    return;
  }

  if (message.jsonrpc !== "2.0") {
    writeError(message.id ?? null, -32600, "Only JSON-RPC 2.0 messages are supported");
    return;
  }

  if (!message.method) {
    writeError(message.id ?? null, -32600, "Request is missing method");
    return;
  }

  await handleRequest(message);
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  inputBuffer += chunk;
  while (true) {
    const newlineIndex = inputBuffer.indexOf("\n");
    if (newlineIndex < 0) {
      break;
    }
    const line = inputBuffer.slice(0, newlineIndex);
    inputBuffer = inputBuffer.slice(newlineIndex + 1);
    queue = queue.then(() => handleLine(line)).catch((error) => {
      writeError(null, -32603, error.message || "Unexpected server failure");
    });
  }
});

process.stdin.on("end", () => process.exit(0));

process.on("uncaughtException", (error) => {
  writeMessage({
    jsonrpc: "2.0",
    method: "notifications/message",
    params: {
      level: "error",
      data: `Unhandled exception: ${error.message}`,
    },
  });
  process.exit(1);
});
