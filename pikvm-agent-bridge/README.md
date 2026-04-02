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

PowerShell example:

```powershell
$env:PIKVM_BASE_URL = "https://pikvm.your-private-domain-or-ts.net"
$env:PIKVM_USERNAME = "admin"
$env:PIKVM_PASSWORD = "replace-me"
$env:BRIDGE_TOKEN = "replace-with-a-long-random-secret"
node .\pikvm-agent-bridge\server.mjs
```

If you enable PiKVM 2FA and still want unattended API access, also set:

```powershell
$env:PIKVM_TOTP_SECRET = "BASE32SECRET"
```

## Example calls

Health:

```powershell
curl.exe http://127.0.0.1:8787/health
```

Type text:

```powershell
curl.exe -X POST http://127.0.0.1:8787/type ^
  -H "Authorization: Bearer replace-with-a-long-random-secret" ^
  -H "Content-Type: application/json" ^
  --data "{\"text\":\"hello from the bridge\"}"
```

OCR:

```powershell
curl.exe -X POST http://127.0.0.1:8787/ocr ^
  -H "Authorization: Bearer replace-with-a-long-random-secret" ^
  -H "Content-Type: application/json" ^
  --data "{\"langs\":[\"eng\"],\"left\":0,\"top\":0,\"right\":1000,\"bottom\":150}"
```

Snapshot:

```powershell
curl.exe http://127.0.0.1:8787/snapshot ^
  -H "Authorization: Bearer replace-with-a-long-random-secret" ^
  --output snapshot.jpg
```

## Agent handoff

Give the operator agent:

- the local bridge base URL, such as `http://127.0.0.1:8787`
- the bridge bearer token
- `openapi.json`

Do not give it the original PiKVM password or a public PiKVM URL.
