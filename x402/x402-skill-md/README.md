# x402-skill-md

x402-skill-md is a TypeScript toolkit (a library, a CLI and a small paid Express service) that turns an OpenAPI document into a `skill.md`, the Markdown file an AI agent reads to learn what an HTTP service does, what each call costs in USDC over x402, and on which chains it can pay, and that checks any `skill.md` against 23 rules and returns a fix for every finding. The library and CLI are free and run offline. The service wraps the same two functions behind a per-call x402 paywall ($0.01 to generate, $0.002 to validate) so an agent can use them over HTTP.

## Quickstart

Requires Node 22.20 or newer (or 24.5+).

```bash
npx x402-skill-md generate openapi.json -o skill.md
npx x402-skill-md validate skill.md
npx x402-skill-md rules
```

`validate` prints a verdict, a score and one entry per finding, and exits 0 when the file is conformant, 1 when it has errors (or warnings under `--strict`), and 2 on a usage error:

```
PASS  score 100/100  (0 errors, 0 warnings, 0 infos)
service: x402-skill-md  endpoints: 2  rails: evm + solana

No findings. This document is conformant.
```

It drops straight into CI:

```yaml
- run: npx x402-skill-md validate skill.md --strict
```

As a library:

```bash
npm i x402-skill-md
```

```ts
import { readFile } from "node:fs/promises";
import { openapiToSkillMd, validateSkillMd } from "x402-skill-md";

const { skillMd, warnings } = openapiToSkillMd(
  JSON.parse(await readFile("openapi.json", "utf8")),
  { baseUrl: "https://api.example.com", contact: "ops@example.com" },
);

const report = validateSkillMd(skillMd);
report.valid;            // true when there are zero errors
report.score;            // 100 minus the weight of every finding
report.findings;         // each one has rule, severity, detail, fix and line
```

The library path (`src/parse.ts`, `src/validate.ts`, `src/generate.ts`, `src/spec.ts`) imports only `node:fs` and its own files, so it has no runtime dependencies beyond Node. The npm package may lag this repository, so run from a clone to get the latest behaviour.

## What a `skill.md` is

The file an AI agent reads to learn how to use and pay for an HTTP service in one fetch, with no SDK and no human. It is Markdown, so a model can read it directly, and it has a defined section grammar, so a parser can check it: one H1, a summary paragraph, a service card with a base URL, a `## Payment` section that documents an EVM rail and a Solana rail, one `` ## `METHOD /path` - $price `` section per endpoint with a parameter table and a response example, and an `## Errors` section that mentions the 402.

OpenAPI describes shapes. It does not say what a call costs, in what asset, on which chains, to which address, and for an agent with a wallet and no account that is the information it needs first. Read the normative [specification](docs/spec.md).

## Rules

The validator has 23 rules in three severities (`SM001` to `SM023`, from `src/spec.ts`). `valid` is true when there are no errors, whatever the score. The score is 100 minus the weight of each finding.

| Severity | Count | Examples |
| --- | --- | --- |
| error | 10 | missing H1 (`SM001`), no summary (`SM002`), no base URL (`SM003`), no `## Payment` section (`SM004`), no EVM rail (`SM005`), no Solana rail (`SM006`), no endpoints (`SM007`), bad endpoint heading (`SM008`), no `## Errors` (`SM012`), placeholder text left in (`SM020`) |
| warning | 10 | no response example, no description, undocumented parameters, no 402 in Errors, no manifest link, no contact, no `x402Version`, malformed price, no 402 example, malformed frontmatter |
| info | 3 | no OpenAPI reference, no free routes documented, no data provenance |

Dual rail is an error, not a suggestion: an agent's wallet lives on one chain, so a file that documents only one rail cannot tell half of its readers whether they can pay. `npx x402-skill-md rules`, `GET /rules` and [section 9 of the spec](docs/spec.md) list every rule with its fix.

## Generating from OpenAPI

A price is read from, in order: `x-x402: { price: "$0.001" }` on the operation, the `maxAmountRequired` in a 402 response example (converted from USDC base units), then the `defaultPrice` option. An operation with none of these and no 402 response is treated as free, and anything guessed is reported in `warnings`.

