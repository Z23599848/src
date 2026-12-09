use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};
use serde_json::{json, Value};
use tiny_http::{Header, Method, Response, Server, StatusCode};

const HID_KEYBOARD: &str = "/dev/hidg0";
const HID_MOUSE_ABS: &str = "/dev/hidg1";
const DEFAULT_SNAPSHOT_URL: &str = "http://127.0.0.1:8080/api/snapshot";

fn env_flag_allowed(name: &str, default: bool) -> bool {
    match std::env::var(name) {
        Ok(val) => {
            let v = val.trim().to_ascii_lowercase();
            if matches!(v.as_str(), "0" | "false" | "no" | "off") {
                false
            } else if matches!(v.as_str(), "1" | "true" | "yes" | "on") {
                true
            } else {
                default
            }
        }
        Err(_) => default,
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn bearer_authorized(auth_header: Option<&str>, expected_token: &str) -> bool {
    if expected_token.is_empty() {
        return true;
    }
    let Some(raw) = auth_header else {
        return false;
    };
    let trimmed = raw.trim();
    let Some(rest) = trimmed.strip_prefix("Bearer ").or_else(|| trimmed.strip_prefix("bearer ")) else {
        return false;
    };
    constant_time_eq(rest.trim().as_bytes(), expected_token.as_bytes())
}

// ==========================================
// USB HID KEYBOARD DRIVER
// ==========================================
fn send_keyboard_report(modifier: u8, key: u8) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .open(HID_KEYBOARD)
        .map_err(|e| format!("Cannot open {}: {}", HID_KEYBOARD, e))?;

    // Press
    let report_down = [modifier, 0, key, 0, 0, 0, 0, 0];
    file.write_all(&report_down).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;

    thread::sleep(Duration::from_millis(15));

    // Release
    let report_up = [0u8; 8];
    file.write_all(&report_up).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;

    thread::sleep(Duration::from_millis(10));
    Ok(())
}

fn char_to_hid(c: char) -> Option<(u8, u8)> {
    match c {
        'a'..='z' => Some((0, 0x04 + (c as u8 - b'a'))),
        'A'..='Z' => Some((0x02, 0x04 + (c as u8 - b'A'))),
        '1'..='9' => Some((0, 0x1E + (c as u8 - b'1'))),
        '0' => Some((0, 0x27)),
        '\n' => Some((0, 0x28)),
        '\t' => Some((0, 0x2B)),
        ' ' => Some((0, 0x2C)),
        '-' => Some((0, 0x2D)),
        '=' => Some((0, 0x2E)),
        '[' => Some((0, 0x2F)),
        ']' => Some((0, 0x30)),
        '\\' => Some((0, 0x31)),
        ';' => Some((0, 0x33)),
        '\'' => Some((0, 0x34)),
        '`' => Some((0, 0x35)),
        ',' => Some((0, 0x36)),
        '.' => Some((0, 0x37)),
        '/' => Some((0, 0x38)),
        '!' => Some((0x02, 0x1E)),
        '@' => Some((0x02, 0x1F)),
        '#' => Some((0x02, 0x20)),
        '$' => Some((0x02, 0x21)),
        '%' => Some((0x02, 0x22)),
        '^' => Some((0x02, 0x23)),
        '&' => Some((0x02, 0x24)),
        '*' => Some((0x02, 0x25)),
        '(' => Some((0x02, 0x26)),
        ')' => Some((0x02, 0x27)),
        '_' => Some((0x02, 0x2D)),
        '+' => Some((0x02, 0x2E)),
        '{' => Some((0x02, 0x2F)),
        '}' => Some((0x02, 0x30)),
        '|' => Some((0x02, 0x31)),
        ':' => Some((0x02, 0x33)),
        '"' => Some((0x02, 0x34)),
        '~' => Some((0x02, 0x35)),
        '<' => Some((0x02, 0x36)),
        '>' => Some((0x02, 0x37)),
        '?' => Some((0x02, 0x38)),
        _ => None,
    }
}

fn type_text_hid(text: &str) -> Result<(), String> {
    for c in text.chars() {
        if let Some((mod_byte, key_byte)) = char_to_hid(c) {
            send_keyboard_report(mod_byte, key_byte)?;
        }
    }
    Ok(())
}

fn press_named_key(key_name: &str) -> Result<(), String> {
    let lower = key_name.trim().to_lowercase();
    match lower.as_str() {
        "ctrl+alt+del" | "ctrl+alt+delete" => send_keyboard_report(0x05, 0x4C),
        "alt+tab" => send_keyboard_report(0x04, 0x2B),
        "win+r" | "super+r" => send_keyboard_report(0x08, 0x15),
        "ctrl+alt+t" => send_keyboard_report(0x05, 0x17),
        "ctrl+c" => send_keyboard_report(0x01, 0x06),
        "ctrl+v" => send_keyboard_report(0x01, 0x19),
        "ctrl+a" => send_keyboard_report(0x01, 0x04),
        "enter" | "return" => send_keyboard_report(0, 0x28),
        "esc" | "escape" => send_keyboard_report(0, 0x29),
        "backspace" => send_keyboard_report(0, 0x2A),
        "tab" => send_keyboard_report(0, 0x2B),
        "space" => send_keyboard_report(0, 0x2C),
        "up" | "arrowup" => send_keyboard_report(0, 0x52),
        "down" | "arrowdown" => send_keyboard_report(0, 0x51),
        "left" | "arrowleft" => send_keyboard_report(0, 0x50),
        "right" | "arrowright" => send_keyboard_report(0, 0x4F),
        "delete" => send_keyboard_report(0, 0x4C),
        "insert" => send_keyboard_report(0, 0x49),
        "home" => send_keyboard_report(0, 0x4A),
        "end" => send_keyboard_report(0, 0x4D),
        "pageup" => send_keyboard_report(0, 0x4B),
        "pagedown" => send_keyboard_report(0, 0x4E),
        "f1" => send_keyboard_report(0, 0x3A),
        "f2" => send_keyboard_report(0, 0x3B),
        "f3" => send_keyboard_report(0, 0x3C),
        "f4" => send_keyboard_report(0, 0x3D),
        "f5" => send_keyboard_report(0, 0x3E),
        "f6" => send_keyboard_report(0, 0x3F),
        "f7" => send_keyboard_report(0, 0x40),
        "f8" => send_keyboard_report(0, 0x41),
        "f9" => send_keyboard_report(0, 0x42),
        "f10" => send_keyboard_report(0, 0x43),
        "f11" => send_keyboard_report(0, 0x44),
        "f12" => send_keyboard_report(0, 0x45),
        "win" | "super" => send_keyboard_report(0x08, 0),
        _ => {
            if lower.len() == 1 {
                if let Some((m, k)) = char_to_hid(lower.chars().next().unwrap()) {
                    return send_keyboard_report(m, k);
                }
            }
            Err(format!("Unknown key name: {}", key_name))
        }
    }
}

// ==========================================
// USB HID MOUSE DRIVER (Absolute 7-Byte)
// ==========================================
fn scale_coord(norm_val: i32) -> u16 {
    let clamped = norm_val.clamp(0, 1000) as f32;
    ((clamped / 1000.0) * 32767.0).round() as u16
}

fn send_mouse_report(buttons: u8, x_norm: i32, y_norm: i32) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .open(HID_MOUSE_ABS)
        .map_err(|e| format!("Cannot open {}: {}", HID_MOUSE_ABS, e))?;

    let x = scale_coord(x_norm);
    let y = scale_coord(y_norm);

    let x_bytes = x.to_le_bytes();
    let y_bytes = y.to_le_bytes();

    // 7-byte report: [buttons, x_lo, x_hi, y_lo, y_hi, wheel, pan]
    let report = [buttons, x_bytes[0], x_bytes[1], y_bytes[0], y_bytes[1], 0, 0];
    file.write_all(&report).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    Ok(())
}

