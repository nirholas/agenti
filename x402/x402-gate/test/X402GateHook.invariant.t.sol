// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {X402GateHook} from "src/hooks/X402GateHook.sol";
import {ERC3009Token} from "./doubles/ERC3009Token.sol";
import {ForgeTest} from "./utils/ForgeTest.sol";

/**
 * @notice Swaps on two gated pools that take payment in the same asset and pay out to different payees. Three payers
 * (one nearly broke) pay below, at and above each pool's price, swaps go through with no payment or with unrelated
 * hookData, settled authorizations are replayed on either pool, expired ones are presented, outsiders send the asset
 * straight to the hook, and anyone sweeps either pool. The handler records every payment and sweep itself and reads
 * the fee each swap was charged from the PoolManager's own Swap event.
 */
contract X402GateHandler is Test {
    uint256 internal constant POOLS = 2;
    uint256 internal constant PAYERS = 3;
    bytes32 internal constant SWAP_EVENT =
        keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");

    X402GateHook internal immutable hook;
    ERC3009Token internal immutable asset;
    PoolSwapTest internal immutable swapRouter;
    PoolKey[POOLS] internal keys;
    uint256[PAYERS] internal payerKeys;

    // This handler's record of the money.
    mapping(uint256 => uint256) public paidInto;
    mapping(uint256 => uint256) public sweptFrom;
    mapping(uint256 => uint256) public paidBy;
    mapping(uint256 => uint256) public mintedTo;
    uint256 public donated;

    /// @notice The next authorization nonce each payer has not settled yet. Every nonce below it settled.
    mapping(uint256 => uint256) public nextNonce;

    /// @notice The last payment that settled, kept so it can be replayed.
    bytes internal lastSettled;

    // Violations.
    uint256 public validPaymentRefused;
    uint256 public invalidPaymentLanded;
    uint256 public replayLanded;
    uint256 public staleLanded;
    uint256 public wrongFeeCharged;
    uint256 public emptySweepLanded;
    uint256 public sweepRefused;

    // Coverage.
    uint256 public paymentsSettled;
    uint256 public paymentsRefused;
    uint256 public sweeps;

    constructor(
        X402GateHook hook_,
        ERC3009Token asset_,
        PoolSwapTest swapRouter_,
        PoolKey[POOLS] memory keys_,
        uint256[PAYERS] memory payerKeys_
    ) {
        hook = hook_;
        asset = asset_;
        swapRouter = swapRouter_;
        for (uint256 p = 0; p < POOLS; p++) {
            keys[p] = keys_[p];
        }
        for (uint256 i = 0; i < PAYERS; i++) {
            payerKeys[i] = payerKeys_[i];
            nextNonce[i] = 1;
            // The last payer can afford only a few payments, so a payment it signed but cannot fund comes up.
            uint256 funding = i == PAYERS - 1 ? 6e6 : 1e15;
            asset_.mint(vm.addr(payerKeys_[i]), funding);
            mintedTo[i] = funding;
        }

        address[2] memory tokens = [Currency.unwrap(keys_[0].currency0), Currency.unwrap(keys_[0].currency1)];
        for (uint256 i = 0; i < 2; i++) {
            MockERC20(tokens[i]).mint(address(this), 1e30);
            MockERC20(tokens[i]).approve(address(swapRouter_), type(uint256).max);
        }
    }

    function payerOf(uint256 i) external view returns (address) {
        return vm.addr(payerKeys[i]);
    }

    function keyOf(uint256 p) external view returns (PoolKey memory) {
        return keys[p];
    }

    /// @notice Pay anything from just under the price to several times it.
    function paidSwap(uint256 poolSeed, uint256 payerSeed, uint256 valueSeed, bool zeroForOne, uint256 amountSeed)
        external
    {
        uint256 p = bound(poolSeed, 0, POOLS - 1);
        (,, uint256 price,,) = hook.termsOf(keys[p].toId());
        _pay(p, bound(payerSeed, 0, PAYERS - 1), bound(valueSeed, price - 2, price * 3), zeroForOne, amountSeed);
    }

    /// @notice Pay exactly the price or one unit either side of it, so an off-by-one in the price check shows.
    function payAtThePrice(uint256 poolSeed, uint256 payerSeed, uint256 offsetSeed, bool zeroForOne) external {
        uint256 p = bound(poolSeed, 0, POOLS - 1);
        (,, uint256 price,,) = hook.termsOf(keys[p].toId());
        _pay(p, bound(payerSeed, 0, PAYERS - 1), price + bound(offsetSeed, 0, 2) - 1, zeroForOne, 1e12);
    }

    /// @notice Swap with no payment, or with hookData some router put there for its own reasons.
    function unpaidSwap(uint256 poolSeed, bool withForeignData, bool zeroForOne, uint256 amountSeed) external {
        uint256 p = bound(poolSeed, 0, POOLS - 1);
        bytes memory data = withForeignData ? abi.encode(amountSeed, address(this)) : bytes("");
        (bool landed, uint24 fee) = _swap(p, zeroForOne, bound(amountSeed, 1e9, 1e15), data);
        (,,, uint24 baseFee,) = hook.termsOf(keys[p].toId());
        if (landed && fee != baseFee) wrongFeeCharged++;
    }

    /// @notice Present the last settled authorization again, on either pool. It must never pay twice.
    function replay(uint256 poolSeed, bool zeroForOne) external {
        if (lastSettled.length == 0) return;
        (bool landed,) = _swap(bound(poolSeed, 0, POOLS - 1), zeroForOne, 1e12, lastSettled);
        if (landed) replayLanded++;
    }

    /// @notice Present a payment whose authorization expired before the swap.
    function stalePayment(uint256 poolSeed, uint256 payerSeed, bool zeroForOne) external {
        uint256 p = bound(poolSeed, 0, POOLS - 1);
        uint256 i = bound(payerSeed, 0, PAYERS - 1);
        (,, uint256 price,,) = hook.termsOf(keys[p].toId());
        bytes memory data =
            _authorization(i, price, block.timestamp - 2 hours, block.timestamp - 1 hours, bytes32(nextNonce[i]));
        (bool landed,) = _swap(p, zeroForOne, 1e12, data);
        if (landed) staleLanded++;
    }

    /// @notice Send the asset to the hook outside any payment. It must not count as anyone's collection.
    function donate(uint256 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1e7);
        asset.mint(address(hook), amount);
        donated += amount;
    }

    /// @notice Anyone may sweep a pool; the money goes to that pool's payee and nowhere else.
    function withdraw(uint256 poolSeed) external {
        uint256 p = bound(poolSeed, 0, POOLS - 1);
        uint256 owed = paidInto[p] - sweptFrom[p];
        try hook.withdraw(keys[p].toId()) {
            if (owed == 0) emptySweepLanded++;
            sweptFrom[p] += owed;
            sweeps++;
        } catch {
            if (owed != 0) sweepRefused++;
        }
    }

    function warp(uint256 secondsSeed) external {
        vm.warp(block.timestamp + bound(secondsSeed, 1, 1 days));
    }

    function _pay(uint256 p, uint256 i, uint256 value, bool zeroForOne, uint256 amountSeed) private {
        (,, uint256 price,, uint24 discountedFee) = hook.termsOf(keys[p].toId());
        bool valid = value >= price && asset.balanceOf(vm.addr(payerKeys[i])) >= value;

        bytes memory data =
            _authorization(i, value, block.timestamp - 1, block.timestamp + 1 hours, bytes32(nextNonce[i]));
        (bool landed, uint24 fee) = _swap(p, zeroForOne, bound(amountSeed, 1e9, 1e15), data);

        if (!landed) {
            paymentsRefused++;
            if (valid) validPaymentRefused++;
            return;
        }
        if (!valid) invalidPaymentLanded++;
        if (fee != discountedFee) wrongFeeCharged++;
        paymentsSettled++;
        paidInto[p] += value;
        paidBy[i] += value;
        nextNonce[i]++;
        lastSettled = data;
    }

    /// @notice An EIP-3009 authorization from payer `i` to the hook, really signed, wrapped as x402 payment hookData.
    function _authorization(uint256 i, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce)
        private
        view
        returns (bytes memory)
    {
        address from = vm.addr(payerKeys[i]);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(payerKeys[i], asset.authorizationDigest(from, address(hook), value, validAfter, validBefore, nonce));
        return hook.encodePayment(
            X402GateHook.Payment({
                from: from,
                value: value,
                validAfter: validAfter,
                validBefore: validBefore,
                nonce: nonce,
                signature: abi.encodePacked(r, s, v)
            })
        );
    }

    /// @dev Swaps exact input and returns whether it landed and the LP fee the PoolManager says it charged.
    function _swap(uint256 p, bool zeroForOne, uint256 amountIn, bytes memory hookData)
        private
        returns (bool landed, uint24 fee)
    {
        vm.recordLogs();
        try swapRouter.swap(
            keys[p],
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            hookData
        ) {
            landed = true;
        } catch {}

        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (!landed) return (false, 0);
        for (uint256 k = 0; k < logs.length; k++) {
            if (
                logs[k].topics.length > 1 && logs[k].topics[0] == SWAP_EVENT
                    && logs[k].topics[1] == PoolId.unwrap(keys[p].toId())
            ) {
                (,,,,, fee) = abi.decode(logs[k].data, (int128, int128, uint160, uint128, int24, uint24));
            }
        }
    }
}

