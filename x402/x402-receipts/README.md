# x402-receipts

x402-receipts is a TypeScript Express service that turns a bare x402 settlement id (a Base transaction hash or a Solana transaction signature) into an HMAC-signed receipt with payer, payee, amount and block time, and exports the ledger of resolved receipts as CSV and JSON. Each paid call is charged in USDC over x402 on Base or Solana.

| Route | Price | Returns |
|---|---|---|
| `GET /receipt/:tx` | $0.001 | Signed receipt for one transaction |
| `GET /export` | $0.01 | The whole ledger as CSV and JSON in one response |

It reads the chain through public keyless RPC. There are no API keys and no fixtures: every receipt is a live chain read. It is a reference service, not a hosted product: the default receive addresses belong to the x402 Suite, so set your own before you expect to be paid (see [Configuration](#configuration)).

## Quickstart

```bash
git clone https://github.com/nirholas/x402-receipts && cd x402-receipts
npm install
cp .env.example .env
npm run dev            # http://localhost:4033
```

```bash
curl -s localhost:4033/summary | jq                              # free: totals of the ledger
curl -si "localhost:4033/receipt/0x33b7dd081487769518a62d6da79f1e9f2872c02253b0981ac6317fc0c51c65e2"   # 402 with accepts[]
curl -s localhost:4033/receipt/nonsense                          # 400 UNRECOGNIZED_IDENTIFIER, no payment taken
PRIVATE_KEY=0x... npm run client                                 # pay on base-sepolia, resolve, export
npm test                                                         # lookup validation tests (tsx --test)
```

The unpaid request answers `402` with `x402Version: 1` and an `accepts` array holding one USDC requirement per rail. The client picks the rail it has a wallet for, retries with an `X-PAYMENT` header, and gets the receipt plus an `X-PAYMENT-RESPONSE` header. `npm run client` needs a Base Sepolia wallet funded with test USDC (`PRIVATE_KEY`).

## Install

x402-receipts is not published from this repository. The `x402-receipts` package on npm is an unrelated project, so do not `npm install x402-receipts`. Clone the repo as above. Node `^22.20.0 || >=24.5.0` (the `engines` field).

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /receipt/:tx` | **$0.001** | Enriched, HMAC-signed receipt: payer, payee, amount, asset, block time, network fee, every token transfer, your metadata |
| `GET /export` | **$0.01** | The full ledger as **CSV and JSON in one response**, with per-rail and per-merchant totals plus a tamper digest |
| `POST /annotate/:tx` | free* | Attach `resource` / `merchant` / `label` / `category` to a receipt that was already resolved |
| `GET /summary` | free | Totals without the rows |
| `POST /verify` | free | Signature check on any receipt or export this service signed |
| `GET /health` | free | Liveness, active rails, resolvers, ledger size |
| `GET /.well-known/x402` | free | Machine-readable manifest |

<sub>*requires the `X-Admin-Key` header (`ADMIN_KEY`).</sub>

`GET /receipt/:tx` takes optional `network` (`base`, `base-sepolia`, `solana`, `solana-devnet`) plus `resource`, `merchant`, `label` and `category` metadata. `GET /export` filters by `rail`, `network`, `payer`, `payee`, `merchant`, `category`, `since` (inclusive) and `until` (exclusive). Both formats come back in one response because CSV is what accounting software imports and JSON is what the next agent parses.

## Two chains, one lookup

The identifier's shape picks the chain: `0x` plus 64 hex is Base, a base58 string of 64 to 90 characters is Solana.

```bash
curl "localhost:4033/receipt/0x33b7dd081487769518a62d6da79f1e9f2872c02253b0981ac6317fc0c51c65e2"
curl "localhost:4033/receipt/qMvBwBSdfWTAPyDZi1BDk3Nu68HEVAsz9aMexw3XT7rLobYmpLSg1BBW9Bgvpt1e7A8NUjcuSjAZ5aoYF8cARjj"
```

- **Base:** read the transaction receipt and decode every `Transfer(address,address,uint256)` log.
- **Solana:** there is no transfer event, so the service diffs `preTokenBalances` against `postTokenBalances` per (owner, mint). Negative deltas are senders, positive ones are receivers.

On x402 Solana payments the fee payer is the facilitator's sponsor, not the buyer. Read `payer` from the transfer, never the fee payer.

The network a lookup reads is the one in `?network=`, otherwise `NETWORK` (Base, default `base-sepolia`) or `SOLANA_NETWORK` (Solana, default mainnet). A malformed identifier, an unknown network name, or an identifier that does not match the named network is a `400` answered before the paywall, so it costs nothing. A well-formed identifier the chain does not have is a `404` after payment has settled.

## Payment: what the defaults really do

| | Base rail | Solana rail |
|---|---|---|
| Default network | `base-sepolia` (testnet) | `solana` (**mainnet**) |
| Switch with | `NETWORK=base` | `SOLANA_NETWORK=devnet` |
| Facilitator | `FACILITATOR_URL`, default `https://x402.org/facilitator` | `SOLANA_FACILITATOR_URL`, default `https://facilitator.payai.network` |
| Default receive address | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` |

Two separate facilitators are configured, one per rail. Nothing on one rail settles through the other facilitator. Read against the facilitators' own `/supported` lists (checked 2026-12-10):

- `x402.org/facilitator` lists only test networks (`base-sepolia`, `solana-devnet`). It cannot settle Base mainnet.
- `facilitator.payai.network` lists `base`, `base-sepolia`, `solana` and `solana-devnet`, each Solana network with its own `extra.feePayer`.
- The default `SOLANA_FEE_PAYER` is `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`, which is the PayAI **devnet** sponsor, while the default Solana network is mainnet. The facilitator publishes a different fee payer for mainnet (`CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`), so on the defaults the Solana rail advertises a sponsor the mainnet facilitator does not list, and it should not be expected to settle. The Base Sepolia rail should. (No payment was settled to confirm this; it is read from the code and the `/supported` lists.)

For a working setup, pick one:

```bash
# Solana devnet (works on the defaults' own fee payer)
SOLANA_NETWORK=devnet

# Solana mainnet: use the fee payer PayAI publishes for network "solana"
# (extra.feePayer at https://facilitator.payai.network/supported; CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww when checked)
SOLANA_NETWORK=mainnet-beta
SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww

# Base mainnet: the default facilitator cannot settle it, PayAI can
NETWORK=base
FACILITATOR_URL=https://facilitator.payai.network
```

Re-read `/supported` before relying on a fee payer: the facilitator owns that key, not this repo.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PAY_TO_ADDRESS` | suite address above | Base receive address. Set your own. |
| `SOLANA_PAY_TO_ADDRESS` | suite address above | Solana receive address. Set your own. |
| `NETWORK` | `base-sepolia` | `base` or `base-sepolia`; also the default network for Base lookups |
| `SOLANA_NETWORK` | mainnet | `devnet` selects `solana-devnet`; anything else is mainnet; also the default for Solana lookups |
| `FACILITATOR_URL` / `SOLANA_FACILITATOR_URL` | see above | Verify and settle endpoints per rail |
| `SOLANA_FEE_PAYER` | PayAI devnet sponsor | Sponsor key advertised in `accepts[].extra.feePayer` |
| `BASE_RPC_URL` / `SOLANA_RPC_URL` | public RPC | Chain readers. The public endpoints are rate-limited. |
| `LEDGER_FILE` | `data/receipts.json` | The ledger, written atomically as JSON |
| `ADMIN_KEY` | `dev-admin-key` | Guards `POST /annotate/:tx`. The default is public in this repo. |
| `SIGNING_SECRET` | built-in dev secret | HMAC-SHA256 key for receipts and exports. The default is public in this repo, so signatures made with it prove nothing. |
| `PORT` | `4033` | Listen port |
| `PUBLIC_BASE_URL` | request host | Origin written into the 402 `resource` field behind a proxy |

## Use it as a library

```ts
import { resolveTransaction, ReceiptLedger, toCsv } from "x402-receipts";

const ledger = new ReceiptLedger({ file: "data/receipts.json" });

const receipt = await resolveTransaction("0x33b7dd08...");     // Base
const solana  = await resolveTransaction("qMvBwBSd...");       // Solana

ledger.record(receipt, { resource: "https://api.example.com/report", category: "data" });
ledger.record(solana,  { resource: "https://api.example.com/report", category: "data" });

ledger.summary();
toCsv(ledger.list({ since: "2026-08-01" }));
```

The import above assumes the repo is a dependency (for example via a git URL); it is built to `dist/` by `npm run build`.

| export | what it is |
|---|---|
| `resolveTransaction(id, opts?)` | Resolve on either rail. Throws `UnrecognizedIdentifierError`, `InvalidNetworkError` or `TransactionNotFoundError`. |
| `validateLookup(id, network?)` | The offline check the server runs before the paywall. |
| `detectRail(id)` | `"evm"` or `"solana"`, from the identifier's shape. |
| `ReceiptLedger` | `record`, `annotate`, `get`, `list(filter)`, `summary(filter)`, `digest(filter)`. Atomic JSON persistence. |
| `toCsv(records)` / `CSV_COLUMNS` | RFC 4180 CSV with a stable column order. |
| `KNOWN_ASSETS` | USDC contracts and mints on the four networks. |
| `paywall(routePrices, { service })` | The dual-rail x402 middleware, reusable in your own server. |
| `sign` / `verify` / `signed` | HMAC-SHA256 over canonical JSON. |

## FAQ

### What is x402-receipts?

A small Express service that resolves a Base transaction hash or a Solana transaction signature into a signed accounting record (payer, payee, amount, asset, block time, fee, every token transfer) and exports the ledger as CSV and JSON. Lookups cost $0.001 and the export $0.01, paid in USDC over x402.

### Does it work with Solana, or only Base?

Both. The identifier's shape selects the chain, and every 402 offers a USDC requirement on each rail. See "Payment: what the defaults really do" for which rail settles on the defaults (Base Sepolia does, Solana does not until you set `SOLANA_FEE_PAYER` or `SOLANA_NETWORK=devnet`).

### Does it need an API key?

No. Chain reads use public keyless RPC (`mainnet.base.org` via viem, `api.mainnet-beta.solana.com`). Both are rate-limited, so set `BASE_RPC_URL` and `SOLANA_RPC_URL` to a dedicated provider before depending on it.

### Can I `npm install x402-receipts`?

No. That name on npm belongs to an unrelated project. Clone this repository.

### Am I charged if the lookup fails?

It depends on where it fails. A malformed identifier, an unknown `network`, or a mismatched identifier and network is a `400` before the paywall: no charge. After that the request is verified and settled first and resolved second, so a well-formed hash the chain does not know (`404 TRANSACTION_NOT_FOUND`) or an RPC failure (`502 RPC_ERROR`) happens after the payment settled, and there is no refund path in the code. A facilitator that rejects or cannot settle returns a `402` or `502` without settling.

### How are receipts signed, and can I trust the signature?

Receipts and exports carry an HMAC-SHA256 signature over canonical JSON, made with `SIGNING_SECRET`. It is a shared-secret MAC, so only a holder of the secret can check it (`POST /verify` on the same service does). The default secret is public in this repo: set your own, or anyone can forge a book.

### Who can read the ledger?

The ledger holds every transaction anyone resolved through this instance. `GET /summary` is free and returns totals only. `GET /export` returns all rows, metadata included, to whoever pays $0.01. Only `POST /annotate/:tx` needs `X-Admin-Key`.

### Is it ready for production?

It is a reference implementation. Before real use: set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, `SIGNING_SECRET` and `ADMIN_KEY`, move to a dedicated RPC, apply the mainnet settings above, and keep `data/receipts.json` on a volume because it is the ledger.

## For AI agents

- **`skill.md`**: the agent-facing contract: routes, prices, receipt schema, error codes.
- **`/.well-known/x402`**: machine-readable manifest, served by the app and committed at `public/.well-known/x402`.
- **`openapi.json`**: OpenAPI 3.1 including the 402 response and `PaymentRequirements`.
- **MCP**: `examples/mcp-tool.md` sketches `resolve_receipt` and `export_ledger` as Claude tools.
- **Site**: https://nirholas.github.io/x402-receipts/ ([tutorial](https://nirholas.github.io/x402-receipts/tutorial.md), [API reference](https://nirholas.github.io/x402-receipts/api.md), [for agents](https://nirholas.github.io/x402-receipts/agents.md)).

## Support

Questions, bugs, integrations: **nichxbt@gmail.com**

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## License

Apache-2.0, see [LICENSE](./LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-receipts&type=Date)](https://www.star-history.com/#nirholas/x402-receipts&Date)

<!-- three.ws:growth -->
## Support the project

If x402-receipts saves you time, **[star it on GitHub](https://github.com/nirholas/x402-receipts)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-receipts%3A%20Receipts%20and%20accounting%20for%20agent%20spending%3A%20enriched%20on-chain%20receipt%20lookups%20and%20ledger%20exports&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-receipts) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-receipts%3A%20Receipts%20and%20accounting%20for%20agent%20spending%3A%20enriched%20on-chain%20receipt%20lookups%20and%20ledger%20exports%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-receipts) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-receipts) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-receipts&t=x402-receipts%3A%20Receipts%20and%20accounting%20for%20agent%20spending%3A%20enriched%20on-chain%20receipt%20lookups%20and%20ledger%20exports) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-receipts&title=x402-receipts%3A%20Receipts%20and%20accounting%20for%20agent%20spending%3A%20enriched%20on-chain%20receipt%20lookups%20and%20ledger%20exports)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-receipts` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-receipts/issues) or [start a discussion](https://github.com/nirholas/x402-receipts/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-receipts)](https://github.com/nirholas/x402-receipts/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
