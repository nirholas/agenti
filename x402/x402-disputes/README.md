# x402-disputes

x402-disputes is a TypeScript Express service that files and rules on disputes about payments that already settled. A claimant pays a $0.01 filing fee over x402 and gets a signed case record with a SHA-256 hash per evidence item and a combined evidence root. Each status poll costs $0.001 and returns a freshly signed snapshot. An arbiter then posts a signed ruling with a refund instruction. It is a reference implementation of a paid, signed record, not a hosted product, and it moves no money itself.

## What it does and does not do

- **Records, not reversals.** The service stores cases and rulings in two JSON files (`DATA_DIR`, default `data/`) and signs them with HMAC-SHA256 (`SIGNING_SECRET`). A ruling carries a refund *instruction* (who to pay, how much, on which network). Nothing in the service sends that refund.
- **Evidence is hashed and dropped.** Each item's `content` is hashed on arrival and discarded. Only the label, `sha256` and byte count are kept, up to 12 items per case. You can also send a `sha256` you computed yourself.
- **The disputed payment is not checked on-chain.** `disputedPayment.transaction`, `network` and `amount` are taken from the request as given. The service does not look the transaction up, so a case proves what was claimed and when, not that the payment happened.
- **There is no respondent endpoint.** A new case is `awaiting_response` with a response deadline (`RESPONSE_WINDOW_HOURS`, default 72). The snapshot flags it `overdue` after that, but no route lets the respondent answer.
- **Rulings are one shared secret.** `POST /rule/:id` is free and accepts the `X-Arbiter-Key` header (`ARBITER_KEY`). Anyone holding that key can rule on any case, once.

## Quickstart

Requires Node 22.20 or newer (or 24.5+).

```bash
git clone https://github.com/nirholas/x402-disputes && cd x402-disputes
npm install
npm run dev                # http://localhost:4025, test networks, no config needed
```

Without a payment header the paid routes answer `402` with the price on both rails:

```bash
curl -i -X POST http://localhost:4025/cases \
  -H 'content-type: application/json' \
  -d '{"claimant":"0x40252CFDF8B20Ed757D61ff157719F33Ec332402","respondent":{"merchantId":"example.com"},"disputedPayment":{"transaction":"0xabc...","network":"base-sepolia","amount":"$0.25"},"claimType":"not_delivered","statement":"No file arrived.","evidence":[{"label":"request log","content":"GET /job/42 -> 500"}]}'
```

To run the whole paid flow (file a case, poll it, rule on it, verify the ruling) with a Base Sepolia key that holds test USDC and a little test ETH:

```bash
PRIVATE_KEY=0xYourFundedBaseSepoliaKey npm run client
```

`npm test` runs the unit tests (`tsx --test`, no network needed).

## Routes

| Route | Price | Returns |
|---|---|---|
| `POST /cases` | $0.01 | Signed case record with evidence hashes and `evidenceRoot` |
| `GET /cases/:id` | $0.001 per poll | Signed status snapshot: status, timeline, `overdue`, the ruling once there is one |
| `POST /rule/:id` | free, `X-Arbiter-Key` | Signed ruling and refund instruction (201) |
| `GET /cases` | free | Index of case ids and status, no statements or evidence hashes |
| `GET /rulings/:caseId` | free | Signed ruling |
| `POST /evidence/hash` | free | Recomputed hashes and root; with a `caseId`, a `matches` flag against the filed root |
| `POST /verify` | free | `{ "valid": true }` if the artifact's signature checks out |
| `GET /health`, `GET /.well-known/x402`, `GET /skill.md` | free | Liveness, discovery manifest, agent instructions |

Claim types: `not_delivered`, `partial`, `wrong_item`, `late`, `overcharged`. Remedies: `full_refund`, `partial_refund`, `redo`, `none`. Findings: `upheld`, `partially_upheld`, `dismissed` (the default if `finding` is missing or unknown). `partial_refund` awards `refundAmount` capped at the disputed amount, or half of it if omitted. Wallets (claimant, respondent, refund payee) may be an EVM address or a Solana public key.

Malformed requests that already carry an `X-PAYMENT` header are refused before settlement, so they are not charged: an invalid claimant wallet, a bad `respondent.merchantId` or a missing `disputedPayment.transaction` on `POST /cases` gives a `400`, and an unknown id on `GET /cases/:id` gives a `404`. A request with no payment header always gets the `402` challenge first, so every route stays quotable.

## Payment: what the defaults really do

Every paid route answers with a 402 (`x402Version: 1`, scheme `exact`) whose `accepts` array lists USDC on Base and USDC on Solana. Each rail settles through its own facilitator.

