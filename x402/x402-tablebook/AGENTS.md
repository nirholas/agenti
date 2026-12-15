# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4021) that books restaurant tables over x402. `GET /availability` ($0.001) lists open slots and `POST /book` ($0.01) returns the reservation, cancel token, refund terms and an ICS invite. Cancelling, lookups and `/info` are free. Every 402 offers USDC on Base and on Solana. Reservations and a hold/refund/forfeit ledger live in `data/*.json`; the ledger is a record, no refund is sent on-chain. There is no test suite.

- Homepage: https://nirholas.github.io/x402-tablebook/
- Source: https://github.com/nirholas/x402-tablebook
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, prices (`PRICES`) and the paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, verify before the handler and settle after a `2xx`
- `src/service.ts`: availability, booking, cancellation and the ledger (all validation lives here)
- `src/sign.ts`, `src/store.ts`: HMAC signing and the JSON file store
- `src/schemas.ts`: route schemas published in the 402; mirror `openapi.json`
- `src/checkout.ts`, `src/ics.ts`: Solana browser checkout mount and the calendar invite
- `config/tables.json`: restaurant, hours, tables, durations and refund policy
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
- `PRICES.book` in `src/server.ts` is what x402 charges; `refundPolicy.holdPrice` in the config is only text in the ledger. Change both together.
- Node range is `^22.20.0 || >=24.5.0` (`engines`).

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-tablebook/issues
- Questions and ideas: https://github.com/nirholas/x402-tablebook/discussions
- Security issues: report privately at https://github.com/nirholas/x402-tablebook/security/advisories/new, never in a public issue.
