# x402-confirmations

x402-confirmations is a self-hosted Express and TypeScript server that turns any booking confirmation (restaurant, hotel, order, flight, appointment, or pasted email text) into one canonical record, a base64 ICS calendar invite and an HMAC signature, and sells signed status snapshots per query. It is paid per call in USDC on Solana or Base over the x402 (HTTP 402) protocol, so an AI agent needs no account or API key.

An agent that books across several merchants ends up with incompatible confirmations: a JSON shape from the restaurant, another from the hotel, a wall of text from the airline. `POST /track` ($0.005) normalizes any of them. `GET /status/:id` ($0.001) returns the current status, a `temporal` label and the full history, signed, so the agent polls only as often as it cares.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-confirmations
cd x402-confirmations && npm install
npm run dev          # listens on :4037, offers both rails in every 402
```

Ask for a normalization without paying and read the challenge:

```bash
curl -i -X POST http://localhost:4037/track \
  -H 'content-type: application/json' \
  -d '{"rawText":"Reservation at Chez Nous on 2026-12-24 19:30. Confirmation: AB12CD for 4 guests."}'
# HTTP/1.1 402 Payment Required, body.accepts = [ {network:"base-sepolia", ...}, {network:"solana", ...} ]
```

To pay, run the bundled client with a Base Sepolia wallet that holds test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0xAgentWallet npm run client
```

The bundled client signs the EVM (EIP-3009) rail. A Solana agent signs an SPL `transferChecked` to the `payTo` in the `solana` entry, using `extra.feePayer` as the transaction fee payer, and retries with the `X-PAYMENT` header (see [examples/curl.md](examples/curl.md)).

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /track` | $0.005 | `{record, ics, ownerToken, signature}`: normalized record, base64 RFC 5545 invite, a secret token for free updates, HMAC-SHA256 over the canonical record. Status `201`. |
| `GET /status/:id` | $0.001 | Signed snapshot: `status`, `temporal` (`upcoming`, `imminent`, `in-progress`, `past`), `minutesUntilStart`, `when`, `lastUpdated`, `history`, `signature`. |
| `POST /update/:id` | free | Body `{ownerToken, status, note?}` with `status` one of `confirmed`, `amended`, `cancelled`. Returns the new snapshot. `401` on a wrong token. |
| `GET /health` | free | `{ok, service, rails}`. |
| `GET /skill.md`, `GET /.well-known/x402` | free | Agent-facing description and the x402 discovery manifest. |

`POST /track` takes either `confirmation` (a JSON object) or `rawText` (a string), plus optional `type` and `merchant`. Details: [docs/api.md](docs/api.md), [openapi.json](openapi.json).

## Payment rails

Every paid route answers an unpaid request with one `402` whose `accepts` array lists both rails (the Base entry, then the Solana entry). The client picks one. The server holds no private key and never pays gas.

| rail | default network | other network | `payTo` env | facilitator env (default) |
|---|---|---|---|---|
| Solana (SPL `transferChecked`) | `solana` (mainnet) | `SOLANA_NETWORK=devnet` for `solana-devnet` | `SOLANA_PAY_TO_ADDRESS` | `SOLANA_FACILITATOR_URL` (`https://facilitator.payai.network`) |
| Base (EIP-3009) | `base-sepolia` | `NETWORK=base` for mainnet | `PAY_TO_ADDRESS` | `FACILITATOR_URL` (`https://x402.org/facilitator`) |

