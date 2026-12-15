# AGENTS.md

x402-deploy is a TypeScript CLI and library (`@nirholas/x402-deploy`) that wraps an API or MCP server in an x402 (HTTP 402) payment gateway, deploys it, and reports earnings.

## Commands

Node.js `^22.20.0` or `>=24.5.0`. Use npm (the lockfile is `package-lock.json`).

```bash
npm ci                 # install
npm run build          # tsup -> dist/ (index, cli/index, gateway/index)
npm run typecheck      # tsc --noEmit
npm run lint           # eslint src/
npm test               # vitest run (unit and integration; e2e is separate: npm run test:e2e)
```

Run the CLI from source output with `node dist/cli/index.js --help`.

## Layout

- `src/cli/` commander entry (`index.ts`) and one file per command in `commands/`.
- `src/gateway/` payment gateway: `middleware.ts` (402 flow), `payment-verifier.ts`, `settlement.ts`, `pricing-engine.ts`, `rate-limiter.ts`, `multi-chain.ts`, `express-wrapper.ts`, `mcp-wrapper.ts`.
- `src/deployers/` and `src/templates/` Railway, Fly.io, Vercel and Docker deployment and generated files.
- `src/builders/`, `src/discovery/`, `src/dashboard/`, `src/monitoring/`, `src/marketplace/`, `src/utils/`.
- `src/types/config.ts` the zod schema for `x402.config.json`. It is the source of truth for config shape.
- `x402-facilitator/` a separate Hono service (own `package.json`) that verifies and settles EIP-3009 USDC payments.
- `docs/` markdown docs plus the static docs site (`docs/index.html`), `website/` marketing page, `dashboard-web/` static dashboard page.
- `tests/unit`, `tests/integration`, `tests/e2e`.

## Rules

- Payment verification must stay fail-closed: release a resource only after the facilitator settles, and keep the replay guard on the EIP-3009 nonce.
- Never log, store or request private keys. `payment.wallet` is a public address.
- A pricing `default` is a string such as `"$0.01"`; route values are a string or an object with `price`.
- Change `src/types/config.ts` and the docs together; the docs have drifted from the schema before.
- Do not bump `version` in `package.json` or publish from a working session.
- Do not add GitHub Actions workflows.
- Match the existing code style; run lint, typecheck and tests before committing.
