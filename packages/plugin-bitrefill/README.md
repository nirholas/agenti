# @agenti/plugin-bitrefill

Buy gift cards, eSIMs and mobile top-ups with crypto or a Bitrefill balance.

```bash
npm install @agenti/plugin-bitrefill
```

```ts
import { bitrefillPlugin } from '@agenti/plugin-bitrefill'

const { client } = bitrefillPlugin({ apiKey: process.env.BITREFILL_API_KEY! })

const [card] = await client.search('amazon', { country: 'US' })

const invoice = await client.createInvoice({
  products: [{ productId: card.id, value: 50 }],
  paymentMethod: 'usdc_base',
  refundAddress: '0xYourWallet',
})
// Send exactly invoice.payment.price to invoice.payment.address, then:
const { orders } = await client.waitForInvoice(invoice.id)
orders[0].redemptionInfo
```

Top-ups take `phoneNumber` in E.164 format. eSIM orders use `kind: 'esim'` and a plan such as `value: '3GB, 30 Days'`. With `paymentMethod: 'balance'` and `autoPay: true`, Bitrefill charges your account balance at once.

To try it for free, order `test-gift-card-code` with `paymentMethod: 'balance'`.

## Limits

- You need a Bitrefill API key.
- The plugin does not send crypto. Your wallet pays the invoice.
- `waitForInvoice` can time out while a payment is still confirming. Look the invoice up again before paying twice.
- Redemption codes are as good as cash. Keep them out of logs.
- Written against the v2 API documentation as of December 2026 and tested with copies of its example responses. It has not been run against a live account.

`@agenti/sdk` also has an older `bitrefill` module. Use this plugin instead: the older module calls endpoints and fields that the current API does not have.
