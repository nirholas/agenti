# x402 Providers: self-host the site, REST API and MCP server (HTTP) on any container host.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY bin ./bin
COPY src ./src
COPY public ./public
ENV PORT=8787 NODE_ENV=production
EXPOSE 8787
USER node
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8787/health || exit 1
CMD ["node", "bin/cli.js", "serve"]
