# Semantic Remote Control (SRC)

Supervised computer administration through PiKVM video capture and USB keyboard/mouse control, exposed through a local HTTP bridge and a stdio MCP server.

[![SRC checks](https://github.com/Z23599848/src/actions/workflows/ci.yml/badge.svg)](https://github.com/Z23599848/src/actions/workflows/ci.yml) [MIT licence](LICENSE)

SRC is a development prototype for interacting with a target when operating-system agents, SSH or remote desktop are unavailable. The target can be network-isolated; the controller still needs access to PiKVM and, when using the Operator UI, OpenAI. The Operator sends task text and screenshots to the configured OpenAI service.

## Components

| Directory | Purpose |
| --- | --- |
| [rpi-node](rpi-node/) | Automated provisioning script and complete hardware replication guide to turn any Raspberry Pi into an SRC appliance |
| [pikvm-agent-bridge](pikvm-agent-bridge/) | Authenticated bridge to PiKVM, with input validation, optional power control, audit logs and rate limiting |
| [open-operator-pikvm-mcp](open-operator-pikvm-mcp/) | Stdio MCP tools that communicate through the bridge |
| [openai-operator-ui](openai-operator-ui/) | Token-protected browser/Electron interface for supervised AI interaction |
| [pikvm-livekit-daemon-go](pikvm-livekit-daemon-go/) | Experimental LiveKit transport prototype; its video track is a stub, not a working video feed |
| [docs](docs/) | Academic design notes and report sources |

## Docker quick start

Docker with Compose is required. From the repository root:

```sh
cp .env.example .env
cp pikvm-agent-bridge/.env.example pikvm-agent-bridge/.env
```

Set the PiKVM URL and credentials in `pikvm-agent-bridge/.env`. Set a random `BRIDGE_TOKEN` in the root `.env`; Compose passes that same value to the bridge and its clients. Generate a token locally with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Start the bridge and check its readiness:

```sh
docker compose up -d --build bridge
curl http://127.0.0.1:8787/health
```

The health endpoint checks PiKVM connectivity and authentication. It fails when the configured PiKVM is unavailable or rejects its credentials, so Compose waits for a reachable, authenticated PiKVM before starting dependent services. Use the authenticated `/state` endpoint for device details. Container services listen on their internal network, while published host ports bind to `127.0.0.1`.

### Optional Operator UI

Set a separate random `OPERATOR_TOKEN` (at least 32 characters) and your `OPENAI_API_KEY` in the root `.env`, then run:

```sh
docker compose --profile operator up -d --build
```

Open [localhost:3000](http://localhost:3000) and enter the Operator token. The token authorizes control requests; it is stored only for the current browser tab/session. It must be different from the bridge token. The UI refuses to start with missing or invalid authentication configuration.

Stop cancels pending work and prevents further commands from that task. Input requests already dispatched may still take effect and cannot be recalled; key/button releases may still be sent to return the device to a safe state.

To stop the services without deleting data:

```sh
docker compose --profile operator down
```

### Connect an MCP client

With the bridge running, configure your MCP client to launch the server. Use an absolute file path and the same bridge token as the running bridge:

```json
{
  "mcpServers": {
    "semantic-remote-control": {
      "command": "node",
      "args": ["/absolute/path/to/src/open-operator-pikvm-mcp/mcp-server.mjs"],
      "env": {
        "PIKVM_BRIDGE_BASE_URL": "http://127.0.0.1:8787",
        "PIKVM_BRIDGE_TOKEN": "paste-your-bridge-token-here"
      }
    }
  }
}
```

Node.js 22 is used in Docker and CI. The bridge and MCP packages use Node built-ins and need no npm dependency installation. For native bridge startup, configure `pikvm-agent-bridge/.env` (including its `BRIDGE_TOKEN`) and run:

```sh
node --env-file=pikvm-agent-bridge/.env pikvm-agent-bridge/server.mjs
```

For native Operator startup, set the root `.env` bridge token to match the native bridge, then:

```sh
cd openai-operator-ui
npm ci --omit=dev --ignore-scripts
npm start
```

The native UI defaults to [localhost:8080](http://localhost:8080). Electron development additionally needs the dev dependencies and Electron installation scripts; use `npm ci` followed by `npm run electron:start` from that directory.

## Verification

Run the suites independently from the repository root:

```sh
npm --prefix pikvm-agent-bridge test
npm --prefix open-operator-pikvm-mcp test
npm --prefix openai-operator-ui ci --omit=dev --ignore-scripts
npm --prefix openai-operator-ui test
node --test test/compose-config.test.mjs
```

The Node tests use local mock services; no PiKVM hardware, real OpenAI credentials or paid API requests are required. The Compose check requires the Docker CLI and Compose plugin, but not a running engine. CI runs Windows/Linux tests, builds the three runtime images, exercises the packaged bridge and checks the Go prototype builds.

These checks establish software behavior with mocks. They do not establish physical PiKVM compatibility, successful real-machine recovery or academic evaluation results. The separate FYP repository remains the place to collect measured trials.

## Access and configuration

- Keep raw PiKVM credentials in the bridge configuration. The UI and MCP receive only the bridge token.
- Keep `PIKVM_ALLOW_POWER=false` unless deliberately enabling supervised power actions.
- Set `BRIDGE_RATE_LIMIT_RPM=0` to disable request throttling; authentication still applies.
- Do not put real tokens in tracked examples or test scripts. If a credential was previously committed and used, rotate it in the deployed environment; removing source text does not revoke it.
- Native services default to loopback. Remote access requires an authenticated tunnel and deliberate deployment configuration.

---
## 📸 Assembled Hardware Interface

<div align="center">
  <img src="docs/pic/src_pic1.jpg" width="30%" alt="Assembled Hardware View 1" />
  <img src="docs/pic/src_pic2.jpg" width="30%" alt="Assembled Hardware View 2" />
  <img src="docs/pic/src_pic3.jpg" width="30%" alt="Assembled Hardware View 3" />
</div>

## 📚 Components & References

This project is built using the following core hardware components and software tools:
- [Pimoroni Clipper HAT](https://learn.pimoroni.com/article/getting-started-with-clipper-hat) - LTE/4G connectivity.
- [UPS HAT for Raspberry Pi Zero](https://thepihut.com/products/uninterruptible-power-supply-ups-hat-for-raspberry-pi-zero?variant=39964725969091&country=GB&currency=GBP) - Uninterruptible Power Supply context.
- [Waveshare HDMI to CSI Adapter](https://www.waveshare.com/wiki/HDMI_to_CSI_Adapter) - Hardware-level video capture.
- [PiKVM v2 Documentation](https://docs.pikvm.org/v2/) - Core underlying KVM software suite.
- [pgrok](https://github.com/pgrok/pgrok) - Poor man's ngrok for secure tunneling.
- [LabXIII Ltd (UK)](https://find-and-update.company-information.service.gov.uk/company/16523432/officers) - Company Affiliation.
- [LabXIII](https://labxiii.org) LabXIII website

---

### Project Affiliation

<div align="center">
  <img src="docs/main/logo.png" height="100" alt="Project Logo" />
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/pic/logo.png" height="100" alt="University Logo" />
</div>

*Project Developed by Ali Ganji (Z23599848)*  
*Supervisor: Dr. Sayed Pouria Talebi*  
*Developed at: [LabXIII Ltd (UK)](https://find-and-update.company-information.service.gov.uk/company/16523432/officers)*
