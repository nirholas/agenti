# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (TypeScript, port 4024). `GET /plan` ($0.002) and `GET /delays` ($0.001) are paid in USDC over x402 on Base or Solana; `GET /stops`, `GET /routes`, `GET /health`, `GET /.well-known/x402` and `GET /skill.md` are free. Data comes live from an MBTA V3 style JSON:API feed (`GTFS_API_BASE`). `src/app.ts` builds the app, `src/server.ts` listens.

- Homepage: https://nirholas.github.io/x402-transit/
- Source: https://github.com/nirholas/x402-transit
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/app.ts`: the Express app: routes, input parsing (`readPlanInputs`, `readDelayInputs`) and the paywall prechecks
- `src/server.ts`: starts the app on PORT and prints the banner
- `src/payments.ts`: dual-rail 402 challenge, facilitators, verify and settle (a route's `precheck` runs before settlement when X-PAYMENT is present)
- `src/service.ts`: place resolution, trip planning (direct and one transfer), delay snapshots
- `src/gtfs.ts`: public feed adapter, station cache, agency-local time
- `src/schemas.ts`: route schemas published in the 402; generated from public/openapi.json by `npm run schemas`
- `scripts/gen-schemas.ts`: regenerates src/schemas.ts
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`)
- `docs/`: the GitHub Pages site (served from `main` `/docs`, `.nojekyll`, so `.md` files are served raw)
- `examples/`: paying client, curl and MCP walkthroughs
- `tests/`: `tsx --test` against local facilitator and feed servers
- `plugins/`: the Claude Code plugin

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| test | `npm test` |
| regenerate schemas | `npm run schemas` |
| paid client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- `src/payments.ts` settles payment before the route handler runs. Anything rejectable without paid work (missing params, unresolvable place, identical stops) belongs in the route's `precheck` in `src/app.ts`; see `tests/paid-validation.test.ts`.
- Edit `public/openapi.json` and run `npm run schemas` rather than editing `src/schemas.ts`.
- There is no fixture fallback by design: a feed failure is a 502, never invented times.
- Keep `skill.md`, `docs/api.md` and `public/.well-known/x402` consistent when a route or field changes.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-transit/issues
- Questions and ideas: https://github.com/nirholas/x402-transit/discussions
- Security issues: report privately at https://github.com/nirholas/x402-transit/security/advisories/new, never in a public issue.
