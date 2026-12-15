# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-books is a TypeScript Express service that sells book search and public-domain book text behind a dual-rail x402 paywall (USDC on Base or Solana). Two routes are paid: `GET /search` ($0.001, OpenLibrary plus Gutendex availability) and `GET /read/:gutenbergId` ($0.01, cleaned and chaptered Project Gutenberg text). All upstreams are keyless and live; there is no fixture mode.

- Homepage: https://nirholas.github.io/x402-books/
- Source: https://github.com/nirholas/x402-books
- Language: TypeScript, Node `^22.20.0 || >=24.5.0`, port 4025
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, price table, input validation, routes
- `src/payments.ts`: dual-rail x402 paywall (one facilitator for both rails; verifies and settles before the handler runs; Solana is mainnet unless `SOLANA_NETWORK=devnet`)
- `src/service.ts`: OpenLibrary search, Gutendex lookup, Gutenberg text fetch, boilerplate stripping, chapter splitting
- `src/schemas.ts`: route schemas copied into each 402
- `public/`: landing page, `/.well-known/x402`, `favicon.svg`, `og.svg`; `docs/`: GitHub Pages site (legacy build from `main:/docs`)
- `examples/`: agent client, curl and MCP walkthroughs; `plugins/`: Claude Code plugin and skill
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing docs, keep them in step with `src/`

## Setup

```bash
npm install
cp .env.example .env
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| typecheck | `npm run typecheck` |
| build | `npm run build` |
| start built server | `npm start` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script. Run `npm run typecheck` before finishing a change. Never return invented book data when an upstream fails: respond 502.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-books/issues
- Questions and ideas: https://github.com/nirholas/x402-books/discussions
- Security issues: report privately at https://github.com/nirholas/x402-books/security/advisories/new, never in a public issue.
