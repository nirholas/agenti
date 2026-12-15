# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

A buyer-side MCP server (TypeScript, stdio, `src/mcp.ts`). Tools are generated from a JSON registry (`config/tools.json`, 12 tools) and each call pays the upstream route's x402 challenge with an EVM key (EIP-3009 via x402-fetch) or a Solana key (SPL transferChecked, facilitator-sponsored fee). Caps (`MAX_PER_CALL_USD`, `MAX_SESSION_USD`, `MAX_CALLS`, `ALLOWED_TOOLS`) are checked before signing and held while a call is in flight. Built-in tools: `list_commerce_tools`, `spending_report`, `discover_service`. A separate Express inspector (`src/server.ts`, port 4039) exposes `/tools`, `/ledger`, `POST /verify`, `POST /tools/:name` (spends the wallet, unauthenticated) and the one paid route `GET /attest` ($0.001, signed budget snapshot).

- Homepage: https://nirholas.github.io/x402-mcp-commerce/
- Source: https://github.com/nirholas/x402-mcp-commerce
- Primary language: TypeScript
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/mcp.ts`: stdio MCP server, tool listing and dispatch
- `src/config.ts`: loads the tool registry, applies X402_UPSTREAM_*, X402_RAIL* overrides
- `src/pay.ts`: callTool: cap check, 402 challenge, rail choice, signing, receipt decoding, ledger record
- `src/wallet.ts`: caps, in-flight reservations, ledger, EVM account
- `src/solana.ts`: Solana payment signing for the SPL rail
- `src/server.ts`: Express inspector (port 4039) and the paid GET /attest
- `src/payments.ts`: merchant-side dual-rail 402 for /attest
- `src/attest.ts, src/sign.ts`: signed budget snapshots, HMAC signing
- `src/schemas.ts`: route schemas published in the 402
- `config/tools.json`: the 12-tool registry; config/tools.sandbox.json: rehearsal registry for x402-agent-sandbox
- `docs/`: GitHub Pages site (served from `main` `/docs`, `.nojekyll`); public/: served by the inspector
- `examples/`: agent client, Claude Desktop config, curl and MCP walkthroughs
- `tests/`: `tsx --test` (signing, caps, settled-then-failed ledger)
- `plugins/`: the Claude Code plugin

## Setup

```bash
npm install
```

Node `^22.20.0 || >=24.5.0` (the `engines` field).

## Commands

| Task | Command |
|---|---|
| MCP server | `npm run mcp` |
| inspector | `npm run dev` |
| build | `npm run build` |
| test | `npm test` |
| example client | `PRIVATE_KEY=0x... npm run client` |

Run the test command above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- `assertWithinCaps` returns a reservation: release it in a `finally`, and release it just before `record()` on success so a payment is not counted twice (`tests/wallet-caps.test.ts`).
- A payment that settled is recorded even when the upstream then errors: decide by the X-PAYMENT-RESPONSE receipt, not only `res.ok` (`tests/pay-settled-failure.test.ts`).
- Keep `config/tools.json`, `openapi.json`, `skill.md` and `docs/api.md` consistent when a tool or field changes.
- The MCP server must not read `.env`; only the inspector does.
- TypeScript runs in strict mode; do not loosen `tsconfig.json` to make an error go away.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-mcp-commerce/issues
- Questions and ideas: https://github.com/nirholas/x402-mcp-commerce/discussions
- Security issues: report privately at https://github.com/nirholas/x402-mcp-commerce/security/advisories/new, never in a public issue.
