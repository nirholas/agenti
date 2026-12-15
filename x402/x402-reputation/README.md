# x402-reputation

x402-reputation is a TypeScript Express service that keeps a ledger of signed merchant fulfillment attestations and sells a reliability score computed from them, charging $0.001 in USDC per call over x402 (HTTP 402) on Base or Solana.

A buyer who paid a merchant posts an attestation (`fulfilled`, `partial`, `failed` or `refunded`) naming the payment transaction. An agent about to pay a merchant buys that merchant's report: a 0 to 100 score and letter grade, fulfillment, refund and failure rates, attestor counts per rail, a confidence label and a sample of recent attestations. Everything is self-contained: no external API, no API key, state in a JSON file.

**Trust model, stated plainly.** The service does not check that an attestation's payment transaction exists on chain, and it does not authenticate the attestor: `attestor` is an address string the caller supplies, and the only price of an attestation is the $0.001 fee. The score is a recency-weighted summary of what callers claimed, with damping per attestor address (see FAQ), not proof of delivery.

## Install and run

Needs Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-reputation && cd x402-reputation
npm install
cp .env.example .env     # every value has a default
npm run dev              # http://localhost:4024
```

Probe the paid routes (no `X-PAYMENT` header, so you get the `402` challenge with both rails):

```bash
curl -i http://localhost:4024/score/osteria-fiorentina.example
curl -i -X POST http://localhost:4024/attest -H 'content-type: application/json' \
  -d '{"merchantId":"osteria-fiorentina.example","outcome":"fulfilled","payment":{"transaction":"0xabc","network":"base-sepolia","amount":"$0.01"},"attestor":"0x40252CFDF8B20Ed757D61ff157719F33Ec332402"}'
```

The full paid flow (attest, score, verify) runs from a Base Sepolia wallet with USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... npm run client
```

## Payment requirements

Both paid routes cost `$0.001` (1000 atomic USDC) and answer an unpaid request with `402`, `x402Version: 1`, scheme `exact`, `maxTimeoutSeconds: 120`, and one `accepts` entry per rail. Read from `src/payments.ts`:

| Rail | Network (default) | Facilitator (default) | Override |
|---|---|---|---|
| EVM | `base-sepolia` (testnet) | `https://x402.org/facilitator` | `NETWORK=base`, `FACILITATOR_URL` |
| Solana | `solana-devnet` (testnet) | `https://facilitator.payai.network` | `SOLANA_NETWORK=mainnet-beta`, `SOLANA_FACILITATOR_URL` |

Both default to test networks. `payTo` defaults to the x402 Suite's public addresses (`PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` override them; the server prints a note while defaults are in use). On Solana the facilitator's fee-payer account is read from its `/supported` endpoint at first use (`SOLANA_FEE_PAYER` pins it, a built-in PayAI account is the fallback), so a payer needs USDC but no SOL. Settlement happens before the route handler runs.

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /score/:merchantId` | $0.001 | Signed reliability report |
| `POST /attest` | $0.001 | Signed attestation record (`201`) |
| `GET /merchants` | free | Merchants with attestation counts |
| `GET /attestations/:id` | free | One signed attestation |
| `POST /verify` | free | `{valid}` for a signed artifact |
| `GET /health` | free | `{ok: true, service}` |
| `GET /.well-known/x402`, `GET /skill.md` | free | Discovery manifest, agent skill file |

`POST /attest` body: `merchantId` (2 to 64 chars of `a-z0-9._:-`, lowercased), `attestor` (an EVM address or Solana public key), `payment.transaction` (required, any string up to 128 chars), optional `outcome`, `payment.network`, `payment.amount`, `note` (up to 280 chars). Full field and error reference: [skill.md](skill.md), [docs/api.md](https://nirholas.github.io/x402-reputation/api.md).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT`, `DATA_DIR` | `4024`, `data` | Listen port; folder holding `attestations.json` |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | Suite public addresses | Where fees are paid |
| `NETWORK`, `FACILITATOR_URL` | `base-sepolia`, x402.org | EVM rail |
| `SOLANA_NETWORK`, `SOLANA_FACILITATOR_URL`, `SOLANA_FEE_PAYER` | `solana-devnet`, PayAI, discovered | Solana rail |
| `SIGNING_SECRET` | `dev-secret-change-me` (public) | HMAC key for every signed artifact |
| `HALF_LIFE_DAYS`, `MAX_ATTESTOR_SHARE`, `SAMPLE_SIZE` | `30`, `0.25`, `5` | Scoring knobs |

