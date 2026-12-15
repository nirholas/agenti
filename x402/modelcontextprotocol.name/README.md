# modelcontextprotocol.name

modelcontextprotocol.name is a repository of x402 payment-facilitator content for the `modelcontextprotocol.name` domain: the TypeScript source of an x402 facilitator that verifies and settles EIP-3009 USDC payments, and the listing for the hosted Sperax facilitator at `https://x402.sperax.io`, which lets MCP servers charge AI agents per call.

The domain's apex, `https://modelcontextprotocol.name`, is a separate Cloudflare Worker (the Sperax MCP Gateway). It answers `GET /` with a JSON list of the 27 MCP servers it fronts and serves each one over MCP JSON-RPC at `https://modelcontextprotocol.name/mcp/{server-id}`. The gateway source is not in this repository.

## Contents

- [`x402-facilitator/`](x402-facilitator/): TypeScript source (Hono, viem, Zod) for an x402 v1 facilitator that verifies and settles EIP-3009 `transferWithAuthorization` USDC payments, Base by default and Base Sepolia, Arbitrum and Ethereum when enabled. MIT-licensed. See its [README](x402-facilitator/README.md).
- [`sperax-facilitator/`](sperax-facilitator/): registry metadata and documentation for the hosted Sperax facilitator (`https://x402.sperax.io`, x402 v2, Arbitrum and Base).
- [`docs/`](docs/): a short getting-started page and examples.

## Quick start

Run the facilitator from source (Node 22.20 or later, or 24.5 or later, and pnpm):

```bash
git clone https://github.com/nirholas/modelcontextprotocol.name.git
cd modelcontextprotocol.name/x402-facilitator
pnpm install
cp .env.example .env   # set FACILITATOR_PRIVATE_KEY and BASE_RPC_URL
pnpm dev               # listens on port 3402 by default
curl http://localhost:3402/supported
```

`/supported` returns the payment kinds the instance can settle, for example `{"x402Version":1,"scheme":"exact","network":"base"}` with USDC on Base. Run the checks with `pnpm test` and `pnpm typecheck`.

Call a tool on the hosted gateway:

```bash
curl -X POST https://modelcontextprotocol.name/mcp/binance-mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## FAQ

### What is an x402 facilitator?

An x402 facilitator is the service that checks and settles payments for HTTP 402 (Payment Required) responses. A resource server forwards the client's signed payment to the facilitator, which verifies it and submits it on-chain, so the server never has to run a wallet. The flow is described in the [facilitator README](x402-facilitator/README.md).

### Which payment scheme does the source in this repository settle?

EIP-3009 `transferWithAuthorization` for USDC. The client signs an EIP-712 authorization and the facilitator wallet submits it and pays the gas. The source does not implement EIP-2612 permits or Permit2.

### Which chains does it support?

Base is enabled by default. Base Sepolia, Arbitrum One, Arbitrum Sepolia and Ethereum are supported through `ENABLE_*` and `*_RPC_URL` environment variables (see `x402-facilitator/src/config/env.ts`).

### What environment variables does it need?

`FACILITATOR_PRIVATE_KEY` (the wallet that submits settlement transactions, which needs gas on each enabled chain) and `BASE_RPC_URL`. `REDIS_URL` is optional and shares replay protection between instances.

### Is the hosted facilitator at x402.sperax.io the same code?

No. The hosted service reports itself as version 2.0.0 with x402 v2, Arbitrum and Base, USDC through EIP-3009 and USDs through Permit2. The source in `x402-facilitator/` is version 1.0.0 (x402 v1). The hosted service's own endpoints are listed in [`sperax-facilitator/`](sperax-facilitator/).

### What is modelcontextprotocol.name itself?

A Cloudflare Worker named Sperax MCP Gateway. It lists 27 MCP servers at `/` and exposes each at `/mcp/{server-id}`. This repository holds the facilitator material for the domain, not the gateway code.

### Can I reuse the code?

The facilitator in `x402-facilitator/` is MIT-licensed. Everything else in this repository is all rights reserved (see [LICENSE](LICENSE)).

### How do I report a security problem?

Use GitHub private reporting as described in [SECURITY.md](SECURITY.md). Do not open a public issue.

## License

Root repository content: all rights reserved, see [LICENSE](LICENSE). The `x402-facilitator/` subdirectory carries its own MIT license.

## Documentation

- [Getting started](docs/getting-started.md) covers install and first run.
- [Examples](docs/examples.md) has copy-paste snippets.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/modelcontextprotocol.name&type=Date)](https://www.star-history.com/#nirholas/modelcontextprotocol.name&Date)

<!-- three.ws:growth -->
## Support the project

If modelcontextprotocol.name saves you time, **[star it on GitHub](https://github.com/nirholas/modelcontextprotocol.name)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=modelcontextprotocol.name%3A%20x402%20payment%20facilitator%20source%20and%20listings%20for%20MCP%20servers&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fmodelcontextprotocol.name) · [Share on Bluesky](https://bsky.app/intent/compose?text=modelcontextprotocol.name%3A%20x402%20payment%20facilitator%20source%20and%20listings%20for%20MCP%20servers%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fmodelcontextprotocol.name) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fmodelcontextprotocol.name) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fmodelcontextprotocol.name&t=modelcontextprotocol.name%3A%20x402%20payment%20facilitator%20source%20and%20listings%20for%20MCP%20servers) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fmodelcontextprotocol.name&title=modelcontextprotocol.name%3A%20x402%20payment%20facilitator%20source%20and%20listings%20for%20MCP%20servers)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/modelcontextprotocol.name` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/modelcontextprotocol.name/issues) or [start a discussion](https://github.com/nirholas/modelcontextprotocol.name/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/modelcontextprotocol.name)](https://github.com/nirholas/modelcontextprotocol.name/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
