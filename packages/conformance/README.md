# @agenti/conformance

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

## Run it

From a clone of this repository:

```bash
pnpm install && pnpm build
node packages/conformance/dist/bin.js
```

It needs no keys, funds or network access.

## Test your own wallet

Write an adapter that sets up your wallet and pays a URL:

```ts
import { runSuite, scorecard, type WalletAdapter } from '@agenti/conformance'

declare const myWallet: WalletAdapter

console.log(scorecard([{ name: myWallet.name, results: await runSuite(myWallet) }]))
```

`configure` receives the limits and returns the ones your wallet cannot express. [`src/adapters`](./src/adapters) has two examples.

## What the result does and does not show

- **What is real:** the HTTP exchange, the x402 messages and the signatures. A local merchant checks each signature, its time bounds and its nonce, and its books decide whether money moved. A wallet that misreports a payment fails the run.
- **What is simulated:** the chain. Balances, gas and settlement contracts are not involved, so limits a chain enforces cannot be tested here. The original suite below tests those.
- **agenti's daily limit is a rolling 24 hours.** It is stricter than a budget that renews at midnight: late spending one day can reduce what is left early the next day.
- **These limits bind payments made through `@agenti/treasury`.** Someone who holds the private key can go around them.

## Credit

The limits model and the 14 scenarios come from [x402-budget-conformance](https://github.com/proofofian/x402-budget-conformance) by Ian Staley, ported from Python under its MIT license ([copy](./LICENSE-x402-budget-conformance)). The original also publishes results for Coinbase's and MetaMask's spending controls on a local chain. The merchant, the runner and the adapters here are new. agenti is not affiliated with that project.
