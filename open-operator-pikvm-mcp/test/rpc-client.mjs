import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../mcp-server.mjs", import.meta.url));

// Pipe chunks need not line up with JSON frames; replies can arrive out of order.
export class RpcClient {
  constructor(proc, { timeoutMs = 5000 } = {}) {
    this.proc = proc;
    this.timeoutMs = timeoutMs;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = "";
    this.stderr = "";
    this.failure = null;
    this.closed = false;
    this.exited = new Promise((resolve) => {
      proc.once("close", (code, signal) => {
        this.closed = true;
        this.fail(new Error(`MCP exited (code=${code}, signal=${signal}): ${this.stderr}`));
        resolve();
      });
    });
    proc.once("error", (error) => this.fail(error));
    proc.stdin.on("error", (error) => this.fail(error));
    proc.stdout.on("error", (error) => this.fail(error));
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => this.read(chunk));
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk).slice(-8192); });
  }

  fail(error) {
    this.failure ??= error;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }

  read(chunk) {
    this.buffer += chunk;
    let newline;
    while ((newline = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch (error) {
        this.fail(new Error(`Invalid JSON from MCP stdout: ${error.message}`));
        return;
      }
      const item = this.pending.get(message?.id);
      if (!item) continue; // notifications or a late response to a timed-out call
      this.pending.delete(message.id);
      clearTimeout(item.timer);
      item.resolve(message);
    }
  }

  request(method, params = {}) {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request timed out: ${method} (${this.timeoutMs} ms)`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n", (error) => {
        if (!error) return;
        const item = this.pending.get(id);
        if (!item) return;
        this.pending.delete(id);
        clearTimeout(item.timer);
        item.reject(error);
      });
    });
  }

  async stop() {
    if (this.closed) return;
    this.proc.kill();
    let timer;
    try {
      await Promise.race([
        this.exited,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("MCP process did not exit after termination")), 3000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (!this.closed) this.proc.kill("SIGKILL");
    }
  }
}

export function startServer(t, { bridgeUrl = "http://127.0.0.1:1", token = "test-bridge-token", timeoutMs } = {}) {
  // Override inherited endpoints so tests cannot reach configured hardware.
  const proc = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      PIKVM_BRIDGE_BASE_URL: bridgeUrl,
      BRIDGE_TOKEN: token,
      PIKVM_BRIDGE_TOKEN: token,
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const client = new RpcClient(proc, { timeoutMs });
  t.after(() => client.stop());
  return client;
}
