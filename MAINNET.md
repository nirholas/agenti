# Going live on mainnet

What agenti's payment packages need before a real payment, and what has been proven so far. Nothing here has run on mainnet yet: every test uses local keys, a reference facilitator or a fake RPC. Going live, funding wallets and the first real payment wait for the owner's OK.

## What is verified

- `@agenti/gateway` (`paywall`, `mcpPaywall`), `@agenti/sdk` (`withPayment*`) and `@agenti/server` pass the seller attacks A1–A14 of [docs/x402-correctness.md](docs/x402-correctness.md) in `@agenti/conformance`, with real signatures over the Base mainnet USDC domain (`"USD Coin"`/`"2"`) and a simulated chain.
- `@agenti/facilitator` passes the facilitator checks with unfunded payers and a fake RPC. Replay (A9) and concurrent settlement (A10) against a real chain still need a fork run (below).
- The payment signature is secp256k1 (EVM) or Ed25519 (Solana). None of it is post-quantum.

## Seller (gateway, server or sdk)

| Setting | Value |
| --- | --- |
| `payTo` / `address` | An address you control. Required, no default. `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` is refused everywhere: its key is lost. |
| network | `base` (`eip155:8453`) or `arbitrum` (`eip155:42161`), set on purpose |
| `AGENTI_FACILITATOR_URL` | Required on mainnet. x402.org only settles testnets. |
| Hosting | Any Node 22.20+ host. For browsers, add CORS that exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE` and allows `PAYMENT-SIGNATURE`. |

## Self-hosted facilitator

| Setting | Value |
| --- | --- |
| `FACILITATOR_PRIVATE_KEY` | A fresh gas wallet, used for nothing else |
| `FACILITATOR_NETWORKS` | Only the funded chains, e.g. `eip155:8453` |
| `AGENTI_RPC_BASE` / `BASE_RPC_URL` | Your own RPC; verify simulates every transfer through it |
| Gas | About 0.002 ETH on Base covers a few hundred settlements at ~60–80k gas each; top up from `GET /balances` |
| Instances | One per settler key; spent nonces live in memory |

## Before the first real payment

1. Fork test: with anvil (`--fork-url` a Base RPC) and a funded **fresh** payer (never anvil's default accounts as payees: they carry EIP-7702 sweeper code on mainnet), run the facilitator suite and a settle:
   `CONF="packages/conformance/node_modules/.bin/tsx packages/conformance/src/bin.ts"; $CONF facilitator --url http://127.0.0.1:3402 --network eip155:8453 --settle`
   With a funded payer, F2 must then read isValid true. The suite always marks A9/A10 needs-fork, so prove them on the fork by hand: settle one signed payment, then send the same payload to `/settle` again and twice at once; exactly one transaction may land.
2. Run the seller suite against the deployed seller config pointed at the reference facilitator (`$CONF seller ...`, see the conformance README). No failures allowed.
3. First real payment, $0.01 on Base, from an agenti wallet holding about $1 of USDC:
   `PAYER_KEY=0x... node --input-type=module -e "import { agenti } from '@agenti/sdk'; const r = await agenti({ evm: { privateKey: process.env.PAYER_KEY } }).pay('https://your-seller/route'); console.log(r.status, r.headers.get('payment-response'))"`
   Record the transaction hash.
