/**
 * rate-limiter.mjs — Per-token sliding-window rate limiter for pikvm-agent-bridge.
 *
 * Algorithm: sliding window log.
 *   - Each unique key (HMAC of bearer token) maintains a list of request timestamps.
 *   - On each call, timestamps older than `windowMs` are pruned.
 *   - If the remaining count >= `maxRequests`, the request is rejected.
 *   - The in-memory map is capped at MAX_KEYS entries to prevent unbounded growth.
 *
 * Zero external dependencies.
 */

import { createHmac } from "node:crypto";

const MAX_KEYS = 1024; // maximum number of distinct tokens tracked simultaneously

/**
 * Create a new rate limiter instance.
 * @param {object} options
 * @param {number} options.maxRequests - Maximum requests allowed in the window. Default: 60.
 * @param {number} options.windowMs   - Rolling window duration in milliseconds. Default: 60000.
 * @param {string} options.secret     - HMAC secret used to hash token keys (avoids storing raw tokens).
 */
export function createRateLimiter({ maxRequests = 60, windowMs = 60_000, secret = "ratelimit" } = {}) {
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 0) {
    throw new RangeError("maxRequests must be a non-negative integer (0 disables rate limiting)");
  }
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) {
    throw new RangeError("windowMs must be a positive integer");
  }
  /** @type {Map<string, number[]>} */
  const store = new Map();

  /**
   * Hash a token to avoid persisting raw credential material in the store key.
   * @param {string} token
   * @returns {string}
   */
  function hashKey(token) {
    return createHmac("sha256", secret).update(token).digest("hex").slice(0, 16);
  }

  /**
   * Check and record a request for the given token.
   * @param {string} token - The raw bearer token from the request.
   * @returns {{ allowed: boolean, remaining: number, retryAfterSeconds: number }}
   */
  function check(token) {
    if (maxRequests === 0) return { allowed: true, remaining: 0, retryAfterSeconds: 0 };
    const now = Date.now();
    const key = hashKey(token);

    // Evict oldest entry if the store is full (LRU-lite: just delete first key).
    if (!store.has(key) && store.size >= MAX_KEYS) {
      store.delete(store.keys().next().value);
    }

    const timestamps = store.get(key) ?? [];

    // Prune timestamps outside the current window.
    const windowStart = now - windowMs;
    let start = 0;
    while (start < timestamps.length && timestamps[start] < windowStart) start++;
    const active = start > 0 ? timestamps.slice(start) : timestamps;

    if (active.length >= maxRequests) {
      // Oldest request in window + windowMs = when the window clears enough for one more.
      const oldestInWindow = active[0];
      const retryAfterMs = oldestInWindow + windowMs - now;
      store.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    store.set(key, active);

    return {
      allowed: true,
      remaining: maxRequests - active.length,
      retryAfterSeconds: 0,
    };
  }

  /** Expose store size for testing. */
  function size() {
    return store.size;
  }

  return { check, size };
}
