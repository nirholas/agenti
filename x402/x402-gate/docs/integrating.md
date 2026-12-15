# Integrating X402Gate

## From Solidity

```solidity
import {X402GateHook} from "x402-gate/src/hooks/X402GateHook.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";

PoolKey memory key = PoolKey({
    currency0: currencyA,          // must sort below currency1
    currency1: currencyB,
    fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
    tickSpacing: 60,
    hooks: IHooks(address(hook))
});

hook.configure(
    key,
    X402GateHook.Terms({
        asset: usdc,
        payTo: payee,
        price: 10_000,
        baseFee: 3000,
        discountedFee: 500
    })
);
poolManager.initialize(key, startingSqrtPriceX96);
```

## Reading the price with cast

The pool id is `keccak256(abi.encode(poolKey))`. `8388608` is `LPFeeLibrary.DYNAMIC_FEE_FLAG`.

```bash
POOL_ID=$(cast abi-encode "f(address,address,uint24,int24,address)" $CURRENCY0 $CURRENCY1 8388608 $TICK_SPACING $HOOK | cast keccak)
cast call $HOOK "quote(bytes32)((string,uint256,uint256,address,address,string,uint256))" $POOL_ID --rpc-url $RPC_URL
cast call $HOOK "feeTiers(bytes32)(uint24,uint24)" $POOL_ID --rpc-url $RPC_URL
```

## Identifying the hook from an address

Any caller holding only a hook address can find out what it is, without a registry:

```solidity
IHookMetadata(hookAddress).hookName();   // "X402Gate"
IHookMetadata(hookAddress).specURI();    // points at hook.json
```

The permission bits are in the address itself: for this hook the low fourteen bits are `0x1080` (`afterInitialize` and `beforeSwap`), so a caller can read what the hook participates in with no call at all.

## Things that will bite you

- **The pool must be initialized with the dynamic-fee flag.** The hook reverts at `afterInitialize` otherwise. This is the single most common integration failure.
- **Configure before you initialize.** The parameters are fixed for the pool's lifetime, and a pool the hook was never configured for cannot be created at all.
- **Anyone can configure a key that has no pool yet.** If someone front-runs your configuration with terms you did not want, pick a different `tickSpacing` and configure that instead. It is a different pool id and it costs them their gas.
- **This hook reads `hookData`.** A router or aggregator that strips it cannot trade the pool.
- **Deterministic addresses are not deployments.** An address published before a deploy is where the hook *will* be. There is no code at it until the deploy runs.

More at https://x402-gate.pages.dev.
