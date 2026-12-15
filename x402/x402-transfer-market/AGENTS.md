# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-transfer-market is a TypeScript Express service that resells held bookings between wallets behind an x402 paywall (USDC on Base or Solana). Two routes are paid: `POST /list` (flat $0.005) and `POST /buy/:listingId` (the listing's own ask, floor $0.25 for an unknown listing). Everything else is free. State is file-based and artifacts are HMAC-SHA256 signed. It is a demo: booking tokens are minted by a free route, not tied to a real reservation system.

- Homepage: https://nirholas.github.io/x402-transfer-market/
- Source: https://github.com/nirholas/x402-transfer-market
- Language: TypeScript, Node `^22.20.0 || >=24.5.0`, port 4023
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, paywall config, routes
- `src/payments.ts`: dual-rail x402 paywall (per-rail facilitator, settles before the handler runs)
- `src/service.ts`: mint, list, buy logic, ask limits (`LIST_FEE`, `MIN_ASK`, `MAX_ASK`, `DEFAULT_ASK`)
- `src/sign.ts`: HMAC-SHA256 signing and `verify`; `SIGNING_SECRET` defaults to a public dev value
- `src/store.ts`: JSON file store under `DATA_DIR` (`tokens.json`, `listings.json`, `transfers.json`)
- `src/wallet.ts`: EVM and Solana wallet parsing; `src/checkout.ts`: Solana helper for the browser modal; `src/schemas.ts`: route output schemas
- `public/`: browser demo and `/.well-known/x402`; `docs/`: GitHub Pages site (legacy build from `main:/docs`); `examples/`: client and curl walkthrough
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing docs, keep them in step with `src/`
- `vendor/bigint-buffer`: patched dependency referenced from `package.json` overrides

## Setup

```bash
npm install
cp .env.example .env
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| build | `npm run build` |
| start built server | `npm start` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script. Run `npm run build` (tsc) before finishing a change. Because payment settles before the handlers run, validate input in a way that does not charge callers when you change routes.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-transfer-market/issues
- Questions and ideas: https://github.com/nirholas/x402-transfer-market/discussions
- Security issues: report privately at https://github.com/nirholas/x402-transfer-market/security/advisories/new, never in a public issue.
