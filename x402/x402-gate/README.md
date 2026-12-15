# X402Gate

X402Gate is a Uniswap v4 hook that makes a liquidity pool an x402 resource server: a swapper who attaches a signed EIP-3009 payment to `hookData` pays a lower LP fee on that swap, and the payment settles inside `beforeSwap`, so it reverts together with the swap if the swap fails.

It prices every swap by overriding the pool's LP fee (`BaseOverrideFee` from OpenZeppelin's `uniswap-hooks`). There is no owner, no pause switch and no upgrade path, and the pool's terms are fixed once the pool exists. Written in Solidity 0.8.26 for Foundry. Apache-2.0. Unaudited.

- **Site:** https://x402-gate.pages.dev
- **Catalogue:** https://hookforge.pages.dev
- **Contract:** [`src/hooks/X402GateHook.sol`](src/hooks/X402GateHook.sol)
- **Tests:** [`test/X402GateHook.t.sol`](test/X402GateHook.t.sol), 21 Foundry tests including a fuzz test, run against a real `PoolManager`, plus a stateful invariant suite in [`test/X402GateHook.invariant.t.sol`](test/X402GateHook.invariant.t.sol) that keeps two pools sharing one payment asset fully backed and correctly attributed across random payments, replays, sweeps and donations
- **Manifest:** [`hook.json`](hook.json). No deployment of this hook is recorded in it yet (`deployments` is empty).

## How it works

x402 is how autonomous agents already pay for things. An agent asks for a resource, gets back HTTP 402 with a machine-readable price, signs an EIP-3009 authorization for that amount, retries with the signature in a header, and the resource server settles it.

A fee tier is the kind of thing an agent would want to buy: it is metered, it is worth different amounts to different callers, and the caller knows its own value better than the venue does. The usual way to give one class of swapper a better price is to gate on what they are (hold this NFT, be on this allowlist, pass this KYC check). This hook gates on the payment itself. Pay the pool's posted price and the swap is cheaper. Do not, and it is not.

Three properties follow from doing this in the hook rather than over HTTP:

1. **The 402 challenge is on-chain.** `quote(poolId)` returns the fields an x402 client reads out of a 402 response body: scheme, network, amount, asset, recipient, resource and timeout. An agent discovers the price with one `eth_call` against the pool it was already going to trade.
2. **Payment and delivery are atomic.** The payment settles inside `beforeSwap`. If the swap reverts afterwards (slippage, liquidity, another hook), the payment reverts with it.
3. **There is no facilitator.** The hook verifies and settles the authorization itself, by calling the token's `receiveWithAuthorization`.

Payments are pulled with `receiveWithAuthorization`, not `transferWithAuthorization`. The latter can be broadcast by anyone, so a bystander could submit the payer's authorization alone, burn the nonce, and leave the payer's swap to revert with the payment already spent. `receiveWithAuthorization` requires the caller to be the payee, which is the hook.

`hookData` the hook does not recognise is ignored, not rejected: a payload that does not start with `X402_PAYMENT_MAGIC` is treated as "no payment offered" and charged the base fee. A pool that reverted on unknown `hookData` would be untradeable through most routers.

### Where the money goes

The discount is applied as an LP fee, so liquidity providers earn less on that swap. The x402 payment is what compensates them: it accrues in the hook per pool (`collected`) and anyone can call `withdraw(poolId)` to send it to the `payTo` address the pool's terms named. If the posted price is lower than the fee revenue given up, the pool leaks, and setting it is the one judgement the pool creator has to get right. A payment larger than `price` is accepted and the whole value is kept.

## Prior art

Fee discounts gated on NFT or token ownership, allowlists and KYC attestations are among the most common hook patterns, and x402 itself is a widely deployed HTTP payment protocol with an EIP-3009 settlement scheme. Neither has met the other: making an AMM pool an x402 resource server, so that the 402 challenge is an `eth_call` and settlement is atomic with the swap it paid for, is the contribution here.

## Where it does not help

A payment costs a full EIP-3009 transfer, so the discount only repays its own gas above a swap size that depends on the chain and the spread between the two fee tiers. On a mainnet-priced chain that floor is high enough that this is a hook for agents moving real size, not for retail swaps. It also inherits the hookData problem: an aggregator that does not forward hookData cannot present a payment, and its users silently pay the base fee rather than getting an error telling them why.

