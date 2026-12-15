# x402-rebooker

x402-rebooker is a TypeScript Express service that compares a flight, hotel or campsite booking you already hold against current inventory and returns a signed rebook-or-hold report, paid per scan in USDC over x402 (HTTP 402) on Base or Solana.

It is the "cancel the worse booking, book the better one" move as one paid call: `POST /scan` takes your booking, the cancellation fee and the minimum saving you care about, and returns ranked candidates with tradeoffs, savings net of the fee, ordered rebook steps and a `verdict` of `rebook` or `hold`. It never books or cancels anything.

**Demo status.** Out of the box the service runs on deterministic fixtures: candidate prices are generated from the `pricePaidUsd` you post, not from a market. Set `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` (flights, hotels) or `RIDB_API_KEY` (campsites) to scan a real provider. Every report says which one answered in `source`, `live` and `notes`. Amadeus defaults to its free test sandbox (`AMADEUS_BASE_URL`); point it at `https://api.amadeus.com` for production data.

## Install and run

Needs Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-rebooker && cd x402-rebooker
npm install
cp .env.example .env
npm run dev          # http://localhost:4043
```

The example `.env` points payments at the x402 Suite's public receive addresses, so it runs with no edits. Set `PAY_TO_ADDRESS` (Base) and `SOLANA_PAY_TO_ADDRESS` (Solana) to receive the fees yourself; the server logs a note while the defaults are in use.

Call the paid route. Without an `X-PAYMENT` header you get the `402` challenge:

```bash
curl -i -X POST http://localhost:4043/scan -H 'content-type: application/json' -d '{
  "domain": "flight",
  "current": {
    "origin": "JFK", "destination": "LAX", "departureDate": "2026-09-14",
    "pricePaidUsd": 412, "stops": 1, "carrier": "AA", "bookingRef": "ABC123"
  },
  "cancellationFeeUsd": 75,
  "minSavingsUsd": 25
}'
```

To pay and get the report, run the bundled client with a wallet holding Base Sepolia USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... npm run client
```

## Payment requirements

Every `402` lists both rails at the same price (`x402Version: 1`, scheme `exact`, 60 second timeout). Read from `src/payments.ts`:

| Rail | Network (default) | Asset | Facilitator (default) | Override |
|---|---|---|---|---|
| EVM | `base-sepolia` (testnet) | USDC `0x036C...CF7e` | `https://x402.org/facilitator` | `NETWORK=base`, `FACILITATOR_URL` |
| Solana | `solana` (**mainnet**) | USDC `EPjF...Dt1v` | `https://facilitator.payai.network` | `SOLANA_NETWORK=devnet`, `SOLANA_FACILITATOR_URL` |

`POST /scan` costs $0.01 (10000 atomic USDC). The Solana rail defaults to mainnet while the Base rail defaults to a testnet, and the bundled `.env.example` repeats that (`SOLANA_NETWORK=mainnet-beta`), so set `SOLANA_NETWORK=devnet` for a test-only setup. Solana buyers need no SOL: the facilitator's fee payer sponsors the network fee. A rail whose `payTo` address is missing or malformed is dropped from `accepts` with a startup warning and the other rail keeps working.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /scan` | $0.01 | Signed report: `candidates`, `best`, `savings`, `rebookSteps`, `verdict` |
| `GET /sources` | free | Which inventory providers are live on this deployment |
| `POST /verify` | free | `{valid}` for a `{payload, signature}` pair issued here |
| `GET /healthz` | free | Liveness, active rails, live providers |
| `GET /.well-known/x402`, `GET /skill.md` | free | Discovery manifest and the agent-facing skill file |

Three domains. Required fields inside `current`:

| `domain` | Required | Source when keyed |
|---|---|---|
| `flight` | `origin`, `destination`, `departureDate`, `pricePaidUsd` | Amadeus flight offers |
| `hotel` | `cityCode`, `checkIn`, `checkOut`, `pricePaidUsd` | Amadeus hotel offers |
| `campsite` | `pricePaidUsd` and one of `stateCode` or `query` | RIDB facilities |

