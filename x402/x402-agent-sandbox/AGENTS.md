# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402-agent-sandbox is a TypeScript Express server that simulates a town (restaurant, hotel, store) behind a dual-rail x402 paywall (USDC on Base or Solana), for testing agent purchase flows. Three routes are paid at $0.001 each: `POST /restaurant/book`, `POST /hotel/book`, `POST /store/buy`. Everything else is free. Responses are deterministic (seeded from the request body) and signed with HMAC-SHA256. Inventory is fixture data; nothing is real.

- Homepage: https://nirholas.github.io/x402-agent-sandbox/
- Source: https://github.com/nirholas/x402-agent-sandbox
- Language: TypeScript, Node `^22.20.0 || >=24.5.0`, port 4038
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/server.ts`: Express app, price table, free and paid routes
- `src/payments.ts`: dual-rail x402 paywall (per-rail facilitator; verifies and settles before the handler runs; Solana defaults to mainnet unless `SOLANA_NETWORK=devnet`)
- `src/service.ts`: merchant logic, input validation, cancellation, store and verify
- `src/town.ts`: fixture inventory and merchant directory; `src/seed.ts`: deterministic ids; `src/sign.ts`: HMAC signing and download tokens
- `src/schemas.ts`: route output schemas copied into each 402; `src/ics.ts`: ICS invite builder
- `public/`: browser checkout demo, `/.well-known/x402`, `favicon.svg`, `og.svg`; `docs/`: GitHub Pages site (legacy build from `main:/docs`)
- `examples/`: agent client, curl and MCP walkthroughs; `plugins/`: Claude Code plugin and skill
- `skill.md`, `openapi.json`, `llms.txt`, `llms-full.txt`: agent-facing docs, keep them in step with `src/`
- `vendor/bigint-buffer`: patched dependency referenced from `package.json` overrides

## Setup

```bash
npm install
cp .env.example .env
```

## Commands

| Task | Command |
|---|---|
| dev server | `npm run dev` |
| build | `npm run build` |
| start built server | `npm start` |
| example paid client | `PRIVATE_KEY=0x... npm run client` |

There is no test suite and no lint script. Run `npm run build` (tsc) before finishing a change. Keep response shapes identical to the real merchants they mirror, and keep every response's `sandbox` block.

## Conventions

- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-agent-sandbox/issues
- Questions and ideas: https://github.com/nirholas/x402-agent-sandbox/discussions
- Security issues: report privately at https://github.com/nirholas/x402-agent-sandbox/security/advisories/new, never in a public issue.
