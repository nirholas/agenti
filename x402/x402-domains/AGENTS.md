# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express and TypeScript server that sells live RDAP domain lookups to AI agents over x402. Two paid routes: `GET /check/:domain` ($0.001) and `POST /bulk` ($0.005, up to 50 domains), paid in USDC on Solana or Base. There is no upstream API key and no fixture mode.

- Homepage: https://nirholas.github.io/x402-domains/
- Source: https://github.com/nirholas/x402-domains
- License: Apache License 2.0 (see the LICENSE file)
- Runtime: Node.js `^22.20.0` or `>=24.5.0`

## Repository layout

- `src/server.ts`: Express app and routes (port 4026 by default).
- `src/service.ts`: RDAP lookup (IANA bootstrap, 24 hour cache of the bootstrap file only, `rdap.org` fallback, status decision).
- `src/payments.ts`: dual-rail x402 paywall. Solana settles through `SOLANA_FACILITATOR_URL`, Base through `FACILITATOR_URL`.
- `src/schemas.ts`: route schemas published in the 402 challenge, generated from `openapi.json`.
- `tests/service.test.ts`: unit tests for the status decision, with `fetch` stubbed.
- `public/`: files the app serves (`.well-known/x402`, `index.html`, `openapi.json`, `og.png`). `docs/` is the GitHub Pages site and is a different set of files.
- `plugins/x402-domains/`: Claude Code plugin with a lookup skill.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing descriptions.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev server on :4026 | `npm run dev` |
| tests | `npm test` (Node built-in runner, `--experimental-transform-types`) |
| build | `npm run build` |
| run built server | `npm start` |
| paid client example (Base Sepolia) | `PRIVATE_KEY=0x... npm run client` |

Run `npm test` and `npm run build` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Facts to keep true

- `unknown` is never `available`. A 404 counts as `available` only when it comes from the TLD's own RDAP server, not from the `rdap.org` "No RDAP service" answer.
- `llms-full.txt` is the README up to the `three.ws:growth` marker. Regenerate it when the README changes.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-domains/issues
- Questions and ideas: https://github.com/nirholas/x402-domains/discussions
- Security issues: report privately at https://github.com/nirholas/x402-domains/security/advisories/new, never in a public issue.
