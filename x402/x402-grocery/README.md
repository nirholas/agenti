# x402-grocery

x402-grocery is a self-hosted Express server (TypeScript) that answers grocery product searches and prices shopping lists, charging per request in USDC over [x402](https://x402.org), the HTTP 402 payment protocol, on Base or Solana. `GET /products` costs $0.002 and returns matching products with regular and promo price, size, aisle and stock level. `POST /cart` costs $0.005 and turns a list of items into a priced cart with substitutions, line totals, subtotal, estimated tax and total.

**Demo unless you add Kroger credentials.** The data source is the [Kroger Products API](https://developer.kroger.com/reference), but it is only used when `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` are both set. Without them the server answers from a built-in catalog of 30 fixture products at a fixture store and labels every response `"source": "fixture"`. With them, responses say `"source": "kroger"`. A "cart" here is a priced list: nothing is added to a Kroger account and nothing is bought.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-grocery
cd x402-grocery
npm install
cp .env.example .env   # optional, but read "Payment rails" below before you expose it
npm run dev            # http://localhost:4021
```

An unpaid call to a paid route returns the 402 challenge:

```bash
curl -i 'http://localhost:4021/products?q=whole%20milk'
```

The body is `{"x402Version":1,"error":"X-PAYMENT header is required","accepts":[...]}` with one `accepts` entry per rail (`maxAmountRequired` `"2000"` is $0.002 in USDC base units). To make a paid call with a funded Base Sepolia wallet, run the example client, which prints the artifact and the decoded settlement receipt. Testnet USDC comes from [faucet.circle.com](https://faucet.circle.com).

```bash
PRIVATE_KEY=0xFundedBaseSepoliaKey npm run client
```

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /products?q=&limit=&locationId=` | $0.002 | `{source, query, locationId, count, products[]}`; each product has `upc`, `description`, `brand`, `category`, `size`, `price.regular`, `price.promo`, `aisle`, `stockLevel`. `limit` is clamped to 1-50 (default 10) |
| `POST /cart` | $0.005 | Body `{"items":[{"query":"milk","quantity":2}],"locationId":"..."}` (1 to 50 items, each with `query` or `upc`). Returns `{source, cartId, lines[], summary}` with substitutions, `subtotal`, `estimatedTax` and `estimatedTotal` |
| `GET /health` | free | Liveness, active data source, configured rails |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |

Every paid route returns the purchased artifact in the 200 body. Cart rules, from `src/service.ts`: quantity is clamped to 1-99; the first search hit is used; a `upc` that is not found is replaced by the closest hit and flagged `substituted`; an out-of-stock first hit is replaced by the next in-stock candidate; items with no match stay in the cart as `matched: null` with a zero line total; tax is a flat 6.5% estimate, not store-specific. Full reference: [docs/api.md](docs/api.md), [openapi.json](openapi.json), [skill.md](skill.md).

## Payment rails

A paid route answers an unpaid request with `402` and an `accepts[]` of USDC on Base (EIP-3009) and USDC on Solana (SPL transfer). The client picks one and retries with the `X-PAYMENT` header. What the code really does (`src/payments.ts`, checked 2026-12-10):

- **Base** defaults to `base-sepolia` (testnet) with facilitator `https://x402.org/facilitator`. `NETWORK=base` switches to mainnet.
- **Solana** defaults to **mainnet** (`solana`) with facilitator `https://facilitator.payai.network`. Only `SOLANA_NETWORK=devnet` selects `solana-devnet`; any other value, including `mainnet-beta`, means mainnet.
- A default install therefore offers a testnet Base rail next to a mainnet Solana rail. A client paying the Solana entry moves real USDC to `SOLANA_PAY_TO_ADDRESS`, which defaults to a public receive address of the suite, not yours. Set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` before you expose the server (the startup banner prints a note while a default is in use).
- **The default `SOLANA_FEE_PAYER` is the devnet sponsor.** The 402's Solana entry carries `extra.feePayer`, and it defaults to `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`. PayAI's `/supported` publishes that key for `solana-devnet` and `CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` for `solana` (mainnet). On the mainnet default the two do not match, so set `SOLANA_FEE_PAYER` to the value your facilitator publishes for the network you serve. I did not settle a live mainnet payment to test this.
- The facilitators differ. `https://x402.org/facilitator/supported` lists only test networks, so it cannot settle Base mainnet or Solana mainnet. `https://facilitator.payai.network/supported` lists x402 v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet`. This server speaks x402 v1, so for Base mainnet use `NETWORK=base` and `FACILITATOR_URL=https://facilitator.payai.network` (or another facilitator whose `/supported` lists `base`).
- Working Solana mainnet setup from those lists: keep the defaults for `SOLANA_NETWORK` and `SOLANA_FACILITATOR_URL`, and set `SOLANA_PAY_TO_ADDRESS` and `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`, plus a dedicated `SOLANA_RPC_URL`.

**Known defect: the payment settles before the request is validated.** The paywall verifies and settles the payment, then calls the route handler. So `GET /products` without `q` (400), `POST /cart` with a bad body (400), a malformed item that throws, or a Kroger outage (502) all happen after the money moved, and there is no refund path. Validate your input before you pay. The fix is to settle only after the handler returns `2xx`.

## Configuration

Copy `.env.example` to `.env`. Everything is optional.

| Variable | Default | Meaning |
|---|---|---|
| `PAY_TO_ADDRESS` | suite public Base address | USDC receive address on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite public Solana address | USDC receive address on Solana |
| `NETWORK` | `base-sepolia` | `base-sepolia` or `base` (anything else means `base-sepolia`) |
| `SOLANA_NETWORK` | mainnet (`solana`) | `devnet` selects `solana-devnet` |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Facilitator for the Base rail |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Facilitator for the Solana rail |
| `SOLANA_FEE_PAYER` | `2wKupLR9...DBg4` (devnet sponsor) | Fee payer advertised in the Solana 402 |
| `SOLANA_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | public RPCs | Used by the browser checkout helpers |
| `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET` | unset | Both set: live Kroger data. Otherwise fixtures |
| `KROGER_BASE_URL` | `https://api.kroger.com/v1` | Kroger API host override |
| `PUBLIC_BASE_URL` | request host | Origin used in the 402 `resource` field |
| `PORT` | `4021` | Listen port |

The Kroger client-credentials token (scope `product.compact`) is fetched on demand and cached until one minute before expiry. There is no signing secret in this service.

## Human checkout

For a browser checkout, [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) reads the 402 challenge and drives connect, sign and settle for both rails (Phantom on Solana, an injected wallet on Base). Wallets that sign serialized transactions can use the helpers mounted at `POST /api/x402-checkout?action=prepare|encode`.

## For AI agents

- [skill.md](skill.md): the agent-facing contract with every endpoint, price, schema and the payment steps.
- [/.well-known/x402](public/.well-known/x402): discovery manifest served by the app, readable by indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market) once the service is deployed publicly.
- [examples/mcp-tool.md](examples/mcp-tool.md): expose the service as an MCP tool for Claude.
- [examples/agent-client.ts](examples/agent-client.ts): a paid call with `x402-fetch`. Coding agents: see [AGENTS.md](AGENTS.md).

## FAQ

### What is x402-grocery?

A TypeScript Express server that searches grocery products and prices carts, and charges per call over x402. It ships with a 30-product fixture catalog and switches to the live Kroger Products API when you provide Kroger developer credentials.

### Is the data real?

Only with `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` set. Otherwise it is fixture data, and every response says so in the `source` field (`fixture` or `kroger`).

### How much does it cost?

$0.002 per product search and $0.005 per cart, in USDC (the `PRICES` constant in `src/server.ts`). `/health` and `/.well-known/x402` are free.

### Which chains work?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Read "Payment rails" above: the defaults mix a testnet with a mainnet, and the default Solana fee payer is the devnet one.

### Am I charged if my request is invalid or Kroger is down?

Yes. Payment is settled before the handler runs, so a 400 or a 502 from the handler comes after the charge. This is a known defect, described above.

### Does it place an order or fill a Kroger cart?

No. `POST /cart` only searches and prices. It returns a list with totals and an estimated 6.5% tax, and it never writes to Kroger.

### How do I get Kroger credentials?

Create a free developer account at [developer.kroger.com](https://developer.kroger.com), then put the client id and secret into `.env`. The server requests the `product.compact` scope.

### Is it published to npm?

No. Run it from a clone. The repo also ships a Claude Code plugin with a shopping skill in `plugins/x402-grocery`.

## Docs

Site: <https://nirholas.github.io/x402-grocery/>. [Tutorial](docs/tutorial.md), [API reference](docs/api.md), [For agents](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

nichxbt@gmail.com or open an [issue](https://github.com/nirholas/x402-grocery/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-grocery&type=Date)](https://www.star-history.com/#nirholas/x402-grocery&Date)

<!-- three.ws:growth -->
## Support the project

If x402-grocery saves you time, **[star it on GitHub](https://github.com/nirholas/x402-grocery)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-grocery%3A%20Real%20grocery%20product%20search%20and%20cart%20building%20over%20the%20Kroger%20API%2C%20priced%20per%20operation&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-grocery) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-grocery%3A%20Real%20grocery%20product%20search%20and%20cart%20building%20over%20the%20Kroger%20API%2C%20priced%20per%20operation%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-grocery) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-grocery) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-grocery&t=x402-grocery%3A%20Real%20grocery%20product%20search%20and%20cart%20building%20over%20the%20Kroger%20API%2C%20priced%20per%20operation) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-grocery&title=x402-grocery%3A%20Real%20grocery%20product%20search%20and%20cart%20building%20over%20the%20Kroger%20API%2C%20priced%20per%20operation)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-grocery` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-grocery/issues) or [start a discussion](https://github.com/nirholas/x402-grocery/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-grocery)](https://github.com/nirholas/x402-grocery/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
