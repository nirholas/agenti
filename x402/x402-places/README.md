# x402-places

x402-places is a self-hosted Express and TypeScript server that sells nearby-places search to AI agents over the x402 (HTTP 402) protocol. An agent sends a coordinate and an optional category, pays $0.002 in USDC on Solana or Base, and gets live OpenStreetMap places back in the same response: name, category, coordinates, opening hours, phone, website, address, cuisine and the full OSM tag set. No account, no API key.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-places
cd x402-places && npm install
npm run dev          # listens on :4022
```

Ask for places without paying and read the price and rails in the 402 challenge:

```bash
curl -s "http://localhost:4022/search?lat=41.3851&lon=2.1734&radius=300&category=cafe&limit=2" | jq '.accepts[] | {network, maxAmountRequired, payTo}'
```

To pay, run the bundled client with a Base Sepolia wallet that holds test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

The bundled client signs the EVM (EIP-3009) rail. A Solana agent signs an SPL `transferChecked` to the Solana `payTo`, with `extra.feePayer` as the transaction fee payer, and retries with the `X-PAYMENT` header. See [examples/curl.md](examples/curl.md).

## API

| Route | Price | Parameters | Returns |
|---|---|---|---|
| `GET /search` | $0.002 | `lat`, `lon` (required), `radius` metres (default 500, max 5000), `category` (an OSM `amenity`, `shop`, `leisure` or `tourism` value such as `cafe`, `pharmacy`, `museum`), `limit` (default 20, max 50) | Named places near the point from Overpass. Not sorted by distance. |
| `GET /detail/:id` | $0.002 | `id` as returned by search, like `node-123`, `way-123`, `relation-123` | The full OSM record plus an `enrichment` object (rating, review count, price level, reviews). |
| `GET /` | free | none | JSON service descriptor for agents (live prices, rails, backend status), the landing page for browsers. |
| `GET /health` | free | none | Liveness. |
| `GET /.well-known/x402` | free | none | Discovery manifest. |

Invalid input returns `400` with an error code before any upstream call (but see the FAQ on payment order). Details: [docs/api.md](docs/api.md), [openapi.json](openapi.json).

## Payment rails

Every paid route answers an unpaid request with one `402` whose `accepts` array lists both rails (the Base entry, then the Solana entry). The client picks one. The server holds no key and never pays gas.

| rail | default network | other network | `payTo` env |
|---|---|---|---|
| Solana (SPL `transferChecked`) | `solana` (mainnet) | `SOLANA_NETWORK=devnet` for `solana-devnet` | `SOLANA_PAY_TO_ADDRESS` |
| Base (EIP-3009) | `base-sepolia` | `NETWORK=base` for mainnet | `PAY_TO_ADDRESS` |

Both rails are verified and settled by one facilitator, `FACILITATOR_URL` (default `https://x402.org/facilitator`). Read this before taking real money (checked against the facilitators' `/supported` on 2026-12-10):

- **The default setup cannot settle the Solana rail.** The default Solana network is mainnet (`solana`), but `x402.org/facilitator` lists only `base-sepolia` and `solana-devnet` for x402 v1. Set `SOLANA_NETWORK=devnet` to test the Solana rail against the defaults. The default `SOLANA_FEE_PAYER` (`CKPKJWNdJEqa81x7CkZ14BVPiY6y16Sxs7owznqtWYp5`) is that facilitator's devnet sponsor.
- **For mainnet on either rail** use a facilitator that lists your network. `https://facilitator.payai.network` lists `base` and `solana`. With it, set `FACILITATOR_URL=https://facilitator.payai.network` and `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` (its sponsor for `solana`).
- **Default `payTo` addresses are the suite's, not yours.** Unless you set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, payments go to the addresses hard-coded in `src/payments.ts`. The boot log says so.

A rail whose `payTo` is not a valid address is dropped from `accepts` and the other keeps working.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4022` | HTTP port. |
| `OVERPASS_URL` | `https://overpass-api.de/api/interpreter` | Overpass endpoint. Point at your own instance for throughput. |
| `OVERPASS_USER_AGENT` | `x402-places/0.1 (+repo url)` | Sent to Overpass, which rejects anonymous clients. |
| `OVERPASS_TIMEOUT_MS` | `30000` | Client-side timeout. |
| `YELP_API_KEY` | unset | Turns on live Yelp enrichment on `/detail/:id`. |
| `SOLANA_NETWORK`, `NETWORK` | `mainnet-beta`, `base-sepolia` | Networks to advertise. |
| `FACILITATOR_URL` | x402.org | Verify and settle for both rails. |
| `SOLANA_FEE_PAYER` | x402.org devnet sponsor | Advertised as `extra.feePayer`. |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where the USDC goes. |
| `PUBLIC_BASE_URL` | request host | Base of the `resource` URL in the challenge. Set it behind a proxy. |

