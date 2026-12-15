# x402-github-bounty

x402-github-bounty is a self-hosted Express service that lets a funder or an AI agent pledge money on a GitHub issue, charging $0.01 in USDC on Solana or Base via x402 to mint an HMAC-signed bounty certificate and $0.002 for a signed merged-PR verification report built from live GitHub state; it never holds the bounty funds.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

```bash
git clone https://github.com/nirholas/x402-github-bounty.git
cd x402-github-bounty
npm install
cp .env.example .env
npm run dev               # http://localhost:4027
```

Requires Node `^22.20.0 || >=24.5.0`. No key is needed to run it, but see [Which network is live](#which-network-is-live) before pointing a wallet at it.

Ask without paying and you get the dual-rail challenge:

```bash
curl -s -X POST localhost:4027/bounties \
  -H 'content-type: application/json' \
  -d '{"issueUrl":"https://github.com/nodejs/node/issues/1","amount":25}' \
  | jq '.accepts[] | {network, payTo, maxAmountRequired}'
```

```json
{ "network": "base-sepolia", "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402", "maxAmountRequired": "10000" }
{ "network": "solana",       "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW", "maxAmountRequired": "10000" }
```

Pay and you get the certificate (a Base Sepolia wallet with test USDC from [faucet.circle.com](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0xyourTestnetKey npm run client
```

## Which network is live

Every 402 lists both rails and the client picks one. The shipped defaults are not symmetric:

| Rail | Default network | Facilitator | Switch with |
|---|---|---|---|
| Solana | `solana` (**mainnet**; `solana-devnet` only when `SOLANA_NETWORK=devnet`) | `facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) | `SOLANA_NETWORK`, `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` |
| Base | `base-sepolia` (test USDC; `base` when `NETWORK=base`) | `x402.org/facilitator` (`FACILITATOR_URL`) | `NETWORK`, `PAY_TO_ADDRESS` |

`.env.example` pre-fills the x402 Suite's public receive addresses so the demo boots with zero setup. A Solana payment to an unmodified checkout is therefore real USDC sent to `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`. Set both `*_PAY_TO_ADDRESS` variables to be paid yourself, or `SOLANA_NETWORK=devnet` for a testnet-only run. The x402.org facilitator settles Base Sepolia only, so Base mainnet needs a different `FACILITATOR_URL`.

On Solana the facilitator's sponsor account pays the SOL network fee (`extra.feePayer` in the 402, PayAI's published account for the selected network by default; set `SOLANA_FEE_PAYER` if you change the Solana facilitator), so a payer needs only USDC.

## What you get

| Route | Price | What lands in the 200 body |
|---|---|---|
| `POST /bounties` | **$0.01** | An HMAC-signed **bounty certificate** (issue URL, title, pledged amount, terms, expiry), minted only after the issue is confirmed to exist, to be an issue rather than a PR, and to be open through the live GitHub API. Plus a one-time `settleKey`. Body: `issueUrl`, `amount` (USD, above 0 and up to 1,000,000), optional `terms`, `funder`, `expiryDays` (1-365, default 90). |
| `GET /verify/:bountyId` | **$0.002** | A signed **verification report** from live GitHub state at request time: whether the issue is closed, which merged PRs reference it, who authored them, and whether the bounty is eligible to pay out. |
| `POST /settle/:bountyId` | free | A signed **payout receipt**. Authenticated by the `settleKey`. `payoutAddress` may be a Solana (base58) or a `0x` EVM address. |
| `GET /bounties`, `POST /check-signature`, `GET /`, `/health`, `/skill.md`, `/.well-known/x402`, `/openapi.json` | free | Public board (certificates minus secrets), signature validation, discovery |

Every paid route returns its artifact in the 200 body. Nothing is queued.

**Payment settles before validation.** The paywall verifies and settles the USDC before the handler runs. A request whose issue does not exist (404), is a pull request (400), is already closed (409), or whose `bountyId` is unknown (404), or a GitHub rate-limit error (502), is still charged. There is no refund path in this service.

## Non-custodial

The service never holds the money. The $0.01 buys the certificate; the `amount` you declare is a pledge signed into it, not an escrowed deposit. You pay the claimant yourself and record it with `POST /settle/:bountyId`, which returns the signed receipt. What you are buying is a tamper-evident record that this issue was open, this amount was pledged, this PR merged and this payout was recorded.

A signature proves this deployment observed that GitHub state at that time. It does not prove anyone escrowed or paid funds.

## How a paid call flows

```
funder --POST /bounties {issueUrl, amount}--> server
       <--402 + accepts:[ Solana USDC, Base USDC ]--
       (client picks a rail and signs $0.01)
       --POST /bounties + X-PAYMENT---------> server
                                              |- facilitator: verify, then settle
                                              '- GitHub API: is this issue real and open?
       <--200 + signed certificate + settleKey + X-PAYMENT-RESPONSE--
```

The 402 body is `x402Version: 1`, scheme `exact`, `maxTimeoutSeconds: 60`. Later, anyone can buy the verification report; only the holder of `settleKey` can close the bounty. Eligibility in a report means the issue is closed, at least one merged PR cross-references it, and the bounty is still `open`. It is a signal, not an on-chain judgement.

## Signed artifacts

Certificates, reports and receipts are HMAC-SHA256 over canonical JSON (keys sorted recursively). Validate any of them for free:

```bash
curl -s -X POST localhost:4027/check-signature \
  -H 'content-type: application/json' \
  -d '{"payload": <the signed object>, "signature": "<hex>"}'
# { "valid": true, "type": "x402-bounty-certificate", "checkedAt": "..." }
```

HMAC means checking needs the same `SIGNING_SECRET`, so this proves the deployment issued the record; it is not a public-key signature anyone can check offline. With no `SIGNING_SECRET` a public development secret is used (the server warns at boot), and anyone running this code could forge a certificate. Set your own before relying on the signatures.

## Real backend and keys

GitHub's REST API is called live on every request; there is no fixture mode.

| env | effect if unset | effect if set |
|---|---|---|
| `GITHUB_TOKEN` | works at GitHub's 60 requests/hour anonymous limit | 5,000 requests/hour, plus issues in private repos the token can read |
| `SIGNING_SECRET` | a public dev secret is used and a warning is printed | artifacts become unforgeable by others |
| `DATA_DIR` | ledger written to `./data/bounties.json` | ledger written where you say |

The ledger is a JSON file on disk (no database), so put `DATA_DIR` on a volume and back it up: it holds the `settleKey` hashes, and an open bounty cannot be settled without its key. Verification finds merged PRs from the issue timeline's cross-referenced events (the first 100 events, up to 10 candidate PRs, each fetched and kept only if it has a real `merged_at`); a timeline fetch that fails returns no PRs rather than an error.

## FAQ

### What is x402-github-bounty?
A TypeScript Express service (Apache-2.0) with two paid routes, `POST /bounties` and `GET /verify/:bountyId`, that issue signed GitHub issue bounty certificates and merged-PR verification reports for a few cents of USDC. It is a template you run yourself, not a hosted platform.

### Does it hold or pay out the bounty money?
No. It is non-custodial. The amount in a certificate is a pledge, and the funder pays the claimant directly. `POST /settle/:bountyId` only records the payout in a signed receipt and flips the bounty to `settled`.

### How does an AI agent fund a GitHub issue with it?
The agent sends `POST /bounties` with an `issueUrl` and `amount`, receives the 402, signs a $0.01 USDC payment on Solana or Base with an x402 client such as `x402-fetch`, and retries. It gets the certificate and a `settleKey` to keep.

### How does it decide a bounty is claimable?
`GET /verify/:bountyId` reads the issue and its timeline from GitHub. `eligible` is true when the issue is closed, a merged PR cross-references it, and the bounty is still `open`. It does not check that the PR actually fixes the issue.

### Which chains does it use, and is it testnet by default?
USDC on Solana and Base. Base defaults to Base Sepolia (test USDC), but Solana defaults to mainnet, so a Solana payment to an unmodified demo is real money. Set `SOLANA_NETWORK=devnet` for testnet only. See [Which network is live](#which-network-is-live).

### Am I charged if the issue does not exist or the request is invalid?
Yes. Payment settles before the handler runs, so a 400, 404, 409 or 502 after payment is not refunded.

### Can I verify a certificate without paying?
Yes, `POST /check-signature` is free, but only the issuing deployment (same `SIGNING_SECRET`) can say a signature is valid.

### What happens to a bounty that is never settled?
Each bounty has an expiry (`expiryDays`, default 90, maximum 365). After it passes, the next read marks it `expired` and it can no longer be settled.

### Are there tests?
No test suite ships in this repository. `npm run build` runs `tsc`, and `npm run client` runs the paid flow against a running server.

## For AI agents

- **[skill.md](skill.md)**: the agent-facing contract with endpoints, prices, schemas, payment and errors.
- **`GET /.well-known/x402`**: machine-readable manifest of every paid resource, its price, schema and both rails, served by the running app.
- **[openapi.json](openapi.json)**: OpenAPI description of the routes.
- **[examples/mcp-tool.md](examples/mcp-tool.md)**: expose `create_bounty` and `verify_bounty` as MCP tools.
- **[examples/agent-client.ts](examples/agent-client.ts)**: the whole flow, 402 to certificate to verification report.
- **Claude Code plugin**: `plugins/x402-github-bounty`.

## Docs

Full site: **https://nirholas.github.io/x402-github-bounty/**, with a [tutorial](docs/tutorial.md), an [API reference](docs/api.md) and a page [for agents](docs/agents.md).

## Support

Questions, bugs, or a listing request: **nichxbt@gmail.com** or open an issue.

Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## License

Apache-2.0, see [LICENSE](LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-github-bounty&type=Date)](https://www.star-history.com/#nirholas/x402-github-bounty&Date)

<!-- three.ws:growth -->
## Support the project

If x402-github-bounty saves you time, **[star it on GitHub](https://github.com/nirholas/x402-github-bounty)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-github-bounty%3A%20Fund%20GitHub%20issues%20with%20x402%3A%20signed%20bounty%20certificates%2C%20merged-PR%20verification%20reports&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-github-bounty) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-github-bounty%3A%20Fund%20GitHub%20issues%20with%20x402%3A%20signed%20bounty%20certificates%2C%20merged-PR%20verification%20reports%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-github-bounty) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-github-bounty) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-github-bounty&t=x402-github-bounty%3A%20Fund%20GitHub%20issues%20with%20x402%3A%20signed%20bounty%20certificates%2C%20merged-PR%20verification%20reports) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-github-bounty&title=x402-github-bounty%3A%20Fund%20GitHub%20issues%20with%20x402%3A%20signed%20bounty%20certificates%2C%20merged-PR%20verification%20reports)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-github-bounty` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-github-bounty/issues) or [start a discussion](https://github.com/nirholas/x402-github-bounty/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-github-bounty)](https://github.com/nirholas/x402-github-bounty/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
