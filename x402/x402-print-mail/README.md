# x402-print-mail

x402-print-mail is a TypeScript Express service that lets an AI agent send a physical letter or postcard through the Lob print API and pay for it per piece with x402 micropayments (USDC on Base or Solana). The 200 response carries the mail id, the expected delivery date and the proof PDF as base64, so nothing is polled or fetched later. Without a Lob key it still runs: a built-in typesetter renders a real proof PDF and every response is labelled `"source": "fixture"`, and nothing is printed or mailed.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-print-mail
cd x402-print-mail
npm install
cp .env.example .env     # optional, see the Solana network note below
npm run dev              # http://localhost:4024

# 1. Unpaid: a 402 listing both rails
curl -i -X POST http://localhost:4024/letters \
  -H 'Content-Type: application/json' \
  -d '{"to":{"name":"Dana Reyes","addressLine1":"1600 Pennsylvania Ave NW","addressCity":"Washington","addressState":"DC","addressZip":"20500"},"from":{"name":"Acme Robotics","addressLine1":"215 Clayton St","addressCity":"San Francisco","addressState":"CA","addressZip":"94117"},"body":"Dear Dana,\n\nYour order shipped today.\n\nSincerely,\nAcme"}'

# 2. Paid, through an x402 client (see examples/agent-client.ts)
PRIVATE_KEY=0xYourFundedBaseSepoliaKey npm run client
```

Requires Node `^22.20.0 || >=24.5.0`. A browser checkout page is served at `/`, built on the `@three-ws/x402-payment-modal` loaded from a CDN.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /letters` | $0.05 | `{ mailId, previewPdfBase64, expectedDelivery, carrier, mailType, pageCount, to, from, payment }`. Body: `to` and `from` addresses (`name`, `addressLine1`, `addressCity`, `addressState`, `addressZip`, optional `company`, `addressLine2`, `addressCountry`), `body` (up to 20,000 characters), optional `color`, `doubleSided`, `mailType` (`usps_first_class` or `usps_standard`), `description` |
| `POST /postcards` | $0.03 | Same fields for a two-page proof. Body: `to`, `from`, `front` and `back` text (up to 1,000 characters each), optional `size` (`4x6`, `6x9`, `6x11`) |
| `GET /health` | free | Liveness, `source` (`lob` or `fixture`), `testMode`, active rails |
| `GET /.well-known/x402` | free | Discovery manifest |

Full reference: [docs/api.md](docs/api.md), [openapi.json](openapi.json), [skill.md](skill.md).

## What the 402 asks for

An unpaid request returns `402` with an `accepts` array for both rails: scheme `exact`, USDC with 6 decimals (so $0.05 is `50000` base units), `maxTimeoutSeconds` 60.

| Rail | Network | How to change | Facilitator (env) |
|---|---|---|---|
| EVM | `base-sepolia` | `NETWORK=base` for Base mainnet | `https://x402.org/facilitator` (`FACILITATOR_URL`) |
| Solana | **`solana` (mainnet), including with the shipped `.env.example`** | `SOLANA_NETWORK=devnet` for `solana-devnet` | `https://facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) |

The Solana rail is mainnet by default even while the data source is a test fixture, so set `SOLANA_NETWORK=devnet` before paying from a funded wallet. The x402.org facilitator lists only test networks (checked 2026-12-10), which is why the Solana rail uses PayAI. The Solana `extra.feePayer` is the facilitator's sponsor, so a payer needs USDC but no SOL.

## Real backend and test mode

| Env var | Effect |
|---|---|
| `LOB_API_KEY` | Unset: built-in fixture typesetter. `test_...` key: Lob validates the address and renders the real proof, but prints and mails nothing. `live_...` key: real mail and real postage. |
| `LOB_BASE_URL` | Override the Lob API host (default `https://api.lob.com/v1`) |

