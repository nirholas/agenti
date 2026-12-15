# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

A self-hosted Express service that sells flight offers, re-priced fares and fare-drop checks over HTTP, paid per call in USDC on Solana or Base through x402. It wraps the Amadeus Self-Service API when `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are set and serves deterministic fixtures otherwise.

- Homepage: https://nirholas.github.io/x402-flight-search/
- Source: https://github.com/nirholas/x402-flight-search
- Primary language: TypeScript (ESM, Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: routes, prices (`PRICES`), startup banner, error mapping.
- `src/payments.ts`: dual-rail x402 paywall (`buildRails`, `paywall`). One facilitator per rail.
- `src/service.ts`: search, price and fare-check logic, input validation, the in-memory live offer cache.
- `src/amadeus.ts`: Amadeus OAuth and HTTP adapter. `src/fixtures.ts`: deterministic fixture offers.
- `src/schemas.ts`: GENERATED from `public/openapi.json` by `npm run schemas`. Do not hand edit.
- `public/`: served by the app (`openapi.json`, `.well-known/x402`, `index.html`). `docs/`: the GitHub Pages site (legacy build from `main:/docs`, `.nojekyll`), a different set of files.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing files at the repo root. `examples/`, `plugins/`: client examples and a Claude Code plugin.

## Rules specific to this repo

- The paywall settles payment before the route handler runs, so validation errors, 404s and 502s are charged. Keep that stated in the README and `skill.md` if you touch the flow.
- Solana defaults to mainnet (only `SOLANA_NETWORK=devnet` switches it) while Base defaults to `base-sepolia`. Keep docs consistent with `buildRails()`.
- The Solana accept must carry `extra.feePayer` (PayAI's published sponsor per network by default), otherwise clients cannot build the payment. Changing `SOLANA_FACILITATOR_URL` requires changing `SOLANA_FEE_PAYER`.
- Fixture responses are labelled `source: "fixture"`. Never present fixture fares as real.
- Prices live in `PRICES` in `src/server.ts`; keep `public/openapi.json`, `public/.well-known/x402`, `skill.md` and the docs in step with them.

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| start | `npm start` |
| build | `npm run build` |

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

- Bugs and feature requests: https://github.com/nirholas/x402-flight-search/issues
- Questions and ideas: https://github.com/nirholas/x402-flight-search/discussions
- Security issues: report privately at https://github.com/nirholas/x402-flight-search/security/advisories/new, never in a public issue.
