# x402-storefront

x402-storefront is a self-hosted TypeScript (Express) store that sells digital and physical goods over x402 (HTTP 402): an AI agent or browser pays the item's price in USDC on Base or Solana with no account, and the 200 response is the purchase, either a signed, time-limited download link with a license or a signed order confirmation.

It is a template with a demo catalog, not a hosted shop. The five items in [`config/catalog.json`](config/catalog.json) are samples to replace, the store contact is `merchant@example.com`, and physical orders are only recorded and acknowledged. Nothing ships and no inventory is tracked.

## Why x402 for this

A store for AI agents cannot rely on signup forms, sessions or card checkout. With x402 the server quotes a USDC price in the 402 response, the client signs a transfer authorization and retries, and the paid response carries the purchase. Pricing is per item, with no subscription and no customer accounts.

## Quick start

```bash
git clone https://github.com/nirholas/x402-storefront
cd x402-storefront && npm install
cp .env.example .env     # ships with the x402 Suite's public receive addresses
npm run dev              # store at http://localhost:4021
```

Node `^22.20.0 || >=24.5.0` (from `engines`). Set `PAY_TO_ADDRESS` (Base) and `SOLANA_PAY_TO_ADDRESS` (Solana) in `.env` to receive the funds yourself. Without them the server logs that it is using the suite defaults.

Read the 402 challenge for an item without paying:

```bash
curl -s http://localhost:4021/buy/art-payment-required | jq '.accepts[] | {network, payTo, maxAmountRequired}'
```

```json
{ "network": "base-sepolia", "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402", "maxAmountRequired": "10000" }
{ "network": "solana",       "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW", "maxAmountRequired": "10000" }
```

`maxAmountRequired` is in USDC base units (6 decimals), so `10000` is $0.01. The challenge lists both rails and the client pays on whichever it holds. The defaults are not the same kind of network: Base defaults to the `base-sepolia` testnet, Solana defaults to mainnet (`SOLANA_NETWORK=devnet` for `solana-devnet`).

