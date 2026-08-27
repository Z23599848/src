FROM node:20-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev 2>/dev/null || true
COPY mcp-server.mjs ./
# stdio MCP server: no exposed port needed; it speaks over stdin/stdout.
CMD ["node", "mcp-server.mjs"]
