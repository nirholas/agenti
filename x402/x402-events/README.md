# x402-events

x402-events is an Express service that sells Ticketmaster Discovery event search ($0.003) and on-sale polling ($0.002) to AI agents over x402, paid per call in USDC on Solana or Base, with no API key or account for the caller.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

```bash
git clone https://github.com/nirholas/x402-events
cd x402-events
npm install
npm run dev            # http://localhost:4023, no configuration needed
```

See the price without a wallet:

```bash
curl -s "http://localhost:4023/search?keyword=jazz&city=Chicago&countryCode=US&size=2" | jq .accepts
# HTTP 402, accepts: [ USDC on base-sepolia, USDC on solana ]
```

Buy it from an agent (a Base Sepolia wallet holding test USDC from https://faucet.circle.com):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

Requires Node `^22.20.0 || >=24.5.0`. The service is a demo until you configure it: without `TICKETMASTER_API_KEY` it answers from deterministic fixtures, and the shipped receive addresses belong to the x402 Suite. Read [Which network is live](#which-network-is-live) before you point a wallet at it.

## API

| Route | Price | What you get back |
|-------|-------|-------------------|
| `GET /search` | **$0.003** | Events with venue, local and UTC start times, status, genre, price ranges and a ticket link. Query: `keyword`, `city`, `countryCode` (at least one), `startDateTime` (`2026-09-01T00:00:00Z`), `size` (1 to 50, default 10). |
| `GET /onsale-check/:eventId` | **$0.002** | A complete on-sale snapshot (state, public and presale windows, price ranges, ticket link, a fresh `cursor`) plus the field-by-field `delta` since the `?cursor=` you sent. `delta` is `null` on the first call. |
| `GET /` | free | Service metadata, prices, active rails and facilitators, backend status. Browsers get the landing page. |
| `GET /health` | free | Liveness probe |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## How the payment works

1. **402.** A paid route called without payment replies HTTP 402 with `x402Version: 1` and an `accepts` array holding both rails: scheme `exact`, the price in USDC base units (`3000` for $0.003), `payTo`, and `maxTimeoutSeconds: 120`.
2. **Sign.** On Solana the client signs an SPL `transferChecked` whose fee payer is the facilitator's sponsor account, so the buyer needs USDC only and no SOL. On Base it signs an EIP-3009 USDC authorization.
3. **Settle.** The client retries with an `X-PAYMENT` header. The server verifies, then settles, through the facilitator for that rail, and only then runs the handler.
4. **200.** The artifact is in the body and the receipt is in `X-PAYMENT-RESPONSE`.

Because settlement comes before the handler, request validation also runs after payment: a call that fails with 400 (bad `size`), 404 (unknown event) or 502 (Ticketmaster error) has already been charged. Check your parameters before paying.

## Which network is live

The two rails do not default the same way.

| Rail | Default network | Facilitator | Switch with |
|------|-----------------|-------------|-------------|
| Solana | `solana` (**mainnet**; `solana-devnet` only when `SOLANA_NETWORK=devnet`) | `https://facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) | `SOLANA_NETWORK`, `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` |
| Base | `base-sepolia` (testnet; `base` when `NETWORK=base`) | `https://x402.org/facilitator` (`FACILITATOR_URL`) | `NETWORK`, `PAY_TO_ADDRESS` |

With the shipped `.env.example`, a Solana payment is real USDC sent to the Suite's public receive address `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`, and a Base payment is test USDC sent to `0x40252CFDF8B20Ed757D61ff157719F33Ec332402`. Set `SOLANA_NETWORK=devnet` for a testnet-only run, and set both `*_PAY_TO_ADDRESS` variables to be paid yourself. The x402.org facilitator settles only `base-sepolia` and `solana-devnet`, which is why the Solana rail uses PayAI by default; for Base mainnet also set `FACILITATOR_URL` to a facilitator that supports `base`.

## Data source

| Env | Effect |
|-----|--------|
| `TICKETMASTER_API_KEY` | Live [Ticketmaster Discovery](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) data, `source: "ticketmaster"`. A free consumer key works. |
| (unset) | Deterministic fixture events, labelled `source: "fixture"`. The same query returns the same events, and fixture ids (`FIX...`) work on `/onsale-check/:eventId`, so the polling flow is demonstrable without a key. |

All variables are commented in [.env.example](.env.example).

## FAQ

### What is x402-events?
A small TypeScript Express service (port 4023) that puts Ticketmaster Discovery event search and on-sale polling behind an x402 paywall. It is meant to be called by AI agents that pay per request instead of holding an API key or a subscription.

### How much does it cost?
$0.003 per `GET /search` and $0.002 per `GET /onsale-check/:eventId`, in USDC on Solana or Base. `GET /`, `/health` and `/.well-known/x402` are free.

### Is the event data real?
Only when the operator sets `TICKETMASTER_API_KEY`; then results come from Ticketmaster Discovery and say `source: "ticketmaster"`. Otherwise the service returns generated fixture events labelled `source: "fixture"`.

### How do I watch an event for an on-sale?
Call `/onsale-check/:eventId` once, keep `snapshot.cursor`, and pass it back as `?cursor=` on each later poll. Every response is a full snapshot, and `delta` lists the fields that changed since your cursor. The cursor is a base64url digest of the snapshot and the server stores nothing.

### Which chains and wallets work?
USDC on Solana (mainnet by default) through the PayAI facilitator, and USDC on Base (Base Sepolia by default) through x402.org. Any client that speaks x402 `exact` works, for example `x402-fetch` as used in `examples/agent-client.ts`.

### Do I pay if my request is invalid?
Yes, for anything that passes the paywall. The server settles the payment before it validates the query, so a 400, 404 or 502 still costs the price of the call.

### How do I run it on mainnet and get paid myself?
Set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` to your own addresses, `NETWORK=base` if you want Base mainnet (with a `FACILITATOR_URL` that supports it), and `TICKETMASTER_API_KEY` for live data. Then `npm run build && npm start`. The [tutorial](docs/tutorial.md) walks through it.

### Are there tests?
No test suite ships in this repository. `npm run typecheck` runs `tsc --noEmit`, and `npm run client` exercises the paid flow against a running server.

## For AI agents

- [skill.md](skill.md): agent-facing contract with endpoints, prices, schemas and both payment rails.
- `GET /.well-known/x402`: discovery manifest, indexable by [x402scan.com](https://x402scan.com), the x402 Bazaar and [agentic.market](https://agentic.market).
- [examples/mcp-tool.md](examples/mcp-tool.md): expose the routes as Claude MCP tools with per-wallet spend caps.
- Claude Code plugin: `plugins/x402-events`.
- More: [docs/agents.md](docs/agents.md)

## Docs

Landing page: https://nirholas.github.io/x402-events/ with the [tutorial](https://nirholas.github.io/x402-events/tutorial.md), the [API reference](https://nirholas.github.io/x402-events/api.md) and a page [for agents](https://nirholas.github.io/x402-events/agents.md). Walkthroughs: [examples/curl.md](examples/curl.md) and [examples/agent-client.ts](examples/agent-client.ts).

## Support

Questions, bugs, or a listing request: **nichxbt@gmail.com** or [open an issue](https://github.com/nirholas/x402-events/issues).

## License

Apache-2.0, see [LICENSE](LICENSE). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-events&type=Date)](https://www.star-history.com/#nirholas/x402-events&Date)

<!-- three.ws:growth -->
## Support the project

If x402-events saves you time, **[star it on GitHub](https://github.com/nirholas/x402-events)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-events%3A%20Event%20search%20and%20on-sale%20checks%20over%20Ticketmaster%20Discovery%3A%20agents%20find%20real%20events%20and%20ticket&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-events) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-events%3A%20Event%20search%20and%20on-sale%20checks%20over%20Ticketmaster%20Discovery%3A%20agents%20find%20real%20events%20and%20ticket%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-events) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-events) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-events&t=x402-events%3A%20Event%20search%20and%20on-sale%20checks%20over%20Ticketmaster%20Discovery%3A%20agents%20find%20real%20events%20and%20ticket) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-events&title=x402-events%3A%20Event%20search%20and%20on-sale%20checks%20over%20Ticketmaster%20Discovery%3A%20agents%20find%20real%20events%20and%20ticket)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-events` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-events/issues) or [start a discussion](https://github.com/nirholas/x402-events/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-events)](https://github.com/nirholas/x402-events/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
