# @agenti/treasury

Limits, approvals, records and reports for wallets that AI agents spend from.

## Install

Not on npm yet. From a clone of this repository:

```bash
pnpm install && pnpm build
```

Dollar amounts are decimal strings (`'1.50'`) or bigints of micro-dollars (`1_500_000n`). Plain numbers are refused, because floats lose fractions of a cent.

## Pay inside a budget

```ts
import { generateWallet } from '@agenti/core'
import { ActivityLedger, ApprovalQueue, BudgetEngine, BudgetExceededError, createGuardedPay } from '@agenti/treasury'

const approvals = new ApprovalQueue({ file: 'data/approvals.json' })
const budget = new BudgetEngine({
  rootAgent: 'orchestrator',
  ledgerFile: 'data/budget.json',
  approvals,
  policy: { dailyLimitUsd: '20', sessionLimitUsd: '5', approvalThresholdUsd: '2', blockedMerchants: ['bad.example'] },
  roles: { researcher: { perPaymentMaxUsd: '0.25', allowedMerchants: ['api.example.com'] } },
})
budget.delegate('orchestrator', 'researcher-1', { role: 'researcher', policy: { dailyLimitUsd: '3' } })

const ledger = new ActivityLedger({ file: 'data/activity.json' })
const pay = createGuardedPay({ wallet: generateWallet(), budget, agent: 'researcher-1', onPaid: ledger.recordPaid })

try {
  const response = await pay('https://api.example.com/report', { category: 'data' })
} catch (err) {
  if (err instanceof BudgetExceededError && err.decision.requiresApproval) {
    const request = approvals.request({ ...err.intent, reason: 'Needed for the weekly report' })
    // After a person approves it: pay(url, { approvalId: request.id })
  } else throw err
}
```

- The money is reserved before anything is signed, so payments that start at the same time cannot pass the same limit together.
- What a child spends also counts against every parent.
- A signed payment counts as spent even when the server then fails, because the server could still settle it.
- Daily limits cover a rolling 24 hours.
- `totalLimitUsd` never renews. It needs a `ledgerFile` or `store`, because in memory a restart would reset it.
- If the ledger file is damaged, spending stops. It never starts again from zero.
- Only known dollar stablecoins can be paid, unless you pass `valueInMicros` to price other tokens.
- These limits bind code that pays through this package. Someone who has the private key can go around them. For limits the chain enforces, keep the main balance in a Safe (below).

### Limits on who, when and what

| Limit | What it does |
|---|---|
| `validFrom`, `validUntil` | Spend only in this window. A payment the payee could still settle after the end is refused too |
| `maxAuthorizationSeconds` | Refuse a payment the payee could hold for longer than this before settling it |
| `allowedCategories`, `categories` | Pay only addresses and hosts you listed under a category. The agent's own label is ignored |
| `requiredTerms` | Words the merchant's description must contain. The merchant writes that text, so this is a filter, not proof |
| `substituteRecipients` | Addresses that may stand in for one in `allowedRecipients` |

[`@agenti/conformance`](../conformance) attacks these limits in 14 ways on every test run.

## Human approvals

An approval covers one exact amount, payee, network and agent, and works once. `createApprovalServer` adds a page for people and a JSON API for agents:

```ts
import { serve } from '@hono/node-server'
import { createApprovalServer } from '@agenti/treasury'

serve(createApprovalServer({
  queue: approvals,
  approvers: { nora: process.env.NORA_TOKEN! },
  agents: { 'researcher-1': process.env.RESEARCHER_TOKEN! },
}))
```

Agents use `POST /requests` and `GET /requests/:id`. An agent token can never approve. Run it behind HTTPS, with your own rate limit on `/login`.

## Automatic top-up

```ts
import { AutoTopUp } from '@agenti/treasury'

const topUp = new AutoTopUp({
  threshold: 5_000_000n, target: 20_000_000n, maxPerDay: 50_000_000n, // USDC atomic units
  getBalance: readAgentUsdcBalance,
  transfer: sendUsdcFromTreasury, // returns the transaction hash
  file: 'data/topup.json',
})
topUp.start(60_000, console.error)
```

A failed transfer still counts against the daily limit, since an error does not prove that nothing moved.

## Earnings, spending and CSV

```ts
ledger.record({ direction: 'earn', agent: 'researcher-1', amountUsd: '0.10', counterparty: payer, network: 'eip155:8453', txHash, confirmed: true })
ledger.groupBy('merchant')
ledger.toCsv({ since: Date.UTC(2026, 0, 1) })
```

