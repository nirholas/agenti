# Loxley

Loxley is an open-source x402 payment rail for Robinhood Chain: a self-hostable facilitator, a failover router SDK, a settlement explorer and a per-request escrow for USDG payments on Robinhood Chain (`eip155:4663`) and its testnet (`eip155:46630`).

It also ships the ERC-8004 agent identity registries as deterministic deploy scripts. Everything runs on the canonical contracts the reference x402 SDKs already use (Uniswap Permit2 and the audited `x402ExactPermit2Proxy` / `x402UptoPermit2Proxy`, both live on 4663 and 46630) and on the reference `@x402/*` packages. Apache-2.0.

## Why this exists

Robinhood Chain's stablecoin, USDG, implements neither EIP-3009 nor EIP-2612. That has three consequences the rest of the x402 ecosystem never had to deal with:

1. Every payment is a Permit2 witness transfer, so a payer needs one on-chain `approve(Permit2)` before their first payment, and a wallet that only holds USDG cannot pay for that transaction.
2. USDG was not a registered default asset in the reference SDKs, so a stock client refused to pay a 4663 quote at all (`spendControls` rejects non-default assets). `@x402/evm` 2.33.0, the version this repo pins, lists USDG for `eip155:4663` in its default-asset table; older releases still need the runtime shim.
3. Every seller on the chain pointed at a single hosted facilitator, with no failover and no way to see what was settling.

Loxley addresses all three: a runtime shim for (2) (and the upstream registry PR behind it), approval gas grants and an approval helper for (1), and a router, an explorer and a self-hostable facilitator for (3). Then it adds the two contracts the chain was missing: an escrow so a bad response is a refund instead of a loss, and the ERC-8004 registries so agents have an identity here.

## What is in the box

| Package | What it is |
|---|---|
| [`packages/chain`](packages/chain) (`@loxley/chain`) | Chain 4663/46630 as data: viem chain definitions, USDG, Permit2, proxy and CREATE2 addresses, a strict dollar-to-atomic parser, and `registerRobinhoodMoneyParser()` so `"$0.01"` works on any `x402ResourceServer` today. |
| [`packages/sdk`](packages/sdk) (`@loxley/sdk`) | `FacilitatorRouter` (health-scored, benching, settle-safe failover, drop-in `FacilitatorClient`), `createRobinhoodPayer()` (a fetch that pays 402s in USDG), `ensurePermit2Approval()`, `getApprovalState()`, `requestGasGrant()`. |
| [`apps/facilitator`](apps/facilitator) | The Loxley facilitator: exact + upto schemes on both networks, ERC-20 approval gas sponsoring, idempotent settles keyed on a canonical payload hash, a persisted Bazaar discovery catalog, `/gas-grant`, `/health`, `/stats`, `/metrics`. SQLite journal. Fork-based end-to-end test. |
| [`apps/scan`](apps/scan) | Loxley Scan: indexes every `settle()` / `settleWithPermit()` on the canonical proxies, decodes payer, payee, facilitator and amount, and serves JSON plus a server-rendered UI with leaderboards, a daily chart, per-address and per-tx pages. |
| [`contracts`](contracts) | `LoxleyEscrow` (Permit2-funded, attestor-released, refund on rejection, reclaim on silence, no admin, no upgrade), `MockUSDG` (testnet USDG with a faucet), deterministic deploy scripts for both plus the ERC-8004 reference registries. |
| [`apps/web`](apps/web) | The landing page. Static HTML. |
| [`docs`](docs) | Operator, integrator and contract documentation. Start at [docs/README.md](docs/README.md). |

## Quickstart