fn mouse_click(button: &str, x: i32, y: i32, double_click: bool) -> Result<(), String> {
    let btn_mask = match button.to_lowercase().as_str() {
        "right" => 0x02,
        "middle" => 0x04,
        _ => 0x01,
    };

    let clicks = if double_click { 2 } else { 1 };
    for _ in 0..clicks {
        send_mouse_report(btn_mask, x, y)?;
        thread::sleep(Duration::from_millis(30));
        send_mouse_report(0, x, y)?;
        if double_click {
            thread::sleep(Duration::from_millis(50));
        }
    }
    Ok(())
}

// ==========================================
// SCREENSHOT ENGINE
// ==========================================
fn fetch_screenshot_base64() -> Result<String, String> {
    let snapshot_url = std::env::var("SNAPSHOT_URL").unwrap_or_else(|_| DEFAULT_SNAPSHOT_URL.to_string());
    let resp = ureq::get(&snapshot_url)
        .timeout(Duration::from_secs(3))
        .call()
        .map_err(|e| format!("Failed to fetch snapshot from {}: {}", snapshot_url, e))?;

    let mut bytes = Vec::new();
    resp.into_reader()
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed to read snapshot bytes: {}", e))?;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    Ok(STANDARD.encode(&bytes))
}

// ==========================================
// TARGET DISCOVERY & SSH PROBE
// ==========================================
fn discover_target() -> (Option<String>, Option<String>, bool, bool) {
    let mut target_ip = None;
    let mut hostname = None;

    for lease_file in &["/run/kvmd/dnsmasq.lease", "/var/lib/misc/dnsmasq.leases"] {
        if let Ok(content) = fs::read_to_string(lease_file) {
            for line in content.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 4 && parts[2].starts_with("172.30.30.") {
                    target_ip = Some(parts[2].to_string());
                    hostname = Some(parts[3].to_string());
                    break;
                }
            }
        }
        if target_ip.is_some() {
            break;
        }
    }

    if target_ip.is_none() {
        if let Ok(output) = Command::new("ip").args(&["-4", "neigh", "show", "dev", "usb0"]).output() {
            let out_str = String::from_utf8_lossy(&output.stdout);
            for line in out_str.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if !parts.is_empty() && parts[0].starts_with("172.30.30.") {
                    target_ip = Some(parts[0].to_string());
                    break;
                }
            }
        }
    }

    let mut port_22_open = false;
    let mut ssh_authed = false;

    if let Some(ref ip) = target_ip {
        let addr = format!("{}:22", ip);
        if let Ok(parsed) = addr.parse() {
            if TcpStream::connect_timeout(&parsed, Duration::from_millis(800)).is_ok() {
                port_22_open = true;

                let auth_check = Command::new("ssh")
                    .args(&[
                        "-o", "BatchMode=yes",
                        "-o", "ConnectTimeout=1",
                        "-o", "StrictHostKeyChecking=no",
                        &format!("root@{}", ip),
                        "echo ok",
                    ])
                    .output();

                if let Ok(out) = auth_check {
                    if out.status.success() {
                        ssh_authed = true;
                    }
                }
            }
        }
    }

    (target_ip, hostname, port_22_open, ssh_authed)
}

