# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

`@nirholas/x402-agent-wallet`: a spending-policy library plus an Express daemon for agents that pay over x402. It decides (budgets, caps, allow and block lists, approval threshold) and signs verdicts with HMAC-SHA256. It holds no keys and moves no funds.

- Homepage: https://nirholas.github.io/x402-agent-wallet/
- Source: https://github.com/nirholas/x402-agent-wallet
- Primary language: TypeScript (ESM, strict)
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/policy.ts`: `PolicyEngine`, `WalletPolicy`, the ordered checks and the JSON ledger.
- `src/wrap.ts`: `wrapPayerFetch`, the client-side enforcement around `x402-fetch`.
- `src/payments.ts`: the dual-rail x402 `paywall` middleware (EVM and Solana, each with its own facilitator).
- `src/server.ts`: the daemon (port 4032): `POST /policy-check` paid, the rest free.
- `src/sign.ts`: HMAC-SHA256 over canonical JSON. `src/index.ts`: public exports.
- `config/policy.json`: the policy the daemon loads. `tests/`: `tsx --test` suites.
- `public/.well-known/x402`, `openapi.json`, `skill.md`: the machine-readable contract. `docs/` is the GitHub Pages site. `plugins/` is a Claude Code plugin.

## Setup

```bash
npm install
cp .env.example .env
```

## Commands

| Task | Command |
|---|---|
| dev | `npm run dev` |
| test | `npm test` (uses a local stub facilitator, no network) |
| typecheck | `npx tsc --noEmit` |
| build | `npm run build` |
| start | `npm start` |

Node `^22.20.0 || >=24.5.0`.

## Rules specific to this repo

- A paid route must validate its request before the payment settles. `paywall` takes `validators` keyed like the route prices (`"POST /policy-check"`): return `{ status, body }` to reject, or `null`. Validators run only when an `X-PAYMENT` header is present, so unpaid requests still get the 402.
- The merchant for policy purposes is the host of the URL the caller requested. Never derive it from the 402 body, which the merchant controls.
- `recordSpend` must reject negative, NaN and infinite amounts; a negative spend would credit the budget.
- Keep `README.md`, `skill.md`, `docs/api.md` and `openapi.json` in step when a status code or error changes.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-agent-wallet/issues
- Questions and ideas: https://github.com/nirholas/x402-agent-wallet/discussions
- Security issues: report privately at https://github.com/nirholas/x402-agent-wallet/security/advisories/new, never in a public issue.
