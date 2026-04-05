# ── pikvm-agent-bridge Dockerfile ───────────────────────────────────────────
# Multi-stage build keeps the final image minimal (~50 MB with node:alpine).
# Runs as the built-in non-root 'node' user for reduced attack surface.

# ── Stage 1: base ─────────────────────────────────────────────────────────────
FROM node:22-alpine AS base
WORKDIR /app

# Copy dependency manifest first to leverage Docker layer cache.
# If package.json doesn't change, this layer is reused on rebuilds.
COPY package.json ./

# This project has zero runtime dependencies, so no npm install needed.
# If deps are ever added, uncomment:
# RUN npm ci --omit=dev

# ── Stage 2: production ───────────────────────────────────────────────────────
FROM base AS production

# Copy all source files (excluding what's in .dockerignore)
COPY . .

# Drop privileges: switch to the non-root 'node' user that comes with the image.
USER node

# Document the port the bridge listens on (overridable via BRIDGE_PORT env var).
EXPOSE 8787

# Healthcheck: ping our own /health endpoint every 30 s.
# Requires PIKVM_BASE_URL / PIKVM_USERNAME / PIKVM_PASSWORD to be set correctly
# for the upstream check to pass; the bridge itself starts regardless.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${BRIDGE_PORT:-8787}/health || exit 1

# Entry point — reads all config from environment variables.
CMD ["node", "server.mjs"]