`testMode` in every response says which mode produced it, and the startup banner prints `LIVE` for a live key. The price per call is fixed ($0.05 or $0.03) and is not derived from Lob's postage and print charges.

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite demo addresses | Where USDC goes. Set your own to receive it. |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, mainnet | See above |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL` | see above | Per-rail facilitators |
| `SOLANA_FEE_PAYER`, `SOLANA_RPC_URL` | PayAI sponsor, public mainnet RPC | Fee payer and RPC for the browser Solana checkout (`/api/x402-checkout`) |
| `PUBLIC_BASE_URL` | derived from the request | Base URL in the 402 `resource` field |
| `PORT` | `4024` | Listen port |

## Known limitations

- **Payment settles before the request is validated.** The paywall verifies and settles, then the handler checks the body (`src/payments.ts`, `settle` then `next()`). A letter or postcard with a missing address field, a body over the length limit or an address Lob rejects (422) is charged and then answered with a 400, and an upstream Lob failure (502, or a proof PDF that cannot be fetched after Lob created the piece) is charged too. There is no refund path.
- **Fixture mode is not a print service.** The fixture proof comes from a built-in PDF writer that transliterates text to ASCII (`src/pdf.ts`) and the delivery date is computed from a fixed transit table, not from USPS.
- **A live key spends real money per call**, and the call price does not track Lob's postage.
- **No automated tests** are included.

## FAQ

### What does x402-print-mail do?
It exposes two paid HTTP endpoints, `POST /letters` and `POST /postcards`. Each takes addresses and text, creates a mail piece (a Lob test or live piece, or a local fixture) and returns the proof PDF with the mail id and expected delivery date in the response body.

### Does it really mail anything?
Only with a `live_` Lob key. With no key the proof is generated locally and nothing is sent. With a `test_` key Lob renders the proof and mails nothing. Check `source` and `testMode` in the response.

### How much does it cost?
$0.05 per letter and $0.03 per postcard in USDC, quoted in the 402 on both rails. This is the x402 charge only; if you configure a live Lob key you are also billed by Lob.

### Which payment networks work?
USDC on Base (`base-sepolia` by default, `base` for mainnet) and on Solana (`solana` mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). The client picks the rail from the `accepts` array.

### What happens if my address is wrong?
The request is rejected with a 400 (`invalid_address`, `missing_body`, `body_too_long` or `invalid_mail_piece`), but payment has already settled, so validate the address and text first.

### What sizes and mail classes are supported?
Letters go out first class or standard (`mailType`), single or double sided, black and white or colour. Postcards come in 4x6, 6x9 and 6x11. Anything else falls back to the default (4x6, first class).

### How does an AI agent call it?
Read [skill.md](skill.md) or `GET /.well-known/x402`, then use an x402 client library so the 402, signature and retry are automatic. [examples/agent-client.ts](examples/agent-client.ts) shows a full paid call and [examples/mcp-tool.md](examples/mcp-tool.md) wraps it as an MCP tool.

## Docs

Site: **https://nirholas.github.io/x402-print-mail/** ([tutorial](docs/tutorial.md), [API](docs/api.md), [agents](docs/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

Support: nichxbt@gmail.com

## License

Apache-2.0, see [LICENSE](LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-print-mail&type=Date)](https://www.star-history.com/#nirholas/x402-print-mail&Date)

<!-- three.ws:growth -->
## Support the project

If x402-print-mail saves you time, **[star it on GitHub](https://github.com/nirholas/x402-print-mail)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-print-mail%3A%20Agents%20send%20physical%20letters%20and%20postcards%20via%20Lob's%20test%20environment%3A%20preview%20PDF%20returned&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-print-mail) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-print-mail%3A%20Agents%20send%20physical%20letters%20and%20postcards%20via%20Lob's%20test%20environment%3A%20preview%20PDF%20returned%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-print-mail) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-print-mail) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-print-mail&t=x402-print-mail%3A%20Agents%20send%20physical%20letters%20and%20postcards%20via%20Lob's%20test%20environment%3A%20preview%20PDF%20returned) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-print-mail&title=x402-print-mail%3A%20Agents%20send%20physical%20letters%20and%20postcards%20via%20Lob's%20test%20environment%3A%20preview%20PDF%20returned)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-print-mail` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-print-mail/issues) or [start a discussion](https://github.com/nirholas/x402-print-mail/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-print-mail)](https://github.com/nirholas/x402-print-mail/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