Optional top-level fields: `cancellationFeeUsd` (default 0), `minSavingsUsd` (default 1), `maxCandidates` (default 5, max 20). Full reference: [skill.md](skill.md) and [docs/api.md](https://nirholas.github.io/x402-rebooker/api.md).

The 200 body is `{ report, payment }`. `report` is `{ payload, signature, algorithm, canonicalization }`, and the fields below live in `report.payload`:

```json
{
  "savings": { "grossUsd": 145.31, "cancellationFeeUsd": 75, "netUsd": 70.31, "pct": 17.1 },
  "verdict": "rebook",
  "reason": "Best option nets $70.31 after a $75 cancellation fee, clearing your $25 threshold.",
  "best": {
    "label": "B6 621 · nonstop · departs 2026-09-14T15:00",
    "improvements": ["$145.31 cheaper than what you paid", "1 fewer stop(s)"],
    "tradeoffs": ["different carrier (B6 vs AA): loyalty status may not carry"]
  }
}
```

`payment` is the settlement receipt (`rail`, `network`, `facilitator`, `transaction`, `payer`), also sent base64-encoded in `X-PAYMENT-RESPONSE`. `rebookSteps` always lists "book the replacement first" before "cancel the old booking".

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4043` | Listen port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | Suite public addresses | Where fees are paid |
| `NETWORK`, `FACILITATOR_URL` | `base-sepolia`, x402.org | EVM rail |
| `SOLANA_NETWORK`, `SOLANA_FACILITATOR_URL`, `SOLANA_FEE_PAYER` | `solana`, PayAI, facilitator sponsor | Solana rail |
| `PUBLIC_BASE_URL` | request host | Base of the `resource` URL in the 402 |
| `SIGNING_SECRET` | built-in dev secret | HMAC key for reports |
| `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET`, `AMADEUS_BASE_URL` | unset, test sandbox | Flights and hotels |
| `RIDB_API_KEY`, `RIDB_BASE_URL` | unset, recreation.gov | Campsites |

## FAQ

### What is x402-rebooker?

An Express service with one paid route, `POST /scan`. You post a booking you hold (flight, hotel or campsite) and get back a signed report that ranks alternatives, subtracts your cancellation fee, and says `rebook` or `hold`. It is priced per call through x402, so an agent can pay without an account or API key.

### How much does a scan cost and what do I pay with?

$0.01 in USDC. The client chooses Base (default network `base-sepolia`, switch with `NETWORK=base`) or Solana (default network `solana` mainnet, switch with `SOLANA_NETWORK=devnet`). Facilitators default to x402.org for Base and PayAI for Solana.

### Is the inventory real?

Only when you configure a provider. Without keys the candidates are fixtures derived from the price you posted, labelled `source: "fixture"`, `live: false`. With keys, flights and hotels come from Amadeus (its test sandbox unless you set `AMADEUS_BASE_URL`) and campsites from RIDB. RIDB lists facilities and published fees, not nightly availability, so campsite candidates without a published fee have `priceUsd: null` and are ranked on non-price factors. If a live lookup fails after you have paid, the scan falls back to fixtures with a note instead of returning an error.

### What does "signed" mean here?

The report is canonical JSON signed with HMAC-SHA256 using `SIGNING_SECRET`. Only a holder of that secret can verify it, which `POST /verify` does for free. If `SIGNING_SECRET` is unset the server uses a built-in dev secret that is public in the source, so anyone could forge a "valid" report. It logs a warning at startup. Set the secret in any deployment you care about.

### What happens if my request body is invalid?

Validation currently runs after the payment settles (the paywall middleware settles before the route handler runs), so a malformed body is charged and then answered with `400`. Check your fields against the table above before paying. This is a known defect (`src/server.ts` line 35, `src/payments.ts` line 324).

### Does it book or cancel anything for me?

No. It reads inventory and writes a report. It has no booking or cancellation integration, and the report only tells you the order to do it in.

### How do I test it?

There is no test suite. `npm run build` type-checks with `tsc`, `npm run dev` runs the server with tsx, and `npm run client` runs a full paid flow against a local server from a Base Sepolia wallet.

### Where are the agent files?

[skill.md](skill.md) for endpoints and schemas, `GET /.well-known/x402` on a running server for the manifest, [examples/mcp-tool.md](examples/mcp-tool.md) for a Claude tool that pays per call, and a Claude Code plugin under [plugins/x402-rebooker](plugins/x402-rebooker). Docs site: [nirholas.github.io/x402-rebooker](https://nirholas.github.io/x402-rebooker/) ([tutorial](https://nirholas.github.io/x402-rebooker/tutorial.md), [API](https://nirholas.github.io/x402-rebooker/api.md), [agents](https://nirholas.github.io/x402-rebooker/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-rebooker&type=Date)](https://www.star-history.com/#nirholas/x402-rebooker&Date)

<!-- three.ws:growth -->
## Support the project

If x402-rebooker saves you time, **[star it on GitHub](https://github.com/nirholas/x402-rebooker)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-rebooker%3A%20The%20cancel-worse-book-better%20move%2C%20automated%3A%20scans%20real%20inventory%20(Amadeus%2FRIDB)%20against%20your&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rebooker) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-rebooker%3A%20The%20cancel-worse-book-better%20move%2C%20automated%3A%20scans%20real%20inventory%20(Amadeus%2FRIDB)%20against%20your%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rebooker) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rebooker) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rebooker&t=x402-rebooker%3A%20The%20cancel-worse-book-better%20move%2C%20automated%3A%20scans%20real%20inventory%20(Amadeus%2FRIDB)%20against%20your) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-rebooker&title=x402-rebooker%3A%20The%20cancel-worse-book-better%20move%2C%20automated%3A%20scans%20real%20inventory%20(Amadeus%2FRIDB)%20against%20your)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-rebooker` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-rebooker/issues) or [start a discussion](https://github.com/nirholas/x402-rebooker/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-rebooker)](https://github.com/nirholas/x402-rebooker/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