fn get_system_state() -> Value {
    let temp = fs::read_to_string("/sys/class/thermal/thermal_zone0/temp")
        .ok()
        .and_then(|s| s.trim().parse::<f32>().ok())
        .map(|t| (t / 1000.0 * 10.0).round() / 10.0)
        .unwrap_or(0.0);

    let hdmi_connected = Path::new("/dev/video0").exists();
    let hid_ready = Path::new(HID_KEYBOARD).exists() && Path::new(HID_MOUSE_ABS).exists();
    let (target_ip, hostname, port_22_open, ssh_authed) = discover_target();

    let (recommended_mode, description) = if ssh_authed {
        ("headless_ssh", "Target machine has active passwordless SSH. Use 'exec_target_command' for fast headless control.")
    } else if port_22_open {
        ("ssh_auth_needed", "Target machine has port 22 open but SSH key is not authorized yet. Inject Pi key or log in.")
    } else if target_ip.is_some() {
        ("hardware_bootstrap_needed", "Target detected on USB Ethernet but SSH is not running. Use 'type_text' (Ctrl+Alt+T / Win+R) and 'take_screenshot' to bootstrap SSH.")
    } else {
        ("target_disconnected", "No target machine detected on USB. Plug bridge into target USB to establish connection.")
    };

    json!({
        "bridge": {
            "status": "online",
            "temp_c": temp,
            "hdmi_capture_ready": hdmi_connected,
            "usb_hid_ready": hid_ready,
            "mcp_version": "2024-11-05",
            "implementation": "pikvm-mcp-rs (Rust Native Dual-Node)"
        },
        "target": {
            "connected": target_ip.is_some(),
            "ip": target_ip,
            "hostname": hostname,
            "port_22_open": port_22_open,
            "ssh_ready": ssh_authed,
            "recommended_mode": recommended_mode,
            "guidance": description
        }
    })
}

