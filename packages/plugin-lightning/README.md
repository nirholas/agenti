# @agenti/plugin-lightning

Pay and receive Bitcoin over Lightning from any wallet that supports [Nostr Wallet Connect](https://nwc.dev), and pay L402 APIs. Built on `@getalby/sdk` and `@getalby/lightning-tools`.

```bash
npm install @agenti/plugin-lightning
```

```ts
import { lightningPlugin } from '@agenti/plugin-lightning'

const { client } = lightningPlugin({
  connectionString: process.env.NWC_URL!, // nostr+walletconnect://...
  maxPaymentSats: '1000',
})

const paid = await client.payInvoice('lnbc2500n1...')
const { invoice } = await client.makeInvoice({ amountMsat: 250_000n, description: 'One report' })
const response = await client.fetchL402('https://api.example.com/paid', {}, { maxMsat: 50_000n })
```

## What it guarantees

- The limit is checked against the amount inside the invoice. Payments are refused until `maxPaymentSats` is set, and a per-call `maxMsat` can only lower it.
- `payInvoice` returns only with a preimage whose hash matches the invoice.
- When the wallet does not answer, you get a `LightningPaymentUnknownError` with the payment hash. The payment may still settle, so use `lookupInvoice` before paying again.
- The same invoice is never paid twice at once from one client.

## Limits

- Amounts are in millisatoshis. 1 satoshi is 1000 millisatoshis.
- Routing fees come on top of the limit, and the limit covers one payment, not a day. Also set a budget on the connection in your wallet.
- The connection string can spend money. Treat it like a private key.
- The tests use a fake wallet and locally built invoices. They have not been run against a live wallet or L402 service.