```ts
openapiToSkillMd(doc, {
  baseUrl: "https://api.example.com",   // overrides servers[0].url
  contact: "ops@example.com",           // overrides info.contact.email
  defaultPrice: "$0.001",
  frontmatter: true,                    // emit the YAML block
  rails: [ /* see the warning below */ ],
});
```

The Payment section of the output is built from `rails`, which defaults to `DEFAULT_RAILS` in `src/spec.ts`: `base-sepolia` with `https://x402.org/facilitator`, and Solana mainnet (`solana`) with `https://facilitator.payai.network`, both paying to the public x402 suite receive addresses (`0x40252CFD...2402` and `WwwuGbqH...WwW`). The CLI has no flag for rails, so a file from `npx x402-skill-md generate` names those suite wallets and testnet EVM rail until you edit them. Pass your own `rails` to the library, or `options.rails` in a `POST /generate` body, to document your own addresses and networks.

## The paid service

```bash
git clone https://github.com/nirholas/x402-skill-md
cd x402-skill-md && npm install
npm run dev                   # http://localhost:4029
npm test                      # paywall tests against a local facilitator
```

| Route | Price | Body |
| --- | --- | --- |
| `POST /generate` | $0.01 | An OpenAPI document, or `{ "openapi": {...}, "options": {...} }`. Returns the `skillMd`, `warnings` and a validation report for it |
| `POST /validate` | $0.002 | `text/markdown`, or `{ "skillMd": "..." }`. Returns the full report |
| `GET /rules`, `GET /spec` | free | The rule catalogue as JSON, the specification as Markdown |
| `GET /`, `/health`, `/skill.md`, `/.well-known/x402`, `/openapi.json` | free | Discovery |

Read the 402 for free, no wallet needed:

```bash
curl -s -X POST localhost:4029/validate -H 'content-type: text/markdown' -d '# x' | jq '.accepts[] | {network, payTo, maxAmountRequired}'
```

```json
{ "network": "base-sepolia", "payTo": "0x40252CFDF8B20Ed757D61ff157719F33Ec332402", "maxAmountRequired": "2000" }
{ "network": "solana",       "payTo": "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW", "maxAmountRequired": "2000" }
```

