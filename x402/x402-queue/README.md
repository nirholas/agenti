# x402-queue

x402-queue is a self-hosted Express server (TypeScript) that runs live waitlists for walk-in lists, counters and service desks, where joining costs $0.01 in USDC over [x402](https://x402.org), the HTTP 402 payment protocol, on Base or Solana. Seeing the wait is free. `POST /join` returns, in the same response, a signed position token, your position and ETA, and a signed refund claim. Checking your position afterwards is free.

It runs queues you describe in `config/queues.json` (the shipped file is a demo venue with three queues). **It never sends a refund.** The $0.01 is an ordinary x402 payment that settles when the join succeeds, not an escrowed hold. The "refund claim" is a signed record of what the venue owes you under its policy, and `POST /claim/:token` only flips a flag and returns another signed record. Moving the USDC back on-chain is a step the operator has to add.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-queue
cd x402-queue
npm install
cp .env.example .env   # optional, but read "Payment rails" below before you expose it
npm run dev            # http://localhost:4025
```

Watching the lines is free, and an unpaid join returns the 402 challenge:

```bash
curl -s http://localhost:4025/queues | head -c 500
curl -si -X POST http://localhost:4025/join \
  -H 'content-type: application/json' \
  -d '{"queue":"dining-room","name":"Ada","party":2}'
```

The second call answers `402 Payment Required` with `{"x402Version":1,"error":"X-PAYMENT header is required","accepts":[...]}`. `accepts` has one entry per rail with `maxAmountRequired` (`"10000"` is $0.01 in USDC base units), `asset`, `payTo` and `resource`.

To run the whole agent flow (watch, join, poll, served) with a funded Base Sepolia wallet, start the server and run this in another terminal. Testnet USDC comes from [faucet.circle.com](https://faucet.circle.com). Open <http://localhost:4025> for the human checkout page.

```bash
PRIVATE_KEY=0xFundedBaseSepoliaKey npm run client
```

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /queues` | free | Every queue with its live length, estimated wait, capacity, and whether it accepts joins |
| `GET /queues/:id` | free | Live board for one queue: everyone in order, anonymised to an initial |
| `POST /join` | $0.01 | `{ticketId, token, position, ahead, eta, graceMinutes, refundClaim, positionUrl, signature}` |
| `GET /position/:token` | free | Live position, ETA, serve status, refund status. Pollable |
| `POST /claim/:token` | free | Signed refund record, idempotent, authenticated by the token itself |
| `POST /leave/:token` | free | Give up your place and mark the hold as owed back |
| `POST /call-next/:queueId`, `/serve/:ticketId`, `/no-show/:ticketId` | free, **unauthenticated** | Operator routes for the front of house |
| `GET /info`, `GET /health`, `GET /.well-known/x402` | free | Venue profile, liveness, machine-readable payment manifest |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## How the hold resolves

| Outcome | Hold, as recorded by the server |
|---|---|
| Served (`/serve`) | owed back |
| You left (`/leave`) | owed back |
| Not served within `refundIfNotServedMinutes` (30 by default) after the quoted ETA | owed back, once you call `/claim/:token` after `claimableAfter` |
| Called, and the operator marks you a no-show after `graceMinutes` | forfeited |

"Owed back" means `refunded: true` in a signed record and nothing more. No transaction is created by this server. `POST /no-show/:ticketId` answers `409 GRACE_PERIOD` until the grace window since the call has passed.

ETA is `floor(ahead / parallelServers) * avgServeMinutes`, echoed in the artifact as `eta.basis`. Tune both per queue in the config.

## Payment rails

Every paid route answers an unpaid request with a `402` whose `accepts[]` has one entry per configured rail, and the client picks one: USDC on Base (EIP-3009 `transferWithAuthorization`) or USDC on Solana (SPL `transferChecked`), retrying with the `X-PAYMENT` header. The server verifies with that rail's facilitator before the handler runs and settles only after the handler returned `2xx`, putting the receipt in `X-PAYMENT-RESPONSE`. A rejected join (`409 QUEUE_FULL`, `409 QUEUE_CLOSED`, missing `name`, unknown queue) is a 4xx and never settles. If settlement fails after the ticket was stored, the ticket is removed and the response is `402`.

What the defaults really do (`src/payments.ts`, checked 2026-12-10):

- **Base** defaults to `base-sepolia` (testnet) with the facilitator `https://x402.org/facilitator`. `NETWORK=base` switches to mainnet.
- **Solana** defaults to **mainnet** (`solana`), with the facilitator `https://facilitator.payai.network`. Only the exact value `SOLANA_NETWORK=devnet` selects `solana-devnet`; any other value, including `mainnet-beta`, means mainnet.
- A default install therefore offers a testnet Base rail next to a mainnet Solana rail. A client that pays the Solana entry moves real USDC to `SOLANA_PAY_TO_ADDRESS`, which defaults to a public receive address of the suite, not yours. Set both `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` before you expose the server. The startup banner prints a note while the defaults are active.
- The two facilitators are not interchangeable. `https://x402.org/facilitator/supported` lists only test networks (Base Sepolia, Solana devnet and a few others). `https://facilitator.payai.network/supported` lists x402 v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet` (and other EVM chains). This server speaks x402 v1, so for Base mainnet set `NETWORK=base` and `FACILITATOR_URL=https://facilitator.payai.network` (or another facilitator whose `/supported` lists `base`). Check `/supported` of the facilitator you choose before going live.
- The Solana 402 entry carries `extra: { rpcUrl }` and no `extra.feePayer`. x402 1.x SVM clients read the fee payer from `extra.feePayer` (see `dist/cjs/client/index.js` in `x402@1.2.0`, `createTransferTransactionMessage`), and PayAI publishes its fee payer in `/supported`. A stock x402 client may therefore be unable to build a Solana payment from this challenge. The browser checkout builds the transaction through `/api/x402-checkout` instead. Verify your own Solana client on a testnet setup before relying on the rail.

## Configuration

Copy `.env.example` to `.env`. Everything is optional.

| Variable | Default | Meaning |
|---|---|---|
| `PAY_TO_ADDRESS` | suite public Base address | USDC receive address on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite public Solana address | USDC receive address on Solana |
| `NETWORK` | `base-sepolia` | `base-sepolia` or `base` |
| `SOLANA_NETWORK` | mainnet (`solana`) | `devnet` selects `solana-devnet` |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Facilitator for the Base rail |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Facilitator for the Solana rail |
| `SOLANA_RPC_URL` | public mainnet or devnet RPC | Advertised to Solana clients and used by the browser checkout |
| `SOLANA_DEVNET_RPC_URL` | none | Devnet RPC for the browser checkout |
| `SIGNING_SECRET` | `x402-queue-dev-secret-do-not-use-in-prod` | HMAC key for position tokens, claims and artifacts |
| `PUBLIC_BASE_URL` | request host | Origin for `resource` in challenges and `positionUrl` in tickets |
| `PORT` | `4025` | Listen port |
| `DATA_DIR` | `data` | Folder for `tickets.json` (file store, no database) |
| `QUEUES_CONFIG` | `config/queues.json` | Venue, queues (`avgServeMinutes`, `parallelServers`, `maxLength`, `graceMinutes`, `open`) and `holdPolicy` |

**Set `SIGNING_SECRET` in production.** The default is written in this repository, and `.env.example` ships `change-me-to-a-long-random-string`, which is just as public. With a known key anyone can mint a valid position token for any `ticketId` (a ticket id is returned by the unauthenticated `/call-next` route) and then claim or leave on that ticket.

**The operator routes have no authentication.** `/call-next`, `/serve` and `/no-show` are open to anyone who can reach the server, and `/serve` marks the hold as owed back. Put them behind your own staff auth or a private network before going live.

**The price is configured twice.** The x402 charge comes from `PRICES.join` in `src/server.ts` (`$0.01`), while the amount printed in tokens and claims comes from `holdPolicy.joinPrice` in `config/queues.json`. Change both together or the records will name an amount the payer did not pay.

## Human checkout

`public/index.html` is a live-board checkout: watch the waits for free, pick a queue, join with the [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) drop-in (loaded from a CDN), and your position is polled every 15 seconds with buttons to claim the refund record or leave. The modal reads the 402 and offers Phantom, Solflare or Backpack on Solana, or MetaMask on Base.

The Solana browser path needs one server route, because Phantom signs serialized transactions and the SPL transfer has to be built somewhere. `src/checkout.ts` mounts the package's Express adapter at `/api/x402-checkout`. If that package or its optional peer dependencies are missing, the path is disabled with a warning and the Base path keeps working.

## For AI agents

- [skill.md](skill.md): agent-facing description of the endpoints, prices, schemas and both rails.
- [/.well-known/x402](public/.well-known/x402): payment manifest served by the app, for indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market). Deploy publicly and submit your base URL to be discovered.
- [examples/mcp-tool.md](examples/mcp-tool.md): wrap the endpoints as Claude tools, including a free polling loop.
- [examples/agent-client.ts](examples/agent-client.ts): the watch, join, poll loop with `x402-fetch` on the Base rail, including a forged-token rejection.
- [docs/agents.md](docs/agents.md): agent guide. Coding agents: see [AGENTS.md](AGENTS.md).

