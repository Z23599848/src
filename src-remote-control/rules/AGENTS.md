# Semantic Remote Control (SRC) Operating Rules

Follow these rules whenever using the `src-remote-control` MCP tools:

1. **Probe health or state first.** Call `src_check_health` or `src_get_system_state` before sending keyboard/mouse input or shell commands to the target machine.
2. **Handle offline hardware gracefully.** When SRC reports `"online": false` (e.g., powered off or tunnel unreachable), tell the user clearly that the SRC hardware node is currently offline and stop retrying blindly. No plugin or server restart is needed once the Raspberry Pi is powered back on.
3. **Prefer headless SSH when ready.** If `src_get_system_state` reports `ssh_ready: true` (or `recommended_mode: "headless_ssh"`), use `src_exec_target_command` over the USB-Ethernet link (`172.30.30.x`) instead of slow screen-and-HID interactions, unless GUI observation is explicitly needed.
4. **Use a keyboard-first HID policy.** When operating over USB HID (`ssh_ready: false` or GUI tasks), prefer `src_press_key` shortcuts and `src_type_text` over `src_mouse_click` / `src_mouse_move`. Always capture a fresh `src_take_screenshot` after visual state transitions to verify the screen before acting again.
5. **Confirm high-impact actions.** Ask for confirmation before issuing destructive shell commands, reboot/shutdown commands, or `ctrl+alt+del` unless the user explicitly requested that action.
