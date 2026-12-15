# x402-price-watch

x402-price-watch is a TypeScript Express service that sells price checks for crypto tokens (live from CoinGecko) and flights (live from Amadeus, or labeled fixtures) over x402: one `GET /check` costs $0.002 in USDC on Base or Solana and returns a signed snapshot, the change since the cursor you sent, a trend read and a new cursor.

> **Pay in USDC on Base or Solana, your client picks the rail.** Every 402 challenge lists both.

There is no watch to create and no subscription to cancel. The server keeps no state: the response carries an HMAC-signed cursor holding the prices you just saw, and sending it back on the next call is what produces the delta.

## What is live and what is not

| Market | Provider | Status |
|---|---|---|
| `crypto` | [CoinGecko](https://www.coingecko.com/en/api) `/simple/price` | Always live. Keyless; `COINGECKO_API_KEY` only raises rate limits. If CoinGecko fails the call returns 500 `check_failed`. |
| `flight` | [Amadeus Self-Service](https://developers.amadeus.com) flight offers | Live only when `AMADEUS_CLIENT_ID` and `AMADEUS_CLIENT_SECRET` are set (defaults to the Amadeus test host). Otherwise, or when the live call fails, you get deterministic fixture fares that drift in ten-minute buckets, marked `source: "fixture"`, `live: false` and explained in `notes`. |

Fixture flight prices are not quotes. Check `live` before acting on one, or call the free `GET /sources` first to see whether a deployment has Amadeus credentials.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-price-watch && cd x402-price-watch
npm install
cp .env.example .env        # pre-filled, runs with no edits
npm run dev                 # http://localhost:4044
```

Requires Node `^22.20.0 || >=24.5.0`. To run the paid flow end to end, use a wallet holding [Base Sepolia USDC](https://faucet.circle.com):

```bash
PRIVATE_KEY=0x... npm run client
```

`examples/agent-client.ts` checks `/sources` and `/watch-key`, makes a first paid poll, polls again with the cursor, makes a flight check, then verifies a signature with `POST /verify`.

By default the receive addresses in `.env.example` are the x402 Suite's public addresses. Set `PAY_TO_ADDRESS` (Base) and `SOLANA_PAY_TO_ADDRESS` (Solana) to be paid yourself; the server logs a note while the defaults are in use.

## API

| Route | Price | Returns |
|---|---|---|
| `GET /check` | $0.002 | Signed snapshot, delta against your cursor, trend, fresh cursor |
| `GET /watch-key` | free | The normalized watch key and id your parameters map to (same validation as `/check`) |
| `GET /sources` | free | Which providers are live on this deployment |
| `POST /verify` | free | `{ "payload": ..., "signature": "..." }` returns `{ "valid": true or false }` |
| `GET /healthz` | free | Liveness, the active rails and which providers are live |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |
| `GET /skill.md` | free | Agent-facing skill file |

`GET /check` parameters:

| Parameter | Applies to | Notes |
|---|---|---|
| `market` | both | `crypto` or `flight` (required) |
| `ids` | crypto | Comma-separated CoinGecko ids, lowercased and deduplicated, at most 25 |
| `vs` | crypto | Quote currency, default `usd` |
| `origin`, `destination` | flight | 3-letter IATA codes |
| `departureDate` | flight | `YYYY-MM-DD` |
| `returnDate` | flight | Optional, `YYYY-MM-DD` |
| `adults`, `cabin` | flight | Optional, default 1 adult |
| `cursor` | both | Optional, the `cursor` from your previous response for the same watch |

```bash
# First poll, no cursor
curl "http://localhost:4044/check?market=crypto&ids=bitcoin,ethereum"

# Next poll: pass the cursor you got back
curl "http://localhost:4044/check?market=crypto&ids=bitcoin,ethereum&cursor=eyJ2Ijox..."

# Flights
curl "http://localhost:4044/check?market=flight&origin=JFK&destination=LAX&departureDate=2026-09-14"
```

Without an `X-PAYMENT` header these return `402` with the payment requirements. Use `x402-fetch` (Base) or a Solana x402 client to pay and retry.

The 200 body is `{ "check": { "payload", "signature", "algorithm": "HMAC-SHA256", "canonicalization": "sorted-json" }, "payment": { ... } }`. `payload` holds `snapshot` (`items`, `missing`), `delta`, `trend`, `cursor`, `source`, `live`, `observedAt` and `notes`. Flight snapshots track `cheapest` and `cheapest_nonstop` as separate items.

## The cursor

The cursor is `base64url(canonical JSON)` plus a dot and a hex HMAC-SHA256, built from the watch key, the time observed and the price of each item. On the next call the server verifies it and diffs.

```json
{
  "delta": {
    "hasCursor": true, "cursorStatus": "applied", "elapsedSeconds": 3600,
    "changes": [
      { "id": "bitcoin", "previousUsd": 64266, "currentUsd": 64305,
        "absUsd": 39, "pct": 0.0607, "direction": "up" }
    ],
    "summary": { "up": 2, "down": 0, "flat": 0, "new": 0, "biggestMoverId": "bitcoin" }
  },
  "trend": { "direction": "up", "basis": "cursor", "pct": 0.0422 }
}
```

- **Signed.** A tampered cursor is rejected with `cursorStatus: "bad_signature"`, so a client cannot invent a previous price.
- **Scoped.** A cursor belongs to one watch key (market plus normalized parameters). A bitcoin cursor sent to a JFK to LAX check gives `wrong_watch`.
- **Never fatal.** A rejected cursor (`malformed`, `bad_signature`, `wrong_watch`, `unsupported_version`) still returns the snapshot, with no delta and a note. With no usable cursor the trend falls back to CoinGecko's 24 hour change (`basis: "provider_24h"`), or `none` for flights.
- **No expiry.** An old cursor yields a long `elapsedSeconds`, so read it before interpreting a percentage.

## Payment rails

The 402 body is x402 version 1 with one `accepts` entry per rail, both at the same price, with `maxTimeoutSeconds` 60.

| Rail | Network (default) | Facilitator (default) | Switch |
|---|---|---|---|
| Base | `base-sepolia` (testnet) | `https://x402.org/facilitator` | `NETWORK=base` for mainnet |
| Solana | `solana` (**mainnet**) | `https://facilitator.payai.network` | `SOLANA_NETWORK=devnet` for devnet |

The defaults are not both testnets: Base defaults to Sepolia, but Solana defaults to mainnet and only the exact value `SOLANA_NETWORK=devnet` selects devnet. The Solana facilitator sponsors the network fee, so a buyer needs USDC and no SOL. A rail whose pay-to address is missing or malformed is dropped from `accepts` with a startup warning; the other rail keeps working.

**Payment settles before the request is validated.** The paywall verifies and settles the payment, and only then does the route handler run, so a request with bad parameters (400) or a failed CoinGecko call (500) has already been charged. A facilitator failure (402 `settlement failed`, 502) means no charge. Check parameters for free with `GET /watch-key` before paying.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4044` | Listen port |
| `PAY_TO_ADDRESS` | suite address | Base USDC receive address |
| `SOLANA_PAY_TO_ADDRESS` | suite address | Solana USDC receive address |
| `NETWORK` | `base-sepolia` | `base` for Base mainnet |
| `SOLANA_NETWORK` | mainnet | `devnet` for Solana devnet |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Base facilitator |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Solana facilitator |
| `SOLANA_FEE_PAYER` | the facilitator's advertised account | Fee sponsor advertised to Solana buyers |
| `PUBLIC_BASE_URL` | request host | Base URL used in the 402 `resource` field |
| `SIGNING_SECRET` | public dev secret | Signs artifacts and cursors. Set it in production. |
| `COINGECKO_API_KEY`, `COINGECKO_BASE_URL` | none, `https://api.coingecko.com/api/v3` | Optional CoinGecko key and endpoint |
| `AMADEUS_CLIENT_ID`, `AMADEUS_CLIENT_SECRET`, `AMADEUS_BASE_URL` | none, none, `https://test.api.amadeus.com` | Live flight fares |

If `SIGNING_SECRET` is unset the server uses a public development secret, so anyone can forge artifacts and cursors; it prints a warning at startup. Changing the secret invalidates every cursor already issued.

## For AI agents

- [skill.md](skill.md): endpoints, prices, schemas and payment instructions.
- `GET /.well-known/x402`: discovery manifest with both rails per resource.
- [examples/mcp-tool.md](examples/mcp-tool.md): a `price_check` MCP tool sketch that pays per call and threads the cursor.
- [openapi.json](openapi.json): OpenAPI description including the 402 responses.

## FAQ

### What is x402-price-watch?

A small Express service that charges $0.002 in USDC per `GET /check` and answers with the current price of a crypto basket or a flight route plus what changed since your last call. Payment uses the x402 protocol (HTTP 402) on Base or Solana.

### How does it know what changed if it keeps no state?

The client carries the state. Each response includes a cursor signed with HMAC-SHA256 holding the watch key, the observation time and the price per item. Send it back and the server verifies it and computes the delta from those prices.

### Are the prices real?

Crypto prices always come live from CoinGecko's `/simple/price`. Flight prices are live only when Amadeus credentials are configured. Otherwise they are deterministic fixtures labeled `source: "fixture"` and `live: false`. `GET /sources` reports which mode a deployment is in.

### What happens if I send bad parameters or CoinGecko is down?

You get a 400 (with the bad parameter named) or a 500 `check_failed`, and the payment has already settled, because the paywall settles before the handler runs. Validate with the free `GET /watch-key` first. Unknown CoinGecko ids are not an error: they are omitted from `items` and listed in `snapshot.missing`, and the call is still charged.

### Which networks does it use, and is it testnet by default?

Base defaults to `base-sepolia` (switch with `NETWORK=base`). Solana defaults to mainnet unless `SOLANA_NETWORK=devnet` is set exactly. Check `GET /healthz` for what a running instance advertises.

### Why did my delta come back empty?

Read `delta.cursorStatus` and `notes`. `none` means no cursor was sent, `wrong_watch` means you changed a parameter (ids, `vs`, route, dates, adults or cabin), `bad_signature` means the cursor was altered or the operator changed `SIGNING_SECRET`, `malformed` and `unsupported_version` mean it was not a cursor this server issued.

### How do I verify a result I paid for?

Send the `check` object's `payload` and `signature` to `POST /verify`. It returns `{ "valid": true }` when the signature matches the server's `SIGNING_SECRET`.

### Does it support quote currencies other than USD?

`vs` is passed to CoinGecko, which returns prices in that currency, but the fields are still named `priceUsd`, `currentUsd` and `previousUsd` regardless. Treat them as values in the `vs` currency, stated in each item's `extra.vsCurrency`.

### How do I run it and receive the money myself?

Copy `.env.example` to `.env`, set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` to your own wallets, set a real `SIGNING_SECRET`, choose `NETWORK` and `SOLANA_NETWORK`, then `npm run dev` or `npm run build && npm start`.

## Docs

Full docs on GitHub Pages: **https://nirholas.github.io/x402-price-watch/** ([tutorial](https://nirholas.github.io/x402-price-watch/tutorial.md), [API reference](https://nirholas.github.io/x402-price-watch/api.md), [agents guide](https://nirholas.github.io/x402-price-watch/agents.md)).

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, deployments, or a rail you want added: **nichxbt@gmail.com**

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-price-watch&type=Date)](https://www.star-history.com/#nirholas/x402-price-watch&Date)

<!-- three.ws:growth -->
## Support the project

If x402-price-watch saves you time, **[star it on GitHub](https://github.com/nirholas/x402-price-watch)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-price-watch%3A%20Pay-per-poll%20price%20watching%3A%20every%20check%20returns%20a%20fresh%20snapshot%20plus%20delta%20vs%20your%20cursor&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-price-watch) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-price-watch%3A%20Pay-per-poll%20price%20watching%3A%20every%20check%20returns%20a%20fresh%20snapshot%20plus%20delta%20vs%20your%20cursor%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-price-watch) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-price-watch) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-price-watch&t=x402-price-watch%3A%20Pay-per-poll%20price%20watching%3A%20every%20check%20returns%20a%20fresh%20snapshot%20plus%20delta%20vs%20your%20cursor) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-price-watch&title=x402-price-watch%3A%20Pay-per-poll%20price%20watching%3A%20every%20check%20returns%20a%20fresh%20snapshot%20plus%20delta%20vs%20your%20cursor)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-price-watch` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-price-watch/issues) or [start a discussion](https://github.com/nirholas/x402-price-watch/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-price-watch)](https://github.com/nirholas/x402-price-watch/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
