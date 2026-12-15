# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

A TypeScript Express service that sells one Telegram bot message or one SMTP email per request for $0.002 behind an x402 paywall (USDC on Base or Solana) and returns the delivery receipt in the response. Each channel is a labelled dry run (`source: "fixture"`, `delivered: false`) until `TELEGRAM_BOT_TOKEN` or `SMTP_HOST` is set.

- Source: https://github.com/nirholas/x402-notify
- Site: https://nirholas.github.io/x402-notify/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: free routes (`/health`, `/.well-known/x402`), static `public/`, paywall mount, `POST /telegram` and `POST /email` handlers, error mapping
- `src/payments.ts`: x402 paywall: both rails, 402 body, facilitator verify and settle (settle runs before the route handler), env defaults, optional Solana checkout helper mount
- `src/service.ts`: Request validation, dry-run versus live switch, result shapes, `ServiceError`
- `src/telegram.ts`: Telegram Bot API `sendMessage` adapter (20 s timeout)
- `src/smtp.ts`: nodemailer SMTP adapter and acceptance receipt
- `src/schemas.ts`: Route schemas republished inside the 402 challenge
- `public/`: Files the app serves: index.html, openapi.json, `.well-known/x402`, favicon, og.svg
- `docs/`: GitHub Pages site (legacy build from `/docs` on `main`, `.nojekyll`): index.html, tutorial.md, api.md, agents.md, sitemap.xml, llms.txt
- `examples/`: `agent-client.ts` (paid flow), `curl.md`, `mcp-tool.md`
- `plugins/x402-notify/`: Claude Code plugin skill
- `vendor/bigint-buffer/`: Patched bigint-buffer pinned through `file:` in devDependencies
- `skill.md, openapi.json`: Agent-facing contract at the repo root

## Commands

Node ^22.20.0 || >=24.5.0. Install with `npm install` (the lockfile is `package-lock.json`).

| Task | Command |
|---|---|
| dev | `npm run dev` |
| build | `npm run build` |
| start | `npm start` |
| client | `npm run client` |
| typecheck | `npm run typecheck` |

There is no test suite. `npm run typecheck` runs `tsc --noEmit`, `npm run build` compiles with `tsc`, and `npm run client` runs a paid call against a running server (needs `PRIVATE_KEY`).

## Rules

- The paywall settles payment before the route handler runs, so 400, `delivery_rejected` and 502 responses on a paid request are still charged, and so is a dry run. Do not describe them as free.
- Base defaults to `base-sepolia` but Solana defaults to mainnet (only `SOLANA_NETWORK=devnet` switches it). Do not write that both rails default to test networks.
- Never report a delivery that did not happen: dry runs must keep `delivered: false`, `source: "fixture"` and `dryRunReason`.
- `from`, `replyTo` and `chatId` are caller-controlled. Do not add features that assume the caller is the operator.
- GitHub Pages serves `docs/*.md` raw (`.nojekyll`), so link them with the `.md` extension.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
