# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

An Express service (`src/server.ts`, port 4034) and library around Puppeteer. Flows are YAML files in `flows/` (`src/flow.ts` parses and validates them; steps are goto, click, type, select, press, waitFor, waitForText, wait, scroll, screenshot; max 60 steps, whole-run timeout capped at 180 s, `allowHosts` required). `src/runner.ts` runs one flow in a fresh incognito context of a shared Chromium and aborts main-frame navigations to hosts outside the allowlist. `POST /run/:flow` is the paid route; the price is each flow's `price`. `src/payments.ts` is the dual-rail x402 paywall; `src/sign.ts` HMAC-SHA256 signs run records for `POST /verify`.

- Homepage: https://nirholas.github.io/x402-browser-bridge/
- Source: https://github.com/nirholas/x402-browser-bridge
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, free routes, the pre-payment checks and the paid POST /run/:flow
- `src/flow.ts`: YAML flow loading, input validation, templating, `blockedGoto` allowlist preflight
- `src/runner.ts`: FlowRunner, Puppeteer execution, request interception, step log
- `src/payments.ts`: dual-rail x402 paywall (verify and settle run before the route handler)
- `src/sign.ts`: HMAC-SHA256 signing and verification of run records
- `src/schemas.ts`: route schemas published in the 402
- `flows/`: the two bundled flows (demo-booking, demo-catalog)
- `public/demo/`: the pages the bundled flows drive; public/: static files, openapi.json, .well-known/x402
- `docs/`: GitHub Pages site and the tutorial, API and agents pages (served from `main` `/docs`)
- `examples/`: agent client, curl walkthrough, MCP tool guide
- `tests/`: `tsx --test` (host-allowlist preflight)
- `plugins/`: the Claude Code plugin

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| tests | `npm test` |
| build | `npm run build` |
| example paying client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Checks that can reject a request offline (unknown flow, bad inputs, forbidden navigation, no browser) go in the `app.post("/run/:flow")` preflight in `src/server.ts`, which runs before the paywall settles. Never add one after it.
- Keep `openapi.json` and `public/openapi.json` identical, and update `skill.md`, `docs/api.md` and the README error tables when an error code changes.
- Flows never execute JavaScript: templating is `{{inputs.x}}` and `{{baseUrl}}` only. Do not add expression support.
- Do not point a bundled flow at a third-party site.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-browser-bridge/issues
- Questions and ideas: https://github.com/nirholas/x402-browser-bridge/discussions
- Security issues: report privately at https://github.com/nirholas/x402-browser-bridge/security/advisories/new, never in a public issue.