| Setting | Default | Notes |
|---|---|---|
| `NETWORK` | `base-sepolia` | `base` for mainnet |
| `SOLANA_NETWORK` | `solana-devnet` | `mainnet-beta` (or `solana`) for mainnet |
| `FACILITATOR_URL` (Base) | `https://x402.org/facilitator` | Lists only test networks, so it cannot settle `base` |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Lists `solana` and `solana-devnet` |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | public suite addresses | Payments go to someone else's wallet until you set yours |
| `SOLANA_FEE_PAYER` | read from the Solana facilitator's `/supported` | A devnet sponsor is used only if that call fails |
| `SIGNING_SECRET` | `dev-secret-change-me` | Public. `.env.example` sets `change-me-in-production`, also public |
| `ARBITER_KEY` | `dev-arbiter-key` | Public |
| `RESPONSE_WINDOW_HOURS`, `PORT`, `DATA_DIR` | `72`, `4025`, `data` | |

Mainnet needs `NETWORK=base`, `SOLANA_NETWORK=mainnet-beta`, your own pay-to addresses, `SIGNING_SECRET` and `ARBITER_KEY`, and `FACILITATOR_URL=https://facilitator.payai.network`, because the x402.org default does not list `base`. Facilitator support was checked against their `/supported` endpoints on 2026-12-10; check again with `curl <facilitator>/supported` before relying on it. If the Solana facilitator is unreachable at boot on mainnet, pin `SOLANA_FEE_PAYER` to its sponsor account rather than rely on the devnet fallback.

## FAQ

### What is x402-disputes?

A small service that records a payment dispute as signed artifacts: a case with hashed evidence, status snapshots, and a ruling with a refund instruction. Filing and polling are paid over the x402 protocol (HTTP 402).

### Does it refund money or hold funds in escrow?

No. It never holds or sends funds. A ruling names the claimant's wallet, an amount and a network. Paying it is up to whoever operates the service or the respondent.

### Does it verify that the disputed payment really happened?

No. The transaction id, network and amount are stored as submitted. There is no chain lookup in the code. Treat a case as a signed, timestamped claim.

### Where does the evidence go?

Nowhere. Content is hashed in memory and dropped. The case keeps each item's label, SHA-256 and size, plus `evidenceRoot`, the SHA-256 of the sorted item hashes joined together. Re-send the original documents to `POST /evidence/hash` with the `caseId` to confirm they match what was filed.

### How much does it cost, and on which networks?

$0.01 to file, $0.001 per status snapshot, paid in USDC on Base or Solana. Out of the box both rails are on test networks (`base-sepolia`, `solana-devnet`). See the table above for the mainnet configuration.

### What happens if I pay for an unknown case id or a malformed case?

If your request already carries `X-PAYMENT`, the service answers `404 CASE_NOT_FOUND` or `400` (`INVALID_WALLET`, `INVALID_MERCHANT_ID`, `MISSING_PAYMENT_TX`) before it verifies or settles, so you are not charged. Bodies that pass those checks are not checked further, and a payment that settles is not refunded by the service.

### How do I check that a case or ruling is genuine?

Send the artifact to `POST /verify`, or recompute the HMAC with the same `SIGNING_SECRET` using `verify()` in `src/sign.ts`. Anyone who knows the secret can forge artifacts, so the default secret proves nothing.

### Who can rule on a case?

Whoever sends the `X-Arbiter-Key` header matching `ARBITER_KEY`. The key is compared as a plain string and the default is public. A case can be ruled once; a second attempt returns `409 ALREADY_RULED`.

### Can the respondent reply?

Not through this service. It sets a response deadline and reports `overdue`, but it has no reply route.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-disputes&type=Date)](https://www.star-history.com/#nirholas/x402-disputes&Date)

<!-- three.ws:growth -->
## Support the project

If x402-disputes saves you time, **[star it on GitHub](https://github.com/nirholas/x402-disputes)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-disputes%3A%20Arbitration%20for%20failed%20real-world%20tasks%3A%20signed%20case%20records%20with%20evidence%20hashes%2C%20status&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-disputes) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-disputes%3A%20Arbitration%20for%20failed%20real-world%20tasks%3A%20signed%20case%20records%20with%20evidence%20hashes%2C%20status%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-disputes) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-disputes) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-disputes&t=x402-disputes%3A%20Arbitration%20for%20failed%20real-world%20tasks%3A%20signed%20case%20records%20with%20evidence%20hashes%2C%20status) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-disputes&title=x402-disputes%3A%20Arbitration%20for%20failed%20real-world%20tasks%3A%20signed%20case%20records%20with%20evidence%20hashes%2C%20status)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-disputes` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-disputes/issues) or [start a discussion](https://github.com/nirholas/x402-disputes/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-disputes)](https://github.com/nirholas/x402-disputes/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
