# PiKVM MCP server

This stdio MCP server exposes the running [PiKVM agent bridge](../pikvm-agent-bridge/) to an MCP client. It uses the bridge token; PiKVM credentials remain in the bridge.

Use Node.js 22 or later. Configure the MCP client to launch `node` with the absolute path to `mcp-server.mjs` and set:

- `PIKVM_BRIDGE_BASE_URL`: the reachable bridge URL, normally `http://127.0.0.1:8787` for native local use.
- `BRIDGE_TOKEN`: the same random token configured on the bridge. `PIKVM_BRIDGE_TOKEN` is accepted as an alternative.

The process communicates through newline-delimited JSON-RPC on stdin/stdout. Its startup message goes to stderr.

## Keyboard-first / hotkey-first policy

Agents should always prioritize keyboard actuation (`pikvm_send_shortcut`, `pikvm_send_key`, `pikvm_type_text`) over mouse actuation (`pikvm_mouse_move`, `pikvm_mouse_click`, `pikvm_mouse_wheel`):

1. **Shortcuts and hotkeys first (`pikvm_send_shortcut`)**: Use OS and application shortcuts (for example `["ctrl", "c"]`, `["win", "r"]`, `["alt", "tab"]`, `["alt", "f4"]`, `["ctrl", "shift", "esc"]`, or `"ctrl+c"`) to launch tools, switch windows, and trigger commands deterministically.
2. **Keyboard navigation (`pikvm_send_key`)**: Use `Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`, `Home`, `End`, `PageUp`, `PageDown`, and `F1`–`F12` to traverse UI controls, BIOS setup screens, boot menus, and installers without relying on screen coordinates.
3. **Direct text entry (`pikvm_type_text`)**: Once an input or terminal is focused via keyboard, type text directly.
4. **Mouse as last resort (`pikvm_mouse_move`, `pikvm_mouse_click`, `pikvm_mouse_wheel`)**: Use mouse tools only when an interface element cannot be focused or triggered via keyboard shortcuts or keystrokes.

## Mouse units

The MCP tools retain their original argument names. The server translates those names to the bridge contract without changing their units:

| Tool and arguments | Meaning | Bridge request |
|---|---|---|
| `pikvm_mouse_move({x, y})` | Native signed absolute HID coordinates: `-32768` to `32767` on each axis; `(0,0)` is the screen center. These are not screen pixels or normalized 0–1000 coordinates. | `/mouse/move` with `{to_x: x, to_y: y}` |
| `pikvm_mouse_move({x, y, relative: true})` | Horizontal and vertical relative pixel deltas. | `/mouse/relative` with `{delta_x: x, delta_y: y}` |
| `pikvm_mouse_wheel({delta})` | Signed vertical wheel steps. | `/mouse/wheel` with `{delta_x: 0, delta_y: delta}` |

Coordinates and deltas must be integers, and `relative` must be a boolean when supplied. The server returns a tool error for malformed arguments before sending an input request.

For a screenshot pixel `(px, py)` in an image of width `w` and height `h`, convert each axis into the absolute HID range before calling the MCP tool:

```text
x = round(px / (w - 1) * 65535) - 32768
y = round(py / (h - 1) * 65535) - 32768
```

PiKVM must be configured for absolute mouse input for absolute movement. See the [official PiKVM input API](https://docs.pikvm.org/api/#move-the-mouse-pointer) for the underlying native coordinate and relative-movement contract.

## Local tests

Run `npm test` from this directory. The suite starts an MCP subprocess, the actual bridge, and a mock PiKVM on loopback with temporary ports. It verifies absolute movement, relative movement, wheel input, invalid arguments, JSON-RPC framing, timeouts, and process cleanup. It requires no PiKVM hardware, OpenAI API key, or external service.
