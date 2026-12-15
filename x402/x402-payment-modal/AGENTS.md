# AGENTS.md

Operating notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here is derived from the files actually in the tree, so trust it over guesses, and update it when the facts change.

## What this repository is

`@three-ws/x402-payment-modal`: a drop-in browser checkout for x402 paid endpoints. It turns an HTTP `402 Payment Required` response into a wallet payment (Solana and EVM) and returns the paid result. The package has three parts: a dependency-free browser client, a Solana checkout server adapter, and a React wrapper.

- Source: https://github.com/nirholas/x402-payment-modal
- npm: https://www.npmjs.com/package/@three-ws/x402-payment-modal
- Language: JavaScript (ES modules), hand-written `.d.ts` types
- License: proprietary, all rights reserved (see the LICENSE file)

## Repository layout

- `src/index.js`: the whole browser client (modal UI, wallet discovery, the 402, sign, settle flow, SIWX, spending caps). No runtime dependencies; the Solana and hashing helpers are loaded from a CDN only when a payment is attempted.
- `server/checkout.js`: framework-agnostic Solana checkout (`prepareSolanaCheckout`, `encodeX402Payment`, `handleCheckout`, `solanaAccept`). `server/express.js` and `server/vercel.js` are thin adapters over it.
- `react/index.js`: `X402Button` and `useX402`; imports the browser core on first use so it is safe under server rendering.
- `types/`: type declarations for the client and the server subpaths.
- `build.mjs`: esbuild script that writes `dist/x402.js` and `dist/x402.min.js` (`dist/` is gitignored and built on publish).
- `test/`: `node:test` suites. `client.test.js` covers the browser entry (and drives a real Chromium against a real 402 response when Playwright is installed, otherwise that part is skipped); `server.test.js` covers the checkout logic offline; `token2022.integration.test.js` needs a Solana RPC and is skipped without one.
- `docs/`, `examples/`, `TUTORIAL.md`: the guides and runnable samples the README links to.
- `plugins/x402-payment-modal-kit/`: a Claude Code plugin with an integration skill for this package.

Add or update a test next to the code you change.

## Facts that are easy to get wrong

- The source here is version 1.3.0. The newest npm build is 1.2.1 and is published from a different copy of the code, with different defaults: npm sets `brand` to three.ws and a default `builderCode`; this source defaults both to empty. Do not "fix" one to match the other without being asked.
- `VERSION` in `src/index.js` and `version` in `package.json` must match; a test enforces it.
- The server adapter is Solana only. EVM payments are signed entirely in the browser with EIP-3009 and never touch it.
- `X-PAYMENT-RESPONSE` comes from the paid endpoint. Anything read from it is untrusted and must be validated and escaped before it reaches the DOM.
- The client cannot prove settlement. Verification and settlement belong to the paid endpoint or its facilitator.
- Spending caps are a browser-side guardrail, not a security boundary.
- Do not publish to npm or push a `v*` tag; releases are the owner's call.

## Setup

```bash
npm install
```

## Commands

| Task | Command |
|---|---|
| build | `npm run build` |
| test | `npm test` |

Run the build and test commands above before you consider a change finished (the browser test loads `dist/x402.min.js` when it exists, so rebuild before testing). If a command fails on code you did not touch, say so in your report instead of silently skipping it.

## Conventions

- `.env` files are gitignored; never commit credentials, and read configuration from environment variables.
- Commit messages follow Conventional Commits (`type(scope): summary`), matching the existing history.
- Read `CONTRIBUTING.md` before opening a pull request.
- User-visible changes get an entry in `CHANGELOG.md`.
- Read the surrounding code before adding to it, and match its naming, file organisation and error-handling style.
- Keep `README.md` accurate: if a change alters behaviour, commands or configuration, update the docs in the same commit.
- Do not leave TODO comments, stub functions, placeholder data or commented-out code behind. Finish what you start or leave it out.
- Small, focused commits with a subject line that describes the change, not the act of committing.

## Where to raise things

- Bugs and feature requests: https://github.com/nirholas/x402-payment-modal/issues
- Questions and ideas: https://github.com/nirholas/x402-payment-modal/discussions
- Security issues: report privately at https://github.com/nirholas/x402-payment-modal/security/advisories/new, never in a public issue.
