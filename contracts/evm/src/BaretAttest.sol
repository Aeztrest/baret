// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title What Baret signs for a contract, and how it is verified (ADR-0027).
/// @notice EIP-712 with secp256k1. The domain names the chain and the contract that verifies, so
/// an attestation works on one chain, for one enforcing contract, one account and one action.
library BaretAttest {
    uint8 internal constant SAFE = 1;
    uint8 internal constant CAUTION = 2;

    /// @dev `token` zero: the native balance. The balance may fall by at most `max`.
    struct Spend {
        address token;
        uint256 max;
    }

    /// @dev After execution, `spender` may move at most `max` of the account's `token`.
    struct Allowance {
        address token;
        address spender;
        uint256 max;
    }

    /// @dev The promised result. Native value that is not listed may not fall at all.
    struct Assertions {
        Spend[] spends;
        Allowance[] allowances;
        /// Whether owners, threshold, modules, handlers or the guard's settings may change.
        bool configMayChange;
    }

    /// @dev What travels with a transaction. The account and the action are not in it: the
    /// enforcing contract supplies the ones it sees.
    struct Payload {
        uint8 decision;
        bytes32 policy;
        uint64 expiresAt;
        Assertions assertions;
        bytes signature;
    }

    bytes32 internal constant DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 internal constant SPEND_TYPEHASH = keccak256("Spend(address token,uint256 max)");
    bytes32 internal constant ALLOWANCE_TYPEHASH =
        keccak256("Allowance(address token,address spender,uint256 max)");
    bytes32 internal constant ASSERTIONS_TYPEHASH = keccak256(
        "Assertions(Spend[] spends,Allowance[] allowances,bool configMayChange)Allowance(address token,address spender,uint256 max)Spend(address token,uint256 max)"
    );
    bytes32 internal constant ATTESTATION_TYPEHASH = keccak256(
        "Attestation(address account,bytes32 action,uint8 decision,bytes32 policy,uint64 expiresAt,Assertions assertions)Allowance(address token,address spender,uint256 max)Assertions(Spend[] spends,Allowance[] allowances,bool configMayChange)Spend(address token,uint256 max)"
    );

    /// @dev Half the curve order: a signature above it is a second form of the same one.
    uint256 private constant HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @notice The EIP-712 digest Baret signs. `verifier` is the enforcing contract.
    function digest(address verifier, address account, bytes32 action, Payload memory p)
        internal
        view
        returns (bytes32)
    {
        bytes32 domain = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("Baret Attest"), keccak256("1"), block.chainid, verifier
            )
        );
        bytes32 message = keccak256(
            abi.encode(
                ATTESTATION_TYPEHASH,
                account,
                action,
                p.decision,
                p.policy,
                p.expiresAt,
                hash(p.assertions)
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domain, message));
    }

    /// @notice The account that signed `hashed`; zero when the signature is not a valid one.
    function signerOf(bytes32 hashed, bytes memory signature) internal pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }
        if (uint256(s) > HALF_N) return address(0);
        return ecrecover(hashed, v, r, s);
    }

    function hash(Assertions memory a) private pure returns (bytes32) {
        bytes32[] memory spends = new bytes32[](a.spends.length);
        for (uint256 i; i < spends.length; ++i) {
            spends[i] = keccak256(abi.encode(SPEND_TYPEHASH, a.spends[i].token, a.spends[i].max));
        }
        bytes32[] memory allowances = new bytes32[](a.allowances.length);
        for (uint256 i; i < allowances.length; ++i) {
            Allowance memory x = a.allowances[i];
            allowances[i] = keccak256(abi.encode(ALLOWANCE_TYPEHASH, x.token, x.spender, x.max));
        }
        return keccak256(
            abi.encode(
                ASSERTIONS_TYPEHASH,
                keccak256(abi.encodePacked(spends)),
                keccak256(abi.encodePacked(allowances)),
                a.configMayChange
            )
        );
    }
}
