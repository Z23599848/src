# ---- production stage: minimal runtime ----
FROM node:20-slim AS production
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev 2>/dev/null || true
COPY . .
# No secrets in image; config comes from env_file at runtime.
# The bridge listens on BRIDGE_PORT (default 8787).
EXPOSE 8787
CMD ["node", "server.mjs"]

# ---- test stage: run node --test ----
FROM production AS test
RUN npm install --no-save node:test 2>/dev/null || true
CMD ["node", "--test", "test/server.test.mjs"]
