import subprocess, time, json, os, datetime

PERSISTENT_LOG = "/var/lib/kvmd/pst/src_flight_recorder.log"
MEMORY_LOG = "/var/log/src_flight_recorder.log"
STATE_FILE = "/run/src_diag_state.json"
GATEWAY_IP = os.environ.get("SRC_GATEWAY_IP", "192.168.0.1")

def run_cmd(cmd, timeout=3):
    try:
        return subprocess.check_output(cmd, shell=True, stderr=subprocess.STDOUT, timeout=timeout).decode('utf-8', errors='ignore').strip()
    except Exception:
        return ''

def decode_throttled(hex_str):
    try:
        val = int(hex_str.replace('throttled=', ''), 16)
        issues = []
        if val & 0x1: issues.append("UNDERVOLTAGE_NOW")
        if val & 0x2: issues.append("ARM_FREQ_CAPPED_NOW")
        if val & 0x4: issues.append("THROTTLED_NOW")
        if val & 0x8: issues.append("SOFT_TEMP_LIMIT_NOW")
        if val & 0x10000: issues.append("UNDERVOLTAGE_OCCURRED")
        if val & 0x20000: issues.append("ARM_FREQ_CAPPED_OCCURRED")
        if val & 0x40000: issues.append("THROTTLED_OCCURRED")
        if val & 0x80000: issues.append("SOFT_TEMP_LIMIT_OCCURRED")
        return issues if issues else ["HEALTHY"]
    except Exception:
        return ["UNKNOWN"]

def append_persistent_log(entry_str):
    # Append to memory log
    try:
        with open(MEMORY_LOG, "a", encoding="utf-8") as f:
            f.write(entry_str + "\n")
    except Exception:
        pass

    # Append to persistent PST partition
    try:
        run_cmd("mount -o remount,rw /var/lib/kvmd/pst")
        with open(PERSISTENT_LOG, "a", encoding="utf-8") as f:
            f.write(entry_str + "\n")
        run_cmd("mount -o remount,ro /var/lib/kvmd/pst")
    except Exception:
        pass

def main():
    print("[FlightRecorder] Starting SRC Automatic Diagnostic Flight Recorder...")
    boot_header = f"\n=======================================================\n=== NEW BOOT / FLIGHT RECORDER START: {datetime.datetime.now(datetime.timezone.utc).isoformat()} ===\n======================================================="
    append_persistent_log(boot_header)
    
    last_state = {}
    loop_count = 0

    while True:
        try:
            now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
            throttled_raw = run_cmd('vcgencmd get_throttled')
            voltage_flags = decode_throttled(throttled_raw)
            temp = run_cmd('vcgencmd measure_temp').replace('temp=', '')
            
            # Wi-Fi status
            wpa_out = run_cmd('wpa_cli -i wlan0 status')
            wpa_state = "UNKNOWN"
            wlan_ip = "NONE"
            ssid = "NONE"
            for line in wpa_out.splitlines():
                if line.startswith('wpa_state='): wpa_state = line.split('=', 1)[1]
                elif line.startswith('ip_address='): wlan_ip = line.split('=', 1)[1]
                elif line.startswith('ssid='): ssid = line.split('=', 1)[1]

            # iw link metrics
            iw_out = run_cmd('iw dev wlan0 link')
            signal = "N/A"
            rx_rate = "N/A"
            tx_rate = "N/A"
            for line in iw_out.splitlines():
                line = line.strip()
                if line.startswith('signal:'): signal = line.split(':', 1)[1].strip()
                elif line.startswith('rx bitrate:'): rx_rate = line.split(':', 1)[1].strip()
                elif line.startswith('tx bitrate:'): tx_rate = line.split(':', 1)[1].strip()

            # Pings
            ping_router = "PASS" if subprocess.run(f"ping -c 1 -W 1 {GATEWAY_IP}", shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0 else "FAIL"
            ping_wan = "PASS" if subprocess.run("ping -c 1 -W 1 1.1.1.1", shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0 else "FAIL"
            dns_resolve = "PASS" if subprocess.run("resolvectl query google.com", shell=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0 else "FAIL"
            
            # Cloudflared
            cf_status = run_cmd('systemctl is-active cloudflared')
            
            # Construct state dict
            current_state = {
                "timestamp": now_iso,
                "voltage_health": voltage_flags,
                "temperature": temp,
                "wpa_state": wpa_state,
                "ssid": ssid,
                "wlan_ip": wlan_ip,
                "signal": signal,
                "rx_rate": rx_rate,
                "tx_rate": tx_rate,
                "ping_router": ping_router,
                "ping_wan": ping_wan,
                "dns_resolve": dns_resolve,
                "cloudflared": cf_status
            }
            
            # Write to /run/src_diag_state.json for web API
            with open(STATE_FILE, "w", encoding="utf-8") as f:
                json.dump(current_state, f)

            # Detect changes or errors
            has_error = (
                wpa_state != "COMPLETED" or
                ping_router != "PASS" or
                ping_wan != "PASS" or
                dns_resolve != "PASS" or
                cf_status != "active" or
                "UNDERVOLTAGE_NOW" in voltage_flags or
                "UNDERVOLTAGE_OCCURRED" in voltage_flags or
                rx_rate == "1.0 MBit/s"
            )
            
            state_changed = (
                wpa_state != last_state.get('wpa_state') or
                wlan_ip != last_state.get('wlan_ip') or
                ping_router != last_state.get('ping_router') or
                ping_wan != last_state.get('ping_wan') or
                dns_resolve != last_state.get('dns_resolve') or
                cf_status != last_state.get('cloudflared') or
                voltage_flags != last_state.get('voltage_health')
            )
            
            # Log on changes, every 6th cycle (30s), or on critical error
            if state_changed or (has_error and loop_count % 2 == 0) or loop_count % 6 == 0:
                prefix = "[ALERT]" if has_error else "[INFO]"
                log_line = (
                    f"[{now_iso}] {prefix} Wi-Fi:{wpa_state}({ssid}) IP:{wlan_ip} Sig:{signal} "
                    f"RX:{rx_rate} TX:{tx_rate} | PingGW:{ping_router} PingWAN:{ping_wan} "
                    f"DNS:{dns_resolve} | CF:{cf_status} | Pwr:{','.join(voltage_flags)} Temp:{temp}"
                )
                print(log_line)
                append_persistent_log(log_line)
                
            last_state = current_state
            loop_count += 1
        except Exception as e:
            print(f"[FlightRecorder Error]: {e}")
            
        time.sleep(5)

if __name__ == "__main__":
    main()