## FAQ

### What is x402-reputation?

A paid HTTP service with two priced routes: `POST /attest` records a signed attestation about a merchant, and `GET /score/:merchantId` returns a signed reliability report computed from the attestations on file. It exists so an agent can ask "did this merchant deliver?" for a tenth of a cent before paying it.

### How is the score computed?

Each attestation has a credit by outcome (`fulfilled` 1, `partial` 0.5, `refunded` 0.25, `failed` 0) and a weight that halves every `HALF_LIFE_DAYS` (default 30). One attestor address cannot contribute more than `MAX_ATTESTOR_SHARE` (default 25%) of the total weight. The score is the weighted credit over the weighted total, rounded to 0 to 100, graded A (90+), B (75+), C (60+), D (40+), F. `confidence` is `none`, `low`, `medium` or `high` from the attestation count and the number of distinct attestors (high needs at least 10 and 4).

### Does it verify that the payment really happened?

No. `payment.transaction` is stored as given, and neither it nor the attestor is checked against a chain or signed by a wallet. The per-attestor cap is per address string, so many addresses defeat it. Treat reports as a summary of claims, weigh `confidence` and `distinctAttestors`, and do not describe a score as proof of delivery.

### What do I pay with, and on which network?

USDC at $0.001 per paid call, on Base (`base-sepolia` by default) or Solana (`solana-devnet` by default). The client picks the rail from the 402 `accepts` array. Set `NETWORK=base` and `SOLANA_NETWORK=mainnet-beta` for mainnet.

### Do I pay for a 404 or a duplicate?

Yes. The `402` challenge is issued before the merchant is looked up or the body is read, and payment settles before the handler runs, so an unknown merchant (`404 NO_ATTESTATIONS`), a duplicate attestation (`409 DUPLICATE_ATTESTATION`) or an invalid body (`400`) is charged. Call the free `GET /merchants` first. The helpers that could skip the charge (`hasAttestations`, `isDuplicate` in `src/service.ts`) are not wired into the paywall.

### What happens if I omit `outcome` or misspell it?

The attestation is recorded as `fulfilled` (`src/service.ts` line 151), which inflates the merchant's score. Send an explicit, valid `outcome`.

### What does "signed" mean, and what if I do not set `SIGNING_SECRET`?

Artifacts are canonical JSON signed with HMAC-SHA256, checked by the free `POST /verify`. Only holders of the secret can verify or issue them. When `SIGNING_SECRET` is unset the server falls back to a secret that is public in the source and prints no warning, so set your own before deploying. The copy in `.env.example` (`change-me-in-production`) is also public.

### Where is the data stored?

In `attestations.json` under `DATA_DIR` (default `./data`), loaded at start and rewritten on each attestation. It is a single-process file store with no locking, so run one instance.

### How do I test it?

There is no test suite. `npm run build` type-checks with `tsc`, and `npm run client` exercises the paid flow end to end against a local server.

## More

Agent-facing docs: [skill.md](skill.md), `GET /.well-known/x402` on a running server, [examples/mcp-tool.md](examples/mcp-tool.md), [examples/curl.md](examples/curl.md). Docs site: [nirholas.github.io/x402-reputation](https://nirholas.github.io/x402-reputation/) ([tutorial](https://nirholas.github.io/x402-reputation/tutorial.md), [API](https://nirholas.github.io/x402-reputation/api.md), [agents](https://nirholas.github.io/x402-reputation/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite). Contact: nichxbt@gmail.com.

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-reputation&type=Date)](https://www.star-history.com/#nirholas/x402-reputation&Date)

<!-- three.ws:growth -->
## Support the project

If x402-reputation saves you time, **[star it on GitHub](https://github.com/nirholas/x402-reputation)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-reputation%3A%20Did%20the%20merchant%20actually%20deliver&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-reputation) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-reputation%3A%20Did%20the%20merchant%20actually%20deliver%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-reputation) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-reputation) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-reputation&t=x402-reputation%3A%20Did%20the%20merchant%20actually%20deliver) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-reputation&title=x402-reputation%3A%20Did%20the%20merchant%20actually%20deliver)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-reputation` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-reputation/issues) or [start a discussion](https://github.com/nirholas/x402-reputation/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-reputation)](https://github.com/nirholas/x402-reputation/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
