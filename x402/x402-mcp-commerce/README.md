# x402-mcp-commerce

x402-mcp-commerce is an MCP server (stdio) that exposes merchant HTTP routes as tools and pays for each call itself, in USDC over x402 on Base or Solana, under spending caps the model cannot change. The model never sees a key. Every tool result carries the merchant's response, the payment receipt and the price paid. It is a buyer: the only thing it sells is a signed `GET /attest` snapshot of its own budget.

## What you need to know first

- **No hosted merchants ship with it.** `config/tools.json` maps 12 tools to routes on `http://localhost:4001` to `:4037`, the default ports of the sibling x402 suite services. Run those services, or point a tool at any x402 route with `X402_UPSTREAM_<UPSTREAM_NAME>=https://...` or your own `X402_TOOLS_CONFIG` file. With nothing listening, a tool call fails with `UPSTREAM_UNREACHABLE`.
- **It spends real funds when the upstream does.** The network is whatever the upstream's 402 asks for. On a testnet upstream (the suite default) the USDC is test USDC.
- **Caps live in memory.** They apply per process and reset on restart. They are checked against the price in the upstream's 402 before anything is signed.

## Quickstart

Rehearse the whole toolbox against the sandbox first. It costs a fraction of a cent on a test network.

```bash
git clone https://github.com/nirholas/x402-mcp-commerce && cd x402-mcp-commerce
npm install

git clone https://github.com/nirholas/x402-agent-sandbox
(cd x402-agent-sandbox && npm install && npm run dev &)      # sandbox on :4038

PRIVATE_KEY=0xYourThrowawayBaseSepoliaKey \
X402_TOOLS_CONFIG=./config/tools.sandbox.json \
npx tsx examples/agent-client.ts
```

