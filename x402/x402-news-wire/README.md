# x402-news-wire

x402-news-wire is an Express service that sells worldwide news search ($0.003) and new-article polling ($0.002) from the GDELT DOC 2.0 API to AI agents over x402, paid per call in USDC on Solana or Base, with no API key or account for the caller.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

```bash
git clone https://github.com/nirholas/x402-news-wire
cd x402-news-wire
npm install
npm run dev            # http://localhost:4022, no configuration needed
```

See the price without a wallet:

```bash
curl -s "http://localhost:4022/query?q=semiconductor%20export%20controls&timespan=3d&maxRecords=25" | jq .accepts
# HTTP 402, accepts: [ USDC on base-sepolia, USDC on solana ]
```

Buy it from an agent (a Base Sepolia wallet holding test USDC from https://faucet.circle.com):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

Requires Node `^22.20.0 || >=24.5.0`. The news data is real (live GDELT, no key), but the payment defaults are demo defaults: the shipped receive addresses belong to the x402 Suite. Read [Which network is live](#which-network-is-live) before you point a wallet at it.

## API

| Route | Price | What you get back |
|-------|-------|-------------------|
| `GET /query` | **$0.003** | Matching articles (title, URL, domain, language, source country, seen date) and a coverage-volume timeline. Query: `q` (required), `timespan` (GDELT syntax, default `3d`), `maxRecords` (1 to 75, default 25), `sourceLang`, `sourceCountry`, `timeline` (`false` skips the timeline). |
| `GET /pulse` | **$0.002** | Articles GDELT indexed since your `cursor`, a `nextCursor` for the following poll, `newArticleCount` and a `truncated` flag. Query: `q`, `cursor` (both required; `YYYYMMDDHHMMSS` or ISO-8601), `maxRecords` (1 to 75, default 50). |
| `GET /` | free | Service metadata, prices, active rails and facilitators, upstream status. Browsers get the landing page. |
| `GET /health` | free | Liveness probe |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |
| `GET /skill.md`, `GET /openapi.json` | free | Agent skill card and OpenAPI 3.1 spec |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## How the payment works

1. **402.** A paid route called without payment replies HTTP 402 with `x402Version: 1` and an `accepts` array holding both rails: scheme `exact`, the price in USDC base units (`3000` for $0.003), and `payTo`.
2. **Sign.** On Solana the client signs an SPL `transferChecked` whose fee payer is the facilitator's sponsor account, so the buyer needs USDC only and no SOL. On Base it signs an EIP-3009 USDC authorization.
3. **Settle.** The client retries with an `X-PAYMENT` header. The server verifies, then settles, through the facilitator for that rail, and only then runs the handler.
4. **200.** The artifact is in the body and the receipt is in `X-PAYMENT-RESPONSE`.

Because settlement comes before the handler, a call that then fails with 400 (bad `maxRecords`, missing `cursor`), 502 or 503 (GDELT unavailable or throttled) has already been charged. Check your parameters before paying.

## Which network is live

The two rails do not default the same way.

| Rail | Default network | Facilitator | Switch with |
|------|-----------------|-------------|-------------|
| Solana | `solana` (**mainnet**; `solana-devnet` only when `SOLANA_NETWORK=devnet`) | `https://facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) | `SOLANA_NETWORK`, `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` |
| Base | `base-sepolia` (testnet; `base` when `NETWORK=base`) | `https://x402.org/facilitator` (`FACILITATOR_URL`) | `NETWORK`, `PAY_TO_ADDRESS` |

With the shipped `.env.example`, a Solana payment is real USDC sent to the Suite's public receive address `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`, and a Base payment is test USDC sent to `0x40252CFDF8B20Ed757D61ff157719F33Ec332402`. Set `SOLANA_NETWORK=devnet` for a testnet-only run, and set both `*_PAY_TO_ADDRESS` variables to be paid yourself. The x402.org facilitator settles only `base-sepolia` and `solana-devnet`, which is why the Solana rail uses PayAI by default; for Base mainnet also set `FACILITATOR_URL` to a facilitator that supports `base`.

## Data source and limits

News comes live from the [GDELT DOC 2.0 API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/), which needs no key. GDELT allows roughly one request every 5 seconds per IP, so the service sends upstream calls one at a time at least `GDELT_MIN_GAP_MS` apart (default `5100`). A `/query` with the timeline makes two GDELT calls, so expect about ten seconds of upstream time per query and a queue under concurrent load; `timeline=false` halves it. A throttle that survives two retries returns `503 gdelt_throttled` with `Retry-After`. There is no cache. All variables are commented in [.env.example](.env.example).

## FAQ

### What is x402-news-wire?
A small TypeScript Express service (port 4022) that puts GDELT news search and new-article polling behind an x402 paywall. It is meant to be called by AI agents that pay per request instead of holding an API key or a subscription.

### How much does it cost?
$0.003 per `GET /query` and $0.002 per `GET /pulse`, in USDC on Solana or Base. `GET /`, `/health`, `/.well-known/x402`, `/skill.md` and `/openapi.json` are free.

### Is the news real or a demo?
Real. Both routes call the live GDELT DOC 2.0 API and nothing is fixture data. What is demo-grade is the payment configuration, not the data: the default receive addresses are the Suite's, and there is no response cache.

### How do I watch a story for new coverage?
Call `/pulse?q=...&cursor=<time>` and pass back the `nextCursor` it returns on each later poll. `nextCursor` is set 60 seconds behind now so articles still being indexed are not skipped. If `truncated` is true there were at least `maxRecords` new articles, so poll again sooner or raise `maxRecords`.

### Which chains and wallets work?
USDC on Solana (mainnet by default) through the PayAI facilitator, and USDC on Base (Base Sepolia by default) through x402.org. Any client that speaks x402 `exact` works, for example `x402-fetch` as used in `examples/agent-client.ts`.

### Do I pay if the request fails?
Yes, once it passes the paywall. The server settles the payment before it validates the query or calls GDELT, so a 400, 502 or 503 still costs the price of the call.

### Why is a query slow?
GDELT rate-limits by IP, so the service spaces upstream calls at least 5.1 seconds apart and serializes them. A query with a timeline needs two calls. Use `timeline=false` for the article list only.

### Are there tests?
No test suite ships in this repository. `npm run typecheck` runs `tsc --noEmit`, and `npm run client` exercises the paid flow against a running server.

## For AI agents

- [skill.md](skill.md): agent-facing contract with endpoints, prices, schemas and both payment rails.
- `GET /.well-known/x402`: discovery manifest, indexable by [x402scan.com](https://x402scan.com), the x402 Bazaar and [agentic.market](https://agentic.market).
- [examples/mcp-tool.md](examples/mcp-tool.md): expose the routes as Claude MCP tools with per-wallet spend caps.
- Claude Code plugin: `plugins/x402-news-wire`.
- More: [docs/agents.md](docs/agents.md)

## Docs

Landing page: https://nirholas.github.io/x402-news-wire/ with the [tutorial](https://nirholas.github.io/x402-news-wire/tutorial.md), the [API reference](https://nirholas.github.io/x402-news-wire/api.md) and a page [for agents](https://nirholas.github.io/x402-news-wire/agents.md). Walkthroughs: [examples/curl.md](examples/curl.md) and [examples/agent-client.ts](examples/agent-client.ts).

## Support

Questions, bugs, or a listing request: **nichxbt@gmail.com** or [open an issue](https://github.com/nirholas/x402-news-wire/issues).

## License

Apache-2.0, see [LICENSE](LICENSE). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-news-wire&type=Date)](https://www.star-history.com/#nirholas/x402-news-wire&Date)

<!-- three.ws:growth -->
## Support the project

If x402-news-wire saves you time, **[star it on GitHub](https://github.com/nirholas/x402-news-wire)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-news-wire%3A%20Global%20news%20query%20service%20over%20GDELT%3A%20article%20sets%2C%20coverage%20timelines%2C%20and%20delta%20pulses%2C%20paid%20per&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-news-wire) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-news-wire%3A%20Global%20news%20query%20service%20over%20GDELT%3A%20article%20sets%2C%20coverage%20timelines%2C%20and%20delta%20pulses%2C%20paid%20per%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-news-wire) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-news-wire) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-news-wire&t=x402-news-wire%3A%20Global%20news%20query%20service%20over%20GDELT%3A%20article%20sets%2C%20coverage%20timelines%2C%20and%20delta%20pulses%2C%20paid%20per) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-news-wire&title=x402-news-wire%3A%20Global%20news%20query%20service%20over%20GDELT%3A%20article%20sets%2C%20coverage%20timelines%2C%20and%20delta%20pulses%2C%20paid%20per)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-news-wire` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-news-wire/issues) or [start a discussion](https://github.com/nirholas/x402-news-wire/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-news-wire)](https://github.com/nirholas/x402-news-wire/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
