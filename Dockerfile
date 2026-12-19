# syntax=docker/dockerfile:1
# Arcane MCP Server — HTTP (Streamable HTTP) mode container.
# Build stage compiles TypeScript; runtime stage holds only prod deps + dist.

# Build on the runner's native platform: the output (JS + pure-JS prod deps) is
# arch-independent, and npm/tsc under QEMU arm64 emulation is very slow and can hang.
FROM --platform=$BUILDPLATFORM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine
ENV NODE_ENV=production \
    ARCANE_HTTP_HOST=0.0.0.0 \
    ARCANE_HTTP_PORT=3000 \
    ARCANE_TOOL_PRESET=read-only
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${ARCANE_HTTP_PORT}/health" >/dev/null || exit 1
CMD ["node", "dist/index.js", "--tcp"]