contract X402GateHookInvariantTest is ForgeTest {
    X402GateHook internal hook;
    ERC3009Token internal asset;
    X402GateHandler internal handler;
    PoolKey[2] internal keys;
    address[2] internal payees = [address(0xFEEA), address(0xFEEB)];

    function setUp() public {
        setUpForge();
        asset = new ERC3009Token();

        hook = X402GateHook(
            deployHookTo(
                "src/hooks/X402GateHook.sol:X402GateHook",
                Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG,
                abi.encode(address(manager))
            )
        );

        X402GateHook.Terms[2] memory terms = [
            X402GateHook.Terms({
                asset: address(asset), payTo: payees[0], price: 1e6, baseFee: 3000, discountedFee: 500
            }),
            X402GateHook.Terms({
                    asset: address(asset), payTo: payees[1], price: 2.5e6, baseFee: 10_000, discountedFee: 0
                })
        ];
        int24[2] memory spacings = [int24(60), int24(10)];
        for (uint256 p = 0; p < 2; p++) {
            keys[p] = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, spacings[p], IHooks(address(hook)));
            hook.configure(keys[p], terms[p]);
            manager.initialize(keys[p], SQRT_PRICE_1_1);
            int24 edge = TickMath.maxUsableTick(spacings[p]);
            modifyLiquidityRouter.modifyLiquidity(keys[p], ModifyLiquidityParams(-edge, edge, 1e24, 0), ZERO_BYTES);
        }

        vm.warp(1_800_000_123);
        handler = new X402GateHandler(hook, asset, swapRouter, keys, [uint256(0xA11CE), 0xB0B, 0xCA401]);
        targetContract(address(handler));
    }

    /// @notice The hook holds exactly what the pools have collected plus what was sent to it outside any payment:
    /// every pool's collection is backed, and no pool can be paid out of another pool's money.
    function invariant_collectionsAreFullyBacked() public view {
        uint256 owed = hook.collected(keys[0].toId()) + hook.collected(keys[1].toId());
        assertEq(asset.balanceOf(address(hook)), owed + handler.donated(), "hook balance != collections + donations");
    }

    /// @notice Each pool has collected exactly what was paid into it and not yet swept.
    function invariant_eachPoolCollectedWhatItWasPaid() public view {
        for (uint256 p = 0; p < 2; p++) {
            assertEq(hook.collected(keys[p].toId()), handler.paidInto(p) - handler.sweptFrom(p), "collected");
        }
    }

    /// @notice A payee has received exactly what was swept from its own pool.
    function invariant_payeesReceivedOnlyTheirOwnPoolsSweeps() public view {
        for (uint256 p = 0; p < 2; p++) {
            assertEq(asset.balanceOf(payees[p]), handler.sweptFrom(p), "payee balance");
        }
    }

    /// @notice A payer has lost exactly the payments that settled, and nothing for any refused, replayed or stale one.
    function invariant_payersPaidOnlyForSettledPayments() public view {
        for (uint256 i = 0; i < 3; i++) {
            assertEq(asset.balanceOf(handler.payerOf(i)), handler.mintedTo(i) - handler.paidBy(i), "payer balance");
        }
    }

    /// @notice Exactly the settled authorizations are consumed: a refused payment never burns its nonce.
    function invariant_onlySettledAuthorizationsAreConsumed() public view {
        for (uint256 i = 0; i < 3; i++) {
            address payer = handler.payerOf(i);
            uint256 next = handler.nextNonce(i);
            for (uint256 n = 1; n < next; n++) {
                assertTrue(asset.authorizationState(payer, bytes32(n)), "a settled authorization is unspent");
            }
            assertFalse(asset.authorizationState(payer, bytes32(next)), "a refused payment consumed its nonce");
        }
    }

    /// @notice Every swap and sweep got the verdict and the fee the terms imply.
    function invariant_noSwapOrSweepGotTheWrongVerdict() public view {
        assertEq(handler.validPaymentRefused(), 0, "a funded payment at or above the price was refused");
        assertEq(handler.invalidPaymentLanded(), 0, "an underpaid or unfunded payment landed");
        assertEq(handler.replayLanded(), 0, "an authorization paid twice");
        assertEq(handler.staleLanded(), 0, "an expired authorization paid");
        assertEq(handler.wrongFeeCharged(), 0, "a swap was charged the wrong fee tier");
        assertEq(handler.emptySweepLanded(), 0, "a sweep of an empty pool went through");
        assertEq(handler.sweepRefused(), 0, "a sweep of a pool with money in it was refused");
    }

    /// @notice Payments settled and were refused, and pools were swept, so the checks above are not vacuous.
    function afterInvariant() public view {
        assertGt(handler.paymentsSettled(), 0, "no payment ever settled");
        assertGt(handler.paymentsRefused(), 0, "no payment was ever refused");
        assertGt(handler.sweeps(), 0, "no pool was ever swept");
    }
}
