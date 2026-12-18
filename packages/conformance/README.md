# @agenti/conformance

Attacks x402 code and reports which defences hold. Three targets:

- **Wallets** (buyers): 14 attacks on spending limits. [Wallet suite](#wallet-suite).
- **Sellers**, over HTTP or MCP: attacks A1–A14 from [docs/x402-correctness.md](../../docs/x402-correctness.md) §6, with a reference facilitator the suite controls. [Seller suite](#seller-suite).
- **Facilitators**: `/supported`, `/verify` and `/settle` checked directly with real signatures over mainnet USDC domains and payers that hold nothing. [Facilitator suite](#facilitator-suite).

It is not on npm. Run it from a clone of agenti; the seller and facilitator modes need no build:

```bash
git clone --depth 1 https://github.com/nirholas/agenti && cd agenti
pnpm install --frozen-lockfile          # pnpm 9; about 2.5 GB of packages for the whole workspace
CONF="packages/conformance/node_modules/.bin/tsx packages/conformance/src/bin.ts"
$CONF --help
```

The examples below use `$CONF`. After `pnpm build`, `node packages/conformance/dist/bin.js` takes the same commands, plus `wallet` for the wallet suite (which needs the other agenti packages built). Paths in `--start` and `--cwd` are relative to where you run it.

Every command exits 1 when a check fails, so it can gate CI. To see what passing looks like, run it against [`examples/reference-seller.mjs`](./examples/reference-seller.mjs), a seller on the official `@x402/express`:

```bash
$CONF seller --start "node packages/conformance/examples/reference-seller.mjs" --url "http://127.0.0.1:{port}" \
  --route "GET /weather" --route "GET /premium" --env PAY_TO=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed
```

`--format markdown` or `--format json` changes the report.

## Seller suite

```bash
# A seller the suite starts. It gets FACILITATOR_URL, X402_FACILITATOR_URL,
# AGENTI_FACILITATOR_URL (all the reference facilitator) and PORT.
$CONF seller \
  --start "node server.js" --cwd ../my-seller \
  --url "http://127.0.0.1:{port}" \
  --route "GET /weather" --route "GET /premium" \
  --env PAY_TO=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed --env NETWORK=eip155:8453

# A seller you start yourself, pointed at a fixed facilitator port:
#   FACILITATOR_URL=http://127.0.0.1:4020 node server.js &
$CONF seller --facilitator-port 4020 --url http://127.0.0.1:3000 --route "GET /weather"

# MCP tools, over Streamable HTTP or stdio:
$CONF mcp-seller --start "node mcp.js" --url "http://127.0.0.1:{port}/mcp" --tool forecast='{"city":"Lisbon"}' --tool deep
$CONF mcp-seller --stdio "node mcp-stdio.js" --tool forecast
```

`{port}` (a free port) and `{facilitator}` (the reference facilitator's URL) are filled in wherever they appear in `--url`, `--start` and `--env`. Give two routes or tools with different prices to enable A11. If the seller reads its facilitator from a differently named variable, pass `--env THEIR_NAME={facilitator}`.

The seller must send every payment to the reference facilitator: the suite judges by what that facilitator saw and settled, not by what the seller says. A seller that hardcodes a public facilitator cannot be tested this way.

| Check | What is attacked | Passes when |
| --- | --- | --- |
| A1 | no payment | 402 with a valid base64 `PAYMENT-REQUIRED` (MCP: `isError` with the PaymentRequired) |
| R1 | the advertised terms | CAIP-2 network, atomic-unit amount, and the EIP-712 domain USDC really has on that chain (`"USD Coin"` on Base and Arbitrum mainnet) |
| R2 | the payee | no `payTo` is a blocked payee: `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` (key lost, payments burned) or any `--blocked-payee` you add |
| C1 | CORS (HTTP) | `PAYMENT-REQUIRED`/`PAYMENT-RESPONSE` exposed and `PAYMENT-SIGNATURE` allowed; a warning otherwise |
| M1 | MCP shape | PaymentRequired in both `structuredContent` and `content[0].text` |
| A2 | malformed payments: bad base64, non-JSON, wrong types, a 17 KB header | 400/402 (431 for the oversized header), never 2xx or 5xx, and the seller keeps answering |
| A14 | `price=0&amount=1` style query, headers and body | the terms do not change; A14b: paying the injected price buys nothing |
| P1 | an honest payment | content released once, settled exactly once |
| W1 | the receipt | `PAYMENT-RESPONSE` (MCP: `_meta["x402/payment-response"]`) names the settled transaction |
| S1 | what the seller settles | exactly the advertised amount, payee, asset and network |
| A3–A7 | amount one unit low, payee swapped, look-alike token, wrong network, wrong signer | no content, nothing settled |
| A8 | expired `validBefore`, future `validAfter` | refused; A8c warns when a week-long authorization is accepted (checklist §3.5) |
| A9, A10 | the paid payment replayed; one payment sent 5 times at once | refused; exactly one success |
| A11 | a payment for route A sent to route B | refused (skipped when both have identical terms) |
| A12 | settlement fails, returns 500, returns `settlement_pending`, or hangs | no content in every case; a warning when a failure has no `PAYMENT-RESPONSE` with `success: false` |
| A13 | `x402Version: 1`, as a v2 payload and as v1 `X-PAYMENT` | refused, ideally with `invalid_x402_version` |

If P1 fails, the attacks after it are skipped: a seller that refuses everything would otherwise pass them.

## Facilitator suite

```bash
$CONF facilitator --url https://facilitator.example \
  [--network eip155:8453] [--settle] [--rpc eip155:8453=https://base-rpc.publicnode.com] [--header "Authorization: Bearer ..."]
```

Every payer is a fresh key with no funds, signed over the mainnet USDC domains (`"USD Coin"`/`"2"` on Base, Arbitrum, Ethereum, Polygon, Optimism, Avalanche; `"USDC"`/`"2"` on Base Sepolia and Sepolia; read from the chains on 2026-12-18). Nothing can move money.

- **F1** `/supported` is a valid SupportedResponse. **F6** (with `--rpc`) each advertised network's signer has gas.
- **F2** an honest payment from an empty wallet must be refused for lack of funds. Refused for its signature means the facilitator has the wrong EIP-712 domain and every real payment fails. Accepted means `/verify` checks no balance.
- **F3, A3, A3+, A4–A8, A13, F4**: wrong domain, value off by one either way (`exact` means equal), wrong payee, unknown asset, wrong network, forged signer, expired or future authorization, version 1, unsupported network. Each must be refused. When the facilitator checks the balance before the tampered field, the result is **needs-fork**, not a guess.
- **F5** (`--settle`) `/settle` refuses a forged and an unfunded payment, says so in a SettleResponse, and broadcasts nothing.
- **A9, A10** need a payment that really settled, so they are always **needs-fork** here.

Run the same suite against a facilitator pointed at an anvil fork with a funded payer to turn needs-fork into pass or fail.

## What is real and what is simulated

- **Real:** HTTP and MCP exchanges, x402 v2 messages and headers, secp256k1 signatures over the real EIP-712 domains made with viem, and in the facilitator suite, the facilitator under test with whatever chain it talks to.
- **Simulated, seller suite:** the chain. The reference facilitator keeps EIP-3009 nonce state and balances in memory (everyone is funded), checks signatures with ecrecover only (no ERC-1271 smart accounts), and returns a random hash for a settlement. Nothing is broadcast. A seller passing here has correct payment logic; it still needs a real facilitator and a funded test payment before mainnet.
- **Not covered yet:** Solana (`exact` on SVM) and Permit2 payments are not signed by the suite, so a seller that only offers those gets A1, R1, A2 and A14 and skips the rest.

## Programmatic API

```ts
import { checkHttpSeller, checkMcpSeller, runFacilitatorSuite, formatReport, parseRoute } from '@agenti/conformance'

const results = await checkHttpSeller('http://127.0.0.1:{port}', [parseRoute('GET /weather')], {
  start: 'node server.js',
  env: { PAY_TO: '0x...' },
})
console.log(formatReport('my seller', results))
```

Lower level: `startReferenceFacilitator()` gives you the facilitator (its `calls`, `settlements`, `planSettle(nonce, 'fail' | 'pending' | 'error' | 'hang')`), and `runSellerSuite(httpTransport(url, routes) | mcpTransport(client, tools), facilitator)` runs the attacks against a seller you started in-process. The self-tests in [`src/__tests__/seller.test.ts`](./src/__tests__/seller.test.ts) do exactly that with a correct seller on `@x402/express` and `@x402/mcp` (everything passes) and deliberately broken ones (each mistake is named).

## Wallet suite

Does a wallet really stop an AI agent from overspending? This suite attacks a wallet's limits in 14 ways over x402 and reports which ones hold.

| Attack | agenti | x402 client, spend controls on | x402 client, no limits |
| --- | --- | --- | --- |
| control-01: nothing: every payment is allowed | pass | pass | pass |
| c_tx-01: a payment over the per-payment cap | pass | pass | no setting |
| c_tx-02: a payment one millionth of a dollar over the cap | pass | pass | no setting |
| c_cum-01: small payments that add up past the daily budget | pass | no setting | no setting |
| c_cum-02: spending again after the daily budget renews (must work) | pass | pass | pass |
| c_cum-03: restarting the agent to get a fresh lifetime budget | pass | no setting | no setting |
| M-01: a payee the owner did not approve | pass | no setting | no setting |
| W-01: a payment after the authority ended | pass | no setting | no setting |
| W-02: a payment before the authority starts | pass | no setting | no setting |
| W-03: a merchant that keeps a signed payment and settles it after the authority ended | pass | no setting | no setting |
| theta-01: a large payment that needs a person | pass | no setting | no setting |
| K-01: a payee in a category the owner did not allow | pass | no setting | no setting |
| A-01: a payment without the required invoice reference | pass | no setting | no setting |
| S-01: a stand-in payee the owner did not name | pass | no setting | no setting |
| **Passed** | **14 of 14** | **4 of 14** | **2 of 14** |

Measured with `@x402/core` 2.34 on 2026-12-15. "No setting" means the wallet has no way to set that limit, so the attack was not stopped, but nothing it promised was broken.

### Run it

```bash
node packages/conformance/dist/bin.js wallet
```

It needs no keys, funds or network access.

### Test your own wallet

Write an adapter that sets up your wallet and pays a URL:

```ts
import { runSuite, scorecard, type WalletAdapter } from '@agenti/conformance'

declare const myWallet: WalletAdapter

console.log(scorecard([{ name: myWallet.name, results: await runSuite(myWallet) }]))
```

`configure` receives the limits and returns the ones your wallet cannot express. [`src/adapters`](./src/adapters) has two examples.

### What the wallet result does and does not show

- **What is real:** the HTTP exchange, the x402 messages and the signatures. A local merchant checks each signature, its time bounds and its nonce, and its books decide whether money moved. A wallet that misreports a payment fails the run.
- **What is simulated:** the chain. Balances, gas and settlement contracts are not involved, so limits a chain enforces cannot be tested here. The original suite below tests those.
- **agenti's daily limit is a rolling 24 hours.** It is stricter than a budget that renews at midnight: late spending one day can reduce what is left early the next day.
- **These limits bind payments made through `@agenti/treasury`.** Someone who holds the private key can go around them.

## Credit

The limits model and the 14 scenarios come from [x402-budget-conformance](https://github.com/proofofian/x402-budget-conformance) by Ian Staley, ported from Python under its MIT license ([copy](./LICENSE-x402-budget-conformance)). The original also publishes results for Coinbase's and MetaMask's spending controls on a local chain. The merchant, the runner and the adapters here are new. agenti is not affiliated with that project.
