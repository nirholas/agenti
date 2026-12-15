// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.28;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/**
 * @title QuorumAttestor
 * @notice An M-of-N attestor. Name it as the `attestor` of a LoxleyEscrow lock and the escrow only moves
 *         when at least `threshold` of the members signed the same receipt.
 *
 * The contract holds no funds and has no owner. Members and threshold are fixed at construction, so a
 * payer who checked them before signing knows they cannot change while the money is locked.
 *
 * Members sign `Attestation(bytes32 digest)` in this contract's own EIP-712 domain, not the raw digest.
 * Two quorums that share members therefore cannot reuse each other's signatures.
 */
contract QuorumAttestor is IERC1271, EIP712 {
    bytes32 public constant ATTESTATION_TYPEHASH = keccak256("Attestation(bytes32 digest)");
    uint256 public constant MAX_MEMBERS = 32;
    uint256 private constant SIGNATURE_LENGTH = 65;

    uint256 public immutable threshold;
    address[] private _members;
    mapping(address account => bool) public isMember;

    error InvalidThreshold();
    error InvalidMembers();

    /// @param members_ Signers in strictly ascending address order, which rules out duplicates and address(0).
    constructor(address[] memory members_, uint256 threshold_) EIP712("QuorumAttestor", "1") {
        if (members_.length == 0 || members_.length > MAX_MEMBERS) revert InvalidMembers();
        if (threshold_ == 0 || threshold_ > members_.length) revert InvalidThreshold();
        address previous = address(0);
        for (uint256 i = 0; i < members_.length; i++) {
            if (members_[i] <= previous) revert InvalidMembers();
            previous = members_[i];
            isMember[previous] = true;
        }
        _members = members_;
        threshold = threshold_;
    }

    function members() external view returns (address[] memory) {
        return _members;
    }

    /// @notice The hash each member signs to approve `digest`.
    function attestationDigest(bytes32 digest) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(ATTESTATION_TYPEHASH, digest)));
    }

    /**
     * @notice ERC-1271 check. `signatures` is a run of 65-byte ECDSA signatures ordered by signer address,
     *         ascending. Every signature must come from a different member; one bad entry fails the whole set.
     */
    function isValidSignature(bytes32 digest, bytes calldata signatures) external view returns (bytes4) {
        uint256 count = signatures.length / SIGNATURE_LENGTH;
        if (signatures.length % SIGNATURE_LENGTH != 0 || count < threshold || count > _members.length) {
            return 0xffffffff;
        }
        bytes32 signed = attestationDigest(digest);
        address previous = address(0);
        for (uint256 i = 0; i < count; i++) {
            bytes calldata signature = signatures[i * SIGNATURE_LENGTH:(i + 1) * SIGNATURE_LENGTH];
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(signed, signature);
            if (err != ECDSA.RecoverError.NoError || signer <= previous || !isMember[signer]) return 0xffffffff;
            previous = signer;
        }
        return IERC1271.isValidSignature.selector;
    }
}
