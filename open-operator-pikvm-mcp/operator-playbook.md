# Operator Playbook

This MCP server is meant to give a computer operator agent a safer way to drive a machine through PiKVM.

## Suggested operating pattern

1. Start with `pikvm_get_state`.
2. Use `pikvm_capture_snapshot` before making visual decisions.
3. Use `pikvm_ocr_screen` to read labels, dialogs, and console output.
4. Prefer `pikvm_type_text` and `pikvm_send_shortcut` over raw key-by-key control.
5. Use `pikvm_mouse_click` only after the target UI is visually confirmed.
6. Treat `pikvm_power_action` as destructive and only use it with explicit user permission.

## Safety notes

- The agent should not assume the target machine is idle or in a known UI state.
- The agent should not use power controls, BIOS navigation, or login changes unless the user clearly asks for them.
- If OCR and the screenshot disagree, the screenshot should be treated as the source of truth.
