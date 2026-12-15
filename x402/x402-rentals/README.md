# x402-rentals

x402-rentals is a self-hosted Express server (TypeScript) that sells time-slot rentals for courts, rooms and equipment over [x402](https://x402.org), the HTTP 402 payment protocol, so AI agents and people can quote and reserve a block by paying USDC on Base or Solana. Browsing the calendar is free. `GET /quote` costs $0.001 and returns a signed, time-limited price for an exact window. `POST /reserve` costs $0.02 and returns the gate, door or locker code, the window, the price breakdown, the terms and a calendar invite in the same HTTP response.

It sells inventory you describe in `config/inventory.json` (the shipped file is a demo venue: two tennis courts, a rehearsal studio, a meeting room, an espresso cart and a PA rig). It does not talk to any lock hardware: the server generates and revokes the access codes and remembers who holds which, and wiring those codes into a real lock is yours to build.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-rentals
cd x402-rentals
npm install
cp .env.example .env   # optional, but read "Payment rails" below before you expose it
npm run dev            # http://localhost:4024
```

Browsing is free, and an unpaid call to a paid route returns the 402 challenge:

```bash
curl -s "http://localhost:4024/inventory?item=court-1&days=1" | head -c 400
curl -si "http://localhost:4024/quote?item=court-1&date=2026-12-20&start=18:00&blocks=2"
```

The second call answers `402 Payment Required` with `{"x402Version":1,"error":"X-PAYMENT header is required","accepts":[...]}`. `accepts` holds one entry per rail, each with `maxAmountRequired` (`"1000"` is $0.001 in USDC base units), `asset`, `payTo` and `resource`.

To run the whole agent flow (browse, quote, reserve, cancel) with a funded Base Sepolia wallet, start the server and run this in another terminal. Testnet USDC comes from [faucet.circle.com](https://faucet.circle.com). Open <http://localhost:4024> for the human checkout page.

```bash
PRIVATE_KEY=0xFundedBaseSepoliaKey npm run client
```

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /inventory` | free | Rentable items and calendars: rates, peak hours, min and max blocks, access type, terms, busy windows, free block starts |
| `GET /quote` | $0.001 | Signed, time-limited price: per-block `lines` with peak flags, `total` and `totalAtomicUSDC`, `available`, `terms`, `expiresAt`, HMAC `signature` |
| `POST /reserve` | $0.02 | `{rentalId, accessCode, accessNote, window, pricing, terms, cancelToken, quoteId, ics (base64 invite), signature}` |
| `POST /cancel/:id` | free (auth: `cancelToken`) | Signed cancellation: block released, access code revoked |
| `GET /rentals/:id` | free (auth: `cancelToken`) | The rental, including its access code |
| `GET /info`, `GET /health`, `GET /.well-known/x402` | free | Venue profile, liveness, machine-readable payment manifest |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## The block model

Time is sold in fixed blocks (30 minutes by default, `blockMinutes` in the config). Each item declares `minBlocks` and `maxBlocks`, a `ratePerBlock`, and optionally a higher `peakRatePerBlock` inside `peakHours`. A window must start on the block grid and sit inside the venue's opening hours for that day, and the quote lists which blocks priced at which rate:

```json
"lines": [
  { "block": "18:00-18:30", "rate": "$0.03", "peak": true },
  { "block": "18:30-19:00", "rate": "$0.03", "peak": true }
],
"total": "$0.06"
```

## Signed quotes

The quote's `signature` is HMAC-SHA256 over its canonical JSON. Echo the whole quote back into `POST /reserve` and the server re-verifies it and re-prices the window:

- altered `total` or any other signed field: `403 BAD_QUOTE_SIGNATURE`
- the window now prices differently: `409 PRICE_CHANGED`
- past `expiresAt`: `409 QUOTE_EXPIRED`

Reserving without a quote is allowed: the server prices the window at request time.

## Payment rails

Every paid route answers an unpaid request with a `402` whose `accepts[]` has one entry per configured rail, and the client picks one: USDC on Base (EIP-3009 `transferWithAuthorization`) or USDC on Solana (SPL `transferChecked`). The client retries with the `X-PAYMENT` header. The server verifies with that rail's facilitator before running the handler, and settles only after the handler returned `2xx`, putting the receipt in `X-PAYMENT-RESPONSE`. A failed reservation (`409 WINDOW_TAKEN`, a bad body, a closed day) is a 4xx and never settles, so the payer is not charged. If settlement fails after a reservation was stored, the reservation is rolled back and the response is `402`.

What the defaults really do (`src/payments.ts`, checked 2026-12-10):

- **Base** defaults to `base-sepolia` (testnet) with the facilitator `https://x402.org/facilitator`. `NETWORK=base` switches to mainnet.
- **Solana** defaults to **mainnet** (`solana`), with the facilitator `https://facilitator.payai.network`. Only the exact value `SOLANA_NETWORK=devnet` selects `solana-devnet`; any other value, including `mainnet-beta`, means mainnet.
- A default install therefore offers a testnet Base rail next to a mainnet Solana rail. A client that pays the Solana entry moves real USDC to `SOLANA_PAY_TO_ADDRESS`, which defaults to a public receive address of the suite, not yours. Set both `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` before you expose the server. The startup banner prints a note while the defaults are active.
- The two facilitators are not interchangeable. `https://x402.org/facilitator/supported` lists only test networks (Base Sepolia, Solana devnet and a few others). `https://facilitator.payai.network/supported` lists x402 v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet` (and other EVM chains). This server speaks x402 v1 and sends the payment to the facilitator for its rail, so for Base mainnet set `NETWORK=base` and `FACILITATOR_URL=https://facilitator.payai.network` (or another facilitator whose `/supported` lists `base`). Check `/supported` of the facilitator you choose before going live.
- The Solana 402 entry carries `extra: { rpcUrl }` and no `extra.feePayer`. x402 1.x SVM clients read the fee payer from `extra.feePayer` (see `dist/cjs/client/index.js` in `x402@1.2.0`, `createTransferTransactionMessage`), and PayAI publishes its fee payer in `/supported`. A stock x402 client may therefore be unable to build a Solana payment from this challenge. The browser checkout builds the transaction through `/api/x402-checkout` instead. Verify your own Solana client against a testnet setup before relying on the rail.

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
| `SIGNING_SECRET` | `x402-rentals-dev-secret-do-not-use-in-prod` | HMAC key for quotes, artifacts and cancel tokens |
| `PUBLIC_BASE_URL` | request host | Origin used in the `resource` field of 402 challenges behind a proxy |
| `PORT` | `4024` | Listen port |
| `DATA_DIR` | `data` | Folder for `rentals.json` (file store, no database) |
| `INVENTORY_CONFIG` | `config/inventory.json` | Venue, hours, items, rates, policy |

**Set `SIGNING_SECRET` in production.** The default is written in this repository, and `.env.example` ships `change-me-to-a-long-random-string`, which is just as public. The same key signs the quotes and the `cancelToken` (the first 32 hex characters of an HMAC over the rental id), so with a known key anyone who learns a `rentalId` can derive its token, read the access code through `GET /rentals/:id` and cancel it.

Reservations persist to `data/rentals.json`. Two prices appear in every artifact: the x402 charge on `POST /reserve` is a flat $0.02 booking fee, and the `total` in the quote is what the venue bills for the time itself. The server never collects that `total`.

## Human checkout

`public/index.html` is a booking-grid checkout: pick an item, date and length, tap a free block, buy the signed quote, reserve with the [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) drop-in (loaded from a CDN) and the gate code appears on screen. The modal reads the 402 and offers Phantom, Solflare or Backpack on Solana, or MetaMask on Base.

The Solana browser path needs one server route, because Phantom signs serialized transactions and the SPL transfer has to be built somewhere. `src/checkout.ts` mounts the package's Express adapter at `/api/x402-checkout`. If that package or its optional peer dependencies are missing, the path is disabled with a warning and the Base path keeps working.

## For AI agents

- [skill.md](skill.md): agent-facing description of the endpoints, prices, schemas and both rails.
- [/.well-known/x402](public/.well-known/x402): payment manifest served by the app, for indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market). Deploy publicly and submit your base URL to be discovered.
- [examples/mcp-tool.md](examples/mcp-tool.md): wrap the endpoints as Claude tools.
- [examples/agent-client.ts](examples/agent-client.ts): the browse, quote, reserve and cancel loop with `x402-fetch` on the Base rail, including a tampered-quote rejection.
- [docs/agents.md](docs/agents.md): agent guide. Coding agents: see [AGENTS.md](AGENTS.md).

