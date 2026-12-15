# x402-agent-wallet

x402-agent-wallet is a TypeScript spending-policy library and small HTTP daemon for AI agents that pay over x402: it enforces daily budgets, per-request, per-merchant and per-rail caps, allow and block lists and an approval threshold before a payment is signed, and returns HMAC-signed verdicts. It holds no private keys and moves no funds itself: it decides, your payer (for example `x402-fetch`) signs.

```bash
npm install @nirholas/x402-agent-wallet
```

Requires Node `^22.20.0 || >=24.5.0`. Licensed Apache-2.0. Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Quickstart: enforce a policy inside your paying fetch

```ts
import { wrapPayerFetch, PolicyViolationError } from "@nirholas/x402-agent-wallet";
import { createSigner } from "x402-fetch";

const payFetch = wrapPayerFetch(fetch, {
  signer: {
    evm: await createSigner("base-sepolia", process.env.EVM_KEY!),
    svm: await createSigner("solana", process.env.SOLANA_KEY!),
  },
  policy: {
    dailyBudgetUsd: 1,
    perRequestMaxUsd: 0.05,
    perMerchantDailyUsd: { "api.example.com": 0.25 },
    perRailDailyUsd: { solana: 0.5 },
    approvalThresholdUsd: 0.02,
    blockedMerchants: ["evil.example"],
    preferRail: "evm",
  },
  onVerdict: (v) => console.log(v.allowed ? "allow" : `deny: ${v.reason}`),
});

try {
  const res = await payFetch("https://api.example.com/paid");
} catch (err) {
  if (err instanceof PolicyViolationError) console.log("blocked:", err.verdict.reason);
}
```

The check runs while the payment requirement is being chosen, so a blocked payment is never signed and nothing reaches a chain. The merchant is the host you called (`URL.host`, port included), not anything the merchant writes in its 402 body. A settled payment is recorded in the engine's ledger when the 200 carries `X-PAYMENT-RESPONSE`.

```
fetch -> 402 -> choose rail -> policy check -> sign and retry -> 200
                                   |
                                   +-> PolicyViolationError (nothing was signed)
```

The same policy also runs as a daemon when several agents share one budget (below).

## Library API

| export | what it is |
|---|---|
| `wrapPayerFetch(fetch, { signer, policy, onVerdict?, rails? })` | Policy-enforcing paying fetch. `signer` is one signer or `{ evm, svm }`. `policy` is a `WalletPolicy` or a `PolicyEngine`. |
| `PolicyEngine(policy, { ledgerFile?, ephemeral? })` | Evaluator and ledger: `check`, `checkAndLog`, `recordSpend`, `ledger`, `spentTodayUsd`, `railAllowed`, `policyDigest`. |
| `PolicyViolationError`, `NoUsableRailError` | Thrown instead of paying. The first carries the full verdict. |
| `railOf(network)` | `solana*` networks are `"solana"`, everything else `"evm"`. |
| `paywall(routePrices, { service, schemas?, validators? })` | The dual-rail x402 Express middleware the daemon runs on. |
| `sign`, `verify`, `signed`, `canonicalize` | HMAC-SHA256 over canonical JSON. |

`recordSpend` throws if `amountUsd` is negative, NaN or infinite.

### The policy

```jsonc
{
  "dailyBudgetUsd": 1.0,              // total per UTC day
  "perRequestMaxUsd": 0.1,            // hard ceiling on any single payment
  "approvalThresholdUsd": 0.05,       // at or above this, an approvalRef is required
  "perMerchantDailyUsd": { "api.example.com": 0.25 },
  "perRailDailyUsd": { "evm": 0.75, "solana": 0.75 },
  "allowedMerchants": [],             // non-empty means allowlist only
  "blockedMerchants": ["evil.example"],
  "allowedNetworks": ["base-sepolia", "base", "solana", "solana-devnet"],
  "allowedRails": ["evm", "solana"],
  "preferRail": "evm"                 // when the merchant offers both
}
```

Checks run in this order and the first failure is the reason: invalid amount, blocked merchant, not on allowlist, network not allowed, rail not allowed, over per-request max, daily budget, merchant cap, rail cap, then the approval threshold. Only `spend` ledger entries (settled payments) count toward budgets. Budget windows are UTC days.

## The daemon

```bash
git clone https://github.com/nirholas/x402-agent-wallet && cd x402-agent-wallet
npm install
cp .env.example .env
npm run dev                 # listens on PORT, default 4032
npm test                    # 18 tests, no network needed
```

