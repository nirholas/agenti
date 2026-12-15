# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

A toolkit for the SKILL-MD 1.0 format (TypeScript, Express). `src/generate.ts` turns an OpenAPI document into a skill.md, `src/validate.ts` checks one against the 23 rules in `src/spec.ts` (`SM001` to `SM023`: 10 errors, 10 warnings, 3 infos), `src/cli.ts` exposes `generate`, `validate` and `rules`. `src/app.ts` is the Express app (port 4029) with paid `POST /generate` ($0.01) and `POST /validate` ($0.002) behind a dual-rail x402 paywall and free discovery routes; `src/server.ts` only listens.

- Homepage: https://nirholas.github.io/x402-skill-md/
- Source: https://github.com/nirholas/x402-skill-md
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/spec.ts`: the format version, the 23 rules, DEFAULT_RAILS, the endpoint heading grammar
- `src/parse.ts, src/validate.ts, src/generate.ts`: the library path, no runtime dependencies beyond Node
- `src/index.ts`: the public exports; src/cli.ts: the x402-skill-md binary
- `src/app.ts`: Express app, free routes, prechecks and the two paid handlers; src/server.ts: listen and banner
- `src/payments.ts`: the dual-rail paywall (`prechecks` run before verify and settle)
- `src/schemas.ts`: the route schemas published in the 402
- `docs/`: GitHub Pages site (served from `main` `/docs`, `.nojekyll`) and spec.md, the normative format; public/: served by the app
- `skill.md, openapi.json`: this service's own contract, kept in step with the routes
- `examples/`: agent client, curl and MCP walkthroughs; plugins/: the Claude Code plugin
- `tests/`: `tsx --test` against a local facilitator (no payment settles before a 400)

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| service | `npm run dev` |
| build | `npm run build` |
| test | `npm test` |
| CLI from source | `npm run cli -- validate skill.md` |
| example client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- A paid route must reject what it cannot serve before the facilitator settles: put the check in `prechecks` in `src/app.ts`, store the parsed result in `res.locals`, and reuse it in the handler (`tests/paid-validation.test.ts`).
- Add or change a rule in `src/spec.ts` and the validator together, then update the counts in README.md, docs/spec.md and skill.md (this service's own skill.md must still validate at 100/100: `npm run cli -- validate skill.md`).
- Keep skill.md, openapi.json, docs/api.md and `src/schemas.ts` consistent when a route or field changes.
- DEFAULT_RAILS and the paywall defaults are public demo values (suite pay-to wallets, testnet EVM rail); do not present them as production config.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-skill-md/issues
- Questions and ideas: https://github.com/nirholas/x402-skill-md/discussions
- Security issues: report privately at https://github.com/nirholas/x402-skill-md/security/advisories/new, never in a public issue.
