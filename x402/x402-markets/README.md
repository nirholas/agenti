# x402-markets

x402-markets is a TypeScript Express service that sells crypto spot prices (CoinGecko) and recent SEC filings (EDGAR) per request, behind an x402 paywall that takes USDC on Base or Solana. It is a working service, not a demo: both upstreams are keyless and called live on every request. Prices are $0.001 for a coin snapshot and $0.003 for a filings pull, and the data comes back in the body of the paid response.

Docs site: **https://nirholas.github.io/x402-markets/**

## Why x402 for this

An agent that wants one price before a trade, or one 8-K before answering a question, has no use for a monthly data subscription and cannot sign up for one. x402 prices the call instead of the account. Both upstreams are free, so what the price pays for is the parsing: ticker to CIK resolution, form decoding, 8-K item decoding and one-sentence form summaries.

## Quickstart

Needs Node `^22.20.0 || >=24.5.0` (see `engines` in `package.json`).

```bash
git clone https://github.com/nirholas/x402-markets
cd x402-markets
npm install
npm run dev            # http://localhost:4023, no configuration needed
```

See the paywall with no wallet:

```bash
curl -s "http://localhost:4023/price/bitcoin" | jq '.accepts[] | {network, maxAmountRequired, asset, payTo}'
# HTTP 402, one entry per rail: base-sepolia and solana
```

Buy it from an agent, with a Base Sepolia key funded from https://faucet.circle.com:

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

## API

| Route | Price | What you get back |
|-------|-------|-------------------|
| `GET /price/:coinId` | **$0.001** | Spot price, 1h/24h/7d change, 24h high and low, volume, market cap, supply, distance from all-time high and low. `?vs=eur` picks the currency (default `usd`). `btc`, `eth`, `sol` and 14 other tickers are aliased to CoinGecko ids. |
| `GET /filings/:ticker` | **$0.003** | Company identity (CIK, SIC, exchanges) plus recent filings with form, dates, direct document link, decoded 8-K items and a plain-English summary. `?limit=` is 1 to 100 (default 20), `?forms=10-K,8-K` filters. |
| `GET /` | free | Service metadata and active payment rails (JSON for agents, the landing page for browsers) |
| `GET /health` | free | Liveness probe |
| `GET /.well-known/x402` | free | Machine-readable discovery manifest |
| `GET /skill.md` | free | Agent skill card |
| `GET /openapi.json` | free | OpenAPI 3.1 spec |

Full reference: [docs/api.md](docs/api.md), [openapi.json](openapi.json).

## What the 402 asks for

The route replies HTTP 402 with an `accepts` array holding both rails. The amount is the route price in USDC base units (6 decimals), so `$0.001` is `1000`. Scheme is `exact`, `maxTimeoutSeconds` is 120.

| Rail | Network (default) | USDC asset | Facilitator |
|------|-------------------|------------|-------------|
| EVM | `base-sepolia` (`NETWORK=base` for mainnet) | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (mainnet: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) | `https://x402.org/facilitator` |
| Solana | **`solana` mainnet** (`SOLANA_NETWORK=devnet` for `solana-devnet`) | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (devnet: `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`) | `https://x402.org/facilitator` |

Two things to know before you run it:

- **The Solana rail defaults to mainnet, the Base rail to a testnet.** The code in `src/payments.ts` flips Solana to devnet only when `SOLANA_NETWORK=devnet`. The `x402.org` facilitator lists only test networks (`base-sepolia`, `solana-devnet`) at its `/supported` endpoint, so with the defaults a Solana payment cannot be verified there. For a test run set `SOLANA_NETWORK=devnet`. For real money, set `FACILITATOR_URL` to a facilitator whose `/supported` lists the network you accept.
- **The default `payTo` addresses belong to the x402 Suite** (`0x40252CFDF8B20Ed757D61ff157719F33Ec332402` and `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW`). Set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` to be paid yourself. The server prints a note at boot while the defaults are in use. A rail whose address is invalid is dropped from `accepts` with a warning.

The client signs an EIP-3009 USDC authorization on Base (no gas for the payer) or an SPL `transferChecked` on Solana whose fee payer is the facilitator (USDC only, no SOL). The paid response carries the receipt in the `X-PAYMENT-RESPONSE` header.

## Configuration

All variables are optional. The full list is in [.env.example](.env.example).

| Env | Default | Effect |
|-----|---------|--------|
| `PORT` | `4023` | Listen port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where USDC is paid |
| `NETWORK` | `base-sepolia` | `base` for Base mainnet |
| `SOLANA_NETWORK` | `mainnet-beta` | `devnet` for `solana-devnet`; anything else means mainnet |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Verifies and settles both rails |
| `SOLANA_FEE_PAYER` | the x402.org facilitator's fee payer | Account that sponsors the SOL network fee |
| `PUBLIC_BASE_URL` | request host | Absolute base for the `resource` field of the 402 |
| `CONTACT_EMAIL` | the maintainer's address | Goes into the User-Agent sent to SEC EDGAR, as its [fair-access policy](https://www.sec.gov/os/webmaster-faq#developers) requires. Set your own before running this publicly. |
| `COINGECKO_BASE_URL` | `https://api.coingecko.com/api/v3` | Point at CoinGecko Pro if you have a paid plan |

## Known limitations

