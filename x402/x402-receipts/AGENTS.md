# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4033) that turns an x402 settlement id into an accounting record. `GET /receipt/:tx` ($0.001) resolves a Base transaction hash or a Solana signature, `GET /export` ($0.01) returns the ledger as CSV and JSON. `POST /annotate/:tx` (needs `X-Admin-Key`), `GET /summary`, `POST /verify` and `GET /health` are free. Every 402 offers USDC on Base and on Solana, each through its own facilitator. Receipts are signed with HMAC-SHA256 (`SIGNING_SECRET`).

- Homepage: https://nirholas.github.io/x402-receipts/
- Source: https://github.com/nirholas/x402-receipts
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, the pre-paywall lookup validation, wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, fee payer, settlement (settles before the route handler runs)
- `src/chain.ts`: identifier validation and on-chain resolution for Base (viem) and Solana (web3.js)
- `src/ledger.ts`: the JSON-file ledger, summary, CSV
- `src/sign.ts`: HMAC signing over canonical JSON
- `src/schemas.ts`: route schemas published in the 402; derive from `openapi.json`
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, curl and MCP walkthroughs
- `tests/`: `tsx --test`
- `plugins/ and .claude-plugin/`: the Claude Code plugin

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
- Anything that can be rejected offline (identifier shape, network name) must be checked before the paywall, because `src/payments.ts` settles payment before the route handler runs. See `tests/lookup-validation.test.ts`.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-receipts/issues
- Questions and ideas: https://github.com/nirholas/x402-receipts/discussions
- Security issues: report privately at https://github.com/nirholas/x402-receipts/security/advisories/new, never in a public issue.
