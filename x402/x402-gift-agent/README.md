# x402-gift-agent

x402-gift-agent is a self-hosted Express and TypeScript server that lets one agent pay for another agent's task budget over the x402 (HTTP 402) protocol. A sponsor pays a gift amount plus a $0.01 fee in USDC on Solana or Base and gets back, in the same response, a signed gift voucher with a claim code. The recipient's agent redeems the code for free and receives a signed credit record. Everything is self-contained: no external API and no API key.

Read "What a voucher is and is not" before you build on it: the payment settles to the operator's wallet, and the voucher and credit are signed records, not on-chain balances.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-gift-agent && cd x402-gift-agent
npm install
npm run dev          # listens on :4022
```

Ask for a $0.50 gift without paying and read the 402. The quoted price is the gift plus the fee:

```bash
curl -s -X POST 'http://localhost:4022/gifts?amount=0.50' | jq '.accepts[] | {network, maxAmountRequired, payTo}'
```

To buy a voucher, use the bundled client with a Base Sepolia wallet that holds test USDC (it signs the EVM rail):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

A Solana agent signs an SPL `transferChecked` to the Solana `payTo`, with `extra.feePayer` as the transaction fee payer, and retries with the `X-PAYMENT` header. Then redeem the claim code from the 200 response, with an EVM address or a Solana public key (an EVM address here):

```bash
curl -s -X POST 'http://localhost:4022/claim/GIFT-4A7C-19F0-B3D2' \
  -H 'content-type: application/json' \
  -d '{"wallet":"0x1111111111111111111111111111111111111111"}'
```

`http://localhost:4022/` serves a browser checkout demo built on `@three-ws/x402-payment-modal` (an EVM wallet or Phantom).

## API

| Route | Price | Input | Returns |
|---|---|---|---|
| `POST /gifts` | gift amount + $0.01 | `?amount=` or JSON `amount`; optional JSON `sponsor`, `recipient` (wallets), `message`, `taskHint` (500 characters each) | `201` with the signed voucher: `voucherId`, `claimCode`, `taskBudget`, `feePaid`, `totalPaid`, `expiresAt` (30 days), `status`, and the `settlement` receipt. |
| `POST /claim/{code}` | free | JSON `{"wallet": "<EVM address or Solana pubkey>"}` | The voucher without its claim code, and a signed credit record owned by that wallet. |
| `GET /gifts/{id}` | free | voucher id | Voucher status with the claim code removed. |
| `GET /credits/{wallet}` | free | EVM address or Solana pubkey | The credit records claimed by that wallet. |
| `POST /verify` | free | any signed artifact as the JSON body | `{"valid": true or false}`. |
| `GET /stats`, `GET /health`, `GET /.well-known/x402` | free | none | Counters (issued, claimed, total gifted, credits by rail), liveness, discovery manifest. |

The amount is rounded to whole cents, defaults to $0.10 when missing or not a number, is at least $0.01 and at most `GIFT_MAX` (default $5.00). The price quoted in the 402 and the voucher use the same clamped amount. Details: [docs/api.md](docs/api.md), [openapi.json](openapi.json), [skill.md](skill.md).

## What a voucher is and is not

- **The payment goes to the operator.** USDC settles to `PAY_TO_ADDRESS` or `SOLANA_PAY_TO_ADDRESS` when the sponsor pays. Nothing is escrowed on chain and nothing is held in a contract.
- **A voucher and a credit are HMAC-SHA256 signed JSON records** kept in `data/vouchers.json` and `data/credits.json` (override the folder with `DATA_DIR`). They prove that a gift was bought and claimed. This server has no route that spends a credit or runs a task, so honoring a credit is up to the operator or the executor you integrate.
- **Signatures are only as private as `SIGNING_SECRET`.** The default (`dev-secret-change-me`) is public, so anyone can forge records against a server that uses it. Set your own. `POST /verify` checks a signature with this server's secret, so only this server can vouch for a record.
- **`sponsor` and `recipient` are self-declared.** The sponsor field is not tied to the wallet that paid. `recipient` does bind a voucher: only that wallet (same rail and address) can claim it.
- **Claim codes are three random 16-bit blocks (48 bits)** and `/claim` has no rate limit. Treat a code as a bearer secret and put a limiter in front of a public deployment.

## Payment rails

Every paid request is answered with one `402` whose `accepts` array holds the Base entry, then the Solana entry. The client picks one. The server holds no key and never pays gas. Each rail is settled by its own facilitator.

| rail | default network | mainnet | `payTo` env | facilitator env (default) |
|---|---|---|---|---|
| Solana (SPL `transferChecked`) | `solana-devnet` | `SOLANA_NETWORK=mainnet-beta` | `SOLANA_PAY_TO_ADDRESS` | `SOLANA_FACILITATOR_URL` (`https://facilitator.payai.network`) |
| Base (EIP-3009) | `base-sepolia` | `NETWORK=base` | `PAY_TO_ADDRESS` | `FACILITATOR_URL` (`https://x402.org/facilitator`) |

Both rails default to test networks, which is what the defaults can settle. Notes for real money (facilitators checked against their `/supported` lists on 2026-12-10):

