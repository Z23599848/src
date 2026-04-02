# Open Operator PiKVM MCP

This folder gives you a runnable operator-facing adapter for PiKVM.

Important detail: the repository at [OpenHands/open-operator](https://github.com/OpenHands/open-operator) is a collection of ideas, benchmarks, and capability notes. It is not itself a packaged operator runtime. This folder uses that project as the design reference, and turns the PiKVM bridge into something a real operator agent can consume today.

## What this does

- connects to the local PiKVM bridge from `../pikvm-agent-bridge`
- exposes PiKVM actions as MCP tools over stdio
- gives an operator agent a narrower and safer interface than direct PiKVM credentials

## Files

- `mcp-server.mjs`: stdio MCP server
- `bridge-client.mjs`: client for the local PiKVM bridge
- `.env.example`: required environment variables
- `mcp-config.example.json`: example MCP client config
- `operator-playbook.md`: suggested safety instructions for the agent

## Prerequisites

1. Start the PiKVM bridge in `../pikvm-agent-bridge`.
2. Keep the bridge bound to `127.0.0.1`.
3. Set `PIKVM_BRIDGE_TOKEN` to the same bearer token the bridge expects.

## Start the bridge

PowerShell example:

```powershell
$env:PIKVM_BASE_URL = "https://pikvm.your-private-domain-or-ts.net"
$env:PIKVM_USERNAME = "admin"
$env:PIKVM_PASSWORD = "replace-me"
$env:BRIDGE_TOKEN = "replace-with-a-long-random-secret"
node .\pikvm-agent-bridge\server.mjs
```

## Run the MCP server

In another terminal:

```powershell
$env:PIKVM_BRIDGE_BASE_URL = "http://127.0.0.1:8787"
$env:PIKVM_BRIDGE_TOKEN = "replace-with-a-long-random-secret"
node .\open-operator-pikvm-mcp\mcp-server.mjs
```

## Exposed tools

- `pikvm_get_state`
- `pikvm_capture_snapshot`
- `pikvm_ocr_screen`
- `pikvm_type_text`
- `pikvm_send_shortcut`
- `pikvm_send_key`
- `pikvm_mouse_move`
- `pikvm_mouse_relative`
- `pikvm_mouse_click`
- `pikvm_mouse_wheel`
- `pikvm_hid_reset`
- `pikvm_set_hid_connected`
- `pikvm_power_action`

## Hook it into an agent

Use `mcp-config.example.json` as the starting point for any MCP-capable client. The client should launch:

```text
node C:\Users\ali_x\OneDrive\Desktop\cybersec-portfolio-main\open-operator-pikvm-mcp\mcp-server.mjs
```

with these environment variables:

- `PIKVM_BRIDGE_BASE_URL=http://127.0.0.1:8787`
- `PIKVM_BRIDGE_TOKEN=...`

## Security

- Do not give the agent raw PiKVM credentials.
- Do not keep using a public PiKVM URL with `admin/admin`.
- Prefer Tailscale or another private network path to the PiKVM.
- Leave bridge power control disabled unless you explicitly need it.