## FAQ

### What is x402-rentals?

A TypeScript Express server that rents time blocks of courts, rooms and equipment and charges per request over x402. It stores reservations in a JSON file and returns an access code, not a lock integration.

### How much does it cost to use?

Browsing `/inventory`, cancelling and looking up a rental are free. `GET /quote` is $0.001 and `POST /reserve` is $0.02, both in USDC (the prices are the `PRICES` constant in `src/server.ts`). The rental `total` in the quote is separate and is not collected by x402.

### Which chains and wallets work?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Agents use any x402 v1 client. People use the bundled checkout page with MetaMask on Base or Phantom, Solflare or Backpack on Solana.

### Am I charged if the slot is taken?

No. The payment is verified first and settled only when the handler answers `2xx`. A taken window (`409 WINDOW_TAKEN`), an expired quote, a missing `name` or a closed day are 4xx responses and do not settle. A quote for a window that is already booked is a `200` with `available: false`, so that quote is charged.

### Does cancelling refund the x402 fee?

The server does not send refunds. `POST /cancel/:id` releases the block, revokes the code and returns `refundable: true` when the cancellation is at least `freeCancellationHours` (1 by default) before the start. That flag is information for the venue operator, and moving money back is a step you would add.

### How do I put my own venue in?

Edit `config/inventory.json` (or point `INVENTORY_CONFIG` at another file): venue profile, opening hours per weekday, `blockMinutes`, `bookingWindowDays`, `quoteValidMinutes`, the items with rates, peak hours, block limits, access type and terms, and the policy text. The server refuses to start if the file is missing or has no items.