Before you take real money, read these three points (checked against the facilitators' `/supported` on 2026-12-10):

- **Default `payTo` addresses are the suite's, not yours.** Unless you set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, every payment goes to the addresses hard-coded in `src/payments.ts`. The boot log says so.
- **Base mainnet needs another facilitator.** `https://x402.org/facilitator` lists only `base-sepolia` and `solana-devnet`. For `NETWORK=base`, set `FACILITATOR_URL=https://facilitator.payai.network`.
- **Solana mainnet needs the matching fee payer.** The default `SOLANA_FEE_PAYER` (`2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`) is the sponsor PayAI lists for `solana-devnet`, while the network defaults to mainnet. PayAI lists `CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` for `solana`. Set `SOLANA_FEE_PAYER` to the value your facilitator reports at `/supported` when you run on mainnet.

A rail whose `payTo` is not a valid address is dropped from `accepts` and the service keeps running on the other.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4037` | HTTP port. |
| `SIGNING_SECRET` | built-in dev string | HMAC key for every `signature` and the token helpers. The default is public in `src/sign.ts`, so anyone can forge signatures. Set your own. |
| `SOLANA_NETWORK` | `mainnet-beta` | `devnet` selects `solana-devnet`, anything else selects `solana`. |
| `SOLANA_FACILITATOR_URL` | PayAI | Verifies and settles the Solana rail. |
| `SOLANA_FEE_PAYER` | PayAI devnet sponsor | Advertised in `extra.feePayer` so the agent needs no SOL. |
| `NETWORK`, `FACILITATOR_URL` | `base-sepolia`, x402.org | EVM network and facilitator. |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where the USDC goes. |

## Is it a demo?

It has no third-party upstream, so nothing is stubbed or keyed: normalization, ICS generation and signing all run in the process. What it is not is a connection to merchants. It never contacts a restaurant or airline, so `status` only changes when the submitter calls `POST /update/:id`. Records persist to `data/confirmations.json` in the working directory (gitignored), so they survive a restart only if that directory does.

## FAQ

### How do I turn a booking confirmation into a calendar invite for an agent?

`POST /track` with `{"confirmation": {...}}` or `{"rawText": "..."}`. The response holds `ics`, a base64 RFC 5545 event with `DTSTART`, `DTEND` (one hour after the start when there is no end), `SUMMARY`, `LOCATION` and a `DESCRIPTION` carrying the reference. Decode it and save it as `.ics`.

### Which confirmation formats does it understand?

Structured JSON is typed by its keys: `reservationId` or `confirmedTime` is a restaurant, `checkIn`, `checkOut` or `hotel` is a hotel, `orderId`, `sku` or `fulfillment` an order, `flightNumber`, `pnr` or `itineraries` a flight, `appointmentId` or `meetingLink` an appointment, anything else `generic`. Pass `type` to override. Freeform `rawText` is always typed `generic` unless you pass `type`. The reference comes from fields such as `reservationId`, `bookingId`, `orderId`, `pnr` or `confirmationCode`, or from a `confirmation:`, `booking:` or `ref:` token in the text.

### What happens when no date can be found?

The record is still created, the start is set 24 hours from now and `extras.timeParsed` is `false`, so the caller knows the time needs a human check.

### How are time zones handled?

They are not. There is no timezone input, and the `timezone` field in the handler's input type is unused. Freeform text with a date and a time is read as UTC. JSON date strings go through JavaScript `Date`, so send ISO 8601 with `Z` or an offset (for example `2026-12-24T19:30:00-05:00`).

### What does the signature prove?

It is HMAC-SHA256 (hex) over the canonical JSON of the record or snapshot, keyed with `SIGNING_SECRET`. Anyone holding the secret can verify it. It shows the record came from your deployment unchanged. With the default secret it proves nothing, because the secret is in the source.

### Who can change a status, and does it cost anything?

The holder of the `ownerToken` returned by `POST /track`. `POST /update/:id` is free and needs no payment. Anyone who pays can read `GET /status/:id` if they know the `cnf_` id.

### Can I pay with Solana only, or Base only?

Yes. Set the other rail's `payTo` env to a non-address and it is omitted from `accepts`. A client that cannot sign for the offered rail cannot pay.

### Does it work as an MCP tool?

[examples/mcp-tool.md](examples/mcp-tool.md) wraps `track_confirmation` and `check_status` as Claude tools over these two routes. For a bundled commerce toolbox see [x402-mcp-commerce](https://github.com/nirholas/x402-mcp-commerce).

## For AI agents

[skill.md](skill.md) (also served at `GET /skill.md`), the discovery manifest at [public/.well-known/x402](public/.well-known/x402), [docs/agents.md](docs/agents.md), [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt). Site: https://nirholas.github.io/x402-confirmations/ . The parser reads the confirmation schemas of [x402-tablebook](https://github.com/nirholas/x402-tablebook), [x402-agent-sandbox](https://github.com/nirholas/x402-agent-sandbox) and [x402-storefront](https://github.com/nirholas/x402-storefront). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, integration help: nichxbt@gmail.com

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-confirmations&type=Date)](https://www.star-history.com/#nirholas/x402-confirmations&Date)

<!-- three.ws:growth -->
## Support the project

If x402-confirmations saves you time, **[star it on GitHub](https://github.com/nirholas/x402-confirmations)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-confirmations%3A%20Normalize%20any%20booking%20confirmation%20into%20a%20portable%20record%3A%20ICS%20invite%20and%20status%20snapshots%20per%20query&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-confirmations) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-confirmations%3A%20Normalize%20any%20booking%20confirmation%20into%20a%20portable%20record%3A%20ICS%20invite%20and%20status%20snapshots%20per%20query%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-confirmations) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-confirmations) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-confirmations&t=x402-confirmations%3A%20Normalize%20any%20booking%20confirmation%20into%20a%20portable%20record%3A%20ICS%20invite%20and%20status%20snapshots%20per%20query) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-confirmations&title=x402-confirmations%3A%20Normalize%20any%20booking%20confirmation%20into%20a%20portable%20record%3A%20ICS%20invite%20and%20status%20snapshots%20per%20query)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-confirmations` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-confirmations/issues) or [start a discussion](https://github.com/nirholas/x402-confirmations/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-confirmations)](https://github.com/nirholas/x402-confirmations/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
