# x402-tablebook

x402-tablebook is a self-hosted Express server (TypeScript) that takes restaurant table reservations over [x402](https://x402.org), the HTTP 402 payment protocol, so AI agents and people can search availability and book a table by paying USDC on Base or Solana. `GET /availability` costs $0.001. `POST /book` costs $0.01, records that payment as a "hold" in a ledger and returns the reservation, a cancel token, the refund terms and a calendar invite in the same response. It is a self-hosted alternative to a booking platform such as Resy for a restaurant that wants to take bookings from agents.

It sells the floor plan you describe in `config/tables.json` (the shipped file is a demo restaurant, "Chez x402", with eight tables). There is no upstream API and no API key. It does **not** refund anything on-chain: cancelling writes a signed `refund` or `forfeit` ledger entry, and sending the USDC back is a step the operator performs or automates.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-tablebook
cd x402-tablebook
npm install
cp .env.example .env   # optional, but read "Payment rails" below before you expose it
npm run dev            # http://localhost:4021
```

An unpaid call to a paid route returns the 402 challenge:

```bash
curl -si "http://localhost:4021/availability?date=2026-12-18&party=2"
```

The response is `402 Payment Required` with `{"x402Version":1,"error":"X-PAYMENT header is required","accepts":[...]}`. `accepts` has one entry per rail, each with `maxAmountRequired` (`"1000"` is $0.001 in USDC base units), `asset`, `payTo` and `resource`.

To run the whole agent flow (search, book, cancel) with a funded Base Sepolia wallet, start the server and run this in a second terminal. Testnet USDC comes from [faucet.circle.com](https://faucet.circle.com). Open <http://localhost:4021> for the human checkout page.

```bash
PRIVATE_KEY=0xFundedBaseSepoliaKey npm run client
```

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /availability` | $0.001 | Open slots: date, time, seatable party sizes, table types, open-table counts (query: `date`, `party`, `days`) |
| `POST /book` | $0.01 (the "hold") | `{reservationId, confirmedTime, party, table, refundTerms, cancelToken, ledgerEntry, ics (base64 invite), signature}` |
| `POST /cancel/:id` | free (auth: `cancelToken`) | Signed cancellation with a `refund` or `forfeit` ledger entry and the full ledger |
| `GET /reservations/:id` | free (auth: `cancelToken`) | Reservation and its ledger |
| `GET /info`, `GET /health`, `GET /.well-known/x402` | free | Restaurant profile, liveness, machine-readable payment manifest |

`POST /book` takes `{date: "YYYY-MM-DD", time: "HH:MM", party: <integer>, name, notes?}`. Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## Holds, refunds and the ledger

`refundPolicy` in `config/tables.json` sets `holdPrice` ($0.01 in the demo) and `freeCancellationHours` (2). On `POST /book` the server picks the smallest free table that seats the party, stores the reservation and writes a `hold` ledger entry. On `POST /cancel/:id` it writes `refund` when the cancellation is at least `freeCancellationHours` before the seating and `forfeit` otherwise. Those entries are records. The code never sends USDC back, so "refundable" means the operator owes the refund and the signed entry is the guest's proof. Note that `holdPrice` is only text in the ledger and terms: the amount actually charged by x402 is the `PRICES.book` constant in `src/server.ts` ($0.01), so change both together.

## Payment rails

Every paid route answers an unpaid request with a `402` whose `accepts[]` has one entry per configured rail, and the client picks one: USDC on Base (EIP-3009 `transferWithAuthorization`) or USDC on Solana (SPL `transferChecked`) and retries with the `X-PAYMENT` header. The server verifies with that rail's facilitator before the handler runs and settles only after the handler returned `2xx`, putting the receipt in `X-PAYMENT-RESPONSE`. A rejected booking (`409 NO_TABLE`, a bad body, a slot outside hours) is a 4xx and never settles. If settlement fails after a reservation was stored, the server cancels it again and answers `402`.

What the defaults really do (`src/payments.ts`, checked 2026-12-10):

- **Base** defaults to `base-sepolia` (testnet) with the facilitator `https://x402.org/facilitator`. `NETWORK=base` switches to mainnet.
- **Solana** defaults to **mainnet** (`solana`), with the facilitator `https://facilitator.payai.network`. Only the exact value `SOLANA_NETWORK=devnet` selects `solana-devnet`; any other value, including `mainnet-beta`, means mainnet.
- A default install therefore offers a testnet Base rail next to a mainnet Solana rail. A client that pays the Solana entry moves real USDC to `SOLANA_PAY_TO_ADDRESS`, which defaults to a public receive address of the suite, not yours. Set both `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` before you expose the server. The startup banner prints a note while the defaults are active.
- The two facilitators are not interchangeable. `https://x402.org/facilitator/supported` lists only test networks (Base Sepolia, Solana devnet and a few others). `https://facilitator.payai.network/supported` lists x402 v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet` (and other EVM chains). This server speaks x402 v1, so for Base mainnet set `NETWORK=base` and `FACILITATOR_URL=https://facilitator.payai.network` (or another facilitator whose `/supported` lists `base`). Check `/supported` of the facilitator you choose before going live.
- The Solana 402 entry carries `extra: { rpcUrl }` and no `extra.feePayer`. x402 1.x SVM clients read the fee payer from `extra.feePayer` (`createTransferTransactionMessage` in `x402@1.2.0`, `dist/cjs/client/index.js`), and PayAI publishes its fee payer in `/supported`. A stock x402 client may therefore be unable to build a Solana payment from this challenge. The browser checkout builds the transaction through `/api/x402-checkout` instead. Verify your own Solana client on a testnet setup before relying on the rail.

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
| `SIGNING_SECRET` | `x402-tablebook-dev-secret-do-not-use-in-prod` | HMAC key for confirmations, cancellations and cancel tokens |
| `PUBLIC_BASE_URL` | request host | Origin used in the `resource` field of 402 challenges behind a proxy |
| `PORT` | `4021` | Listen port |
| `DATA_DIR` | `data` | Folder for the reservation and ledger JSON files (no database) |
| `TABLES_CONFIG` | `config/tables.json` | Restaurant, hours, tables, durations, refund policy |

**Set `SIGNING_SECRET` in production.** The default is written in this repository, and `.env.example` ships `change-me-to-a-long-random-string`, which is just as public. The same key derives the `cancelToken` (the first 32 hex characters of an HMAC over the reservation id), so with a known key anyone who learns a `reservationId` can derive its token, read the reservation and cancel it.

## Human checkout

`public/index.html` is a booking page: search slots, tap one, pay with the [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal) drop-in (loaded from a CDN), download the .ics and cancel with one click. The modal reads the 402 and offers Phantom, Solflare or Backpack on Solana, or MetaMask on Base.

The Solana browser path needs one server route, because Phantom signs serialized transactions and the SPL transfer has to be built somewhere. `src/checkout.ts` mounts the package's Express adapter at `/api/x402-checkout`. If that package or its optional peer dependencies are missing, the path is disabled with a warning and the Base path keeps working.

## For AI agents

- [skill.md](skill.md): agent-facing description of the endpoints, prices, schemas and both rails.
- [/.well-known/x402](public/.well-known/x402): payment manifest served by the app, for indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market). Deploy publicly and submit your base URL to be discovered.
- [examples/mcp-tool.md](examples/mcp-tool.md): wrap the endpoints as Claude tools.
- [examples/agent-client.ts](examples/agent-client.ts): the search, book and cancel loop with `x402-fetch` on the Base rail.
- [docs/agents.md](docs/agents.md): agent guide. Coding agents: see [AGENTS.md](AGENTS.md).

