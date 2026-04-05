# 5. Development Methodology

## 5.1 Development Philosophy

The Semantic Remote Control framework was developed using an iterative, constraint-driven prototyping approach. Rather than producing a comprehensive specification before implementation, development progressed through three successive phases: hardware integration and verification, bridge API design, and MCP tool surface definition. Each phase was validated against concrete operational criteria before the next commenced. This approach was selected because the problem domain—real-time hardware interaction mediated by a probabilistic AI decision-maker—contains significant uncertainty that cannot be resolved through upfront design alone. Emergent behaviour at the AI-hardware interface (OCR degradation on specific BIOS themes, agent hesitation before destructive power actions) could only be identified through live system operation.

Development was further constrained by a requirement for **zero external runtime dependencies** in both software components. This decision was motivated by deployment simplicity: operators in air-gapped or restricted environments may have no access to package registries. Every function required—JSON logging, rate limiting, request authentication, base-32 decoding for TOTP—was implemented using only Node.js built-in modules.

---

## 5.2 Technology Selection Rationale

### Hardware Platform: PiKVM v2

PiKVM v2 was selected over TinyPilot (Voyage) and JetKVM for the following reasons:

| Criterion | PiKVM v2 | TinyPilot | JetKVM |
|---|---|---|---|
| Programmatic REST API | ✅ Documented | ❌ Browser-only | ⚠️ Limited |
| Server-side OCR (Tesseract) | ✅ Built-in | ❌ None | ❌ None |
| TOTP / 2FA support | ✅ Native | ❌ No | ❌ No |
| ATX power relay | ✅ Supported | ⚠️ Add-on | ✅ Supported |
| Open source | ✅ Fully open | ⚠️ Partial | ❌ Proprietary |

### Runtime Environment: Node.js

Node.js (v20+) was selected over Python 3 and Go because:
- **Event-loop model**: The bridge handles concurrent long-lived requests without thread management complexity.
- **MCP stdio alignment**: `process.stdin`/`process.stdout` streams provide a direct, low-overhead interface for the JSON-RPC newline protocol.
- **No GIL**: Python's Global Interpreter Lock would limit parallel I/O in the request handler.
- **Native HTTP + fetch**: Built-in modules cover all upstream PiKVM communication without external packages.
- **Built-in test runner**: `node:test` (v20+) is sufficient for the full test suite without dependencies.

### Integration Protocol: Model Context Protocol

MCP was selected over a bespoke WebSocket API, OpenAPI REST, or OpenAI Function Calling schema because:
- **Ecosystem reach**: Any MCP-compatible client (Claude Desktop, OpenHands, Cursor) can use SRC tools immediately.
- **Stdio transport**: No open network port on the operator's machine; no port-conflict issues.
- **Tool self-description**: JSON Schema input schemas are injected into the LLM's context automatically — no additional prompt engineering required.
- **Structured content responses**: The `image` content type allows snapshot data to be returned alongside descriptive text in a single tool response, which multimodal models can process directly.

---

## 5.3 Security Design Rationale

**Two-tier architecture**: Enforces the principle of least privilege. A compromised agent cannot access PiKVM user administration, WebSocket video streams, or OS-level functionality on the Raspberry Pi — it can only invoke the bridge's explicit 15-route API surface.

**Bearer token over OAuth/mTLS**: The bridge is local-only (`127.0.0.1`) by default. The relevant adversary is a misbehaving agent, not a network attacker. `timingSafeEqual` comparison prevents timing-oracle token enumeration.

**Sliding-window rate limiting over token bucket**: Provides smoother burst prevention. A token bucket can be exhausted instantly at window start; the sliding window ensures the request rate is smooth over any arbitrary 60-second interval.

---

## 5.4 Development Process

| Phase | Duration | Deliverables |
|---|---|---|
| 1 · Hardware Assembly & Verification | Weeks 1–2 | Assembled SRC node, PiKVM v2 operational, USB HID verified |
| 2 · Bridge API Design & Implementation | Weeks 3–4 | `server.mjs`, security controls, OpenAPI spec |
| 3 · MCP Server & Tool Design | Weeks 5–6 | `mcp-server.mjs`, 13 tools, operator playbook |
| 4 · Integration Testing & Safety Validation | Weeks 7–8 | Test suite, edge case documentation, evaluation data |
