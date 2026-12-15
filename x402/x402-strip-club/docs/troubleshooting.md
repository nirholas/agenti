# Troubleshooting

<!-- description: Fixes for common x402 Strip Club problems: wallets, devnet USDC, payment error codes, settlement timeouts, proxies and rate limits. -->

## The page stays on "Loading the night…"

- Open the browser console. A WebGL error means the browser or GPU cannot run
  WebGL 2; try another browser or enable hardware acceleration.
- Avatars and clips load from `CLUB_ASSET_ORIGIN` (three.ws by default). If that
  origin is blocked on your network, the dancers cannot load. Host the assets
  yourself ([assets](assets.md)).

## "Payments are unavailable" or the Tip buttons stay disabled

The client could not read `/api/club/config`. Check that the server is running
and that a proxy is not rewriting `/api/*`.

## No wallet found

The checkout looks for Wallet Standard wallets and injected Phantom, Solflare and
Backpack. Install one, unlock it, and reload. On a phone, use the checkout's
**Open in Phantom** button to load the club inside the wallet's browser.

## `insufficient_funds`

The wallet needs USDC on the club's network for the price. Without a fee sponsor
(`CLUB_FEE_PAYER_KEY`) it also needs a little SOL for the network fee. On devnet,
get SOL from <https://faucet.solana.com> and USDC from <https://faucet.circle.com>.

## `wrong_recipient` or `simulation_failed` on every payment

The recipient's USDC token account probably does not exist. Send any amount of
USDC to `CLUB_PAY_TO` once, on the same network, to create it.

## `settlement_timeout`, or "Your payment was sent but has not confirmed yet"

The transaction did not confirm in time, usually because the RPC is rate limited
or congested. Use your own `SOLANA_RPC_URL`. The payment may still land, so do
not sign a new one: the checkout's **Check again** button re-sends the same
signed payment, and the server picks up where it stopped (a dance is booked once
it confirms, and the buyer is never charged twice). Agents do the same by
repeating the request with the same `PAYMENT-SIGNATURE`. A fresh payment is
offered only after a final failure such as `settlement_failed` or
`blockhash_expired`.

## `payment_in_progress` (429)

Only when the club sponsors fees: the same wallet already has a payment
settling. Wait for `Retry-After` (2 seconds) and send the request again. Clients
that tip in parallel from one wallet should queue their payments.

## `sponsor_refused` (429)

The club sponsors network fees, and this wallet's payments failed on chain 5
times in the last hour (usually: not enough USDC). The club stops paying fees for
it for the rest of the hour. Top up the wallet's USDC and try again after
`Retry-After` (10 minutes).

## `wrong_network`: "… is not on Solana devnet"

The wallet's account is on a different Solana network from the club. Switch the
wallet to the club's network (Phantom: Settings → Developer Settings → Testnet
Mode, then Solana Devnet) and try again. The checkout never pays on another network.

## The live feed does not update behind a proxy

The proxy is buffering Server-Sent Events. See the proxy settings in
[deploy](deploy.md#reverse-proxy).

## Everyone shares one rate limit

Behind a proxy every request comes from the proxy's address. Set
`CLUB_TRUST_PROXY=1`.

## Tests

`npm test` runs everything that needs no external service. The Postgres store
tests run when `CLUB_TEST_DATABASE_URL` points at a database they may write to:

```sh
CLUB_TEST_DATABASE_URL=postgres://club:club@localhost:5432/club_test npm test
```