// ==========================================
// COMMAND EXECUTION ENGINES
// ==========================================
fn exec_target(command: &str, user: &str, timeout_secs: u64) -> Value {
    if !env_flag_allowed("SRC_ALLOW_TARGET_EXEC", true) {
        return json!({
            "isError": true,
            "content": [{
                "type": "text",
                "text": "Blocked: target shell execution is disabled (SRC_ALLOW_TARGET_EXEC=false)."
            }]
        });
    }

    let (target_ip, _, port_22_open, _) = discover_target();

    let ip = match target_ip {
        Some(ip) => ip,
        None => {
            return json!({
                "isError": true,
                "content": [{
                    "type": "text",
                    "text": "ERROR: No target machine detected on USB bus (172.30.30.x). Ensure bridge USB is plugged into target machine, or use 'type_text'/'take_screenshot' for hardware fallback."
                }]
            });
        }
    };

    if !port_22_open {
        return json!({
            "isError": true,
            "content": [{
                "type": "text",
                "text": format!("ERROR: Port 22 (SSH) is not running on target machine ({}) yet. Target machine must be bootstrapped first: use hardware HID tools ('type_text', 'press_key') and 'take_screenshot' to enable SSH.", ip)
            }]
        });
    }

    let t0 = Instant::now();
    let destination = format!("{}@{}", user, ip);

    let output = Command::new("ssh")
        .args(&[
            "-o", "BatchMode=yes",
            "-o", &format!("ConnectTimeout={}", timeout_secs.min(5)),
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=/dev/null",
            "-q",
            &destination,
            command,
        ])
        .output();

    let duration_ms = t0.elapsed().as_millis();

    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            let code = out.status.code().unwrap_or(-1);

            let res_json = json!({
                "target_ip": ip,
                "user": user,
                "exit_code": code,
                "duration_ms": duration_ms,
                "stdout": stdout,
                "stderr": stderr
            });

            json!({
                "content": [{
                    "type": "text",
                    "text": serde_json::to_string_pretty(&res_json).unwrap()
                }]
            })
        }
        Err(e) => {
            json!({
                "isError": true,
                "content": [{
                    "type": "text",
                    "text": format!("SSH command execution failed: {}", e)
                }]
            })
        }
    }
}

fn exec_bridge(command: &str) -> Value {
    if !env_flag_allowed("SRC_ALLOW_BRIDGE_EXEC", true) {
        return json!({
            "isError": true,
            "content": [{
                "type": "text",
                "text": "Blocked: bridge shell execution is disabled (SRC_ALLOW_BRIDGE_EXEC=false)."
            }]
        });
    }

    let t0 = Instant::now();
    let output = Command::new("sh").args(&["-c", command]).output();
    let duration_ms = t0.elapsed().as_millis();

    match output {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).to_string();
            let code = out.status.code().unwrap_or(-1);

            let res_json = json!({
                "node": "bridge (pi)",
                "exit_code": code,
                "duration_ms": duration_ms,
                "stdout": stdout,
                "stderr": stderr
            });

            json!({
                "content": [{
                    "type": "text",
                    "text": serde_json::to_string_pretty(&res_json).unwrap()
                }]
            })
        }
        Err(e) => {
            json!({
                "isError": true,
                "content": [{
                    "type": "text",
                    "text": format!("Bridge execution failed: {}", e)
                }]
            })
        }
    }
}

fn get_bridge_pubkey() -> Value {
    let key_paths = ["/root/.ssh/id_ed25519.pub", "/root/.ssh/id_rsa.pub"];
    for p in &key_paths {
        if let Ok(content) = fs::read_to_string(p) {
            return json!({
                "content": [{
                    "type": "text",
                    "text": json!({
                        "key_path": p,
                        "public_key": content.trim()
                    }).to_string()
                }]
            });
        }
    }

    json!({
        "isError": true,
        "content": [{
            "type": "text",
            "text": "No public key found in /root/.ssh/."
        }]
    })
}