- **`x402.org/facilitator` lists only `base-sepolia` and `solana-devnet`.** For `NETWORK=base`, set `FACILITATOR_URL` to a facilitator that lists `base`, for example `https://facilitator.payai.network`.
- **The Solana fee payer is discovered, then cached.** On the first 402 the server reads `kinds[].extra.feePayer` for your Solana network from the Solana facilitator's `/supported`. If that call fails, it falls back to PayAI's devnet sponsor (`2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`), which cannot sponsor mainnet. On mainnet, pin it: `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` (PayAI's `solana` sponsor).
- **Default `payTo` addresses are the suite's, not yours.** Set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` or the money goes to the addresses in `src/payments.ts`. The boot log says so.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4022` | HTTP port. |
| `SIGNING_SECRET` | `dev-secret-change-me` | HMAC key for every signed record. Always set your own. |
| `GIFT_MAX` | `5.00` | Largest task budget per voucher, in dollars. |
| `DATA_DIR` | `data` | Where the two JSON ledgers are written. |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, `solana-devnet` | Networks to advertise (`NETWORK=base`, `SOLANA_NETWORK=mainnet-beta` for mainnet). |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL` | x402.org, PayAI | Per-rail verify and settle. |
| `SOLANA_FEE_PAYER` | discovered | Pin the advertised fee payer. |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where the USDC goes. |
| `SOLANA_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | package defaults | RPC used by the browser checkout helper at `/api/x402-checkout`. |

## FAQ

### How does one AI agent fund another agent's task?

The sponsor's agent calls `POST /gifts?amount=0.50`, pays $0.51 over x402, and receives a claim code in the response. It hands the code to the recipient's agent over any channel. The recipient calls `POST /claim/{code}` with its wallet and gets a signed credit record for the $0.50 task budget. The sponsor can set `message` and `taskHint` to say what the money is for.

### Is the gifted money held anywhere?

No. The USDC settles to the operator's wallet at purchase. The voucher is a signed record of that purchase. See "What a voucher is and is not".

### Can a voucher be limited to one recipient?

Yes. Send `recipient` (an EVM address or a Solana pubkey) when buying. Only that wallet can claim it. Anyone else gets `403 WRONG_RECIPIENT`. Without `recipient`, whoever holds the code can claim with any wallet.

### What happens when I claim twice, or too late?

A second claim returns `409 ALREADY_CLAIMED`. A claim after `expiresAt` (30 days after issue) returns `410 VOUCHER_EXPIRED` and the stored voucher is marked `expired` and re-signed. An unknown code is `404 CODE_NOT_FOUND`, a bad wallet is `400 INVALID_WALLET`. Claiming is free and happens after the payment, so a failed claim never costs the recipient anything.

### Which networks and wallets work?

USDC on Solana (SPL) and USDC on Base (EIP-3009). Defaults are Solana devnet and Base Sepolia. Wallet fields accept either an EVM address (`0x` and 40 hex characters, compared case-insensitively) or a Solana public key (base58, 32 bytes), and the rail is detected from the format.

### Am I charged if my request is malformed?

The paywall settles payment before the handler runs. `POST /gifts` has no validation failure after payment because the amount is clamped and every other field is optional, but an unwritable `DATA_DIR` would make it fail after settlement. Check that the folder is writable before you take money.

### Can I run this on several instances?

Not as is. State is two JSON files in `DATA_DIR`, rewritten on every change (temp file then rename), with no cross-process locking, so one process per data folder.

### Does it need any API key or external service?

No. The only outbound calls are to the facilitators (to verify and settle, and once to read the Solana fee payer). There is no database, no third-party API and no key.

## Tests

`npm test` runs `tests/service.test.ts` with Node's built-in runner (a small resolver hook in `tests/register.mjs` maps the `.js` import specifiers to the TypeScript files). It covers amount clamping and rounding, signing, claiming and recipient binding, with no network and a temporary data folder.

## For AI agents

[skill.md](skill.md), the discovery manifest at [public/.well-known/x402](public/.well-known/x402), [docs/agents.md](docs/agents.md), [AGENTS.md](AGENTS.md), [llms.txt](llms.txt), [examples/mcp-tool.md](examples/mcp-tool.md) and [examples/curl.md](examples/curl.md). Site: https://nirholas.github.io/x402-gift-agent/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, or a listing request: nichxbt@gmail.com or [open an issue](https://github.com/nirholas/x402-gift-agent/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-gift-agent&type=Date)](https://www.star-history.com/#nirholas/x402-gift-agent&Date)

<!-- three.ws:growth -->
## Support the project

If x402-gift-agent saves you time, **[star it on GitHub](https://github.com/nirholas/x402-gift-agent)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-gift-agent%3A%20Fund%20someone%20else's%20agent%20task%3A%20buy%20a%20signed%20gift%20voucher%2C%20recipient's%20agent%20redeems%20it%20for&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gift-agent) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-gift-agent%3A%20Fund%20someone%20else's%20agent%20task%3A%20buy%20a%20signed%20gift%20voucher%2C%20recipient's%20agent%20redeems%20it%20for%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gift-agent) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gift-agent) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gift-agent&t=x402-gift-agent%3A%20Fund%20someone%20else's%20agent%20task%3A%20buy%20a%20signed%20gift%20voucher%2C%20recipient's%20agent%20redeems%20it%20for) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gift-agent&title=x402-gift-agent%3A%20Fund%20someone%20else's%20agent%20task%3A%20buy%20a%20signed%20gift%20voucher%2C%20recipient's%20agent%20redeems%20it%20for)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-gift-agent` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-gift-agent/issues) or [start a discussion](https://github.com/nirholas/x402-gift-agent/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-gift-agent)](https://github.com/nirholas/x402-gift-agent/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