## Using it

Uniswap v4 removed `hookData` from `initialize`, so per-pool parameters arrive out of band. Post the terms for a pool key whose pool does not exist yet, then initialize. Nobody can change them afterwards, including you.

```solidity
hook.configure(
    key,
    X402GateHook.Terms({
        asset: usdc,                 // an EIP-3009 token
        payTo: payee,                // where withdrawn payments go
        price: 10_000,               // 0.01 USDC, in asset units
        baseFee: 3000,               // 0.30% for a swap with no payment
        discountedFee: 500           // 0.05% for a swap that pays
    })
);

poolManager.initialize(key, startingSqrtPriceX96);
```

The pool's `fee` field must be `LPFeeLibrary.DYNAMIC_FEE_FLAG` (`0x800000`). The hook rejects a pool initialized without it.

### Terms

| Field | Type | Meaning |
| --- | --- | --- |
| `asset` | `address` | The EIP-3009 token payments are denominated in. Must not be the zero address. |
| `payTo` | `address` | Where `withdraw` sends accrued payments. Must not be the zero address. |
| `price` | `uint256` | Price of one discounted swap, in `asset` units. Must not be zero. A payment below it reverts. |
| `baseFee` | `uint24` | LP fee for a swap that presents no payment, in hundredths of a bip (`3000` = 0.30%). At most `1_000_000`. |
| `discountedFee` | `uint24` | LP fee for a swap that presents a valid payment, same units. Must be below `baseFee`. |

### Read the price and pay it

Read the 402 challenge for a pool with `cast`. The pool id is `keccak256(abi.encode(poolKey))`.

```bash
POOL_ID=$(cast abi-encode "f(address,address,uint24,int24,address)" $CURRENCY0 $CURRENCY1 8388608 $TICK_SPACING $HOOK | cast keccak)
cast call $HOOK "quote(bytes32)((string,uint256,uint256,address,address,string,uint256))" $POOL_ID --rpc-url $RPC_URL
cast call $HOOK "feeTiers(bytes32)(uint24,uint24)" $POOL_ID --rpc-url $RPC_URL
```

To pay, sign an EIP-3009 `ReceiveWithAuthorization` for `maxAmountRequired` of `asset` with `to` set to the hook, then pass `hook.encodePayment(Payment({from, value, validAfter, validBefore, nonce, signature}))` as the swap's `hookData`. `maxTimeoutSeconds` is 300, advisory, for the client's `validBefore`.

## What it reverts with

| Error | Meaning |
| --- | --- |
| `DiscountNotADiscount(uint24,uint24)` | A pool posted a discounted fee that is not below its base fee, so paying would buy nothing. |
| `FeeTooLarge(uint24)` | A fee was configured above the protocol maximum of 100%. |
| `InvalidTerms()` | Terms named the zero address as the payment asset or the payee. |
| `NotDynamicFee()` | The hook was attempted to be initialized with a non-dynamic fee. |
| `NothingCollected()` | There is nothing accrued for this pool to withdraw. |
| `PaymentBelowPrice(uint256,uint256)` | The payment offered is smaller than the pool's posted price. |
| `PoolAlreadyInitialized()` | The pool already exists, so its configuration is final. |
| `PoolNotConfigured()` | The pool was initialized without a configuration for this hook. |
| `PriceRequired()` | Terms posted a price of zero, which would make the discount free and the gate pointless. |
| `SafeERC20FailedOperation(address)` | An operation with an ERC-20 token failed. |

## The callbacks it claims

Uniswap v4 reads a hook's permissions from the low fourteen bits of its own address, which is why deploying one means mining a CREATE2 salt. This hook claims 2 of the fourteen:

- `afterInitialize`
- `beforeSwap`

Mask: `0x1080`, so every deployment of this hook has an address ending in those bits.

## It says what it is, on-chain

Every hook in this family implements `IHookMetadata`: four view functions that let an indexer, a wallet, a router or an agent identify a hook from its address alone, with no registry in the loop.

```bash
cast call $HOOK "hookName()(string)"    # X402Gate
cast call $HOOK "hookVersion()(string)" # 1.0.0
cast call $HOOK "specURI()(string)"     # the machine-readable manifest
cast call $HOOK "hookTags()(string[])"  # agent-native, x402, dynamic-fee, metering
```

