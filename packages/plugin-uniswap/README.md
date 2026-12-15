# @agenti/plugin-uniswap

Swap into the exact token a payment needs on Uniswap v3, then pay. Works on Ethereum, Base, Arbitrum and Polygon.

```bash
npm install @agenti/plugin-uniswap
```

```ts
import { UniswapProvider } from '@agenti/plugin-uniswap'

const uniswap = new UniswapProvider({ rpcUrls: { base: process.env.BASE_RPC_URL! } })

const quote = await uniswap.quote({
  from: { chain: 'base', token: 'native' },
  to: { chain: 'base', token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', amount: 25_000_000n }, // 25 USDC
  maxAmountIn: 20_000_000_000_000_000n, // at most 0.02 ETH
  owner: { evm: wallet.evm.address },
})
const result = await uniswap.execute(quote, wallet)
```

`UniswapProvider` is a `FundingProvider`, so `payWithAnyToken()` in `@agenti/sdk` can use it.

## What it guarantees

- You receive exactly the amount you asked for, or the swap reverts.
- It spends at most `quote.amountIn`, which is never above `maxAmountIn`. Unused ETH is returned in the same transaction.
- The token approval is for the amount of this swap, not unlimited. A small part can stay approved when the swap costs less than the maximum.
- Quotes come from Uniswap's QuoterV2 contract and expire after 60 seconds. The same deadline is enforced on chain.
- The amounts in the result are read from the transaction receipt.

## Limits

- Only v3 pools, either direct or through WETH or WPOL. Trades are not split, so a large one can get a worse price than an aggregator would find.
- Tokens that charge a transfer fee are reported as an error after the swap, because less than the requested amount arrives.
- The public RPC endpoints are used by default and are rate limited. Set your own for real use.

## Testing

Unit tests run offline. `scripts/fork-check.mjs` runs real swaps against a local fork of Base. The plugin has not been used to swap on a live network.