## What is real and what is a fixture

- **Places are live.** Every `/search` and `/detail` calls the OpenStreetMap Overpass API. There is no fixture mode for places. The public Overpass instance is shared and rate limited (it answered `502 at capacity` when this README was checked), so use your own instance for anything beyond a demo.
- **Reviews are a fixture unless you set `YELP_API_KEY`.** Without a key, `/detail/:id` returns an invented rating, review count, price level and three review texts with authors like `demo_user_123`, generated from the place id, and marks them `enrichment.source: "fixture"`. Do not present them as real reviews. With a key, the server matches the place on Yelp by name within 150 m (first hit only) and returns that business's rating and review excerpts, `enrichment.source: "yelp"`. No match returns rating 0 and `note: "No Yelp match found for this place."`.

## FAQ

### How do I give an AI agent a nearby-places tool without an API key?

Run this server and let the agent call `GET /search`. It pays $0.002 per call in USDC over x402, so there is no signup. [examples/mcp-tool.md](examples/mcp-tool.md) wraps the two routes as Claude MCP tools, and [skill.md](skill.md) describes them for agents.

### Where does the place data come from?

OpenStreetMap, through the Overpass API, so it carries OSM's licence (ODbL) and OSM's gaps. Hours, phone and website appear only when a mapper tagged them. Elements without a `name` tag are dropped.

### What does `category` accept?

One value matching the `amenity`, `shop`, `leisure` or `tourism` tag (lowercase letters, digits and underscores, up to 40 characters). Without `category`, search returns named elements that have any `amenity` tag.

### Are the Yelp ratings real?

Only when `YELP_API_KEY` is set and the response says `enrichment.source: "yelp"`. Otherwise they are deterministic fixtures. See the section above.

### Am I charged if Overpass or Yelp fails?

Yes. The paywall verifies and settles the payment before the handler runs, so a later upstream error (`502 upstream_error`) or an unknown id (`404`) does not refund the call. Input is validated only after payment too, so check `lat`, `lon`, `radius`, `limit` and `category` on the client first.

### Which networks and wallets work?

USDC on Solana (SPL) and USDC on Base (EIP-3009). Defaults are Solana mainnet and Base Sepolia, but the default facilitator cannot settle Solana mainnet. See "Payment rails".

### Can I run only one rail?

Yes. Set the other rail's `payTo` env var to something that is not a valid address and it is left out of the challenge.

### Does it have a browser checkout?

Optionally. If `@three-ws/x402-payment-modal` and the Solana web3 packages are installed (they are optional dependencies), the server mounts a Phantom checkout helper at `/api/x402-checkout`. Agents do not need it.

## For AI agents

[skill.md](skill.md), the discovery manifest at [public/.well-known/x402](public/.well-known/x402), [docs/agents.md](docs/agents.md), [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt). Site: https://nirholas.github.io/x402-places/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, or a listing request: nichxbt@gmail.com or [open an issue](https://github.com/nirholas/x402-places/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-places&type=Date)](https://www.star-history.com/#nirholas/x402-places&Date)

<!-- three.ws:growth -->
## Support the project

If x402-places saves you time, **[star it on GitHub](https://github.com/nirholas/x402-places)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-places%3A%20POI%20concierge%20over%20OpenStreetMap%20Overpass%20with%20optional%20Yelp%20enrichment%3A%20restaurants%2C%20cafes&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-places) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-places%3A%20POI%20concierge%20over%20OpenStreetMap%20Overpass%20with%20optional%20Yelp%20enrichment%3A%20restaurants%2C%20cafes%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-places) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-places) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-places&t=x402-places%3A%20POI%20concierge%20over%20OpenStreetMap%20Overpass%20with%20optional%20Yelp%20enrichment%3A%20restaurants%2C%20cafes) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-places&title=x402-places%3A%20POI%20concierge%20over%20OpenStreetMap%20Overpass%20with%20optional%20Yelp%20enrichment%3A%20restaurants%2C%20cafes)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-places` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-places/issues) or [start a discussion](https://github.com/nirholas/x402-places/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-places)](https://github.com/nirholas/x402-places/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
