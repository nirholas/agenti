# @agenti/chain

Launch kit for Agenti Chain, an L2 for agent micropayments. **There is no public Agenti Chain network yet.**
This package holds its configuration, a local devnet that runs it on a real Arbitrum Nitro node, and the checks
and unsigned transactions for launching it.

What the configuration gives you:

- **Arbitrum AnyTrust** (Nitro v3.13, ArbOS 51), launched through Arbitrum's own `RollupCreator` and
  `@arbitrum/chain-sdk`. No custom rollup code.
- **USDC as the gas token.** An agent holds one asset for payments and fees.
- **x402 works unmodified.** Permit2 and the six official x402 contracts sit at their canonical addresses, so
  existing x402 clients, servers and facilitators need no chain-specific code.
- **100 ms blocks.** The sequencer confirms a payment within about one block.

## Run it locally

Needs Docker and Node.js 22.20 or newer.

```bash
pnpm --filter @agenti/chain... build
cd packages/chain
pnpm devnet        # node, x402 contracts and a worthless test dollar on http://127.0.0.1:18547
pnpm prove         # an agent with no gas token pays an HTTP API five times through @agenti/sdk
pnpm devnet stop
```

`pnpm prove` fails unless every payment is confirmed and every balance is exact. On 2026-12-15, on a shared
cloud VM, a settlement used about 68,000 gas and a paid HTTP request took about half a second, including
verification, settlement and the receipt. The devnet uses ETH for gas; a launched chain uses USDC.

The devnet account's private key is public. The RPC listens on loopback only; keep it that way.

## Check a launch

```bash
AGENTI_CHAIN_OWNER=0x... AGENTI_CHAIN_BATCH_POSTER=0x... \
AGENTI_CHAIN_VALIDATOR=0x... AGENTI_CHAIN_DEPLOYER=0x... \
pnpm launch:check arbitrum-sepolia   # or: arbitrum
```

This is read-only. It runs `createRollup` on the real parent chain as an `eth_call` with pretend balances, then
lists what the accounts still need. It exits non-zero until everything is funded and approved.

To launch, sign and send the transactions from `buildApprovalTransaction()` and then `buildLaunchTransaction()`,
start the node with the SDK's `prepareNodeConfig()`, call `zeroDataPrice()` as the chain owner, and run
`deployCanonicalContracts()`.

## What a launch needs that code cannot provide

- ETH on the parent chain for the deployer, batch poster and validator, the validator's stake, and USDC for
  setup fees.
- Servers that run without interruption: a sequencer, a batch poster, a validator and the data availability
  committee. If the sequencer stops, payments stop.
- A multisig as chain owner. The owner can upgrade the chain.
- USDC on the chain: a bridge, and Circle's bridged USDC standard for an ERC-20 that supports EIP-3009.
- An entry in the chain ID registry. 402402 was unused on 2026-12-15.

## Trust assumptions

- **Sequencer confirmation is not final settlement.** Until a batch is posted to the parent chain you trust the
  sequencer. Withdrawals to the parent chain also wait out the challenge period.
- **AnyTrust keeps fees low by keeping transaction data off the parent chain.** You trust that enough committee
  members keep that data available. If you need it on the parent chain, use Rollup mode and pay more.
- Fees depend on the minimum base fee and on parent chain costs. Set and measure them on a testnet before quoting
  a number to users.

## Contracts

`src/canonical-contracts.ts` holds creation bytecode. The tests recompute every CREATE2 address from it, and the
x402 addresses are compared with the ones `@x402/evm` signs for. `contracts/TestUSD.sol` is for the devnet only.
