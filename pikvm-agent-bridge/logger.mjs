/**
 * logger.mjs — Minimal structured JSON logger for pikvm-agent-bridge.
 *
 * Outputs newline-delimited JSON to stdout, compatible with pino/Datadog/CloudWatch.
 * Zero external dependencies. Level hierarchy: trace < debug < info < warn < error < fatal.
 *
 * Usage:
 *   import { logger } from "./logger.mjs";
 *   logger.info({ route: "/snapshot" }, "Request received");
 *   logger.error({ err: error.message }, "Upstream request failed");
 */

const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };
const LEVEL_NAMES = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [v, k]));

const MIN_LEVEL = LEVELS[process.env.LOG_LEVEL?.toLowerCase()] ?? LEVELS.info;

function write(level, bindings, msg) {
  if (level < MIN_LEVEL) return;
  const entry = {
    time: Date.now(),
    level: LEVEL_NAMES[level] ?? level,
    ...bindings,
    msg,
  };
  process.stdout.write(JSON.stringify(entry) + "\n");
}

function makeLogger(defaultBindings = {}) {
  const log = {};
  for (const [name, value] of Object.entries(LEVELS)) {
    log[name] = (bindings, msg) => {
      if (typeof bindings === "string") {
        // logger.info("message") — no extra bindings
        write(value, defaultBindings, bindings);
      } else {
        // logger.info({ key: val }, "message")
        write(value, { ...defaultBindings, ...bindings }, msg ?? "");
      }
    };
  }
  /** Create a child logger that inherits parent bindings. */
  log.child = (childBindings) => makeLogger({ ...defaultBindings, ...childBindings });
  return log;
}

export const logger = makeLogger({ name: "pikvm-agent-bridge" });