### How do I move it to mainnet?

Set your own `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` and `SIGNING_SECRET`, then `NETWORK=base` with a facilitator whose `/supported` lists `base` (see "Payment rails"). Solana is already on mainnet by default. Use a dedicated `SOLANA_RPC_URL`, because the public RPC is rate limited. Run the server in the venue's timezone: dates and times are interpreted in the server's local time.

### Is it published to npm?

No. Run it from a clone. The repo also ships a Claude Code plugin with a skill for its routes in `plugins/x402-rentals`.

## Docs

Site: <https://nirholas.github.io/x402-rentals/>. [Tutorial](docs/tutorial.md), [API reference](docs/api.md), [For agents](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, integration help or a bug report: **nichxbt@gmail.com** or open an [issue](https://github.com/nirholas/x402-rentals/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-rentals&type=Date)](https://www.star-history.com/#nirholas/x402-rentals&Date)

<!-- three.ws:growth -->
## Support the project

If x402-rentals saves you time, **[star it on GitHub](https://github.com/nirholas/x402-rentals)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-rentals%3A%20Time-slot%20rental%20server%20for%20courts%2C%20rooms%2C%20and%20equipment%3A%20reserve%20and%20pay%20per%20block%20with%20x402&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rentals) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-rentals%3A%20Time-slot%20rental%20server%20for%20courts%2C%20rooms%2C%20and%20equipment%3A%20reserve%20and%20pay%20per%20block%20with%20x402%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rentals) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rentals) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rentals&t=x402-rentals%3A%20Time-slot%20rental%20server%20for%20courts%2C%20rooms%2C%20and%20equipment%3A%20reserve%20and%20pay%20per%20block%20with%20x402) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rentals&title=x402-rentals%3A%20Time-slot%20rental%20server%20for%20courts%2C%20rooms%2C%20and%20equipment%3A%20reserve%20and%20pay%20per%20block%20with%20x402)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-rentals` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-rentals/issues) or [start a discussion](https://github.com/nirholas/x402-rentals/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-rentals)](https://github.com/nirholas/x402-rentals/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
