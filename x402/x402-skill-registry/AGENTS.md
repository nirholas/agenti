# AGENTS.md

Guidance for coding agents working in x402-skill-registry, a self-hosted Express and TypeScript registry of paid x402 agent skills. Services register signed dual-rail listings ($0.01), agents search them ($0.001), both paid in USDC on Base or Solana through an x402 facilitator.

- Homepage: https://nirholas.github.io/x402-skill-registry/
- Source: https://github.com/nirholas/x402-skill-registry
- License: Apache License 2.0 (see LICENSE)

## Layout

| Path | What it holds |
|---|---|
| `src/server.ts` | Express app: free routes, the paid routes `POST /register` and `GET /search`, boot logging |
| `src/payments.ts` | `paywall` middleware (402 challenge, verify, settle), network and pay-to defaults, env handling |
| `src/listing.ts` | Listing validation (`normaliseRails`, field limits) and search ranking |
| `src/sign.ts` | HMAC-SHA256 signing over canonical JSON, `sha256` for update keys |
| `src/store.ts` | JSON-file store at `DATA_DIR/listings.json`, seeding |
| `src/seed.ts` | The four seeded x402 Suite listings (`origin: "seed"`) |
| `src/schemas.ts` | Input and output schemas published in the 402 and `/.well-known/x402` |
| `public/` | Browser checkout demo, `.well-known/x402` manifest, OpenAPI copy |
| `docs/` | GitHub Pages site (`index.html`) plus tutorial, API and agent guides |
| `examples/` | `agent-client.ts`, curl walkthrough, MCP tool wrapper |
| `skill.md`, `openapi.json` | Agent-facing contract, served by the server |

## Commands

| Task | Command |
|---|---|
| dev server on port 4030 | `npm run dev` |
| type-check and build | `npm run build` |
| run the build | `npm start` |
| run the example client | `npm run client` (needs `PRIVATE_KEY`) |

There is no test suite and no lint script. `npm run build` (`tsc`) is the only automated check, so run it after every change. Use Node 22.20 or later, or Node 24.

## Conventions and traps

- The dual-rail rule is the product. `normaliseRails` in `src/listing.ts` rejects listings without an EVM and a Solana rail with `422 NOT_DUAL_RAIL`. Do not weaken it.
- `paywall` settles the payment before the route handler runs. A handler that returns 4xx after that still keeps the payer's money. Put new validation before the paywall or in the middleware, and do not add handler-side 4xx paths without noting this.
- Defaults to know before editing `src/payments.ts`: EVM defaults to `base-sepolia`, Solana defaults to mainnet, and `SOLANA_FEE_PAYER` defaults to PayAI's devnet account. `x402.org/facilitator` lists only test networks. Keep `.env.example`, `skill.md`, `public/.well-known/x402` and the README in step when you change any of them.
- `SIGNING_SECRET` falls back to a public development secret in `src/sign.ts`. Never rely on it for anything real.
- `updateKey` is stored as a hash and no route consumes it yet.
- Keep `skill.md`, `openapi.json`, `public/openapi.json`, `public/.well-known/x402` and `docs/api.md` consistent with any route or schema change.
- `data/*.json` is git-ignored. Never commit real listings or secrets.
