# x402-skill-registry

x402-skill-registry is a self-hosted TypeScript and Express registry of paid agent skills: a service registers a signed listing for $0.01 USDC, and an agent searches the index for $0.001 USDC per query, paying over the x402 (HTTP 402) protocol on Base or Solana. Every listing must accept both rails, so any agent wallet can pay whatever it finds. It has no upstream API and no API keys: listings live in a JSON file, and the paid routes settle through an x402 facilitator.

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE) [![x402](https://img.shields.io/badge/protocol-x402-0052ff.svg)](https://x402.org) [![docs](https://img.shields.io/badge/docs-Pages-24292f.svg)](https://nirholas.github.io/x402-skill-registry/)

## What it does

| Route | Price | What lands in the 200 body |
|---|---|---|
| `POST /register` | **$0.01** | The signed **listing record** (name, description, `skill.md` URL, route prices, rails, expiry) plus a one-time `updateKey` |
| `GET /search?q=...` | **$0.001** | Ranked results with `skill.md` URLs, prices, rails, and a `score` and `matched` pair so relevance is explainable |
| `GET /skills.json` | free | The whole public index, every listing with its signature |
| `GET /listing/:id`, `POST /check-signature`, `GET /`, `/health`, `/skill.md`, `/.well-known/x402`, `/openapi.json` | free | Lookup, signature validation, discovery |
| `GET /index.html` | free | A working browser checkout: connect a wallet and buy a search |

Every paid route returns the purchased artifact in the 200 body.

## Quick start

Requires Node 22.20 or later, or Node 24 (the range [SECURITY.md](SECURITY.md) documents; Node 18 and 20 are end of life).

```bash
git clone https://github.com/nirholas/x402-skill-registry.git
cd x402-skill-registry
npm install
cp .env.example .env
npm run dev               # http://localhost:4030
```

The index is free and is seeded on first boot with four published x402 Suite services, so it is not empty:

```bash
curl -s localhost:4030/skills.json | jq '{count, policy}'
# { "count": 4, "policy": "Every listing here accepts USDC on both Base and Solana." }
```

Search costs money, so an unpaid call gets the dual-rail challenge:

```bash
curl -i -s 'localhost:4030/search?q=domain'
# HTTP/1.1 402 Payment Required
# { "x402Version": 1, "accepts": [ {...base-sepolia...}, {...solana...} ] }
```

To pay, run the bundled client with a funded key (see [Payment rails](#payment-rails) for what the defaults can and cannot settle), or open <http://localhost:4030/index.html> and pay with a browser wallet:

```bash
PRIVATE_KEY=0xyourTestnetKey npm run client
```

For production use `npm run build && npm start`.

## The one rule

A listing must carry both an EVM rail and a Solana rail. `POST /register` returns `422 NOT_DUAL_RAIL` otherwise. An agent's wallet lives on exactly one chain, and a single-rail entry is unusable to everyone on the other one. Because the rule holds for every row, `GET /search` never needs a "can I actually pay this" filter.

```bash
curl -s localhost:4030/skills.json | jq '.listings[].listing.rails[] | {rail, network}'
# { "rail": "evm",    "network": "base-sepolia" }
# { "rail": "solana", "network": "solana" }
```

## Payment rails

| | EVM rail | Solana rail |
|---|---|---|
| network | `base-sepolia` (default), `base` with `NETWORK=base` | `solana` (default, mainnet), `solana-devnet` with `SOLANA_NETWORK=devnet` |
| asset | USDC on the chosen network | USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` on mainnet |
| default `payTo` | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` |
| default facilitator | `https://x402.org/facilitator` | `https://facilitator.payai.network` |

Read these defaults before you point real money at the server:

- **The defaults mix a testnet rail with a mainnet rail.** The EVM rail defaults to Base Sepolia, the Solana rail to mainnet. For an all-testnet setup set `SOLANA_NETWORK=devnet`.
- **Facilitators.** As of 2026-12-10, `https://x402.org/facilitator/supported` lists only test networks (v1 `base-sepolia` and `solana-devnet`). `https://facilitator.payai.network/supported` lists v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet`, among other chains. One facilitator can serve both rails only if its `/supported` response lists both networks; set `FACILITATOR_URL` and `SOLANA_FACILITATOR_URL` independently.
- **The default Solana `feePayer` is a devnet account.** `SOLANA_FEE_PAYER` defaults to `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`, which is the account PayAI publishes for `solana-devnet`. It is sent as `extra.feePayer` on the default mainnet `solana` rail. PayAI publishes `CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` for `solana`, so for mainnet Solana set `SOLANA_FEE_PAYER` to that value (re-check the `/supported` response first). The code does not change the default, and this repository was not run against a live mainnet payment.
- **Default receive addresses are public.** `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` default to the x402 Suite's addresses. Set both to be paid yourself.
- **The default `SIGNING_SECRET` is public.** Without it the server signs listings with a development secret that is in this repository and logs a warning at boot. Anyone can forge a listing that verifies against such a registry. Set a long random value in any real deployment.

### Known defect: payment settles before the request is validated

The `paywall` middleware in [src/payments.ts](src/payments.ts) verifies and settles the payment, then calls `next()`. The route handlers in [src/server.ts](src/server.ts) validate afterwards. A paid request that fails validation therefore returns a 4xx and keeps the money: `POST /register` answers `409 NAME_TAKEN`, `422 NOT_DUAL_RAIL` or `422 INVALID_LISTING` after settlement, and `GET /search` answers `400` for a bad `rail` or `maxPrice` after settlement. There is no refund path. Before paying, check that your name is free in `GET /skills.json` (free) and that your listing carries both rails, because every register attempt costs $0.01 whether or not it is accepted.

Also, the `updateKey` returned by `/register` is stored as a hash and the 409 message says to "use its updateKey to replace it", but no route accepts it. There is no update or delete endpoint yet.

This repository has no test suite, so these are documented rather than fixed.

## Signed listings

Every listing is HMAC-SHA256 over canonical JSON (keys sorted recursively). Validate any of them for free:

```bash
curl -s -X POST localhost:4030/check-signature \
  -H 'content-type: application/json' \
  -d '{"payload": <the listing>, "signature": "<hex>"}'
# { "valid": true, "type": "x402-skill-listing", "checkedAt": "..." }
```

A signature is not an endorsement. It proves this registry recorded that listing, not that the service behind `skillMdUrl` behaves as described. Fetch the `skill.md` and judge for yourself.

## Storage and upstreams

There is no upstream API and no fixture mode. Listings are stored in `data/listings.json` (`DATA_DIR`), which is git-ignored; back it up. On first boot the index is seeded with the x402 Suite's own services. Seeded rows carry `origin: "seed"` and paid registrations carry `origin: "registered"`, distinguishable in every response.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4030` | HTTP port |
| `PAY_TO_ADDRESS` | suite EVM address | EVM USDC receive address |
| `SOLANA_PAY_TO_ADDRESS` | suite Solana address | Solana USDC receive address |
| `NETWORK` | `base-sepolia` | EVM network, `base` for mainnet |
| `SOLANA_NETWORK` | mainnet (`solana`) | set to `devnet` for `solana-devnet` |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | EVM facilitator |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Solana facilitator |
| `SOLANA_FEE_PAYER` | PayAI devnet account | Solana fee sponsor in `extra.feePayer` |
| `SIGNING_SECRET` | public development secret | HMAC key for listing signatures |
| `DATA_DIR` | `data/` in the repo | where `listings.json` lives |
| `PUBLIC_BASE_URL` | request origin | absolute URLs in 402 challenges |

See [.env.example](.env.example) for the full list and comments.

## For AI agents

- [skill.md](skill.md): the agent-facing contract (endpoints, prices, listing schema, payment, error table).
- `GET /.well-known/x402`: machine-readable manifest with input and output schemas for both paid resources and both rails.
- `GET /skills.json`: the whole index, free. An agent can crawl it without spending anything and pay only for ranking.
- [examples/mcp-tool.md](examples/mcp-tool.md): wraps `search_skills`, `browse_skills` (free) and `register_skill` as Model Context Protocol tools in your own server.
- [examples/agent-client.ts](examples/agent-client.ts): the full flow of free browse, 402, register, search, and a deliberate single-rail rejection.
- This repo also ships a Claude Code plugin under [plugins/x402-skill-registry](plugins/x402-skill-registry).

The listing format is the machine-readable sibling of [skill.md](https://github.com/nirholas/x402-skill-md); `skillMdUrl` links the two.

## FAQ

### What is x402-skill-registry?

A small Express server that stores signed, dual-rail listings of paid x402 services and sells ranked search over them, so an agent can find a paid API and call it in two round trips.

### Does it need an API key or an upstream service?

No. It is self-contained. The only external calls are to the x402 facilitators that verify and settle payments.

### Why does registering cost $0.01?

A cent of real money at registration is nothing to a service that means it and enough friction that bulk junk is not free. There are no accounts, approval queues or keys.

### Why is `/skills.json` free but `/search` paid?

A directory nobody can read is not a directory. The charge is for ranking and filtering (the query, the score, the rail filter, the price ceiling), which is the work an agent wants done.

### Which rails and networks does it support?

USDC over x402 v1 (`exact` scheme) on Base (`base`, `base-sepolia`) and Solana (`solana`, `solana-devnet`). Listings may only name those four networks.

### Will a default install settle a real payment?

The EVM rail will settle on Base Sepolia through x402.org. The Solana rail defaults to mainnet with a devnet fee payer, so set `SOLANA_NETWORK=devnet` for a test setup, or set `SOLANA_FEE_PAYER` to the mainnet value for production.

### Can I update or delete a listing?

Not yet. Listings expire after `ttlDays` (default 365, maximum 3650), and a live name cannot be re-registered until then.

### Is a signed listing a guarantee the service works?

No. The signature proves this registry recorded it. Read the linked `skill.md` before paying the service.

## Docs

Full site: <https://nirholas.github.io/x402-skill-registry/>

- [Tutorial](docs/tutorial.md): browse, 402, register, search, the browser demo, mainnet
- [API reference](docs/api.md): every field of the listing schema
- [For agents](docs/agents.md): discovery, payment, MCP, listing

## Support

Questions, bugs, or a delisting request: **nichxbt@gmail.com** or open an issue.

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## License

Apache-2.0, see [LICENSE](LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-skill-registry&type=Date)](https://www.star-history.com/#nirholas/x402-skill-registry&Date)

<!-- three.ws:growth -->
## Support the project

If x402-skill-registry saves you time, **[star it on GitHub](https://github.com/nirholas/x402-skill-registry)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-skill-registry%3A%20Searchable%20registry%20of%20x402-paid%20agent%20skills%3A%20register%20with%20a%20signed%20listing%2C%20agents%20search%20per&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-registry) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-skill-registry%3A%20Searchable%20registry%20of%20x402-paid%20agent%20skills%3A%20register%20with%20a%20signed%20listing%2C%20agents%20search%20per%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-registry) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-registry) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-registry&t=x402-skill-registry%3A%20Searchable%20registry%20of%20x402-paid%20agent%20skills%3A%20register%20with%20a%20signed%20listing%2C%20agents%20search%20per) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-registry&title=x402-skill-registry%3A%20Searchable%20registry%20of%20x402-paid%20agent%20skills%3A%20register%20with%20a%20signed%20listing%2C%20agents%20search%20per)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-skill-registry` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-skill-registry/issues) or [start a discussion](https://github.com/nirholas/x402-skill-registry/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-skill-registry)](https://github.com/nirholas/x402-skill-registry/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
