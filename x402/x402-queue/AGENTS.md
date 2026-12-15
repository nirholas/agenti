# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4025) that runs live waitlists over x402. `POST /join` ($0.01) returns a signed position token, the position and ETA, and a signed refund claim record. Watching queues, polling a position, claiming and leaving are free. Every 402 offers USDC on Base and on Solana. Tickets live in `data/tickets.json`. There is no test suite. The server never sends a refund: `claim`, `leave` and `serve` only flip flags and sign a record.

- Homepage: https://nirholas.github.io/x402-queue/
- Source: https://github.com/nirholas/x402-queue
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, prices (`PRICES`) and the paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, verify before the handler and settle after a `2xx`
- `src/service.ts`: queues, join, position, claim, leave, call-next, serve, no-show (all validation lives here)
- `src/token.ts`, `src/sign.ts`, `src/store.ts`: position tokens, HMAC signing and the JSON file store
- `src/schemas.ts`, `src/types.ts`: route schemas published in the 402 (mirror `openapi.json`) and shared types
- `src/checkout.ts`: Solana browser checkout mount
- `config/queues.json`: venue, queues and `holdPolicy`
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`, `plugins/`, `vendor/bigint-buffer` (patched dependency, see `overrides`)

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` |

There is no test or lint script: run `npm run build` (tsc) before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `openapi.json`, `public/openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- A payment must only settle after the handler succeeded. Validation errors have to stay 4xx so they never charge the payer.
- The price is set twice: `PRICES.join` in `src/server.ts` is what x402 charges and `holdPolicy.joinPrice` in `config/queues.json` is what tokens and claims print. Change both together.
- Node range is `^22.20.0 || >=24.5.0` (`engines`).
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-queue/issues
- Questions and ideas: https://github.com/nirholas/x402-queue/discussions
- Security issues: report privately at https://github.com/nirholas/x402-queue/security/advisories/new, never in a public issue.
