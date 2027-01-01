# Semantic Remote Control (SRC)

**Dual-Node Out-of-Band Hardware AI Orchestration** — giving AI agents (Antigravity, OpenAI ChatGPT / Responses API, Claude Desktop, Cursor, LibreChat) hardware HDMI vision, USB HID keyboard/mouse control, and USB-Ethernet SSH execution over a Raspberry Pi PiKVM appliance.

[![SRC checks](https://github.com/Z23599848/src/actions/workflows/ci.yml/badge.svg)](https://github.com/Z23599848/src/actions/workflows/ci.yml) [AGPL-3.0](LICENSE) + [Commercial License](COMMERCIAL-LICENSE.md)

SRC operates below the target operating system boundary so an agent can diagnose and administer a machine even when in-band SSH, RDP, or networking is unavailable—while still offering fast USB-Ethernet (`172.30.30.x`) headless execution once SSH is bootstrapped.

---

## Architecture & Components (v2.0)

| Directory | Purpose |
| :--- | :--- |
| [`pikvm-mcp-rs`](pikvm-mcp-rs/) | **Native Rust dual-node MCP daemon** (`pikvm-mcp-rs v2.0.0`) exposing 10 tools over Streamable HTTP (`/mcp`) for USB HID, HDMI snapshots, and USB-Ethernet SSH (`172.30.30.x`) |
| [`src-remote-control`](src-remote-control/) | **Universal AI Plugin & HTTP/OpenAPI Gateway** (`src-mcp-server.mjs` + `src-http-gateway.mjs`) connecting Antigravity, OpenAI Custom GPTs, OpenAI Responses API, Claude Desktop, Cursor, and LibreChat with offline resilience |
| [`rpi-node`](rpi-node/) | **Raspberry Pi Appliance Stack**: `setup_rpi.sh`, `src_server.py` (WebRTC/MSE/MJPEG + `/api/diag` + `/mcp` proxy), `src_flight_recorder.py`, `src_wifi_watchdog.py`, and systemd services |
| [`pikvm-agent-bridge`](pikvm-agent-bridge/) | Authenticated local HTTP bridge to PiKVM v2 with `timingSafeEqual` auth, HMAC rate limiting, optional ATX power gate (`PIKVM_ALLOW_POWER=false`), and JSON audit logging |
| [`open-operator-pikvm-mcp`](open-operator-pikvm-mcp/) | Stdio MCP server exposing 13 PiKVM tools through `pikvm-agent-bridge` |
| [`openai-operator-ui`](openai-operator-ui/) | Token-protected browser/Electron Operator UI for supervised visual interaction with safe-stop cancellation |
| [`pikvm-livekit-daemon-go`](pikvm-livekit-daemon-go/) | Experimental LiveKit transport prototype (video track is a stub) |
| [`docs`](docs/) | Academic LaTeX dissertation, design notes, [research & architecture posters (HTML & A1 PDF)](docs/poster/), and [live dual-node benchmark report](docs/benchmarks/live-hardware-benchmark-2026-11.md) |

---

## Quick Start 1: Universal Gateway & Plugin (`src-remote-control`)

Run the zero-dependency universal gateway (exposes Streamable HTTP `/mcp` and OpenAPI 3.1.0 `/openapi.json` + `/v1/*`) against either your Raspberry Pi node (`SRC_MODE=direct`) or a local `pikvm-agent-bridge` (`SRC_MODE=bridge`):

```sh
export GATEWAY_TOKEN="choose-a-strong-random-secret"
export SRC_MODE="direct"
export SRC_BASE_URL="http://127.0.0.1:8080"   # or your Cloudflare tunnel URL
node src-remote-control/server/src-http-gateway.mjs
```

See [`src-remote-control/README.md`](src-remote-control/README.md) and [`src-remote-control/integrations/`](src-remote-control/integrations/) for ready-to-use OpenAI, Claude Desktop, and LibreChat configurations.

---

## Quick Start 2: Docker Bridge & Operator UI

Docker with Compose is required. From the repository root:

```sh
cp .env.example .env
cp pikvm-agent-bridge/.env.example pikvm-agent-bridge/.env
```

Set the PiKVM URL and credentials in `pikvm-agent-bridge/.env` and generate a random `BRIDGE_TOKEN` in `.env`:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
docker compose up -d --build bridge
curl http://127.0.0.1:8787/health
```

Container services listen on their internal network, while published host ports bind to `127.0.0.1`.

### Optional Operator UI

Set a separate random `OPERATOR_TOKEN` (at least 32 characters) and `OPENAI_API_KEY` in `.env`, then run:

```sh
docker compose --profile operator up -d --build
```

Open [localhost:3000](http://localhost:3000) and enter the Operator token. Stop services with:

```sh
docker compose --profile operator down
```

---

## Verification

Run all automated suites independently from the repository root:

```sh
npm --prefix src-remote-control test
npm --prefix pikvm-agent-bridge test
npm --prefix open-operator-pikvm-mcp test
npm --prefix openai-operator-ui ci --omit=dev --ignore-scripts
npm --prefix openai-operator-ui test
node --test test/compose-config.test.mjs
python -m py_compile rpi-node/bin/src_server.py rpi-node/bin/src_flight_recorder.py rpi-node/bin/src_wifi_watchdog.py
```

The Node test suites use local mock services; no PiKVM hardware or paid API keys are required. Live dual-node hardware measurements are documented separately in [`docs/benchmarks/live-hardware-benchmark-2026-11.md`](docs/benchmarks/live-hardware-benchmark-2026-11.md).

---

## Security & Secret Hygiene

- Never commit `.env` files, API tokens (`SRC_API_TOKEN`, `BRIDGE_TOKEN`, `GATEWAY_TOKEN`, `OPERATOR_TOKEN`), SSH keys, or personal tunnel hostnames.
- Set `MCP_API_TOKEN` on `pikvm-mcp-rs` and `GATEWAY_TOKEN` on `src-http-gateway.mjs` before exposing any endpoint beyond loopback.
- Use `SRC_ALLOW_BRIDGE_EXEC=false` and/or `SRC_ALLOW_TARGET_EXEC=false` when untrusted prompts will interact with the gateway to restrict execution to HDMI vision and USB HID.
- Keep `PIKVM_ALLOW_POWER=false` on `pikvm-agent-bridge` unless deliberately enabling supervised power actions.

---

## Assembled Hardware Interface

<div align="center">
  <img src="docs/pic/src_pic1.jpg" width="30%" alt="Assembled Hardware View 1" />
  <img src="docs/pic/src_pic2.jpg" width="30%" alt="Assembled Hardware View 2" />
  <img src="docs/pic/src_pic3.jpg" width="30%" alt="Assembled Hardware View 3" />
</div>

## Components & References

- [Pimoroni Clipper HAT](https://learn.pimoroni.com/article/getting-started-with-clipper-hat) — LTE/4G connectivity
- [UPS HAT for Raspberry Pi Zero](https://thepihut.com/products/uninterruptible-power-supply-ups-hat-for-raspberry-pi-zero) — Uninterruptible Power Supply
- [Waveshare HDMI to CSI Adapter](https://www.waveshare.com/wiki/HDMI_to_CSI_Adapter) — Hardware video capture
- [PiKVM v2 Documentation](https://docs.pikvm.org/v2/) — Core KVM software suite
- [LabXIII Ltd (UK)](https://find-and-update.company-information.service.gov.uk/company/16523432/officers) — Company Affiliation

---

## Licensing & Attribution

Starting with **v2.0**, Semantic Remote Control (SRC) is dual-licensed by **Ali Ganji / LabXIII Ltd (UK)**:

- **Open Source / Academic Research:** [`GNU AGPL-3.0-or-later`](LICENSE) — free to use, study, modify, and cite ([`CITATION.cff`](CITATION.cff), [`NOTICE`](NOTICE)), provided you preserve copyright/attribution notices and release the full source code of any modified or network-hosted derivative under AGPL-3.0.
- **Commercial / Proprietary / OEM:** [`COMMERCIAL-LICENSE.md`](COMMERCIAL-LICENSE.md) — required for closed-source products, OEM appliances, or hosted commercial services without AGPL-3.0 disclosure obligations. Contact `aliganji@labxiii.org` (<https://labxiii.org>).

---

*Project Developed by Ali Ganji (Z23599848)*  
*Supervisor: Dr. Hadis Rezaei*  
*Developed at: [LabXIII](https://labxiii.org) / LabXIII Ltd (UK)*
