# x402-activities

x402-activities is a self-hosted Express server that sells tours and activities search to AI agents over the x402 protocol (HTTP 402): an agent sends a latitude and longitude, pays $0.003 in USDC on Solana or Base, and gets bookable activities back in the same response.

Each result carries a name, description, coordinates, price, rating, minimum duration and booking link. Live data comes from the [Amadeus Tours & Activities API](https://developers.amadeus.com) when you set Amadeus keys. Without keys the server returns deterministic fixture data, labelled `source: "fixture"` in every response. Fixture booking links point at `example.com` and are not real inventory.

Docs site: **https://nirholas.github.io/x402-activities/**

## Quickstart

Requires Node.js `^22.20.0` or `>=24.5.0` (the `engines` range in `package.json`).

```bash
git clone https://github.com/nirholas/x402-activities
cd x402-activities
npm install
npm run dev            # http://localhost:4021, no configuration needed
```

See the price without a wallet:

```bash
curl -s "http://localhost:4021/search?lat=41.3851&lon=2.1734&radius=2" | jq
# HTTP 402, body has accepts: [ USDC on Base, USDC on Solana ]
```

Then buy it from an agent. The bundled client pays on the Base rail, so the key needs Base Sepolia USDC (https://faucet.circle.com):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

## API

| Route | Price | What you get back |
|-------|-------|-------------------|
| `GET /search?lat=&lon=&radius=` | **$0.003** | Activities near the coordinate. `radius` is in km, default 1, maximum 20. |
| `GET /` | free | Service metadata, active payment rails, and whether the backend is `amadeus` or `fixture`. Browsers get the landing page. |
| `GET /health` | free | Liveness probe |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## How the payment works

The service quotes USDC on Solana and on Base in one 402 response. The client picks the rail it can sign.

1. **402.** A call without payment returns HTTP 402 with an `accepts` array holding one requirement per rail: scheme `exact`, `maxAmountRequired` of `3000` (that is $0.003 in USDC base units, 6 decimals), the USDC mint or contract, and `payTo`.
2. **Sign.** On Solana the client signs an SPL `transferChecked` and the facilitator's fee payer covers the SOL fee, so the buyer needs USDC only. On Base the client signs an EIP-3009 USDC authorization, so the buyer needs no gas.
3. **Settle.** The server passes the `X-PAYMENT` payload to the facilitator, which verifies and settles it on the chosen chain.
4. **200.** The same request is served, with the settlement receipt in the `X-PAYMENT-RESPONSE` header.

| Rail | Network (default) | Asset | payTo (default) |
|------|---------|-------|-------|
| Solana | `solana` (`solana-devnet` when `SOLANA_NETWORK=devnet`) | USDC | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` |
| Base | `base-sepolia` (`base` when `NETWORK=base`) | USDC | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` |

The default `payTo` values are public receive addresses that ship with the x402 suite. Set `SOLANA_PAY_TO_ADDRESS` and `PAY_TO_ADDRESS` to be paid yourself.

**Settling on the defaults.** The default facilitator is `https://x402.org/facilitator`, and this server sends both rails to the single `FACILITATOR_URL`. That facilitator's `/supported` list (checked 2026-12-10) covers `base-sepolia` and `solana-devnet` only. The Base default is a testnet, so it settles. The Solana default is mainnet (`solana`), so a Solana payment will not settle against the default facilitator. To test the Solana rail, set `SOLANA_NETWORK=devnet`. For mainnet on either rail, point `FACILITATOR_URL` at a facilitator that lists `solana` and `base` in its `/supported` response (for example `https://facilitator.payai.network`) and set `SOLANA_FEE_PAYER` to the fee payer that facilitator reports.

Walkthroughs: [examples/curl.md](examples/curl.md), [examples/agent-client.ts](examples/agent-client.ts), [docs/tutorial.md](docs/tutorial.md).

## Configuration

| Env | Default | Effect |
|-----|---------|--------|
| `PORT` | `4021` | HTTP port |
| `SOLANA_PAY_TO_ADDRESS` / `PAY_TO_ADDRESS` | suite addresses | Where each rail pays out. A rail with an invalid address is left out of `accepts`. |
| `SOLANA_NETWORK` / `NETWORK` | `mainnet-beta` / `base-sepolia` | `devnet` selects `solana-devnet`. `NETWORK` is `base` or `base-sepolia`. |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Facilitator used to verify and settle both rails |
| `SOLANA_FEE_PAYER` | the x402.org facilitator's fee payer | Account that sponsors the SOL network fee |
| `PUBLIC_BASE_URL` | request host | Absolute base for the `resource` field in the 402 |
| `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET` | unset | Switch the backend from fixtures to live Amadeus data (`source: "amadeus"`) |
| `AMADEUS_BASE_URL` | `https://test.api.amadeus.com` | Amadeus test environment by default. Use `https://api.amadeus.com` for production. |

All variables: [.env.example](.env.example). Amadeus self-service keys are free.

## FAQ

### What is x402-activities?
An Express and TypeScript server with one paid route, `GET /search`, that returns tours and activities around a coordinate. It is one service in the [x402 Suite](https://github.com/nirholas/x402-suite).

### Does it return real tours?
Only with Amadeus credentials set. Then `source` is `amadeus` and results come from the Amadeus Tours & Activities API (the test environment unless you set `AMADEUS_BASE_URL`). With no keys, `source` is `fixture`: 4 to 8 generated activities seeded from the coordinate, so the same query always gives the same answer, with booking links on `example.com`.

### How much does a search cost and what do I pay with?
$0.003 per call, paid in USDC on Solana or Base. The route has no free tier and no API key or account.

### Why does my Solana payment fail on the default setup?
The default Solana network is mainnet, but the default facilitator (`x402.org/facilitator`) lists only `base-sepolia` and `solana-devnet`. Set `SOLANA_NETWORK=devnet` to test, or set `FACILITATOR_URL` and `SOLANA_FEE_PAYER` for a mainnet facilitator. See "Settling on the defaults" above.

### Does the buyer need SOL or ETH for gas?
No. On Solana the facilitator's fee payer sponsors the network fee. On Base the buyer signs an EIP-3009 authorization and the facilitator submits it.

### Which parameters does /search take, and what are the limits?
`lat` (-90 to 90) and `lon` (-180 to 180) are required. `radius` is in kilometres, greater than 0 and at most 20, default 1. Bad input returns HTTP 400 with an `invalid_lat`, `invalid_lon` or `invalid_radius` error. An Amadeus failure returns HTTP 502 `upstream_error`.

### How do I get paid myself?
Set `SOLANA_PAY_TO_ADDRESS` and `PAY_TO_ADDRESS` to your own addresses. Until you do, payments go to the suite's public default addresses and the startup log says so.

### How does an AI agent discover and call it?
Through [skill.md](skill.md), the free `GET /.well-known/x402` manifest, [openapi.json](openapi.json), or the Claude Code plugin in [plugins/x402-activities](plugins/x402-activities). [examples/mcp-tool.md](examples/mcp-tool.md) shows how to expose the route as an MCP tool with a spend cap.

## Support

Questions, bugs or a listing request: [open an issue](https://github.com/nirholas/x402-activities/issues) or write to nichxbt@gmail.com.

## License

Apache-2.0. Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-activities&type=Date)](https://www.star-history.com/#nirholas/x402-activities&Date)

<!-- three.ws:growth -->
## Support the project

If x402-activities saves you time, **[star it on GitHub](https://github.com/nirholas/x402-activities)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-activities%3A%20Tours%20and%20activities%20search%20via%20Amadeus%3A%20agents%20find%20bookable%20experiences%20by%20location%2C%20paid%20per&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-activities) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-activities%3A%20Tours%20and%20activities%20search%20via%20Amadeus%3A%20agents%20find%20bookable%20experiences%20by%20location%2C%20paid%20per%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-activities) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-activities) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-activities&t=x402-activities%3A%20Tours%20and%20activities%20search%20via%20Amadeus%3A%20agents%20find%20bookable%20experiences%20by%20location%2C%20paid%20per) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-activities&title=x402-activities%3A%20Tours%20and%20activities%20search%20via%20Amadeus%3A%20agents%20find%20bookable%20experiences%20by%20location%2C%20paid%20per)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-activities` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-activities/issues) or [start a discussion](https://github.com/nirholas/x402-activities/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-activities)](https://github.com/nirholas/x402-activities/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
