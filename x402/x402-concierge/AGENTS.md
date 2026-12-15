# AGENTS.md

Notes for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. Everything here comes from the files in the tree, so trust it over guesses and update it when the facts change.

## What this repository is

`x402-concierge` is a TypeScript Express service (port 4042, Node `^22.20.0 || >=24.5.0`, npm, Apache-2.0). `POST /plan` costs $0.02 in USDC on Solana or Base, runs 1 to 8 errand tasks against upstream x402 services and returns an HMAC-signed itinerary. It is a demo: the default upstream is `x402-agent-sandbox`, and without `CONCIERGE_PRIVATE_KEY` every step is a deterministic fixture labelled `source: "fixture"`.

## Layout

- `src/server.ts`: routes (`POST /plan`, `GET /config`, `POST /verify`, `GET /healthz`, `/.well-known/x402`, `/skill.md`) and the startup banner.
- `src/payments.ts`: dual-rail x402 paywall (builds the 402 `accepts` array for Base and Solana, verifies and settles per rail).
- `src/service.ts`: plan validation (1 to 8 tasks of type `dinner`, `hotel`, `gift`, `transit`) and sequential composition.
- `src/upstream.ts`: upstream config, `x402-fetch` payment with the concierge wallet, and the fixture artifacts.
- `src/sign.ts`: HMAC-SHA256 signing with a dev-secret fallback. `src/schemas.ts` holds the route schemas published in the 402.
- `public/`: served by the app (`index.html`, `openapi.json`, `.well-known/x402`). `docs/`: the GitHub Pages site (legacy build from `main:/docs`, `.nojekyll`, `.md` files served raw). Different files.
- `skill.md`, `llms.txt`, `llms-full.txt`, `plugins/`, `.claude-plugin/`, `examples/`: agent-facing material and the paying client.

## Commands

| Task | Command |
|---|---|
| Run the server (reads `.env`) | `npm run dev` |
| Typecheck and build | `npm run build` |
| Run the build | `npm start` |
| Paying example client | `npm run client` (needs `PRIVATE_KEY`, a Base Sepolia wallet) |

There is no test suite. Verify with `npm run build` and requests against `npm run dev`.

## Rules

- The Solana rail defaults to **mainnet** (devnet only when `SOLANA_NETWORK=devnet`); Base defaults to `base-sepolia`. Do not describe the demo as testnet-only.
- Fixtures must stay labelled (`mode: "fixture"`, `source: "fixture"`). Never present a fixture as a live booking.
- The caller pays only the flat $0.02. Upstream costs are paid by the concierge wallet, on the Base rail only.
- The paywall settles before `validatePlanRequest` runs, so a bad body costs the caller. Keep that documented, or move validation ahead of the paywall.
- Never commit `.env` or keys. Keep `README.md`, `skill.md` and `openapi.json` in step with `src/`. Conventional Commits.

## Where to raise things

- Bugs and features: https://github.com/nirholas/x402-concierge/issues
- Security: https://github.com/nirholas/x402-concierge/security/advisories/new (private)
