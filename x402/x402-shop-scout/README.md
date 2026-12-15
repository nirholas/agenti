# x402-shop-scout

x402-shop-scout is a self-hosted Express and TypeScript server that sells eBay marketplace intelligence to AI agents over the x402 (HTTP 402) protocol. `GET /search` returns normalized eBay listings with price, shipping and seller feedback. `GET /deal-check/{itemId}` grades one listing against comparable active listings and returns a verdict. Each call costs $0.002, paid in USDC on Solana or Base, with no account and no API key on the buyer side.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-shop-scout
cd x402-shop-scout && npm install
npm run dev          # listens on :4022
```

With no eBay credentials the server answers from a built-in fixture set of 19 listings and marks every response `"source": "fixture"`. See "What is real and what is a fixture" below. Ask for a search without paying and read the 402 challenge:

```bash
curl -s 'http://localhost:4022/search?q=nintendo%20switch%20oled' | jq '.accepts[] | {network, maxAmountRequired, payTo}'
```

To pay, use the bundled client with a Base Sepolia wallet that holds test USDC:

```bash
PRIVATE_KEY=0xYourTestKey npm run client     # SHOP_SCOUT_URL overrides http://localhost:4022
```

The bundled client signs the EVM (EIP-3009) rail. A Solana agent signs an SPL `transferChecked` to the Solana `payTo`, with `extra.feePayer` as the transaction fee payer, and retries with the `X-PAYMENT` header.

## API

| Route | Price | Input | Returns |
|---|---|---|---|
| `GET /search` | $0.002 | `q` (required), `limit` 1 to 50 (default 10) | `source`, `query`, `count`, and listings with `itemId`, `title`, `price`, `condition`, `seller`, `buyingOption`, `shipping`, `location`, `itemWebUrl`, `imageUrl`. |
| `GET /deal-check/{itemId}` | $0.002 | an eBay item id such as `v1\|120002\|0`, URL-encoded or not | The item, its total cost (price plus shipping), up to 5 comparables with median, mean and range, a `verdict`, the delta in dollars and percent against the median, and a sentence of reasoning. |
| `GET /health` | free | none | Liveness, the active `source` (`ebay` or `fixture`) and the active rails. |
| `GET /.well-known/x402` | free | none | Discovery manifest. |

Every paid response also carries a `payment` receipt (rail, network, transaction, payer). Details: [docs/api.md](docs/api.md), [openapi.json](openapi.json), [skill.md](skill.md).

## How the verdict is computed

Total cost is `price.value + shipping.cost`. The comparables' median total cost is the yardstick, and the verdict follows the item's percentage difference from it:

| Difference from median | Verdict |
|---|---|
| -20% or lower | `great-deal` |
| -8% or lower | `good-deal` |
| under +10% | `fair-price` |
| +10% or more | `overpriced` |
| fewer than 2 comparables with a positive total cost | `insufficient-data` (HTTP 200, no numbers) |

Live comparables come from a second eBay search using the first six words of the item's title (25 results, the item itself removed). Fixture comparables are the fixture listings that share at least two distinctive title words with the item.

## Payment rails

Every paid route answers an unpaid request with one `402` whose `accepts` array lists both rails (the Base entry, then the Solana entry). The client picks one. The server holds no key and never pays gas. The two rails use different facilitators.

| rail | default network | other network | `payTo` env | facilitator env (default) |
|---|---|---|---|---|
| Solana (SPL `transferChecked`) | `solana` (mainnet) | `SOLANA_NETWORK=devnet` for `solana-devnet` | `SOLANA_PAY_TO_ADDRESS` | `SOLANA_FACILITATOR_URL` (`https://facilitator.payai.network`) |
| Base (EIP-3009) | `base-sepolia` | `NETWORK=base` for mainnet | `PAY_TO_ADDRESS` | `FACILITATOR_URL` (`https://x402.org/facilitator`) |

Read this before taking real money (facilitators checked on 2026-12-10 against their `/supported` lists):

