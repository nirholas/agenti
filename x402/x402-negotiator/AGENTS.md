# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4045). `POST /offers`, `POST /counter/:offerId` and `POST /accept/:offerId` are $0.001 each, paid in USDC over x402 on Base or Solana. Free: `GET /threads/:id`, `POST /verify`, `POST /verify-chain`, `GET /healthz`, `GET /.well-known/x402`, `GET /skill.md`. Instruments are HMAC-SHA256 signed over canonical JSON (`src/sign.ts`) and linked by `prevSignature` and `prevHash` (`src/service.ts`). Thread state is kept in memory and written best-effort to `data/threads.json` under the working directory. `src/app.ts` builds the app, `src/server.ts` listens.

- Homepage: https://nirholas.github.io/x402-negotiator/
- Source: https://github.com/nirholas/x402-negotiator
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/app.ts`: Express app, prices, prechecks, route handlers (no listen)
- `src/server.ts`: loads .env and listens on PORT
- `src/payments.ts`: dual-rail 402 paywall, verify and settle, prechecks that run before settlement
- `src/service.ts`: ThreadStore, validation, offer/counter/accept, concession analysis, chain verification
- `src/sign.ts`: canonical JSON and HMAC-SHA256 signing
- `src/schemas.ts`: generated route schemas published in the 402 and /.well-known/x402
- `tests/`: `tsx --test` (validation before settlement, pricing and rounding)
- `examples/`: agent client, curl and MCP walkthroughs
- `docs/`: GitHub Pages site (served from `main` `/docs`)
- `public/`: served files including the x402 manifest
- `plugins/`: the Claude Code plugin

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| build | `npm run build` |
| test | `npm test` |
| example client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Anything that can be refused without the payment (bad body, unknown instrument id) belongs in `PRECHECKS` in `src/app.ts`, because the paywall settles before the handler runs (`tests/paid-validation.test.ts`).
- Refusals that depend on thread state (not a party, not your turn, stale, closed) stay in the handlers: they are paid and return a signed rejection.
- Money is rounded with `roundUsd` (6 decimals, USDC precision) so unit price times quantity equals the signed price (`tests/pricing.test.ts`). `round2` is for percentages only.
- Keep `openapi.json`, `public/openapi.json`, `skill.md` and `docs/api.md` consistent when a route or field changes.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-negotiator/issues
- Questions and ideas: https://github.com/nirholas/x402-negotiator/discussions
- Security issues: report privately at https://github.com/nirholas/x402-negotiator/security/advisories/new, never in a public issue.
