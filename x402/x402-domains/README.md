# x402-domains

x402-domains is a self-hosted Express server that sells live domain availability and expiry lookups to AI agents over the x402 protocol (HTTP 402): an agent pays $0.001 in USDC on Solana or Base and gets the registry's RDAP record back in the same response.

It needs no upstream API key. Each lookup resolves the TLD's own RDAP server through the [IANA bootstrap registry](https://data.iana.org/rdap/dns.json) and queries it live. There is no fixture mode: every answer comes from the registry, or is labelled `unknown`.

Docs site: **https://nirholas.github.io/x402-domains/**

## What you get

RDAP (RFC 9082 and 9083) is the IANA standard that replaces WHOIS.

| Route | Price | What comes back in the 200 |
|---|---|---|
| `GET /check/:domain` | **$0.001** | `status` (`registered`, `available` or `unknown`), registrar and IANA ID, created, updated and expiry dates, nameservers, EPP status flags, DNSSEC delegation, the RDAP URL that answered, and a payment `receipt` |
| `POST /bulk` | **$0.005** | the same object for 1 to 50 domains (duplicates are dropped), plus registered, available and unknown counts |
| `GET /`, `/health`, `/skill.md`, `/.well-known/x402`, `/openapi.json` | free | service card and discovery files |

Every paid route returns its result in the 200 body. There is nothing to poll.

### How `status` is decided

| RDAP answer | `status` | `available` |
|---|---|---|
| 200 with a domain record | `registered` | `false` |
| 404 from the TLD's own RDAP server | `available` | `true` (the registry has no registration; reservations and premium lists can still block it) |
| `rdap.org` says no RDAP service exists for the TLD | `unknown` | `null` |
| timeout, unreachable, rate limit or any other HTTP status | `unknown` | `null` |

Never treat `unknown` as available. The `note` field says why.

## Quickstart

Requires Node.js `^22.20.0` or `>=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-domains.git
cd x402-domains
npm install
cp .env.example .env      # the suite's public receive addresses are already filled in
npm run dev               # http://localhost:4026
```

Ask without paying and you get the 402 challenge with both rails:

```bash
curl -i http://localhost:4026/check/example.com
# HTTP/1.1 402 Payment Required
# { "x402Version": 1, "accepts": [ {...base-sepolia...}, {...solana...} ] }
```

