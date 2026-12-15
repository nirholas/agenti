# x402-hotel-search

x402-hotel-search is a TypeScript Express service that searches hotel offers by city and dates and prices a single offer, charging $0.005 per search and $0.003 per offer detail in USDC over x402 (HTTP 402) on Base or Solana. It is a demo with a keyed upstream: it returns generated fixture data unless you supply Amadeus credentials.

`GET /search` returns offers (hotel, room, board type, cancellation policy, total and per-night price) for a 3-letter IATA city code and a date range. `GET /offer/:offerId` returns one offer with a per-night price breakdown.

**Fixtures by default.** With no `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` the service serves deterministic generated hotels, labelled `source: "fixture"` in every response and in `GET /health`. They are not real rates and not real inventory, and any 3-letter code is accepted (an unknown code gets an invented city and coordinates). With both variables set it calls the [Amadeus Self-Service Hotel API](https://developers.amadeus.com), which is the free **test** environment unless you set `AMADEUS_HOST=https://api.amadeus.com`, and labels responses `source: "amadeus"`. Searching and pricing only: there is no booking route.

## Install and run

Needs Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-hotel-search && cd x402-hotel-search
npm install
cp .env.example .env     # optional, every value has a default
npm run dev              # http://localhost:4023
```

Without a payment header you get the `402` challenge listing both rails:

```bash
curl -s "http://localhost:4023/search?cityCode=NYC&checkInDate=2026-09-15&checkOutDate=2026-09-18" \
  | jq '.accepts[] | {network, payTo, maxAmountRequired}'
```

The paid flow from a Base Sepolia wallet holding test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... npm run client
```

## Payment requirements

`GET /search` is `$0.005` (5000 atomic USDC), `GET /offer/:offerId` is `$0.003` (3000). An unpaid request gets `402` with `x402Version: 1`, scheme `exact`, `maxTimeoutSeconds: 60` and one `accepts` entry per rail. Read from `src/payments.ts`:

| Rail | Network (default) | Facilitator (default) | Override |
|---|---|---|---|
| EVM | `base-sepolia` (testnet) | `https://x402.org/facilitator` | `NETWORK=base`, `FACILITATOR_URL` |
| Solana | `solana` (**mainnet**) | `https://facilitator.payai.network` | `SOLANA_NETWORK=devnet`, `SOLANA_FACILITATOR_URL` |

The rails do not default alike: Base starts on testnet, Solana starts on mainnet, and only the exact value `devnet` switches it. `payTo` defaults to the x402 Suite's public addresses (`PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS`). A rail whose address is malformed is dropped with a warning. The Solana entry carries `extra.feePayer` only when `SOLANA_FEE_PAYER` is set; it is not discovered from the facilitator. x402.org settles `base-sepolia` only, so for Base mainnet point `FACILITATOR_URL` at a mainnet-capable facilitator. Payment settles before the route handler runs.

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /search` | $0.005 | Offers for a city and dates, cheapest first |
| `GET /offer/:offerId` | $0.003 | One offer with price breakdown and a price note |
| `GET /health` | free | `{ok, service, source, rails}` |
| `GET /cities` | free | The eight city codes the fixtures name (any 3-letter code works) |
| `GET /.well-known/x402`, `GET /skill.md` | free | Discovery manifest, agent skill file |

`/search` query: `cityCode` (3 letters), `checkInDate` and `checkOutDate` (`YYYY-MM-DD`, checkout after check-in, at most 30 nights), optional `adults` (1 to 9, default 1), `rooms` (1 to 5, default 1), `max` (1 to 20, default 5); out-of-range numbers are clamped, not rejected. Field reference: [docs/api.md](docs/api.md), [skill.md](skill.md), [public/openapi.json](public/openapi.json).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4023` | Listen port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | Suite public addresses | Where fees are paid |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, `solana` (mainnet) | Payment networks |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL`, `SOLANA_FEE_PAYER` | x402.org, PayAI, unset | Facilitators and Solana fee payer |
| `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET` | unset (fixtures) | Switch to live Amadeus data |
| `AMADEUS_HOST` | `https://test.api.amadeus.com` | Amadeus test or production host |
| `PUBLIC_BASE_URL` | request host | Base of the `resource` URL in the 402 |

## FAQ

### What is x402-hotel-search?

A pay-per-call HTTP service for hotel shopping. An agent calls `/search` for a city and dates, optionally `/offer/:id` to re-price one candidate, and pays a fraction of a cent in USDC per call. There is no account, API key or booking session on the buyer's side.

### Is the data real?

Only when you configure Amadeus keys. Without them every hotel, room and price is generated from a hash of the query (stable for the same query, not real). Check the `source` field: `fixture` or `amadeus`. Even with keys, the default host is Amadeus's test environment,, which is not production inventory.

### Can it book a room?

No. It returns offers and a price note. Amadeus rates can still change until a booking is made elsewhere.

### How do offer ids work?

Fixture ids (`fx-...`) encode the query and are re-derived on demand, so they never expire (index 0 to 19 only). Live ids (`am-...`) are Amadeus ids that expire upstream; `/search` caches the last 500 live offers in memory so `/offer/:id` can fall back to the copy it saw, and says so in `priceGuarantee`. An unknown or expired id returns `404`.

### How does live search choose hotels?

It resolves the city to hotel ids (`by-city`), takes the first `max(max, 10)` of them, requests offers for those, sorts by total price and returns the first `max`. It is not a search of every hotel in the city, and it makes two upstream calls. Prices are requested in USD.

### Which networks do I pay on, and which are real money?

USDC on Base (`base-sepolia` by default) or Solana (`solana` mainnet by default). Set `SOLANA_NETWORK=devnet` for a safe first run. The default `payTo` addresses are public, so funds sent there are not yours.

### Am I charged when a request is rejected?

Yes. The `402` challenge comes first and payment settles before the handler runs, so a bad parameter (`400`), an unknown or expired `offerId` (`404`) or an Amadeus failure (`502`) is charged. In fixture mode any valid 3-letter code is also charged and answered with invented hotels, so check the code against `GET /cities` or your own list first.

### Does it have a test suite?

No. `npm run build` type-checks with `tsc`, `npm run schemas` regenerates `src/schemas.ts` from `public/openapi.json`, and `npm run client` runs the paid search-then-offer flow against a local server.

## More

Agent-facing docs: [skill.md](skill.md), `GET /.well-known/x402` on a running server, [examples/mcp-tool.md](examples/mcp-tool.md), [examples/curl.md](examples/curl.md). Docs site: [nirholas.github.io/x402-hotel-search](https://nirholas.github.io/x402-hotel-search/) ([tutorial](https://nirholas.github.io/x402-hotel-search/tutorial.md), [API](https://nirholas.github.io/x402-hotel-search/api.md), [agents](https://nirholas.github.io/x402-hotel-search/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite). Contact: nichxbt@gmail.com.

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-hotel-search&type=Date)](https://www.star-history.com/#nirholas/x402-hotel-search&Date)

<!-- three.ws:growth -->
## Support the project

If x402-hotel-search saves you time, **[star it on GitHub](https://github.com/nirholas/x402-hotel-search)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-hotel-search%3A%20Pay-per-query%20hotel%20search%20and%20offer%20pricing%20over%20Amadeus%3A%20agents%20shop%20rooms%20without%20accounts&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-hotel-search) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-hotel-search%3A%20Pay-per-query%20hotel%20search%20and%20offer%20pricing%20over%20Amadeus%3A%20agents%20shop%20rooms%20without%20accounts%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-hotel-search) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-hotel-search) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-hotel-search&t=x402-hotel-search%3A%20Pay-per-query%20hotel%20search%20and%20offer%20pricing%20over%20Amadeus%3A%20agents%20shop%20rooms%20without%20accounts) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-hotel-search&title=x402-hotel-search%3A%20Pay-per-query%20hotel%20search%20and%20offer%20pricing%20over%20Amadeus%3A%20agents%20shop%20rooms%20without%20accounts)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-hotel-search` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-hotel-search/issues) or [start a discussion](https://github.com/nirholas/x402-hotel-search/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-hotel-search)](https://github.com/nirholas/x402-hotel-search/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
