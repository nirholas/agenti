# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-bookable is a self-hosted appointment booking server (TypeScript, Express) that sells open calendar slots to agents and humans over x402, paid in USDC on Base or Solana. The shipped `config/services.json` is a demo provider.

- Homepage: https://nirholas.github.io/x402-bookable/
- Source: https://github.com/nirholas/x402-bookable
- Primary language: TypeScript (ESM, Node `^22.20.0 || >=24.5.0`)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, paid route table (`GET /slots` $0.001, `POST /appointments` $0.01), free routes, error mapping.
- `src/payments.ts`: dual-rail x402 paywall with one facilitator per rail. Verifies first and settles only after the handler returns 2xx; `res.locals.x402Rollback` undoes a booking if settlement then fails.
- `src/service.ts`: slot grid, `bookAppointment`, `cancel`, `getAppointment`, ledger entries. `src/sign.ts`: HMAC-SHA256 over canonical JSON. `src/store.ts`: JSON files in `DATA_DIR`. `src/ics.ts`: calendar invite. `src/checkout.ts`: optional Solana browser checkout route.
- `config/services.json`: provider, hours, services, booking window, cancellation policy.
- `public/`: files served by the app (`.well-known/x402`, `openapi.json`, checkout page). `docs/`: the GitHub Pages site (legacy build from `main:/docs`). Separate from `public/`.
- `examples/`, `plugins/`, `.claude-plugin/`: client, MCP and curl examples, Claude Code plugin. `vendor/bigint-buffer`: patched dependency used via an npm override.
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt` at the root are agent-facing contracts. `llms-full.txt` is the README up to `## Star History`; regenerate it after editing the README.

## Setup

```bash
npm install
npm run dev     # http://localhost:4022, no configuration needed
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| agent flow | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no `typecheck` script. Run `npm run build` (tsc) before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Gotchas

- `SIGNING_SECRET` has a public default and cancel tokens derive from it (`src/sign.ts`, `src/service.ts`). Never ship without setting it.
- Video meeting links are `meetingLinkBase/<appointmentId>` with a placeholder base unless `meetingLinkBase` is configured.
- `SOLANA_NETWORK` flips to devnet only when it equals `devnet`; anything else is Solana mainnet.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-bookable/issues
- Questions and ideas: https://github.com/nirholas/x402-bookable/discussions
- Security issues: report privately at https://github.com/nirholas/x402-bookable/security/advisories/new, never in a public issue.
