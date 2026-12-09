# Semantic Remote Control (SRC) Plugin

Universal Antigravity plugin and cross-chatbot MCP/OpenAPI bridge for controlling your **Semantic Remote Control (SRC)** Raspberry Pi PiKVM hardware appliance (`https://src.yourdomain.example`).

## What's Included

- **`server/src-core.mjs`** — Zero-dependency Node.js 22 SRC client supporting both `direct` mode (`https://src.yourdomain.example`) and local `bridge` mode (`pikvm-agent-bridge`).
- **`server/src-mcp-server.mjs`** — Offline-resilient stdio MCP server (`tools/list` always loads even when the SRC Raspberry Pi is powered off).
- **`server/src-http-gateway.mjs`** — Universal HTTP gateway exposing both **Streamable HTTP MCP (`/mcp`)** and **OpenAPI 3.1.0 REST (`/openapi.json`, `/v1/*`)** with Bearer token protection.
- **`integrations/`** — Ready-to-use configs for OpenAI Custom GPT Actions, OpenAI Responses API (Python & Node.js), Claude Desktop / Cursor / Windsurf, LibreChat, and a portable system prompt.
- **`rules/AGENTS.md` & `skills/src-remote-control/SKILL.md`** — Built-in Antigravity operating rules and workflows.

## Offline Resilience

If your SRC hardware node is currently powered off:
1. Antigravity and other stdio MCP clients still start and register all 11 `src_*` tools cleanly.
2. Calling `src_check_health` returns `online: false` with diagnostic details instead of crashing.
3. Once you power on the Raspberry Pi, every tool works immediately with **no plugin or editor restart required**.

## Security Recommendations

- **Always set `GATEWAY_TOKEN`** before exposing `src-http-gateway.mjs` via Cloudflare Tunnel, ngrok, or a reverse proxy to OpenAI or other cloud chatbots.
- **Lock down shell execution if untrusted prompts will use the bot:**
  - `SRC_ALLOW_BRIDGE_EXEC=false` disables `src_exec_bridge_command`.
  - `SRC_ALLOW_TARGET_EXEC=false` disables `src_exec_target_command` (leaving HDMI vision + USB HID only).
- **Put authentication in front of `https://src.yourdomain.example/mcp`** (`SRC_API_TOKEN` + Cloudflare Access or token header check) before sharing the endpoint externally.

## Quick Test

```powershell
node --test "./src-remote-control\server\test-src-plugin.mjs"
```
