# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

A Uniswap v4 hook (Solidity 0.8.26, Foundry, EVM cancun) that makes a pool an x402 resource server. A swap whose `hookData` carries a signed EIP-3009 payment of at least the pool's price pays `discountedFee` instead of `baseFee`, and the payment settles inside `beforeSwap`. The contract is `src/hooks/X402GateHook.sol`. Unaudited.

- Homepage: https://x402-gate.pages.dev
- Source: https://github.com/nirholas/x402-gate
- Primary language: Solidity
- License: Apache License 2.0 (see the LICENSE file)

## Repository layout

- `src/hooks/X402GateHook.sol`: the hook
- `src/base/`, `src/libraries/`, `src/interfaces/`: shared HookForge bases, fee math and the EIP-3009 and metadata interfaces
- `test/`: Foundry tests (21, one fuzz) against a real `PoolManager`, with an EIP-3009 token double in `test/doubles/`, plus a stateful invariant suite (`test/X402GateHook.invariant.t.sol`) over two pools sharing one payment asset: collections fully backed, per-pool and per-payee accounting, nonce consumption, fee tier and every payment and sweep verdict
- `script/Deploy.s.sol`: mines the CREATE2 salt and deploys
- `web/`: the static site (`node web/build.mjs` writes `web/dist`, served at x402-gate.pages.dev)
- `lib/`: git submodules (`git clone --recurse-submodules`)
- `hook.json`: the manifest the site and `specURI()` use; `docs/`: deploying and integrating guides
- `README.md`
- `LICENSE`
- `package.json`

Tests live in `test/`. Add or update a test next to the code you change.

## Setup

```bash
git submodule update --init --recursive
forge build
```

## Commands

| Task | Command |
|---|---|
| build contracts | `forge build` |
| test | `forge test` |
| build site | `npm run build` (runs `node web/build.mjs`, no dependencies) |

Run the test and lint commands above before you consider a change finished. If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- Never change a pool's terms logic casually: `configure` is permissionless and final once the pool exists, and the hook has no owner. Any change to `X402GateHook.sol` needs a failing test first and a green `forge test`.
- `web/src/index.html` and `hook.json` come from the HookForge catalogue generator. Edit them here only for a fix, and say so if the generator will overwrite it.

- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-gate/issues
- Questions and ideas: https://github.com/nirholas/x402-gate/discussions
- Security issues: report privately at https://github.com/nirholas/x402-gate/security/advisories/new, never in a public issue.
