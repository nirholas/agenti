# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-places is an Express and TypeScript server that sells nearby-places search and place detail over the live OpenStreetMap Overpass API, paid per call in USDC on Solana or Base over x402. Places need no API key. Yelp enrichment on `/detail/:id` is optional (`YELP_API_KEY`); without it the enrichment is deterministic fixture data labelled `source: "fixture"`.

- Homepage: https://nirholas.github.io/x402-places/
- Source: https://github.com/nirholas/x402-places
- Primary language: TypeScript (ESM, Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, route prices (`GET /search` and `GET /detail/:id`, $0.002 each), input validation, port `4022`.
- `src/payments.ts`: the dual-rail x402 paywall. Builds `accepts` (Base entry, then Solana entry) and verifies and settles both through one facilitator (`FACILITATOR_URL`). Settlement happens before the handler runs.
- `src/service.ts`: Overpass queries (`searchPlaces`, `placeDetail`), Yelp matching, fixture enrichment.
- `src/schemas.ts`: per-route output schemas copied into the 402 (generated from `openapi.json`).
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`). `docs/`: the GitHub Pages site (legacy build from `main:/docs`) plus `api.md`, `agents.md`, `tutorial.md`. They are different files.
- `examples/` (`agent-client.ts`, `curl.md`, `mcp-tool.md`), `plugins/x402-places` (Claude Code plugin), `skill.md`, `openapi.json`.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| type-check | `npm run typecheck` |
| compile | `npm run build` |
| run compiled server | `npm start` |
| example paying client (EVM rail) | `PRIVATE_KEY=0x... npm run client` |

The repo has no test suite. Prove a change with `npm run typecheck` and by calling the route with `curl` (an unpaid call returns the 402 challenge, enough to check prices and `accepts`).

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-places/issues
- Questions and ideas: https://github.com/nirholas/x402-places/discussions
- Security issues: report privately at https://github.com/nirholas/x402-places/security/advisories/new, never in a public issue.
