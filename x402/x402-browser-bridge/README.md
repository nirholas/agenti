# x402-browser-bridge

x402-browser-bridge is a TypeScript Express service and library that turns a website flow declared in YAML into a paid API: a headless Puppeteer browser runs the click path, and the extracted data, screenshots and a signed step log come back in the response. Each run is paid in USDC over x402 on Base or Solana ($0.05 by default, set per flow). The bundled flows drive only pages this repository serves, so it is a framework to build on, not a hosted scraper.

## Quickstart

Requires Node 22.20 or newer (or 24.5+). `npm install` downloads Chromium for Puppeteer.

```bash
git clone https://github.com/nirholas/x402-browser-bridge && cd x402-browser-bridge
npm install
cp .env.example .env
npm run dev                          # http://localhost:4034
```

List the flows for free:

```bash
curl -s localhost:4034/flows | jq '.flows[] | {route, price, inputs: (.inputs|keys)}'
```

```json
{ "route": "POST /run/demo-booking", "price": "$0.05", "inputs": ["date", "email", "name", "partySize"] }
{ "route": "POST /run/demo-catalog", "price": "$0.05", "inputs": ["query"] }
```

Read the 402 challenge for a run, no wallet needed:

```bash
curl -s -X POST localhost:4034/run/demo-catalog -H 'content-type: application/json' -d '{"query":"bolt"}' | jq '.accepts[] | {network, payTo, maxAmountRequired}'
```

