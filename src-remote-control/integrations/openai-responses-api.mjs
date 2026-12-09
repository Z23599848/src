/**
 * Connect the OpenAI JS SDK (Responses API) to your Semantic Remote Control (SRC) MCP server.
 *
 * Requirements:
 *   npm install openai
 *
 * Usage:
 *   export OPENAI_API_KEY="sk-..."
 *   node openai-responses-api.mjs
 */

import OpenAI from "openai";

const client = new OpenAI();

const SRC_MCP_URL = process.env.SRC_MCP_URL || "https://src.yourdomain.example/mcp";
const GATEWAY_TOKEN = process.env.GATEWAY_TOKEN || "";

const mcpTool = {
  type: "mcp",
  server_label: "src",
  server_url: SRC_MCP_URL,
  require_approval: "never",
  ...(GATEWAY_TOKEN
    ? { headers: { Authorization: `Bearer ${GATEWAY_TOKEN}` } }
    : {}),
};

const response = await client.responses.create({
  model: "gpt-5",
  instructions:
    "You control a Semantic Remote Control (SRC) hardware KVM node. " +
    "First inspect system state, prefer headless SSH when ssh_ready=true, " +
    "and otherwise use screenshots + keyboard-first HID.",
  tools: [mcpTool],
  input: "Check whether SRC is online and report the target machine state.",
});

console.log(response.output_text);
