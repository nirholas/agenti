# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

TypeScript Express service with two x402-paywalled routes (`GET /search` $0.005, `GET /offer/:offerId` $0.003). Returns deterministic generated fixtures unless AMADEUS_CLIENT_ID and AMADEUS_CLIENT_SECRET are set, then calls the Amadeus Self-Service Hotel API (test host by default). Every response carries `source`. No booking.

- Source: https://github.com/nirholas/x402-hotel-search
- Site: https://nirholas.github.io/x402-hotel-search/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: paywall, free routes (`/health`, `/cities`), paid handlers, error mapping. Port 4023.
- `src/payments.ts`: Dual-rail x402 paywall with per-rail facilitators. Settles BEFORE the route handler runs.
- `src/service.ts`: `parseSearchParams`, `searchHotels`, `getOffer`, Amadeus normalisation, in-memory cache of the last 500 live offers.
- `src/amadeus.ts`: Amadeus OAuth client-credentials token and GET/POST helpers; `amadeusEnabled()` gates live mode.
- `src/fixtures.ts`: Deterministic fixture hotels and offers (hash-seeded). Offer ids encode the query.
- `src/schemas.ts`: GENERATED from `public/openapi.json` by `npm run schemas`. Do not edit by hand.
- `scripts/gen-schemas.ts`: Regenerates `src/schemas.ts`.
- `public/`: Files served by the app (index.html, openapi.json, `.well-known/x402`). Not the Pages site.
- `docs/`: GitHub Pages site (index.html, tutorial.md, api.md, agents.md, sitemap.xml, llms.txt). `.nojekyll` is set, so .md files are served raw and links need the `.md` suffix.
- `examples/`: `agent-client.ts`, `curl.md`, `mcp-tool.md`.
- `plugins/`: Claude Code plugin with a search and offer skill.
- `skill.md, openapi.json, llms.txt, llms-full.txt`: Agent-facing docs. `llms-full.txt` is the README up to the growth footer.

## Commands

Node ^22.20.0 || >=24.5.0. Install with `npm install` (the lockfile is `package-lock.json`).

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| schemas | `npm run schemas` |
| start | `npm start` |
| client | `npm run client` |

There is no test suite. `npm run build` (`tsc`) is the only static check; run it before finishing. After editing `public/openapi.json` run `npm run schemas`.

## Rules

- The paywall settles payment before the handler runs, so 400, 404 and 502 responses are charged. Docs must not call them free.
- Never present fixture data as real rates. Keep the `source` field on every response.
- Solana defaults to mainnet (only `SOLANA_NETWORK=devnet` switches it); Base defaults to base-sepolia. Do not write 'test networks by default'.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