`createActivityRouter(ledger, { token })` serves `/summary`, `/groups/:by`, `/items` and `/export.csv` for a dashboard. The CSV export defuses text that a spreadsheet would run as a formula.

## Webhooks

```ts
import { WebhookDispatcher } from '@agenti/treasury'

const hooks = new WebhookDispatcher({
  endpoints: [{ url: 'https://example.com/hooks', secret: process.env.WEBHOOK_SECRET! }],
  onResult: (result, event) => { if (!result.delivered) saveForLater(event) },
})
hooks.listen({ lowBalance: { 'USDC@base': '5' } }) // payment.sent and balance.low from SDK events
await hooks.send('payment.received', { amount: '100000', payer })
```

Events are `payment.sent`, `payment.received`, `balance.low` and `earn`. The SDK does not announce incoming payments, so send `payment.received` and `earn` from your own handler. Signatures follow [Standard Webhooks](https://www.standardwebhooks.com). Endpoints must use https and resolve to public addresses, and redirects are not followed. Retries live in memory, so store failed events yourself if you must not lose them.

## Idle balance in USDs

`UsdsTreasury` moves stablecoins in and out of [Sperax USDs](https://github.com/Sperax/USDs-v2) on Arbitrum, with slippage and fee limits.

```ts
const usds = new UsdsTreasury(publicClient, walletClient)
await usds.deposit(100_000_000n, { collateral: USDC, maxSlippageBps: 30 })
const { earned } = await usds.realizedYield(address, fromBlock, toBlock)
```

Payouts raise your balance directly. They can be zero, and USDs carries contract and peg risk. `realizedYield` reports what an account really earned in the past, and needs an RPC with history for both blocks. Contract accounts, including Safes and EIP-7702 accounts, earn nothing until they call `optIn`. That method works for a key you hold, not for a Safe.

## Multisig

`SafeTreasury` wraps the official [Safe](https://safe.global) kit. Each owner runs it with their own key and passes the proposal on as JSON.

```ts
const { safe } = await SafeTreasury.deploy({ rpcUrl, deployerKey, owners: [a, b, c], threshold: 2 })
const alice = new SafeTreasury({ safe, rpcUrl, ownerKey, tiers: [{ fromUsd: '10000', approvals: 3 }], valueInMicros })
let proposal = await alice.propose([{ token: USDC, to, amount: 50_000_000n }])
proposal = await bob.approve(proposal)
await alice.execute(proposal)
```

The Safe contract enforces `threshold`. The extra `tiers` are enforced only by this code: owners who use another Safe app need just the Safe's threshold.

## Audit log

```ts
const log = new AuditLog({ file: 'data/audit.jsonl' })
log.append('payment.sent', { txHash, amountUsd: '0.25' })
const anchor = await anchorRoot(log, walletClient, publicClient)
await verifyAnchor(log, anchor, publicClient)
```

Every entry carries the hash of the one before it. Whoever controls the file could rewrite all of it, so publish the root on a chain from time to time: entries up to an anchor can then not be changed unnoticed. `prove` and `verifyInclusion` show that one entry belongs to a root without revealing the others.

## Tax figures

`computeGains(events, { method })` matches disposals with purchases by FIFO, LIFO or HIFO, and `gainsToCsv` exports the result. A sale without a recorded purchase throws. This is arithmetic, not tax advice: which method you may use depends on your country.

## Compliance helpers

None of this makes you compliant. It gives you data to work with.

- **Sanctions:** `SanctionsScreener` checks addresses against the official OFAC SDN file. Pass `screener.assertClear` to guarded pay as `screenRecipient`. It refuses when the list is missing, damaged or older than 24 hours. It only finds addresses that OFAC lists, not other wallets of the same person, and it does not cover EU, UK or UN lists.
- **Travel Rule:** `buildTravelRuleMessage` and `parseTravelRuleMessage` build and check IVMS101.2023 messages. They do not send them or check identities.
- **SOC 2:** `exportSoc2Evidence` collects policies, approvals and audit entries, and lists the Trust Services Criteria each can support and the ones without evidence. Only an independent auditor can issue a SOC 2 report.

## Tests

`pnpm test` runs offline. The on-chain tests need a local fork of Arbitrum:

```bash
anvil --fork-url https://arb1.arbitrum.io/rpc --port 18742
TREASURY_FORK_RPC=http://127.0.0.1:18742 pnpm test fork
```
