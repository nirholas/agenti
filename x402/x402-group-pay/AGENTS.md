# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4041) that pools fixed USDC shares from several wallets over x402. `POST /pools` ($0.001) opens a pool, `POST /pools/:id/pay` (one `SHARE_UNIT`, default $0.01) records a contribution and returns an HMAC-signed receipt, and `GET /pools/:id/proof` returns a signed funded proof once the pool is full. Every 402 offers USDC on Base and on Solana. It is not an escrow: shares settle straight to the configured receive addresses.

- Homepage: https://nirholas.github.io/x402-group-pay/
- Source: https://github.com/nirholas/x402-group-pay
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes and paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, settlement (the same file is copied across the x402 repos)
- `src/service.ts`: `PoolStore`, pool lifecycle, receipts, refund claims, funded proof (state in `data/pools.json`)
- `src/sign.ts`: HMAC-SHA256 over sorted-key JSON
- `src/payer.ts`: reads payer, rail and settlement from the paywall receipt
- `src/schemas.ts`: route schemas published in each 402, generated from `public/openapi.json`
- `public/`: served by the app (`index.html` checkout page, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, curl walkthrough, MCP tool notes
- `plugins/`, `.claude-plugin/`: Claude Code plugin
- `vendor/bigint-buffer`: patched local copy pinned through `overrides`
- `README.md`
- `LICENSE`
- `package.json`

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` (`tsc`) |
| typecheck | `npx tsc --noEmit` |
| paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script: run `npx tsc --noEmit` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `public/openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- Payment settles before a route handler runs, so handlers must always return a signed artifact (receipt or refund claim) rather than an unsigned error.

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-group-pay/issues
- Questions and ideas: https://github.com/nirholas/x402-group-pay/discussions
- Security issues: report privately at https://github.com/nirholas/x402-group-pay/security/advisories/new, never in a public issue.
