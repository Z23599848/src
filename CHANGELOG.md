# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.0.0] — 2026-12-09

### Added
- **`pikvm-mcp-rs/` (Native Rust Dual-Node MCP Daemon):** Compiles to a lightweight ARM/Linux binary exposing 10 dual-node MCP tools (`get_system_state`, `exec_target_command`, `exec_bridge_command`, `get_bridge_public_key`, `take_screenshot`, `type_text`, `press_key`, `mouse_click`, `mouse_move`, `get_target_status`), USB-Ethernet (`172.30.30.x`) target discovery, optional `MCP_API_TOKEN` bearer auth, and `SRC_ALLOW_TARGET_EXEC` / `SRC_ALLOW_BRIDGE_EXEC` policy locks.
- **`src-remote-control/` (Universal Plugin & HTTP/OpenAPI Gateway):** Zero-dependency Node.js client (`src-core.mjs`), offline-resilient stdio MCP server (`src-mcp-server.mjs`), universal Streamable HTTP `/mcp` + OpenAPI 3.1.0 `/v1/*` gateway (`src-http-gateway.mjs`), Antigravity rules/skills, sanitized integration templates (OpenAI Custom GPTs, Responses API, Claude Desktop, LibreChat), and automated test suite (`test-src-plugin.mjs`).
- **`rpi-node/` Flight Recorder & Resilience Upgrade:**
  - Upgraded `src_server.py` with `/api/diag` HTML+JSON Flight Recorder view and `/mcp` reverse proxy to `127.0.0.1:8082`.
  - Added `src_flight_recorder.py` (voltage undervoltage flags, Wi-Fi RSSI/bitrates, gateway/WAN ping, DNS, and `cloudflared` telemetry) and `src_wifi_watchdog.py` (Wi-Fi reassociation, default-route healing, HTTP Date clock-skew recovery, and tunnel supervision).
  - Added systemd unit files (`pikvm-mcp-rs.service`, `src-flight-recorder.service`, `src-wifi-watchdog.service`, `ustreamer-h264-5fps.service`) and updated `setup_rpi.sh`.
- **`docs/benchmarks/live-hardware-benchmark-2026-11.md`:** Sanitized report of the 11/11 live dual-node hardware benchmark (`pikvm-mcp-rs v2.0.0`).
- **CI:** Added `src-remote-control` Node tests and `rust-check` (`cargo test` in `pikvm-mcp-rs`) to `.github/workflows/ci.yml`.
- **Licensing:** Adopted Dual License (**GNU AGPL-3.0-or-later** + **LabXIII Ltd Commercial License**) with [`COMMERCIAL-LICENSE.md`](COMMERCIAL-LICENSE.md), [`NOTICE`](NOTICE), and [`CITATION.cff`](CITATION.cff).

---

## [Unreleased]

### Reliability and access fixes — 2026-10-17
- Preserve typed whitespace and release shortcut keys after partial failures; report failed cleanup explicitly.
- Support disabled bridge rate limiting and validate numeric configuration.
- Align MCP absolute/relative mouse movement and wheel payloads with the bridge contract, with full-path mock tests.
- Protect Operator API endpoints with a separate session token, keep task/history content intact and cancel pending tasks before further hardware commands.
- Remove hardcoded test credentials and token-prefix logging.
- Restrict Docker host ports to loopback, fix container bridge binding and health checks, isolate PiKVM credentials and add per-component secret exclusions.
- Add Windows/Linux regression tests, Compose configuration checks and container/Go build checks in GitHub Actions.

The earlier entries below describe the existing project history. Live hardware and paid OpenAI API verification remain separate deployment checks.

### Added
- Structured `pino`-based audit logging on the bridge (per-request JSON lines with IP, route, status, duration).
- Sliding-window rate limiter on the bridge (configurable via `BRIDGE_RATE_LIMIT_RPM`, default 60 RPM).
- `package.json` for both `pikvm-agent-bridge` and `open-operator-pikvm-mcp` modules with declared Node.js engine requirement (`>=20`).
- `node:test` integration test suite for the bridge (all 15 routes, auth rejection, rate limiting).
- `node:test` unit test suite for the MCP server (JSON-RPC handling, all 13 tools, error paths).
- `Dockerfile` for both modules and a root-level `docker-compose.yml` for one-command deployment.
- OCR low-confidence warning in `pikvm_ocr_screen` tool response — guides the agent to fall back to snapshot-based visual reasoning.
- Operator playbook updated with OCR-vs-snapshot decision tree.
- `MCP_SERVER_VERSION` now read dynamically from `package.json` at startup.
- Academic documentation expanded: Introduction (~1,400 words, 13 citations), Novel Contribution (4 explicit points).
- New `references.bib` with 15 BibTeX entries covering all cited literature.
- New Methodology chapter (~1,500 words): technology selection rationale, security design rationale, 4-phase development timeline.
- New System Design chapter (~1,500 words): 5-layer architecture, credential boundary model, inter-component communication, 3 TikZ diagrams.
- New Testing & Evaluation chapter (~2,000 words): 34 automated tests, 5 end-to-end scenarios, latency analysis, failure mode catalogue.
- Conclusion expanded (~800 words): contributions summary, limitations, 4 future work directions.
- `.dockerignore` added — prevents secrets, tests, and docs from leaking into Docker image layers.
- Hierarchical supervisor layer above the PiKVM tools: mode classification, mission runner, OpenCUA adapter, run logs, and dry-run/execute policies.
- Virtual media bridge endpoints and client helpers for PiKVM MSD workflows (`/msd`, `/msd/write_remote`, `/msd/params`, `/msd/connected`, `/msd/remove`, `/msd/reset`).
- Two new MCP tools for higher-level orchestration: `pikvm_supervisor_assess_machine` and `pikvm_supervisor_run_mission`.
- Windows helper scripts for loading local `.env` files, starting the bridge, launching the MCP server, and running supervisor checks from a controller workstation.
- Optional OpenCUA environment variables in `open-operator-pikvm-mcp/.env.example` for OpenAI-compatible local or remote model serving.

### Changed
- `PROTOCOL_VERSION` in `mcp-server.mjs` corrected and annotated with a link to the MCP specification.
- Bridge startup log now prints module version alongside configuration summary.

### Fixed
- `BRIDGE_TOKEN` console output sanitised — token is no longer printed in full in production mode.

---

## [1.0.0] — 2026-04-02

### Added
- Initial public release.
- `pikvm-agent-bridge`: secure local HTTP proxy with bearer token auth, TOTP support, and private-host enforcement.
- `open-operator-pikvm-mcp`: stdio MCP server exposing 13 hardware-interaction tools (snapshot, OCR, keyboard, mouse, power).
- OpenAPI 3.1 specification for the bridge API.
- Academic documentation in LaTeX and Markdown under `docs/`.

[Unreleased]: https://github.com/xIII-lab/semantic-remote-control/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/xIII-lab/semantic-remote-control/releases/tag/v1.0.0
