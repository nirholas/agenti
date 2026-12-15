# x402-deploy

x402-deploy is a TypeScript CLI and library that turns an existing API or MCP server into a paid [x402](https://www.x402.org) service: it wraps your routes in an HTTP 402 payment gateway, deploys the result to Railway, Fly.io, Vercel or Docker, and reports earnings.

Clients that pay in USDC (or USDT or DAI on the chains that support them) get the response; everyone else gets a `402 Payment Required` with the price. Payments go to the wallet address you configure. The package is published on npm as [`@nirholas/x402-deploy`](https://www.npmjs.com/package/@nirholas/x402-deploy) and needs Node.js `^22.20.0` or `>=24.5.0`.

## Quick start

```bash
npm install -g @nirholas/x402-deploy

cd my-api                      # an Express, Hono, Next.js, FastAPI or MCP server project
x402-deploy init               # detects the project type and writes x402.config.json
x402-deploy test               # run the payment gateway locally on port 3402
x402-deploy deploy --dry-run   # preview the deployment plan
x402-deploy deploy             # build and deploy to the provider in your config
```

`init` asks for the wallet address that receives payments (a public address, never a private key), the network, the pricing model and the deploy provider. `deploy` needs a provider token in your shell environment (`RAILWAY_TOKEN`, `FLY_API_TOKEN`, or `VERCEL_TOKEN`; Docker needs none).

## How it works

```
client ---> x402 gateway (added by x402-deploy) ---> your API, unchanged
              |  no payment: 402 + price
              |  payment header: verify, settle through the facilitator, then forward
              v
            analytics, rate limiting, /.well-known/x402 discovery document
```

The gateway verifies each payment through a facilitator and releases the resource only after settlement succeeds. Each EIP-3009 authorization buys exactly one execution of one route: reusing it on another route is refused, concurrent duplicates get `409 payment_in_progress`, and resending the identical payment header (a retry after a lost response) returns the original result with `x-payment-replay: original` instead of running the handler again. A settlement the facilitator never answered is reported as `502 settlement_state_unknown`, which is safe to retry. The repository includes a facilitator you can run yourself in [`x402-facilitator/`](x402-facilitator/README.md); the `payment.facilitator` config field points the gateway at any facilitator URL.

## What it detects

`init` recognises these project types from `package.json` or `requirements.txt`: MCP servers (`@modelcontextprotocol/sdk`), Express, Hono, Next.js and FastAPI. Anything else is configured as `unknown` and can still be wrapped by hand with the library API below.

## Deploy providers

| Provider | `--provider` value | Token variable |
|----------|--------------------|----------------|
| Railway | `railway` (default) | `RAILWAY_TOKEN` |
| Fly.io | `fly` | `FLY_API_TOKEN` |
| Vercel | `vercel` | `VERCEL_TOKEN` |
| Docker | `docker` | none |

## Networks and tokens

Payment verification uses viem and covers Base (`eip155:8453`, recommended), Base Sepolia for testing (`eip155:84532`), Arbitrum One, Polygon and Ethereum, with USDC everywhere and USDT or DAI where the chain config lists them. See [docs/networks.md](docs/networks.md).

## Pricing

Prices live in `x402.config.json`. Route keys are `METHOD /path` patterns with wildcards:

```json
{
  "pricing": {
    "model": "per-call",
    "default": "$0.01",
    "routes": {
      "GET /api/*": "$0.0001",
      "POST /api/trade": "$0.10",
      "GET /api/free": "$0"
    }
  }
}
```

The supported models are `per-call`, `tiered`, `subscription` and `dynamic`. Edit prices from the CLI with `x402-deploy pricing --route "GET /api/*" --price '$0.001'`, or `x402-deploy pricing --list`.

## Use the gateway as a library

```ts
import express from "express";
import { wrapExpressApp } from "@nirholas/x402-deploy/gateway";

const app = express();
app.get("/api/data", (_req, res) => res.json({ data: "premium content" }));

const paid = wrapExpressApp({
  app,
  config: {
    name: "My API",
    version: "1.0.0",
    payment: { wallet: "0xYourReceivingAddress", network: "eip155:8453", token: "USDC" },
    pricing: { model: "per-call", routes: { "GET /api/data": "$0.01" } },
  },
  freeRoutes: ["/health"],
});

paid.listen(3000);
```

`wrapMcpServer` does the same for an MCP server and `x402Middleware` is the bare Express middleware. See [src/gateway/README.md](src/gateway/README.md).

## CLI commands

| Command | What it does |
|---------|--------------|
| `init` | Create `x402.config.json` for the current project |
| `deploy` | Build and deploy (`--dry-run`, `--provider`, `--no-discovery`, `--env`); alias `d` |
| `test` | Run the gateway locally (`--port`, default 3402) |
| `pricing` | List, add or remove route prices |
| `dashboard [project]` | Earnings summary (`--period`, `--json`, `--compact`, `--trends`) |
| `status`, `logs` | Deployment health and logs (`logs -f -n 100`); alias `s` for status |
| `analytics` | Deeper stats (`--route`, `--top`, `--export json\|csv`) |
| `watch` | Live payment monitor |
| `withdraw` | Withdraw earnings through the facilitator |
| `simulate`, `benchmark` | Project revenue for a pricing setup, load-test a gateway |
| `doctor` | Diagnose config problems (`--fix` applies fixes) |
| `export`, `import`, `compare` | Move or compare configurations (`export --format json\|yaml\|env\|docker`) |
| `migrate --from stripe\|paypal\|razorpay\|square` | Build an x402 config from another payment platform |
| `marketplace list\|view\|search\|publish\|categories\|review` | Browse and publish to the x402 API marketplace; alias `mp` |
| `completions`, `upgrade` | Shell completions, config upgrade |

## Documentation

- [Getting started](docs/getting-started.md) and [installation](docs/installation.md)
- [Configuration](docs/configuration.md), [pricing](docs/pricing.md), [networks](docs/networks.md)
- [Deployment](docs/deployment.md), [MCP servers](docs/mcp-servers.md), [dashboard](docs/dashboard.md), [API reference](docs/api.md)
- [Troubleshooting](docs/troubleshooting.md) and [examples](docs/examples.md)
- Docs site: <https://x402-deploy.modelcontextprotocol.name/>

## FAQ

### What is x402 and what does x402-deploy add to it?

x402 is an open protocol that uses the HTTP `402 Payment Required` status for per-request payments in stablecoins. x402-deploy is the tooling around it: it adds the payment gateway to your existing API or MCP server, deploys it, and gives you pricing, discovery and earnings commands.

### Do I have to change my API code?

No. The gateway sits in front of your routes and `init` writes a config file. If you prefer to embed it, `wrapExpressApp`, `wrapMcpServer` and `x402Middleware` are exported from `@nirholas/x402-deploy/gateway`.

### Can I monetize an MCP server?

Yes. Projects that depend on `@modelcontextprotocol/sdk` are detected as MCP servers, and `wrapMcpServer` charges per request on the `/mcp` route. See [docs/mcp-servers.md](docs/mcp-servers.md).

### Which chains and tokens can I be paid on?

Base, Base Sepolia (testnet), Arbitrum One, Polygon and Ethereum, in USDC, plus USDT and DAI on the chains where `multi-chain.ts` lists their contracts. Base is the recommended default.

### Does it support Solana?

Not yet. The config schema accepts Solana CAIP-2 identifiers, but payment verification, the bundled facilitator and the `init` prompts are EVM only (viem and EIP-3009 USDC).

### How do I get paid and withdraw?

Payments settle to the `payment.wallet` address in your config. `x402-deploy withdraw` calls the facilitator named in `payment.facilitator`.

### How do I test pricing before going live?

Run `x402-deploy test` for a local gateway, choose Base Sepolia (`eip155:84532`) in `init`, use `x402-deploy simulate` to project revenue, and `x402-deploy deploy --dry-run` to preview the deployment.

### Where does the earnings dashboard get its data?

`x402-deploy dashboard <project>` reads from a hosted dashboard API (`https://api.x402.host/dashboard` by default, authenticated with `X402_API_KEY`). That host does not currently resolve, so the command will fail until you point `DashboardAPI` at a reachable `baseUrl`. Gateway analytics and the `analytics` command do not depend on it.

### What is the license?

All rights reserved. See [LICENSE](LICENSE). Contact the author before using the code outside what the license grants.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

<!-- three.ws:growth -->
## Support the project

If x402-deploy saves you time, **[star it on GitHub](https://github.com/nirholas/x402-deploy)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-deploy%3A%20Turn%20any%20API%20or%20MCP%20server%20into%20a%20paid%20service%20with%20x402&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-deploy) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-deploy%3A%20Turn%20any%20API%20or%20MCP%20server%20into%20a%20paid%20service%20with%20x402%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-deploy) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-deploy) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-deploy&t=x402-deploy%3A%20Turn%20any%20API%20or%20MCP%20server%20into%20a%20paid%20service%20with%20x402) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-deploy&title=x402-deploy%3A%20Turn%20any%20API%20or%20MCP%20server%20into%20a%20paid%20service%20with%20x402)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-deploy` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- [Universal Crypto MCP](https://github.com/nirholas/universal-crypto-mcp): the project x402-deploy originally grew out of
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-deploy/issues) or [start a discussion](https://github.com/nirholas/x402-deploy/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-deploy)](https://github.com/nirholas/x402-deploy/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
