# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files in the tree, so trust it over guesses and update it when the facts change.

## What this repository is

The GitHub repository `nirholas/robinhood-chain-x402` publishes the npm package `hood402` (version 0.1.1): a TypeScript library for the x402 `exact` scheme (EIP-3009 `transferWithAuthorization`) with USDG on Robinhood Chain, chain ID 4663 (testnet 46630). It has paywall middleware for Express and Hono, a paying `fetch` client with a per-origin spend cap, and protocol primitives (`verifyPayment`, `settlePayment`, `buildRequirements`). It speaks x402 version 1 only (`X-PAYMENT` and `X-PAYMENT-RESPONSE` headers).

The `facilitator/` workspace is a second package, `hood402-facilitator`: an Express service with `/healthz`, `/supported`, `/verify`, `/settle` and `/metrics`, backed by a SQLite ledger (Node's built-in `node:sqlite`). Its `hood402` dependency is `file:..` in this repo.

- Docs site: https://nirholas.github.io/robinhood-chain-x402/ (GitHub Pages, served from `docs/` on `main`, deploys on push)
- Source: https://github.com/nirholas/robinhood-chain-x402
- License: proprietary, all rights reserved (see `LICENSE`). Do not change it.

## Repository layout

- `src/index.ts`: root exports (types, network registry, `buildRequirements`, `verifyPayment`, `settlePayment`, codecs, `FacilitatorClient`).
- `src/networks.ts`: the two networks, USDG addresses and EIP-712 domain, aliases (`resolveNetwork`, `requireNetwork`).
- `src/challenge.ts`: building 402 bodies and requirements. `src/verify.ts`, `src/settle.ts`: the verify and settle state machines. `src/scheme/`: EIP-3009 typed data and header codecs.
- `src/server/index.ts`: `PaywallEngine`, `paywall` (Express), `honoPaywall` (Hono). `src/client/index.ts`: `Hood402Client`, `fromAccount`, `fromWalletClient`, `wrapFetch`.
- `facilitator/src/`: `config.ts` (env and per-network viem clients), `ledger.ts` (SQLite idempotency), `server.ts` (HTTP routes), `index.ts` (entry).
- `tests/` and `facilitator/tests/`: vitest suites, offline (viem calls are stubbed).
- `examples/`: `demo-server.ts` and `e2e.ts` (`npm run e2e` reads live chain state). `scripts/verify-usdg.mjs`: live proof that USDG exposes the EIP-3009 facet (needs `npm run build` first).
- `docs/`: the static site (`index.html`, `site.css`, `sitemap.xml`, `llms.txt`). `plugins/hood402/` and `.claude-plugin/`: Claude Code plugin packaging.

## Setup and commands

```bash
npm ci
npm run build       # tsup, writes dist/ (the facilitator tests import the built package)
npm run typecheck
npm test            # root suite
cd facilitator && npx vitest run tests && npx tsc --noEmit
```

There is no lint script. `engines.node` is `^22.20.0 || >=24.5.0`.

## Conventions

- TypeScript strict mode; do not loosen `tsconfig.json`.
- Add or update a test next to the code you change. Reproduce a bug with a failing test before fixing it.
- `.env` files are gitignored. Never commit a key. `FACILITATOR_PRIVATE_KEY` and `ROBINHOOD_CHAIN_PRIVATE_KEY` are read from the environment only.
- Moving USDG is irreversible. Never run `npm run e2e` or the demo against mainnet with a funded key without the owner's explicit say-so.
- Keep `README.md`, `docs/index.html` and `llms-full.txt` in step with behaviour changes. `llms-full.txt` is the README up to "Star History" with the badges block removed.
- Keep the `<!-- three.ws:... -->`, watermark and `<!-- pq-crypto:... -->` blocks as they are.
- Do not add workflows under `.github/workflows/`.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/robinhood-chain-x402/issues
- Security issues: report privately at https://github.com/nirholas/robinhood-chain-x402/security/advisories/new, never in a public issue.
