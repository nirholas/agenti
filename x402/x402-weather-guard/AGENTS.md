# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-weather-guard is a TypeScript Express service that sells weather forecasts and go/no-go verdicts behind a dual-rail x402 paywall (USDC on Base or Solana). Two routes are paid: `GET /forecast` ($0.001, Open-Meteo hourly data plus NWS alerts) and `POST /decision` ($0.002, verdict, reasoning, alternative windows). Both upstreams are keyless and live; there is no fixture mode.

- Homepage: https://nirholas.github.io/x402-weather-guard/
- Source: https://github.com/nirholas/x402-weather-guard
- Language: TypeScript, Node `^22.20.0 || >=24.5.0`, port 4024
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, route table with prices and pre-payment `validate` hooks, handlers
- `src/payments.ts`: dual-rail x402 paywall (one facilitator for both rails; runs a route's `validate` hook, then verifies and settles, then calls the handler; Solana is mainnet unless `SOLANA_NETWORK=devnet`)
- `src/service.ts`: Open-Meteo and NWS clients, `parseForecastQuery`, `planDecision` (all input validation), activity profiles, verdict logic
- `src/schemas.ts`: route schemas copied into each 402
- `tests/`: `go-summary.test.ts` (pure) and `paid-validation.test.ts` (starts the server against a local stub facilitator and counts settlements)
- `public/`: landing page, `/.well-known/x402`; `docs/`: GitHub Pages site (legacy build from `main:/docs`)
- `examples/`, `plugins/`: agent client, curl and MCP walkthroughs, Claude Code plugin
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing docs, keep them in step with `src/`

## Setup

```bash
npm install
cp .env.example .env   # optional
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| tests | `npm test` |
| typecheck | `npm run typecheck` |
| build | `npm run build` |
| start built server | `npm start` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

## Rules

- Any check that can reject a request as a 400 belongs in `parseForecastQuery` or `planDecision` so the paywall runs it before settling. A request that fails validation must never be charged. Add a case to `tests/paid-validation.test.ts` for each new check.
- Never return invented weather data when an upstream fails: respond 502. A NWS failure degrades to `alertStatus`, never to a failed request.
- Run `npm test` and `npm run typecheck` before finishing a change.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-weather-guard/issues
- Questions and ideas: https://github.com/nirholas/x402-weather-guard/discussions
- Security issues: report privately at https://github.com/nirholas/x402-weather-guard/security/advisories/new, never in a public issue.
