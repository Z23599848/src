# Raspberry Pi SRC Node Replication & Setup Guide

This directory contains everything required to duplicate and configure another **Raspberry Pi** to run as an identical **Semantic Remote Control (SRC)** hardware appliance.

Once provisioned, this node gives autonomous AI agents (Claude, GPT-4o, Operator, LibreChat, Antigravity) out-of-band eyes and hands to operate any computer or server via HDMI capture and USB HID emulation.

---

## 1. Hardware Requirements (Bill of Materials)

To build a matching SRC hardware node, you will need:

| Component | Recommended Model / Specification | Purpose |
| :--- | :--- | :--- |
| **Single Board Computer** | **Raspberry Pi Zero 2 W** (or Raspberry Pi 4B) | Runs the embedded Linux kernel, MCP server, and streaming engine |
| **HDMI Capture Module** | **Waveshare HDMI to CSI Adapter** (TC358743 chip) or USB 2.0 UVC HDMI Dongle | Ingests 1080p video from target PC into `/dev/video0` |
| **USB OTG Cable** | Micro-USB to USB-A data cable (or USB-C for Pi 4) | Injects keyboard & mouse scancodes into target PC's USB port |
| **Power Blocker / Y-Cable** | USB Power Blocker (or custom Y-splitter) | **Crucial:** Prevents target PC from back-powering the Raspberry Pi |
| **MicroSD Card** | 16 GB or 32 GB Class 10 / Application Class A1 | Stores operating system and software binaries |
| **Power Supply** | Official 5V 2.5A (or 3A for Pi 4) power adapter | Dedicated power for the Raspberry Pi |
| **ATX Relay (Optional)** | 2-channel optocoupler relay module | Connects to target motherboard front-panel pins for hard reboot / power |

---

## 2. Wiring & Physical Connections

```
[Target Computer / Server]
   │
   ├── HDMI Video Out ──────────► [HDMI Capture Module] ───► CSI/USB port on Pi
   │
   └── USB Motherboard Port ◄─── [USB Power Blocker] ◄─── Micro-USB (OTG Data Port)
                                                                 │
[5V Power Adapter] ──────────────────────────────────────────────┴───► Micro-USB (PWR IN)
```

> **Warning:** Always use a data cable on the Pi Zero 2 W's **USB (OTG)** port (the middle port), and power the Pi via the dedicated **PWR IN** port (the outer port). Do not power the Pi through the target PC's USB port without a power blocker!

---

## 3. Operating System Installation

We strongly recommend **PiKVM OS** (Arch Linux ARM), which includes the hardware-accelerated Linux USB Gadget and video pipeline out of the box:

