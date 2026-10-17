FROM node:22-slim AS base
WORKDIR /app
COPY package.json server.mjs logger.mjs rate-limiter.mjs openapi.json ./
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]

FROM base AS test
COPY test/ ./test/
CMD ["node", "--test", "test/server.test.mjs"]

FROM base AS production