// ==========================================
// MCP PROTOCOL ENGINE (JSON-RPC 2.0)
// ==========================================
fn handle_mcp_request(req_val: &Value) -> Value {
    let id = req_val.get("id").cloned().unwrap_or(Value::Null);
    let method = req_val.get("method").and_then(|m| m.as_str()).unwrap_or("");

    match method {
        "initialize" => {
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "pikvm-mcp-rs",
                        "version": "2.0.0 (Dual-Node Autonomous)"
                    }
                }
            })
        }
        "notifications/initialized" => {
            json!({"jsonrpc": "2.0", "result": null})
        }
        "ping" => {
            json!({"jsonrpc": "2.0", "id": id, "result": {}})
        }
        "tools/list" => {
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "tools": [
                        {
                            "name": "get_system_state",
                            "description": "Inspect the complete two-node KVM state: Bridge health (HDMI capture, USB gadget) and Target Machine status (discovered IP on usb0, SSH port 22, passwordless auth status, and recommended operating mode: headless_ssh vs hardware_bootstrap_needed).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        },
                        {
                            "name": "exec_target_command",
                            "description": "Execute a fast headless shell command directly on the connected target machine over the USB-Ethernet bridge. Returns stdout, stderr, and exit_code without needing screenshot processing. Requires SSH to be bootstrapped first.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "command": {
                                        "type": "string",
                                        "description": "The bash/shell command to execute on the target machine"
                                    },
                                    "user": {
                                        "type": "string",
                                        "description": "User to execute as on target machine ('root' or local user)",
                                        "default": "root"
                                    },
                                    "timeout_sec": {
                                        "type": "integer",
                                        "description": "Timeout in seconds",
                                        "default": 30
                                    }
                                },
                                "required": ["command"]
                            }
                        },
                        {
                            "name": "exec_bridge_command",
                            "description": "Execute a maintenance shell command directly on the Raspberry Pi KVM bridge itself (e.g. Wi-Fi configuration, video streamer management, mount changes, diagnostics).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "command": {
                                        "type": "string",
                                        "description": "The command to execute on the bridge (Pi)"
                                    }
                                },
                                "required": ["command"]
                            }
                        },
                        {
                            "name": "get_bridge_public_key",
                            "description": "Retrieve the Raspberry Pi bridge's SSH public key so it can be authorized on newly attached target machines.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        },
                        {
                            "name": "take_screenshot",
                            "description": "Capture a live screenshot from the target computer's HDMI output. Used for initial target perception before SSH is available, or for visual verification.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "format": {
                                        "type": "string",
                                        "enum": ["jpeg"],
                                        "default": "jpeg"
                                    }
                                }
                            }
                        },
                        {
                            "name": "type_text",
                            "description": "Type a UTF-8 text string directly into the target machine using the hardware USB HID keyboard.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "text": {
                                        "type": "string",
                                        "description": "The text to type"
                                    }
                                },
                                "required": ["text"]
                            }
                        },
                        {
                            "name": "press_key",
                            "description": "Send a keyboard hotkey or special key (e.g. 'ctrl+alt+t', 'win+r', 'enter', 'esc', 'tab', 'backspace', 'ctrl+alt+del', 'ctrl+c').",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "key": {
                                        "type": "string",
                                        "description": "Name of the key or shortcut to press"
                                    }
                                },
                                "required": ["key"]
                            }
                        },
                        {
                            "name": "mouse_click",
                            "description": "Click the mouse at normalized screen coordinates (0-1000). (0,0) is top-left, (1000,1000) is bottom-right.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "x": { "type": "integer", "minimum": 0, "maximum": 1000, "default": 500 },
                                    "y": { "type": "integer", "minimum": 0, "maximum": 1000, "default": 500 },
                                    "button": { "type": "string", "enum": ["left", "right", "middle"], "default": "left" },
                                    "double_click": { "type": "boolean", "default": false }
                                }
                            }
                        },
                        {
                            "name": "mouse_move",
                            "description": "Move the absolute mouse cursor to normalized screen coordinates (0-1000).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "x": { "type": "integer", "minimum": 0, "maximum": 1000 },
                                    "y": { "type": "integer", "minimum": 0, "maximum": 1000 }
                                },
                                "required": ["x", "y"]
                            }
                        },
                        {
                            "name": "get_target_status",
                            "description": "Legacy alias for get_system_state.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        }
                    ]
                }
            })
        }
        "tools/call" => {
            let params = req_val.get("params").cloned().unwrap_or(Value::Null);
            let name = params.get("name").and_then(|n| n.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));

            let result = match name {
                "get_system_state" | "get_target_status" => {
                    let state = get_system_state();
                    json!({
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&state).unwrap() }]
                    })
                }
                "exec_target_command" => {
                    let cmd = args.get("command").and_then(|c| c.as_str()).unwrap_or("");
                    let user = args.get("user").and_then(|u| u.as_str()).unwrap_or("root");
                    let timeout = args.get("timeout_sec").and_then(|t| t.as_u64()).unwrap_or(30);
                    exec_target(cmd, user, timeout)
                }
                "exec_bridge_command" => {
                    let cmd = args.get("command").and_then(|c| c.as_str()).unwrap_or("");
                    exec_bridge(cmd)
                }
                "get_bridge_public_key" => {
                    get_bridge_pubkey()
                }
                "take_screenshot" => {
                    match fetch_screenshot_base64() {
                        Ok(b64) => {
                            json!({
                                "content": [
                                    {
                                        "type": "image",
                                        "data": b64,
                                        "mimeType": "image/jpeg"
                                    }
                                ]
                            })
                        }
                        Err(e) => {
                            json!({
                                "isError": true,
                                "content": [{ "type": "text", "text": format!("Screenshot failed: {}", e) }]
                            })
                        }
                    }
                }
                "type_text" => {
                    let text = args.get("text").and_then(|t| t.as_str()).unwrap_or("");
                    match type_text_hid(text) {
                        Ok(_) => json!({
                            "content": [{ "type": "text", "text": format!("Successfully typed {} characters into target machine.", text.len()) }]
                        }),
                        Err(e) => json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": format!("Failed to type text: {}", e) }]
                        }),
                    }
                }
                "press_key" => {
                    let key = args.get("key").and_then(|k| k.as_str()).unwrap_or("");
                    match press_named_key(key) {
                        Ok(_) => json!({
                            "content": [{ "type": "text", "text": format!("Successfully pressed key '{}' on target machine.", key) }]
                        }),
                        Err(e) => json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": format!("Failed to press key '{}': {}", key, e) }]
                        }),
                    }
                }
                "mouse_click" => {
                    let x = args.get("x").and_then(|v| v.as_i64()).unwrap_or(500) as i32;
                    let y = args.get("y").and_then(|v| v.as_i64()).unwrap_or(500) as i32;
                    let button = args.get("button").and_then(|b| b.as_str()).unwrap_or("left");
                    let double = args.get("double_click").and_then(|d| d.as_bool()).unwrap_or(false);

                    match mouse_click(button, x, y, double) {
                        Ok(_) => json!({
                            "content": [{ "type": "text", "text": format!("Mouse clicked (button={}, x={}, y={}, double_click={})", button, x, y, double) }]
                        }),
                        Err(e) => json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": format!("Failed mouse click: {}", e) }]
                        }),
                    }
                }
                "mouse_move" => {
                    let x = args.get("x").and_then(|v| v.as_i64()).unwrap_or(500) as i32;
                    let y = args.get("y").and_then(|v| v.as_i64()).unwrap_or(500) as i32;

                    match send_mouse_report(0, x, y) {
                        Ok(_) => json!({
                            "content": [{ "type": "text", "text": format!("Mouse moved to coordinates (x={}, y={})", x, y) }]
                        }),
                        Err(e) => json!({
                            "isError": true,
                            "content": [{ "type": "text", "text": format!("Failed to move mouse: {}", e) }]
                        }),
                    }
                }
                _ => {
                    json!({
                        "isError": true,
                        "content": [{ "type": "text", "text": format!("Unknown tool: {}", name) }]
                    })
                }
            };

            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": result
            })
        }
        _ => {
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": {
                    "code": -32601,
                    "message": format!("Method not found: {}", method)
                }
            })
        }
    }
}

