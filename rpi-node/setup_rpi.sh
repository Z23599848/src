#!/usr/bin/env bash
# ==============================================================================
# Semantic Remote Control (SRC) — Automated Raspberry Pi Provisioning Script
# Turns any fresh Raspberry Pi (Zero 2 W, 4B, 5) into an identical SRC Node.
# Compatible with: PiKVM Arch Linux ARM (Recommended) & Raspberry Pi OS (Debian)
# ==============================================================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${CYAN}==============================================================================${NC}"
echo -e "${CYAN}       Semantic Remote Control (SRC) — Raspberry Pi Node Installer           ${NC}"
echo -e "${CYAN}==============================================================================${NC}"

# 1. Verify root privileges
if [ "$(id -u)" -ne 0 ]; then
    echo -e "${RED}[!] Error: This script must be run as root (use sudo or root shell).${NC}"
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="$(uname -m)"
echo -e "${BLUE}[*] Detected architecture: ${ARCH}${NC}"

# 2. Check if filesystem is read-only (PiKVM Arch Linux ARM)
IS_PIKVM=false
if command -v rw &>/dev/null && command -v ro &>/dev/null; then
    IS_PIKVM=true
    echo -e "${YELLOW}[*] PiKVM Read-Only filesystem detected. Switching to read-write (rw)...${NC}"
    rw || mount -o remount,rw /
else
    echo -e "${BLUE}[*] Standard Linux environment detected.${NC}"
fi

# 3. Install Required Dependencies
echo -e "${BLUE}[*] Installing system dependencies...${NC}"
if [ -f /etc/arch-release ]; then
    # Arch Linux ARM / PiKVM
    pacman -Sy --noconfirm --needed python python-aiohttp v4l-utils ustreamer curl wget || true
elif [ -f /etc/debian_version ]; then
    # Debian / Raspberry Pi OS
    apt-get update -y
    apt-get install -y python3 python3-aiohttp python3-pip v4l-utils ustreamer curl wget
fi

# 4. Install go2rtc (Ultra-low-latency WebRTC streamer)
if ! command -v go2rtc &>/dev/null; then
    echo -e "${BLUE}[*] Downloading go2rtc for ${ARCH}...${NC}"
    GO2RTC_BIN="go2rtc_linux_arm"
    if [[ "$ARCH" == "aarch64" ]]; then
        GO2RTC_BIN="go2rtc_linux_arm64"
    elif [[ "$ARCH" == "armv7l" || "$ARCH" == "armv6l" ]]; then
        GO2RTC_BIN="go2rtc_linux_arm"
    fi
    curl -L -o /usr/local/bin/go2rtc "https://github.com/AlexxIT/go2rtc/releases/latest/download/${GO2RTC_BIN}"
    chmod +x /usr/local/bin/go2rtc
    echo -e "${GREEN}[+] go2rtc installed to /usr/local/bin/go2rtc${NC}"
else
    echo -e "${GREEN}[+] go2rtc already installed.${NC}"
fi

# 5. Install cloudflared (Zero Trust remote tunnel)
if ! command -v cloudflared &>/dev/null; then
    echo -e "${BLUE}[*] Downloading cloudflared for ${ARCH}...${NC}"
    CF_BIN="cloudflared-linux-arm"
    if [[ "$ARCH" == "aarch64" ]]; then
        CF_BIN="cloudflared-linux-arm64"
    fi
    curl -L -o /usr/local/bin/cloudflared "https://github.com/cloudflare/cloudflared/releases/latest/download/${CF_BIN}" || true
    chmod +x /usr/local/bin/cloudflared || true
    echo -e "${GREEN}[+] cloudflared installed to /usr/local/bin/cloudflared${NC}"
else
    echo -e "${GREEN}[+] cloudflared already installed.${NC}"
fi

# 6. Deploy Server Binaries
echo -e "${BLUE}[*] Deploying SRC Server & Bridge scripts...${NC}"
mkdir -p /usr/local/bin
cp "${SCRIPT_DIR}/bin/src_server.py" /usr/local/bin/src_server.py
chmod +x /usr/local/bin/src_server.py

if [ -f "${SCRIPT_DIR}/bin/pikvm_bridge.py" ]; then
    cp "${SCRIPT_DIR}/bin/pikvm_bridge.py" /usr/local/bin/pikvm_bridge.py
    chmod +x /usr/local/bin/pikvm_bridge.py
fi
if [ -f "${SCRIPT_DIR}/bin/src_flight_recorder.py" ]; then
    cp "${SCRIPT_DIR}/bin/src_flight_recorder.py" /usr/local/bin/src_flight_recorder.py
    chmod +x /usr/local/bin/src_flight_recorder.py
fi
if [ -f "${SCRIPT_DIR}/bin/src_wifi_watchdog.py" ]; then
    cp "${SCRIPT_DIR}/bin/src_wifi_watchdog.py" /usr/local/bin/src_wifi_watchdog.py
    chmod +x /usr/local/bin/src_wifi_watchdog.py
