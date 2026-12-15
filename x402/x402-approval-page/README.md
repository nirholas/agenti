# x402-approval-page

x402-approval-page is a TypeScript Express service for human-in-the-loop approvals: an AI agent that hit its spending cap opens an approval request, a person pays the request's own amount in USDC over x402 on Base or Solana, and that payment is the approval. The agent then polls for a signed grant for $0.001. It is a self-hosted reference service, not a hosted product, and it keeps its requests in memory unless you set `DATA_FILE`.

## Quickstart

Requires Node 22.20 or newer (or 24.5+).

```bash
git clone https://github.com/nirholas/x402-approval-page
cd x402-approval-page && npm install
cp .env.example .env
npm run dev                     # http://localhost:4040
```

Open a request as the agent (free, no wallet):

```bash
curl -s -X POST http://localhost:4040/requests -H 'content-type: application/json' \
  -d '{"agent":"research-bot","merchant":"Acme Data","amountUsd":0.05,"reason":"Above my 0.01 USD per-call cap"}' | jq '{requestId, decision, links, agentToken}'
```

```json
{ "requestId": "apr_...", "decision": "pending",
  "links": { "approvalUrl": "http://localhost:4040/a/apr_...", "pollUrl": "http://localhost:4040/requests/apr_...", "payUrl": "http://localhost:4040/requests/apr_.../approve" },
  "agentToken": "agt_..." }
```

Send `approvalUrl` to a person. Read the invoice the approval is priced at, no wallet needed:

```bash
curl -s -X POST http://localhost:4040/requests/apr_.../approve | jq '.accepts[] | {network, maxAmountRequired}'
```

```json
{ "network": "base-sepolia", "maxAmountRequired": "50000" }
{ "network": "solana",       "maxAmountRequired": "50000" }
```

To play both sides in a browser, open http://localhost:4040/. To run the agent half with a real (throwaway) Base Sepolia key funded from [faucet.circle.com](https://faucet.circle.com): `PRIVATE_KEY=0x... npm run client`.

## Routes

| Route | Price | Returns |
| --- | --- | --- |
| `POST /requests` | free | The request, `approvalUrl`, `pollUrl`, `payUrl` and a one-time `agentToken`. Body: `amountUsd`, `reason` (both required), `agent`, `merchant`, `resource`, `description`, `expiresInSeconds` |
| `GET /requests/:id` | $0.001 | The agent's poll: a signed outcome (`pending`, `approved` with `grantToken` and receipt, `declined` with the note, or `expired`) |
| `POST /requests/:id/approve` | the request's `amountUsd` | The human's payment. Paying it approves the request and returns the signed grant |
| `POST /requests/:id/decline` | free | Decline with a `note`. Sending the request's `agentToken` withdraws your own request |
| `GET /a/:id` | free | The server-rendered page a person opens to approve or decline |
| `GET /requests`, `POST /verify`, `GET /health`, `GET /skill.md`, `GET /.well-known/x402` | free | Recent requests (without tokens), signature check, liveness, agent instructions, price sheet |

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## How an approval works

1. The agent calls `POST /requests` and sends the person `links.approvalUrl`.
2. The person opens the page, sees who is asking, what for, how much and why the agent could not decide alone, and pays through the checkout modal (Phantom on Solana, an EVM wallet on Base). The page needs the modal package from a CDN.
3. The facilitator verifies and settles the payment, the request becomes `approved`, and the response carries the signed grant. The receipt is in `X-PAYMENT-RESPONSE`.
4. The agent polls `GET /requests/:id` ($0.001 a look) and gets `approved` with the `grantToken` and the receipt. Paying the approve route twice returns the same grant, not a second grant.

A request nobody touches becomes `expired` at its deadline (default 3600 seconds, at most 86400) and can no longer be approved.

What the payment is: the amount settles to the service's own pay-to address (`PAY_TO_ADDRESS` or `SOLANA_PAY_TO_ADDRESS`). It is not forwarded to the merchant, and nothing here checks the `grantToken` on the merchant's side. The grant is a signed record that a payer approved this request, and what a merchant does with it is up to you.

## Payment behaviour

1. A paid route with no `X-PAYMENT` header answers 402 with one `accepts` entry per enabled rail, even for an id that does not exist. An unknown, declined or expired request has no invoice, so it is challenged at a nominal $0.0001.
2. With a header that matches a rail, the service first refuses what can never succeed: an unknown id is a 404 `NOT_FOUND`, and approving a declined or expired request is a 409 `ALREADY_DECIDED`. Nothing is settled.
3. Otherwise the rail's facilitator verifies and settles, and the 200 body carries the answer with the receipt in `X-PAYMENT-RESPONSE`. An already approved request replays its grant for the nominal price.

| Rail | Default network | Variables | Facilitator default |
| --- | --- | --- | --- |
| EVM | `base-sepolia` (`NETWORK=base` for mainnet) | `PAY_TO_ADDRESS` | `FACILITATOR_URL`, `https://x402.org/facilitator` |
| Solana | `solana` mainnet (`SOLANA_NETWORK=devnet` for devnet) | `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` | `SOLANA_FACILITATOR_URL`, `https://facilitator.payai.network` |

Both pay-to addresses default to the public receive addresses of the x402 suite, so payments go to the suite's wallets until you set your own. Three defaults to know before you leave the demo setup (facilitator `/supported` lists checked on 2026-12-10, re-check with `curl <facilitator>/supported`):

