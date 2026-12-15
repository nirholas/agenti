# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-grocery is a self-hosted Express server (TypeScript) that searches grocery products (`GET /products`, $0.002) and prices carts (`POST /cart`, $0.005), charging per call in USDC over x402 on Base or Solana. It answers from 30 built-in fixture products and labels responses `"source": "fixture"`, unless `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` are both set, in which case it queries the Kroger Products API (`"source": "kroger"`).

- Homepage: https://nirholas.github.io/x402-grocery/
- Source: https://github.com/nirholas/x402-grocery
- Language: TypeScript (strict), Node `^22.20.0 || >=24.5.0`
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, route table and prices (`PRICES`), free routes (`/health`, `/.well-known/x402`, `/api/x402-checkout`), startup banner.
- `src/payments.ts`: the x402 paywall. Builds `accepts[]` per rail (Base, Solana) from environment variables, verifies and settles through the facilitator, then calls `next()`.
- `src/service.ts`: product search and cart pricing. `activeSource()` picks `kroger` or `fixture`. Cart tax is a flat 6.5% estimate.
- `src/kroger.ts`: Kroger OAuth client-credentials flow (scope `product.compact`, token cached) and `/products` search.
- `src/fixtures.ts`: the 30-product fixture catalog and fixture store.
- `src/schemas.ts`: per-route x402 schemas generated from `openapi.json` (do not edit by hand).
- `public/`: static files served by the app (`index.html`, `openapi.json`, `favicon.svg`, `og.svg`, `.well-known/x402`).
- `docs/`: the GitHub Pages site (`index.html`, `sitemap.xml`, `llms.txt`) plus `api.md`, `agents.md`, `tutorial.md`.
- `examples/`: `agent-client.ts` (paid call with `x402-fetch`), `curl.md`, `mcp-tool.md`.
- `plugins/x402-grocery/`: a Claude Code plugin with a shopping skill.
- `vendor/bigint-buffer/`: vendored `bigint-buffer` without the native binding (fixes CVE-2025-3194).
- `skill.md`, `openapi.json`: the agent-facing contract.

## Setup and commands

```bash
npm install
```

| Task | Command |
|---|---|
| dev server (port 4021) | `npm run dev` |
| build to `dist/` | `npm run build` |
| run the build | `npm start` |
| typecheck | `npm run typecheck` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no linter. Run `npm run typecheck` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of skipping it.

## Conventions and traps

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Keep README, `skill.md`, `openapi.json` and `public/.well-known/x402` in step: prices and routes appear in all of them.
- Payment is verified and settled in `src/payments.ts` before the route handler runs. A handler that returns 400 or 502 has already charged the payer. Do not add new validation inside a handler without noting that, and prefer moving settlement after the handler.
- Defaults are not production defaults: Solana is mainnet by default, Base is `base-sepolia`, the pay-to addresses are public suite addresses, and `SOLANA_FEE_PAYER` defaults to PayAI's devnet sponsor. Do not present them as a ready mainnet setup.
- Never describe fixture data as real Kroger data. Every response carries `source`.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind.
- Commit messages follow Conventional Commits (`type(scope): summary`) and describe the change.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-grocery/issues
- Questions and ideas: https://github.com/nirholas/x402-grocery/discussions
- Security issues: report privately at https://github.com/nirholas/x402-grocery/security/advisories/new, never in a public issue.
