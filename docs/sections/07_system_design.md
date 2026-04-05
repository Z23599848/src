# 6. System Architecture and Design

## 6.1 Architectural Overview

The Semantic Remote Control system is a five-layer vertical stack where each layer shields higher layers from the complexity and risk of the layer below.

```
┌─────────────────────────────────────────────────────────────┐
│  Layer 5 │  LLM Client (Claude Desktop / OpenHands)         │ ← Operator Interface
│           │  ↕ JSON-RPC 2.0 (stdio)                         │
├─────────────────────────────────────────────────────────────┤
│  Layer 4 │  MCP Server  (mcp-server.mjs)                    │ ← Semantic Tool Interface
│           │  13 tools: snapshot · OCR · keyboard · mouse    │
│           │  ↕ HTTP + Bearer Token (localhost:8787)          │
├─────────────────────────────────────────────────────────────┤
│  Layer 3 │  PiKVM Agent Bridge  (server.mjs)                │ ← Hardened Proxy
│           │  Auth · Rate Limit · Audit Log · Power Gate      │
│           │  ↕ HTTPS + X-KVMD-User/Passwd                   │
├─────────────────────────────────────────────────────────────┤
│  Layer 2 │  PiKVM v2  (Raspberry Pi Zero)                   │ ← KVM Hardware Controller
│           │  KVMD REST API · Streamer · ATX                  │
│           │  ↕ USB HID (keyboard/mouse) + CSI video          │
├─────────────────────────────────────────────────────────────┤
│  Layer 1 │  Target Machine  (any state, any OS)             │ ← Physical Hardware
│           │  Pre-OS · BIOS · Air-gapped · Offline            │
└─────────────────────────────────────────────────────────────┘
```

---

## 6.2 Credential Boundary Model

Credentials are scoped to the smallest layer that requires them:

| Layer | Credentials present |
|---|---|
| LLM Agent context | `PIKVM_BRIDGE_TOKEN` only |
| MCP Server process | `PIKVM_BRIDGE_TOKEN` only |
| Bridge process (localhost) | `PIKVM_USERNAME` · `PIKVM_PASSWORD` · `BRIDGE_TOKEN` |
| PiKVM device | Internal root session |

A compromised AI agent can only consume the bridge's explicit 15-route API surface — it cannot modify PiKVM system configuration, access the WebSocket video stream, or escalate to the Raspberry Pi OS.

---

## 6.3 Inter-Component Communication

| Channel | Transport | Auth mechanism |
|---|---|---|
| LLM ↔ MCP Server | JSON-RPC 2.0 over stdio | None (process-level trust) |
| MCP Server ↔ Bridge | HTTP/1.1 over loopback | `Authorization: Bearer <token>` |
| Bridge ↔ PiKVM | HTTPS (or Tailscale) | `X-KVMD-User` / `X-KVMD-Passwd` + optional TOTP |
| PiKVM ↔ Target | USB HID + CSI-2 video | Physical layer (USB OTG) |

---

## 6.4 Request Lifecycle: `pikvm_capture_snapshot`

```
LLM Client          MCP Server          Bridge              PiKVM
     │                   │                  │                   │
     │ tools/call        │                  │                   │
     │ snapshot ────────►│                  │                   │
     │                   │ GET /snapshot    │                   │
     │                   │ Bearer: token ──►│ [1] Auth check    │
     │                   │                  │ [2] Rate limit    │
     │                   │                  │ [3] Audit log     │
     │                   │                  │ GET /api/streamer/│
     │                   │                  │ snapshot ────────►│
     │                   │                  │                   │ captures
     │                   │                  │                   │ HDMI frame
     │                   │                  │◄── image/jpeg ────│
     │                   │◄── image/jpeg ───│                   │
     │                   │ [base64 encode]  │                   │
     │◄── content:       │                  │                   │
     │    [{text},       │                  │                   │
     │     {image}] ─────│                  │                   │
```

---

## 6.5 Bridge Security Enforcement Points

Every authenticated request passes through three sequential controls before routing:

1. **Bearer token authentication** — `timingSafeEqual` comparison prevents timing-oracle attacks.
2. **Sliding-window rate limiting** — keyed by HMAC-SHA256 of bearer token; default 60 RPM; returns `HTTP 429` + `Retry-After` on excess.
3. **Power-action gating** — `POST /power` returns `HTTP 403` unless `PIKVM_ALLOW_POWER=true` is explicitly set.

Every response includes `X-RateLimit-Limit` and `X-RateLimit-Remaining` headers. Every completed request produces a structured NDJSON audit line: `{time, level, method, url, ip, status, durationMs}`.
