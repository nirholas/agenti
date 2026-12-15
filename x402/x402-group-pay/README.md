# x402-group-pay

x402-group-pay is a TypeScript (Express) service that lets several wallets split one payment: an organizer opens a pool for a target amount, each participant pays one fixed USDC share over the x402 (HTTP 402) protocol on Base or Solana, and the server returns a signed receipt per payment and a signed funded proof once the pool is full.

It is a working reference implementation, not an escrow. Every share is paid straight to the wallet set in `PAY_TO_ADDRESS` or `SOLANA_PAY_TO_ADDRESS`. The pool only counts settled payments, and the funded proof is the server's signed record of who paid. The `merchant` field is a label, not a payee.

## Why x402 for this

Group payments normally mean one person fronting the money and chasing the others, or a platform holding balances behind accounts and API keys. With x402 each share is a standalone per-request USDC payment: no accounts, no stored cards, and the receipt arrives in the same response that settled the payment. Because the 402 challenge lists both rails, one pool can be funded by a mix of Base and Solana wallets, and the pool records which rail funded each unit.

## Quick start

```bash
git clone https://github.com/nirholas/x402-group-pay && cd x402-group-pay
npm install
cp .env.example .env
npm run dev          # http://localhost:4041
```

Node `^22.20.0 || >=24.5.0` (from `engines`). With no configuration it advertises the x402 Suite's public receive addresses, so set `PAY_TO_ADDRESS` (Base) and `SOLANA_PAY_TO_ADDRESS` (Solana) in `.env` to receive the funds yourself. The server logs a note while the defaults are in use.

Ask for a paid route without paying and read the 402 challenge:

```bash
curl -si -X POST http://localhost:4041/pools \
  -H 'content-type: application/json' \
  -d '{"purpose":"Dinner for 6","totalUsd":0.06}'
```

With the default `.env` the response is `402` with `x402Version: 1` and two `accepts` entries at `maxAmountRequired: "1000"` (0.001 USDC):

| Rail | `network` | `asset` | Facilitator |
|---|---|---|---|
| USDC on Base | `base-sepolia` (testnet, default) or `base` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` on `base-sepolia` | `https://x402.org/facilitator` |
| USDC on Solana | `solana` (mainnet, default) or `solana-devnet` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` on `solana` | `https://facilitator.payai.network` |

The two defaults are not the same kind of network: Base defaults to the Sepolia testnet, Solana defaults to mainnet. Set `SOLANA_NETWORK=devnet` for a fully test-network setup.

