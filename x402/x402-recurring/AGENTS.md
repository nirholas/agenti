# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4021) for recurring agent payments over x402. `POST /mandates` issues a free HMAC-signed mandate; `POST /execute/:mandateId` is the only paid route (the mandate's `pricePerRun`, default $0.005, clamped by `MAX_RUN_PRICE`) and returns a signed run report. Every 402 offers USDC on Base and on Solana. The server never pulls funds.

- Homepage: https://nirholas.github.io/x402-recurring/
- Source: https://github.com/nirholas/x402-recurring
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes and the x402 paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, settlement
- `src/service.ts`: mandates, run reservation and execution
- `src/sign.ts`, `src/store.ts`: HMAC signing and the JSON file store (`data/mandates.json`)
- `src/schemas.ts`: route schemas published in the 402; derive from `openapi.json`
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, scheduler, curl and MCP walkthroughs
- `tests/`: `tsx --test`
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
| build | `npm run build` |
| test | `npm test` |
| paid client | `PRIVATE_KEY=0x... npm run client` |
| scheduler example | `PRIVATE_KEY=0x... npm run scheduler` |

Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- A payment must never settle for a mandate that cannot deliver: keep the `reserveRun` check between verify and settle (see `tests/settle-order.test.ts`).

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-recurring/issues
- Questions and ideas: https://github.com/nirholas/x402-recurring/discussions
- Security issues: report privately at https://github.com/nirholas/x402-recurring/security/advisories/new, never in a public issue.
