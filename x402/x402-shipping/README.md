# x402-shipping

x402-shipping is an Express service that sells shipping rate tables ($0.003) and label purchases ($0.02) to AI agents over x402, paid per call in USDC on Solana or Base, with the label PDF returned base64-encoded in the response body.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)

```bash
git clone https://github.com/nirholas/x402-shipping
cd x402-shipping
npm install
npm run dev          # http://localhost:4023, no configuration needed
```

See the price without a wallet:

```bash
curl -i -X POST http://localhost:4023/rates \
  -H 'Content-Type: application/json' \
  -d '{"from":{"street1":"215 Clayton St","city":"San Francisco","state":"CA","zip":"94117","country":"US"},"to":{"street1":"1600 Pennsylvania Ave NW","city":"Washington","state":"DC","zip":"20500","country":"US"},"parcel":{"length":10,"width":8,"height":4,"weight":32}}'
# HTTP 402, accepts: [ USDC on base-sepolia, USDC on solana ]
```

Pay for it from an agent (a Base Sepolia wallet holding test USDC):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

Requires Node `^22.20.0 || >=24.5.0`. Out of the box this is a demo: with no carrier key it quotes from a deterministic fixture rater (every response says `"source": "fixture"`) and the label PDF is stamped `TEST LABEL - NOT VALID FOR SHIPPING`. The shipped receive addresses belong to the x402 Suite. Read [Which network is live](#which-network-is-live) before you point a wallet at it.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /rates` | **$0.003** | The carrier rate table (price, transit days, `rateId`) with `cheapest` and `fastest` flags and a `shipmentId`. Body: `from`, `to` (street1, city, state, zip, country) and `parcel` (length, width, height, weight; `distanceUnit` `in` or `cm`, `massUnit` `oz`, `lb`, `g` or `kg`, default `oz`). |
| `POST /label` | **$0.02** | The label as base64 PDF plus tracking number, tracking URL, carrier, service and the postage `amount`. Body: `rateId` from `/rates`. In fixture mode also re-send `from`, `to` and `parcel`. |
| `GET /health` | free | Liveness, active data source, `testMode`, configured rails |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |

Both paid routes return the artifact in the 200 body, with the settlement receipt under `payment`. Full reference: [docs/api.md](docs/api.md), [openapi.json](openapi.json) and [skill.md](skill.md).

## How the payment works

1. **402.** A paid route called without payment replies HTTP 402 with an `accepts` array holding both rails (scheme `exact`, price in USDC base units, `payTo`) and the route's call schema.
2. **Sign.** On Solana the client signs an SPL `transferChecked` whose fee payer is the facilitator's sponsor account, so the buyer needs USDC only and no SOL. On Base it signs an EIP-3009 USDC authorization. Wallets that sign serialized transactions can use the helpers at `POST /api/x402-checkout?action=prepare|encode`.
3. **Settle.** The client retries with an `X-PAYMENT` header. The server verifies and settles through the facilitator for that rail, then runs the handler.
4. **200.** The artifact is in the body and the receipt is in `X-PAYMENT-RESPONSE`.

Because settlement comes before the handler, a call that then fails (400 for a bad address or parcel, 404 `rate_not_found`, 502 from a carrier API) has already been charged.

## Which network is live

The two rails do not default the same way.

| Rail | Default network | Facilitator | Switch with |
|------|-----------------|-------------|-------------|
| Solana | `solana` (**mainnet**; `solana-devnet` only when `SOLANA_NETWORK=devnet`) | `https://facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) | `SOLANA_NETWORK`, `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` |
| Base | `base-sepolia` (testnet; `base` when `NETWORK=base`) | `https://x402.org/facilitator` (`FACILITATOR_URL`) | `NETWORK`, `PAY_TO_ADDRESS` |

With the shipped `.env.example`, a Solana payment is real USDC sent to the Suite's public receive address `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`, and a Base payment is test USDC sent to `0x40252CFDF8B20Ed757D61ff157719F33Ec332402`. Set `SOLANA_NETWORK=devnet` for a testnet-only run, and set both `*_PAY_TO_ADDRESS` variables to be paid yourself. x402.org settles only `base-sepolia`, so for Base mainnet also set `FACILITATOR_URL` to a facilitator that supports `base`.

## Carrier backends

| Env var | Effect |
|---|---|
| `SHIPPO_API_TOKEN` | Live [Shippo](https://goshippo.com) rating and label purchase. A token containing `_test_` is test mode. |
| `EASYPOST_API_KEY` | Live [EasyPost](https://easypost.com) rating and label purchase. A key starting `EZTK` is test mode. |
| (neither) | Fixture rater: seven carrier services priced from real weight, volume and ZIP-derived zone arithmetic, and a generated one-page PDF. `"source": "fixture"`. |

Shippo wins if both are set. Every response carries `source` and `testMode`. With a test-mode key, rates are real provider quotes and labels are real provider test labels, but nothing ships and no carrier account is charged. A production key flips `testMode` to `false`, and then the label's postage is charged to the operator's carrier account. The $0.02 x402 price is a flat per-call fee and does not pass the postage through to the caller. A live `rateId` points at a shipment the provider stored, so `/label` needs only `rateId`; a fixture `rateId` carries no shipment, so fixture mode needs `from`, `to` and `parcel` again.

## FAQ

### What is x402-shipping?
A small TypeScript Express service (port 4023) that puts shipping rate shopping and label purchase behind an x402 paywall, so an AI agent with a USDC wallet can quote and buy a label without anyone opening a carrier account for it.

### How much does it cost?
$0.003 per `POST /rates` and $0.02 per `POST /label`, in USDC on Solana or Base. `GET /health` and `/.well-known/x402` are free.

### Does it buy real shipping labels?
Not by default. With no key it serves fixture rates and a test PDF. With a Shippo or EasyPost test-mode key it returns real provider test labels that do not ship. Only a production key (Shippo token without `_test_`, EasyPost key not starting `EZTK`) buys live labels, and the startup banner then says `LIVE`.

### Who pays the postage on a live label?
The operator's Shippo or EasyPost account. The caller pays only the flat $0.02 in USDC, so if you run a production key, price accordingly.

### What does the label response contain?
`labelPdfBase64` (decode it to a PDF), `trackingNumber`, `trackingUrl`, `carrier`, `service`, `amount`, `currency`, `labelId`, plus `source`, `testMode` and the payment receipt. There is no download link or webhook to wait on.

### Which chains and wallets work?
USDC on Solana (mainnet by default) through the PayAI facilitator, and USDC on Base (Base Sepolia by default) through x402.org. Any client that speaks x402 `exact` works, for example `x402-fetch` as used in `examples/agent-client.ts`.

### Do I pay if my request is invalid?
Yes, once it passes the paywall. Validation happens after settlement, so a malformed address, an unknown `rateId` or a carrier error still costs the price of the call.

### Are there tests?
No test suite ships in this repository. `npm run typecheck` runs `tsc --noEmit`, and `npm run client` exercises the paid flow against a running server.

## Human checkout

For a browser checkout, [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) reads the 402 challenge and drives connect, sign and settle for both rails. It is a separate package and is not vendored here.

## For AI agents

- [skill.md](skill.md): agent-facing contract with endpoints, prices, schemas and both payment rails.
- `GET /.well-known/x402`: discovery manifest ([source](public/.well-known/x402)), indexable by [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market).
- [examples/mcp-tool.md](examples/mcp-tool.md): expose the routes as an MCP tool for Claude.
- [examples/agent-client.ts](examples/agent-client.ts): a complete paid call with `x402-fetch`.
- Claude Code plugin: `plugins/x402-shipping`.

## Docs

Landing page: https://nirholas.github.io/x402-shipping/ with the [tutorial](https://nirholas.github.io/x402-shipping/tutorial.md), the [API reference](https://nirholas.github.io/x402-shipping/api.md) and a page [for agents](https://nirholas.github.io/x402-shipping/agents.md).

## Support

Questions, bugs, or a listing request: **nichxbt@gmail.com** or [open an issue](https://github.com/nirholas/x402-shipping/issues).

## License

Apache-2.0, see [LICENSE](LICENSE). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-shipping&type=Date)](https://www.star-history.com/#nirholas/x402-shipping&Date)

<!-- three.ws:growth -->
## Support the project

If x402-shipping saves you time, **[star it on GitHub](https://github.com/nirholas/x402-shipping)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-shipping%3A%20Rate%20shopping%20and%20label%20generation%20via%20Shippo%2FEasyPost%20test%20mode%3A%20agents%20ship%20things%2C%20label&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shipping) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-shipping%3A%20Rate%20shopping%20and%20label%20generation%20via%20Shippo%2FEasyPost%20test%20mode%3A%20agents%20ship%20things%2C%20label%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shipping) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shipping) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shipping&t=x402-shipping%3A%20Rate%20shopping%20and%20label%20generation%20via%20Shippo%2FEasyPost%20test%20mode%3A%20agents%20ship%20things%2C%20label) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-shipping&title=x402-shipping%3A%20Rate%20shopping%20and%20label%20generation%20via%20Shippo%2FEasyPost%20test%20mode%3A%20agents%20ship%20things%2C%20label)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-shipping` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-shipping/issues) or [start a discussion](https://github.com/nirholas/x402-shipping/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-shipping)](https://github.com/nirholas/x402-shipping/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