- **Base mainnet needs a different facilitator.** `x402.org/facilitator` lists only `base-sepolia` and `solana-devnet`. For `NETWORK=base`, set `FACILITATOR_URL=https://facilitator.payai.network`, which lists `base`.
- **The default `SOLANA_FEE_PAYER` is a devnet sponsor.** The default Solana network is mainnet, but the default fee payer (`2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`) is PayAI's sponsor for `solana-devnet`. For mainnet set `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`, its sponsor for `solana`. For devnet, set `SOLANA_NETWORK=devnet`.
- **Default `payTo` addresses are the suite's, not yours.** Unless you set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, payments go to the addresses hard-coded in `src/payments.ts`. The boot log says so.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4022` | HTTP port. |
| `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` | unset | eBay Browse API client-credentials. Setting both switches `source` to `ebay`. The token is cached until one minute before expiry. |
| `EBAY_OAUTH_TOKEN` | unset | A token you already hold. Also switches `source` to `ebay`. |
| `EBAY_MARKETPLACE_ID` | `EBAY_US` | eBay marketplace, for example `EBAY_GB` or `EBAY_DE`. |
| `EBAY_BASE_URL` | `https://api.ebay.com` | Point at eBay's sandbox host. |
| `PUBLIC_BASE_URL` | request host | Origin used for the `resource` field in the 402. |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, `mainnet-beta` | Networks to advertise. |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL` | x402.org, PayAI | Per-rail verify and settle. |
| `SOLANA_FEE_PAYER` | PayAI devnet sponsor | Advertised as `extra.feePayer`. |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where the USDC goes. |

## What is real and what is a fixture

- **Without eBay credentials, the data is fixtures.** 19 hand-written listings (iPhone 13, Sony WH-1000XM5, Nintendo Switch OLED, LEGO Millennium Falcon, Dyson V11) with invented ids, prices and `ebay.com/itm/...` URLs. Same query, same answer. Search ranks by number of matching title words, then lowest price. An unknown item id returns 404.
- **With credentials, it calls the live eBay Browse API** (`/buy/browse/v1/item_summary/search` and `/buy/browse/v1/item/{id}`) on every request. A free eBay developer account provides the keys. Nothing is cached except the OAuth token.
- **`GET /health` shows which one you are running.** Agents should branch on `source` in every response.

## FAQ

### How can an AI agent check whether an eBay listing is a good price?

Call `GET /deal-check/{itemId}` with the listing's item id. The response gives the verdict, the median of comparable total costs, the percentage difference and the comparables it used, so the answer can be audited. It costs $0.002.

### What does the server need to run live?

An eBay developer account's `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET` (or an `EBAY_OAUTH_TOKEN`). Without them it serves the 19 fixture listings. Buyers need no eBay account.

### Is shipping included in the price comparison?

Yes. Every comparison uses price plus the first shipping option's cost. A listing with no shipping option (for example local pickup) is reported with shipping cost 0 and type `FREE`, so its total cost can look lower than what a buyer pays.

### Which comparable listings are used?

In live mode, the 25 results of a search on the item's first six title words, minus the item itself. Nothing filters by condition or buying option, so auctions and for-parts listings can sit in the sample, which is why `comparables.sample` is returned. A verdict needs at least two comparables.

### Am I charged if the item does not exist or the query is empty?

Yes. The paywall verifies and settles the payment before the handler runs, so a 400 for a missing `q`, a 404 for an unknown item, or a 502 from eBay does not refund the call. Check inputs on the client first.

### Which networks and wallets work?

USDC on Solana (SPL) and USDC on Base (EIP-3009). Defaults are Solana mainnet and Base Sepolia, and the default Solana fee payer is a devnet sponsor. See "Payment rails" for the settings that make each network settle.

### How do item ids with a pipe character work?

eBay ids look like `v1|120002|0`. The route takes the rest of the path as the id, so `/deal-check/v1%7C120002%7C0` and the unencoded form both work. In fixture mode the bare middle number (`120002`) also matches.

### Can I run only one rail?

Yes. If `PAY_TO_ADDRESS` is not a 42 character `0x` address, or `SOLANA_PAY_TO_ADDRESS` is not a valid base58 address, that rail is left out of the challenge and a warning is logged. If neither is valid, paid routes return 500 `no_payment_rail`.

## Human checkout

If the optional `@three-ws/x402-payment-modal` package is installed (it is listed in `package.json`), the server mounts its Solana checkout helpers at `/api/x402-checkout`. If the import fails, the server logs it and the Solana rail still works for clients that build their own transaction.

## Tests

`npm test` runs `tests/ebay.test.ts` with Node's built-in runner and a stubbed `fetch` (no network).

## For AI agents

[skill.md](skill.md), the discovery manifest at [public/.well-known/x402](public/.well-known/x402), [docs/agents.md](docs/agents.md), [AGENTS.md](AGENTS.md), [llms.txt](llms.txt) and [examples/mcp-tool.md](examples/mcp-tool.md). Site: https://nirholas.github.io/x402-shop-scout/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, or a listing request: nichxbt@gmail.com or [open an issue](https://github.com/nirholas/x402-shop-scout/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-shop-scout&type=Date)](https://www.star-history.com/#nirholas/x402-shop-scout&Date)

<!-- three.ws:growth -->
## Support the project

If x402-shop-scout saves you time, **[star it on GitHub](https://github.com/nirholas/x402-shop-scout)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-shop-scout%3A%20Live%20marketplace%20intelligence%20over%20eBay%20Browse%3A%20listings%20search%20and%20is-this-a-deal%20verdicts&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shop-scout) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-shop-scout%3A%20Live%20marketplace%20intelligence%20over%20eBay%20Browse%3A%20listings%20search%20and%20is-this-a-deal%20verdicts%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shop-scout) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shop-scout) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shop-scout&t=x402-shop-scout%3A%20Live%20marketplace%20intelligence%20over%20eBay%20Browse%3A%20listings%20search%20and%20is-this-a-deal%20verdicts) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shop-scout&title=x402-shop-scout%3A%20Live%20marketplace%20intelligence%20over%20eBay%20Browse%3A%20listings%20search%20and%20is-this-a-deal%20verdicts)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-shop-scout` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-shop-scout/issues) or [start a discussion](https://github.com/nirholas/x402-shop-scout/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-shop-scout)](https://github.com/nirholas/x402-shop-scout/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
