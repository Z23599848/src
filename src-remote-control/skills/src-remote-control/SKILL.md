---
name: src-remote-control
description: Control the Semantic Remote Control (SRC) PiKVM hardware appliance from Antigravity or external AI chatbots (OpenAI ChatGPT, Responses API, Claude, Cursor, LibreChat). Supports health checks, HDMI screenshots, USB HID keyboard/mouse, USB-Ethernet SSH execution, and running the universal HTTP MCP + OpenAPI gateway.
---

# Semantic Remote Control (SRC) Skill

This skill teaches you how to operate the user's **Semantic Remote Control (SRC)** Raspberry Pi PiKVM hardware appliance (`https://src.yourdomain.example`) and how to expose it to external AI chatbots such as OpenAI ChatGPT, Claude Desktop, Cursor, Windsurf, Codex CLI, and LibreChat.

---

## 1. Dual-Node Architecture

SRC is an out-of-band hardware KVM bridge:
- **Bridge Node (Raspberry Pi)**: Exposed at `https://src.yourdomain.example` (via Cloudflare Tunnel) with:
  - `/mcp` — Streamable JSON-RPC MCP daemon (`pikvm-mcp-rs` on port 8082, proxied via port 8080)
  - `/api/snapshot` — Live JPEG HDMI frame from uStreamer
  - `/api/status` — Telemetry (CPU load, temperature, RAM, channels)
  - `/api/diag?format=json` — Flight recorder diagnostics (voltage, Wi-Fi, ping, DNS, `cloudflared`)
- **Target Machine**: Connected to the Pi via HDMI (video out) and USB OTG (emulated keyboard/mouse + `usb0` USB-Ethernet gadget on `172.30.30.x`).

---

## 2. Tool Catalog (11 Tools)

| Tool | Purpose |
| :--- | :--- |
| `src_check_health` | Non-throwing probe of `/api/status` and `/mcp` `ping`. Safe to run anytime, even when SRC is powered off. |
| `src_get_diagnostics` | Reads PiKVM flight recorder diagnostics (`/api/diag?format=json`). |
| `src_get_system_state` | Dual-node inspection: HDMI/HID status + target USB IP (`172.30.30.x`), port 22, `ssh_ready`, and `recommended_mode`. |
| `src_take_screenshot` | Captures a live JPEG screenshot from the target HDMI display. |
| `src_type_text` | Types UTF-8 text via hardware USB HID keyboard (`/dev/hidg0`). |
| `src_press_key` | Presses a key or combo via USB HID (e.g. `enter`, `esc`, `tab`, `ctrl+alt+t`, `win+r`, `ctrl+c`, `alt+tab`, `ctrl+alt+del`). |
| `src_mouse_click` | Clicks at normalized `(0..1000, 0..1000)` coordinates (`left`, `right`, `middle`, `double_click`). |
| `src_mouse_move` | Moves absolute cursor to normalized `(0..1000, 0..1000)`. |
| `src_exec_target_command` | Runs a headless shell command on the target machine over USB-Ethernet SSH (`user`, `timeout_sec`). |
| `src_exec_bridge_command` | Runs a maintenance shell command on the Raspberry Pi bridge itself. |
| `src_get_bridge_public_key` | Returns the Pi bridge's SSH public key so it can be added to a target machine's `authorized_keys`. |

---

## 3. Standard Operating Workflows

### A. Check Status & Diagnostics
1. Call `src_check_health`.
   - If `online: false`, report that SRC is currently powered off or unreachable. Do not retry repeatedly; once powered on, subsequent calls succeed automatically with no restart.
2. If `online: true`, call `src_get_system_state`.
   - Check `target.recommended_mode`:
     - `"headless_ssh"` -> Use `src_exec_target_command` (fastest, ~2 ms).
     - `"ssh_auth_needed"` -> Fetch key with `src_get_bridge_public_key` and authorize it or inspect screen.
     - `"hardware_bootstrap_needed"` -> Use `src_take_screenshot`, `src_press_key` (`ctrl+alt+t` or `win+r`), and `src_type_text` to interact or bootstrap SSH.
     - `"target_disconnected"` -> Target USB/HDMI cable is not connected or target is off.

### B. Visual + HID Loop (When SSH Is Unavailable)
1. Call `src_take_screenshot` to observe the screen.
2. Prefer keyboard navigation (`src_press_key`, `src_type_text`).
3. Use `src_mouse_click` (`0..1000` normalized coordinates) only when keyboard navigation cannot reach a UI target.
4. Re-capture `src_take_screenshot` to verify the result.

### C. Switching Between Direct Mode and Local Bridge Mode
By default `mcp_config.json` runs in **direct** mode against `https://src.yourdomain.example`.
To instead use a local `pikvm-agent-bridge` (e.g. `http://127.0.0.1:8787`), set in `mcp_config.json` or env:
- `SRC_MODE="bridge"`
- `PIKVM_BRIDGE_BASE_URL="http://127.0.0.1:8787"`
- `PIKVM_BRIDGE_TOKEN="<your-bridge-token>"`

---

## 4. Connecting OpenAI & Other AI Chatbots

The plugin includes a universal HTTP MCP + OpenAPI 3.1.0 REST gateway and ready-to-use templates in `./src-remote-control\integrations\`:

### Option 1: Start the Universal HTTP Gateway (for OpenAI Custom GPTs, ChatGPT Connectors, etc.)
```powershell
$env:GATEWAY_TOKEN = "choose-a-strong-random-secret"
$env:GATEWAY_PORT = "8790"
node "./src-remote-control/server/src-http-gateway.mjs"
```
Then expose `http://127.0.0.1:8790` over HTTPS (e.g., `cloudflared tunnel --url http://127.0.0.1:8790` or your existing tunnel) and set `GATEWAY_PUBLIC_URL=https://your-tunnel-url` so `/openapi.json` advertises the public URL.

- **OpenAI ChatGPT Custom GPT Actions**: Import `<public-url>/openapi.json` (or `integrations/openai-custom-gpt-openapi.json`), choose Authentication = **API Key -> Bearer** with `GATEWAY_TOKEN`, and paste `integrations/UNIVERSAL_SYSTEM_PROMPT.md` as Instructions.
- **OpenAI ChatGPT Developer Mode MCP / Responses API**: Point the MCP server URL to `<public-url>/mcp` (with `GATEWAY_TOKEN` bearer auth) OR directly to `https://src.yourdomain.example/mcp` (see `integrations/openai-responses-api.py` and `integrations/openai-responses-api.mjs`).
- **Claude Desktop / Cursor / Windsurf / Cline**: Copy `integrations/claude-desktop.json` into the client's MCP config file (works even when SRC is currently powered off).
- **LibreChat**: Copy `integrations/librechat.yaml` into `librechat.yaml`.
