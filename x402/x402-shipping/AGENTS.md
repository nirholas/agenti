# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-shipping is an Express (TypeScript, ESM) service that puts shipping rate shopping and label purchase behind an x402 paywall. It listens on port 4023, charges $0.003 for `POST /rates` and $0.02 for `POST /label`, and accepts USDC on Solana or Base. Providers are Shippo or EasyPost (test mode by default); with neither key it serves a deterministic fixture rater labelled `"source": "fixture"`.

- Homepage: https://nirholas.github.io/x402-shipping/
- Source: https://github.com/nirholas/x402-shipping
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, price table, free routes, the two paid handlers.
- `src/payments.ts`: dual-rail x402 paywall. One facilitator per rail (`FACILITATOR_URL` for EVM, `SOLANA_FACILITATOR_URL` for Solana, default PayAI). Solana defaults to mainnet, Base to `base-sepolia`.
- `src/service.ts`: request validation, `quoteRates`, `buyLabel`, `ServiceError`.
- `src/carriers.ts`: Shippo and EasyPost clients and test-mode detection. `src/fixtures.ts`: the fixture rater and PDF generator. `src/schemas.ts`: call and output schemas republished in the 402 body (generated from `openapi.json`).
- `vendor/bigint-buffer`: local patched copy referenced from `package.json` (`file:vendor/bigint-buffer`); do not delete.
- `public/`: files the app serves. `docs/` is the separate GitHub Pages site (legacy build from `main:/docs`).
- `examples/`: `agent-client.ts`, `curl.md`, `mcp-tool.md`. `plugins/x402-shipping`: Claude Code plugin.
- Root: `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt` (generated from the README, cut before `## Star History`).

## Setup

```bash
npm install
cp .env.example .env   # optional, every value has a default
```

## Rules specific to this repo

- The paywall settles payment before the handlers run, so validation errors and carrier errors are charged. Keep the docs saying so unless you move validation ahead of settlement.
- Never make a live (non-test) provider call from a script or test; a production key buys real labels.
- Keep `.env.example`, `skill.md`, `docs/` and `public/.well-known/x402` in step when you change a facilitator, network or fee payer.
- There is no test suite. Verify with `npm run typecheck` and a live probe (`PORT=4099 npm run dev`, then POST to `/rates` and read the 402).

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` |
| typecheck | `npm run typecheck` |

Run the typecheck command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-shipping/issues
- Questions and ideas: https://github.com/nirholas/x402-shipping/discussions
- Security issues: report privately at https://github.com/nirholas/x402-shipping/security/advisories/new, never in a public issue.
