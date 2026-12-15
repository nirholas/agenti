# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-movies is a TypeScript Express service that sells movie search, detail bundles and ranked recommendations per call, paid in USDC on Solana or Base through x402. Without `TMDB_API_KEY` or `TMDB_ACCESS_TOKEN` it serves a deterministic fixture catalogue labelled `source: "fixture"`.

- Homepage: https://nirholas.github.io/x402-movies/
- Source: https://github.com/nirholas/x402-movies
- Primary language: TypeScript (ESM, strict)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, routes, input validation, startup banner.
- `src/payments.ts`: the dual-rail x402 paywall (one 402 offering Solana and Base), per-rail facilitators and the Solana fee payer. It verifies and settles before the handler runs.
- `src/service.ts`: TMDB adapter, fixture catalogue, and the recommendation ranking.
- `src/schemas.ts`: Bazaar `outputSchema` per route, generated from `openapi.json`. Keep it in step with the spec.
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`, favicon, og image).
- `docs/`: the GitHub Pages site (`index.html`, `sitemap.xml`, `llms.txt`, tutorial, API, agents). Pages is a legacy build from `main:/docs`, so a push deploys it.
- `examples/`: `agent-client.ts` (Base rail, `npm run client`), `curl.md`, `mcp-tool.md`.
- `plugins/` and `.claude-plugin/`: the Claude Code plugin.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing contracts. `llms-full.txt` is the README up to `## Star History`.

## Rules specific to this repo

- Solana defaults to mainnet (`SOLANA_NETWORK=devnet` flips it), Base defaults to `base-sepolia`. Do not describe the defaults as "test networks".
- Each rail settles through its own facilitator: `FACILITATOR_URL` (Base, default x402.org) and `SOLANA_FACILITATOR_URL` (Solana, default PayAI). The Solana accept must carry `extra.feePayer`, or clients cannot build the payment.
- Settlement happens before the handler, so 400, 404 and 502 responses are charged. Keep that stated in the README when behaviour changes.
- Never present fixture data as real. Every response keeps its `source` field.
- No test suite exists. `npm run build` typechecks; run it after every change.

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
| typecheck | `npm run typecheck` |

Run the build command above (it typechecks) before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-movies/issues
- Questions and ideas: https://github.com/nirholas/x402-movies/discussions
- Security issues: report privately at https://github.com/nirholas/x402-movies/security/advisories/new, never in a public issue.
