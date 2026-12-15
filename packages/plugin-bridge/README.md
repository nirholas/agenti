# @agenti/plugin-bridge

Hold funds on one chain and pay on another, for example hold SOL and pay USDC on Base. Routes come from [LI.FI](https://docs.li.fi). Works between Solana, Ethereum, Base, Arbitrum and Polygon.

```bash
npm install @agenti/plugin-bridge
```

```ts
import { BridgeProvider, BridgeTransferError } from '@agenti/plugin-bridge'

const bridge = new BridgeProvider({ rpcUrls: { solana: process.env.SOLANA_RPC_URL!, base: process.env.BASE_RPC_URL! } })

const quote = await bridge.quote({
  from: { chain: 'solana', token: 'native' },
  to: { chain: 'base', token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', amount: 5_000_000n }, // 5 USDC
  maxAmountIn: 100_000_000n, // at most 0.1 SOL
  owner: { solana: wallet.solana.address, evm: wallet.evm.address },
})

try {
  const result = await bridge.execute(quote, wallet) // resolves when the USDC has arrived
} catch (err) {
  if (err instanceof BridgeTransferError) {
    err.state             // 'pending', 'partial', 'refunding', 'refunded' or 'failed'
    err.sourceTransaction // follow this one with bridge.status(), never send a second transfer
  }
}
```

`BridgeProvider` is a `FundingProvider`, so `payWithAnyToken()` in `@agenti/sdk` can use it.

## What it checks

LI.FI builds the transaction, and this plugin does not take it on trust.

- **Quote:** the chains, tokens, receiver and minimum must match the request, and the cost must stay under `maxCostBps` (3% by default).
- **EVM:** the transaction may only call the LI.FI contract, may not send more native coin than quoted, and the approval is for this amount only.
- **Solana:** the transaction is simulated before signing. It is refused when more SOL or tokens would leave than allowed, when any other token account would shrink, or when control of an account would change.
- **Arrival:** the delivered amount is read from the destination chain, not from LI.FI's report.

## Limits

- A bridge can be slow, refund or fail after the source transaction is confirmed. Refunds usually come back on the source chain.
- The default wait is 20 minutes. After that you get a `pending` error, and the transfer may still complete.
- Small transfers cost relatively more and can go over `maxCostBps`.
- From Solana, up to 0.005 SOL on top of the amount can go to network fees and account rent. LI.FI's quotes leave the rent out, so `quote.amountIn` adds the full allowance. Change it with `maxFeeLamports`.
- When native coin is delivered on an EVM chain, the amount is the receiver's balance change over that block, so another transfer in the same block would be counted too.

## Testing

`scripts/live-check.mjs` takes a live quote, simulates LI.FI's Solana transaction without signing it, reads a finished transfer from chain, and can run the source side of a transfer on a local fork. No complete transfer has been run on live networks.
