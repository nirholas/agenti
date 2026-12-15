# @agenti/plugin-stripe

Take card payments for an agent through Stripe and pay the balance out to a bank account. Uses the official `stripe` SDK.

```bash
npm install @agenti/plugin-stripe
```

```ts
import { stripePlugin } from '@agenti/plugin-stripe'

const { client } = stripePlugin({
  secretKey: process.env.STRIPE_SECRET_KEY!,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
  maxPayoutMinor: '50000', // $500.00
})

const checkout = await client.createCheckout({
  amountMinor: 1999n, currency: 'usd', name: 'Market report',
  successUrl: 'https://example.com/thanks', idempotencyKey: 'order-1001',
})
// Send the buyer to checkout.url
```

## Confirm a payment

A created checkout is not a payment. Deliver the goods when the webhook says so:

```ts
app.post('/stripe', async (c) => {
  const event = await client.verifyWebhook(await c.req.text(), c.req.header('stripe-signature'))
  if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
    await deliver(event.data.object.metadata)
  }
  return c.text('ok')
})
```

Pass the raw body. Parsed and re-encoded JSON does not verify.

## Pay out

```ts
const payout = await client.createPayout({ amountMinor: 5000n, currency: 'usd', idempotencyKey: 'payout-77' })
payout.status // usually 'pending'
```

Payouts are refused until `maxPayoutMinor` is set. The limit applies to each payout, not to a day.

## Limits

- You need a Stripe account. Payouts need a verified account with a bank account attached.
- A payout can take days and can still fail. Check it with `getPayout()` or the payout webhooks.
- The tests run the Stripe SDK against a fake local server. They have not been run against a Stripe account, so try your flow in Stripe's test mode first.
