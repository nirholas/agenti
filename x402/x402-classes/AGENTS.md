# AGENTS.md

Operating notes for AI coding agents working in this repository. Everything here is read from the files in the tree; update it when the facts change.

## What this repository is

A self-hosted TypeScript Express server that sells class and workshop seats for $0.05 behind an x402 paywall (USDC on Base or Solana). The timetable comes from `config/classes.json` (a demo studio by default), enrollments persist to `data/enrollments.json`, and the paid response carries a seat number, an ICS invite and an HMAC-signed QR pass.

- Source: https://github.com/nirholas/x402-classes
- Site: https://nirholas.github.io/x402-classes/ (GitHub Pages, legacy build from `/docs` on `main`)
- License: Apache-2.0 (see `LICENSE`)

## Layout

- `src/server.ts`: Express app: JSON-error middleware, Solana checkout mount, paywall, static `public/`, free routes (`/schedule`, `/classes/:id`, `/roster/:id`, `/verify/:token`, `/check-in/:token`, `/info`, `/health`) and `POST /enroll/:classId`
- `src/payments.ts`: Dual-rail x402 paywall that verifies, runs the handler, then settles only on a 2xx (rolls the seat back if settlement fails)
- `src/service.ts`: Schedule building, enrollment, pass verification, check-in, roster
- `src/store.ts`: File-backed enrollment store (`data/enrollments.json`)
- `src/pass.ts, src/sign.ts`: Pass token encoding, HMAC-SHA256 signing, QR SVG data URI
- `src/ics.ts`: Base64 ICS calendar invite
- `src/checkout.ts`: Optional Solana browser-checkout mount (`/api/x402-checkout`)
- `src/schemas.ts, src/types.ts`: Route schemas for the 402 challenge, shared types
- `config/classes.json`: Studio, recurring class templates, capacity, enrollment cutoff, pass policy
- `public/`: Files the app serves: demo checkout index.html, openapi.json, `.well-known/x402`, favicon, og.svg
- `docs/`: GitHub Pages site (legacy build from `/docs` on `main`, `.nojekyll`): index.html, tutorial.md, api.md, agents.md, sitemap.xml, llms.txt
- `examples/`: `agent-client.ts` (paid flow), `curl.md`, `mcp-tool.md`
- `plugins/x402-classes/`: Claude Code plugin skill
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

There is no test suite. `npm run build` type-checks with `tsc` and `npm run client` runs the paid flow against a running server (needs `PRIVATE_KEY`).

## Rules

- This paywall settles only after the handler returns 2xx, so 4xx and 5xx are not charged. Keep the handler free of side effects that cannot be rolled back, and keep `res.locals.x402Rollback` in step with anything the handler commits.
- Base defaults to `base-sepolia` but Solana defaults to mainnet (only `SOLANA_NETWORK=devnet` switches it). Do not write that both rails default to test networks.
- Set `SIGNING_SECRET`; the default in `src/sign.ts` is public. Never log or commit it.
- Class start times use the server's local time zone; `studio.timezone` is display only.
- Enrollments are one in-memory copy of a JSON file, so run a single instance.
- GitHub Pages serves `docs/*.md` raw (`.nojekyll`), so link them with the `.md` extension.
- Keep `README.md`, `skill.md`, `openapi.json`, `public/.well-known/x402` and `docs/` in step with `src/` when prices, routes, fields or networks change.
- Do not create or edit anything under `.github/workflows/`.
- Never commit `.env`, keys or a real `SIGNING_SECRET`. Security issues go through `SECURITY.md`, never a public issue.
- No TODO comments, stubs or placeholder data. Commit messages describe the change.
