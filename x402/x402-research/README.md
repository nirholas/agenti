# x402-research

x402-research is a self-hosted Express and TypeScript server that sells scholarly search to AI agents over the x402 (HTTP 402) protocol. One call queries arXiv, Crossref and Semantic Scholar live, merges and de-duplicates the hits, and returns papers with authors, venue, DOI, abstract and citation counts. It also serves paper detail with a citation graph and ready-to-paste BibTeX or APA references. Each call is paid in USDC on Solana or Base, with no account and no API key.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-research
cd x402-research && npm install
npm run dev          # listens on :4021
```

Ask for a search without paying and read the price and rails in the 402 challenge:

```bash
curl -s "http://localhost:4021/search?q=attention%20is%20all%20you%20need&limit=5" | jq '.accepts[] | {network, maxAmountRequired, payTo}'
```

To pay, run the bundled client with a Base Sepolia wallet that holds test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0xYourTestKey npm run client
```

The bundled client signs the EVM (EIP-3009) rail. A Solana agent signs an SPL `transferChecked` to the Solana `payTo`, with `extra.feePayer` as the transaction fee payer, and retries with the `X-PAYMENT` header. See [examples/curl.md](examples/curl.md).

## API

| Route | Price | Input | Returns |
|---|---|---|---|
| `GET /search` | $0.002 | `q` (required), `limit` 1 to 25 (default 10) | Merged, de-duplicated papers sorted by citation count then year, plus a `sources` block with the status of each upstream. |
| `GET /paper/{id}` | $0.003 | a DOI (`10.1038/nature14539`, slashes kept), an arXiv id (`1706.03762`, `arxiv:1706.03762`) or a Semantic Scholar paper id | Title, abstract, TL;DR, authors, fields of study, open-access PDF link, counts, and up to 25 citing works and 25 references. |
| `POST /bibliography` | $0.005 | JSON `{"dois": [...], "format": "bibtex" \| "apa" \| "both"}` (default `both`) | One entry per unique DOI, up to 25. Failed DOIs come back as `status: "error"` entries. |
| `GET /`, `/health`, `/.well-known/x402`, `/skill.md`, `/openapi.json` | free | none | Service descriptor, liveness, discovery, agent skill card, OpenAPI. |

Details: [docs/api.md](docs/api.md), [openapi.json](openapi.json).

## Payment rails

Every paid route answers an unpaid request with one `402` whose `accepts` array lists both rails (the Base entry, then the Solana entry). The client picks one. The server holds no key and never pays gas.

| rail | default network | other network | `payTo` env |
|---|---|---|---|
| Solana (SPL `transferChecked`) | `solana` (mainnet) | `SOLANA_NETWORK=devnet` for `solana-devnet` | `SOLANA_PAY_TO_ADDRESS` |
| Base (EIP-3009) | `base-sepolia` | `NETWORK=base` for mainnet | `PAY_TO_ADDRESS` |

