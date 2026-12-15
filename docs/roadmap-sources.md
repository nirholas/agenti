# What the roadmap is built on

For each [roadmap](https://github.com/nirholas/agenti#roadmap) item: the code it reuses, and how it was checked as of 2026-12-15.

"Fork" means a local copy of a real network (anvil), with the real deployed contracts and throwaway keys. Nothing was paid or signed on a public network. Reads were made against public networks.

## v0.2, v0.8 and v0.9: multi-chain SDK (`packages/core`, `packages/sdk`, `packages/facilitator`)

| Item | Reuses |
|---|---|
| Chains, USDC and USDT | viem, Circle and Tether address lists. Symbol, decimals and signing domain were read from each contract |
| USDT over x402 | `@x402/evm` (EIP-3009 where the token has it, Permit2 elsewhere) |
| ENS and SNS names | viem, `@bonfida/spl-name-service` |
| Pay in any token | Jupiter on Solana, the Uniswap or Bridge plugin elsewhere, with a Pyth or CoinGecko price check |
| Gas abstraction | EIP-3009 through a facilitator, and the official x402 gas sponsoring extensions |

## v0.3 and v1.0: identity and trust (`packages/trust`)

| Item | Reuses | Checked |
|---|---|---|
| ERC-8004 registration and wallet link | official ERC-8004 contracts | Base fork |
| Reputation | scoring from `nirholas/x402-reputation`, over payments read from the chain | unit tests, and one real Base and one real Solana transfer read back |
| `.well-known/agent.json` | SDK discovery, A2A agent card | local HTTP |
| DIDs | `did-resolver` | unit tests |
| Payment credentials | `did-jwt-vc` | unit tests |
| Agent registry | search from `nirholas/x402-skill-registry`, with listings signed by the agent's wallet | unit tests, and live imports from two x402 bazaars |
| Trust score, fraud checks, blocklist | new | unit tests |

## v0.4, v0.6, v0.9 and v1.0: commerce (`packages/commerce`, `packages/contracts`)

| Item | Reuses | Checked |
|---|---|---|
| Payment channels, streams, batch claims | official x402 `batch-settlement` | Base fork. The Solana side is set up but has not run |
| Invoices | EIP-712, A2A | local chain |
| Escrow | `LoxleyEscrow` from `nirholas/loxley`, a new M-of-N attestor, and x402 `auth-capture` | Foundry tests, local chain, Base fork. Not audited, not deployed |
| Verified work | the escrow above | local chain |
| Negotiation | the offer chain of `nirholas/x402-negotiator`, signed by wallets | unit tests |
| Pipelines, netting | new | unit tests, and a local chain for netting |
| Facilitator failover | `nirholas/loxley` router, stricter: a settlement is never retried once the facilitator may have seen it | unit tests |
| Revenue splits | 0xSplits V2 | Base fork. Solana instructions only |

## v0.5, v0.6, v0.8 and v0.9: treasury (`packages/treasury`)

| Item | Reuses | Checked |
|---|---|---|
| Budgets, roles, delegation | policy engine of `nirholas/x402-agent-wallet`, changed to exact amounts and reserved before signing | unit tests with concurrent payments |
| Approvals | idea of `nirholas/x402-approval-page` | unit tests, and the running MCP server |
| Reports and CSV | ledger of `nirholas/x402-receipts` | unit tests, browser |
| USDs balance and yield | Sperax USDs contracts | Arbitrum fork |
| Webhooks | `standardwebhooks` | local receiver |
| Multisig | Safe protocol kit | Arbitrum fork |
| Audit log, tax, SOC 2, Travel Rule, OFAC | IVMS101.2023, the official OFAC SDN file | unit tests, the real SDN file |

## v0.7: plugins (`packages/plugin-*`)

| Plugin | Reuses | Checked |
|---|---|---|
| Stripe | official SDK | local stand-in server |
| Bitrefill | Bitrefill v2 API | replies copied from its documentation |
| Uniswap | QuoterV2 and SwapRouter02 | swaps on a Base fork, live quotes |
| Bridge | LI.FI | live quotes, an unsigned simulation of a real route, source leg on a Base fork |
| PayPal | PayPal's OpenAPI documents | stubbed replies |
| Lightning | `@getalby/sdk` (Nostr Wallet Connect) | stand-in wallet, BOLT11 examples |

## v0.8: server, languages and CLI

| Item | Reuses | Checked |
|---|---|---|
| `@agenti/server` | SDK paywall | x402 payment on a Base fork, browser |
| Python | official `x402` package | tests, live balances |
| Go | official x402 Go module | tests, live balances |
| Rust | `r402` | tests, live balances |
| CLI | SDK | transfers on a Base fork |
| Postman, Bruno | `packages/api/openapi.yaml` | run against local servers |

## v1.0: Agenti Chain (`packages/chain`)

Arbitrum Chain SDK and Nitro, with the official x402 contracts. Checked with x402 payments on a local Nitro node, and by simulating the launch, read-only, against the live `RollupCreator` on Arbitrum Sepolia and Arbitrum One. The network is not launched.