- The default EVM facilitator lists test networks only. For `NETWORK=base` set `FACILITATOR_URL=https://facilitator.payai.network`, which lists `base` and `solana`.
- `SOLANA_FEE_PAYER` defaults to the PayAI devnet sponsor (`2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`) while the Solana rail defaults to mainnet. For `solana` set it to `CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`.
- A rail whose pay-to address is missing or malformed is dropped from the 402 with a warning, and the other keeps working.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4040` | HTTP port |
| `MAX_APPROVAL_USD` | `100` | Ceiling on what one request may ask a person to authorize. An unparseable value keeps the default |
| `DEFAULT_TTL_SECONDS` | `3600` | How long a request stays open when the agent does not say (max 86400) |
| `SIGNING_SECRET` | public dev default | HMAC key behind every grant and outcome. Unset or empty uses the default, so set your own before anyone relies on a grant |
| `DATA_FILE` | unset | Path to persist requests as JSON. Unset keeps them in memory only |
| `SOLANA_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | public RPC endpoints | Used by the browser checkout endpoint `POST /api/x402-checkout` |

Copy `.env.example` to `.env` for the full list.

## Trust model

- Approval links are unauthenticated: anyone holding a request id can open the page, approve or decline. The id is random, but `GET /requests` lists recent ids for free (without `agentToken` or `grantToken`), so treat ids as public. Expose that route only if you are fine with it.
- Anyone can pay `GET /requests/:id` and read the `grantToken`. The poll does not check the `agentToken`.
- Signatures are HMAC-SHA256 under `SIGNING_SECRET`. Only this server, or someone holding the secret, can check one, which `POST /verify` does for you.
- The checkout modal is the proprietary npm package `@three-ws/x402-payment-modal` by the same author, loaded from a CDN and never vendored. Verification and settlement go through an x402 facilitator, not through that package.

## For AI agents

[skill.md](skill.md) holds agent-readable instructions, `GET /.well-known/x402` is the machine-readable price sheet with input and output schemas, [examples/mcp-tool.md](examples/mcp-tool.md) shows `request_approval` and `check_approval` as MCP tools, and [docs/agents.md](docs/agents.md) covers discovery, payment and how to write a `reason` a person can act on. Site: https://nirholas.github.io/x402-approval-page/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## FAQ

### What is x402-approval-page?

A small Express service that turns "the agent needs a human to say yes" into one x402 payment. The agent opens a request, a person pays its amount, and the same response returns a signed grant, so there is no separate approved-but-unpaid state.

### Who pays, and where does the money go?

Whoever opens the approval link pays, in USDC on Base or Solana. It settles to the pay-to address the operator configured (`PAY_TO_ADDRESS` or `SOLANA_PAY_TO_ADDRESS`), not to the merchant named in the request.

### What does the agent get back?

A signed JSON grant with the request id, amount, merchant, a `grantToken`, the approval time and the settlement receipt. The agent reads it from its $0.001 poll or from the approve response.

### What happens if nobody approves?

The request expires at its deadline. After that it can no longer be approved, and an approve call with a payment attached is refused with a 409 before anything is charged.

### Can the agent cancel its own request?

Yes. `POST /requests/:id/decline` with the `agentToken` returned at creation withdraws it. Without a token, anyone holding the id can decline, and it is always free. A wrong `agentToken` is a 403.

### Am I charged for approving a request that does not exist or is already declined?

No, when the call carries a payment header it is refused with a 404 or 409 before settlement. A request that was already approved is the exception: paying it again returns the same grant for $0.0001.

### How big can an approval be?

From $0.0001 (the x402 floor) up to `MAX_APPROVAL_USD`, default $100. Amounts outside that are a 400 `INVALID_AMOUNT` or `AMOUNT_TOO_LARGE`, and a negative `expiresInSeconds` is a 400 `INVALID_TTL`.

### Can anyone verify a grant?

Only through this server's `POST /verify`, or with the `SIGNING_SECRET`. The signature is an HMAC, not a public-key signature, so a merchant cannot check a grant offline without the secret.

### Is it ready for production?

It is a reference service. Set your own pay-to addresses and `SIGNING_SECRET`, pick a facilitator that lists your network, set `SOLANA_FEE_PAYER` for the mainnet Solana rail, set `DATA_FILE` if approvals must survive a restart, and decide whether `GET /requests` should be public.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-approval-page&type=Date)](https://www.star-history.com/#nirholas/x402-approval-page&Date)

<!-- three.ws:growth -->
## Support the project

If x402-approval-page saves you time, **[star it on GitHub](https://github.com/nirholas/x402-approval-page)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-approval-page%3A%20Human-in-the-loop%20checkout%3A%20agent%20requests%20approval%20above%20its%20cap%2C%20human%20pays%20via%20the%20drop-in&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-approval-page) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-approval-page%3A%20Human-in-the-loop%20checkout%3A%20agent%20requests%20approval%20above%20its%20cap%2C%20human%20pays%20via%20the%20drop-in%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-approval-page) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-approval-page) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-approval-page&t=x402-approval-page%3A%20Human-in-the-loop%20checkout%3A%20agent%20requests%20approval%20above%20its%20cap%2C%20human%20pays%20via%20the%20drop-in) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-approval-page&title=x402-approval-page%3A%20Human-in-the-loop%20checkout%3A%20agent%20requests%20approval%20above%20its%20cap%2C%20human%20pays%20via%20the%20drop-in)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-approval-page` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-approval-page/issues) or [start a discussion](https://github.com/nirholas/x402-approval-page/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-approval-page)](https://github.com/nirholas/x402-approval-page/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
