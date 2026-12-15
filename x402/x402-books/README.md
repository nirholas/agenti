# x402-books

x402-books is a TypeScript Express service that lets an AI agent search books and buy the full text of a public-domain book, paying per request with x402 micropayments in USDC on Base or Solana. `GET /search` ($0.001) queries OpenLibrary and marks which results can be bought; `GET /read/:gutenbergId` ($0.01) returns the whole Project Gutenberg text with the licence boilerplate stripped, split into chapters of markdown with word counts, in the 200 body. Both data sources are keyless and called live on every request; there is no fixture mode.

## Quickstart

```bash
git clone https://github.com/nirholas/x402-books
cd x402-books
npm install
cp .env.example .env    # optional, see the Solana note below
npm run dev             # http://localhost:4025

# unpaid: a 402 with both rails
curl -s "http://localhost:4025/search?q=frankenstein&limit=2" | jq

# paid, from an agent wallet funded with Base Sepolia USDC (https://faucet.circle.com)
PRIVATE_KEY=0xYourTestKey npm run client
```

Requires Node `^22.20.0 || >=24.5.0`.

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /search?q=&author=&limit=` | $0.001 | Editions with authors, first publication year, subjects, cover, OpenLibrary `ebookAccess` and, where Project Gutenberg has the text, `gutenberg.readPath`. `q` is 1 to 200 characters, `limit` 1 to 20 (default 10) |
| `GET /read/:gutenbergId` | $0.01 | The whole book: title, authors, languages, subjects, `frontMatter`, and `chapters[]` each with `title`, `markdown`, `wordCount`. `gutenbergId` is a Project Gutenberg ebook number (1 to 7 digits, e.g. 84 for Frankenstein) |
| `GET /` | free | Service descriptor (JSON) or landing page (for `Accept: text/html`) |
| `GET /health`, `GET /.well-known/x402` | free | Liveness, discovery manifest |

Chapters are found by standalone heading lines such as `Chapter 4`, `Letter 1`, `Part`, `Book`, `Canto`, `Act`, `Scene` or `Volume`. A text with none of these comes back as a single chapter titled "Full text". Full reference: [docs/api.md](docs/api.md), [openapi.json](openapi.json), [skill.md](skill.md).

## What the 402 asks for

An unpaid request returns `402` with an `accepts` array for both rails: scheme `exact`, USDC with 6 decimals (so $0.001 is `1000` and $0.01 is `10000` base units), `maxTimeoutSeconds` 120.

| Rail | Network | How to change |
|---|---|---|
| EVM | `base-sepolia` | `NETWORK=base` for Base mainnet |
| Solana | **`solana` (mainnet) when `SOLANA_NETWORK` is unset or `mainnet-beta`, including with the shipped `.env.example`** | `SOLANA_NETWORK=devnet` for `solana-devnet` |

Both rails share one facilitator, `FACILITATOR_URL`, default `https://x402.org/facilitator`. That facilitator lists only test networks (checked 2026-12-10), so the default Solana mainnet entry cannot be verified by it. Use `SOLANA_NETWORK=devnet` with the default facilitator, or point `FACILITATOR_URL` at one that supports the networks you enable. The Solana fee payer defaults to the x402.org facilitator's sponsor (`SOLANA_FEE_PAYER` overrides it), so a payer needs USDC but no SOL.

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | suite demo addresses | Where USDC goes. Set your own to receive it. |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, mainnet | See above |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | One facilitator for both rails |
| `SOLANA_FEE_PAYER`, `SOLANA_RPC_URL` | facilitator sponsor, public mainnet RPC | Fee payer and RPC for the browser Solana checkout (`/api/x402-checkout`) |
| `OPENLIBRARY_BASE_URL`, `GUTENDEX_BASE_URL`, `GUTENBERG_BASE_URL` | the public hosts | Point an upstream at a mirror |
| `BOOKS_USER_AGENT`, `BOOKS_TIMEOUT_MS` | `x402-books/0.1 (+repo URL)`, `30000` | Identify yourself to upstreams, bound each upstream request |
| `PUBLIC_BASE_URL`, `PORT` | derived from the request, `4025` | Base URL in the 402 `resource` field, listen port |