## FAQ

### What is x402-queue?

A TypeScript Express server that keeps live waitlists in a JSON file and charges $0.01 per join over x402. A join returns a signed position token and a signed refund claim. Position checks, claims and leaving are free.

### Is the $0.01 really refunded automatically?

No. The payment settles to `PAY_TO_ADDRESS` or `SOLANA_PAY_TO_ADDRESS` when the join succeeds. The server then records whether the money is owed back (served, left, or not served within `refundIfNotServedMinutes` of the quoted ETA) and signs that record, but it does not send USDC. The wording "auto-refund" in the demo config and in some response strings describes the policy, not a transfer. Refunding is an operator action or an automation you attach.

### Which chains and wallets work?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Agents use any x402 v1 client. People use the bundled checkout page with MetaMask on Base or Phantom, Solflare or Backpack on Solana.

### Am I charged if the queue is full?

No. The payment is verified first and settled only when the handler answers `2xx`. A full queue (`409 QUEUE_FULL`), a closed queue, an unknown queue or a missing `name` are 4xx responses and do not settle.

### How is my position computed?

`ahead` is the number of waiting tickets in that queue, position is `ahead + 1`, and the wait is `floor(ahead / parallelServers) * avgServeMinutes`. `GET /position/:token` recomputes it live from the same rule.

