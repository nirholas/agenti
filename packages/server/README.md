# @agenti/server

Turn any function into a paid API endpoint, and watch an agent's spending live. Payments use [x402](https://x402.org).

```bash
npm install @agenti/server zod
```

## Sell a function

```ts
import { createPaidServer } from '@agenti/server'
import { z } from 'zod'

const server = createPaidServer({
  title: 'Weather',
  address: '0xYourAddress',
  network: 'eip155:8453',
  facilitatorUrl: process.env.AGENTI_FACILITATOR_URL!,
})

server.paid(
  { amount: '10000', name: 'forecast', description: 'Forecast for a city', input: z.object({ city: z.string() }) }, // 0.01 USDC
  async ({ city }, { payment }) => getForecast(city),
)

const { url } = await server.listen(3000)
```

`POST /forecast` now answers `402` with the price until the caller pays, for example with `agenti().pay()` or `@x402/fetch`.

## As a decorator

```ts
import { createPaidServer, paid } from '@agenti/server'

class Api {
  @paid({ amount: '10000', input: z.object({ city: z.string() }) })
  async forecast({ city }: { city: string }) {
    return getForecast(city)
  }
}

createPaidServer({ /* as above */ }).mount(new Api())
```

This uses standard decorators, so leave `experimentalDecorators` off in TypeScript.

## What happens on a call

1. No payment: `402` with the terms.
2. Bad input: `400`, and the payment is not settled.
3. The payment is verified and settled on chain.
4. Your function runs and gets the input and the receipt.
5. If your function throws, the caller gets `500` with `paid: true` and the receipt. **The money has moved by then**, so refund the caller yourself. Use `onError` to see the real error.

`/openapi.json`, `/.well-known/x402` and `/health` are added for you. Add every function before the first request.

## Live spending

```ts
const server = createPaidServer({
  title: 'Agent', address: '0xYourAddress', facilitatorUrl: process.env.AGENTI_FACILITATOR_URL!,
  feed: {
    token: process.env.FEED_TOKEN!, // openssl rand -hex 32
    wallet: { evm: wallet.evm.address, solana: wallet.solana.address },
  },
})
await server.listen(3000) // open http://127.0.0.1:3000/dashboard
```

The feed at `/events` sends every payment, transfer and trade that `@agenti/sdk` makes **in the same process**, plus balance updates every 30 seconds and after each payment. `attachFeed(httpServer, options)` adds it to a server you already have.

From your own page:

```ts
import { feedProtocols } from '@agenti/server' // or build the two subprotocols yourself
const socket = new WebSocket('wss://agent.example.com/events', feedProtocols(token))
```

- Every client needs the token. Browsers must also come from the same origin or one in `allowedOrigins`.
- Query strings and credentials are removed from URLs before they are sent.
- When balances cannot be read, the feed says so. It does not report zero.

## Limits

- The public `x402.org` facilitator only settles test networks. On a mainnet, run [`@agenti/facilitator`](../facilitator) or use a hosted one.
- `listen()` binds to `127.0.0.1`. Put a TLS proxy in front before you expose it, because the feed token would otherwise cross the network in the clear.
- The feed keeps the last 100 events in memory. It is a live view, not an accounting record.

## Testing

Unit tests use a fake facilitator. `scripts/fork-check.mjs` makes a real payment on a local fork of Base.
