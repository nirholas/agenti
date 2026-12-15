# x402-concierge

x402-concierge is a TypeScript Express service that takes one paid request (`POST /plan`, $0.02 in USDC on Solana or Base) listing up to 8 errands (dinner, hotel, gift, transit), calls a separate x402 service for each, and returns a single HMAC-signed itinerary with every step's artifact and payment receipt inline.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)

**Demo status, read first.** The default upstream is [`x402-agent-sandbox`](https://github.com/nirholas/x402-agent-sandbox), itself a demo with fake merchants. Until you set `CONCIERGE_PRIVATE_KEY`, the concierge never pays an upstream: it captures each upstream's 402 quote and returns a deterministic fixture artifact marked `"source": "fixture"` (and `mode: "fixture"`). Fixtures are also returned if the upstream is unreachable, which is the default state because `SANDBOX_URL` points at `http://localhost:4038`, a server you must start yourself.

## Quickstart

Requires Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-concierge && cd x402-concierge
npm install
cp .env.example .env
npm run dev                 # http://localhost:4042
```

```bash
# unpaid: a 402 listing both rails, $0.02
curl -s -X POST localhost:4042/plan -H 'content-type: application/json' -d '{"tasks":[{"type":"dinner","party":4}]}' | jq .accepts

# paid, end to end (needs PRIVATE_KEY, a Base Sepolia wallet holding test USDC from https://faucet.circle.com)
PRIVATE_KEY=0x... npm run client
```

For live (non-fixture) steps, run [`x402-agent-sandbox`](https://github.com/nirholas/x402-agent-sandbox) on port 4038 and set `CONCIERGE_PRIVATE_KEY` to a funded Base Sepolia wallet.

## Which network is live

The 402 lists both rails and the client picks. Defaults in `src/payments.ts`:

| rail | default network | facilitator | switch with |
|---|---|---|---|
| Solana | `solana` (**mainnet**; devnet only when `SOLANA_NETWORK=devnet`) | `facilitator.payai.network` | `SOLANA_NETWORK`, `SOLANA_PAY_TO_ADDRESS` |
| Base | `base-sepolia` (testnet; `base` when `NETWORK=base`) | `x402.org/facilitator` | `NETWORK`, `PAY_TO_ADDRESS` |

`.env.example` sets `SOLANA_NETWORK=mainnet-beta`, which the code treats as mainnet. So a Solana payment to an unmodified demo is a real $0.02 of USDC sent to the x402 Suite's public receive address (`WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`), while the Base rail uses test USDC. Set `SOLANA_NETWORK=devnet` for a testnet-only run, and set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` to receive the fees yourself. A rail whose address is missing or malformed is dropped from `accepts` with a startup warning.

Solana buyers need no SOL: the facilitator's `feePayer` sponsors the network fee.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /plan` | $0.02 flat | Signed composed itinerary: every step's artifact and payment receipt inline |
| `GET /config` | free | Upstream wiring and whether a concierge wallet is configured |
| `POST /verify` | free | Signature check for any itinerary issued here |
| `GET /healthz` | free | Liveness and the rails this deployment accepts |
| `GET /.well-known/x402`, `GET /skill.md` | free | Machine-readable manifest and the agent skill file |

The caller pays only the $0.02. Upstream costs are paid by the concierge from its own wallet and are not charged back to the caller.

Task types: `dinner` (upstream `POST /restaurant/book`), `hotel` (`POST /hotel/book`), `gift` (`POST /store/buy`), all on `SANDBOX_URL`, and `transit` (`GET /plan` on `TRANSIT_URL`, an [`x402-transit`](https://github.com/nirholas/x402-transit) deployment; without it transit is always a fixture). Between 1 and 8 tasks per plan, run one after another. Extra fields on a task are forwarded to the upstream unchanged.

```bash
curl -X POST http://localhost:4042/plan -H 'content-type: application/json' -d '{
  "tasks": [
    { "type": "dinner", "party": 4, "time": "2026-08-08T19:00:00Z" },
    { "type": "gift", "item": "flowers", "budgetUsd": 0.01 },
    { "type": "transit", "from": "Home", "to": "Luna Trattoria" }
  ]
}'
```

(Send it with an `X-PAYMENT` header, for example through `npm run client`; unpaid, it returns the 402.)

Each step in the response has `task`, `upstream`, `mode` (`live` or `fixture`), `artifact`, `paymentReceipt` (the decoded upstream settlement, or `null`), and for fixtures the upstream's `quotedRequirements` and a `note`. `plan.payload.summary` counts live versus fixture steps.

## Two payment layers

You pay the concierge on your rail (Solana or Base). The concierge pays each upstream from `CONCIERGE_PRIVATE_KEY`, an EVM key used through `x402-fetch`, so upstream payments are on the Base rail only. Those settlements come back to you as `steps[].paymentReceipt`.

## Configuration

| env | default | meaning |
|---|---|---|
| `PORT` | `4042` | listen port |
| `SANDBOX_URL` | `http://localhost:4038` | upstream providing `/restaurant/book`, `/hotel/book`, `/store/buy` |
| `TRANSIT_URL` | unset | optional `x402-transit` deployment |
| `CONCIERGE_PRIVATE_KEY` | unset | wallet that pays upstreams; unset means fixtures |
| `SIGNING_SECRET` | built-in dev secret (console warning) | HMAC key for itineraries. Set your own, or anyone can forge a plan |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | the Suite's public addresses | where the $0.02 goes |
| `NETWORK`, `FACILITATOR_URL`, `SOLANA_NETWORK`, `SOLANA_FACILITATOR_URL` | see above | rail selection |

## FAQ

### What is x402-concierge?
A meta-agent service for the x402 payment protocol. You send one request describing several errands and it composes calls to other x402 services into one signed itinerary, so an agent pays once instead of integrating four merchants.

### Is it real or a demo?
The composition, payment paywall and signing are real code. The merchants behind it by default are the fake ones in `x402-agent-sandbox`, and with no `CONCIERGE_PRIVATE_KEY` the artifacts are fixtures. You can point `SANDBOX_URL` at any x402 deployment that exposes the three routes above.

### How do I tell a real upstream result from a fixture?
Check `steps[].mode`. A fixture step has `mode: "fixture"`, `artifact.source: "fixture"`, no `paymentReceipt`, and a `note` saying why (no wallet, 402 not settled, or upstream unreachable).

### How much does a plan cost?
$0.02 USDC per `POST /plan`, whatever the number of tasks. It is charged before the request body is validated, so a malformed plan (400) still costs $0.02 once the payment settles. Validate on the client first.

### Which chains does it accept?
USDC on Solana (mainnet by default) and on Base (Base Sepolia by default), both advertised in every 402. See "Which network is live".

### How do I verify an itinerary?
`POST /verify` with `{ "payload": ..., "signature": ... }` returns `{ "valid": true | false }`. The signature is HMAC-SHA256, so the verifier needs the same `SIGNING_SECRET` as the issuer.

### Can it pay upstreams on Solana?
No. `CONCIERGE_PRIVATE_KEY` is an EVM key and `src/upstream.ts` wraps `fetch` with `x402-fetch` and a viem account, so upstream payments go over Base.

### Are there tests?
None ship in this repository. `npm run build` runs `tsc`.

## For AI agents

- **[skill.md](skill.md)**: endpoints, prices, schemas and payment instructions.
- **`GET /.well-known/x402`**: machine-readable manifest with both rails per resource.
- **MCP**: [`examples/mcp-tool.md`](examples/mcp-tool.md) exposes `plan_errands` as a Claude tool that pays per call.
- **Claude Code plugin**: `.claude-plugin/marketplace.json` and `plugins/x402-concierge`.

## Docs

Full docs: **https://nirholas.github.io/x402-concierge/** with a [tutorial](https://nirholas.github.io/x402-concierge/tutorial.md), an [API reference](https://nirholas.github.io/x402-concierge/api.md) and an [agents guide](https://nirholas.github.io/x402-concierge/agents.md).

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, deployments, or a rail you want added: **nichxbt@gmail.com**

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-concierge&type=Date)](https://www.star-history.com/#nirholas/x402-concierge&Date)

<!-- three.ws:growth -->
## Support the project

If x402-concierge saves you time, **[star it on GitHub](https://github.com/nirholas/x402-concierge)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-concierge%3A%20Meta-agent%20that%20composes%20paid%20skills%3A%20dinner%20%2B%20gift%20%2B%20transit%20in%20one%20request%2C%20with%20per-step&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-concierge) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-concierge%3A%20Meta-agent%20that%20composes%20paid%20skills%3A%20dinner%20%2B%20gift%20%2B%20transit%20in%20one%20request%2C%20with%20per-step%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-concierge) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-concierge) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-concierge&t=x402-concierge%3A%20Meta-agent%20that%20composes%20paid%20skills%3A%20dinner%20%2B%20gift%20%2B%20transit%20in%20one%20request%2C%20with%20per-step) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-concierge&title=x402-concierge%3A%20Meta-agent%20that%20composes%20paid%20skills%3A%20dinner%20%2B%20gift%20%2B%20transit%20in%20one%20request%2C%20with%20per-step)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-concierge` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-concierge/issues) or [start a discussion](https://github.com/nirholas/x402-concierge/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-concierge)](https://github.com/nirholas/x402-concierge/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
