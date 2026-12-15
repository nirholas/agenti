# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, HTTP port 4035) with a built-in inbound SMTP server (port 2525 by default) that rents disposable mailboxes to agents and sells the verification codes extracted from the mail they receive over x402. `POST /mailbox` ($0.01) returns a relay address and a bearer token, `GET /codes/:token` ($0.002) returns ranked codes, and `GET /messages/:token` (free) says whether mail has arrived. Every 402 offers USDC on Base and on Solana. Mailboxes and mail persist to `data/mailboxes.json`. It is not a demo: the SMTP server, parser and extractor are real and need no API keys. There is no test suite.

- Homepage: https://nirholas.github.io/x402-otp-relay/
- Source: https://github.com/nirholas/x402-otp-relay
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, prices (`PRICES`) and the paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, and verify plus settle before the handler runs
- `src/mailbox.ts`: `MailboxStore` (create, TTL, delivery, persistence) and `localPartFor`
- `src/smtp.ts`: `SmtpRelay`, the inbound SMTP listener (550 for unknown recipients, 1 MB cap)
- `src/extract.ts`: the OTP extractor (labelled, structural and magic-link tiers, false-positive filters)
- `src/sign.ts`: HMAC signing of mailbox and code records
- `src/schemas.ts`: route schemas published in the 402; mirror `openapi.json`
- `src/index.ts`: the library entry point (the npm package exports)
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`, `plugins/`, `vendor/bigint-buffer` (patched dependency, see `overrides`)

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
| client example | `PRIVATE_KEY=0x... npm run client` |

There is no test or lint script: run `npm run build` (tsc) before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `openapi.json`, `public/openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- Payment settles before the route handler runs (`src/payments.ts`), so any 4xx a paid handler returns after that point still costs the payer. Do not describe a paid route as "not charged on error" unless validation happens ahead of the paywall.
- Node range is `^22.20.0 || >=24.5.0` (`engines`).
- Read `.env.example` and the README section "Payment rails" before changing network, facilitator or fee-payer handling: the defaults are testnet Base, mainnet Solana and a devnet fee payer.

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-otp-relay/issues
- Questions and ideas: https://github.com/nirholas/x402-otp-relay/discussions
- Security issues: report privately at https://github.com/nirholas/x402-otp-relay/security/advisories/new, never in a public issue.
