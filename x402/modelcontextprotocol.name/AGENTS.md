# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

x402 payment-facilitator content for the `modelcontextprotocol.name` domain. It holds two things: the TypeScript source of an x402 v1 facilitator (`x402-facilitator/`, MIT) and registry metadata and docs for the hosted Sperax facilitator at https://x402.sperax.io (`sperax-facilitator/`). The apex https://modelcontextprotocol.name is a separate Cloudflare Worker (Sperax MCP Gateway) whose source is not in this repository.

- Homepage: https://modelcontextprotocol.name
- Source: https://github.com/nirholas/modelcontextprotocol.name
- Primary language: TypeScript
- License: root content is all rights reserved (see LICENSE); `x402-facilitator/` is MIT (its own LICENSE)

## Repository layout

- `x402-facilitator/`: the only code. Hono server in `src/` (routes `/verify`, `/settle`, `/supported`, `/health`, `/info`), core logic in `src/core/`, config in `src/config/`, tests in `tests/`.
- `sperax-facilitator/`: `README.md` and `metadata.json` describing the hosted facilitator. Documentation only.
- `docs/`: getting-started and examples pages.
- `llms.txt`, `llms-full.txt`, `CITATION.cff`, `glama.json`: discovery metadata.

## Setup

Requires Node `^22.20.0 || >=24.5.0` and pnpm.

```bash
cd x402-facilitator
pnpm install
cp .env.example .env   # FACILITATOR_PRIVATE_KEY and BASE_RPC_URL are required
```

## Commands

Run from `x402-facilitator/`:

- `pnpm dev`: start with hot reload (port 3402 by default)
- `pnpm test`: vitest (35 tests pass, 3 are marked todo, the on-chain full-flow suite is skipped)
- `pnpm typecheck`: `tsc --noEmit`
- `pnpm build`: tsup bundle
- `pnpm lint`: eslint

Never use a real funded key for tests or local runs. Never commit `.env`.

## Conventions

- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/modelcontextprotocol.name/issues
- Questions and ideas: https://github.com/nirholas/modelcontextprotocol.name/discussions
- Security issues: report privately at https://github.com/nirholas/modelcontextprotocol.name/security/advisories/new, never in a public issue.
