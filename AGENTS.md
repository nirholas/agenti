# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

agenti is an MCP server and TypeScript SDK that give AI agents their own crypto wallet, so they can pay x402 APIs, check balances, receive USDC and trade on Solana. Works with Claude, Cursor, Windsurf and any MCP client, with LangChain, Vercel AI SDK and ElizaOS adapters. EVM and Solana. Not on npm yet: install from a clone (pnpm install && pnpm build).

- Homepage: https://agenti.cash
- Source: https://github.com/nirholas/agenti
- Primary language: TypeScript
- License: all rights reserved (see the LICENSE file). Package manifests say Apache-2.0, which conflicts; do not change either without the owner.

## Repository layout

- `docs/`
- `examples/`
- `packages/`
- `prompts/`
- `scripts/`
- `x402/` (copies of standalone x402 projects, see below)
- `README.md`
- `LICENSE`
- `package.json`

## Setup

```bash
pnpm install
pnpm build   # tests in mcp, gateway and a2a import the built dist of sibling packages
```

Node.js 22.20 or newer (or 24.5+) and pnpm 9 are required (`engines` in `package.json`).

## Commands

| Task | Command |
|---|---|
| dev | `pnpm run dev` |
| build | `pnpm run build` |
| test | `pnpm test` |
| typecheck | `pnpm run typecheck` |

Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- This is a monorepo (`workspaces` in `package.json`); run scripts from the root unless a package README says otherwise.
- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## The `x402/` directory

- Each project is a copy of its own repository, which stays canonical. Fix bugs there, then run `node scripts/x402.mjs sync <name>`. Edits made only in the copy are lost on the next sync.
- They are outside the pnpm workspace on purpose. Do not add `x402/*` to `pnpm-workspace.yaml`: the publish workflow would release every one of them to npm.
- Test one with `node scripts/x402.mjs run test <name>`. After editing `x402/sources.json`, run `node scripts/x402.mjs index`.
- Follow the project's own `AGENTS.md` when working inside its directory. Its `LICENSE` applies there, not the root one.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/agenti/issues
- Questions and ideas: https://github.com/nirholas/agenti/discussions
- Security issues: report privately at https://github.com/nirholas/agenti/security/advisories/new, never in a public issue.
