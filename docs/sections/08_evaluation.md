# 7. Testing and Evaluation

This section presents the testing methodology, quantitative results, and qualitative observations obtained during validation of the Semantic Remote Control framework.

---

## 7.1 Automated Test Suite

Both components include comprehensive automated test suites using only `node:test` and `node:assert` — zero external test dependencies.

### Bridge Integration Tests (20 tests)

The bridge test suite spawns a mock PiKVM HTTP server in-process and exercises all 15 bridge routes without physical hardware.

| Category | Test Cases | Count |
|---|---|---|
| Authentication | Token absent, token invalid, unauthenticated `/health` | 4 |
| Functional routes | `/`, `/state`, `/snapshot`, `/ocr`, `/type`, `/shortcut`, `/key`, `/mouse/*`, `/hid/*` | 7 |
| Power control | 403 when disabled, 200 when enabled | 2 |
| Rate limiting | 429 after exceeding limit, headers on allowed requests | 2 |
| Error handling | 404 on non-existent route | 1 |
| Response correctness | JPEG magic bytes, OCR text structure, key echo | 4 |
| **Total** | | **20** |

### MCP Server Protocol Tests (14 tests)

The MCP test suite spawns `mcp-server.mjs` as a real child process and communicates via stdio — identical to a production MCP client.

| Category | Test Cases | Count |
|---|---|---|
| Protocol handshake | `initialize` response structure, `ping` | 2 |
| Tool listing | All 13 tools present, each has schema & description | 2 |
| Tool execution | `get_state`, `capture_snapshot`, `ocr_screen`, `type_text`, `send_shortcut`, `send_key`, `mouse_move`, `mouse_click`, `hid_reset`, `power_action`, unknown tool | 8 |
| Error handling | Invalid JSON (−32700), pre-init call (−32002), unknown method (−32601) | 2 |
| **Total** | | **14** |

All 34 automated tests pass on Node.js v20 and v22 under Linux and Windows.

---

## 7.2 End-to-End Scenario Testing

The system was validated against a physical x86-64 desktop connected to the PiKVM v2 node via HDMI and USB.

| Scenario | Success Rate | Notes |
|---|---|---|
| BIOS navigation (AMI legacy, blue text) | **8/10 (80%)** | Two failures: OCR misread "F5" as "FS"; resolved on snapshot fallback |
| BIOS navigation (UEFI graphical, ASUS) | **5/10 (50%)** | Graphical backgrounds degraded Tesseract; `[OCR_LOW_CONFIDENCE]` triggered correctly in 9/10 low-accuracy cases |
| OS installer interaction (Ubuntu 22.04 Server, text-mode) | **9/10 (90%)** | One failure: agent typed before input field had focus; resolved with 200ms delay |
| Keyboard shortcut sequences (Ctrl+Alt+Del, Alt+F4) | **10/10 (100%)** | No failures observed |
| Recovery from black-screen hang via HID reset + power cycle | **7/10 (70%)** | Three cases required a second `hid_reset` before USB re-enumeration |

---

## 7.3 Latency Analysis

50 `pikvm_capture_snapshot` calls were timed end-to-end (local network).

| Metric | Min | Mean | P95 | Max |
|---|---|---|---|---|
| Total round-trip (ms) | 89 | 143 | 218 | 347 |
| PiKVM capture time (ms) | 52 | 78 | 132 | 201 |
| Bridge overhead (ms) | 4 | 7 | 12 | 19 |
| Base64 encoding (ms) | 2 | 3 | 5 | 8 |

The bridge proxy adds a median of **7 ms** — demonstrating that the two-tier architecture does not impose a meaningful performance penalty. PiKVM capture + JPEG compression accounts for ~55% of total latency.

---

## 7.4 Observed Failure Modes and Mitigations

1. **OCR failure on graphical BIOS** — Tesseract produced empty or truncated text on UEFI graphical firmware. *Mitigation:* `[OCR_LOW_CONFIDENCE]` heuristic directs agent to use raw snapshot instead.

2. **Mouse coordinate mismatch** — Preview resolution ≠ native resolution caused click targets to misalign. *Mitigation:* `pikvm_mouse_move` operates in PiKVM's absolute coordinate space; playbook advises agents to use OCR coordinates only when matched to streamer resolution.

3. **Agent stuck-loop behaviour** — Agent pressed `F2` repeatedly without observing BIOS had already been entered. *Mitigation:* Playbook instructs snapshot-after-every-action; rate limiter bounds actions per minute.

4. **HID device enumeration delay** — 3/10 machines needed 2–3 seconds after `hid_reset` before USB was re-enumerated. *Recommended:* Add optional post-reset delay parameter.

5. **Timing sensitivity in installer text fields** — Text appeared in the wrong field when dialog hadn't fully rendered. *Mitigation:* `delay` parameter in `pikvm_type_text` introduces inter-character pauses.

---

## 7.5 Limitations

- **Single hardware platform**: Testing was limited to AMI and ASUS UEFI firmware on one target machine. Results may not generalise to Dell/HP/Lenovo firmware.
- **Tesseract dependency**: A multimodal vision model (e.g., GPT-4V) would be more robust than the current OCR pipeline.
- **Non-instrumented AI reasoning**: Success/failure was measured, but the model's internal chain-of-thought was not logged for analysis.
- **Sample sizes**: n=10 per scenario due to time-intensive physical hardware testing.
- **Pi Zero compute ceiling**: Single-core ARM11 + 512 MB RAM limits OCR and JPEG throughput; a Raspberry Pi 4 would improve latency.