fn main() {
    let addr = std::env::var("MCP_ADDR").unwrap_or_else(|_| "127.0.0.1:8082".to_string());
    let expected_token = std::env::var("MCP_API_TOKEN").unwrap_or_default().trim().to_string();

    println!("[pikvm-mcp-rs] Rust Native Dual-Node MCP Daemon running on http://{}", addr);
    println!("[pikvm-mcp-rs] Endpoint: POST /mcp | Protocol: Model Context Protocol 2024-11-05");
    if !expected_token.is_empty() {
        println!("[pikvm-mcp-rs] Bearer authentication enabled via MCP_API_TOKEN");
    }

    let server = match Server::http(&addr) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[!] FATAL: Failed to bind to {}: {}", addr, e);
            std::process::exit(1);
        }
    };

    for mut request in server.incoming_requests() {
        let path = request.url().to_string();
        let method = request.method().clone();

        if method == Method::Options {
            let mut resp = Response::empty(StatusCode(204));
            resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
            resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"POST, GET, OPTIONS"[..]).unwrap());
            resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Content-Type, Authorization"[..]).unwrap());
            let _ = request.respond(resp);
            continue;
        }

        if path == "/mcp" || path == "/" {
            if method == Method::Post {
                let auth_header = request
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("Authorization"))
                    .map(|h| h.value.as_str());

                if !bearer_authorized(auth_header, &expected_token) {
                    let err_resp = json!({
                        "jsonrpc": "2.0",
                        "id": null,
                        "error": { "code": -32001, "message": "Unauthorized: valid Bearer token required" }
                    });
                    let mut resp = Response::from_string(err_resp.to_string()).with_status_code(StatusCode(401));
                    resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap());
                    let _ = request.respond(resp);
                    continue;
                }

                let mut body = String::new();
                if let Err(e) = request.as_reader().read_to_string(&mut body) {
                    let resp = Response::from_string(format!("Read error: {}", e)).with_status_code(StatusCode(400));
                    let _ = request.respond(resp);
                    continue;
                }

                let req_json: Value = match serde_json::from_str(&body) {
                    Ok(v) => v,
                    Err(e) => {
                        let err_resp = json!({
                            "jsonrpc": "2.0",
                            "id": null,
                            "error": { "code": -32700, "message": format!("Parse error: {}", e) }
                        });
                        let mut resp = Response::from_string(err_resp.to_string()).with_status_code(StatusCode(400));
                        resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap());
                        let _ = request.respond(resp);
                        continue;
                    }
                };

                let resp_json = handle_mcp_request(&req_json);
                let resp_str = resp_json.to_string();

                let mut resp = Response::from_string(resp_str).with_status_code(StatusCode(200));
                resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap());
                resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(resp);
            } else {
                let mut resp = Response::from_string("PiKVM Rust MCP Server (POST /mcp)").with_status_code(StatusCode(200));
                resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(resp);
            }
        } else {
            let mut resp = Response::from_string("Not Found").with_status_code(StatusCode(404));
            resp.add_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
            let _ = request.respond(resp);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_constant_time_bearer_auth() {
        assert!(bearer_authorized(None, ""));
        assert!(!bearer_authorized(None, "secret-token"));
        assert!(!bearer_authorized(Some("Bearer wrong"), "secret-token"));
        assert!(bearer_authorized(Some("Bearer secret-token"), "secret-token"));
        assert!(bearer_authorized(Some("bearer   secret-token "), "secret-token"));
    }

    #[test]
    fn test_scale_coord_bounds() {
        assert_eq!(scale_coord(-10), 0);
        assert_eq!(scale_coord(0), 0);
        assert_eq!(scale_coord(1000), 32767);
        assert_eq!(scale_coord(1500), 32767);
    }

    #[test]
    fn test_tools_list_exposes_10_tools() {
        let req = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"});
        let resp = handle_mcp_request(&req);
        let tools = resp["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 10);
    }
}