Pay it with the example client (a throwaway Base Sepolia key funded from [faucet.circle.com](https://faucet.circle.com)): `PRIVATE_KEY=0x... npm run client`.

### Payment behaviour

1. A paid route without an `X-PAYMENT` header answers 402 with one `accepts` entry per enabled rail, whatever the body holds.
2. With a header that matches a rail, the service first checks the request. A body that is not an OpenAPI document (`BAD_REQUEST`, `NOT_AN_OPENAPI_DOCUMENT`), options that make generation throw (`GENERATE_FAILED`), and an empty or non-string markdown body (`BAD_REQUEST`) are answered 400 and nothing is verified or settled.
3. Otherwise the rail's facilitator verifies and settles, and the 200 body carries the answer with the receipt in `X-PAYMENT-RESPONSE` and in `receipt`. A non-conformant `skill.md` is a 200 with `valid: false`: that is the report you paid for.

| Rail | Default network | Variables | Facilitator default |
| --- | --- | --- | --- |
| EVM | `base-sepolia` (`NETWORK=base` for mainnet) | `PAY_TO_ADDRESS` | `FACILITATOR_URL`, `https://x402.org/facilitator` |
| Solana | `solana` mainnet (`SOLANA_NETWORK=devnet` for devnet) | `SOLANA_PAY_TO_ADDRESS`, `SOLANA_FEE_PAYER` | `SOLANA_FACILITATOR_URL`, `https://facilitator.payai.network` |

Other variables: `PORT` (default `4029`) and `PUBLIC_BASE_URL` (the base of the `resource` field in the 402, set it behind a proxy). Both pay-to addresses default to the suite's public wallets, so payments go there until you set your own. Three defaults to know before leaving the demo setup (facilitator `/supported` lists checked on 2026-12-10, re-check with `curl <facilitator>/supported`):

- The default EVM facilitator lists test networks only. For `NETWORK=base` set `FACILITATOR_URL=https://facilitator.payai.network`, which lists `base` and `solana`.
- The Solana rail defaults to mainnet, but `SOLANA_FEE_PAYER` defaults to the devnet sponsor `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`. For `solana` mainnet set `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`. The devnet sponsor belongs with `SOLANA_NETWORK=devnet`.
- A rail whose pay-to address is missing or malformed is dropped from the 402 with a warning, and the other keeps working.

There is no upstream API, no key and no state: nothing you post is stored, and the same document always produces the same file (only `generatedAt` changes).

## For AI agents

[skill.md](skill.md) is this service's own contract and a worked example of the format (it validates at 100/100). `GET /.well-known/x402` is the machine-readable price sheet with input and output schemas, `GET /rules` lets an agent self-check before paying, [examples/mcp-tool.md](examples/mcp-tool.md) shows `generate_skill_md` and `validate_skill_md` as MCP tools, and [examples/agent-client.ts](examples/agent-client.ts) runs the whole flow. Docs: [tutorial](docs/tutorial.md), [API reference](docs/api.md), [for agents](docs/agents.md). Site: https://nirholas.github.io/x402-skill-md/ . Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## FAQ

### What is a skill.md?

A Markdown contract an AI agent reads before it calls a paid HTTP service: the service summary, base URL, the EVM and Solana payment rails, every endpoint with its price, parameters and a response example, and the error table. The format is version 1.0 and is defined in [docs/spec.md](docs/spec.md).

### Do I have to pay to use it?

No. The CLI and the library are free and run offline. Only the Express service charges, $0.01 for `/generate` and $0.002 for `/validate`, and it exists so an agent that cannot run `npm install` can make an HTTP call instead. The repository does not name a hosted instance: you run it yourself (`npm run dev`) and the receive addresses are yours to set.

### How does it decide the price of each endpoint?

From `x-x402.price` on the operation, then the amount in a 402 response example, then `defaultPrice`. If none applies and the operation has no 402 response it is documented as free. Every guess is listed in `warnings`, because a wrong price in a published contract is worse than a missing one.

### Does the generated file name my wallet?

Only if you pass `rails`. Without it the file documents the suite's default pay-to addresses on `base-sepolia` and Solana mainnet, with the devnet fee sponsor. The CLI cannot set rails, so edit the Payment table by hand or call the library with your own `rails` array, then validate again.

### What does validate check, and what does it not?

It parses the Markdown and checks it against the 23 rules (structure, both rails, endpoint headings and prices, an Errors section, placeholders). It does not call the service the file describes, check that an address or price is true, or verify a facilitator.

### Am I charged if my request is malformed?

Not when it carries a payment header: a body with no `paths`, an empty or non-string markdown body, or options that make generation fail are rejected with a 400 before the facilitator settles. A request with no header gets the 402 first, so you see the price before anything else.

### Which networks does it accept payment on?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (`solana` by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Each 402 lists both and the client picks. Mainnet Base needs a facilitator that lists `base`, such as `https://facilitator.payai.network`.

### Does it store the documents I send?

No. The service holds no state and writes no files. Generation and validation are pure functions of the request body, which is limited to 2 MB.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-skill-md&type=Date)](https://www.star-history.com/#nirholas/x402-skill-md&Date)

<!-- three.ws:growth -->
## Support the project

If x402-skill-md saves you time, **[star it on GitHub](https://github.com/nirholas/x402-skill-md)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-skill-md%3A%20The%20skill.md%20toolkit%3A%20generate%20and%20validate%20agent-discoverable%20skill%20files%20(the%20agentres.dev&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-md) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-skill-md%3A%20The%20skill.md%20toolkit%3A%20generate%20and%20validate%20agent-discoverable%20skill%20files%20(the%20agentres.dev%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-md) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-md) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-md&t=x402-skill-md%3A%20The%20skill.md%20toolkit%3A%20generate%20and%20validate%20agent-discoverable%20skill%20files%20(the%20agentres.dev) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-skill-md&title=x402-skill-md%3A%20The%20skill.md%20toolkit%3A%20generate%20and%20validate%20agent-discoverable%20skill%20files%20(the%20agentres.dev)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-skill-md` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-skill-md/issues) or [start a discussion](https://github.com/nirholas/x402-skill-md/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-skill-md)](https://github.com/nirholas/x402-skill-md/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
