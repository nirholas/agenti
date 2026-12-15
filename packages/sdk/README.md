# @agenti/sdk

Give an AI agent a wallet. Pay x402 endpoints, gate your own endpoints behind
payment, read balances, and trade, from Node or any modern runtime.

This is the package most people want. `@agenti/core` supplies the wallet,
`@agenti/facilitator` settles the money, and this sits in the middle.

## Install

```bash
npm install @agenti/sdk
```

## Pay for something

`pay()` is `fetch()` that knows what to do with a 402:

```ts
import { agenti } from '@agenti/sdk'
import { generateWallet } from '@agenti/core'

const client = agenti({ wallet: generateWallet() })

const response = await client.pay('https://api.example.com/premium')
console.log(await response.json())
```

If the endpoint answers `402 Payment Required`, the SDK reads the payment
requirements, signs the payment, and replays the request with it attached.
Parsing, signing and header encoding come from the official `@x402/core`,
`@x402/evm` and `@x402/svm` packages, so any conformant x402 v1 or v2 server
works: EVM (EIP-3009 and Permit2) and Solana.

### Spend limits

By default a payment is limited to well-known stablecoins and **$1** (the
reference client's default). Set your own ceiling in atomic units, which
replaces the $1 cap and applies to every asset:

```ts
await client.pay(url, { maxAmount: '5000000' })        // at most 5 USDC
await client.pay(url, { spendControls: { maxAmountPerPayment: '$10' } })
await client.pay(url, { spendControls: { allowedAssets: true } })  // any token
```

Options over the ceiling are never signed. If every offered option is over it,
`pay()` throws before anything is signed.

### Choosing a network

When a server offers several networks, prefer one and keep the rest as
fallbacks. An option that cannot be paid (no key, over a limit, RPC failure
before signing) falls through to the next:

```ts
await client.pay(url, { preferNetworks: ['solana:*', 'eip155:8453'] })
```

Solana payments use `solanaRpcUrl`, then `SOLANA_RPC_URL`, then the public
endpoint for the cluster being paid. Challenges with a facilitator fee payer
use the official `@x402/svm` flow; agenti's own self-settled Solana gates
(below) are paid by submitting the transfer and presenting its signature.

### Use the official client directly

`createAgentiX402Client()` returns an `@x402/core` `x402Client` already wired
with your wallets, for use with `@x402/fetch`, `@x402/axios` or your own
transport:

```ts
import { createAgentiX402Client } from '@agenti/sdk'
import { wrapFetchWithPayment } from '@x402/fetch'

const x402 = createAgentiX402Client({ evm: wallet.evm, solana: wallet.solana })
const paidFetch = wrapFetchWithPayment(fetch, x402)
```

### Retries that do not pay twice

Every call signs a fresh nonce, so retrying an ambiguous request settles a
second time. Mark the attempts as one purchase and the SDK replays the same
authorization instead:

```ts
const headers = { 'Idempotency-Key': 'order-8fc21' }

await client.pay('https://api.example.com/premium', { headers })
await client.pay('https://api.example.com/premium', { headers })  // same authorization
```

The key is forwarded upstream too, so a server that dedupes by idempotency key
sees the retry before it settles at all.

### Pay in ETH or SOL

A resource can also be priced in a chain's own coin. Paying one is off by
default, because a dollar cap cannot apply to a coin whose price moves. Allow it
per network, with a cap in wei or lamports:

```ts
await client.pay(url, {
  headers: { 'Idempotency-Key': 'report-42' },
  spendControls: {
    allowedAssets: [{ network: 'eip155:8453', asset: 'native', maxAmountPerPayment: '500000000000000' }],
  },
})
```

The SDK sends the coin, waits for it, and presents the transaction with a
signature from your wallet, so nobody else can spend it. Use an
`Idempotency-Key`: if the seller is unreachable after you paid, the same key
presents the same payment again. This uses an `x402` scheme called `native`
that is specific to agenti, so other x402 clients skip it.

### Pay with a token you do have

`payWithAnyToken()` uses the wallet's USDC first. If that is short, it gets a
live quote for the missing part, checks it against an independent price, swaps,
and pays:

```ts
const { response, funding } = await client.payWithAnyToken(url, {
  from: { chain: 'solana', token: 'SOL' },
  maxAmountIn: '0.05',   // never spend more SOL than this
  minTopUp: '2',         // buy at least 2 USDC, so the next calls need no swap
})
console.log(funding?.transactions)
```

Jupiter (Solana to Solana) is built in. For EVM or cross-chain routes pass
`providers` from `@agenti/plugin-uniswap` or `@agenti/plugin-bridge`, or
anything that implements `FundingProvider`. A quote more than 2% worse than the
Pyth or CoinGecko price is refused (`maxDeviationBps`).

## Send money

`pay()` also takes a person. Addresses, `.eth` and `.sol` names all work:

```ts
const sent = await client.pay('agent.eth', { amount: '5', token: 'USDC', chain: 'base' })
console.log(sent.hash, sent.received)

await client.send({ to: 'agent.sol', amount: '0.1', token: 'SOL', maxAmount: '1' })
```

A URL always starts with `https://`, so `agent.eth` and `https://agent.eth` are
never confused, and `api.example.com` is refused rather than guessed at. Names
are looked up on every call. If an ENS name points to a contract on Ethereum and
has no record for the chain you are paying on, the send is refused, because the
funds could be lost there.

`token` is a symbol, a contract address, a mint, or `'native'`.

### Send without gas

```ts
await client.sendGasless({
  to: 'agent.eth',
  amount: '5',
  token: 'USDC',
  chain: 'base',
  facilitatorUrl: 'https://your-facilitator.example',
})
```

Your wallet signs, an x402 facilitator submits and pays the gas. USDC and most
USDT deployments need one signature. USDT on Ethereum needs a facilitator that
offers `erc20ApprovalGasSponsoring`, such as `@agenti/facilitator` with
`sponsorApprovals`. Native coins cannot be sent this way.

### When a send fails

There are two kinds of failure, and they need different handling:

```ts
import { send, TransferUnconfirmedError } from '@agenti/sdk'
import { generateWallet } from '@agenti/core'

try {
  await send(generateWallet(), { to: 'agent.eth', amount: '5' })
} catch (err) {
  if (err instanceof TransferUnconfirmedError) {
    // It may have gone through. Look up err.hash before doing anything else.
    // For a gasless send, err.safeToRetryAfter is when the signature expires.
  } else {
    // Nothing was sent, or it failed on chain. Safe to try again.
  }
}
```

Never retry a `TransferUnconfirmedError` blindly: that is how a payment is made
twice.

## Balances on every chain

```ts
const report = await client.balances()
report.totals     // { USDC: '12.5', ETH: '0.03' }
report.balances   // per chain and token
report.errors     // chains that could not be read
```

This reads the native coin, USDC and USDT on 25 EVM mainnets and Solana at once.
A chain that does not answer is listed in `errors` and is never shown as zero,
so check `errors` before relying on a total. Narrow it with
`{ chains: ['base', 'solana'], tokens: ['USDC'] }`.

The defaults are public RPC endpoints, which are rate limited. Set
`AGENTI_RPC_BASE`, `AGENTI_RPC_ETHEREUM` and so on, or pass `rpcUrls`.

## Charge for something

Wrap any Express, Hono, or Next.js App Router handler:

```ts
import express from 'express'
import { withPaymentExpress, LOCAL_FACILITATOR } from '@agenti/sdk/serve'

const app = express()

app.get(
  '/api/report',
  withPaymentExpress(
    async (req, res) => res.json({ report: 'the good stuff' }),
    { amount: '100000', address: '0xYourAddress' },   // 0.10 USDC on Base
  ),
)
```

A caller with no payment gets a 402 describing exactly what to pay. A caller
with a valid payment has it **settled on-chain before your handler runs**, so
work is never delivered against a payment that did not land. The settlement
receipt comes back on `X-PAYMENT-RESPONSE`.

### Charge in USDT, ETH or several currencies

`token` takes a symbol, and `alternatives` offers more ways to pay next to the
main price:

```ts
import { withPaymentHono } from '@agenti/sdk/serve'

const gated = withPaymentHono(async (c) => c.json({ report: 'ready' }), {
  amount: '100000',
  network: 'base',
  address: '0xYourAddress',
  facilitatorUrl: 'https://your-facilitator.example',
  alternatives: [
    { amount: '100000', token: 'USDT', network: 'arbitrum', address: '0xYourAddress' },
    { amount: '50000000000000', token: 'native', network: 'base', address: '0xYourAddress' },
  ],
})
```

- The facilitator has to support the chains and tokens you list. The public
  x402.org one does not settle all of these; `@agenti/facilitator` does.
- USDT on some chains is paid through Permit2, which needs a one-time approval.
  Set `gasSponsoring` to what your facilitator's `/supported` reports, so a payer
  without gas can still pay.
- Native payments are checked against the chain, must be under 15 minutes old,
  and are accepted once. The record of spent payments lives in this process by
  default: if several processes share an address, pass a shared `replay` store.
- Prices in a native coin do not follow its exchange rate. You set the amount.

### Charge on Solana

Name a Solana cluster and the whole gate switches: the 402 advertises an SPL
transfer, `token` defaults to USDC on that cluster, and `address` is a base58
account.

```ts
app.get(
  '/api/report',
  withPaymentExpress(
    async (req, res) => res.json({ report: 'the good stuff' }),
    {
      amount: '100000',                                     // 0.10 USDC
      address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      network: 'solana',
      facilitatorUrl: LOCAL_FACILITATOR,
    },
  ),
)
```

Solana payers settle for themselves: they submit and confirm the SPL transfer,
then present the signature. So the gate verifies the transfer really landed,
paid you, in the right token, on the right cluster, and then consumes the
signature so the same payment cannot buy a second request. Use
`network: 'solana-devnet'` to test without real money.

Endpoints whose work is free to repeat can opt into a verify-only soft gate:

```ts
withPaymentExpress(handler, { amount: '100000', address: '0x...', mode: 'verify' })
```

That skips settlement, which means the authorization stays replayable and you
are responsible for settling it yourself. It is a deliberate choice, not the
default.

`withPaymentHono` and `withPayment` (Next.js) take the same config.

## Framework adapters

```ts
import { agentiLangChainTools } from '@agenti/sdk/langchain'
import { agentiTools } from '@agenti/sdk/vercel-ai'
import { agentiPlugin } from '@agenti/sdk/eliza'
```

Each exposes pay, balance, and invoice as tools in that framework's own shape.
Pass `solanaAgentKit` in the LangChain or Vercel AI config to merge in the Solana
Agent Kit tool set. `solana-agent-kit` is an optional peer dependency, loaded only
when you use it, so install it alongside the SDK:

```bash
npm install @agenti/sdk solana-agent-kit
```

`solana-agent-kit@1.4` reaches `jito-ts`, which pins `@solana/web3.js@1.77`. Under
npm that copy resolves an `rpc-websockets` it cannot load, so add this override
to your `package.json` (pnpm and Yarn installs are unaffected):

```json
{ "overrides": { "jito-ts": { "rpc-websockets": "7.5.1" } } }
```

## Other surfaces

| Import | What it covers |
| --- | --- |
| `agenti(config)` | `pay`, `balance`, `receive` on one client. |
| `getBalances(wallet)` | Native and USDC balances across supported chains. |
| `solana`, `buy`, `sell`, `getCoinState` | pump.fun trading and bonding-curve state. |
| `watchPumpEvents`, `watchMigration` | Live launch and graduation streams. |
| `registerAgent`, `getAgentIdentity` | ERC-8004 on-chain agent identity. |
| `signEIP712`, `signMessage` | Signing helpers. |
| `@agenti/sdk/events` | The event stream, with no chain dependencies. |

## Watch pump.fun events

`watchPumpEvents` subscribes to the pump.fun and PumpSwap programs over the RPC
WebSocket (falling back to polling) and calls you with each decoded event.
`decodePumpLog` decodes a single `Program data:` log line, for when you already
have a transaction's logs.

```ts
import { Connection } from '@solana/web3.js'
import { watchPumpEvents } from '@agenti/sdk'

const connection = new Connection('https://api.mainnet-beta.solana.com', 'confirmed')

const stop = watchPumpEvents(
  { connection, eventTypes: ['launch', 'graduation'] },
  (event) => {
    if (event.type === 'launch') {
      console.log(`${event.symbol} by ${event.creator}`, event.holderReward ? '(holder rewards)' : '')
    } else if (event.type === 'graduation' && event.pool) {
      console.log(`${event.mint} migrated to pool ${event.pool}`)
    }
  },
)

// later
stop()
```

Every event carries `type`, `timestamp` (unix seconds, from the event itself) and
the transaction `signature`. The layouts follow the pump.fun IDL shipped with
`@pump-fun/pump-sdk` 4.x (the October 2026 program upgrade).

| `type` | Source event | Fields |
| --- | --- | --- |
| `launch` | `CreateEvent` (both `create` and `create_v2`) | `mint`, `name`, `symbol`, `creator` (earns creator fees), `user` (signed the create), `mayhemMode`, `cashback`, `holderReward`, `creatorFeeBps` (0 means the default fee schedule) |
| `graduation` | `CompleteEvent`, `CompletePumpAmmMigrationEvent` | `mint`, `pool` (the PumpSwap pool; empty for `CompleteEvent`, which fires before the pool exists) |
| `trade` | `TradeEvent`, `PostCompleteBuyEvent` | `mint`, `side`, `sol`, `tokens` (base units), `wallet`, `postComplete` (see below) |
| `holder_reward_distribution` | `DistributeFeeToHoldersEvent` | `mint`, `quoteMint` (`11111111111111111111111111111111` means SOL), `recipients`, `total` (quote base units) |
| `claim` | `SocialFeePdaClaimed` | `github` or `twitter`, `wallet` |

Launch events emitted by older program deployments are shorter than the current
layout. They still decode, with the fields they predate at their defaults:
`mayhemMode`, `cashback` and `holderReward` false, `creatorFeeBps` 0. The decoder
reads each event's known prefix and ignores trailing bytes, so the fields the
program appends (`depth` on `CreateEvent`, `creator_fee_unclaimed` on
`TradeEvent`) never break it, and events from before an upgrade decode too.

Since the October 2026 upgrade, the v3 buy that empties a bonding curve can ask
for more than the curve has left: it buys the rest at the price of the PumpSwap
pool the migration will create (a synthetic migration). That buy emits a
`TradeEvent` for the curve part, then `CompleteEvent`, then a
`PostCompleteBuyEvent` for the pool part. The pool part arrives as a second
`trade` with `postComplete: true`; the buyer's total is the sum of both trades.
It is reported for SOL-paired coins, where `sol` is meaningful.

## Related

- [`@agenti/mcp`](../mcp) exposes all of this to Claude and any MCP client.
- [`@agenti/facilitator`](../facilitator) is the settlement backend.
- [`@agenti/cli`](../cli) scaffolds a paid MCP server from a contract ABI.
