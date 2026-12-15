# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express and TypeScript server that sells eBay listing search and deal verdicts to AI agents over x402, paid per call in USDC on Solana or Base. Port 4022. Serves 19 fixture listings until eBay credentials are set.

- Homepage: https://nirholas.github.io/x402-shop-scout/
- Source: https://github.com/nirholas/x402-shop-scout
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, route prices and handlers (`/search`, `/deal-check/**`, free `/health` and discovery).
- `src/payments.ts`: dual-rail x402 paywall. Settles payment before the handler runs. Solana and Base use separate facilitators.
- `src/service.ts`: source selection (`ebay` or `fixture`), search, and the deal verdict math.
- `src/ebay.ts`: eBay Browse API client (OAuth client credentials or a raw token).
- `src/fixtures.ts`: the 19 fixture listings and the fixture comparables rule.
- `src/schemas.ts`: route schemas for the 402 `outputSchema`, generated from `openapi.json`.
- `tests/ebay.test.ts`: tests with a stubbed `fetch`.
- `public/` is served by the app. `docs/` is the GitHub Pages site. They are different files.
- `plugins/x402-shop-scout/`: Claude Code plugin skill. `vendor/bigint-buffer/`: patched dependency used by an override.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing descriptions. `llms-full.txt` is the README up to the growth footer.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| build / start | `npm run build`, `npm start` |
| typecheck | `npm run typecheck` |
| tests | `npm test` (Node built-in runner, Node 22.7 or newer for type stripping) |
| paying client | `PRIVATE_KEY=0x... npm run client` |

Run the commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Facts to keep true

- The paywall settles payment before the handler runs, so a 400, 404 or 502 after payment is not refunded.
- `FACILITATOR_URL` is the Base facilitator, `SOLANA_FACILITATOR_URL` the Solana one. The default Solana fee payer is PayAI's devnet sponsor while the default Solana network is mainnet.
- `source` in every response says whether it came from eBay or from fixtures. Never present fixture data as live.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-shop-scout/issues
- Questions and ideas: https://github.com/nirholas/x402-shop-scout/discussions
- Security issues: report privately at https://github.com/nirholas/x402-shop-scout/security/advisories/new, never in a public issue.
