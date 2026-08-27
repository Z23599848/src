import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP = path.join(__dirname, "..", "mcp-server.mjs");
const TOKEN = "local-test-token";
const log = (m) => process.stderr.write(m + "\n");

const mockBridge = http.createServer((req, res) => {
  const send = (code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(obj)); };
  if (req.url === "/health") return send(200, { ok: true });
  if (req.url === "/state") return send(200, { ok: true, atx: { leds: { power: true } }, hid: { connected: true }, streamer: { online: true } });
  if (req.url === "/snapshot") { res.setHeader("Content-Type", "image/jpeg"); return res.end(Buffer.from("fakejpeg")); }
  if (req.url === "/ocr") return send(200, { ok: true, text: "Boot Menu\nPress F2 for Setup" });
  if (["/type", "/key", "/shortcut", "/hid/reset", "/power"].some((p) => req.url.startsWith(p))) return send(200, { ok: true, result: {} });
  send(404, { ok: false });
});

await new Promise((r) => mockBridge.listen(8799, r));
log("mock bridge up on 8799");

const p = spawn("node", [MCP], { env: { ...process.env, PIKVM_BRIDGE_BASE_URL: "http://127.0.0.1:8799", BRIDGE_TOKEN: TOKEN } });
let buf = "";
const pending = {};
p.stdout.on("data", (c) => {
  buf += c.toString();
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (m.id != null && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
    } catch {}
  }
});
p.stderr.on("data", (c) => log("mcp-stderr:" + c.toString().trim()));

const call = (method, params) => new Promise((res, rej) => {
  const id = Math.floor(Math.random() * 1e9);
  pending[id] = res;
  p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  setTimeout(() => rej(new Error("timeout " + method)), 8000);
});

try {
  await call("initialize", {});
  log("initialize OK");
  const tools = await call("tools/list", {});
  log("TOOLS:" + tools.result.tools.length);
  const ocr = await call("tools/call", { name: "pikvm_ocr_screen", arguments: {} });
  log("ocr-raw:" + JSON.stringify(ocr).slice(0, 200));
  log("ocr:" + (ocr.result ? ocr.result.content[0].text : "ERR:" + JSON.stringify(ocr.error)));
  const mission = await call("tools/call", { name: "pikvm_supervisor_run_mission", arguments: { mission: "install ubuntu", dry_run: true } });
  log("mission:" + mission.result.content[0].text.replace(/\n/g, " ").slice(0, 70));
  log("E2E_OK");
} catch (e) {
  log("E2E_FAIL:" + e.message);
} finally {
  p.kill(); mockBridge.close();
  process.exit(0);
}
