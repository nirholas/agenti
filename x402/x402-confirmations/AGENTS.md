# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-confirmations is an Express and TypeScript server that normalizes booking confirmations (restaurant, hotel, order, flight, appointment; JSON or freeform text) into a canonical record, a base64 ICS invite and an HMAC signature, and sells signed status snapshots. It is paid per call in USDC on Solana or Base over x402. There is no third-party upstream.

- Homepage: https://nirholas.github.io/x402-confirmations/
- Source: https://github.com/nirholas/x402-confirmations
- Primary language: TypeScript (ESM, Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, route prices (`POST /track` $0.005, `GET /status/*` $0.001), free `POST /update/:id` and `GET /health`, port `4037`.
- `src/payments.ts`: the dual-rail x402 paywall. Builds `accepts` (Base entry, then Solana entry), verifies and settles through `useFacilitator`. Env: `NETWORK`, `FACILITATOR_URL`, `SOLANA_NETWORK`, `SOLANA_FACILITATOR_URL`, `SOLANA_FEE_PAYER`, `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS`.
- `src/service.ts`: `track`, `status`, `update`, the normalizer, and the store persisted to `data/confirmations.json` (gitignored).
- `src/sign.ts`: canonical JSON, HMAC-SHA256 signing keyed by `SIGNING_SECRET` (public dev default when unset).
- `src/ics.ts`: dependency-free RFC 5545 writer. `src/schemas.ts`: per-route output schemas copied into the 402.
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`). `docs/`: the GitHub Pages site (legacy build from `main:/docs`) plus `api.md`, `agents.md`, `tutorial.md`. They are different files.
- `examples/` (`agent-client.ts`, `curl.md`, `mcp-tool.md`), `plugins/x402-confirmations` (Claude Code plugin), `skill.md`, `openapi.json`.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| type-check and compile | `npm run build` |
| run compiled server | `npm start` |
| example paying client (EVM rail) | `PRIVATE_KEY=0x... npm run client` |

The repo has no test suite. Prove a change by running `npm run build` and exercising the route with `curl` (an unpaid call returns the 402 challenge, which is enough to check prices and `accepts`).

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-confirmations/issues
- Questions and ideas: https://github.com/nirholas/x402-confirmations/discussions
- Security issues: report privately at https://github.com/nirholas/x402-confirmations/security/advisories/new, never in a public issue.
