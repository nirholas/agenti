# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4036) that stores account credentials encrypted (AES-256-GCM, scrypt-derived key) and mints scoped, expiring HMAC tokens from them. `POST /links` ($0.01) creates a link and returns a signed record. `GET /links/:id/token` ($0.002) mints a token. Metadata, challenge, token verification and revocation are free. Every 402 offers USDC on Base and on Solana. Links live in `data/links.json` (relative to the working directory). The service never calls the linked service and no route returns the stored credentials. There is no test suite.

- Homepage: https://nirholas.github.io/x402-account-link/
- Source: https://github.com/nirholas/x402-account-link
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, prices (`PRICES`) and the paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, verify and settle (both run before the route handler)
- `src/service.ts`: link creation, token minting, verification, revocation and the owner-signature check (imports `viem`)
- `src/crypto.ts`: AES-256-GCM encryption, key derived with scrypt from `VAULT_KEY`
- `src/sign.ts`: HMAC signing of link proofs and tokens with `SIGNING_SECRET`
- `src/schemas.ts`: route schemas published in the 402; mirror `openapi.json`
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`, `plugins/x402-account-link/` (Claude Code plugin), `skill.md`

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

There is no test or lint script: run `npm run build` (tsc) before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Keep `openapi.json`, `public/openapi.json`, `skill.md`, `public/.well-known/x402`, `docs/api.md` and `src/schemas.ts` consistent when a route or field changes.
- Known gap: `src/payments.ts` settles the payment before the handler runs, so a 4xx from a paid route is still charged. A fix settles only after a `2xx`; do not document the current order as intended.
- Defaults are public (`SIGNING_SECRET`, `VAULT_KEY`, pay-to addresses, devnet `SOLANA_FEE_PAYER` on a mainnet default). Never present them as production-safe.
- Node range is `^22.20.0 || >=24.5.0` (`engines`).
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-account-link/issues
- Questions and ideas: https://github.com/nirholas/x402-account-link/discussions
- Security issues: report privately at https://github.com/nirholas/x402-account-link/security/advisories/new, never in a public issue.