## Known limitations

- **Payment settles before the request is validated.** The paywall settles USDC and only then runs the handler (`src/payments.ts`, `facilitatorSettle` then `next()`). A `GET /search` with a missing `q`, an out-of-range `limit` or an over-long `author` is charged $0.001 and answered with a 400. A `GET /read/:id` for a non-numeric id (400), an ebook with no plain-text edition (404) or an upstream outage (502) is charged $0.01. There is no refund path. Search first, and read only ids that came back with `gutenberg.available: true`.
- **Title matching is fuzzy.** `gutenberg.readPath` is matched by normalised title between OpenLibrary and Gutendex (exact, then prefix), so a match can point at a different edition or a similarly titled book.
- **Chapter splitting is heuristic.** Books whose headings do not match the patterns above, or that use the same words inside the text on a line by themselves, split imperfectly.
- **Public domain in the USA only.** The `rights` field of every book says so. Texts are fetched from Project Gutenberg on each request; nothing is cached.
- **No automated tests** are included.

## FAQ

### What does x402-books sell?
Two things: book search results ($0.001) and the complete cleaned text of a public-domain book ($0.01). Both come back in the response body, so there is no later download.

### Where does the text come from?
Project Gutenberg plain text (`cache/epub/<id>/pg<id>.txt`, with two fallbacks), cleaned by removing the licence header and footer between the `*** START OF` and `*** END OF` markers. Metadata comes from Gutendex or, if it is down, the per-book RDF record. Search comes from OpenLibrary.

### Do I need an API key?
No. OpenLibrary, Gutendex and Project Gutenberg are used without keys. If an upstream fails you get a 502, not invented data. The upstreams ask clients to identify themselves, so set `BOOKS_USER_AGENT` with a real contact if you deploy it.

### How do I find a book id to buy?
Call `/search` and use `editions[].gutenberg.gutenbergId` or the ready-made `readPath`. You can also use any Project Gutenberg ebook number directly.

### Which payment networks work?
USDC on Base (`base-sepolia` default, `base`) and USDC on Solana (`solana` or `solana-devnet`), chosen by the client from `accepts`. Check the facilitator note above before enabling Solana mainnet.

### What happens if I pay for a book that does not exist?
The payment settles first, then the server answers 404. Use `/search` to get valid ids.

### How does an AI agent use it?
Read [skill.md](skill.md) or `GET /.well-known/x402`, then call the routes with an x402 client. [examples/agent-client.ts](examples/agent-client.ts) does a paid call and [examples/mcp-tool.md](examples/mcp-tool.md) wraps both routes as MCP tools.

## Docs

Site: **https://nirholas.github.io/x402-books/** ([tutorial](docs/tutorial.md), [API](docs/api.md), [agents](docs/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

Support: nichxbt@gmail.com, or [open an issue](https://github.com/nirholas/x402-books/issues).

## License

Apache-2.0, see [LICENSE](LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-books&type=Date)](https://www.star-history.com/#nirholas/x402-books&Date)

<!-- three.ws:growth -->
## Support the project

If x402-books saves you time, **[star it on GitHub](https://github.com/nirholas/x402-books)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-books%3A%20Agents%20buy%20clean%2C%20chaptered%20full-text%20public-domain%20books%3A%20OpenLibrary%20search%2C%20Gutenberg%20delivery&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-books) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-books%3A%20Agents%20buy%20clean%2C%20chaptered%20full-text%20public-domain%20books%3A%20OpenLibrary%20search%2C%20Gutenberg%20delivery%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-books) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-books) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-books&t=x402-books%3A%20Agents%20buy%20clean%2C%20chaptered%20full-text%20public-domain%20books%3A%20OpenLibrary%20search%2C%20Gutenberg%20delivery) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-books&title=x402-books%3A%20Agents%20buy%20clean%2C%20chaptered%20full-text%20public-domain%20books%3A%20OpenLibrary%20search%2C%20Gutenberg%20delivery)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-books` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-books/issues) or [start a discussion](https://github.com/nirholas/x402-books/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-books)](https://github.com/nirholas/x402-books/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