Both rails are verified and settled by one facilitator, `FACILITATOR_URL` (default `https://x402.org/facilitator`). Read this before taking real money (checked against the facilitators' `/supported` on 2026-12-10):

- **The default setup cannot settle the Solana rail.** The default Solana network is mainnet (`solana`), but `x402.org/facilitator` lists only `base-sepolia` and `solana-devnet` for x402 v1. Set `SOLANA_NETWORK=devnet` to test the Solana rail against the defaults. The default `SOLANA_FEE_PAYER` (`CKPKJWNdJEqa81x7CkZ14BVPiY6y16Sxs7owznqtWYp5`) is that facilitator's devnet sponsor.
- **For mainnet on either rail** use a facilitator that lists your network. `https://facilitator.payai.network` lists `base` and `solana`. With it, set `FACILITATOR_URL=https://facilitator.payai.network` and `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww` (its sponsor for `solana`).
- **Default `payTo` addresses are the suite's, not yours.** Unless you set `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, payments go to the addresses hard-coded in `src/payments.ts`. The boot log says so.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4021` | HTTP port. |
| `CONTACT_EMAIL` | `x402-research@example.com` | Goes in the outgoing User-Agent. Set a real address you read, which is what Crossref's polite pool expects. |
| `S2_API_KEY` | unset | Optional Semantic Scholar key for higher rate limits. |
| `SOLANA_NETWORK`, `NETWORK` | `mainnet-beta`, `base-sepolia` | Networks to advertise. |
| `FACILITATOR_URL` | x402.org | Verify and settle for both rails. |
| `SOLANA_FEE_PAYER` | x402.org devnet sponsor | Advertised as `extra.feePayer`. |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite addresses | Where the USDC goes. |

## What is real

Nothing is stubbed. All three upstreams are free and keyless and are called live on every request (12 second timeout each): the arXiv API, the Crossref REST API and the Semantic Scholar Graph API. You pay for the merge and ranking, not for a resold dataset. All three had HTTP 200 when this README was written. The anonymous Semantic Scholar lane rate-limits (HTTP 429); that shows as `"semanticScholar": "rate-limited"` in `sources` rather than an error.

## FAQ

### How do I give an AI agent a literature-search tool without API keys?

Run this server and let the agent call `GET /search`. It pays $0.002 per call in USDC over x402. [examples/mcp-tool.md](examples/mcp-tool.md) wraps the routes as Claude MCP tools and [skill.md](skill.md) describes them for agents.

### Which sources does it search?

arXiv (relevance order), Crossref and Semantic Scholar, each asked for up to `limit` results. The merged list is cut to `limit` after sorting by citation count, then year, so highly cited papers beat newer ones.

### How does de-duplication work?

Two hits are the same paper when their DOIs match (case-insensitive) or their titles match after lowercasing and stripping punctuation. The merged entry keeps the first hit's fields and fills missing citation count, abstract, DOI, arXiv id and venue from the others. arXiv hits usually have no DOI, which is why the title match matters.

### What happens when one upstream is down?

`search` still returns the other sources and lists the failed one in `sources` (`error: ...` or `rate-limited`). It returns `502` only when all three fail. `GET /paper/{id}` falls back to Crossref for DOIs when Semantic Scholar fails and sets `partial: true` with no citation lists.

### Does the bibliography cover arXiv papers?

Only by DOI. `POST /bibliography` asks Crossref for BibTeX and metadata per DOI, so identifiers Crossref does not know come back as error entries. APA entries are built by this server from Crossref metadata (APA 7 style, up to 20 authors listed); BibTeX is Crossref's own export.

### Am I charged if an upstream fails?

Yes. The paywall verifies and settles the payment before the handler runs, so a `502` or `404` after that does not refund the call. Input is validated only after payment too, so check `q`, `limit` and the body on the client first.

### Which networks and wallets work?

USDC on Solana (SPL) and USDC on Base (EIP-3009). Defaults are Solana mainnet and Base Sepolia, but the default facilitator cannot settle Solana mainnet. See "Payment rails".

### Can I run only one rail?

Yes. Set the other rail's `payTo` env var to something that is not a valid address and it is left out of the challenge.

## Tests

`npm test` runs `tests/service.test.ts` with Node's built-in runner and a stubbed `fetch` (no network, no install of test dependencies).

## For AI agents

[skill.md](skill.md), the discovery manifest at [public/.well-known/x402](public/.well-known/x402), [docs/agents.md](docs/agents.md), [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt). Site: https://nirholas.github.io/x402-research/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, or a listing request: nichxbt@gmail.com or [open an issue](https://github.com/nirholas/x402-research/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-research&type=Date)](https://www.star-history.com/#nirholas/x402-research&Date)

<!-- three.ws:growth -->
## Support the project

If x402-research saves you time, **[star it on GitHub](https://github.com/nirholas/x402-research)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-research%3A%20Scholarly%20search%20over%20arXiv%2C%20Crossref%2C%20and%20Semantic%20Scholar%3A%20papers%2C%20citation%20graphs%2C%20formatted&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-research) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-research%3A%20Scholarly%20search%20over%20arXiv%2C%20Crossref%2C%20and%20Semantic%20Scholar%3A%20papers%2C%20citation%20graphs%2C%20formatted%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-research) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-research) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-research&t=x402-research%3A%20Scholarly%20search%20over%20arXiv%2C%20Crossref%2C%20and%20Semantic%20Scholar%3A%20papers%2C%20citation%20graphs%2C%20formatted) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-research&title=x402-research%3A%20Scholarly%20search%20over%20arXiv%2C%20Crossref%2C%20and%20Semantic%20Scholar%3A%20papers%2C%20citation%20graphs%2C%20formatted)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-research` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-research/issues) or [start a discussion](https://github.com/nirholas/x402-research/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-research)](https://github.com/nirholas/x402-research/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
