# x402-recurring

x402-recurring is a TypeScript (Express) service and client scheduler for recurring agent payments over x402: you create a free, signed "mandate" (task, price per run, run budget, expiry), and your own scheduler pays for each run with a USDC micropayment on Base or Solana and gets a signed run report back. The server never pulls funds, so cancelling is just not paying again.

It is a working reference implementation, not a billing platform. The built-in tasks (`heartbeat`, `counter`, `digest`) run locally in the server, there are no external APIs or API keys, and state is one JSON file. Apache-2.0.

## Why x402 for this

Recurring billing normally means handing a merchant pull-access to your money (cards, direct debit) and hoping cancellation works. With x402 the recurrence inverts: the payer's scheduler initiates every run with a per-request USDC micropayment, so the budget cap is enforced by not paying again. Each run returns its signed report in the same response: pay, get artifact, done.

## Quick start

Requires Node.js `^22.20.0` or `>=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-recurring && cd x402-recurring
npm install
npm run dev                 # http://localhost:4021, every setting has a default
```

Create a mandate, then ask for a run without paying to see the 402 challenge:

```bash
curl -s -X POST localhost:4021/mandates -H 'content-type: application/json' \
  -d '{"task":{"type":"counter"},"maxRuns":3,"pricePerRun":"$0.005"}'
# -> {"mandateId":"mnd_...","document":"x402-recurring/mandate","pricePerRun":"$0.005","maxRuns":3,...,"signature":"...","algorithm":"HMAC-SHA256"}

curl -s -i -X POST localhost:4021/execute/mnd_...
# -> HTTP/1.1 402 Payment Required
#    {"x402Version":1,"accepts":[{"scheme":"exact","network":"base-sepolia","maxAmountRequired":"5000",...},
#                                {"scheme":"exact","network":"solana-devnet","maxAmountRequired":"5000",...}]}
```

Pay for runs with the example clients, which use `x402-fetch` and a funded Base Sepolia key:

```bash
PRIVATE_KEY=0xYourFundedBaseSepoliaKey npm run client      # one full paid flow
PRIVATE_KEY=0xYourFundedBaseSepoliaKey npm run scheduler   # RUNS paid runs, INTERVAL_SECONDS apart
```

Run `npm test` for the test suite (`tests/settle-order.test.ts`: a payment for an unknown or exhausted mandate is refused before it settles, and two concurrent payments for the last run settle once).

## Pay in USDC on Base or Solana

Every paid route answers an unpaid request with a 402 whose `accepts` array carries both rails:

| Rail | Networks | Asset | payTo (default) |
|---|---|---|---|
| EVM | `base-sepolia` (default), `base` | USDC | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` |
| Solana | `solana-devnet` (default), `solana` | USDC | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` |

The default receive addresses are public suite addresses. Set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` to your own to be paid.

Each rail settles through its own facilitator. They are not interchangeable:

| Rail | Facilitator | Env |
|---|---|---|
| EVM | `https://x402.org/facilitator` | `FACILITATOR_URL` |
| Solana | `https://facilitator.payai.network` | `SOLANA_FACILITATOR_URL` |

The x402.org reference facilitator settles Base but not Solana, so the Solana rail defaults to PayAI's. On Solana, `extra.feePayer` is that facilitator's sponsor account, discovered from its `/supported` endpoint at boot (or pinned with `SOLANA_FEE_PAYER`), so a payer needs only USDC, never SOL for gas.