Requires Node 22.20 or newer (or 24.5+). `PRIVATE_KEY` should be a throwaway key funded with Base Sepolia USDC ([faucet](https://faucet.circle.com)).

To use it from Claude Desktop, merge [`examples/claude_desktop_config.json`](examples/claude_desktop_config.json) into your config, set the absolute path and the env block, and restart. The package is also published, so `npx @nirholas/x402-mcp-commerce` starts the same stdio server (version 0.1.0 on npm, which may lag this repository). The MCP server reads only the process environment: `.env` is loaded by the HTTP inspector (`npm run dev`, port 4039), not by `npm run mcp`.

## Tools

Twelve commerce tools are generated from [`config/tools.json`](config/tools.json), plus three built-ins. Every commerce tool takes an optional `rail` argument.

| Tool | Upstream | Price | Route |
|---|---|---|---|
| `search_flights` | x402-flight-search | $0.005 | `GET /search` on :4007 |
| `price_flight` | x402-flight-search | $0.003 | `GET /price/{offerId}` on :4007 |
| `find_tables` | x402-tablebook | $0.001 | `GET /availability` on :4001 |
| `book_table` | x402-tablebook | $0.01 | `POST /book` on :4001 |
| `search_hotels` | x402-hotel-search | $0.005 | `GET /search` on :4008 |
| `check_weather` | x402-weather-guard | $0.001 | `GET /forecast` on :4019 |
| `browse_catalog` | x402-storefront | free | `GET /catalog` on :4006 |
| `buy_item` | x402-storefront | per item | `GET /buy/{sku}` on :4006 |
| `search_places` | x402-places | $0.002 | `GET /search` on :4012 |
| `search_news` | x402-news-wire | $0.003 | `GET /query` on :4017 |
| `check_domain` | x402-domains | $0.001 | `GET /check/{domain}` on :4026 |
| `track_confirmation` | x402-confirmations | $0.005 | `POST /track` on :4037 |
| `list_commerce_tools`, `spending_report`, `discover_service` | built in | free | capabilities, ledger, any service's `/.well-known/x402` |

The price column is a hint from the registry. The price in the upstream's 402 is what the caps are checked against and what is paid. Every paid call returns one envelope:

```json
{
  "tool": "book_table",
  "paid": true,
  "rail": { "requested": "auto", "used": "evm" },
  "artifact": { "...": "whatever the merchant returned" },
  "receipt": { "success": true, "network": "base-sepolia", "transaction": "0x...", "payer": "0x..." },
  "price": { "usd": 0.01, "atomic": "10000", "asset": "0x036C..." }
}
```

Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## Choosing a payment rail

Later layers win:

| Layer | Where | Example |
|---|---|---|
| Registry default | `config/tools.json` `defaults.rail` | `"rail": "auto"` |
| Server-wide | env | `X402_RAIL=solana` |
| Per tool, in config | the tool's `rail` field | `"rail": "evm"` |
| Per tool, from env | env | `X402_RAIL_BOOK_TABLE=evm` |
| Per call | the model | `book_table({ ..., rail: "solana" })` |

`auto` takes a rail this process holds a key for, EVM first. A requested rail is honoured strictly: if the upstream's `accepts` does not list it, the call fails with `RAIL_UNAVAILABLE` instead of paying on the other one. The EVM rail signs an EIP-3009 authorization with a viem account. The Solana rail signs an SPL `transferChecked` and needs `extra.feePayer` in the upstream's 402, so the facilitator sponsors the network fee and the wallet needs USDC but no SOL.

## Spending caps

Checked before any payment is signed. A call that passes the check holds its amount against the caps until it finishes, so parallel tool calls cannot overshoot `MAX_SESSION_USD` or `MAX_CALLS`. A payment that settled counts even if the upstream then answers with an error (suite services settle before they run the route), and the error message says so.

| Variable | Default | Meaning |
|---|---|---|
| `MAX_PER_CALL_USD` | `0.05` | Most one call may cost |
| `MAX_SESSION_USD` | `1` | Total for this process |
| `MAX_CALLS` | `200` | Paid calls for this process |
| `ALLOWED_TOOLS` | empty (all) | Comma-separated tool allowlist |

A blocked call returns the cap that stopped it and the current spend, so the model can explain itself. To put a human in the loop for larger purchases, see [x402-approval-page](https://github.com/nirholas/x402-approval-page).

## Configuration

| Variable | Purpose |
|---|---|
| `PRIVATE_KEY` | EVM key that signs Base payments. Without it the EVM rail is unavailable |
| `SOLANA_PRIVATE_KEY` | Base58 or JSON-array secret key for the Solana rail. Optional |
| `SOLANA_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | RPC used to build the SPL transfer. The public endpoints are rate limited |
| `X402_RAIL`, `X402_RAIL_<TOOL>` | Rail defaults, see above |
| `X402_TOOLS_CONFIG` | Path to a different tool registry |
| `X402_UPSTREAM_<UPSTREAM>` | Override one upstream's base URL (name upper-cased, non-alphanumerics to `_`) |
| `X402_TIMEOUT_MS` | Upstream timeout, default 20000 |
| `SIGNING_SECRET` | HMAC key for `/attest` signatures. Empty or unset means the public dev default |

## The inspector and its one paid route

`npm run dev` starts an Express inspector on port 4039: `GET /tools`, `GET /ledger`, `POST /verify`, `GET /health` and `POST /tools/:name` are free, and `GET /attest` costs $0.001 (a signed snapshot of tools, caps and remaining budget, valid for `ATTESTATION_TTL_SECONDS`, default 300).

`POST /tools/:name` runs a tool and spends this agent's wallet. It has no authentication and the server listens on all interfaces, so run the inspector only on a trusted network or behind your own auth.

The merchant side of `/attest` defaults to `base-sepolia` and to Solana mainnet (`SOLANA_NETWORK=mainnet-beta`), with the public suite pay-to addresses and a fee payer of `2wKup...`, which is the PayAI devnet sponsor. For Solana mainnet set `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` (the sponsor PayAI's `/supported` lists for `solana`) or use `SOLANA_NETWORK=devnet`. The default Base facilitator, `https://x402.org/facilitator`, lists only test networks, so `NETWORK=base` needs `FACILITATOR_URL=https://facilitator.payai.network`. Both lists were checked on 2026-12-10; re-check with `curl <facilitator>/supported`. Set your own `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, or payments go to the suite's public wallets.

## FAQ

### What is x402-mcp-commerce?

An MCP server that lets an AI agent buy things from x402 merchants as tool calls. Each tool maps to one HTTP route in a JSON registry. The server pays the route's 402 in USDC and returns the response with the receipt.

### How does the agent pay without a human approving each call?

It signs with a key held in the server's environment, within `MAX_PER_CALL_USD`, `MAX_SESSION_USD`, `MAX_CALLS` and `ALLOWED_TOOLS`. The model can read the caps with `spending_report` but cannot change them or see the key.

### Which networks and tokens does it pay with?

Whatever the upstream's 402 asks for, as long as it is an `exact` scheme entry on a Base network (`base`, `base-sepolia`) or a Solana network (names starting `solana`). The amount is read as USD with the 402's `extra.decimals` (default 6) and the token address is not checked against a USDC list, so only point tools at upstreams you trust.

### Is there a limit per payment beyond MAX_PER_CALL_USD?

On the EVM rail, yes: `x402-fetch` refuses any payment above 0.10 USDC ("Payment amount exceeds maximum allowed"), so a higher `MAX_PER_CALL_USD` does not raise that ceiling. The Solana rail is bounded only by the caps.

### How do I add a merchant?

Add an entry to the `tools` array of a registry file (`name`, `description`, `upstream`, `baseUrl`, `method`, `path` with `{param}` placeholders, `price`, `query`, `input`) and start the server with `X402_TOOLS_CONFIG` pointing at it. The tool appears in MCP without code changes.

### What if the merchant takes my payment and then errors?

The spend is recorded in the ledger and counted against the caps, and the tool error tells the model the payment settled and gives the transaction id. Nothing in this server refunds it.

### How is this different from the x402 clients?

The clients (`x402-fetch` and friends) sign one request. This server adds a tool registry, MCP transport, rail selection, cumulative caps and a ledger around them.

### Does it work with models other than Claude?

Any MCP client that speaks stdio can launch it. Agents without MCP can call `POST /tools/:name` on the inspector.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-mcp-commerce&type=Date)](https://www.star-history.com/#nirholas/x402-mcp-commerce&Date)

<!-- three.ws:growth -->
## Support the project

If x402-mcp-commerce saves you time, **[star it on GitHub](https://github.com/nirholas/x402-mcp-commerce)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-mcp-commerce%3A%20MCP%20server%20that%20gives%20Claude%2FGPT%20agents%20commerce%20tools%3A%20each%20tool%20call%20pays%20an%20upstream%20x402&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-mcp-commerce) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-mcp-commerce%3A%20MCP%20server%20that%20gives%20Claude%2FGPT%20agents%20commerce%20tools%3A%20each%20tool%20call%20pays%20an%20upstream%20x402%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-mcp-commerce) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-mcp-commerce) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-mcp-commerce&t=x402-mcp-commerce%3A%20MCP%20server%20that%20gives%20Claude%2FGPT%20agents%20commerce%20tools%3A%20each%20tool%20call%20pays%20an%20upstream%20x402) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-mcp-commerce&title=x402-mcp-commerce%3A%20MCP%20server%20that%20gives%20Claude%2FGPT%20agents%20commerce%20tools%3A%20each%20tool%20call%20pays%20an%20upstream%20x402)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-mcp-commerce` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-mcp-commerce/issues) or [start a discussion](https://github.com/nirholas/x402-mcp-commerce/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-mcp-commerce)](https://github.com/nirholas/x402-mcp-commerce/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
