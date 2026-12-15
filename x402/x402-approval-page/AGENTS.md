# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4040). Free: `POST /requests` (opens a request, returns `approvalUrl`, `pollUrl`, `payUrl` and a one-time `agentToken`), `POST /requests/:id/decline`, `POST /verify`, `GET /a/:id` (server-rendered page a human opens), `GET /requests`, `GET /health`, `GET /skill.md`, `GET /.well-known/x402`, and `POST /api/x402-checkout` for the Solana modal (mounted only when the optional packages import). Paid: `GET /requests/:id` ($0.001, the agent's poll) and `POST /requests/:id/approve` (priced at the request's own `amountUsd`, nominal $0.0001 when there is no live pending invoice). Requests live in memory unless `DATA_FILE` is set. Grants and outcomes are HMAC-SHA256 signed (`src/sign.ts`). `src/app.ts` builds the app, `src/server.ts` listens.

- Homepage: https://nirholas.github.io/x402-approval-page/
- Source: https://github.com/nirholas/x402-approval-page
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/app.ts`: Express app, paid route prices and prechecks, route handlers (no listen)
- `src/server.ts`: loads .env and listens on PORT
- `src/payments.ts`: dual-rail 402 paywall, verify and settle, prechecks that run before settlement
- `src/service.ts`: request store, create, approve, decline, outcome, expiry, pricing
- `src/sign.ts`: canonical JSON and HMAC-SHA256 signing
- `src/page.ts`: the server-rendered approval page
- `src/schemas.ts`: route schemas published in the 402 and /.well-known/x402
- `tests/`: `tsx --test` (refusals before settlement, signing, limits, input)
- `docs/`: GitHub Pages site (served from `main` `/docs`)
- `public/`: served files including the x402 manifest and openapi.json
- `examples/`: agent client, curl and MCP walkthroughs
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
| example agent client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Anything that can be refused without the payment (unknown id, declined or expired request) belongs in a route `precheck` in `src/app.ts`, because the paywall settles before the handler runs (`tests/paid-validation.test.ts`).
- An unpaid call to a paid route must still get a 402 with both rails, even for an unknown id.
- Env limits (`MAX_APPROVAL_USD`, `DEFAULT_TTL_SECONDS`) use `positiveEnv` so a typo cannot disable them (`tests/limits.test.ts`).
- Never return `agentToken` or `grantToken` from the free `GET /requests` listing (`tests/signing-and-listing.test.ts`).
- Keep `openapi.json`, `public/openapi.json`, `skill.md` and `docs/api.md` consistent when a route or field changes.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-approval-page/issues
- Questions and ideas: https://github.com/nirholas/x402-approval-page/discussions
- Security issues: report privately at https://github.com/nirholas/x402-approval-page/security/advisories/new, never in a public issue.
