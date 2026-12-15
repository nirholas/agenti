# x402 Facilitator

x402-facilitator is a self-hosted TypeScript service (Hono, Node.js) that verifies signed x402 payments and settles them on-chain, so a seller that returns `402 Payment Required` does not have to run its own chain logic. It checks an EIP-3009 `transferWithAuthorization` signature for USDC on EVM chains (Base, Arbitrum and Ethereum, plus the Base Sepolia and Arbitrum Sepolia testnets), then submits the transfer from its own gas wallet. The payer signs a message and pays no gas.

It is operated by [three.ws](https://three.ws/pay). The code adds no fee of its own: the only cost it reports is the estimated gas for a settlement (`GET /fees`). It is EVM-only and has no Solana support.

## Quick start

Requires Node.js `^22.20.0` or `>=24.5.0` and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/nirholas/x402-facilitator
cd x402-facilitator
cp .env.example .env
# set FACILITATOR_PRIVATE_KEY to a funded settlement wallet (it pays gas)
pnpm install
pnpm dev                       # http://localhost:3402, reads .env
curl http://localhost:3402/supported
```

Docker: `docker compose up` builds the `Dockerfile` and serves port 3402 with your `.env`. `railway.json` is included for Railway.

## Supported chains

Each chain needs `ENABLE_<CHAIN>` true and, except Base, an RPC URL in the environment (see [Configuration](#configuration)).

| Chain | Network name | CAIP-2 | USDC address |
|-------|--------------|--------|--------------|
| Base | `base` | `eip155:8453` | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Base Sepolia | `base-sepolia` | `eip155:84532` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Arbitrum | `arbitrum` | `eip155:42161` | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` |
| Arbitrum Sepolia | `arbitrum-sepolia` | `eip155:421614` | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` |
| Ethereum | `ethereum` | `eip155:1` | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` |

## API

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Liveness and chain connectivity |
| GET | `/info` | Facilitator metadata, address and supported tokens |
| GET | `/supported` | Supported payment kinds |
| POST | `/verify` | Verify an EIP-3009 signature and the buyer's balance |
| POST | `/settle` | Verify, then settle on-chain |
| GET | `/balances` | Gas and USDC balances of the settlement wallet per chain |
| GET | `/fees` | Estimated settlement gas cost per chain |
| GET | `/metrics` | Verification and settlement counts, latency percentiles, uptime |
| GET | `/status/:txHash` | Transaction status |
| GET | `/.well-known/x402` | x402 discovery |

`/verify` and `/settle` take `{ "paymentPayload": ..., "paymentRequirements": ... }` (each may also be a base64-encoded JSON string). `/verify` answers 200 with `isValid: true`, or 400 when invalid. `/settle` answers 200 when `success` is true, or 402 when it is not. Both are rate limited per IP and limited to 10 KB bodies.

`paymentRequirements` must carry a numeric `chainId`, so a resource server that sends only a network name has to add it:

```json
{
  "payTo": "0x<seller address>",
  "maxAmountRequired": "1000",
  "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "chainId": 8453
}
```

### x402Version 2 payload

```json
{
  "x402Version": 2,
  "scheme": "exact",
  "network": "eip155:8453",
  "payload": {
    "signature": "0x...",
    "authorization": {
      "from": "0x<payer>",
      "to": "0x<payTo>",
      "value": "1000",
      "validAfter": "0",
      "validBefore": "1234567890",
      "nonce": "0x<32 random bytes>"
    }
  }
}
```

A v1 payload (`x402Version: 1` with `chainId`, `asset`, `authorization` and `signature` at the top level) is also accepted.

## Configuration

Set in `.env` (copy `.env.example`). `FACILITATOR_PRIVATE_KEY` is the only required variable.

| Variable | Default | Purpose |
|----------|---------|---------|
| `FACILITATOR_PRIVATE_KEY` | none | 32-byte `0x` hex key of the settlement wallet. It pays gas, so fund it with native token on each enabled chain. |
| `BASE_RPC_URL` | `https://mainnet.base.org` | Base RPC |
| `ARBITRUM_RPC_URL`, `ETHEREUM_RPC_URL`, `BASE_SEPOLIA_RPC_URL`, `ARBITRUM_SEPOLIA_RPC_URL` | none | A chain is skipped unless its RPC URL is set |
| `ENABLE_BASE` | `true` | Enable Base |
| `ENABLE_BASE_SEPOLIA` | `true` | Enable Base Sepolia (needs its RPC URL) |
| `ENABLE_ARBITRUM`, `ENABLE_ARBITRUM_SEPOLIA`, `ENABLE_ETHEREUM` | `false` | Enable the chain (needs its RPC URL) |
| `PORT`, `HOST` | `3402`, `0.0.0.0` | Listen address |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | `100`, `60000` | Per-IP limit on `/verify` and `/settle` |
| `CORS_ORIGINS` | `*` | Comma-separated allowed origins |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

## Deployment

The `Dockerfile` builds with pnpm and runs `node dist/index.js` as a non-root user, with a `/health` check. Railway uses `railway.json` with the same Dockerfile. Set `FACILITATOR_PRIVATE_KEY` and fund that address with gas on every chain you enable.

## FAQ

### What is an x402 facilitator?

The service that sits between a seller and the blockchain in the x402 payment flow. The seller answers an unpaid request with `402 Payment Required`, the buyer signs a payment and retries, and the seller asks the facilitator to verify the signed payment and then settle it. This repository is one implementation.

### Which networks and tokens does it support?

USDC only, on Base, Arbitrum and Ethereum plus the Base Sepolia and Arbitrum Sepolia testnets. See the table above. There is no Solana support.

### What does it cost to use?

The code charges no fee. Settlement costs gas, which the facilitator wallet pays in the chain's native token. `GET /fees` returns the current gas price and an estimate for an 80,000 gas settlement on each enabled chain.

### Does the buyer need ETH for gas?

No. The buyer signs an EIP-3009 `transferWithAuthorization` message off-chain and the facilitator submits the transaction.

### What does `/verify` check?

The EIP-712 signature against the payer's address, the validity window (`validAfter` and `validBefore`), that the chain, asset, recipient and amount match the `paymentRequirements`, that the requirement has not expired, that the signed nonce has not already been used on-chain (so a settled authorization never verifies again), and that the payer's token balance covers the amount. `paymentRequirements` is mandatory: the library's `Facilitator.verify` and `Facilitator.settle` fail closed without it. `/settle` runs the same checks and then sends the transaction.

### What does a failed `/settle` tell me?

`errorReason`, plus `failedStep` (`verify`, `permit` or `transfer`), any transaction hash that was sent (`transaction`, and `permitTransaction` for EIP-2612 settlement through the library), and `nonceConsumed`: `false` means the same signature can be retried, `true` means it can never settle again. `nonceConsumed` is left out when the state is unknown, for example when a receipt wait timed out; check the chain before retrying.

### How do I run my own facilitator?

Follow the quick start: set `FACILITATOR_PRIVATE_KEY`, enable the chains you want with their RPC URLs, fund the wallet with gas, and run `pnpm dev` or the Docker image. Check `GET /balances` to see the wallet's gas and USDC balances.

### Which version of x402 does it speak?

x402 version 2 payloads (CAIP-2 network such as `eip155:8453`) and the older v1 shape. The `scheme` is `exact`.

### What license is it under?

The repository's `LICENSE` is a proprietary all-rights-reserved notice, not an open-source license. Contact the owner for permission before reuse.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-facilitator&type=Date)](https://www.star-history.com/#nirholas/x402-facilitator&Date)

<!-- three.ws:growth -->
## Support the project

If x402-facilitator saves you time, **[star it on GitHub](https://github.com/nirholas/x402-facilitator)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-facilitator%3A%20x402%20payment%20facilitator%3A%20verifies%20and%20settles%20EIP-3009%20micropayments%20multichain&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-facilitator) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-facilitator%3A%20x402%20payment%20facilitator%3A%20verifies%20and%20settles%20EIP-3009%20micropayments%20multichain%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-facilitator) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-facilitator) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-facilitator&t=x402-facilitator%3A%20x402%20payment%20facilitator%3A%20verifies%20and%20settles%20EIP-3009%20micropayments%20multichain) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-facilitator&title=x402-facilitator%3A%20x402%20payment%20facilitator%3A%20verifies%20and%20settles%20EIP-3009%20micropayments%20multichain)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-facilitator` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-facilitator/issues) or [start a discussion](https://github.com/nirholas/x402-facilitator/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-facilitator)](https://github.com/nirholas/x402-facilitator/graphs/contributors)

<!-- /three.ws:growth -->
