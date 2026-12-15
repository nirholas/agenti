# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-news-wire is an Express (TypeScript, ESM) service that puts the keyless GDELT DOC 2.0 news API behind an x402 paywall. It listens on port 4022, charges $0.003 for `GET /query` and $0.002 for `GET /pulse`, and accepts USDC on Solana or Base. The data is live GDELT, there is no fixture mode and no cache.

- Homepage: https://nirholas.github.io/x402-news-wire/
- Source: https://github.com/nirholas/x402-news-wire
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, paid routes and prices, request validation, free routes (`/`, `/health`, `/skill.md`, `/openapi.json`).
- `src/payments.ts`: dual-rail x402 paywall. Builds the 402 `accepts` array, then verifies and settles through one facilitator per rail (`FACILITATOR_URL` for EVM, `SOLANA_FACILITATOR_URL` for Solana). Solana defaults to mainnet, Base to `base-sepolia`.
- `src/service.ts`: GDELT client. Calls are serialized at least `GDELT_MIN_GAP_MS` (5100 ms) apart; throttles surface as `GdeltThrottledError` (503).
- `src/schemas.ts`: output schemas advertised in the 402 body.
- `public/`: files the app serves (`index.html`, `openapi.json`, `.well-known/x402`). `docs/` is the separate GitHub Pages site (legacy build from `main:/docs`).
- `examples/`: `agent-client.ts` (paid client), `curl.md`, `mcp-tool.md`. `plugins/x402-news-wire`: Claude Code plugin.
- Root: `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt` (generated from the README, cut before `## Star History`).

## Setup

```bash
npm install
cp .env.example .env   # optional, every value has a default
```

## Rules specific to this repo

- The paywall settles payment before the route handler runs, so 400, 502 and 503 responses are charged. Keep the docs saying so unless you move validation ahead of settlement.
- Keep `.env.example`, `skill.md`, `docs/` and `public/.well-known/x402` in step when you change a facilitator, network or fee payer. x402.org does not settle Solana mainnet, which is why the Solana rail defaults to PayAI.
- Do not lower `GDELT_MIN_GAP_MS` defaults: GDELT throttles to about one request per 5 seconds per IP.
- There is no test suite. Verify with `npm run typecheck` and a live probe (`PORT=4099 npm run dev`, then `curl -i "localhost:4099/query?q=test"`).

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

- Bugs and feature requests: https://github.com/nirholas/x402-news-wire/issues
- Questions and ideas: https://github.com/nirholas/x402-news-wire/discussions
- Security issues: report privately at https://github.com/nirholas/x402-news-wire/security/advisories/new, never in a public issue.