Requirements: Node `^22.20.0 || >=24.5.0`, pnpm 10, and [Foundry](https://book.getfoundry.sh) for the contract tests and the fork end-to-end test. The packages are not published to npm yet, so work from a clone.

```bash
git clone --recurse-submodules https://github.com/nirholas/loxley && cd loxley   # submodules hold the contract dependencies
pnpm install
pnpm -r build
pnpm test                       # vitest across packages and apps
pnpm contracts:test             # forge: 13 unit tests against real Permit2 bytecode
RHC_MAINNET_RPC_URL=https://rpc.mainnet.chain.robinhood.com pnpm --filter @loxley/facilitator e2e   # anvil fork of mainnet
```

### Pay a 402 in USDG

```ts
import { createWalletClient, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhoodChain, createRobinhoodPayer, ensurePermit2Approval } from "@loxley/sdk";

const wallet = createWalletClient({ account: privateKeyToAccount(KEY), chain: robinhoodChain, transport: http() }).extend(publicActions);
await ensurePermit2Approval(wallet, "eip155:4663");      // one-time on-chain approve(Permit2); returns null if already done
const pay = createRobinhoodPayer(wallet);                 // fetch that answers 402s in USDG, capped at $1 per payment by default
const res = await pay("https://seller.example/paid-endpoint");
```

### Charge for an endpoint with facilitator failover

```ts
import { x402ResourceServer } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { FacilitatorRouter, KNOWN_FACILITATORS, registerRobinhoodMoneyParser } from "@loxley/sdk";

const router = new FacilitatorRouter(KNOWN_FACILITATORS, { requireNetwork: "eip155:4663" });
const server = new x402ResourceServer(router);
server.register("eip155:*", new ExactEvmScheme());
registerRobinhoodMoneyParser(server);                     // "$0.01" -> 10000 atomic USDG with the permit2 hint
```

### Run a facilitator

```bash
cp .env.example .env            # set FACILITATOR_PRIVATE_KEY (needs a little ETH on 4663 / 46630)
pnpm facilitator                # http://localhost:4663
curl -s localhost:4663/supported
```

### Run the explorer

```bash
pnpm --filter @loxley/scan index   # one catch-up pass, then exit
pnpm scan                          # index continuously and serve http://localhost:4664
```

## Contracts

| Contract | Address (4663 and 46630, deterministic) | Status |
|---|---|---|
| `LoxleyEscrow` | `0xbE7523F2dd81cF23256342423A3CD898AA4E21E7` | computed; deploy with `script/DeployEscrow.s.sol` |
| ERC-8004 `IdentityRegistry` | `0x9Cdee67C9A8B7A50503d4487676830bbC2a15E77` | computed; deploy with `script/DeployAgentRegistries.s.sol` |
| ERC-8004 `ReputationRegistry` | `0x76dbE5d83496beBBad3567Df16dA9CC0AD7CEd4e` | computed |
| ERC-8004 `ValidationRegistry` | `0x2d712371187Ac16C27B685d730bF6295D0ca9e68` | computed |
| `MockUSDG` (testnet only) | printed by `script/DeployMockUSDG.s.sol`; refuses chain 4663 | |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | live on both |
| `x402ExactPermit2Proxy` | `0x402085c248EeA27D92E8b30b2C58ed07f9E20001` | live on both |
| `x402UptoPermit2Proxy` | `0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002` | live on both |
| USDG (mainnet) | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` | live, 6 decimals, no EIP-3009, no EIP-2612 |

The "computed" rows are the CREATE2 addresses the deploy scripts will produce; they hold on any chain with the Arachnid deployer and do not depend on the deploying key. Each script skips anything already deployed, so re-running is safe.

## Upstream

Registering USDG as the default asset for `eip155:4663` in the TypeScript, Go and Python x402 SDKs was proposed upstream (`x402-foundation/x402`, commit `d14d260`, see [docs/upstream-pr.md](docs/upstream-pr.md)). The TypeScript `@x402/evm` 2.33.0 that this repo pins now lists USDG for `eip155:4663` in its default-asset table. `registerRobinhoodMoneyParser()` (servers) and `createRobinhoodPayer()` (clients, via spend controls) stay in place for clients on older releases and keep working with newer ones.

## What it does with funds and keys

Loxley is payment plumbing, not a trading bot: nothing here buys, sells or speculates. Three components can move money, each with its own key:

- **Payer (`createRobinhoodPayer`)**: your wallet signs one Permit2 witness transfer per 402 quote. The per-payment cap is `maxAmountPerPayment`, default `"1000000"` atomic USDG ($1); pass `false` to remove it. `ensurePermit2Approval()` sends one on-chain `approve(Permit2, max)` for USDG, which is a real transaction from your wallet. It signs only when a quote comes back 402 and is within the cap.
- **Facilitator (`apps/facilitator`)**: needs `FACILITATOR_PRIVATE_KEY` with ETH on every network it serves. It pays gas to broadcast `settle()` calls, and `POST /gas-grant` sends at most `GAS_GRANT_WEI` (default 0.00005 ETH) once per address per network, only to wallets holding USDG and no Permit2 allowance, and stops when its own balance would drop under `GAS_GRANT_RESERVE_WEI` (0.002 ETH). `/verify` only simulates; there is no separate dry-run flag, so run it against `eip155:46630` first. It never holds buyer funds.
- **Contract deployer (`contracts/script`)**: `DEPLOYER_PRIVATE_KEY` is read only by the Foundry deploy scripts, which broadcast real transactions when you pass `--broadcast`. `LoxleyEscrow` has no admin, no upgrade path and no pause.

Loxley Scan is read-only: it indexes logs over RPC and needs no key. The fork end-to-end test generates fresh throwaway keys on each run.

## Layout

```
packages/chain        registry + viem chains + money parser
packages/sdk          router + payer helpers
apps/facilitator      the facilitator service (+ scripts/e2e.ts)
apps/scan             the explorer (indexer + API + UI)
apps/web              landing page
contracts             Foundry: src, test, script, lib (forge-std, OpenZeppelin v5, Permit2, ERC-8004 RI)
docs                  documentation
```

## FAQ

### What is Loxley?

An x402 payment rail for Robinhood Chain. x402 is the HTTP 402 pay-per-request protocol; Loxley supplies what Robinhood Chain needs to use it: a facilitator that verifies and settles payments, a router SDK that fails over between facilitators, a settlement explorer, an escrow contract and ERC-8004 registry deploys.

### Which token and networks does it support?

USDG (6 decimals) on Robinhood Chain mainnet `eip155:4663` and testnet `eip155:46630`. Testnet has no USDG at the mainnet address, so `contracts/src/MockUSDG.sol` is the testnet stand-in, with a `drip()` faucet. `FACILITATOR_NETWORKS` accepts only those two.

### Why does every payment go through Permit2?

USDG implements neither EIP-3009 nor EIP-2612, so the only gasless authorization available is a Permit2 `permitWitnessTransferFrom`, which the canonical x402 proxies wrap. The cost is a one-time on-chain `approve(Permit2)` per payer.

### What if my wallet holds USDG but no ETH?

It cannot pay for the approval itself. `requestGasGrant(facilitatorUrl, address)` (or `POST /gas-grant`) asks a Loxley facilitator for the ETH, once per address, under the limits listed in [What it does with funds and keys](#what-it-does-with-funds-and-keys). Refusals come back with a reason such as `insufficient_usdg`, `already_approved`, `has_gas` or `facilitator_reserve`.

### How does the router fail over without double-charging?

`FacilitatorRouter` scores facilitators by latency, benches one after consecutive failures (default 2, for 30 seconds) and, with `requireNetwork` set, only routes to facilitators that advertise that network in `/supported`. A verify can fall through to the next facilitator. A settle falls through only on errors that happened before the facilitator acted; a settle that times out is not retried and surfaces as a `RouterError`, because it may already have landed. The facilitator also keys every settle on a hash of the signed payload, so a replayed `/settle` returns the original receipt instead of broadcasting again.

### Do I need to run a facilitator myself?

Not to start. `KNOWN_FACILITATORS` in `@loxley/sdk` lists the public facilitators verified to serve Robinhood Chain mainnet (today `x402.t0ll.xyz`; `LOXLEY_LIVE=1 pnpm --filter @loxley/sdk test` re-checks them), and you can pass your own list to `FacilitatorRouter`. Loxley itself does not operate a hosted facilitator, so for production run your own and list it first. To self-host, set `FACILITATOR_PRIVATE_KEY` and run `pnpm facilitator`; see [docs/facilitator.md](docs/facilitator.md).

### What does the escrow add?

Plain `exact` settles before the buyer sees the response. `LoxleyEscrow` holds the exact price after a Permit2 witness transfer until an attestor signs a receipt: `release` pays the payee, `refund` returns the funds to the payer, and `reclaim` returns them after the deadline if no receipt arrives. See [docs/escrow.md](docs/escrow.md). The addresses in the Contracts table are computed CREATE2 addresses; deploy the contract before relying on one.

### Is it affiliated with Robinhood?

No. See the License section: Loxley is not affiliated with Robinhood Markets or Paxos.

## License

Apache-2.0. Not affiliated with Robinhood Markets or Paxos.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/loxley&type=Date)](https://www.star-history.com/#nirholas/loxley&Date)

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
