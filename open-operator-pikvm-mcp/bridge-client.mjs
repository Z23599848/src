const DEFAULT_BASE_URL = "http://127.0.0.1:8787";

export class BridgeError extends Error {
  constructor(message, status = 500, details = null) {
    super(message);
    this.name = "BridgeError";
    this.status = status;
    this.details = details;
  }
}

function getConfig(env = process.env) {
  const baseUrl = env.PIKVM_BRIDGE_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const token = env.PIKVM_BRIDGE_TOKEN?.trim();
  if (!token) {
    throw new BridgeError("PIKVM_BRIDGE_TOKEN is required to use the PiKVM bridge", 500);
  }
  return { baseUrl, token };
}

function makeUrl(baseUrl, route, query = {}) {
  const url = new URL(route, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return url;
}

async function request(route, { method = "GET", query, body, expect = "json" } = {}) {
  const { baseUrl, token } = getConfig();
  const url = makeUrl(baseUrl, route, query);
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new BridgeError(`Unable to reach PiKVM bridge at ${url.origin}`, 502, {
      route,
      cause: error.message,
    });
  }

  const contentType = response.headers.get("content-type") || "";

  if (!response.ok) {
    let details = null;
    try {
      details = contentType.includes("application/json") ? await response.json() : await response.text();
    } catch {
      details = null;
    }
    throw new BridgeError(`Bridge request failed with status ${response.status}`, response.status, details);
  }

  if (expect === "bytes") {
    return {
      mimeType: contentType || "application/octet-stream",
      data: Buffer.from(await response.arrayBuffer()),
    };
  }

  if (!contentType.includes("application/json")) {
    throw new BridgeError(`Expected JSON response from ${route} but received '${contentType || "unknown"}'`, 502);
  }

  return response.json();
}

export const bridge = {
  getState() {
    return request("/state");
  },
  getHealth() {
    return request("/health");
  },
  getSnapshot(query = {}) {
    return request("/snapshot", { query, expect: "bytes" });
  },
  getOcr(body = {}) {
    return request("/ocr", { method: "POST", body });
  },
  typeText(body) {
    return request("/type", { method: "POST", body });
  },
  sendShortcut(body) {
    return request("/shortcut", { method: "POST", body });
  },
  sendKey(body) {
    return request("/key", { method: "POST", body });
  },
  mouseButton(body) {
    return request("/mouse/button", { method: "POST", body });
  },
  mouseMove(body) {
    return request("/mouse/move", { method: "POST", body });
  },
  mouseRelative(body) {
    return request("/mouse/relative", { method: "POST", body });
  },
  mouseWheel(body) {
    return request("/mouse/wheel", { method: "POST", body });
  },
  hidReset() {
    return request("/hid/reset", { method: "POST" });
  },
  setHidConnected(body) {
    return request("/hid/connected", { method: "POST", body });
  },
  power(body) {
    return request("/power", { method: "POST", body });
  },
};