1. Download the PiKVM v2 image for Raspberry Pi Zero 2 W or Pi 4 from the official repository:
   - [PiKVM OS Images](https://pikvm.org/download/)
2. Flash the `.img` file to your MicroSD card using [Raspberry Pi Imager](https://www.raspberrypi.com/software/) or [balenaEtcher](https://etcher.balena.io/).
3. Insert the card into your Raspberry Pi and power it on.
4. Connect the Pi to your Wi-Fi or Ethernet.
5. SSH into the Pi:
   ```bash
   ssh root@<PI_IP_ADDRESS>
   # Default password: root
   ```

---

## 4. One-Command Automated Provisioning

Clone this repository on your new Raspberry Pi (or copy the `rpi-node` directory):

```bash
# Remount filesystem as read-write (if on PiKVM)
rw

# Clone the repository
git clone https://github.com/Z23599848/src.git /root/src

# Enter the rpi-node directory
cd /root/src/rpi-node

# Run the automated installer as root
chmod +x setup_rpi.sh
./setup_rpi.sh
```

### What `setup_rpi.sh` Automatically Configures:
- Installs Python 3, `aiohttp`, `v4l-utils`, and `ustreamer`.
- Installs the latest ARM release of `go2rtc` for low-latency WebRTC/MSE streaming.
- Configures USB OTG HID descriptors (`/etc/kvmd/override.yaml`) for keyboard (`/dev/hidg0`), absolute mouse (`/dev/hidg1`), and relative mouse (`/dev/hidg2`).
- Deploys the unified production server (`src_server.py` with `/mcp` proxy and `/api/diag` Flight Recorder UI), `src_flight_recorder.py`, `src_wifi_watchdog.py`, and `pikvm_bridge.py` into `/usr/local/bin/`.
- Registers and starts the following systemd services:
  - `ustreamer-h264.service` (Hardware HDMI capture & H.264 encoder; optional `ustreamer-h264-5fps.service` profile included)
  - `go2rtc.service` (WebRTC/MSE streaming engine on port 1984)
  - `src-server.service` (Unified KVM, Flight Recorder `/api/diag`, and `/mcp` reverse proxy on port 8080)
  - `src-flight-recorder.service` (Voltage, Wi-Fi RF signal, ping, DNS, and `cloudflared` telemetry recorder)
  - `src-wifi-watchdog.service` (Wi-Fi reassociation, default-route healing, HTTP date clock-skew recovery, and tunnel watchdog)
  - `pikvm-mcp-rs.service` (Native Rust dual-node MCP daemon on `127.0.0.1:8082`, enabled automatically once `/usr/local/bin/pikvm-mcp-rs` is built from [`../pikvm-mcp-rs`](../pikvm-mcp-rs/))
- Performs diagnostic health checks on `/dev/video0`, `/dev/hidg*`, and HTTP endpoints.
- Re-enables read-only filesystem protection (`ro`) to prevent SD card corruption.

---

## 5. Connecting AI Agents via MCP

Once provisioned, your Raspberry Pi exposes standard Model Context Protocol (MCP) endpoints that any AI agent can connect to directly over HTTP:

### MCP Server URL:
`http://<YOUR_PI_IP>:8080/mcp` (or your Cloudflare Tunnel URL: `https://src.yourdomain.org/mcp`)

### Example Client Configuration (`claude_desktop_config.json` / LibreChat / Cursor):
```json
{
  "mcpServers": {
    "src-hardware-node": {
      "type": "streamable-http",
      "url": "http://192.168.1.100:8080/mcp"
    }
  }
}
```

### Atomic Tools Exposed to AI:
- `mouse_move(x, y)`: Move mouse cursor to absolute coordinate (0..32767).
- `mouse_click(button)`: Click left, right, or middle mouse button.
- `keyboard_type(text)`: Type ASCII strings into the target PC.
- `keyboard_press(key)`: Send specific keypress (e.g. `Enter`, `F2`, `Escape`, `Tab`).
- `press_key_combination(keys)`: Send key combos (e.g. `["ControlLeft", "AltLeft", "Delete"]`).
- `take_snapshot()`: Captures real-time raw JPEG frame directly from HDMI capture memory.
- `get_system_state()`: Reports CPU load, temperature, and capture status.

---

## 6. Remote Zero Trust Tunnel Setup (Cloudflare)

To securely access your Raspberry Pi from anywhere in the world without opening ports on your home router:

1. Install `cloudflared` on the Pi (automatically done by `setup_rpi.sh`).
2. Log in to Cloudflare Zero Trust:
   ```bash
   cloudflared tunnel login
   ```
3. Create your tunnel:
   ```bash
   cloudflared tunnel create src-node-2
   ```
4. Copy `configs/cloudflared-example.yml` to `/etc/cloudflared/config.yml` and replace your Tunnel UUID and domain names.
5. Route your DNS records in Cloudflare:
   ```bash
   cloudflared tunnel route dns src-node-2 src.yourdomain.org
   cloudflared tunnel route dns src-node-2 ssh.yourdomain.org
   ```
6. Install and start the cloudflared service:
   ```bash
   cloudflared service install
   systemctl enable --now cloudflared
   ```

---

## 7. Verification & Health Check Commands

Run these commands on the Raspberry Pi to verify all subsystems:

```bash
# 1. Verify Video Capture Device
v4l2-ctl --list-devices
# Expected: tc358743 or ustreamer on /dev/video0

# 2. Verify USB HID Gadgets
ls -la /dev/hidg*
# Expected: /dev/hidg0 (keyboard), /dev/hidg1 (mouse_abs), /dev/hidg2 (mouse_rel)

# 3. Check Systemd Services
systemctl status ustreamer-h264
systemctl status go2rtc
systemctl status src-server

# 4. Test Snapshot Capture
curl -I http://127.0.0.1:8080/api/snapshot
# Expected: HTTP/1.1 200 OK (Content-Type: image/jpeg)

# 5. Test Status Telemetry
curl http://127.0.0.1:8080/api/status
# Expected: JSON telemetry containing load, temp, memory
```