Full paid flow with a wallet holding [Base Sepolia USDC](https://faucet.circle.com):

```bash
export PRIVATE_KEY=0x...
npm run client      # buys with x402-fetch and downloads the result
```

## Catalog and API

| Route | Price | What you get back |
|---|---|---|
| `GET /catalog` | free | Store info, accepted rails, items, prices and buy routes |
| `GET /buy/guide-agentic-commerce` | $0.05 | Signed download grant for a markdown guide, plus license |
| `GET /buy/dataset-http-402` | $0.02 | Signed download grant for a JSON dataset, plus license |
| `GET /buy/art-payment-required` | $0.01 | Signed download grant for an SVG poster, plus license |
| `GET /buy/stickers-x402` | $0.10 | Signed order confirmation and fulfillment record |
| `GET /buy/tee-pay-per-call` | $0.25 | Signed order confirmation and fulfillment record |
| `GET /download/:token` | free | The purchased file, while the token is valid |
| `GET /verify?payload=&signature=` | free | `{valid}` for any artifact signed by this server |
| `GET /health` | free | Liveness and the active networks |

`GET /buy/:sku` takes optional `name`, `address` and `country` query parameters for physical goods. Prices and items come from `config/catalog.json` and are resolved per request, so editing the file changes the quote on the next start. The OpenAPI document is [`public/openapi.json`](public/openapi.json). Per-route schemas in `src/schemas.ts` are generated from it with `npm run schemas`.

## How a purchase works

1. `GET /buy/:sku` without payment returns `402` with an `accepts[]` array holding one entry per rail.
2. The client signs for one rail (an EIP-3009 USDC authorization on Base, an SPL USDC transfer on Solana) and retries with `X-PAYMENT`.
3. The server verifies and settles through that rail's facilitator, then answers `200` with `{payload, signature, algorithm, canonicalization}`. The settlement receipt rides in `X-PAYMENT-RESPONSE`.
4. For a digital item, `payload.downloadUrl` is `/download/<token>`. The token is an HMAC-signed `{sku, orderId, exp}` valid for `DOWNLOAD_TTL_SECONDS` (default 3600).

Every purchase is appended to `data/orders.json` (a local file, no database).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PAY_TO_ADDRESS` | suite address | EVM address that receives USDC on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite address | Solana address that receives USDC |
| `NETWORK` | `base-sepolia` | `base` for mainnet |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | EVM facilitator |
| `SOLANA_NETWORK` | mainnet | `devnet` for `solana-devnet` |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Solana facilitator |
| `SOLANA_FEE_PAYER` | the facilitator's advertised fee payer | Account that sponsors the SOL network fee |
| `SOLANA_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | public RPC | RPC for the browser checkout helper |
| `SIGNING_SECRET` | built-in dev secret | HMAC key for receipts and download tokens |
| `DOWNLOAD_TTL_SECONDS` | `3600` | Lifetime of a download link |
| `PORT` | `4021` | Listen port |

A rail with a missing or malformed address is dropped from `accepts` with a warning, and the other rail keeps working.

## Human checkout

`public/index.html` is a storefront page with a **Pay & buy** button per item, using [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) from a CDN. Phantom cannot build transactions, so for Solana the page calls `POST /api/x402-checkout` ([`src/solana-checkout.ts`](src/solana-checkout.ts)), which assembles the unsigned SPL transfer and wraps the signed one into an `X-PAYMENT` envelope. Agents that pay programmatically never use it.

## FAQ

### What is x402-storefront?

An Express server that turns a JSON catalog into a pay-per-item store. Each item is a `GET /buy/:sku` route that answers `402` until a USDC payment arrives, then returns the purchase in the response body.

### How does an AI agent buy something from it?

Call `GET /catalog`, pick a `sku`, then request `GET /buy/<sku>` through an x402-aware client such as `x402-fetch`. It reads the 402, signs a payment and retries. [`examples/agent-client.ts`](examples/agent-client.ts) does this end to end and downloads the file.

### Which chains and tokens does it accept?

USDC only, on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (`solana` by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). The buyer chooses the rail.

### How do I add or change products?

Edit `config/catalog.json`. A digital item needs `sku`, `type: "digital"`, `name`, `description`, `price` (for example `"$0.05"`) and an `asset` path under the repo. A physical item uses `type: "physical"` with optional `fulfillment` and `weightGrams`. Restart the server to pick up changes.

### Does it ship physical goods or manage inventory?

No. A purchase of a physical item returns a signed order confirmation with the ship-to fields you passed and appends the order to `data/orders.json`. Shipping, stock and refunds are outside the code. If `name` or `address` are omitted the order is still accepted with placeholder text in those fields.

### What happens if I pay for a SKU that does not exist?

Every `/buy/` path is paywalled, so an unknown SKU is quoted at the cheapest item's price (so that discovery probes reach a 402). After payment the handler returns `404 not_found`. There is no refund artifact, so check `GET /catalog` first.

### How are downloads and receipts protected?

Artifacts and download tokens are HMAC-SHA256 signed with `SIGNING_SECRET`. A download link expires after `DOWNLOAD_TTL_SECONDS` and can be reused until then, by anyone who holds it. Verification needs the secret, so use `GET /verify`. Without `SIGNING_SECRET` a publicly known development secret is used, so set your own before taking real payments.

### Is it production ready?

It is a reference store. State is a local JSON file, the catalog is demo content, and the repository has no automated tests. Replace the receive addresses, the signing secret and the catalog, and choose your Solana network deliberately, before charging real money.

## For AI agents

- [skill.md](skill.md): endpoints, prices and schemas for an agent.
- [`public/.well-known/x402`](public/.well-known/x402): machine-readable price sheet for x402 directories.
- [`examples/mcp-tool.md`](examples/mcp-tool.md): expose the store as MCP tools for Claude.
- [`examples/agent-client.ts`](examples/agent-client.ts): pay-and-download with `x402-fetch`.

## Docs

Pages site: https://nirholas.github.io/x402-storefront/ with a [tutorial](docs/tutorial.md), [API reference](docs/api.md) and [agents guide](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, or listing requests: nichxbt@gmail.com

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-storefront&type=Date)](https://www.star-history.com/#nirholas/x402-storefront&Date)

<!-- three.ws:growth -->
## Support the project

If x402-storefront saves you time, **[star it on GitHub](https://github.com/nirholas/x402-storefront)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-storefront%3A%20Self-hosted%20store%20with%20x402%20checkout%3A%20sell%20digital%20goods%20(delivered%20in-response)%20and%20physical%20goods&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-storefront) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-storefront%3A%20Self-hosted%20store%20with%20x402%20checkout%3A%20sell%20digital%20goods%20(delivered%20in-response)%20and%20physical%20goods%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-storefront) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-storefront) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-storefront&t=x402-storefront%3A%20Self-hosted%20store%20with%20x402%20checkout%3A%20sell%20digital%20goods%20(delivered%20in-response)%20and%20physical%20goods) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-storefront&title=x402-storefront%3A%20Self-hosted%20store%20with%20x402%20checkout%3A%20sell%20digital%20goods%20(delivered%20in-response)%20and%20physical%20goods)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-storefront` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-storefront/issues) or [start a discussion](https://github.com/nirholas/x402-storefront/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-storefront)](https://github.com/nirholas/x402-storefront/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