fi
echo -e "${GREEN}[+] Installed /usr/local/bin/src_server.py, flight recorder, and watchdog${NC}"

# 7. Configure USB OTG HID & Network
echo -e "${BLUE}[*] Configuring USB OTG Descriptors and Udev Rules...${NC}"
if [ -d /etc/kvmd ]; then
    cp "${SCRIPT_DIR}/configs/override.yaml" /etc/kvmd/override.yaml
    echo -e "${GREEN}[+] Updated /etc/kvmd/override.yaml${NC}"
fi

mkdir -p /etc/udev/rules.d
cp "${SCRIPT_DIR}/configs/99-kvmd-hid.rules" /etc/udev/rules.d/99-kvmd-hid.rules
udevadm control --reload-rules || true
udevadm trigger --subsystem-match=hidg || true

# 8. Deploy go2rtc Configuration
echo -e "${BLUE}[*] Configuring go2rtc...${NC}"
cp "${SCRIPT_DIR}/configs/go2rtc.yaml" /etc/go2rtc.yaml

# 9. Install and Enable Systemd Services
echo -e "${BLUE}[*] Installing systemd services...${NC}"
mkdir -p /etc/systemd/system

cp "${SCRIPT_DIR}/services/ustreamer-h264.service" /etc/systemd/system/ustreamer-h264.service
cp "${SCRIPT_DIR}/services/go2rtc.service" /etc/systemd/system/go2rtc.service
cp "${SCRIPT_DIR}/services/src-server.service" /etc/systemd/system/src-server.service
cp "${SCRIPT_DIR}/services/src-flight-recorder.service" /etc/systemd/system/src-flight-recorder.service
cp "${SCRIPT_DIR}/services/src-wifi-watchdog.service" /etc/systemd/system/src-wifi-watchdog.service
cp "${SCRIPT_DIR}/services/pikvm-mcp-rs.service" /etc/systemd/system/pikvm-mcp-rs.service

systemctl daemon-reload

echo -e "${BLUE}[*] Enabling and starting services...${NC}"
systemctl enable --now ustreamer-h264.service || true
systemctl enable --now go2rtc.service || true
systemctl enable --now src-server.service || true
systemctl enable --now src-flight-recorder.service || true
systemctl enable --now src-wifi-watchdog.service || true
if [ -x /usr/local/bin/pikvm-mcp-rs ]; then
    systemctl enable --now pikvm-mcp-rs.service || true
fi

if [ "$IS_PIKVM" = true ]; then
    systemctl restart kvmd-otg || true
    systemctl restart kvmd || true
fi

# 10. Verification Checks
echo -e "\n${CYAN}--- Running Diagnostics ---${NC}"

sleep 2

# Check video capture device
if [ -e /dev/video0 ]; then
    echo -e "${GREEN}[PASS] HDMI Video capture device detected: /dev/video0${NC}"
else
    echo -e "${YELLOW}[WARN] /dev/video0 not found. Check HDMI cable or CSI ribbon connection.${NC}"
fi

# Check USB HID gadgets
if [ -e /dev/hidg0 ] && [ -e /dev/hidg1 ]; then
    echo -e "${GREEN}[PASS] USB HID Gadgets active: /dev/hidg0 (keyboard), /dev/hidg1 (mouse)${NC}"
else
    echo -e "${YELLOW}[WARN] USB Gadgets (/dev/hidg*) not found yet. Ensure OTG is enabled in config.txt/kernel.${NC}"
fi

# Check HTTP service
if curl -s -f http://127.0.0.1:8080/api/status >/dev/null; then
    echo -e "${GREEN}[PASS] SRC Server running on port 8080 and answering health checks!${NC}"
else
    echo -e "${YELLOW}[INFO] SRC Server starting up... Check 'systemctl status src-server'${NC}"
fi

# 11. Lock down filesystem if PiKVM
if [ "$IS_PIKVM" = true ]; then
    echo -e "${YELLOW}[*] Remounting read-only (ro) for flash memory protection...${NC}"
    ro || mount -o remount,ro /
fi

echo -e "\n${GREEN}==============================================================================${NC}"
echo -e "${GREEN}   SUCCESS! This Raspberry Pi is now fully configured as an SRC Node!       ${NC}"
echo -e "${GREEN}==============================================================================${NC}"
echo -e "Web Dashboard:  http://$(hostname -I | awk '{print $1}'):8080/"
echo -e "AI MCP Server:  http://$(hostname -I | awk '{print $1}'):8080/mcp"
echo -e "Flight Diag:    http://$(hostname -I | awk '{print $1}'):8080/api/diag?format=json"
echo -e "Direct Video:   http://$(hostname -I | awk '{print $1}'):8080/api/snapshot"
echo -e "WebRTC Stream:  http://$(hostname -I | awk '{print $1}'):1984/"
echo -e "To connect Cloudflare Tunnel, see: ${SCRIPT_DIR}/configs/cloudflared-example.yml\n"