| route | price | what you get |
|---|---|---|
| `POST /policy-check` | **$0.001** | `{ verdict: { payload, signature, algorithm: "HMAC-SHA256" }, paidWith }`. Body: `merchant`, `amountUsd`, optional `resource`, `network`, `rail`, `approvalRef`. |
| `POST /record-spend` | free, `X-Admin-Key` | Ledger entry for a settled payment. |
| `GET /ledger` | free, `X-Admin-Key` | Policy, digest, spend today (total and per rail) and every entry. |
| `GET /policy` | free | Policy in force, its digest, spend today. |
| `POST /verify` | free | `{ payload, signature }` returns `{ valid }`. |
| `GET /health`, `GET /.well-known/x402` | free | Liveness and rails; discovery manifest. |

Try it unpaid: `curl -s -X POST localhost:4032/policy-check -H 'content-type: application/json' -d '{"merchant":"api.example.com","amountUsd":0.02}'` returns the 402 challenge with both rails. `npm run client` pays it with `examples/agent-client.ts`.

A denial is a paid `200` with `allowed: false`: you bought the answer. A body the check cannot evaluate (missing or non-string `merchant`, non-finite or negative `amountUsd`, unknown `rail`, non-string `network`, `resource` or `approvalRef`) is answered `400 BAD_REQUEST` before the payment is verified or settled, so it costs nothing. `policyDigest` binds a verdict to the exact policy that produced it.

## What the 402 asks for

| | EVM rail | Solana rail |
|---|---|---|
| Amount | 1000 USDC base units ($0.001, 6 decimals) | same |
| Network | `NETWORK`: `base-sepolia` (default) or `base` | `solana` (mainnet) unless `SOLANA_NETWORK=devnet`, then `solana-devnet` |
| Pay to | `PAY_TO_ADDRESS` | `SOLANA_PAY_TO_ADDRESS` |
| Facilitator | `FACILITATOR_URL`, default `https://x402.org/facilitator` | `SOLANA_FACILITATOR_URL`, default `https://facilitator.payai.network` |
| Timeout | `maxTimeoutSeconds: 60` | same |

Both rails appear in every challenge and the payer picks one. On Solana the facilitator's fee payer covers the network fee, so the payer needs USDC only. The x402.org facilitator lists test networks only, so for `base` mainnet point `FACILITATOR_URL` at one that supports it (the payai facilitator lists `base`). A missing or invalid payment is a `402`; a facilitator that cannot be reached is a `502`; if neither rail has a valid receive address the daemon answers `500 no_payment_rail`.

## Configuration

| variable | default | meaning |
|---|---|---|
| `PORT` | `4032` | HTTP port |
| `PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS` | the x402 Suite's public addresses | Where the $0.001 fees go. Set your own to be paid. |
| `NETWORK` | `base-sepolia` | `base` for mainnet |
| `SOLANA_NETWORK` | mainnet (`.env.example` says `mainnet-beta`) | Only the value `devnet` selects devnet; anything else is mainnet |
| `FACILITATOR_URL`, `SOLANA_FACILITATOR_URL`, `SOLANA_RPC_URL`, `SOLANA_FEE_PAYER` | see above | Facilitators, Solana RPC, optional fee payer |
| `POLICY_FILE` | `config/policy.json` | Policy. If unreadable, falls back to `{ dailyBudgetUsd: 1, perRequestMaxUsd: 0.1 }`. |
| `LEDGER_FILE` | `data/spend-ledger.json` | Ledger persisted as JSON |
| `ADMIN_KEY` | `dev-admin-key` | Guards `/ledger` and `/record-spend` |
| `SIGNING_SECRET` | a public dev value | HMAC key for verdicts |
| `PUBLIC_BASE_URL` | unset | Origin used in the 402 `resource` field behind a proxy |

Set `ADMIN_KEY` and `SIGNING_SECRET` before exposing the daemon: both defaults are published in this repository and the daemon does not warn when they are in use. Verdicts are HMAC signatures, so anyone holding `SIGNING_SECRET` can mint them, and `/verify` can only vouch for signatures made with the daemon's own secret.

## Known limitations

