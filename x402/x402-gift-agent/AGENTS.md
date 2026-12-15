# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-gift-agent is a self-hosted Express and TypeScript server that sells signed gift vouchers for agent task budgets over x402 (USDC on Solana or Base). The recipient redeems the claim code for free and gets a signed credit record.

- Homepage: https://nirholas.github.io/x402-gift-agent/
- Source: https://github.com/nirholas/x402-gift-agent
- Primary language: TypeScript (Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, routes, startup banner.
- `src/payments.ts`: the dual-rail 402 (Solana and EVM), per-rail facilitators, lazy Solana fee payer discovery, settle-before-handler paywall.
- `src/service.ts`: amount clamping (whole cents), vouchers, claiming, credits, `GiftError` codes.
- `src/store.ts`: JSON ledgers in `DATA_DIR` (`vouchers.json`, `credits.json`, gitignored).
- `src/sign.ts`: HMAC-SHA256 over canonical JSON with `SIGNING_SECRET`.
- `src/wallet.ts`: EVM address and Solana pubkey parsing and comparison.
- `src/checkout.ts`: `/api/x402-checkout` helper for the browser payment modal.
- `tests/`: `service.test.ts` and `register.mjs` (resolver hook that maps `.js` import specifiers to `.ts`).
- `public/`: files the app serves (demo page, `openapi.json`, `.well-known/x402`). `docs/`: the GitHub Pages site, a different set of files.
- `plugins/`, `.claude-plugin/`: the Claude Code plugin. `examples/`: `agent-client.ts` (Base Sepolia), curl and MCP tool samples.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev (port 4022) | `npm run dev` |
| test | `npm test` |
| build | `npm run build` |
| start (built) | `npm start` |
| example client | `PRIVATE_KEY=0x... npm run client` |

Run `npm test` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Facts to keep true

- The only paid route is `POST /gifts` (gift amount plus a $0.01 fee). Claims, lookups and `/verify` are free.
- Payment settles to the operator's `payTo` wallet. Nothing is escrowed and no route spends a credit.
- Both rails default to test networks (`base-sepolia`, `solana-devnet`). `x402.org/facilitator` lists only test networks.
- `SIGNING_SECRET` defaults to a public string. Say so in docs, never rely on it.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-gift-agent/issues
- Questions and ideas: https://github.com/nirholas/x402-gift-agent/discussions
- Security issues: report privately at https://github.com/nirholas/x402-gift-agent/security/advisories/new, never in a public issue.
