# PiKVM Agent Bridge

This folder contains a small local HTTP bridge for exposing a narrow PiKVM control surface to an authorized operator agent without handing the agent your raw PiKVM credentials.

## Security first

Do not keep PiKVM exposed to the public internet with `admin/admin`.

Before using this bridge:

1. Change the PiKVM web/API password and the Linux `root` password.
2. Prefer private access such as Tailscale or another VPN instead of a public tunnel.
3. Keep this bridge bound to `127.0.0.1` and give the agent only the bridge bearer token.
4. Leave `PIKVM_ALLOW_POWER=false` unless you truly need ATX power control.

## Files

- `server.mjs`: bridge server using only built-in Node modules
- `.env.example`: sample configuration
- `openapi.json`: lightweight contract for agent tooling

## Start

Use Node.js 22 or newer. PowerShell example:

```powershell
$env:PIKVM_BASE_URL = "https://pikvm.your-private-domain-or-ts.net"
$env:PIKVM_USERNAME = "admin"
$env:PIKVM_PASSWORD = "replace-me"
$env:BRIDGE_TOKEN = "replace-with-a-long-random-secret"
node .\pikvm-agent-bridge\server.mjs
```

Set `BRIDGE_RATE_LIMIT_RPM=0` to disable rate limiting; bearer authentication remains required. Otherwise the default is 60 authenticated requests per minute. Invalid or negative limits are rejected at startup. Ports must be between 1 and 65535, and text limits and upstream timeouts must be positive integers.

If you enable PiKVM 2FA and still want unattended API access, also set:

```powershell
$env:PIKVM_TOTP_SECRET = "BASE32SECRET"
```

## Example calls

Readiness (checks PiKVM connectivity and authentication):

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health'
```

Type text:

```powershell
$headers = @{ Authorization = "Bearer $env:BRIDGE_TOKEN" }
$body = @{ text = "hello from the bridge`n" } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8787/type' -Headers $headers -ContentType 'application/json' -Body $body
```

Text is sent exactly as supplied, including indentation, trailing spaces, and newlines. A newline can submit a terminal command, so include one only when intended. Empty strings are rejected; whitespace-only strings are supported. `BRIDGE_MAX_TEXT_CHARS` applies to the original, untrimmed string.

OCR:

```powershell
$body = @{ langs = @('eng'); left = 0; top = 0; right = 1000; bottom = 150 } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8787/ocr' -Headers $headers -ContentType 'application/json' -Body $body
```

Snapshot:

```powershell
Invoke-WebRequest -Uri 'http://127.0.0.1:8787/snapshot' -Headers $headers -OutFile 'snapshot.jpg'
```

Shortcuts release every attempted key in reverse order even when an upstream request fails. If a release fails, the bridge also attempts an HID reset. A response containing `details.hid_cleanup_failed=true` means that reset failed too; verify the device state before continuing.

## Tests

```powershell
cd pikvm-agent-bridge
npm test
```

The suite uses local mock PiKVM servers. It does not require hardware or contact an external API, and covers exact text payloads, shortcut cleanup failures, authentication, and disabled rate limiting.

## Agent handoff

Give the operator agent:

- the local bridge base URL, such as `http://127.0.0.1:8787`
- the bridge bearer token
- `openapi.json`

Do not give it the original PiKVM password or a public PiKVM URL.