- It is advisory. It cannot stop a payer that skips the wrapper or ignores a verdict.
- No budget reservation. A check does not hold the money, so concurrent agents can each be approved for the same last dollar until a `spend` is recorded. `approved-intent` ledger entries do not consume budget.
- `wrapPayerFetch` converts `maxAmountRequired` to dollars as `value / 1e6`, assuming 6-decimal USDC. It does not inspect the asset.
- With a plain `WalletPolicy`, the library ledger is in memory and starts empty each process. Pass a `PolicyEngine` with a `ledgerFile` to persist and share it.
- The daemon appends every paid check to the ledger file with no pruning.
- `/policy-check` charges $0.001 even when the verdict is a denial. Evaluating an intent with the library `check()` costs nothing.
- The Solana rail defaults to mainnet, so a payer who picks it spends real USDC. Set `SOLANA_NETWORK=devnet` to test.
- The default receive addresses belong to the x402 Suite, not to you.
- `ADMIN_KEY` is compared with plain string equality.

## FAQ

### What is x402-agent-wallet?
A spending-policy engine for agents that pay with x402. It checks an intended payment against budgets, caps, allow and block lists and an approval threshold, and answers allow or deny with a reason. It is not a wallet in the custody sense: it never sees private keys.

### How do I stop my agent overspending on x402?
Wrap the paying fetch with `wrapPayerFetch`. The policy runs before the payment is signed and throws `PolicyViolationError` on a violation, so a blocked payment is never signed or settled. `x402-fetch`'s `maxValue` only caps one payment; this adds daily, per-merchant and per-rail budgets.

### Does it work on both Base and Solana?
Yes. Rails are `evm` (USDC on Base or Base Sepolia) and `solana` (USDC). `allowedRails`, `perRailDailyUsd` and `preferRail` apply to each. The merchant must offer the rail and your signer must support it.

### Does it cost anything to use?
The library is free. The daemon's `POST /policy-check` costs $0.001 USDC per call, denials included. The other routes are free.

### Can a merchant bypass my blocklist?
Not by what its 402 says. The merchant checked is the host of the URL your code called, taken before any 402 is read.

### What happens when a body is invalid?
`POST /policy-check` with a bad body returns `400 BAD_REQUEST` before payment is verified or settled, and you are not charged. After a valid payment, a denial is a `200` with `allowed: false`.

### Is the verdict a proof?
It is an HMAC-SHA256 signature over the canonical JSON verdict, checkable with `POST /verify` or `verify()` by anyone who has the shared `SIGNING_SECRET`. It is not a public-key signature, so a third party without the secret cannot check it independently.

### Where is the ledger stored?
In `LEDGER_FILE` (default `data/spend-ledger.json`) for the daemon, or in memory for `wrapPayerFetch` with a plain policy.

## Docs

Full docs: **https://nirholas.github.io/x402-agent-wallet/** ([tutorial](https://nirholas.github.io/x402-agent-wallet/tutorial), [API reference](https://nirholas.github.io/x402-agent-wallet/api), [for agents](https://nirholas.github.io/x402-agent-wallet/agents)). Agent-facing contract: [skill.md](./skill.md), [openapi.json](./openapi.json), and `/.well-known/x402` on a running daemon. `examples/mcp-tool.md` shows a `check_spend` tool for Claude.

Questions, bugs, integrations: **nichxbt@gmail.com**

## License

Apache-2.0, see [LICENSE](./LICENSE).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-agent-wallet&type=Date)](https://www.star-history.com/#nirholas/x402-agent-wallet&Date)

<!-- three.ws:growth -->
## Support the project

If x402-agent-wallet saves you time, **[star it on GitHub](https://github.com/nirholas/x402-agent-wallet)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-agent-wallet%3A%20Wallet%20policy%20daemon%20for%20agents%3A%20budgets%2C%20per-merchant%20caps%2C%20approval%20thresholds%2C%20signed%20policy&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-agent-wallet) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-agent-wallet%3A%20Wallet%20policy%20daemon%20for%20agents%3A%20budgets%2C%20per-merchant%20caps%2C%20approval%20thresholds%2C%20signed%20policy%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-agent-wallet) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-agent-wallet) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-agent-wallet&t=x402-agent-wallet%3A%20Wallet%20policy%20daemon%20for%20agents%3A%20budgets%2C%20per-merchant%20caps%2C%20approval%20thresholds%2C%20signed%20policy) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-agent-wallet&title=x402-agent-wallet%3A%20Wallet%20policy%20daemon%20for%20agents%3A%20budgets%2C%20per-merchant%20caps%2C%20approval%20thresholds%2C%20signed%20policy)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-agent-wallet` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-agent-wallet/issues) or [start a discussion](https://github.com/nirholas/x402-agent-wallet/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-agent-wallet)](https://github.com/nirholas/x402-agent-wallet/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
