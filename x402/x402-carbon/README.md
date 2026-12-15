# x402-carbon

x402-carbon is a TypeScript Express service that reports the current Great Britain grid carbon intensity and finds the lowest-carbon time window to run a deferrable job, charging $0.001 or $0.002 in USDC per call over x402 (HTTP 402) on Base or Solana.

`GET /now` returns gCO2/kWh with its index band, the generation mix and low-carbon, renewable and fossil shares, national or for one region by postcode outward code. `POST /best-window` slides a window of your job length across the next 48 hours of forecast and returns the best start, the saving against starting now, up to three non-overlapping runners-up, the worst window, the full half-hourly curve and a one-sentence recommendation. Both attach the wind speed, solar radiation and cloud cover behind the curve.

**What is real and what is not.** Both upstreams are live and keyless: the [UK Carbon Intensity API](https://carbonintensity.org.uk) (National Grid ESO) and [Open-Meteo](https://open-meteo.com). There are no fixtures and no API keys. Coverage is Great Britain only; there is no data for any other country. The service adds the window search, the arithmetic and the weather context, it does not own the data. Regional figures are forecast only (the grid operator does not meter intensity per region).

## Install and run

Needs Node `^22.20.0 || >=24.5.0`.

```bash
git clone https://github.com/nirholas/x402-carbon && cd x402-carbon
npm install
npm run dev              # http://localhost:4025, no configuration needed
```

Without a payment header you get the `402` challenge listing both rails:

```bash
curl -i "http://localhost:4025/now?postcode=SW1A"
curl -i -X POST http://localhost:4025/best-window -H 'content-type: application/json' \
  -d '{"durationMinutes":120,"postcode":"M1"}'
```

The full paid flow from a Base Sepolia wallet holding test USDC ([faucet](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... npm run client
```

## Payment requirements

`GET /now` costs `$0.001` (1000 atomic USDC) and `POST /best-window` costs `$0.002` (2000). An unpaid request gets `402` with `x402Version: 1`, scheme `exact`, `maxTimeoutSeconds: 120` and one `accepts` entry per rail. Read from `src/payments.ts`:

| Rail | Network (default) | Facilitator | Override |
|---|---|---|---|
| EVM | `base-sepolia` (testnet) | `https://x402.org/facilitator` | `NETWORK=base`, `FACILITATOR_URL` |
| Solana | `solana` (**mainnet**) | the same `FACILITATOR_URL` | `SOLANA_NETWORK=devnet` |

The two rails do not default alike. Base starts on testnet, but Solana starts on mainnet, and only the exact value `devnet` switches it to `solana-devnet`. A fresh install therefore accepts real Solana USDC. `payTo` defaults to the x402 Suite's public addresses (`PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS`), and the server prints a note while they are in use. On Solana the fee payer is a fixed sponsor account (`SOLANA_FEE_PAYER` overrides it), so a payer needs USDC but no SOL. Payment settles before the route handler runs.

## API

| Route | Price | What you get back |
|---|---|---|
| `GET /now?postcode=` | $0.001 | Intensity, index, generation mix, shares, weather |
| `POST /best-window` | $0.002 | Best window, runners-up, worst window, forecast curve, recommendation |
| `GET /` | free | JSON service info (HTML for browsers) |
| `GET /health` | free | `{status, uptime}` |
| `GET /.well-known/x402`, `GET /skill.md`, `GET /openapi.json` | free | Discovery manifest, agent skill file, OpenAPI spec |

`POST /best-window` body, all optional: `durationMinutes` (30 to 1440, default 60, rounded up to half-hour slots), `postcode` (UK outward code such as `SW1A`, `M1`, `EH1`), `notBefore` and `notAfter` (ISO-8601; the span must hold the job and the forecast horizon is 48 hours). Field-level reference: [docs/api.md](docs/api.md), [skill.md](skill.md), [openapi.json](openapi.json).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4025` | Listen port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | Suite public addresses | Where fees are paid |
| `NETWORK` | `base-sepolia` | EVM network (`base` for mainnet) |
| `SOLANA_NETWORK` | `mainnet-beta` | Anything but `devnet` means Solana mainnet |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Verifies and settles both rails |
| `SOLANA_FEE_PAYER` | built-in sponsor account | Fee payer on the Solana rail |
| `PUBLIC_BASE_URL` | request host | Base of the `resource` URL in the 402 |

## FAQ

### What is x402-carbon?

A pay-per-call HTTP service for carbon-aware scheduling. An agent that can delay a batch job, training run or EV charge asks `POST /best-window` when to start, or asks `GET /now` how clean the grid is at this moment, and pays a fraction of a cent in USDC per answer. No account or API key is involved.

### Which countries does it cover?

Great Britain only (National Grid ESO's territory), with 14 distribution regions plus England, Scotland, Wales and GB aggregates. A postcode outward code selects the region; omit it for the national figure. Every response states its coverage.

### Where does the data come from?

Live calls to the UK Carbon Intensity API for intensity, mix and the 48-hour forecast, and to Open-Meteo for wind, solar and cloud context. Each upstream call is retried once on a network error or a 5xx. If Open-Meteo is down the carbon data is still returned and `weather.status` explains the gap. If the carbon API is down the request fails with `502 upstream_error`.

### How does `/best-window` choose the time?

It takes the half-hourly forecast, slides a window of `ceil(durationMinutes / 30)` slots across it, keeps windows that fit between `notBefore` and `notAfter`, and ranks them by mean intensity. The winner is returned with its saving against the current slot; runners-up are the next-best windows that do not overlap it. When the grid is already under 20 gCO2/kWh, or deferring saves under 10 gCO2/kWh or 5%, the recommendation says to run now.

### Which networks do I pay on, and which are real money?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) or Solana (`solana` mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). The client picks the rail from the `accepts` array. For a safe first run set `SOLANA_NETWORK=devnet` and pay on Base Sepolia.

### Am I charged when a request is rejected?

Yes. The `402` challenge comes before any validation, and the payment settles before the handler runs, so a bad postcode (`400 invalid_postcode`, `400 unknown_postcode`), a bad `durationMinutes`, a span too short for the job (`window_too_short`, `no_window_available`) or an upstream failure (`502 upstream_error`) is charged. The comment above `sendError` in `src/server.ts` says "nothing settles on 4xx/5xx", which is not what the middleware does. Validate postcodes and durations on your side first.

### Does it have a test suite?

No. `npm run typecheck` runs `tsc --noEmit`, and `npm run client` exercises the paid flow against a local server.

## More

Agent-facing docs: [skill.md](skill.md), `GET /.well-known/x402` on a running server, [examples/mcp-tool.md](examples/mcp-tool.md), [examples/curl.md](examples/curl.md). Docs site: [nirholas.github.io/x402-carbon](https://nirholas.github.io/x402-carbon/) ([tutorial](https://nirholas.github.io/x402-carbon/tutorial.md), [API](https://nirholas.github.io/x402-carbon/api.md), [agents](https://nirholas.github.io/x402-carbon/agents.md)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite). Contact: nichxbt@gmail.com.

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-carbon&type=Date)](https://www.star-history.com/#nirholas/x402-carbon&Date)

<!-- three.ws:growth -->
## Support the project

If x402-carbon saves you time, **[star it on GitHub](https://github.com/nirholas/x402-carbon)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-carbon%3A%20Grid%20carbon%20intensity%20now%20and%20best-window%20scheduling%3A%20keyless%20live%20data%20for%20green%20agents%2C%20paid%20with&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-carbon) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-carbon%3A%20Grid%20carbon%20intensity%20now%20and%20best-window%20scheduling%3A%20keyless%20live%20data%20for%20green%20agents%2C%20paid%20with%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-carbon) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-carbon) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-carbon&t=x402-carbon%3A%20Grid%20carbon%20intensity%20now%20and%20best-window%20scheduling%3A%20keyless%20live%20data%20for%20green%20agents%2C%20paid%20with) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-carbon&title=x402-carbon%3A%20Grid%20carbon%20intensity%20now%20and%20best-window%20scheduling%3A%20keyless%20live%20data%20for%20green%20agents%2C%20paid%20with)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-carbon` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-carbon/issues) or [start a discussion](https://github.com/nirholas/x402-carbon/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-carbon)](https://github.com/nirholas/x402-carbon/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