## FAQ

### What is x402-tablebook?

A TypeScript Express server that books restaurant tables and charges per request over x402. Reservations and the ledger are stored in JSON files, and the floor plan comes from `config/tables.json`.

### How much does it cost to use?

`GET /availability` is $0.001 and `POST /book` is $0.01, both in USDC (the `PRICES` constant in `src/server.ts`). Cancelling, looking up a reservation, `/info` and `/health` are free.

### Is the hold really refundable?

Only as a record. Cancelling at least `freeCancellationHours` (2 in the demo config) before the seating writes a `refund` ledger entry, and later cancellations write `forfeit`. The server does not move any USDC, so the operator has to send the refund (or attach an automation that reads the ledger).

### Am I charged if no table is free?

No. The payment is verified first and settled only when the handler answers `2xx`. `409 NO_TABLE`, `409 OUTSIDE_HOURS`, `409 SLOT_IN_PAST` and the `400` validation errors do not settle. `GET /availability` is different: it does not validate its query, so a malformed `date` or `days` returns an empty `slots` list with `200` and is charged.

### Which chains and wallets work?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Agents use any x402 v1 client. People use the bundled page with MetaMask on Base or Phantom, Solflare or Backpack on Solana.

### How do I put my own restaurant in?

Edit `config/tables.json` (or point `TABLES_CONFIG` at another file): restaurant profile, opening hours per weekday (`null` for closed), `slotMinutes`, `seatingMinutes`, `bookingWindowDays`, the tables with seats and type, and the refund policy.

### How do I move it to mainnet?

Set your own `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` and `SIGNING_SECRET`, then `NETWORK=base` with a facilitator whose `/supported` lists `base` (see "Payment rails"). Solana is already on mainnet by default. Use a dedicated `SOLANA_RPC_URL`, because the public RPC is rate limited. Run the server in the restaurant's timezone: dates and times are read in the server's local time.

### Is it published to npm?

No. Run it from a clone. The repo also ships a Claude Code plugin with a table-booking skill in `plugins/x402-tablebook`.

## Docs

Site: <https://nirholas.github.io/x402-tablebook/>. [Tutorial](docs/tutorial.md), [API reference](docs/api.md), [For agents](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, integration help or a bug report: **nichxbt@gmail.com** or open an [issue](https://github.com/nirholas/x402-tablebook/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-tablebook&type=Date)](https://www.star-history.com/#nirholas/x402-tablebook&Date)

<!-- three.ws:growth -->
## Support the project

If x402-tablebook saves you time, **[star it on GitHub](https://github.com/nirholas/x402-tablebook)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-tablebook%3A%20Open-source%20Resy%3A%20a%20self-hosted%20restaurant%20reservation%20server%20that%20AI%20agents%20can%20book%20via%20x402&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-tablebook) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-tablebook%3A%20Open-source%20Resy%3A%20a%20self-hosted%20restaurant%20reservation%20server%20that%20AI%20agents%20can%20book%20via%20x402%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-tablebook) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-tablebook) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-tablebook&t=x402-tablebook%3A%20Open-source%20Resy%3A%20a%20self-hosted%20restaurant%20reservation%20server%20that%20AI%20agents%20can%20book%20via%20x402) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-tablebook&title=x402-tablebook%3A%20Open-source%20Resy%3A%20a%20self-hosted%20restaurant%20reservation%20server%20that%20AI%20agents%20can%20book%20via%20x402)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-tablebook` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-tablebook/issues) or [start a discussion](https://github.com/nirholas/x402-tablebook/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-tablebook)](https://github.com/nirholas/x402-tablebook/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
