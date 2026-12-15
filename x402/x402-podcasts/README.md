# x402-podcasts

x402-podcasts is a TypeScript Express service that searches the Podcast Index for shows and returns each show's newest episode, and resolves a single episode to its audio (enclosure) and transcript URLs, charging $0.002 per call in USDC over x402 (HTTP 402) on Base or Solana. It is a demo with a keyed upstream: it serves a three-show fixture set unless you supply free Podcast Index credentials.

`GET /search?q=` returns matching shows (title, author, description, feed URL, artwork, categories, episode count, language, whether the feed has a Podcasting 2.0 value block), each with its latest episode. `GET /episode/:id` returns one episode: `enclosureUrl`, type and byte length, duration, season and episode numbers, transcripts, GUID.

**Fixtures by default.** With no `PODCAST_INDEX_KEY` and `PODCAST_INDEX_SECRET` the server returns three hard-coded shows (Podcasting 2.0, Linux Unplugged, The Changelog) with one episode each, labelled `source: "fixture"` in every response and on `GET /` and `GET /health`. A query that matches none of them returns all three rather than an empty list. The three shows are real podcasts, but their episode records are samples written for the demo, and one fixture audio URL is a truncated stub, so do not treat fixture audio or transcript links as playable. With both variables set, every call goes to the live [Podcast Index API](https://podcastindex.org) and responses say `source: "podcastindex-live"`.

## Install and run

Needs Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-podcasts && cd x402-podcasts
npm install
cp .env.example .env     # optional, every value has a default
npm run dev              # http://localhost:4028
```

Without a payment header you get the `402` challenge listing both rails:

```bash
curl -i 'http://localhost:4028/search?q=podcasting%202.0'
```

The paid flow from a Base Sepolia wallet holding test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... Q="podcasting 2.0" npm run client
```

## Payment requirements

Both paid routes cost `$0.002` (2000 atomic USDC). An unpaid request gets `402` with `x402Version: 1`, scheme `exact`, `maxTimeoutSeconds: 60` and one `accepts` entry per rail. Read from `src/payments.ts`:

| Rail | Network (default) | Facilitator (default) | Override |
|---|---|---|---|
| EVM | `base-sepolia` (testnet) | `https://x402.org/facilitator` | `NETWORK=base`, `FACILITATOR_URL` |
| Solana | `solana` (**mainnet**) | `https://facilitator.payai.network` | `SOLANA_NETWORK=devnet`, `SOLANA_FACILITATOR_URL` |

The rails do not default alike: Base starts on testnet, Solana starts on mainnet, and only the exact value `devnet` switches it. `payTo` defaults to the x402 Suite's public receive addresses (`PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS`). The Solana fee payer is a built-in PayAI sponsor account (`SOLANA_FEE_PAYER` overrides it), so a payer needs USDC but no SOL. The paid routes are mounted after the free ones, and payment settles before the route handler runs.

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /search?q=&max=` | $0.002 | Shows plus newest episode each, with a `receipt` |
| `GET /episode/:id` | $0.002 | One episode with audio and transcript URLs, with a `receipt` |
| `GET /` | free | Service card: rails, data source, fixture episode ids |
| `GET /health` | free | `{ok, uptime, source}` |
| `GET /skill.md`, `GET /.well-known/x402`, `GET /openapi.json` | free | Agent skill file, discovery manifest, OpenAPI spec |

`q` is required and at most 200 characters. `max` defaults to 5 and is clamped to 1 to 20; a non-numeric `max` is a 400. `:id` must be a positive integer (the `episodeId` from a search result). Field reference: [docs/api.md](docs/api.md), [skill.md](skill.md), [openapi.json](openapi.json).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4028` | Listen port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | Suite public receive addresses | Where fees are paid |
| `NETWORK`, `SOLANA_NETWORK` | `base-sepolia`, `solana` (mainnet) | Payment networks |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL`, `SOLANA_FEE_PAYER` | x402.org, PayAI, PayAI sponsor | Facilitators and fee payer |
| `PODCAST_INDEX_KEY`, `PODCAST_INDEX_SECRET` | unset (fixtures) | Both required for live data |
| `PUBLIC_BASE_URL` | request host | Base of the `resource` URL in the 402 |

## FAQ

### What is x402-podcasts?

A pay-per-call HTTP service for podcast lookup. An agent searches for shows on a topic, gets each show's newest episode, then resolves one episode to its audio file and any transcript files, paying $0.002 per call in USDC. The buyer needs no account and no Podcast Index key.

### Is the data real?

Only with Podcast Index credentials on the server. Without them every response is a fixture, and the `source` field says so. The live upstream is the Podcast Index, an independent open catalogue; keys are free from its signup page. Never present a `fixture` response as a real search result.

### What does a search return, and how many upstream calls does it make?

Up to `max` shows (default 5, ceiling 20), each with its newest episode. In live mode that is one `search/byterm` call plus one `episodes/byfeedid` call per show. If a per-show episode lookup fails, that show is still returned with `latestEpisode: null` and you are still charged.

### Why would I want the transcript URL?

Feeds that publish Podcasting 2.0 transcripts expose them in `transcripts[]` (url and type). Reading a transcript file is far smaller than downloading and transcribing the audio, so use it when it is present. Many episodes have none.

### Which networks do I pay on, and which are real money?

USDC on Base (`base-sepolia` by default) or Solana (`solana` mainnet by default). Set `SOLANA_NETWORK=devnet` for a safe first run. The default `payTo` addresses belong to the suite, not to you, so set your own before charging anyone.

### Am I charged when a request is rejected?

Yes. The unpaid `402` comes first, and a paid request settles before validation, so an empty or over-long `q`, a non-numeric `max`, a non-integer episode id (`400`), an unknown episode (`404 EPISODE_NOT_FOUND`) and any upstream failure (`502`, `504`) are charged. Probing without a payment header is free, but once you attach a payment the money moves before the check, so validate `q`, `max` and the id on the client first.

### Why does Podcast Index auth use SHA-1?

The Podcast Index API defines `Authorization` as SHA-1 of key, secret and a timestamp, so the client has to send it. The secret stays on the server and requests go over HTTPS.

### Does it have a test suite?

No. `npm run build` type-checks with `tsc`, and `npm run client` runs the paid search-then-episode flow against a local server.

## More

Agent-facing docs: [skill.md](skill.md), `GET /.well-known/x402` on a running server, [examples/mcp-tool.md](examples/mcp-tool.md), [examples/curl.md](examples/curl.md). Docs site: [nirholas.github.io/x402-podcasts](https://nirholas.github.io/x402-podcasts/) ([tutorial](https://nirholas.github.io/x402-podcasts/tutorial.md), [API](https://nirholas.github.io/x402-podcasts/api.md), [agents](https://nirholas.github.io/x402-podcasts/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite). Contact: nichxbt@gmail.com.

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-podcasts&type=Date)](https://www.star-history.com/#nirholas/x402-podcasts&Date)

<!-- three.ws:growth -->
## Support the project

If x402-podcasts saves you time, **[star it on GitHub](https://github.com/nirholas/x402-podcasts)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-podcasts%3A%20Podcast%20search%20and%20episode%20intel%20over%20the%20Podcast%20Index%20API%2C%20per%20query&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-podcasts) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-podcasts%3A%20Podcast%20search%20and%20episode%20intel%20over%20the%20Podcast%20Index%20API%2C%20per%20query%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-podcasts) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-podcasts) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-podcasts&t=x402-podcasts%3A%20Podcast%20search%20and%20episode%20intel%20over%20the%20Podcast%20Index%20API%2C%20per%20query) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-podcasts&title=x402-podcasts%3A%20Podcast%20search%20and%20episode%20intel%20over%20the%20Podcast%20Index%20API%2C%20per%20query)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-podcasts` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-podcasts/issues) or [start a discussion](https://github.com/nirholas/x402-podcasts/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-podcasts)](https://github.com/nirholas/x402-podcasts/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
