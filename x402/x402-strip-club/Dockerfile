# syntax=docker/dockerfile:1.7
# x402 Strip Club: one image, the Node server plus the built client.
#
#   docker build -t x402-strip-club .
#   docker run -p 8787:8787 x402-strip-club                       # demo mode
#   docker run -p 8787:8787 --env-file .env x402-strip-club       # your config

ARG NODE_VERSION=22

# ── build: install everything, build the client ──────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY scripts/copy-three-decoders.mjs scripts/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ── deps: production dependencies only ───────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ── runtime ──────────────────────────────────────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# llms*.txt: the agent guides served at /llms.txt and /llms-full.txt (optional files).
COPY --chown=node:node package.json llms*.txt ./
COPY --chown=node:node server ./server
COPY --chown=node:node shared ./shared
# The stdio MCP server (x402-strip-club-mcp) and the Markdown docs the MCP
# server exposes as resources (docs/media is excluded by .dockerignore).
COPY --chown=node:node bin ./bin
COPY --chown=node:node docs ./docs
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
	CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "server/index.mjs"]
