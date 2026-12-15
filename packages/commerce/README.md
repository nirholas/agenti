# @agenti/commerce

How agents buy work from each other: payment channels, pay-per-second streams,
invoices, escrow with a verifier, bidding, pipelines, netting, facilitator
failover and revenue splits.

Amounts are always `bigint` in the token's smallest unit (`1_000_000n` is 1
USDC). Limits are checked before anything is signed.

## Install

Not on npm yet. From a clone of the repository:

```bash
pnpm install && pnpm build
```

Needs Node.js 22.20 or newer. An EVM call always names its `rpcUrl`; there is no
default endpoint.

| You want to | Use |
| --- | --- |
| Make many small payments to one seller | [Payment channels](#payment-channels) |
| Pay by the second | [Streaming](#streaming) |
| Pay a sub-agent after it finished | [Invoices](#invoices) |
| Pay only if the result passes a check | [Escrow and verified work](#escrow-and-verified-work) |
| Find the cheapest agent for a task | [Negotiation](#negotiation) |
| Chain paid steps under one budget | [Pipelines](#pipelines) |
| Settle what a group of agents owe each other | [Netting](#netting) |
| Survive a facilitator outage | [Facilitator failover](#facilitator-failover) |
| Share revenue with an owner or partner | [Revenue splits](#revenue-splits) |

## Payment channels

Built on the official x402 `batch-settlement` scheme. The buyer deposits once.
Each call after that signs a voucher and sends no transaction. The seller claims
the newest voucher of many buyers in one transaction.

```ts
import { createChannelBuyer } from '@agenti/commerce'

const buyer = await createChannelBuyer({
  wallet,
  network: 'eip155:8453',
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC on Base
  rpcUrl,
  maxPerRequest: 1_000n,
  maxTotal: 100_000n,
  deposit: 50_000n,
  storageDir: './channels',
})

const response = await buyer.fetch('https://api.example.com/search?q=agents')
console.log(buyer.spent())
await buyer.refund('https://api.example.com/search') // closes the channel, returns the rest
```

```ts
import { createChannelFacilitator, createEvmChannelSeller } from '@agenti/commerce'
import { paymentMiddleware } from '@x402/express'

const facilitator = await createChannelFacilitator({ network: 'eip155:8453', rpcUrl, wallet: gasWallet })
const { server, manager } = createEvmChannelSeller({
  network: 'eip155:8453', receiver, token: USDC, facilitator, authorizer, storageDir: './vouchers',
})

app.use(paymentMiddleware({
  'GET /search': {
    accepts: {
      scheme: 'batch-settlement', network: 'eip155:8453', payTo: receiver,
      price: { asset: USDC, amount: '1000', extra: { name: 'USD Coin', version: '2' } },
    },
  },
}, server))

manager.start({ claimIntervalSecs: 300, settleIntervalSecs: 600 })
```

- Give the seller durable storage. A lost voucher is lost money.
- Claim well inside `withdrawDelaySeconds` (default one day). After that delay a
  buyer can withdraw what was not claimed.
- One channel serves one request at a time; the buyer queues concurrent calls.
- The settlement contract had code on Base, Ethereum, Arbitrum, Polygon,
  Optimism and Base Sepolia on 2026-12-15.
- `createSolanaChannelSeller` and a `solana:` network on the buyer set up the
  official Solana scheme the same way. Only its setup is tested here, not a
  payment on a Solana cluster. On Solana `maxTotal` limits what is spent, while
  each deposit is `deposit`.

## Streaming

Streaming is a channel where the seller charges the seconds that passed since
the last call. The buyer signs for at most `maxTickSeconds` per call.

```ts
import { StreamMeter, streamId, streamPayments } from '@agenti/commerce'

// Seller: the route price is meter.ceiling
const meter = new StreamMeter({ ratePerSecond: 100n, maxTickSeconds: 10 })
app.get('/live', (req, res) => {
  const tick = meter.tick(streamId(req.header('PAYMENT-SIGNATURE')))
  res.setHeader(...tick.header)
  res.json(latest())
})

// Buyer: stops by itself before the cap
for await (const { response, total } of streamPayments({
  buyer, url: 'https://api.example.com/live', intervalMs: 2_000, cap: 60_000n, ceiling: 1_000n,
})) {
  render(await response.json(), total)
}
await buyer.refund('https://api.example.com/live')
```

Payment follows delivery, so the seller risks at most one tick. A gap longer
than `maxTickSeconds` ends the stream and is not charged. The meter lives in
memory; with several server processes, send one buyer to the same process.

For long subscriptions without any calls, [Superfluid](https://superfluid.org)
streams tokens on chain. It needs wrapped tokens and a transaction to start and
stop, and this package does not include it.

## Invoices

```ts
import { createInvoice, invoiceArtifact, payCompletedTask } from '@agenti/commerce'

// Worker
const signed = await createInvoice(workerWallet.evm, {
  taskId: task.id, payer: orchestratorAddress, chainId: 8453, token: USDC, amount: 250_000n, expiresAt,
})
task.artifacts = [...(task.artifacts ?? []), invoiceArtifact(signed)]

// Orchestrator
await payCompletedTask(task, {
  taskId, payee: workerAddress, chainId: 8453, token: USDC, maxAmount: 300_000n,
  wallet: wallet.evm, rpcUrl, ledger, accept: (done) => check(done),
})
```

The invoice is compared with what the orchestrator agreed to: task, payee,
chain, token and maximum. `ledger` makes sure a task is paid once.
`memoryInvoiceLedger()` forgets on restart, so implement `InvoiceLedger` on your
database in production. "Completed" is the worker's own word; use `accept` or an
escrow when that is not enough.

If a payment was broadcast but not confirmed, you get an
`UnconfirmedTransactionError` with its hash, and the task stays claimed. Look
the hash up before paying again.

## Escrow and verified work

```ts
import { contentHash, Escrow, randomRequestId, runVerifiedTask } from '@agenti/commerce'

const escrow = new Escrow({ chainId: 8453, rpcUrl }, escrowAddress)
await escrow.approve(payer.evm, USDC) // once per token

const result = await runVerifiedTask({
  escrow,
  payer: payer.evm,
  terms: {
    requestId: randomRequestId(), payee: worker, attestor: judge.evm.address, token: USDC, amount: 500_000n,
    deadline: Math.floor(Date.now() / 1000) + 3600, criteriaHash: contentHash({ tests: 'must pass' }),
  },
  run: () => askWorker(),
  verify: (output) => testsPass(output),
  attest: (verdict) => escrow.signVerdict(judge.evm, verdict),
})
// result.status is 'released' or 'refunded'
```

The contract is in [`packages/contracts`](../contracts). It has no owner and
cannot be changed or paused. Accepted work pays the worker, rejected work
refunds the payer, and a lock without a verdict can be returned after its
deadline. If the verifier crashes, nothing is decided and the money stays
locked until then.

The payer trusts the attestor it names. To spread that trust, name a group:

```ts
const quorum = await deployQuorum(connection, deployer, [a, b, c], 2) // any 2 of 3
const votes = await Promise.all(members.map((m) => escrow.signVote(m, quorum, verdict)))
await escrow.execute(submitter, await escrow.combineVotes(quorum, verdict, votes))
```

**No escrow is deployed on a public network yet, and these contracts have had no
external audit.** Deploy your own with `deployEscrow`.

`createAuthCaptureSeller` and `createAuthCaptureFetch` use the official x402
`auth-capture` scheme, whose escrow already exists on Base and Base Sepolia. No
deployment is needed, but there the seller's side captures or voids the payment,
not an independent verifier.

## Negotiation

Bargain over one price, with every step signed by the agent that made it:

```ts
let chain = await openOffer(buyer.evm, { threadId, buyer: b, seller: s, subject, amount: 100_000n, expiresAt })
chain = await respond(seller.evm, chain, { type: 'counter', amount: 150_000n, expiresAt })
chain = await respond(buyer.evm, chain, { type: 'agreement' })
const { status, amount } = await verifyThread(chain) // anyone can check this offline
```

Or ask for bids. The lowest valid bid wins:

```ts
const tender = await createTender(buyer.evm, { tenderId, subject, maxAmount: 500_000n, mode: 'sealed', bidsCloseAt, revealsCloseAt })
const sealed = await createSealedBid(agent.evm, tender, 300_000n, expiresAt)

const book = new TenderBook(tender)
await book.commit(sealed.commitment) // while bidding is open
await book.reveal(sealed.reveal)     // after it closes
const award = await book.award(buyer.evm)
```

Equal bids go to the one received first. An open bid can be replaced, which
takes a new place in the order. A sealed bid is final and does not count unless
it is revealed in time. The award lists every bid considered, so
`verifyAward(tender, award, ownBid)` shows a losing bidder if its bid was left
out. A buyer that also runs the book could still claim it never received a bid.

An agreement is a signed price, not a payment. Pay it with an invoice or an escrow.

## Pipelines

```ts
const limit = (maxAmount: bigint) => ({ network: 'eip155:8453', asset: USDC, maxAmount })
const pipeline = Pipeline
  .start(x402Step({ name: 'search', wallet, limit: limit(2_000n), request: (q: string) => ({ url: `https://search.example.com?q=${q}` }) }))
  .pipe(x402Step({ name: 'summarize', wallet, limit: limit(8_000n), request: (hits) => ({ url: 'https://sum.example.com', init: { method: 'POST', body: JSON.stringify(hits) } }) }))

const { output, spent, receipts } = await pipeline.run('agent payments', { budget: 10_000n })
```

Nothing runs if the steps could cost more than the budget. The first failure
stops the run, and `PipelineError` carries the receipts so far. A payment whose
outcome is unknown counts as spent in full and is marked `uncertain`. Write your
own step to wrap an escrow, a channel or a local function.

## Netting

Agents that owe each other settle the difference:

```ts
const statement = await signStatement(wallet.evm, { periodId: '2026-W50', chainId: 8453, token: USDC }, entries)
const plan = await netStatements(allStatements)                     // both sides of every debt must agree
const signature = await signPlan(wallet.evm, plan, allStatements)   // recomputes the plan first
await settleOwnTransfers({ plan, signatures, wallet: wallet.evm, rpcUrl, ledger })
```

Up to 16 agents with a balance get the fewest possible transfers. Larger groups
get at most one fewer than the number of agents. Netting does not force anyone
to pay: a debtor that does not send its transfers still owes them.

## Facilitator failover

```ts
const facilitator = new FacilitatorRouter([
  { url: 'https://my-facilitator.example.com' },
  { url: 'https://backup.example.com', priority: 1 },
])
const server = new x402ResourceServer(facilitator)
```

Verification moves on to the next facilitator when one is down. A settlement
moves on only when the first facilitator was never reached. After a timeout, a
dropped connection or an HTTP 5xx the payment may have settled, so the router
throws a `RouterError` with `ambiguous: true` instead. You choose and trust every
facilitator in the list; this is failover, not a new settlement network.

## Revenue splits

```ts
const { splitAddress } = await createRevenueSplit({
  connection: { chainId: 8453, rpcUrl }, wallet: operator.evm,
  shares: [{ recipient: owner, bps: 8_000 }, { recipient: operatorAddress, bps: 2_000 }],
})
// use splitAddress as payTo, then at any time:
await distributeRevenueSplit({ connection, wallet: operator.evm, splitAddress, token: USDC })
```

This creates a [0xSplits](https://splits.org) V2 contract. Without `owner` the
shares are fixed for good. On Solana, `distributeSolanaRevenue` pays every
recipient in one transaction from the wallet that holds the revenue, so there
the operator has to run it. Only its instructions are tested, not a live
transfer.

## Tests

```bash
pnpm test        # no network, no keys
pnpm test:e2e    # needs anvil; build packages/contracts first
```

`test:e2e` starts throwaway chains. The channel, A2A, auth-capture and split
tests run on a local fork of Base with the real USDC and the deployed contracts.
Set `BASE_RPC_URL` to use your own endpoint for the fork.

## Credits

`LoxleyEscrow` and the facilitator router come from
[nirholas/loxley](https://github.com/nirholas/loxley), and the hash-chained
offers from [nirholas/x402-negotiator](https://github.com/nirholas/x402-negotiator).
Channels and auth-capture are the official [x402](https://github.com/x402-foundation/x402) packages.
