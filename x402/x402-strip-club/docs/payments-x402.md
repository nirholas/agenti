# Payments with x402

x402 Strip Club sells two things: a cover charge at the door and a dance. Both are
[x402](https://x402.org) resources. x402 brings back HTTP status `402 Payment
Required`: a client asks for a resource, the server answers with a price, the
client pays and asks again with proof of payment.

The club uses x402 version 2 with the `exact` scheme, in USDC on Solana. The club
server verifies and settles every payment itself. There is no facilitator and no
third party between the buyer's wallet and your wallet.

## Prices

| Resource | Route | Default | Variable |
|---|---|---|---|
| A dance | `GET /api/x402/dance-tip?dancer=1&dance=rumba` | $0.001 | `CLUB_TIP_PRICE` |
| The cover | `GET /api/x402/club-cover` | $0.01 | `CLUB_COVER_PRICE` (`0` opens the door for free) |

Prices are USDC amounts with up to 6 decimals. On the wire they are integer
"atomics": $0.001 is `"1000"`.

## The flow

```text
browser / agent                club server                      Solana
      │  GET /api/x402/dance-tip     │                              │
      │─────────────────────────────▶│                              │
      │  402 + PAYMENT-REQUIRED      │                              │
      │◀─────────────────────────────│                              │
      │  build + sign USDC transfer  │                              │
      │  GET + PAYMENT-SIGNATURE     │                              │
      │─────────────────────────────▶│ verify offline               │
      │                              │ simulate ───────────────────▶│
      │                              │ send + confirm ─────────────▶│
      │  200 ticket + PAYMENT-RESPONSE                              │
      │◀─────────────────────────────│ broadcast tip to the room    │
```

### 1. The price

An unpaid request gets `402` with a `PAYMENT-REQUIRED` header: base64-encoded
JSON. The body carries the same JSON.

```json
{
  "x402Version": 2,
  "error": "payment_required",
  "resource": { "url": "https://club.example.com/api/x402/dance-tip?dancer=1&dance=rumba", "description": "…", "mimeType": "application/json" },
  "accepts": [{
    "scheme": "exact",
    "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
    "amount": "1000",
    "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    "payTo": "<CLUB_PAY_TO>",
    "maxTimeoutSeconds": 60,
    "extra": { "name": "USDC", "decimals": 6, "selfPay": true }
  }]
}
```

`network` is a CAIP-2 id. The example is devnet; mainnet is
`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` with USDC mint
`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`.

### 2. The payment

The buyer signs a Solana transaction that does exactly one thing: a USDC
`TransferChecked` of `amount` from their token account to the token account of
`payTo`. Compute budget instructions may set a compute limit and priority fee.

Who pays the network fee depends on `extra`:

- **`extra.feePayer` present** (the server has `CLUB_FEE_PAYER_KEY`): the
  transaction's fee payer is that address. The buyer signs as the transfer
  authority only and needs no SOL. This is what standard x402 Solana clients
  such as `@x402/svm` expect.
- **`extra.selfPay: true`** (no fee payer configured): the buyer is the fee
  payer and needs a little SOL, about 0.000005 SOL per payment.

The browser checkout asks the server to build the transaction
(`POST /api/x402-checkout?action=prepare`), has the wallet sign it, and wraps it
in a payment payload (`action=encode`). Agents can build it themselves; see
[examples/tip-agent.mjs](../examples/tip-agent.mjs).

Two transactions with identical bytes are the same payment, on chain and to the
club's replay guard. A client that may pay the same price twice within one
blockhash (about a minute) should vary something, for example the compute unit
limit or price; the checkout and the example agent add a small random jitter.

The buyer then repeats the request with header
`PAYMENT-SIGNATURE: base64(PaymentPayload)` (the legacy `X-PAYMENT` header is
also accepted):

```json
{
  "x402Version": 2,
  "scheme": "exact",
  "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
  "resource": { "url": "…" },
  "accepted": { "…the accept you chose…": "" },
  "payload": { "transaction": "<base64 serialized transaction>" }
}
```

### 3. Verification

Before anything touches the network, the server checks the transaction offline:

- It decodes as a Solana transaction (legacy or v0, without address lookup
  tables) and every instruction is allowed: `setComputeUnitLimit` and
  `setComputeUnitPrice` at most once each, at most one idempotent creation of the
  recipient's token account, and exactly one `TransferChecked` from a plain
  (non-multisig) wallet.
- The transfer moves the configured mint, to the associated token account of
  `CLUB_PAY_TO`, for exactly the price, with 6 decimals. Token and Token-2022
  programs are both recognised.
- Compute budget settings are under the caps (at most 200,000 compute units and
  50,000 micro-lamports per unit), so a buyer cannot burn a sponsor's SOL on
  priority fees. When the club sponsors fees (`CLUB_FEE_PAYER_KEY`), a
  transaction that sets a unit price must also set a unit limit; otherwise the
  network's default limit would raise the most the sponsor can pay
  (`compute_budget_exceeded`). The club's checkout and the MCP server always set both.
- The buyer's Ed25519 signature is valid.
- When the server sponsors the fee, its fee payer appears in no instruction, so
  the transaction cannot spend the sponsor's own funds.
- The payload's network and accepted requirements match what the server
  currently charges.
- The transaction signature has never been seen before. It is reserved in the
  store before sending, so two concurrent submissions of the same payment
  cannot both succeed.

### 4. Settlement

The server simulates the transaction, sends it, re-sends it every two seconds
and waits for `confirmed` status until the blockhash expires (at most 60
seconds). Only then does it record the payment and return the resource. If
anything fails, the buyer gets `402` (or `503` when the problem is on the
server's side) with a reason code, a `message` and a fresh `PAYMENT-REQUIRED`
header, and nothing is recorded as a tip.

A payment that failed simulation was never sent; the same signed transaction can
be retried, for example after topping up. A payment that was sent but not seen
confirmed in time (`settlement_timeout`) may still land: repeat the same request
with the same `PAYMENT-SIGNATURE` and the server checks the chain again, returning
the resource if it landed or closing the payment if its blockhash expired.

Failure bodies carry `retrySamePayment: true` when the right move is to resend
the same `PAYMENT-SIGNATURE` to learn the outcome (a `settlement_timeout` after
the transaction was sent, or `replayed` for a payment that is still settling).
Without it, sign a new payment only after reading the fresh `402`. A payment the
server reserved but never finished (a crash mid-settlement) is picked up again
on retry once it is older than the settle timeout plus 60 seconds.

When the club sponsors fees (`CLUB_FEE_PAYER_KEY`), it settles one payment at a
time per paying wallet: a second payment from the same wallet while one is in
flight gets `429 payment_in_progress` with `Retry-After: 2`. This stops a buyer
from making the sponsor pay fees for many transactions that cannot all succeed.
If a wallet's payments still fail on chain 5 times within an hour, the club stops
sponsoring that wallet for the rest of the hour (`429 sponsor_refused`,
`Retry-After: 600`).

Payments that timed out and were never retried are checked in the background
every minute. Ones that can no longer land are closed. Ones that landed stay
collectable: the buyer's retry with the same payment header still delivers the
resource. Each is counted once in `payments_uncollected_total` on `/metrics`
and logged as a warning, so the operator sees paid but undelivered resources.

### 5. The receipt

The `200` response carries the resource (the dance ticket or the door pass) and a
`PAYMENT-RESPONSE` header (also sent as `X-PAYMENT-RESPONSE`):

```json
{ "success": true, "transaction": "<signature>", "network": "solana:…", "payer": "<buyer address>" }
```

The tip is written to the store and broadcast to everyone in the room.

## Error codes

| Code | Status | Meaning |
|---|---|---|
| `payment_required` | 402 | No payment was sent |
| `invalid_payload` | 402 | The header is not valid base64 JSON, the envelope is not x402 v2 `exact`, or the transaction does not decode |
| `wrong_network` | 402 | The payment is for another network |
| `wrong_asset` | 402 | The transfer is not the configured USDC mint |
| `wrong_recipient` | 402 | The transfer does not go to the token account of `CLUB_PAY_TO` |
| `wrong_amount` | 402 | The amount (or decimals) is not exactly the price of this resource |
| `disallowed_instruction` | 402 | The transaction does something besides paying, or uses address lookup tables |
| `compute_budget_exceeded` | 402 | The compute unit limit or price is above the cap, or (sponsored mode) a unit price is set without a unit limit |
| `bad_signature` | 402 | A required signature is missing or invalid, or the signer set is wrong |
| `fee_payer_misuse` | 402 | The fee payer is not the one the `402` asked for, or the sponsored fee payer is used by an instruction |
| `replayed` | 402 | This transaction was already used, is on chain but was never settled by this club (sign a new payment), or is being settled right now (`retrySamePayment: true`) |
| `insufficient_funds` | 402 | Not enough USDC in the paying token account |
| `insufficient_sol` | 402 | A self-paying buyer has no SOL for the network fee |
| `simulation_failed` | 402 | The network rejected the transaction in simulation (often: the buyer has no USDC token account) |
| `blockhash_expired` | 402 | The transaction's blockhash expired before it was sent; sign a new one |
| `settlement_failed` | 402 | The transaction landed on chain but failed |
| `settlement_timeout` | 402 | The transaction was not seen confirmed in time. It may still land: resend the same payment once (`retrySamePayment: true`). If its blockhash expired it can no longer land; then pay again |
| `payment_in_progress` | 429 | Sponsored mode only: another payment from this wallet is still settling. Retry after `Retry-After` seconds |
| `sponsor_refused` | 429 | Sponsored mode only: this wallet's payments failed on chain 5 times in the last hour, so the club does not sponsor its fees for now. Check its USDC balance; retry after `Retry-After` (600 s) |
| `fee_sponsor_unavailable` | 503 | The server's fee payer is out of SOL; nothing was charged |
| `rpc_unavailable` | 503 | The server could not reach its Solana RPC; nothing was sent |

## The door

`/api/x402/club-cover` works like a tip. After settlement the bouncer checks the
paying wallet against the ban list and counts its earlier tips to pick a tier:
newcomer (no tips), regular (1 to 9) or VIP (10 or more). The ban check runs
after verification and before settlement, so a banned wallet gets
`admitted: false` and is not charged. A pass is valid for six hours and
the browser remembers it, so a reload does not charge again.

With `CLUB_COVER_PRICE=0` the door is free: the route returns a pass with
`free: true` and no payment.

## Demo mode

With `CLUB_PAYMENTS=demo` (the default) every paid route answers `200` straight
away with `demo: true`, no payer and no transaction. Tickets still carry the
configured price in `amountAtomics`, so the demo leaderboard shows what the
evening would have earned. Nothing touches Solana. The static demo
build behaves the same way inside the browser.

## Going live on mainnet

1. Use a wallet you control for `CLUB_PAY_TO` and make sure its USDC token
   account exists: receive any amount of USDC once, or create the account in
   your wallet.
2. Set `SOLANA_RPC_URL` to your own RPC endpoint. Public endpoints rate-limit
   sending and confirming.
3. Optional: fund a separate fee-payer wallet with a little SOL and point
   `CLUB_FEE_PAYER_KEY` at its keypair file.
4. Use Postgres (`DATABASE_URL`) so the replay guard and the ledger survive
   restarts.
5. Test the whole flow on devnet first: [tutorial 2](tutorials/02-accept-real-tips-on-devnet.md).
