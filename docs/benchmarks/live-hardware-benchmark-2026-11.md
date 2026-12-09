# Live Dual-Node Hardware Benchmark Report (November 2026)

This report documents the end-to-end diagnostic investigation and live dual-node benchmark of **`pikvm-mcp-rs v2.0.0`** running on the Raspberry Pi SRC hardware appliance connected to an `x86_64` Linux Mint / Cinnamon target host over USB-Ethernet (`172.30.30.x`), HDMI-to-CSI, and USB HID.

---

## 1. Executive Summary

- **Issues Diagnosed:**
  1. **Missing Agent System Instructions:** Connected LLM clients without an explicit autonomous execution prompt stalled or avoided invoking MCP tools.
  2. **SSH Target Permission Mismatch:** `exec_target_command` defaulted to `root` while the target host initially authorized only `<target-user>`, causing `get_system_state` to report `ssh_ready: false`.
  3. **HDMI Capture Timeout on Display Sleep (DPMS):** After 15 minutes of idle time, Cinnamon display sleep severed HDMI sync (`TC358743`), timing out `take_screenshot`.
  4. **Client MCP Circuit Breaker Lockout:** Repeated failed tool calls tripped the MCP client's circuit breaker until underlying SSH/DPMS issues were resolved.
- **Remediation Applied:**
  - Authorized the Raspberry Pi bridge's SSH public key on the target machine (`root` and `<target-user>`).
  - Disabled target DPMS screen blanking (`idle-delay: 0`, `sleep-display-ac: 0`, `xset -dpms`) so HDMI capture maintains continuous sync.
  - Attached explicit autonomous system instructions (`src-remote-control/integrations/UNIVERSAL_SYSTEM_PROMPT.md`).
- **Outcome:** **11 / 11 live test cases passed (100.0%)** against `https://src.yourdomain.example/mcp` over the Cloudflare Tunnel + `src_server.py` `/mcp` proxy to `pikvm-mcp-rs`.

---

## 2. Live Benchmark Results

- **Target MCP Gateway:** `https://src.yourdomain.example/mcp` (sanitized endpoint)
- **Target USB-Ethernet Host:** `172.30.30.130` (`Linux Mint / Cinnamon / x86_64`)

| # | Test Case | Category | Latency | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | MCP Handshake (`initialize`) | Protocol | 237.6 ms | **PASS** | Protocol `2024-11-05`, `pikvm-mcp-rs v2.0.0` |
| **2** | Tool Discovery (`tools/list`) | Protocol | 171.4 ms | **PASS** | All 10 dual-node tools registered |
| **3** | Dual-Node State (`get_system_state`) | Telemetry | 929.8 ms | **PASS** | `ssh_ready: true`, `recommended_mode: headless_ssh` |
| **4** | Headless Execution (`root`) | USB-Ethernet SSH | 781.5 ms | **PASS** | Verified command execution over `usb0` |
| **5** | Headless Execution (`<target-user>`) | USB-Ethernet SSH | 970.7 ms | **PASS** | Verified non-root user execution over `usb0` |
| **6** | End-to-End File Automation | Automation | 797.5 ms | **PASS** | Created target folder & verified contents |
| **7** | HID Keypress (`press_key`) | Out-of-Band HID | 185.4 ms | **PASS** | `esc` injected via `/dev/hidg0` |
| **8** | HID Mouse Move (`mouse_move`) | Out-of-Band HID | 152.9 ms | **PASS** | Cursor moved to `(500, 500)` via `/dev/hidg1` |
| **9** | HID Text Injection (`type_text`) | Out-of-Band HID | 600.4 ms | **PASS** | UTF-8 string typed via `/dev/hidg0` |
| **10** | HDMI Frame Capture (`take_screenshot`) | Visual Perception | 768.7 ms | **PASS** | Valid JPEG (`0xFFD8`), 34,588 Base64 chars |
| **11** | Sequential Stress Test | Reliability | 812.7 ms avg | **PASS** | 5 consecutive calls, 0 failures, 0 breaker trips |