To run the whole paid flow (create a pool, pay every share, fetch and verify the funded proof) with a wallet holding [Base Sepolia USDC](https://faucet.circle.com):

```bash
PRIVATE_KEY=0x... npm run client
```

Or open http://localhost:4041 for the human checkout page.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /pools` | $0.001 | Pool record, join links (`human`, `agentPay`, `status`, `proof`) and the accepted rails |
| `POST /pools/:id/pay` | one share unit (`SHARE_UNIT`, default $0.01) | Signed contribution receipt with live progress |
| `GET /pools/:id` | free | Live pool record |
| `GET /pools/:id/proof` | free | `pending` snapshot, then the signed funded proof once complete |
| `POST /verify` | free | `{valid}` for any `{payload, signature}` issued by this server |
| `GET /healthz` | free | Liveness and the rails this deployment accepts |
| `GET /.well-known/x402`, `GET /skill.md` | free | Discovery manifest and the agent skill file |

`POST /pools` body: `purpose` (string, required), `totalUsd` (number, `0.01` to `1000`, required), `merchant` (string, optional), `expiresInHours` (1 to 720, default 72). The total is rounded up to a whole number of share units. The OpenAPI document is [`public/openapi.json`](public/openapi.json) and the same schemas are published inside every 402 as `outputSchema`.

## Receipts and proofs

Every artifact is `{payload, signature, algorithm: "HMAC-SHA256", canonicalization: "sorted-json"}`. The signature is an HMAC over the payload with sorted keys, keyed by `SIGNING_SECRET`. That makes it checkable only by the operator who holds the secret (use `POST /verify`), not by a third party offline. Without `SIGNING_SECRET` a built-in development secret is used and the server prints a warning, so set it in production.

Payment settles before the route handler runs. If a settled payment targets a pool that does not exist, is already funded or has expired, the response is `404 pool_not_found` or `409 pool_not_open` with a signed `refundClaim` instead of a receipt. Refunds are off-band: present the claim to the operator.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PAY_TO_ADDRESS` | suite address | EVM address that receives USDC on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite address | Solana address that receives USDC |
| `NETWORK` | `base-sepolia` | `base` for mainnet |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | EVM facilitator (point at a mainnet-capable one for `base`) |
| `SOLANA_NETWORK` | mainnet | `devnet` for `solana-devnet` |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Solana facilitator |
| `SOLANA_FEE_PAYER` | the default facilitator's fee payer | Account that sponsors the SOL network fee |
| `SHARE_UNIT` | `$0.01` | Price of one contribution |
| `SIGNING_SECRET` | built-in dev secret | HMAC key for receipts and proofs |
| `PUBLIC_BASE_URL` | request host | Base of the join links |
| `PORT` | `4041` | Listen port |

A rail whose address is missing or malformed is dropped from `accepts` with a startup warning, and the other rail keeps working. Pools persist to `data/pools.json` (gitignored, best effort; memory is authoritative while running).

## Human checkout

`public/index.html` is a split-the-bill page built on [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal), an optional dependency. Because the 402 challenge advertises both rails, the modal offers EVM wallets and Phantom. The Solana checkout helper is mounted at `/api/x402-checkout` only when `@three-ws/x402-payment-modal`, `@solana/web3.js` and `@solana/spl-token` are installed. Agent clients do not need it.

## FAQ

### What is x402-group-pay?

An Express service where an organizer creates a pool for a target amount and each participant pays one fixed USDC share via x402. Each payment returns a signed contribution receipt, and a complete pool exposes a signed funded proof at `GET /pools/:id/proof`.

### How do I split a payment between several wallets or agents?

Call `POST /pools` with a `purpose` and `totalUsd`, then give each participant the `agentPay` link (`POST /pools/:id/pay`) or the `human` link. Each call to `agentPay` pays one share unit, so a $0.06 pool at the default $0.01 unit needs six paid calls.

### Which chains and tokens does it accept?

USDC only: on Base (`base-sepolia` by default, `base` with `NETWORK=base`) via EIP-3009 authorizations, and on Solana (`solana` by default, `solana-devnet` with `SOLANA_NETWORK=devnet`) via a fee-sponsored SPL transfer. The payer picks the rail; one pool can mix both.

### Does it hold the money in escrow?

No. Each payment settles directly to the configured `payTo` address through the rail's facilitator. The pool is a counter plus signed records. Passing the money on to a merchant is up to the operator.

### What happens if someone pays for a full, expired or unknown pool?

The payment has already settled by then, so the server returns `409 pool_not_open` or `404 pool_not_found` with a signed refund claim naming the wallet, rail, transaction and amount. Refunding is off-band, by the operator.

### Can one wallet pay more than once, or pay for others?

Yes. The code does not limit contributions per wallet. Every paid call to `/pools/:id/pay` counts as one unit, whoever signs it.

### Who can verify a receipt or funded proof?

Anyone can ask the issuing server: `POST /verify` with `{payload, signature}` returns `{valid}`. The HMAC key is private to the server, so offline third-party verification is not possible without the secret.

### Is it ready for production?

It is a reference implementation. Pool state is a local JSON file, there is no escrow or automatic refund, and the repository has no automated tests. Set your own `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` and `SIGNING_SECRET`, and decide on the Solana network, before taking real payments.

### What does it cost to use?

Creating a pool is 0.001 USDC and each share is `SHARE_UNIT` (default 0.01 USDC). Reading a pool, fetching a proof and verifying a signature are free.

## For AI agents

- [skill.md](skill.md): endpoints, prices, schemas and payment instructions for an agent.
- `GET /.well-known/x402`: machine-readable manifest for x402 directories.
- [`examples/mcp-tool.md`](examples/mcp-tool.md): exposing pool creation and contribution as Claude tools that pay per call.
- A Claude Code plugin with a pool skill is in [`plugins/x402-group-pay`](plugins/x402-group-pay).

## Docs

Pages site: https://nirholas.github.io/x402-group-pay/ with a [tutorial](https://nirholas.github.io/x402-group-pay/tutorial), [API reference](https://nirholas.github.io/x402-group-pay/api) and [agents guide](https://nirholas.github.io/x402-group-pay/agents). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, deployments, or a rail you want added: nichxbt@gmail.com

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-group-pay&type=Date)](https://www.star-history.com/#nirholas/x402-group-pay&Date)

<!-- three.ws:growth -->
## Support the project

If x402-group-pay saves you time, **[star it on GitHub](https://github.com/nirholas/x402-group-pay)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-group-pay%3A%20Split%20one%20booking%20across%20N%20wallets%3A%20the%206-person%20dinner%20problem%3A%20pooled%20x402%20contributions%20with&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-group-pay) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-group-pay%3A%20Split%20one%20booking%20across%20N%20wallets%3A%20the%206-person%20dinner%20problem%3A%20pooled%20x402%20contributions%20with%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-group-pay) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-group-pay) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-group-pay&t=x402-group-pay%3A%20Split%20one%20booking%20across%20N%20wallets%3A%20the%206-person%20dinner%20problem%3A%20pooled%20x402%20contributions%20with) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-group-pay&title=x402-group-pay%3A%20Split%20one%20booking%20across%20N%20wallets%3A%20the%206-person%20dinner%20problem%3A%20pooled%20x402%20contributions%20with)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-group-pay` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-group-pay/issues) or [start a discussion](https://github.com/nirholas/x402-group-pay/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-group-pay)](https://github.com/nirholas/x402-group-pay/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
