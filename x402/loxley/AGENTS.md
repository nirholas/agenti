# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files in the tree, so trust it over guesses and update it when the facts change.

## What this repository is

Loxley is an open-source x402 payment rail for Robinhood Chain: a self-hostable facilitator, a failover router SDK, a settlement explorer and a per-request escrow for USDG payments on `eip155:4663` (mainnet) and `eip155:46630` (testnet). USDG implements neither EIP-3009 nor EIP-2612, so every payment is a Permit2 witness transfer.

- Source: https://github.com/nirholas/loxley
- Language: TypeScript (pnpm workspace, Node `^22.20.0 || >=24.5.0`), Solidity with Foundry in `contracts/`
- License: Apache License 2.0 (see LICENSE)
- Overview, funds-and-keys behaviour and FAQ: README.md. Detail: `docs/` (start at `docs/README.md`).

## Layout

| Path | What lives there |
|---|---|
| `packages/chain` | `@loxley/chain`: viem chain definitions, USDG, Permit2 and proxy addresses, the USD to atomic parser, `registerRobinhoodMoneyParser` |
| `packages/sdk` | `@loxley/sdk`: `FacilitatorRouter`, `createRobinhoodPayer`, `ensurePermit2Approval`, `getApprovalState`, `requestGasGrant` |
| `apps/facilitator` | Hono facilitator (`/verify`, `/settle`, `/supported`, `/gas-grant`, `/health`, `/stats`, `/metrics`), SQLite journal, `scripts/e2e.ts` fork test |
| `apps/scan` | Settlement indexer, JSON API and server-rendered UI |
| `apps/web` | Static landing page (`index.html`, `og.png`, `sitemap.xml`, `robots.txt`, `llms.txt`), no build |
| `contracts` | `LoxleyEscrow`, `MockUSDG`, deploy scripts; dependencies are git submodules in `contracts/lib` |
| `skills/x402-on-robinhood-chain` | Claude Code skill for building buyers and sellers on this rail |
| `docs` | Operator, integrator and contract documentation |

## Setup and commands

```bash
git clone --recurse-submodules https://github.com/nirholas/loxley   # or: git submodule update --init --recursive
pnpm install
cp .env.example .env     # only needed to run the facilitator or scan
```

| Task | Command |
|---|---|
| build all packages and apps | `pnpm build` |
| unit tests | `pnpm test` (Vitest in every package and app) |
| typecheck | `pnpm typecheck` |
| contract tests | `pnpm contracts:test` (needs Foundry and the submodules) |
| facilitator | `pnpm facilitator` (listens on 4663 by default) |
| explorer | `pnpm scan` (listens on 4664), or `pnpm --filter @loxley/scan index` for one catch-up pass |
| fork end-to-end | `RHC_MAINNET_RPC_URL=... pnpm --filter @loxley/facilitator e2e` (needs anvil) |

`@loxley/sdk` imports `@loxley/chain` from its built `dist`, so run `pnpm -r build` (or build `packages/chain`) before running the SDK tests. Run the build, `pnpm test` and `pnpm typecheck` before you consider a change finished. If a command fails on code you did not touch, say so in your report.

## Safety rules for this codebase

- Real keys and real funds are involved. Never commit `.env`, a private key or a database. `FACILITATOR_PRIVATE_KEY` and `DEPLOYER_PRIVATE_KEY` exist only in the environment.
- Never run a forge script with `--broadcast`, send a transaction, or trigger `/gas-grant` against mainnet from an automated session. Use `eip155:46630` or an anvil fork.
- The payer's default cap is `"1000000"` atomic USDG ($1). It rides on the `allowedAssets` entry because the reference client's top-level cap is a USD string. `packages/sdk/test/payer.test.ts` pins this; do not default the cap to `false`.
- A settle that times out must never be retried by the router: it may have landed. The facilitator keys settles on a canonical payload hash so a replay returns the original receipt. Keep both properties.
- Tests and e2e use freshly generated keys. Do not use the well-known anvil keys: on Robinhood Chain those addresses are EIP-7702 delegated and every Permit2 settle from them reverts.
- `@loxley/chain`, `@loxley/sdk` and the apps are not published to npm. Do not write `npm install @loxley/sdk` in docs.
- `LoxleyEscrow` has no admin, no upgrade and no pause by design. Do not add any.

## Conventions

- Match the surrounding code's naming and error handling. Add or update a test next to the behaviour you change (`packages/*/test`, `apps/*/test`, `contracts/test`).
- Fix bugs test-first: write the failing test, confirm it fails for the stated reason, then fix.
- Commit messages follow `type(scope): what changed and why`. Stage explicit paths only.
- Keep README.md and the matching `docs/` page accurate when behaviour, commands, addresses or configuration change.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/loxley/issues
- Questions and ideas: https://github.com/nirholas/loxley/discussions
- Security issues: report privately at https://github.com/nirholas/loxley/security/advisories/new, never in a public issue.
