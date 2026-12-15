# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4021) that turns `config/catalog.json` into a pay-per-item store. `GET /buy/:sku` is paywalled at the item's price (USDC on Base or Solana over x402) and returns a signed download link for digital items or a signed order confirmation for physical ones. It is a template with a demo catalog: nothing is shipped or stocked.

- Homepage: https://nirholas.github.io/x402-storefront/
- Source: https://github.com/nirholas/x402-storefront
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, per-SKU price resolution, paywall wiring
- `src/payments.ts`: dual-rail 402 challenge, facilitators, settlement (copied across the x402 repos)
- `src/service.ts`: catalog loading, purchases, download tokens, order ledger (`data/orders.json`)
- `src/sign.ts`: HMAC-SHA256 over sorted-key JSON, and signed tokens
- `src/schemas.ts`: GENERATED from `public/openapi.json` by `npm run schemas` (`scripts/gen-schemas.ts`); do not hand-edit
- `src/solana-checkout.ts`: helper route for the Phantom browser flow
- `config/catalog.json`: the items and prices; `assets/`: files sold as digital goods
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, curl walkthrough, MCP tool notes
- `plugins/`, `.claude-plugin/`: Claude Code plugin
- `README.md`
- `LICENSE`
- `package.json`

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` (`tsc`) |
| typecheck | `npm run typecheck` |
| regenerate schemas | `npm run schemas` |
| paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script: run `npm run typecheck` before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- When a route or catalog field changes, update `public/openapi.json`, run `npm run schemas`, and keep `skill.md`, `public/.well-known/x402` and `docs/api.md` consistent.
- Payment settles before the `/buy/:sku` handler runs, so any new validation after payment must still return something the buyer can act on.

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-storefront/issues
- Questions and ideas: https://github.com/nirholas/x402-storefront/discussions
- Security issues: report privately at https://github.com/nirholas/x402-storefront/security/advisories/new, never in a public issue.
