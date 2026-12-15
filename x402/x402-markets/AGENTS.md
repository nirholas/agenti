# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-markets is a TypeScript Express service that sells crypto spot prices (CoinGecko) and SEC filings (EDGAR) per request behind an x402 paywall that takes USDC on Base or Solana. Both upstreams are keyless and called live.

- Homepage: https://nirholas.github.io/x402-markets/
- Source: https://github.com/nirholas/x402-markets
- Primary language: TypeScript (ESM, Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, the paid route table (`GET /price/:coinId` $0.001, `GET /filings/:ticker` $0.003), free routes, error mapping.
- `src/payments.ts`: dual-rail x402 paywall. Builds the 402 `accepts` for Base and Solana, then verifies and settles through the facilitator. Network and payTo come from env.
- `src/service.ts`: CoinGecko and EDGAR clients, coin aliases, form and 8-K item glossaries.
- `src/schemas.ts`: output schemas advertised in the 402 challenge.
- `public/`: files served by the app itself (`.well-known/x402`, `openapi.json`, `index.html`, favicon, og image).
- `docs/`: the GitHub Pages site (legacy build from `main:/docs`, `.nojekyll`). Separate from `public/`.
- `examples/`: agent client, curl walkthrough, MCP tool config. `plugins/` and `.claude-plugin/`: Claude Code plugin.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt` at the root: agent-facing contracts. `llms-full.txt` is the README up to `## Star History`; regenerate it after editing the README.

## Setup

```bash
npm install
npm run dev     # http://localhost:4023, no configuration needed
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| typecheck | `npm run typecheck` |
| buy from an agent | `PRIVATE_KEY=0x... npm run client` |

There is no test suite in this repository. Run `npm run typecheck` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Gotchas

- The paywall settles the payment before the route handler runs (`src/payments.ts`), so validation errors and upstream failures after it are not refunded. Do not document "nothing settled" for those paths.
- `SOLANA_NETWORK` flips to devnet only when it equals `devnet`; any other value (including unset) means Solana mainnet.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-markets/issues
- Questions and ideas: https://github.com/nirholas/x402-markets/discussions
- Security issues: report privately at https://github.com/nirholas/x402-markets/security/advisories/new, never in a public issue.
