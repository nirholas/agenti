# Changelog

## 1.0.1 (2026-12-15)

- A refresh where one facilitator fails keeps that facilitator's previous listings (up to
  `CARRY_OVER_HOURS`, default 168) instead of dropping them; the source reports `carried` and
  `lastOkAt`. Found live: Coinbase CDP answers 429 to Cloudflare Worker egress, and the hosted
  catalog lost every CDP listing on the next cron run. `snapshot --kv` does the same.
- Facilitator requests retry once on 429/503, honoring `Retry-After` (capped at 5 s).
- Global Privacy Control: `/.well-known/gpc.json` and an "Opt-out preference signal honored"
  footer line when the browser sends it. The site loads no analytics or trackers for anyone; a test
  keeps it that way.
- Hosted endpoint (`https://x402-providers.nirholas-api.workers.dev/mcp`) in server.json, README and llms.txt.

## 1.0.0 (2026-12-14)

First standalone release, extracted from [three.ws](https://three.ws/providers).

- MCP server (stdio via npx, Streamable HTTP at /mcp), REST API, OpenAPI 3.1, CLI.
- Snapshot catalog layer: KV, snapshot URL, or bounded live sweep; parallel paging.
- USD normalization across USDC/USDT on 15+ chains, including 18-decimal stablecoins.
- Per-facilitator price quotes kept through deduplication, so cross-venue spreads are visible.
- Plugins for Claude Code, Cursor, Codex, Gemini CLI, VS Code; MCP Registry and Smithery manifests.
- Hardened against hostile catalog data and requests: http(s)-only resources, bounded fields,
  linear-time network wildcards, REST parameter limits and per-IP limiting, body cap, CSP.
- CLI: `doctor`, `<tool> --help`, `--input` JSON or stdin, `serve --log`, graceful shutdown.
- Runnable examples, tested offline. Requires Node 22+.

Fixed compared with the three.ws pages it came from: receipts on Base Sepolia linked to
mainnet Basescan, and the receipt's transaction id went into the link unchecked.
