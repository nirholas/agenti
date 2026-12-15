# @agenti/plugin-paypal

Collect PayPal payments and send payouts. Uses PayPal's Orders v2, Payouts v1 and webhook APIs directly, because the official server SDK has no Payouts support.

```bash
npm install @agenti/plugin-paypal
```

```ts
import { paypalPlugin } from '@agenti/plugin-paypal'

const { client } = paypalPlugin({
  clientId: process.env.PAYPAL_CLIENT_ID!,
  clientSecret: process.env.PAYPAL_CLIENT_SECRET!,
  environment: 'sandbox', // the default. Use 'live' for real money
  webhookId: process.env.PAYPAL_WEBHOOK_ID!,
  maxPayoutMinor: '10000', // $100.00 per batch
})

const order = await client.createOrder({ amountMinor: 1999n, currency: 'USD', returnUrl: 'https://example.com/done', requestId: 'sale-1001' })
// Send the buyer to order.approveUrl. Once they approve:
const captured = await client.captureOrder(order.id, 'capture-1001')
captured.paid // true only when PayPal reports the capture as COMPLETED
```

## Pay out

```ts
const batch = await client.createPayout({
  batchId: 'payroll-2026-12', currency: 'USD',
  items: [{ recipientType: 'EMAIL', receiver: 'worker@example.com', amountMinor: 2500n }],
})
const { items } = await client.getPayout(batch.batchId)
```

PayPal processes batches in the background. A batch with status `SUCCESS` was processed, and each item still has its own status. Payouts are refused until `maxPayoutMinor` is set. It limits the total of one batch, not of a day.

## Webhooks

`client.verifyWebhook(rawBody, headers)` asks PayPal whether the signature is genuine and returns the event. Pass the raw body as received.

## Limits

- You need a PayPal business account, and PayPal has to approve it for Payouts.
- PayPal moves fiat money. This plugin does not convert between fiat and crypto, so it is a fiat account next to the agent wallet and not an exchange.
- The tests use copies of the responses in PayPal's OpenAPI documents. They have not been run against PayPal's sandbox or live API.
