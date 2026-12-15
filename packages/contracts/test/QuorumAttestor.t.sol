// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {ISignatureTransfer} from "permit2/interfaces/ISignatureTransfer.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {LoxleyEscrow} from "../src/LoxleyEscrow.sol";
import {QuorumAttestor} from "../src/QuorumAttestor.sol";
import {MockUSDG} from "./MockUSDG.sol";
import {Permit2Helper} from "./Permit2Helper.sol";

contract QuorumAttestorTest is Permit2Helper {
    address internal constant PERMIT2_ADDR = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    bytes4 internal constant OK = IERC1271.isValidSignature.selector;
    MockUSDG internal usdg;
    LoxleyEscrow internal escrow;
    QuorumAttestor internal quorum;
    uint256 internal payerKey = 0xA11CE;
    address internal payer;
    address internal payee = makeAddr("payee");
    uint256[] internal keys; // sorted by address

    function setUp() public {
        vm.etch(PERMIT2_ADDR, vm.parseBytes(vm.readFile("test/deps/Permit2.runtime.hex")));
        usdg = new MockUSDG(address(this));
        escrow = new LoxleyEscrow(PERMIT2_ADDR, 0, address(0));
        payer = vm.addr(payerKey);
        usdg.mint(payer, 100e6);
        vm.prank(payer);
        usdg.approve(PERMIT2_ADDR, type(uint256).max);

        keys = [uint256(0x1001), 0x1002, 0x1003];
        for (uint256 i = 0; i < keys.length; i++) {
            for (uint256 j = i + 1; j < keys.length; j++) {
                if (vm.addr(keys[j]) < vm.addr(keys[i])) (keys[i], keys[j]) = (keys[j], keys[i]);
            }
        }
        quorum = new QuorumAttestor(_addresses(), 2);
    }

    function _addresses() internal view returns (address[] memory a) {
        a = new address[](keys.length);
        for (uint256 i = 0; i < keys.length; i++) {
            a[i] = vm.addr(keys[i]);
        }
    }

    function _sig(QuorumAttestor q, uint256 key, bytes32 digest) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, q.attestationDigest(digest));
        return abi.encodePacked(r, s, v);
    }

    function _open(bytes32 id, uint64 deadline) internal {
        LoxleyEscrow.EscrowWitness memory w =
            LoxleyEscrow.EscrowWitness(id, payee, address(quorum), deadline, bytes32(0));
        ISignatureTransfer.PermitTransferFrom memory permit = ISignatureTransfer.PermitTransferFrom({
            permitted: ISignatureTransfer.TokenPermissions(address(usdg), 5e6),
            nonce: uint256(id),
            deadline: block.timestamp + 1 hours
        });
        bytes memory sig = signPermit(
            ISignatureTransfer(PERMIT2_ADDR),
            payerKey,
            permit,
            address(escrow),
            witnessHashFor(escrow, w),
            escrow.WITNESS_TYPE_STRING()
        );
        escrow.open(permit, payer, w, sig);
    }

    function test_quorumReleasesEscrow() public {
        bytes32 id = keccak256("job");
        _open(id, uint64(block.timestamp + 1 hours));
        LoxleyEscrow.Receipt memory r = LoxleyEscrow.Receipt(id, keccak256("work"), 200, true);
        bytes32 digest = escrow.receiptDigest(r);

        bytes memory one = _sig(quorum, keys[0], digest);
        vm.expectRevert(LoxleyEscrow.BadReceipt.selector);
        escrow.release(r, one);

        escrow.release(r, abi.encodePacked(_sig(quorum, keys[0], digest), _sig(quorum, keys[2], digest)));
        assertEq(usdg.balanceOf(payee), 5e6);
    }

    function test_quorumRefundsEscrow() public {
        bytes32 id = keccak256("bad job");
        _open(id, uint64(block.timestamp + 1 hours));
        LoxleyEscrow.Receipt memory r = LoxleyEscrow.Receipt(id, keccak256("junk"), 422, false);
        bytes32 digest = escrow.receiptDigest(r);
        escrow.refund(r, abi.encodePacked(_sig(quorum, keys[1], digest), _sig(quorum, keys[2], digest)));
        assertEq(usdg.balanceOf(payer), 100e6);
    }

    function test_rejectsDuplicateOutOfOrderAndForeignSigners() public view {
        bytes32 d = keccak256("d");
        bytes memory a = _sig(quorum, keys[0], d);
        bytes memory b = _sig(quorum, keys[1], d);
        assertEq(quorum.isValidSignature(d, abi.encodePacked(a, b)), OK);
        assertTrue(quorum.isValidSignature(d, abi.encodePacked(a, a)) != OK);
        assertTrue(quorum.isValidSignature(d, abi.encodePacked(b, a)) != OK);
        assertTrue(quorum.isValidSignature(d, abi.encodePacked(a, _sig(quorum, 0xBAD, d))) != OK);
        assertTrue(quorum.isValidSignature(d, abi.encodePacked(a, b, hex"00")) != OK);
        assertTrue(quorum.isValidSignature(d, "") != OK);
        assertTrue(quorum.isValidSignature(keccak256("other"), abi.encodePacked(a, b)) != OK);
    }

    function test_signaturesDoNotCarryToAnotherQuorum() public {
        QuorumAttestor other = new QuorumAttestor(_addresses(), 2);
        bytes32 d = keccak256("d");
        bytes memory sigs = abi.encodePacked(_sig(quorum, keys[0], d), _sig(quorum, keys[1], d));
        assertTrue(other.isValidSignature(d, sigs) != OK);
    }

    function test_constructorValidation() public {
        address[] memory a = _addresses();
        vm.expectRevert(QuorumAttestor.InvalidThreshold.selector);
        new QuorumAttestor(a, 0);
        vm.expectRevert(QuorumAttestor.InvalidThreshold.selector);
        new QuorumAttestor(a, 4);
        a[1] = a[0];
        vm.expectRevert(QuorumAttestor.InvalidMembers.selector);
        new QuorumAttestor(a, 2);
        vm.expectRevert(QuorumAttestor.InvalidMembers.selector);
        new QuorumAttestor(new address[](0), 1);
    }

    function testFuzz_anyQuorumSubsetPasses(uint8 mask, bytes32 d) public view {
        bytes memory sigs;
        uint256 n;
        for (uint256 i = 0; i < keys.length; i++) {
            if (mask & (1 << i) != 0) {
                sigs = abi.encodePacked(sigs, _sig(quorum, keys[i], d));
                n++;
            }
        }
        assertEq(quorum.isValidSignature(d, sigs) == OK, n >= 2);
    }
}