- **The payment settles before the route handler runs.** The paywall in `src/payments.ts` (settle at line 286, then `next()` at line 303) completes settlement first, and only then do `src/server.ts` lines 149 to 205 validate the path and query, call CoinGecko or EDGAR and answer. A malformed `coinId`, an unknown coin or ticker (404), an upstream rate limit (503) or an upstream failure (502) therefore return an error after the payment has already settled, with no refund path. Wrong-format input is cheap to avoid (check ids against CoinGecko's `/coins/list` and tickers against EDGAR first), but an upstream outage cannot be.
- CoinGecko's free tier is rate limited per IP (the code comment says roughly 5 to 15 calls a minute) and answers 429. EDGAR throttles automated callers with 403. Both surface as HTTP 503 with `Retry-After`.
- `/filings` covers US issuers that file with the SEC, from the `recent` list in EDGAR's submissions feed.

## For AI agents

- [skill.md](skill.md) is the agent-facing skill file: endpoints, prices, schemas, both rails.
- `GET /.well-known/x402` is the discovery manifest listing every resource and network. It is indexable by [x402scan.com](https://x402scan.com), the x402 Bazaar and [agentic.market](https://agentic.market).
- [examples/mcp-tool.md](examples/mcp-tool.md) exposes the routes as Claude MCP tools with per-wallet spend caps.
- `plugins/x402-markets` packages the service as a Claude Code plugin (`.claude-plugin/marketplace.json`).
- More: [docs/agents.md](docs/agents.md), [docs/tutorial.md](docs/tutorial.md), [examples/curl.md](examples/curl.md).

## FAQ

### What is x402-markets?

A small Express service in `src/` that wraps CoinGecko and SEC EDGAR behind an x402 paywall. `GET /price/:coinId` costs $0.001 and `GET /filings/:ticker` costs $0.003, paid in USDC on Base or Solana.

### Do I need a CoinGecko or SEC API key?

No. Both upstreams are keyless and called live. The only recommended setting is `CONTACT_EMAIL`, because EDGAR asks callers to identify themselves in the User-Agent. `COINGECKO_BASE_URL` lets you use CoinGecko Pro instead of the free endpoint.

### Which networks and which facilitator does it use?

Base `base-sepolia` (or `base` with `NETWORK=base`) and Solana `solana` mainnet (or `solana-devnet` with `SOLANA_NETWORK=devnet`), with USDC as the asset and `https://x402.org/facilitator` unless `FACILITATOR_URL` says otherwise. That facilitator lists only test networks, so use devnet and Base Sepolia with the defaults.

### Is it free to try?

Calling a paid route without a payment returns the 402 challenge and costs nothing. To complete a purchase on test networks you need Base Sepolia USDC from https://faucet.circle.com, or Solana devnet USDC.

### What can I pass as a coin id?

A CoinGecko slug such as `bitcoin` or `usd-coin`, or one of the aliased tickers (`btc`, `eth`, `sol`, `usdc`, `usdt`, `bnb`, `xrp`, `ada`, `doge`, `avax`, `matic`, `link`, `dot`, `ltc`, `atom`, `arb`, `op`). Ids must match `[A-Za-z0-9._-]{1,60}`. The `vs` query is a currency code of 2 to 10 letters.

### Which SEC forms does it explain?

Common forms (10-K, 10-Q, 8-K, S-1, 4, DEF 14A, SC 13D/13G, 13F-HR, 6-K, 20-F and others in `FORM_MEANINGS`) get a plain-English gloss, and 16 common 8-K item codes are decoded. Other forms fall back to EDGAR's own document description.

### Will I be charged if the lookup fails?

Possibly. See Known limitations: settlement happens before validation and the upstream call, so an unknown coin or an upstream error is returned after the payment settled.

### Where does the money go?

To `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`. Until you set them, that is the x402 Suite's public address, not yours.

### Which Node version does it need?

`^22.20.0 || >=24.5.0`, from `engines` in `package.json`.

## License

Apache-2.0 (see [LICENSE](LICENSE)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-markets&type=Date)](https://www.star-history.com/#nirholas/x402-markets&Date)

<!-- three.ws:growth -->
## Support the project

If x402-markets saves you time, **[star it on GitHub](https://github.com/nirholas/x402-markets)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-markets%3A%20Crypto%20prices%20via%20CoinGecko%20and%20SEC%20filings%20via%20EDGAR%3A%20real%20market%20data%20per%20lookup%2C%20paid%20with%20x402&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-markets) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-markets%3A%20Crypto%20prices%20via%20CoinGecko%20and%20SEC%20filings%20via%20EDGAR%3A%20real%20market%20data%20per%20lookup%2C%20paid%20with%20x402%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-markets) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-markets) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-markets&t=x402-markets%3A%20Crypto%20prices%20via%20CoinGecko%20and%20SEC%20filings%20via%20EDGAR%3A%20real%20market%20data%20per%20lookup%2C%20paid%20with%20x402) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-markets&title=x402-markets%3A%20Crypto%20prices%20via%20CoinGecko%20and%20SEC%20filings%20via%20EDGAR%3A%20real%20market%20data%20per%20lookup%2C%20paid%20with%20x402)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-markets` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-markets/issues) or [start a discussion](https://github.com/nirholas/x402-markets/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-markets)](https://github.com/nirholas/x402-markets/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