### How do I define my own queues?

Edit `config/queues.json` (or set `QUEUES_CONFIG`): venue profile, each queue's `id`, `name`, `avgServeMinutes`, `parallelServers`, `maxLength`, `graceMinutes`, `open`, and the `holdPolicy`. The file is read at startup and the server exits if it is missing.

### Is it published to npm?

No. Run it from a clone. The repo also ships a Claude Code plugin with a join-queue skill in `plugins/x402-queue`.

## Docs

Site: <https://nirholas.github.io/x402-queue/>. [Tutorial](docs/tutorial.md), [API reference](docs/api.md), [For agents](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, integration help or a bug report: **nichxbt@gmail.com** or open an [issue](https://github.com/nirholas/x402-queue/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-queue&type=Date)](https://www.star-history.com/#nirholas/x402-queue&Date)

<!-- three.ws:growth -->
## Support the project

If x402-queue saves you time, **[star it on GitHub](https://github.com/nirholas/x402-queue)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-queue%3A%20Live%20waitlist%20server%3A%20pay%20to%20join%20a%20queue%2C%20receive%20a%20signed%20position%20token%2C%20auto-refund%20if%20never&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-queue) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-queue%3A%20Live%20waitlist%20server%3A%20pay%20to%20join%20a%20queue%2C%20receive%20a%20signed%20position%20token%2C%20auto-refund%20if%20never%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-queue) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-queue) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-queue&t=x402-queue%3A%20Live%20waitlist%20server%3A%20pay%20to%20join%20a%20queue%2C%20receive%20a%20signed%20position%20token%2C%20auto-refund%20if%20never) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-queue&title=x402-queue%3A%20Live%20waitlist%20server%3A%20pay%20to%20join%20a%20queue%2C%20receive%20a%20signed%20position%20token%2C%20auto-refund%20if%20never)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-queue` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-queue/issues) or [start a discussion](https://github.com/nirholas/x402-queue/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-queue)](https://github.com/nirholas/x402-queue/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
