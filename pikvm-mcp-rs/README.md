# `pikvm-mcp-rs` — Native Rust Dual-Node MCP Daemon

Lightweight native Rust Streamable HTTP JSON-RPC 2.0 server (`Model Context Protocol 2024-11-05`) running on the Raspberry Pi SRC appliance.

## Capabilities

Exposes **10 dual-node MCP tools** bridging out-of-band hardware control and fast USB-Ethernet (`172.30.30.x`) target execution:

| Tool | Channel | Purpose |
| :--- | :--- | :--- |
| `get_system_state` (`get_target_status`) | Bridge + `usb0` | Reports Pi temperature, `/dev/video0`, `/dev/hidg*`, target USB IP, SSH port 22 & passwordless auth status, and `recommended_mode` |
| `exec_target_command` | USB-Ethernet SSH | Runs headless commands on the target machine over `usb0` (`SRC_ALLOW_TARGET_EXEC`) |
| `exec_bridge_command` | Local Pi `sh` | Runs maintenance commands on the Raspberry Pi bridge (`SRC_ALLOW_BRIDGE_EXEC`) |
| `get_bridge_public_key` | Local SSH key | Returns `/root/.ssh/id_ed25519.pub` or `id_rsa.pub` for target bootstrap |
| `take_screenshot` | uStreamer HTTP | Captures live JPEG frame from `SNAPSHOT_URL` |
| `type_text` | `/dev/hidg0` | Types UTF-8 strings via USB HID keyboard reports |
| `press_key` | `/dev/hidg0` | Sends hotkeys & named keys (`ctrl+alt+t`, `win+r`, `enter`, `esc`, `f1`-`f12`, etc.) |
| `mouse_click` | `/dev/hidg1` | Clicks normalized `(0..1000, 0..1000)` screen coordinates |
| `mouse_move` | `/dev/hidg1` | Moves absolute cursor to normalized `(0..1000, 0..1000)` coordinates |

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `MCP_ADDR` | `127.0.0.1:8082` | Bind address (loopback by default; proxied via `src_server.py` `/mcp`) |
| `MCP_API_TOKEN` | *(empty)* | When set, enforces constant-time `Authorization: Bearer <token>` on `POST /mcp` |
| `SNAPSHOT_URL` | `http://127.0.0.1:8080/api/snapshot` | Upstream JPEG snapshot endpoint |
| `SRC_ALLOW_TARGET_EXEC` | `true` | Set to `false` to disable `exec_target_command` |
| `SRC_ALLOW_BRIDGE_EXEC` | `true` | Set to `false` to disable `exec_bridge_command` |

## Build & Cross-Compile

```sh
# Local unit tests & check
cargo test

# Cross-compile for Raspberry Pi Zero 2 W / 32-bit ARMv7 PiKVM OS
rustup target add armv7-unknown-linux-gnueabihf
cargo build --target armv7-unknown-linux-gnueabihf --release

# Or 64-bit ARM (Raspberry Pi 4 / 5)
rustup target add aarch64-unknown-linux-gnu
cargo build --target aarch64-unknown-linux-gnu --release
```
