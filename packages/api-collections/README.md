# API collections

Postman and Bruno collections for the HTTP servers in this repository, plus a worked x402 payment.
Both are generated from [`packages/api/openapi.yaml`](../api/openapi.yaml).

- **Postman**: import `agenti.postman_collection.json`.
- **Bruno**: open the `bruno` folder as a collection and choose the `local` environment.

Start the servers you want to call first:

```bash
npx agenti-facilitator     # port 3402
npx @agenti/mcp --http     # port 3000
npx agenti-simstudio       # port 3200
```

## Pay an x402 API by hand

1. Set `paidUrl` and send **1. Ask for the price (402)**. The console shows the decoded terms.
2. Sign a payment in your terminal. This prints a header and sends nothing:

   ```bash
   agenti pay https://api.example.com/report --max 0.10 --print-header
   ```

3. Put the value in `paymentHeader` and send **2. Retry with the payment**. This spends real money.

The signing step stays outside the collection on purpose: Postman can sync variables to its cloud, and
a wallet key should never be in one. The Sim Studio routes that trade or pay do take a key in the body,
because that is how the bridge works. Use a small test wallet with them.

## Regenerate

```bash
pnpm --filter @agenti/api-collections generate
```

The tests fail when the collections differ from the document, or when the document differs from the
routes the servers really answer.