The manifest this repository ships as [`hook.json`](hook.json) is what `specURI()` points at.

## Build and test

```bash
git clone --recurse-submodules https://github.com/nirholas/x402-gate
cd x402-gate
forge build
forge test
```

Foundry 1.7 or newer, Solidity 0.8.26, EVM version `cancun` (Uniswap v4 requires transient storage). The site builds with `node web/build.mjs` (no dependencies) into `web/dist`.

## Deploy

```bash
# Dry run: mines the salt and prints the address without sending anything.
forge script script/Deploy.s.sol --rpc-url $RPC_URL

# For real.
forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast --verify
```

Needs `PRIVATE_KEY` in the environment and a funded deployer on the target chain. See [`docs/deploying.md`](docs/deploying.md) and [`docs/integrating.md`](docs/integrating.md).

## FAQ

### What is an x402 gate for a Uniswap v4 pool?

A hook that sells a lower swap fee for an x402 payment. The pool posts a price in an EIP-3009 token. A swap that carries a valid signed payment of at least that price pays `discountedFee`, and any other swap pays `baseFee`.

### Is this the same as running an x402 server for an API?

No. There is no HTTP endpoint, no facilitator and no `X-PAYMENT` header. The 402 challenge is the `quote` view function, and the payment travels in the swap's `hookData`. The payload is the EIP-3009 authorization an x402 `exact` client already signs.

### What happens to the payment if the swap fails?

It reverts with the swap. Settlement happens inside `beforeSwap`, so slippage, missing liquidity or another hook's revert undoes the transfer.

### Who receives the payments?

They accrue inside the hook per pool. Anyone can call `withdraw(poolId)`, and the funds always go to the `payTo` address fixed in the pool's terms. The hook holds accrued payments until someone withdraws them.

### Can the terms be changed after the pool is created?

No. `configure` is only accepted before the pool is initialized and the terms are final. It is also permissionless: anyone can post terms for a key that has no pool yet, so if someone front-runs yours, choose a different `tickSpacing`, which gives a different pool id.

### Which tokens and chains does it work with?

Any token that implements EIP-3009 `receiveWithAuthorization`, such as USDC, on any chain with a Uniswap v4 `PoolManager`. `hook.json` lists Base, Arbitrum, Unichain, Robinhood Chain, Ethereum, Optimism and Polygon as recommended chains. Each chain needs its own deployment because the `PoolManager` address is a constructor argument.

### Why do routers and aggregators matter?

Payment rides in `hookData`. A router that drops or overwrites `hookData` cannot present a payment, and its users pay the base fee without an error. Data that is not an X402Gate payload is ignored, so those routers can still trade the pool.

### Is it audited, and has it been deployed?

No audit: no third party has reviewed it. It is built on OpenZeppelin's `uniswap-hooks` base contracts and tested against a real `PoolManager`. `hook.json` records no deployment yet, and a mined CREATE2 address is not a live deployment until the deploy script has run.

## Status

**Unaudited.** Read "where it does not help" above before putting money behind it. Not affiliated with Uniswap Labs.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-gate&type=Date)](https://www.star-history.com/#nirholas/x402-gate&Date)

<!-- three.ws:growth -->
## Support the project

If x402-gate saves you time, **[star it on GitHub](https://github.com/nirholas/x402-gate)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-gate%3A%20Makes%20the%20pool%20an%20x402%20resource%20server%3A%20a%20swapper%20that%20presents%20a%20signed%20x402%20payment%20gets%20a&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gate) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-gate%3A%20Makes%20the%20pool%20an%20x402%20resource%20server%3A%20a%20swapper%20that%20presents%20a%20signed%20x402%20payment%20gets%20a%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gate) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gate) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gate&t=x402-gate%3A%20Makes%20the%20pool%20an%20x402%20resource%20server%3A%20a%20swapper%20that%20presents%20a%20signed%20x402%20payment%20gets%20a) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-gate&title=x402-gate%3A%20Makes%20the%20pool%20an%20x402%20resource%20server%3A%20a%20swapper%20that%20presents%20a%20signed%20x402%20payment%20gets%20a)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-gate` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-gate/issues) or [start a discussion](https://github.com/nirholas/x402-gate/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-gate)](https://github.com/nirholas/x402-gate/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
