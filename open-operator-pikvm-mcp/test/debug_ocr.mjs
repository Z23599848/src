import http from "node:http";
import { spawn } from "node:child_process";

const srv = http.createServer((req, res) => {
  console.error("MOCK GOT:", req.method, req.url);
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: true, text: "Boot Menu F2" }));
});

srv.listen(8799, async () => {
  console.error("MOCK LISTENING 8799");
  const mcp = spawn("node", ["mcp-server.mjs"], {
    env: { ...process.env, PIKVM_BRIDGE_BASE_URL: "http://127.0.0.1:8799", BRIDGE_TOKEN: "t" },
  });
  let buf = "";
  const pending = {};
  mcp.stdout.on("data", (c) => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!l) continue;
      const m = JSON.parse(l);
      if (m.id != null && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
    }
  });
  mcp.stderr.on("data", (d) => console.error("MCP-ERR:", d.toString().trim()));
  const call = (method, params) => new Promise((r) => {
    const id = Math.floor(Math.random() * 1e9);
    pending[id] = r;
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  await call("initialize", {});
  const ocr = await call("tools/call", { name: "pikvm_ocr_screen", arguments: {} });
  console.log("OCR:", ocr.result ? ocr.result.content[0].text : "ERR " + JSON.stringify(ocr.error));
  mcp.kill();
  srv.close();
  process.exit(0);
});
