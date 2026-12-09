#!/usr/bin/env python3
"""SRC Wi-Fi, Default Route, NTP Clock-Skew & Cloudflare Tunnel Watchdog."""

import datetime
import subprocess
import time


def run_cmd(cmd: str) -> str:
    try:
        return subprocess.check_output(
            cmd, shell=True, stderr=subprocess.STDOUT, timeout=10
        ).decode("utf-8", errors="ignore")
    except Exception:
        return ""


def sync_time_if_skewed() -> None:
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if now < datetime.datetime(2026, 11, 1):
        print(f"[Watchdog] Clock skew detected ({now}). Attempting HTTP date recovery...")
        for ip in ["1.1.1.1", "192.168.0.1"]:
            out = run_cmd(f"curl -sI --connect-timeout 2 http://{ip} | grep -i '^date:'")
            if "Date:" in out or "date:" in out:
                date_str = out.strip().split(":", 1)[1].strip()
                if date_str:
                    print(f"[Watchdog] Setting system clock from HTTP header: {date_str}")
                    run_cmd(f'date -s "{date_str}"')
                    run_cmd("systemctl restart systemd-resolved")
                    run_cmd("systemctl restart cloudflared")
                    break


def main() -> None:
    print("Starting SRC Wi-Fi & Cloudflare Watchdog with Auto-TimeSync...")
    wifi_fail_count = 0
    route_fail_count = 0

    while True:
        try:
            sync_time_if_skewed()
            run_cmd("iw dev wlan0 set power_save off")

            status = run_cmd("wpa_cli -i wlan0 status")
            is_completed = "wpa_state=COMPLETED" in status

            if not is_completed:
                wifi_fail_count += 1
                route_fail_count = 0
                if wifi_fail_count >= 3:
                    print(f"Wi-Fi not connected (fail_count={wifi_fail_count}). Reassociating...")
                    run_cmd("wpa_cli -i wlan0 reassociate")
                if wifi_fail_count >= 8:
                    print("Wi-Fi stuck. Restarting wpa_supplicant...")
                    run_cmd("systemctl restart wpa_supplicant@wlan0")
                    wifi_fail_count = 0
            else:
                wifi_fail_count = 0
                routes = run_cmd("ip route")
                if "default via" not in routes:
                    route_fail_count += 1
                    if route_fail_count >= 4:
                        print("Default route missing for >30s, reconfiguring network...")
                        run_cmd("networkctl reconfigure wlan0")
                        route_fail_count = 0
                else:
                    route_fail_count = 0

                cf_status = run_cmd("systemctl is-active cloudflared").strip()
                if cf_status not in ["active", "activating"]:
                    print(f"Cloudflared is {cf_status}, restarting...")
                    run_cmd("systemctl restart cloudflared")
        except Exception:
            pass
        time.sleep(8)


if __name__ == "__main__":
    main()