Pay it with the example client (a throwaway Base Sepolia key funded with free test USDC from [faucet.circle.com](https://faucet.circle.com)):

```bash
PRIVATE_KEY=0x... npm run client
```

If Chromium is not installed (a bare container), `/health` reports `browserAvailable: false` and a paid attempt gets a free 503. Install one and set `PUPPETEER_EXECUTABLE_PATH`.

## Terms of service: read this first

**Automating a website you do not own or have permission to automate may breach its terms of service, and in some jurisdictions may break the law.** This is a tool for driving browsers. It does not know, and cannot check, whether you are allowed to drive a particular one.

Before you point a flow at a site that isn't yours:

- **Read its terms of service.** Most sites explicitly prohibit automated access, scraping, or account use by non-humans. A ToS prohibition is a contract term, and breaching it can be a contract breach regardless of how you technically accessed the site.
- **Check `robots.txt` and any published API terms.** If there's an API, use the API. A bridge is for sites that don't have one: not for routing around one you'd rather not pay for.
- **Never bridge an authenticated session you don't own.** Automating someone else's account with their password is a different and much more serious category of problem, and computer-misuse statutes (CFAA in the US, the Computer Misuse Act in the UK, and equivalents elsewhere) can apply.
- **Don't circumvent access controls.** CAPTCHAs, rate limits, bot detection, and paywalls exist to say no. Defeating them is not a technical detail.
- **Respect personal data.** Anything you extract about identifiable people brings GDPR/CCPA obligations along with it, whoever's site it came from.
- **Reselling a paid bridge makes it worse, not better.** Charging $0.05 per run of someone else's site converts a ToS issue into a commercial one, and you will be the party doing the charging.

**The flows bundled with this repository target pages this repository serves itself** (`public/demo/`). No third-party site is automated by anything shipped here. That was a deliberate choice, and it's the model to copy: bridge your own systems, or systems you've been given written permission to bridge.

If you deploy this, **you** are the operator, and the legality of every flow it serves is yours. Flows carry an `authorized: true` marker for the author to assert that permission exists; it's informational, and it does not transfer responsibility to anyone else.

---

## Routes

| Route | Price | Returns |
| --- | --- | --- |
| `POST /run/:flow` | the flow's `price` (`$0.05` in both bundled flows) | `{ run: { payload: { status, extracted, screenshots, steps }, signature, algorithm }, flow, paidWith }` |
| `GET /flows` | free | Every flow: inputs, extracted fields, price, `allowHosts`, `timeoutMs`, load errors |
| `POST /verify` | free | `{ payload, signature }` in, `{ valid }` out |
| `GET /health` | free | Rails, flow count, `browserAvailable` |
| `GET /.well-known/x402`, `GET /skill.md` | free | Price sheet with per-flow schemas, agent instructions |

Adding a YAML file to `FLOWS_DIR` adds a priced route, with no code change. A flow file that fails to parse is skipped and listed under `loadErrors`, it does not stop the server. Full reference: [docs/api.md](docs/api.md).

## A flow

```yaml
name: demo-booking
description: Book a table on a site that has no API.
price: "$0.05"

allowHosts: [localhost, 127.0.0.1]     # the security boundary. Required.
authorized: true
authorizationNote: The target page is served by this repository.

inputs:
  name:  { type: string, required: true }
  email: { type: string, required: true, pattern: '[^@\s]+@[^@\s]+\.[^@\s]+' }
  date:  { type: string, required: true, pattern: '\d{4}-\d{2}-\d{2}' }
  partySize: { type: string, default: "2", pattern: '1|2|4|6|8' }

steps:
  - goto: "{{baseUrl}}/demo/booking.html"
  - type:   { selector: "#name",  value: "{{inputs.name}}" }
  - type:   { selector: "#email", value: "{{inputs.email}}" }
  - type:   { selector: "#date",  value: "{{inputs.date}}" }
  - select: { selector: "#party", value: "{{inputs.partySize}}" }
  - screenshot: form
  - click: "#submit"
  - waitFor: "#confirmation:not([hidden])"
    timeoutMs: 8000
  - screenshot: confirmation

extract:
  reference: { selector: "#reference" }
  table:     { selector: "#table" }
  errorMessage: { selector: "#error:not([hidden])", optional: true }
```

Steps: `goto` · `click` · `type` · `select` · `press` · `waitFor` · `waitForText` · `wait` · `scroll` · `screenshot`. One action per step, each with an optional `label`, `timeoutMs` and `optional: true`.

**A flow cannot execute arbitrary JavaScript.** Templating is `{{inputs.x}}` and `{{baseUrl}}`: no expressions, no calls. Adding a flow is a config change with a reviewable diff.

## Payment behaviour

1. `POST /run/:flow` with no `X-PAYMENT` header answers 402 with one `accepts` entry per enabled rail. It does this for any flow name, including one that does not exist, so a client can discover the price and input schema.
2. With an `X-PAYMENT` header, the service first runs the checks that can reject the request offline, and nothing is settled if one fails: unknown flow (404 `FLOW_NOT_FOUND`), inputs that fail the flow's types or patterns (400 `INVALID_INPUT`), a non-optional `goto` whose rendered URL is outside the flow's `allowHosts` plus `EXTRA_ALLOW_HOSTS` (422 `FLOW_BLOCKED`), and no usable browser (503 `BROWSER_UNAVAILABLE`).
3. Otherwise the rail's facilitator verifies and settles, then the browser runs. The receipt is in `X-PAYMENT-RESPONSE`.

**A run that fails after settlement is a paid 200 with `status: "failed"`, not a refund.** The record carries the step that broke, a `failure` screenshot and whatever the page said, which is often the real answer ("no tables available"). Failures the service cannot know about in advance (a selector that is absent, a site that changed, a timeout) land here.

| Rail | Default network | Variables | Facilitator default |
| --- | --- | --- | --- |
| EVM | `base-sepolia` (`NETWORK=base` for mainnet) | `PAY_TO_ADDRESS` | `FACILITATOR_URL`, `https://x402.org/facilitator` |
| Solana | `solana` mainnet (`SOLANA_NETWORK=devnet` for devnet) | `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` | `SOLANA_FACILITATOR_URL`, `https://facilitator.payai.network` |

Both pay-to addresses default to the public receive addresses of the x402 suite, so payments go to the suite's wallets until you set your own. Three defaults to know before you leave the demo setup (facilitator `/supported` lists checked on 2026-12-10, re-check with `curl <facilitator>/supported`):

- The default EVM facilitator lists test networks only. For `NETWORK=base` set `FACILITATOR_URL=https://facilitator.payai.network`, which lists `base` and `solana`.
- The Solana rail defaults to mainnet, but `SOLANA_FEE_PAYER` defaults to the devnet sponsor `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`. For `solana` mainnet set `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`. Only the value `devnet` changes `SOLANA_NETWORK`, so `mainnet-beta` (as in `.env.example`) is the same as unset.
- `SIGNING_SECRET` falls back to a public development secret (an empty value counts as unset). Run records signed with it prove nothing: anyone can forge one that `/verify` accepts. Set your own before you rely on a record.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4034` | HTTP port |
| `FLOWS_DIR` | `flows` | Directory of flow YAML files |
| `PUBLIC_BASE_URL` | request host | Base URL for the 402 `resource` field and for `{{baseUrl}}` in flows |
| `EXTRA_ALLOW_HOSTS` | none | Comma-separated hosts allowed in every flow, on top of each flow's `allowHosts` |
| `HEADLESS` | `true` | Run Chromium headless |
| `PUPPETEER_EXECUTABLE_PATH` | Puppeteer's download | Use an installed Chromium |
| `SIGNING_SECRET` | public dev secret | HMAC key for run records |

With a public `PUBLIC_BASE_URL` the bundled demo flows (which allow only `localhost` and `127.0.0.1`) answer `422 FLOW_BLOCKED`. Set `EXTRA_ALLOW_HOSTS` to your host, or serve your own flows. The payment variables are in the table above.

## Use it as a library

```ts
import { loadFlows, validateInputs, FlowRunner } from "x402-browser-bridge";

const { flows } = loadFlows("flows");
const runner = new FlowRunner({ baseUrl: "https://example.test" });

const flow = flows.get("demo-booking")!;
const result = await runner.run(flow, validateInputs(flow, {
  name: "Ada", email: "ada@example.com", date: "2026-09-01", partySize: "4",
}));

result.status;      // "completed" | "failed"
result.extracted;   // { reference: "DB-1FLISL", table: "T07", ... }
result.screenshots; // { form: "<base64>", confirmation: "<base64>" }
result.steps;       // per-step log with timings
```

One Chromium is shared across runs, and each run gets a fresh incognito context, so cookies and storage do not carry over between callers. `blockedGoto(flow, inputs, baseUrl, extraAllowHosts)` is the allowlist preflight the server uses. The npm release (0.1.0) predates it, so use the repository source for that function.

## Safety model

1. **Declarative flows.** No `eval`, no script injection, no dynamic selectors. Templating is `{{inputs.x}}` and `{{baseUrl}}` only.
2. **Per-flow host allowlist.** `allowHosts` is required. Main-frame navigations (including an off-site redirect after a click) to any other host are aborted at the request-interception layer, and a `goto` to one fails the step. Subresource, XHR and iframe requests are not blocked by this layer, so the allowlist limits where the browser navigates, not every request a page makes.
3. **Budgets.** Whole-run `timeoutMs` (default 60 s, hard cap 180 s), per-step timeouts, at most 60 steps, and a 128 KB request body limit.

Inputs are validated against the flow's types and patterns before payment. The step log shortens `type` values to 24 characters, but `select` details are logged in full and `run.payload.inputs` echoes the validated inputs, so treat a run record as containing what the caller sent.

## Real backend and API keys

No API keys. The only external dependency is Chromium. The demo flows run a real browser against real pages served by this repo (`public/demo/`). Nothing is stubbed. The service is stateless: no database, and no run history is kept.

## For AI agents

- [skill.md](skill.md): the agent-facing contract (routes, prices, run-record schema, error codes).
- `GET /.well-known/x402`: machine-readable manifest with per-flow input and output schemas.
- [openapi.json](openapi.json): OpenAPI 3.1 including the 402 response.
- [examples/mcp-tool.md](examples/mcp-tool.md): exposing flows as Claude tools, including handing screenshots to a vision model.
- Site: https://nirholas.github.io/x402-browser-bridge/ ([tutorial](https://nirholas.github.io/x402-browser-bridge/tutorial), [API](https://nirholas.github.io/x402-browser-bridge/api), [for agents](https://nirholas.github.io/x402-browser-bridge/agents)). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## FAQ

### What is x402-browser-bridge?

A framework that makes a website flow with no API (fill a form, press submit, read the confirmation) callable as one paid HTTP request. You describe the flow in YAML, the service drives Chromium through it, and the caller pays per run in USDC over x402 without an account or key.

### How do I add a flow?

Drop a YAML file in `flows/` (or `FLOWS_DIR`) with a `name`, `price`, a required `allowHosts` list, `inputs`, `steps` and optional `extract`. It becomes `POST /run/<name>` on the next start, and it appears in `GET /flows` and the 402 schema. See the example above and `flows/demo-booking.yaml`.

### Does it run arbitrary JavaScript or scrape any site?

No JavaScript: steps are a fixed set of actions and templating has no expressions. It will drive any site a flow names, but only navigations to that flow's `allowHosts` are permitted, and whether you may automate a site is your responsibility, see the terms-of-service section.

### What does a run cost, and on which networks?

`$0.05` by default, set per flow with `price: "$0.05"`, as USDC on Base (`base-sepolia` by default) or Solana (`solana` mainnet by default). Each 402 lists both rails and the client picks. `/flows`, `/verify` and `/health` are free.

### Am I charged if the run fails?

Not for an unknown flow, bad inputs, a navigation the flow forbids, or a missing browser, when the request carries a payment header: those are refused before settlement. A run that starts and then fails (for example a missing selector or a timeout) has already been paid for, and comes back as a 200 with `status: "failed"`, the failing step and a screenshot. There is no refund.

### How do I check a run record is genuine?

POST the `payload` and `signature` to `/verify`. It recomputes the HMAC-SHA256 with the server's `SIGNING_SECRET`, so only the operator can confirm a record, and only if the operator set a private secret. With the default public secret a record proves nothing.

### Can I run it in production?

Yes, with these set: your own `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS`, a facilitator that lists your networks (see Payment behaviour), `SOLANA_FEE_PAYER` for Solana mainnet, a private `SIGNING_SECRET`, `PUBLIC_BASE_URL`, and `EXTRA_ALLOW_HOSTS` if the bundled demo flows should work on that host. Give Chromium memory (in Docker, `--shm-size=1gb`) and put a queue in front: every run is a real page load.

### Does it work with Claude, MCP or other agents?

Any x402 client can pay it. [examples/mcp-tool.md](examples/mcp-tool.md) shows wrapping a flow as a tool, and the repo ships a Claude Code plugin under `plugins/`.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-browser-bridge&type=Date)](https://www.star-history.com/#nirholas/x402-browser-bridge&Date)

<!-- three.ws:growth -->
## Support the project

If x402-browser-bridge saves you time, **[star it on GitHub](https://github.com/nirholas/x402-browser-bridge)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-browser-bridge%3A%20Framework%20that%20turns%20any%20website%20flow%20into%20an%20x402-paid%20API%3A%20declare%20a%20flow%20in%20YAML%2C%20Puppeteer&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-browser-bridge) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-browser-bridge%3A%20Framework%20that%20turns%20any%20website%20flow%20into%20an%20x402-paid%20API%3A%20declare%20a%20flow%20in%20YAML%2C%20Puppeteer%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-browser-bridge) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-browser-bridge) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-browser-bridge&t=x402-browser-bridge%3A%20Framework%20that%20turns%20any%20website%20flow%20into%20an%20x402-paid%20API%3A%20declare%20a%20flow%20in%20YAML%2C%20Puppeteer) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-browser-bridge&title=x402-browser-bridge%3A%20Framework%20that%20turns%20any%20website%20flow%20into%20an%20x402-paid%20API%3A%20declare%20a%20flow%20in%20YAML%2C%20Puppeteer)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-browser-bridge` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-browser-bridge/issues) or [start a discussion](https://github.com/nirholas/x402-browser-bridge/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-browser-bridge)](https://github.com/nirholas/x402-browser-bridge/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
