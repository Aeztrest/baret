// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BaretAttest} from "./BaretAttest.sol";

/// @dev What the guard reads of a Safe (1.5.0).
interface ISafe {
    function nonce() external view returns (uint256);
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 nonce
    ) external view returns (bytes32);
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory page, address next);
    function getStorageAt(uint256 offset, uint256 length) external view returns (bytes memory);
    /// Answered by the proxy itself, so a singleton that lies cannot hide that it was swapped.
    function masterCopy() external view returns (address);
}

interface IToken {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
}

interface ITransactionGuard {
    function checkTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes calldata signatures,
        address msgSender
    ) external;
    function checkAfterExecution(bytes32 hash, bool success) external;
}

interface IModuleGuard {
    function checkModuleTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        address module
    ) external returns (bytes32);
    function checkAfterModuleExecution(bytes32 hash, bool success) external;
}

/// @title A Safe that runs only what Baret attested, and only with the result it was promised.
/// @notice One deployment serves every Safe; each keeps its own settings, and Baret can change
/// none of them. NOT AUDITED: testnet only (ADR-0027 point 9).
///
/// A transaction runs in one of three ways:
/// 1. **Attested.** Baret's signature over this exact Safe transaction hash, under the policy
///    this Safe accepts, travels at the end of `signatures`. After execution the balances,
///    allowances and configuration are held to what was attested.
/// 2. **Announced.** The owners announced it on chain at least `delay` ago. This needs nothing
///    from Baret: it is how they remove the guard, or act while Baret is down.
/// 3. **Announcing, cancelling, dropping a signer.** Calls to this contract that can only add a
///    wait or tighten.
///
/// To install, the Safe calls `setUp` here, then its own `setFallbackHandler(0)`,
/// `setModuleGuard` and `setGuard`; `setGuard` fails while a step before it is missing. Without
/// a handler it takes no ERC-721 or ERC-1155 sent with a "safe" transfer, and signs nothing off
/// chain. Needs Safe 1.5.0: earlier ones have no module guard.
///
/// What no transaction may do, attested or not: pay a gas refund, or (unless announced) run
/// foreign code as the Safe. A `delegatecall` can write any storage, more than any check after
/// it could find, so only Safe's own `MultiSendCallOnly` may be the target of one.
///
/// What it does not do: an allowance or a signed message from before it was installed still
/// works, and an asset the attestation does not name is not watched.
contract BaretSafeGuard is ITransactionGuard, IModuleGuard {
    struct Config {
        address signerA;
        address signerB;
        bool allowCaution;
        uint32 delay;
        /// Which `setUp` this is; exemptions and announcements belong to one.
        uint32 epoch;
        /// Changes with every change of settings; zero: not set up.
        uint24 revision;
        bytes32 policy;
    }

    uint32 public constant MIN_DELAY = 1 hours;
    uint32 public constant MAX_DELAY = 7 days;
    /// @notice How long an announced transaction may run once its delay is over.
    uint32 public constant ANNOUNCED_WINDOW = 7 days;

    /// @dev The last word of `signatures`: this, then the payload's length in 4 bytes.
    bytes28 public constant TRAILER = "BaretAttest/v1";

    address private constant SENTINEL = address(1);
    uint256 private constant MAX_MODULES = 10;
    // The Safe's storage slots, from its source.
    uint256 private constant GUARD_SLOT = uint256(keccak256("guard_manager.guard.address"));
    uint256 private constant MODULE_GUARD_SLOT =
        uint256(keccak256("module_manager.module_guard.address"));
    uint256 private constant FALLBACK_SLOT = uint256(keccak256("fallback_manager.handler.address"));

    mapping(address safe => Config) public config;
    mapping(address safe => mapping(uint256 epoch => mapping(address => bool))) private exempt_;
    mapping(address safe => mapping(uint256 epoch => mapping(bytes32 => uint256))) private ready_;
    /// @notice Attested module calls so far: part of the next one's action.
    mapping(address safe => uint256) public moduleNonce;

    event SetUp(
        address indexed safe,
        address signerA,
        address signerB,
        bytes32 policy,
        bool allowCaution,
        uint32 delay
    );
    event SignerAdded(address indexed safe, address signer);
    event SignerDropped(address indexed safe, address signer);
    event ModuleExempted(address indexed safe, address indexed module, bool exempt);
    /// Watch this: whoever holds the owners' keys has to emit it before escaping the guard.
    event Announced(
        address indexed safe,
        bytes32 indexed id,
        address to,
        uint256 value,
        bytes data,
        uint8 operation,
        uint256 readyAt
    );
    event Cancelled(address indexed safe, bytes32 indexed id);
    event AnnouncedRun(address indexed safe, bytes32 indexed id);

    error BadSettings();
    error BadMultiSend();
    error NotSetUp();
    error NoAttestation();
    error Expired();
    error DecisionNotAccepted(uint8 decision);
    error PolicyNotAccepted(bytes32 policy);
    error SignerNotAccepted(address signer);
    error AlreadyAnnounced();
    error NotAnnounced();
    error BalanceBelowPromise(address token, uint256 promised, uint256 actual);
    error AllowanceAbovePromise(address token, address spender, uint256 promised, uint256 actual);
    error ConfigChanged();
    error TooManyModules();
    error RefundRefused();
    error DelegateCallRefused(address to);
    /// A batch that calls the Safe or this guard, or that cannot be read.
    error BatchRefused();
    /// One attested transaction of a Safe per transaction of the chain.
    error AnotherIsOpen();
    /// The Safe would keep a way around this guard.
    error NotCovered();

    /// @notice Safe's `MultiSendCallOnly`: the only code the Safe may run as itself.
    address public immutable multiSend;

    /// @dev Fails to deploy where the chain has no transient storage (EIP-1153): there every
    /// check after execution would revert, the owners' way out included.
    constructor(address multiSend_) {
        if (multiSend_.code.length == 0) revert BadMultiSend();
        multiSend = multiSend_;
        assembly ("memory-safe") {
            tstore(0, 1)
            if iszero(tload(0)) { revert(0, 0) }
            tstore(0, 0)
        }
    }

    // ---------------------------------------------------------------------------------------
    // Settings. The caller is the Safe, so with the guard installed each of these is itself a
    // guarded transaction; only `announce`, `cancel` and `dropSigner` need no attestation.

    /// @notice Calling it again ends the exemptions and announcements made under the last one.
    /// @param policy The hash of the one policy whose verdicts this Safe accepts. Without it,
    /// whoever holds the keys could ask Baret to judge under rules of their own.
    /// @param delay Seconds an announced transaction waits (ADR-0027: 24 hours by default).
    function setUp(
        address signerA,
        address signerB,
        bytes32 policy,
        bool allowCaution,
        uint32 delay
    ) external {
        if (signerA == address(0) || signerA == signerB || policy == 0) {
            revert BadSettings();
        }
        if (delay < MIN_DELAY || delay > MAX_DELAY) revert BadSettings();
        Config memory old = config[msg.sender];
        config[msg.sender] =
            Config(signerA, signerB, allowCaution, delay, old.epoch + 1, old.revision + 1, policy);
        emit SetUp(msg.sender, signerA, signerB, policy, allowCaution, delay);
    }

    /// @notice Lets a module act with no attestation at all. For a module the owners trust as
    /// much as themselves: it can do anything, including removing this guard.
    function setModuleExempt(address module, bool exempt) external {
        // Settings without a set-up would have no delay, and set-up would no longer be free.
        if (config[msg.sender].revision == 0) revert NotSetUp();
        exempt_[msg.sender][config[msg.sender].epoch][module] = exempt;
        ++config[msg.sender].revision;
        emit ModuleExempted(msg.sender, module, exempt);
    }

    /// @notice Accepts a second signer while Baret changes keys; drop the old one after.
    function addSigner(address signer) external {
        Config storage c = config[msg.sender];
        if (c.revision == 0) revert NotSetUp();
        if (signer == address(0) || signer == c.signerA || signer == c.signerB) {
            revert BadSettings();
        }
        if (c.signerA == address(0)) c.signerA = signer;
        else if (c.signerB == address(0)) c.signerB = signer;
        else revert BadSettings();
        ++c.revision;
        emit SignerAdded(msg.sender, signer);
    }

    /// @notice Stops accepting a signer, at once: for a key of Baret's that leaked. With none
    /// left, only announced transactions run.
    function dropSigner(address signer) external {
        Config storage c = config[msg.sender];
        if (signer == address(0)) revert BadSettings();
        if (c.signerA == signer) c.signerA = address(0);
        else if (c.signerB == signer) c.signerB = address(0);
        else revert BadSettings();
        ++c.revision;
        emit SignerDropped(msg.sender, signer);
    }

    /// @notice Announces a transaction that may run, once, without an attestation after the
    /// delay. Removing the guard is announcing the Safe's own `setGuard(0)`.
    function announce(address to, uint256 value, bytes calldata data, uint8 operation) external {
        Config storage c = config[msg.sender];
        if (c.revision == 0) revert NotSetUp();
        bytes32 id = announcementId(to, value, data, operation);
        uint256 ready = readyAt(msg.sender, id);
        if (ready != 0 && block.timestamp <= ready + ANNOUNCED_WINDOW) revert AlreadyAnnounced();
        ready = block.timestamp + c.delay;
        ready_[msg.sender][c.epoch][id] = ready;
        emit Announced(msg.sender, id, to, value, data, operation, ready);
    }

    function cancel(bytes32 id) external {
        if (readyAt(msg.sender, id) == 0) revert NotAnnounced();
        delete ready_[msg.sender][config[msg.sender].epoch][id];
        emit Cancelled(msg.sender, id);
    }

    /// @notice When an announced transaction may first run; zero: not announced.
    function readyAt(address safe, bytes32 id) public view returns (uint256) {
        return ready_[safe][config[safe].epoch][id];
    }

    function exemptModule(address safe, address module) public view returns (bool) {
        return exempt_[safe][config[safe].epoch][module];
    }

    function announcementId(address to, uint256 value, bytes calldata data, uint8 operation)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(to, value, keccak256(data), operation));
    }

    // ---------------------------------------------------------------------------------------
    // The Safe's own transactions

    function checkTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes calldata signatures,
        address
    ) external {
        ISafe safe = ISafe(msg.sender);
        bool installed = config[msg.sender].revision != 0;
        // A refund is a payment out of the Safe, in any token, to anyone.
        if (gasPrice != 0) revert RefundRefused();
        if (to == address(this) && value == 0 && operation == 0 && isFree(data, installed)) return;
        if (!installed) revert NotSetUp();
        // With `safeTxGas` a failing call would not revert, and use the announcement up.
        if (safeTxGas == 0 && useAnnouncement(to, value, data, operation)) return;
        checkOperation(to, data, operation);
        // The Safe has already counted this transaction's nonce.
        bytes32 action = safe.getTransactionHash(
            to,
            value,
            data,
            operation,
            safeTxGas,
            baseGas,
            gasPrice,
            gasToken,
            refundReceiver,
            safe.nonce() - 1
        );
        promise_(action, verified(action, payloadOf(signatures)));
    }

    function checkAfterExecution(bytes32 hash, bool) external {
        keepPromise(hash);
    }

    /// @dev The only code run as the Safe is Safe's batch, and no entry of it may be aimed at the
    /// Safe or at this guard: between two of those the protection could be off, and be back on
    /// when it is checked. A change of configuration is a transaction of its own.
    function checkOperation(address to, bytes calldata data, uint8 operation) private view {
        if (operation == 0) return;
        if (to != multiSend) revert DelegateCallRefused(to);
        if (bytes4(data) != 0x8d80ff0a) revert BatchRefused(); // multiSend(bytes)
        bytes memory b = abi.decode(data[4:], (bytes));
        // Each entry: operation (1), to (20), value (32), length (32), data.
        for (uint256 i; i < b.length;) {
            if (b.length - i < 85) revert BatchRefused();
            address target;
            uint256 length;
            assembly ("memory-safe") {
                let entry := add(add(b, 0x20), i)
                target := shr(96, mload(add(entry, 1)))
                length := mload(add(entry, 53))
            }
            // The batch reads address zero as the Safe itself.
            if (target == address(0) || target == msg.sender || target == address(this)) {
                revert BatchRefused();
            }
            if (length > b.length - i - 85) revert BatchRefused();
            i += 85 + length;
        }
    }

    /// @dev Before set-up only `setUp` runs, so a guard installed too early locks nobody out.
    function isFree(bytes calldata data, bool installed) private pure returns (bool) {
        bytes4 f = bytes4(data);
        if (!installed) return f == BaretSafeGuard.setUp.selector;
        return f == BaretSafeGuard.announce.selector || f == BaretSafeGuard.cancel.selector
            || f == BaretSafeGuard.dropSigner.selector;
    }

    function useAnnouncement(address to, uint256 value, bytes calldata data, uint8 operation)
        private
        returns (bool)
    {
        bytes32 id = announcementId(to, value, data, operation);
        uint256 ready = readyAt(msg.sender, id);
        if (ready == 0 || block.timestamp < ready || block.timestamp > ready + ANNOUNCED_WINDOW) {
            return false;
        }
        delete ready_[msg.sender][config[msg.sender].epoch][id];
        emit AnnouncedRun(msg.sender, id);
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // Transactions of the Safe's modules

    /// @notice A module call carries no signatures, so its attestation is handed over here
    /// first, in the same transaction. Anyone may: it proves itself.
    function handOver(address safe, BaretAttest.Payload calldata payload) external {
        bytes memory b = abi.encode(payload);
        uint256[] memory words = new uint256[]((b.length + 31) / 32);
        for (uint256 i; i < words.length; ++i) {
            assembly ("memory-safe") {
                mstore(add(add(words, 0x20), mul(i, 0x20)), mload(add(add(b, 0x20), mul(i, 0x20))))
            }
        }
        put(handedKey(safe), words);
    }

    /// @notice The action Baret attests for the next call `module` makes through `safe`.
    function moduleAction(
        address safe,
        address module,
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "Baret module call",
                module,
                to,
                value,
                keccak256(data),
                operation,
                moduleNonce[safe]
            )
        );
    }

    function checkModuleTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        address module
    ) external returns (bytes32 action) {
        if (config[msg.sender].revision == 0) revert NotSetUp();
        if (exemptModule(msg.sender, module)) return 0;
        checkOperation(to, data, operation);
        uint256[] memory words = take(handedKey(msg.sender));
        if (words.length == 0) revert NoAttestation();
        action = moduleAction(msg.sender, module, to, value, data, operation);
        ++moduleNonce[msg.sender];
        BaretAttest.Payload memory p = abi.decode(abi.encodePacked(words), (BaretAttest.Payload));
        promise_(action, verified(action, p));
    }

    function checkAfterModuleExecution(bytes32 hash, bool) external {
        keepPromise(hash);
    }

    // ---------------------------------------------------------------------------------------
    // Attestations

    /// @dev The payload Baret signed, from the end of the Safe's signatures. The Safe itself
    /// ignores bytes past the signatures it needs.
    function payloadOf(bytes calldata signatures)
        private
        pure
        returns (BaretAttest.Payload memory)
    {
        uint256 end = signatures.length;
        if (end < 32) revert NoAttestation();
        end -= 32;
        bytes32 last = bytes32(signatures[end:]);
        uint256 length = uint32(uint256(last));
        if (bytes28(last) != TRAILER || length > end) revert NoAttestation();
        return abi.decode(signatures[end - length:end], (BaretAttest.Payload));
    }

    function verified(bytes32 action, BaretAttest.Payload memory p)
        private
        view
        returns (BaretAttest.Assertions memory)
    {
        Config memory c = config[msg.sender];
        if (block.timestamp > p.expiresAt) revert Expired();
        if (p.policy != c.policy) revert PolicyNotAccepted(p.policy);
        if (
            p.decision != BaretAttest.SAFE && !(p.decision == BaretAttest.CAUTION && c.allowCaution)
        ) {
            revert DecisionNotAccepted(p.decision);
        }
        address signer = BaretAttest.signerOf(
            BaretAttest.digest(address(this), msg.sender, action, p), p.signature
        );
        if (signer == address(0) || (signer != c.signerA && signer != c.signerB)) {
            revert SignerNotAccepted(signer);
        }
        return p.assertions;
    }

    // ---------------------------------------------------------------------------------------
    // The promised result: written down before execution, held to after it, in transient
    // storage. Code that runs inside the Safe's transaction can call this contract as the Safe,
    // so a promise is never deleted or replaced: a Safe gets one per transaction of the chain.
    // That also keeps a second one from hiding, with what it brings in, what the first loses.

    function promise_(bytes32 action, BaretAttest.Assertions memory a) private {
        uint256 key = promiseKey();
        if (read(key).length != 0) revert AnotherIsOpen();
        ISafe safe = ISafe(msg.sender);
        uint256 spends = a.spends.length;
        uint256[] memory w = new uint256[](5 + 2 * spends + 3 * a.allowances.length);
        w[0] = uint256(action);
        w[1] = uint160(safe.masterCopy());
        w[2] = a.configMayChange ? 0 : uint256(configDigest(safe));
        w[4] = spends;
        uint256 nativeMax = type(uint256).max;
        uint256 at = 5;
        for (uint256 i; i < spends; ++i) {
            BaretAttest.Spend memory s = a.spends[i];
            w[at++] = uint160(s.token);
            if (s.token != address(0)) {
                w[at] = floorOf(IToken(s.token).balanceOf(msg.sender), s.max);
            } else if (s.max < nativeMax) {
                nativeMax = s.max;
            }
            ++at;
        }
        // Not listed: none may leave.
        w[3] = floorOf(msg.sender.balance, nativeMax == type(uint256).max ? 0 : nativeMax);
        for (uint256 i; i < a.allowances.length; ++i) {
            BaretAttest.Allowance memory x = a.allowances[i];
            w[at++] = uint160(x.token);
            w[at++] = uint160(x.spender);
            w[at++] = x.max;
        }
        put(key, w);
    }

    function keepPromise(bytes32 action) private {
        uint256[] memory w = read(promiseKey());
        // Not an attested transaction: announced, exempt, or a call to this contract.
        if (w.length == 0 || w[0] != uint256(action)) return;
        if (msg.sender.balance < w[3]) {
            revert BalanceBelowPromise(address(0), w[3], msg.sender.balance);
        }
        uint256 at = 5;
        for (uint256 i; i < w[4]; ++i) {
            address token = address(uint160(w[at]));
            uint256 floor = w[at + 1];
            at += 2;
            if (token == address(0)) continue;
            uint256 balance = IToken(token).balanceOf(msg.sender);
            if (balance < floor) revert BalanceBelowPromise(token, floor, balance);
        }
        for (; at < w.length; at += 3) {
            address token = address(uint160(w[at]));
            address spender = address(uint160(w[at + 1]));
            uint256 allowed = IToken(token).allowance(msg.sender, spender);
            if (allowed > w[at + 2]) {
                revert AllowanceAbovePromise(token, spender, w[at + 2], allowed);
            }
        }
        ISafe safe = ISafe(msg.sender);
        // Another singleton could answer every other question with a lie.
        if (w[1] != uint160(safe.masterCopy())) revert ConfigChanged();
        if (w[2] != 0 && w[2] != uint256(configDigest(safe))) revert ConfigChanged();
        if (!covered(address(safe))) revert NotCovered();
    }

    function floorOf(uint256 balance, uint256 max) private pure returns (uint256) {
        return balance > max ? balance - max : 0;
    }

    /// @notice Whether nothing the Safe does gets around this guard: it is the transaction
    /// guard and the module guard, and there is no fallback handler. Safe's usual handler
    /// answers ERC-1271, so with it the owners' keys could sign a token permit off chain, which
    /// no guard ever sees.
    function covered(address safe) public view returns (bool) {
        return slot(ISafe(safe), GUARD_SLOT) == uint160(address(this)) && prepared(safe);
    }

    function prepared(address safe) private view returns (bool) {
        modulesOf(ISafe(safe));
        return config[safe].revision != 0 && slot(ISafe(safe), FALLBACK_SLOT) == 0
            && slot(ISafe(safe), MODULE_GUARD_SLOT) == uint160(address(this));
    }

    /// @dev All of them: one that is not read could change unseen.
    function modulesOf(ISafe safe) private view returns (address[] memory modules) {
        address next;
        (modules, next) = safe.getModulesPaginated(SENTINEL, MAX_MODULES);
        if (next != SENTINEL) revert TooManyModules();
    }

    /// @dev Who controls the Safe.
    function configDigest(ISafe safe) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                safe.getOwners(),
                safe.getThreshold(),
                modulesOf(safe),
                slot(safe, GUARD_SLOT),
                slot(safe, MODULE_GUARD_SLOT),
                slot(safe, FALLBACK_SLOT),
                config[address(safe)].revision
            )
        );
    }

    function slot(ISafe safe, uint256 at) private view returns (uint256) {
        return abi.decode(safe.getStorageAt(at, 1), (uint256));
    }

    // ---------------------------------------------------------------------------------------
    // Word lists in transient storage

    function promiseKey() private view returns (uint256) {
        return uint256(keccak256(abi.encode("promise", msg.sender)));
    }

    function handedKey(address safe) private pure returns (uint256) {
        return uint256(keccak256(abi.encode("handed", safe)));
    }

    function put(uint256 key, uint256[] memory w) private {
        assembly ("memory-safe") {
            let n := mload(w)
            tstore(key, n)
            for { let i := 1 } iszero(gt(i, n)) { i := add(i, 1) } {
                tstore(add(key, i), mload(add(w, mul(i, 0x20))))
            }
        }
    }

    function take(uint256 key) private returns (uint256[] memory w) {
        w = read(key);
        assembly ("memory-safe") {
            tstore(key, 0)
        }
    }

    function read(uint256 key) private view returns (uint256[] memory w) {
        uint256 n;
        assembly ("memory-safe") {
            n := tload(key)
        }
        w = new uint256[](n);
        assembly ("memory-safe") {
            for { let i := 1 } iszero(gt(i, n)) { i := add(i, 1) } {
                mstore(add(w, mul(i, 0x20)), tload(add(key, i)))
            }
        }
    }

    /// @dev A Safe asks this in `setGuard`. It is told no until the steps before are done, so a
    /// Safe cannot look guarded while there is a way around.
    function supportsInterface(bytes4 id) external view returns (bool) {
        if (id == type(ITransactionGuard).interfaceId) {
            return msg.sender.code.length == 0 || prepared(msg.sender);
        }
        return id == type(IModuleGuard).interfaceId || id == 0x01ffc9a7; // ERC-165
    }
}
