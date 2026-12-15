# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-print-mail is a TypeScript Express service that sends physical letters and postcards through Lob behind a dual-rail x402 paywall (USDC on Base or Solana). Two routes are paid: `POST /letters` ($0.05) and `POST /postcards` ($0.03). The proof PDF comes back base64 in the response. With no `LOB_API_KEY` it renders a fixture proof locally and mails nothing; a `test_` key mails nothing either; only a `live_` key mails real paper.

- Homepage: https://nirholas.github.io/x402-print-mail/
- Source: https://github.com/nirholas/x402-print-mail
- Language: TypeScript, Node `^22.20.0 || >=24.5.0`, port 4024
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, price table, free and paid routes
- `src/payments.ts`: dual-rail x402 paywall (per-rail facilitator; verifies and settles before the handler runs; Solana is mainnet unless `SOLANA_NETWORK=devnet`)
- `src/service.ts`: validation and the Lob or fixture path for letters and postcards
- `src/lob.ts`: Lob API adapter (used when `LOB_API_KEY` is set); `src/fixtures.ts`, `src/pdf.ts`: fixture mail ids, delivery dates and the PDF writer
- `src/schemas.ts`: route schemas copied into each 402
- `public/`: browser checkout demo, `/.well-known/x402`, `favicon.svg`, `og.svg`; `docs/`: GitHub Pages site (legacy build from `main:/docs`)
- `examples/`: agent client and MCP walkthrough; `plugins/`: Claude Code plugin and skill
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing docs, keep them in step with `src/`
- `vendor/bigint-buffer`: patched dependency referenced from `package.json` overrides

## Setup

```bash
npm install
cp .env.example .env
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| build | `npm run build` |
| start built server | `npm start` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script. Run `npm run build` (tsc) before finishing a change. Never put a `live_` Lob key in a shared or committed environment: every paid call mails real paper.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-print-mail/issues
- Questions and ideas: https://github.com/nirholas/x402-print-mail/discussions
- Security issues: report privately at https://github.com/nirholas/x402-print-mail/security/advisories/new, never in a public issue.
