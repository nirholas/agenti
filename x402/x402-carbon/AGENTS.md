# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

TypeScript Express service with two x402-paywalled routes (`GET /now` $0.001, `POST /best-window` $0.002) over live, keyless data from the UK Carbon Intensity API and Open-Meteo. Great Britain coverage only. No fixtures.

- Source: https://github.com/nirholas/x402-carbon
- Site: https://nirholas.github.io/x402-carbon/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: paywall, free routes, the two paid handlers, error mapping. Port 4025.
- `src/payments.ts`: Dual-rail x402 paywall (EVM and Solana through one facilitator). Settles BEFORE the route handler runs.
- `src/service.ts`: `now()`, `bestWindow()`, upstream fetch with one retry, outward-code validation, region centroids, weather context.
- `src/schemas.ts`: Bazaar `outputSchema` per paid route.
- `public/`: Files served by the app (index.html, openapi.json, `.well-known/x402`). Not the Pages site.
- `docs/`: GitHub Pages site (index.html, tutorial.md, api.md, agents.md, sitemap.xml, llms.txt). `.nojekyll` is set, so .md files are served raw and links need the `.md` suffix.
- `examples/`: `agent-client.ts` (paid flow with x402-fetch and viem), `curl.md`, `mcp-tool.md`.
- `plugins/x402-carbon/`: Claude Code plugin with an API usage skill.
- `skill.md, openapi.json, llms.txt, llms-full.txt`: Agent-facing docs. `llms-full.txt` is the README up to the growth footer.

## Commands

Node ^22.20.0 || >=24.5.0. Install with `npm install` (the lockfile is `package-lock.json`).

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| client | `npm run client` |
| typecheck | `npm run typecheck` |

There is no test suite. `npm run typecheck` (`tsc --noEmit`) is the only static check; run it before finishing.

## Rules

- The paywall settles payment before the handler runs, so 400 and 502 responses from `/now` and `/best-window` are charged. Docs must not say 'nothing settled' for them.
- Solana defaults to mainnet (only `SOLANA_NETWORK=devnet` switches it); Base defaults to base-sepolia. Do not write 'test networks by default'.
- Both upstreams are live: do not add fixture data. Great Britain is the only coverage.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
