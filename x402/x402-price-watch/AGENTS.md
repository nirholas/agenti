# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

x402-price-watch is a TypeScript Express service with one paid route, `GET /check` at $0.002, that returns a signed price snapshot (crypto from CoinGecko, flights from Amadeus or labeled fixtures), the delta against a client-supplied HMAC-signed cursor, a trend and a new cursor. Payment is x402 version 1 in USDC on Base or Solana. The service keeps no state.

- Source: https://github.com/nirholas/x402-price-watch
- Site: https://nirholas.github.io/x402-price-watch/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: paywall on `GET /check`, free routes `/watch-key`, `/sources`, `/verify`, `/healthz`, `/.well-known/x402`, `/skill.md`, static `public/`, startup banner
- `src/payments.ts`: Dual-rail x402 paywall (verify then settle, then the handler), env-driven rails, 402 challenge builder
- `src/service.ts`: Query validation, watch keys, crypto and flight snapshots, delta and trend computation, signed result
- `src/cursor.ts`: Cursor encode and decode (`base64url(JSON).hex HMAC`), status values
- `src/sign.ts`: HMAC-SHA256 signing and verification of artifacts, dev-secret detection
- `src/coingecko.ts`: CoinGecko `/simple/price` client
- `src/amadeus.ts`: Amadeus Self-Service client (OAuth token, flight offers)
- `src/fixtures.ts`: Deterministic flight fixtures used when Amadeus is not configured or fails
- `src/schemas.ts`: Payment schemas and the input and output JSON schemas advertised in 402 bodies
- `examples/`: `agent-client.ts` (x402-fetch end to end), `curl.md`, `mcp-tool.md`
- `public/`: Served by the app: index.html, openapi.json, `.well-known/x402`, favicon, og image
- `docs/`: GitHub Pages site (legacy build from `/docs` on `main`): index.html, tutorial.md, api.md, agents.md
- `plugins/x402-price-watch/`: Claude Code plugin (skills)
- `skill.md, openapi.json`: Agent-facing contract, served by the app and mirrored in `public/`

## Commands

Node ^22.20.0 || >=24.5.0. Install with `npm install` (the lockfile is `package-lock.json`).

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| client | `npm run client` |

There is no test suite in this repository. After a change, run `npm run build` (tsc) and exercise `npm run dev` with `curl` against the free routes; the paid route needs a funded wallet (`npm run client`).

## Rules

- The paywall settles before the route handler runs. A 400 or 500 from `/check` has already taken the payment; keep that stated in the docs and do not claim otherwise.
- Base defaults to `base-sepolia` but Solana defaults to mainnet. Only `SOLANA_NETWORK=devnet` selects devnet.
- `SIGNING_SECRET` signs both artifacts and cursors. A missing secret falls back to a public dev value (the server warns at startup).
- Flight results without Amadeus credentials are fixtures and must stay labeled `source: "fixture"`, `live: false`.
- The field names `priceUsd`, `currentUsd` and `previousUsd` are used even when `vs` is not `usd`.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
