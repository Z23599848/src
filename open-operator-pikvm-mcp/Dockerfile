# ── open-operator-pikvm-mcp Dockerfile ──────────────────────────────────────
# This MCP server communicates exclusively via stdio (stdin/stdout).
# It is not a network service — it has no exposed ports.
#
# Usage with Docker-based MCP clients:
#   docker run --rm -i \
#     -e PIKVM_BRIDGE_BASE_URL=http://host.docker.internal:8787 \
#     -e PIKVM_BRIDGE_TOKEN=your-token \
#     open-operator-pikvm-mcp
#
# Claude Desktop (docker transport) example config:
#   {
#     "mcpServers": {
#       "semantic-remote-control": {
#         "command": "docker",
#         "args": ["run", "--rm", "-i",
#                  "-e", "PIKVM_BRIDGE_BASE_URL=http://host.docker.internal:8787",
#                  "-e", "PIKVM_BRIDGE_TOKEN=your-token",
#                  "open-operator-pikvm-mcp"]
#       }
#     }
#   }

FROM node:22-alpine AS base
WORKDIR /app

COPY package.json ./
# Zero runtime dependencies — no npm ci needed.

FROM base AS production
COPY . .

# Drop privileges.
USER node

# No EXPOSE — stdio transport only.

# Pass env vars at runtime:
#   PIKVM_BRIDGE_BASE_URL  (default: http://127.0.0.1:8787)
#   PIKVM_BRIDGE_TOKEN     (required)
CMD ["node", "mcp-server.mjs"]
