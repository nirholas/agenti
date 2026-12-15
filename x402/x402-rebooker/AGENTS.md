# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

TypeScript Express service with one x402-paywalled route, `POST /scan`, that compares a booking you hold (flight, hotel, campsite) with current inventory and returns an HMAC-signed rebook-or-hold report. Candidates come from Amadeus or RIDB when keyed and from deterministic fixtures otherwise. Demo status matters: do not describe fixture output as market data.

- Source: https://github.com/nirholas/x402-rebooker
- Site: https://nirholas.github.io/x402-rebooker/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: `paywall(PRICES)` then `POST /scan` (validates the body, runs `scan`), `GET /sources`, `POST /verify`, `GET /healthz`, `/.well-known/x402`, `/skill.md`, static `public/`. Port 4043.
- `src/payments.ts`: Dual-rail x402 paywall middleware, copied from the x402 Suite template. Builds `accepts`, verifies, then settles BEFORE the route handler runs.
- `src/service.ts`: `validateScanRequest`, candidate ranking, savings and verdict logic, `scan()`.
- `src/amadeus.ts, src/ridb.ts`: Live provider clients (Amadeus OAuth plus flight and hotel offers, RIDB facilities).
- `src/fixtures.ts`: Deterministic fixture candidates, seeded from the posted booking.
- `src/sign.ts`: Canonical-JSON HMAC-SHA256 `sign` and `verify`; dev-secret fallback.
- `src/schemas.ts`: Bazaar `outputSchema` per paid route, copied into every 402 `accepts` entry.
- `public/`: Files served by the app (index.html, openapi.json, `.well-known/x402`, favicon, og.svg). Not the Pages site.
- `docs/`: GitHub Pages site (index.html, tutorial.md, api.md, agents.md, sitemap.xml, llms.txt). `.nojekyll` is set, so .md files are served raw and links need the `.md` suffix.
- `examples/`: `agent-client.ts` (paid flow with x402-fetch and viem), `curl.md`, `mcp-tool.md`.
- `plugins/x402-rebooker, .claude-plugin/`: Claude Code plugin and marketplace manifest.
- `skill.md, openapi.json, llms.txt, llms-full.txt`: Agent-facing docs. `llms-full.txt` is the README up to the growth footer.

## Commands

Node ^22.20.0 || >=24.5.0. Install with `npm install` (the lockfile is `package-lock.json`).

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| client | `npm run client` |

There is no test suite. `npm run build` (`tsc`) is the only static check; run it before finishing. To see a live 402, start `npm run dev` and `curl -i -X POST localhost:4043/scan`.

## Rules

- The paywall settles payment before the route handler runs, so anything that rejects a request after the paywall (such as `validateScanRequest` in `POST /scan`) still takes the money. Validate before settlement when you touch this.
- Base defaults to `base-sepolia` but Solana defaults to mainnet (`SOLANA_NETWORK` only flips on `devnet`). Keep README, `skill.md`, `docs/` and the manifest saying so.
- Reports are signed with `SIGNING_SECRET`; without it a public dev secret is used and signatures are forgeable.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