Pay and you get the data. The bundled client pays on the Base rail, so the key needs Base Sepolia USDC (https://faucet.circle.com):

```bash
PRIVATE_KEY=0xyourTestnetKey npm run client
```

Run the tests with `npm test` (Node's built-in runner, no install needed beyond Node itself).

## How the payment works

```
agent  GET /check/example.com                     ->  server
       <- 402 + accepts: [ Solana USDC, Base USDC ]
       (client picks a rail and signs the exact amount)
       GET /check/example.com + X-PAYMENT         ->  server
                                                       facilitator: verify, then settle
       <- 200 + RDAP record + X-PAYMENT-RESPONSE
```

Every 402 lists two requirements, USDC on Solana (SPL `transferChecked`) and USDC on Base (EIP-3009 `transferWithAuthorization`). The client signs whichever it can, and the server settles it through that rail's facilitator.

| | Solana rail | Base rail |
|---|---|---|
| network | `solana` (default), `solana-devnet` when `SOLANA_NETWORK=devnet` | `base-sepolia` (default), `base` when `NETWORK=base` |
| asset | USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (mainnet) | USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (Base Sepolia) |
| payTo (default) | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` |
| facilitator (default) | `https://facilitator.payai.network` (`SOLANA_FACILITATOR_URL`) | `https://x402.org/facilitator` (`FACILITATOR_URL`) |

The default `payTo` values are public receive addresses that ship with the x402 suite. Set `SOLANA_PAY_TO_ADDRESS` and `PAY_TO_ADDRESS` to be paid yourself. The buyer needs USDC only: on Solana the facilitator's fee payer covers the SOL fee, and on Base the buyer signs an authorization instead of sending a transaction.

**Defaults are mixed.** Out of the box the Solana rail advertises mainnet while the Base rail advertises Base Sepolia (a testnet). The x402.org facilitator lists only `base-sepolia` and `solana-devnet`; the PayAI facilitator lists `base` and `solana` too (both `/supported` lists checked 2026-12-10). The fee payer default, `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`, is the account PayAI lists for `solana-devnet`. PayAI lists a different one for `solana` (`CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`), so for mainnet Solana set `SOLANA_FEE_PAYER` to the value the facilitator reports. For Base mainnet set `NETWORK=base` and a `FACILITATOR_URL` that lists `base`.

## Configuration

| Env | Default | Effect |
|---|---|---|
| `PORT` | `4026` | HTTP port |
| `SOLANA_PAY_TO_ADDRESS`, `PAY_TO_ADDRESS` | suite addresses | Payout address per rail. A rail with an invalid address is left out of `accepts`. |
| `SOLANA_NETWORK`, `NETWORK` | mainnet, `base-sepolia` | `SOLANA_NETWORK=devnet` selects `solana-devnet`. `NETWORK=base` selects Base mainnet. |
| `SOLANA_FACILITATOR_URL`, `FACILITATOR_URL` | PayAI, x402.org | Facilitator per rail |
| `SOLANA_FEE_PAYER` | PayAI's `solana-devnet` fee payer | Account that sponsors the SOL fee |
| `PUBLIC_BASE_URL` | request host | Absolute base for `resource` in the 402 |

All variables: [.env.example](.env.example).

## FAQ

### What is x402-domains?
An Express and TypeScript server with two paid routes, `GET /check/:domain` and `POST /bulk`, that look up domain registration data over RDAP. It is one service in the [x402 Suite](https://github.com/nirholas/x402-suite).

### Does it need an API key or a registrar account?
No. RDAP is public and keyless. The only credentials involved are the payer's wallet and your own `payTo` addresses.

### How accurate is "available"?
`available: true` means the TLD's RDAP server returned 404 for that name: no registration on file. It does not know about registry reservations, premium pricing or registrar stock, so confirm at a registrar before you buy. A TLD with no RDAP server, a timeout or a rate limit gives `unknown`, never `available`.

### Which TLDs work?
Those in the IANA RDAP bootstrap file, which the server re-reads daily. Names under a TLD with no RDAP server come back `unknown`. Internationalized names must be sent as punycode (`xn--...`).

### How much does it cost and what do I pay with?
$0.001 per `GET /check/:domain`, $0.005 per `POST /bulk` of up to 50 domains. Both are paid in USDC on Solana or Base. There is no account and no minimum.

### Why does my mainnet Solana payment fail?
Check the fee payer. The default `SOLANA_FEE_PAYER` is the PayAI `solana-devnet` sponsor, so on mainnet set it to the fee payer your facilitator's `/supported` response lists for `solana`. See "Defaults are mixed" above.

### How does an AI agent find and call it?
Read [skill.md](skill.md) or the free `GET /.well-known/x402` manifest and `GET /openapi.json`. The repo also ships a Claude Code plugin in [plugins/x402-domains](plugins/x402-domains), and [examples/mcp-tool.md](examples/mcp-tool.md) wraps both routes as MCP tools.

## Support

Questions, bugs or a listing request: [open an issue](https://github.com/nirholas/x402-domains/issues) or write to nichxbt@gmail.com.

## License

Apache-2.0, see [LICENSE](LICENSE). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-domains&type=Date)](https://www.star-history.com/#nirholas/x402-domains&Date)

<!-- three.ws:growth -->
## Support the project

If x402-domains saves you time, **[star it on GitHub](https://github.com/nirholas/x402-domains)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-domains%3A%20Authoritative%20domain%20availability%20and%20expiry%20intel%20via%20RDAP%3A%20keyless%2C%20live%2C%20per%20lookup&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-domains) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-domains%3A%20Authoritative%20domain%20availability%20and%20expiry%20intel%20via%20RDAP%3A%20keyless%2C%20live%2C%20per%20lookup%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-domains) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-domains) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-domains&t=x402-domains%3A%20Authoritative%20domain%20availability%20and%20expiry%20intel%20via%20RDAP%3A%20keyless%2C%20live%2C%20per%20lookup) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-domains&title=x402-domains%3A%20Authoritative%20domain%20availability%20and%20expiry%20intel%20via%20RDAP%3A%20keyless%2C%20live%2C%20per%20lookup)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-domains` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-domains/issues) or [start a discussion](https://github.com/nirholas/x402-domains/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-domains)](https://github.com/nirholas/x402-domains/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