Mainnet: `NETWORK=base`, `SOLANA_NETWORK=mainnet-beta` (or `solana`), and mainnet-capable `FACILITATOR_URL` and `SOLANA_FACILITATOR_URL`.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /mandates` | free | Signed mandate document |
| `POST /execute/:mandateId` | the mandate's own `pricePerRun` (default $0.005) | Signed run report: run number, budget state, and the task artifact |
| `GET /mandates/:id` | free | Mandate status snapshot |
| `GET /mandates` | free | Mandate summaries |
| `POST /verify` | free | `{ "valid": true }` or `{ "valid": false }` for any signed artifact |
| `GET /health` | free | `{ "ok": true, "service": "x402-recurring" }` |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |

### Mandate fields

| Field | Default | Limits |
|---|---|---|
| `task.type` | `heartbeat` | `heartbeat`, `counter` or `digest`. Any other value becomes `heartbeat`. |
| `pricePerRun` (or `maxPricePerRun`) | `$0.005` | Clamped to `$0.001` .. `MAX_RUN_PRICE` (default `$0.10`) |
| `maxRuns` | 10 | 1 to 10000 |
| `cadence.everySeconds` | 3600 | At least 1. A suggestion for the client scheduler: the server does not enforce it. |
| `validDays` | 30 | 1 to 365 |
| `payer` | `unspecified` | Free text recorded in the mandate |

Built-in tasks: `heartbeat` (liveness snapshot), `counter` (progress across runs), `digest` (sha256 and stats of the `payload` posted with the run).

## How x402 works here

1. Call a paid route with no payment: **402** with `accepts[]` quoting the exact price on both rails.
2. Your client picks a rail and signs: EIP-3009 `transferWithAuthorization` (EVM) or a serialized SPL transfer (Solana).
3. Retry with the `X-PAYMENT` header. The facilitator for that rail verifies and settles.
4. The server returns the artifact in the 200 body, plus `X-PAYMENT-RESPONSE` carrying `{ rail, network, transaction, payer }`.

The challenge comes first: an unpaid request gets the 402 before the mandate id is looked up. After the payment verifies and before it settles, the server checks that the mandate exists, is not expired and has a run left, so a payment for a missing, expired or exhausted mandate is never settled.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4021` | HTTP port |
| `NETWORK` | `base-sepolia` | `base` for mainnet |
| `SOLANA_NETWORK` | `solana-devnet` | `mainnet-beta` or `solana` for mainnet |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where payments go |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL` | see above | One facilitator per rail |
| `SIGNING_SECRET` | `dev-secret-change-me` | HMAC-SHA256 key for every signed artifact. The default is public: set your own in production. |
| `MAX_RUN_PRICE` | `0.10` | Upper bound for a mandate's `pricePerRun`, in dollars |
| `DATA_DIR` | `data` | Where `mandates.json` is stored |

## FAQ

### What is x402-recurring?

A reference service for standing orders paid over x402. A mandate describes what to run, how many times and at what price. A client-side scheduler calls `POST /execute/:mandateId` on its own timer, pays each call, and keeps the signed run reports.

### How is this different from a subscription?

Nothing is stored and nothing is pulled. There is no card, no allowance and no server-side charge. Each run is an independent x402 payment that your client chooses to make, so stopping a standing order means not paying the next run. The mandate also caps the order at `maxRuns` runs and an expiry date.

### What does a run cost?

The mandate's `pricePerRun`, which is $0.005 unless you set another value between $0.001 and `MAX_RUN_PRICE` (default $0.10). The 402 quotes it in USDC atomic units (`5000` for $0.005). On the default test networks the USDC is test USDC.

### Does the server enforce the schedule?

No. `cadence.everySeconds` is recorded in the mandate and used by the example scheduler (`examples/scheduler.ts`). The server enforces only the run budget (`maxRuns`), the expiry date and the price.

### Who signs the mandate, and how do I verify it?

The server does, with HMAC-SHA256 and `SIGNING_SECRET`. Post any signed mandate or run report to `POST /verify` to check it. Because the key is shared secret rather than a public key, only the operator of the server can verify a signature, and the `payer` field is informational, not a signed authorization from the payer.

### Which chains and wallets does it support?

USDC on Base (`base-sepolia` by default, `base` for mainnet) and on Solana (`solana-devnet` by default, `solana` for mainnet). The client picks a rail from the 402. The example clients in `examples/` pay on the EVM rail with a viem account through `x402-fetch`.

### Does it call any external API?

Only the facilitators, to verify and settle payments, and the Solana facilitator's `/supported` endpoint, asked once and cached, to find the fee-payer account. The tasks themselves run inside the server and need no API keys.

### What happens when a mandate runs out?

After `maxRuns` paid runs the status becomes `exhausted`, and after `expiresAt` it becomes `expired`. A further `POST /execute` is answered with the 402 challenge as usual, but once the payment verifies the server refuses it with `410 MANDATE_EXHAUSTED` or `410 MANDATE_EXPIRED` before settling, so nothing is charged. Check the status first with the free `GET /mandates/:id`.

## For AI agents

- **skill.md**: [skill.md](skill.md): agent-facing endpoints, prices, schemas, error codes.
- **Discovery manifest**: [`/.well-known/x402`](public/.well-known/x402), served live by the app, listing **both networks per resource**, indexable by [x402scan.com](https://x402scan.com), the x402 Bazaar, and [agentic.market](https://agentic.market). List your deployment there so paying agents can find it.
- **MCP**: [examples/mcp-tool.md](examples/mcp-tool.md): wrap these routes as MCP tools for Claude.
- **Raw flow**: [examples/curl.md](examples/curl.md): the 402 → pay → 200 walkthrough by hand.

## Docs

Full docs on GitHub Pages: **https://nirholas.github.io/x402-recurring/**: [tutorial](docs/tutorial.md) · [API reference](docs/api.md) · [for agents](docs/agents.md)

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

nichxbt@gmail.com

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-recurring&type=Date)](https://www.star-history.com/#nirholas/x402-recurring&Date)

<!-- three.ws:growth -->
## Support the project

If x402-recurring saves you time, **[star it on GitHub](https://github.com/nirholas/x402-recurring)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-recurring%3A%20Standing%20orders%20for%20agents%3A%20mandate%20documents%20plus%20a%20client-side%20scheduler%20that%20pays%20per%20run%20and&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-recurring) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-recurring%3A%20Standing%20orders%20for%20agents%3A%20mandate%20documents%20plus%20a%20client-side%20scheduler%20that%20pays%20per%20run%20and%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-recurring) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-recurring) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-recurring&t=x402-recurring%3A%20Standing%20orders%20for%20agents%3A%20mandate%20documents%20plus%20a%20client-side%20scheduler%20that%20pays%20per%20run%20and) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-recurring&title=x402-recurring%3A%20Standing%20orders%20for%20agents%3A%20mandate%20documents%20plus%20a%20client-side%20scheduler%20that%20pays%20per%20run%20and)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-recurring` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-recurring/issues) or [start a discussion](https://github.com/nirholas/x402-recurring/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-recurring)](https://github.com/nirholas/x402-recurring/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
