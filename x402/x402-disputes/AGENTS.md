# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4025) that records payment disputes as signed artifacts. `POST /cases` ($0.01) files a case with hashed evidence, `GET /cases/:id` ($0.001) returns a signed status snapshot, `POST /rule/:id` (needs `X-Arbiter-Key`) issues a signed ruling with a refund instruction. `GET /cases`, `GET /rulings/:caseId`, `POST /evidence/hash`, `POST /verify` and `GET /health` are free. Every 402 offers USDC on Base and on Solana, each through its own facilitator. Artifacts are signed with HMAC-SHA256 (`SIGNING_SECRET`).

- Homepage: https://nirholas.github.io/x402-disputes/
- Source: https://github.com/nirholas/x402-disputes
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, paywall wiring and the pre-settlement prechecks
- `src/payments.ts`: dual-rail 402 challenge, facilitators, fee payer discovery, verify and settle (a spec's `precheck` runs before settlement when X-PAYMENT is present)
- `src/service.ts`: case validation, evidence hashing, status snapshots, rulings, refund amount formatting
- `src/sign.ts`: HMAC signing over canonical JSON, `verify()`
- `src/wallet.ts`: EVM and Solana wallet parsing
- `src/store.ts`: JSON-file persistence in DATA_DIR
- `src/schemas.ts`: route schemas published in the 402; keep in step with `openapi.json`
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, curl and MCP walkthroughs
- `tests/`: `tsx --test`
- `plugins/`: the Claude Code plugin

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` |
| test | `npm test` |
| paid client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- `src/payments.ts` settles payment before the route handler runs. Anything that can be rejected without settling (malformed case, unknown case id) belongs in a route's `precheck`, not only in the handler. See `tests/service.test.ts`.
- Refund amounts keep up to six decimals (`formatUsd` in `src/service.ts`); never format money with `toFixed(2)`.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-disputes/issues
- Questions and ideas: https://github.com/nirholas/x402-disputes/discussions
- Security issues: report privately at https://github.com/nirholas/x402-disputes/security/advisories/new, never in a public issue.
