# AGENTS.md: x402 Bazaar

Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators.

## Layout

| Path | What |
| --- | --- |
| `src/core/catalog.js` | Facilitator discovery client, normalizer (v1 + v2), USD normalization, snapshot format, filters, search. Zero dependencies. |
| `src/core/analysis.js` | Provider profiles, arbitrage (cross-provider + cross-venue), price context, cheapest-for. Pure functions. |
| `src/core/source.js` | Where a server gets its snapshot: memo → KV `CATALOG` → `CATALOG_URL` → bounded live sweep. Cron refresh. |
| `src/core/rest.js` | `/api/bazaar/*` + `/api/catalog.json`, wire-compatible with three.ws. |
| `src/tools.js` | Shared MCP/REST tool library (schemas, handlers, prompts, resources). |
| `src/server.js` | This repo's server definition: which tools it exposes. |
| `src/worker.js` | Cloudflare Worker: site + REST + MCP (/mcp) + tool API (/v1) + x402 + cron. |
| `src/node-server.js` | Same Worker on node:http, for VMs and containers (1 MB body cap, security headers, JSON access log). |
| `src/security-headers.js` | CSP and security headers; `public/_headers` is generated from it for Cloudflare. |
| `scripts/lint.mjs` | Dependency-free lint: JS syntax, JSON validity, debugger statements, merge markers. |
| `bin/cli.js` | npm bin: stdio MCP (default), tool CLI (`--input` JSON, `<tool> --help`), `snapshot`, `serve`, `doctor`. |
| `public/` | The website (bazaar page), llms.txt, robots, sitemap, ai-plugin manifest. |
| `plugins/x402-bazaar/` | Claude Code / Cursor / Codex plugin + skill. |
| `test/` | node:test suites, offline against `test/fixtures/catalog.json` (real catalog slice). |

## Commands

```sh
npm ci
npm run check                 # lint + all tests (offline) + npm pack dry run
npm test                      # tests only
node bin/cli.js doctor        # Node version, config, facilitator reachability
node bin/cli.js serve --log   # http://localhost:8787, JSON access log on stderr
node bin/cli.js tools         # tool schemas
node bin/cli.js search_services --query "token price"
node bin/cli.js snapshot --out catalog.json
```

## Conventions

- Every tool is read-only, idempotent and open-world; schemas are strict (`additionalProperties: false`, bounded).
- Numbers come from the catalog. Never invent uptime, latency or reputation.
- USD prices only from known stablecoins (`COMMON_ASSETS` in catalog.js); other assets stay in atomic units.
- `src/core/` and `src/tools.js` are shared verbatim across the three sibling repos: change all three.
- Facilitators come from config, never from a request (no SSRF surface): https, or http on loopback only.
- Catalog data is third-party input. `normalizeItem` keeps only http(s) resources and bounds every string; pages escape everything they put in HTML and validate anything they put in a URL.
- REST query parameters have the same length limits as the MCP schemas (`PARAM_MAX` in rest.js); add a limit when you add a parameter.
- Every bug fix gets a regression test (`test/security.test.js` holds the hardening ones).
- Work log and open items: `AGENT_LEDGER.md`.

## Family

- [x402 Bazaar](https://github.com/nirholas/x402-bazaar) (live: https://three.ws/bazaar) (this repo)
- [x402 Providers](https://github.com/nirholas/x402-providers) (live: https://three.ws/providers)
- [x402 Arbitrage](https://github.com/nirholas/x402-arbitrage) (live: https://three.ws/arbitrage)
