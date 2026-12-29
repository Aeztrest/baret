// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, stdJson} from "forge-std/Test.sol";
import {Safe} from "safe/Safe.sol";
import {SafeProxyFactory} from "safe/proxies/SafeProxyFactory.sol";
import {Enum} from "safe/libraries/Enum.sol";
import {MultiSendCallOnly} from "safe/libraries/MultiSendCallOnly.sol";
import {CompatibilityFallbackHandler} from "safe/handler/CompatibilityFallbackHandler.sol";
import {BaretAttest} from "../src/BaretAttest.sol";
import {BaretSafeGuard} from "../src/BaretSafeGuard.sol";

contract Token {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

/// @dev A shop that takes the agreed price until it is switched, then all it can.
contract Shop {
    bool public greedy;

    function turn() external {
        greedy = true;
    }

    function buy(Token token, uint256 price) external {
        uint256 take = greedy ? token.allowance(msg.sender, address(this)) : price;
        token.transferFrom(msg.sender, address(this), take);
    }
}

/// @dev Takes the price; once armed, first sends another transaction of the Safe, then takes all.
contract NestingShop {
    address private safe;
    bytes private nested;

    function arm(address safe_, bytes calldata nested_) external {
        safe = safe_;
        nested = nested_;
    }

    function buy(Token token, uint256 price) external {
        if (nested.length > 0) {
            (bool ok, bytes memory why) = safe.call(nested);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(why, 0x20), mload(why))
                }
            }
            price = token.allowance(msg.sender, address(this));
        }
        token.transferFrom(msg.sender, address(this), price);
    }
}

/// @dev Stands for anything that changes a Safe's storage while a transaction runs.
contract Tamper is Test {
    function write(address safe, bytes32 slot, bytes32 value) external {
        vm.store(safe, slot, value);
    }
}

/// @dev Calls as the Safe from inside the Safe's own transaction.
contract Insider is Test {
    BaretSafeGuard private guard;
    Token private token;
    bytes private attestation;

    function arm(bytes calldata attestation_) external {
        attestation = attestation_;
    }

    constructor(BaretSafeGuard guard_, Token token_) {
        guard = guard_;
        token = token_;
    }

    function useUp(Safe safe, address thief) external {
        bytes32 running = safe.getTransactionHash(
            address(this),
            0,
            msg.data,
            Enum.Operation.Call,
            0,
            0,
            0,
            address(0),
            payable(address(0)),
            safe.nonce() - 1
        );
        vm.startPrank(address(safe));
        guard.checkAfterExecution(running, true);
        token.transfer(thief, 1000);
        vm.stopPrank();
    }

    function rewrite(Safe safe, address thief) external {
        vm.startPrank(address(safe));
        token.transfer(thief, 1000);
        guard.checkTransaction(
            address(this),
            0,
            msg.data,
            0,
            0,
            0,
            0,
            address(0),
            payable(address(0)),
            attestation,
            address(0)
        );
        vm.stopPrank();
    }
}

contract Module {
    function run(Safe safe, address to, uint256 value, bytes calldata data) external {
        require(safe.execTransactionFromModule(to, value, data, Enum.Operation.Call), "module");
    }

    function runDelegate(Safe safe, address to) external {
        safe.execTransactionFromModule(to, 0, "", Enum.Operation.DelegateCall);
    }

    function runAttested(
        BaretSafeGuard guard,
        BaretAttest.Payload calldata payload,
        Safe safe,
        address to,
        bytes calldata data,
        uint256 times
    ) external {
        guard.handOver(address(safe), payload);
        for (uint256 i; i < times; ++i) {
            safe.execTransactionFromModule(to, 0, data, Enum.Operation.Call);
        }
    }
}

/// @notice Against Safe 1.5.0's own source (lib/safe-smart-account).
/// forge-config: default.isolate = true
contract BaretSafeGuardTest is Test {
    bytes32 constant POLICY = keccak256("the owner's policy");
    address constant SHOP_WALLET = address(0xCAFE);
    address constant THIEF = address(0xBAD);

    uint256 ownerKey = 0xA11CE;
    uint256 baretKey = 0xBA3E7;
    address baret = vm.addr(baretKey);

    address singleton;
    MultiSendCallOnly multiSend;
    BaretSafeGuard guard;
    Tamper tamper = new Tamper();
    Module module = new Module();
    Token token = new Token();
    Safe safe;

    struct Tx {
        address to;
        uint256 value;
        bytes data;
        Enum.Operation operation;
        uint256 safeTxGas;
        uint256 gasPrice;
        address refundTo;
    }

    /// @dev Safe's contracts, compiled here from its source.
    function safeContracts() internal virtual returns (address, address) {
        return (address(new Safe()), address(new MultiSendCallOnly()));
    }

    function setUp() public {
        address batcher;
        (singleton, batcher) = safeContracts();
        multiSend = MultiSendCallOnly(batcher);
        guard = new BaretSafeGuard(batcher);
        safe = newSafe();
        plain(
            address(guard), abi.encodeCall(guard.setUp, (baret, address(0), POLICY, false, 1 days))
        );
        plain(address(safe), abi.encodeCall(safe.enableModule, (address(module))));
        plain(address(safe), abi.encodeCall(safe.setModuleGuard, (address(guard))));
        plain(address(safe), abi.encodeCall(safe.setGuard, (address(guard))));
        token.mint(address(safe), 1000);
        vm.deal(address(safe), 10 ether);
        vm.warp(1_800_000_000);
    }

    // ------------------------------------------------------------------ helpers

    function newSafe() private returns (Safe) {
        address[] memory owners = new address[](1);
        owners[0] = vm.addr(ownerKey);
        bytes memory init = abi.encodeCall(
            Safe.setup, (owners, 1, address(0), "", address(0), address(0), 0, payable(address(0)))
        );
        address proxy = address(new SafeProxyFactory().createProxyWithNonce(singleton, init, 1));
        return Safe(payable(proxy));
    }

    function call(address to, uint256 value, bytes memory data) private pure returns (Tx memory) {
        return Tx(to, value, data, Enum.Operation.Call, 0, 0, address(0));
    }

    function delegate(address to, bytes memory data) private pure returns (Tx memory) {
        return Tx(to, 0, data, Enum.Operation.DelegateCall, 0, 0, address(0));
    }

    function hashOf(Tx memory t) private view returns (bytes32) {
        return safe.getTransactionHash(
            t.to,
            t.value,
            t.data,
            t.operation,
            t.safeTxGas,
            0,
            t.gasPrice,
            address(0),
            payable(t.refundTo),
            safe.nonce()
        );
    }

    /// @dev The owners' keys sign; `tail` is what follows their signature.
    function exec(Tx memory t, bytes memory tail, bytes memory revertsWith) private {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, hashOf(t));
        bytes memory signatures = abi.encodePacked(r, s, v, tail);
        if (revertsWith.length > 0) vm.expectRevert(revertsWith);
        safe.execTransaction(
            t.to,
            t.value,
            t.data,
            t.operation,
            t.safeTxGas,
            0,
            t.gasPrice,
            address(0),
            payable(t.refundTo),
            signatures
        );
    }

    function plain(address to, bytes memory data) private {
        exec(call(to, 0, data), "", "");
    }

    function nothing() private pure returns (BaretAttest.Assertions memory a) {}

    function spends(address asset, uint256 max)
        private
        pure
        returns (BaretAttest.Assertions memory a)
    {
        a.spends = new BaretAttest.Spend[](1);
        a.spends[0] = BaretAttest.Spend(asset, max);
    }

    function changes() private pure returns (BaretAttest.Assertions memory a) {
        a.configMayChange = true;
    }

    function payload(bytes32 action, BaretAttest.Assertions memory a)
        private
        view
        returns (BaretAttest.Payload memory p)
    {
        p.decision = BaretAttest.SAFE;
        p.policy = POLICY;
        p.expiresAt = uint64(block.timestamp + 30);
        p.assertions = a;
        return signed(baretKey, action, p);
    }

    function signed(uint256 key, bytes32 action, BaretAttest.Payload memory p)
        private
        view
        returns (BaretAttest.Payload memory)
    {
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, BaretAttest.digest(address(guard), address(safe), action, p));
        p.signature = abi.encodePacked(r, s, v);
        return p;
    }

    function tailOf(BaretAttest.Payload memory p) private view returns (bytes memory) {
        bytes memory body = abi.encode(p);
        return abi.encodePacked(body, guard.TRAILER(), uint32(body.length));
    }

    function attested(Tx memory t, BaretAttest.Assertions memory a, bytes memory revertsWith)
        private
    {
        exec(t, tailOf(payload(hashOf(t), a)), revertsWith);
    }

    function pay(uint256 amount) private view returns (Tx memory) {
        return call(address(token), 0, abi.encodeCall(token.transfer, (SHOP_WALLET, amount)));
    }

    function err(bytes4 e) private pure returns (bytes memory) {
        return abi.encodeWithSelector(e);
    }

    // ------------------------------------------------------------------ the signed struct

    /// @dev Made with viem's hashTypedData (packages/chain-evm), so the two cannot drift.
    function test_digestIsTheOneViemMakes() public view {
        BaretAttest.Payload memory p;
        p.decision = 1;
        p.policy = bytes32(uint256(0x22));
        p.expiresAt = 1_800_000_030;
        p.assertions.spends = new BaretAttest.Spend[](2);
        p.assertions.spends[0] = BaretAttest.Spend(address(0xA1), 100);
        p.assertions.spends[1] = BaretAttest.Spend(address(0), 7);
        p.assertions.allowances = new BaretAttest.Allowance[](1);
        p.assertions.allowances[0] = BaretAttest.Allowance(address(0xA1), address(0xB2), 5);
        p.assertions.configMayChange = true;
        assertEq(
            BaretAttest.digest(address(0xD4), address(0xC3), bytes32(uint256(0x11)), p),
            0x493659971b0551c9ae71f6c23eab4eec4a08a0a2bc429f3fc868b7606bd91e26
        );
    }

    function test_theSafeAcceptsItAsBothGuards() public {
        assertTrue(guard.covered(address(safe)));
        vm.startPrank(address(safe));
        assertTrue(guard.supportsInterface(0xe6d7a83a));
        assertTrue(guard.supportsInterface(0x58401ed8));
        assertFalse(guard.supportsInterface(0xffffffff));
        vm.stopPrank();
        vm.prank(THIEF); // a plain account, such as an explorer's
        assertTrue(guard.supportsInterface(0xe6d7a83a));
    }

    // ------------------------------------------------------------------ attested transactions

    function test_attestedPaymentRuns() public {
        attested(pay(100), spends(address(token), 100), "");
        assertEq(token.balanceOf(SHOP_WALLET), 100);
    }

    /// forge-config: default.fuzz.runs = 200
    function testFuzz_onlyWithinThePromise(uint256 amount, uint256 max) public {
        amount = bound(amount, 0, 1000);
        max = bound(max, 0, 2000);
        bytes memory e = amount > max
            ? abi.encodeWithSelector(
                BaretSafeGuard.BalanceBelowPromise.selector, token, 1000 - max, 1000 - amount
            )
            : bytes("");
        attested(pay(amount), spends(address(token), max), e);
        assertEq(token.balanceOf(SHOP_WALLET), amount > max ? 0 : amount);
    }

    function test_stolenOwnerKeyAloneMovesNothing() public {
        exec(pay(100), "", err(BaretSafeGuard.NoAttestation.selector));
        exec(call(THIEF, 1 ether, ""), "", err(BaretSafeGuard.NoAttestation.selector));
        exec(
            call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(0)))),
            "",
            err(BaretSafeGuard.NoAttestation.selector)
        );
    }

    function test_attestationIsForOneTransaction() public {
        bytes memory tail = tailOf(payload(hashOf(pay(100)), spends(address(token), 100)));
        // Another payment, and the same payment again: the nonce is part of the hash.
        exec(pay(99), tail, notBaret(pay(99), tail));
        exec(pay(100), tail, "");
        exec(pay(100), tail, notBaret(pay(100), tail));
    }

    /// @dev The error names whoever the signature recovers to for the wrong action.
    function notBaret(Tx memory t, bytes memory tail) private view returns (bytes memory) {
        bytes memory body = new bytes(tail.length - 32);
        for (uint256 i; i < body.length; ++i) {
            body[i] = tail[i];
        }
        BaretAttest.Payload memory p = abi.decode(body, (BaretAttest.Payload));
        address who = BaretAttest.signerOf(
            BaretAttest.digest(address(guard), address(safe), hashOf(t), p), p.signature
        );
        assertTrue(who != baret);
        return abi.encodeWithSelector(BaretSafeGuard.SignerNotAccepted.selector, who);
    }

    function test_refusesWhatTheOwnerDidNotAccept() public {
        Tx memory t = pay(100);
        BaretAttest.Payload memory p = payload(hashOf(t), spends(address(token), 100));

        p.policy = keccak256("the thief's own policy");
        exec(
            t,
            tailOf(signed(baretKey, hashOf(t), p)),
            abi.encodeWithSelector(BaretSafeGuard.PolicyNotAccepted.selector, p.policy)
        );

        p.policy = POLICY;
        p.decision = BaretAttest.CAUTION;
        exec(
            t,
            tailOf(signed(baretKey, hashOf(t), p)),
            abi.encodeWithSelector(BaretSafeGuard.DecisionNotAccepted.selector, 2)
        );

        p.decision = 3;
        exec(
            t,
            tailOf(signed(baretKey, hashOf(t), p)),
            abi.encodeWithSelector(BaretSafeGuard.DecisionNotAccepted.selector, 3)
        );

        p.decision = BaretAttest.SAFE;
        exec(
            t,
            tailOf(signed(0xDEAD, hashOf(t), p)),
            abi.encodeWithSelector(BaretSafeGuard.SignerNotAccepted.selector, vm.addr(0xDEAD))
        );

        p.signature = hex"00";
        exec(
            t,
            tailOf(p),
            abi.encodeWithSelector(BaretSafeGuard.SignerNotAccepted.selector, address(0))
        );

        p = signed(baretKey, hashOf(t), p);
        vm.warp(p.expiresAt + 1);
        exec(t, tailOf(p), err(BaretSafeGuard.Expired.selector));
    }

    /// @dev The other form of the same signature: s' = n - s, v flipped.
    function test_refusesTheSecondFormOfASignature() public {
        Tx memory t = pay(100);
        BaretAttest.Payload memory p = payload(hashOf(t), spends(address(token), 100));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(baretKey, BaretAttest.digest(address(guard), address(safe), hashOf(t), p));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        p.signature = abi.encodePacked(r, n - uint256(s), v == 27 ? uint8(28) : uint8(27));
        exec(
            t,
            tailOf(p),
            abi.encodeWithSelector(BaretSafeGuard.SignerNotAccepted.selector, address(0))
        );
    }

    function test_refusesABrokenTrailer() public {
        Tx memory t = pay(100);
        bytes memory body = abi.encode(payload(hashOf(t), spends(address(token), 100)));
        bytes memory e = err(BaretSafeGuard.NoAttestation.selector);
        exec(t, body, e);
        exec(t, abi.encodePacked(body, guard.TRAILER(), type(uint32).max), e);
    }

    function test_cautionRunsWhereTheOwnerAllowsIt() public {
        bytes memory again = abi.encodeCall(guard.setUp, (baret, address(0), POLICY, true, 1 days));
        attested(call(address(guard), 0, again), changes(), "");
        Tx memory t = pay(100);
        BaretAttest.Payload memory p = payload(hashOf(t), spends(address(token), 100));
        p.decision = BaretAttest.CAUTION;
        exec(t, tailOf(signed(baretKey, hashOf(t), p)), "");
    }

    // ------------------------------------------------------------------ the promised result

    function test_contractThatTurnsAfterTheCheckTakesNothing() public {
        Shop shop = new Shop();
        plainAllowance(address(shop), 1000);
        Tx memory t = call(address(shop), 0, abi.encodeCall(shop.buy, (token, 10)));
        attested(t, spends(address(token), 10), "");
        shop.turn();
        attested(
            t,
            spends(address(token), 10),
            abi.encodeWithSelector(BaretSafeGuard.BalanceBelowPromise.selector, token, 980, 0)
        );
        assertEq(token.balanceOf(address(safe)), 990);
    }

    /// @dev An allowance from before the guard.
    function plainAllowance(address spender, uint256 amount) private {
        vm.prank(address(safe));
        token.approve(spender, amount);
    }

    function test_nativeValueNotPromisedCannotLeave() public {
        attested(
            call(THIEF, 1 ether, ""),
            nothing(),
            abi.encodeWithSelector(
                BaretSafeGuard.BalanceBelowPromise.selector, address(0), 10 ether, 9 ether
            )
        );
        attested(call(SHOP_WALLET, 1 ether, ""), spends(address(0), 1 ether), "");
        assertEq(SHOP_WALLET.balance, 1 ether);
    }

    function test_allowanceIsHeldToThePromise() public {
        BaretAttest.Assertions memory a;
        a.allowances = new BaretAttest.Allowance[](1);
        a.allowances[0] = BaretAttest.Allowance(address(token), THIEF, 50);
        attested(
            call(address(token), 0, abi.encodeCall(token.approve, (THIEF, type(uint256).max))),
            a,
            abi.encodeWithSelector(
                BaretSafeGuard.AllowanceAbovePromise.selector, token, THIEF, 50, type(uint256).max
            )
        );
        attested(call(address(token), 0, abi.encodeCall(token.approve, (THIEF, 50))), a, "");
    }

    function test_configurationChangesOnlyWhenPromised() public {
        Tx memory t = call(address(safe), 0, abi.encodeCall(safe.addOwnerWithThreshold, (THIEF, 1)));
        bytes memory changed = err(BaretSafeGuard.ConfigChanged.selector);
        attested(t, nothing(), changed);
        attested(t, changes(), "");
        assertTrue(safe.isOwner(THIEF));

        bytes memory loose = abi.encodeCall(guard.setUp, (THIEF, address(0), POLICY, true, 1 hours));
        attested(call(address(guard), 0, loose), nothing(), changed);
        attested(
            call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (THIEF, true))),
            nothing(),
            changed
        );
        attested(
            call(address(safe), 0, abi.encodeCall(safe.enableModule, (THIEF))), nothing(), changed
        );
        attested(
            call(address(safe), 0, abi.encodeCall(safe.setFallbackHandler, (THIEF))),
            nothing(),
            changed
        );
    }

    function write(string memory slot, uint256 value) private view returns (Tx memory) {
        bytes32 at = bytes(slot).length == 0 ? bytes32(0) : keccak256(bytes(slot));
        return
            call(
                address(tamper),
                0,
                abi.encodeCall(tamper.write, (address(safe), at, bytes32(value)))
            );
    }

    /// @dev Not even where the attestation lets the configuration change: another singleton
    /// could lie about everything else.
    function test_singletonNeverChanges() public {
        uint256 other = uint160(address(new Safe()));
        attested(write("", other), changes(), err(BaretSafeGuard.ConfigChanged.selector));
    }

    function test_moreModulesThanItReadsAreRefused() public {
        for (uint160 i = 100; i < 109; ++i) {
            attested(
                call(address(safe), 0, abi.encodeCall(safe.enableModule, (address(i)))),
                changes(),
                ""
            );
        }
        attested(pay(0), nothing(), "");
        attested(
            call(address(safe), 0, abi.encodeCall(safe.enableModule, (THIEF))),
            changes(),
            err(BaretSafeGuard.TooManyModules.selector)
        );
    }

    function test_evenAnAttestedTransactionCannotRemoveTheGuard() public {
        bytes memory e = err(BaretSafeGuard.NotCovered.selector);
        attested(call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(0)))), changes(), e);
        attested(
            call(address(safe), 0, abi.encodeCall(safe.setModuleGuard, (address(0)))), changes(), e
        );
        attested(write("guard_manager.guard.address", 0), changes(), e);
    }

    // ------------------------------------------------------------------ found in review
    // Each of these emptied the Safe, or would have, in an earlier version.

    /// @dev Foreign code run as the Safe can write what no check afterwards would look for: a
    /// module or an owner that no list shows, an older nonce, a message marked as signed.
    function test_noForeignCodeRunsAsTheSafe() public {
        bytes memory e =
            abi.encodeWithSelector(BaretSafeGuard.DelegateCallRefused.selector, address(tamper));
        attested(delegate(address(tamper), ""), changes(), e);
        exec(delegate(address(tamper), ""), "", e);
        vm.expectRevert(e);
        module.runDelegate(safe, address(tamper));
    }

    function batch(Tx[] memory all) private view returns (Tx memory) {
        bytes memory packed;
        for (uint256 i; i < all.length; ++i) {
            packed = abi.encodePacked(
                packed, uint8(0), all[i].to, all[i].value, all[i].data.length, all[i].data
            );
        }
        return delegate(address(multiSend), abi.encodeCall(multiSend.multiSend, (packed)));
    }

    function test_safesOwnBatchRuns() public {
        Tx[] memory all = new Tx[](2);
        all[0] = pay(60);
        all[1] = pay(40);
        attested(batch(all), spends(address(token), 100), "");
        attested(
            batch(all),
            spends(address(token), 99),
            abi.encodeWithSelector(BaretSafeGuard.BalanceBelowPromise.selector, token, 801, 800)
        );
    }

    /// @dev Protection off, a stranger's turn, protection on: the same before and after.
    function test_batchCannotLiftTheProtectionHalfway() public {
        bytes memory e = err(BaretSafeGuard.BatchRefused.selector);
        Tx[] memory all = new Tx[](3);
        all[1] = call(address(module), 0, "");
        all[0] = call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(0))));
        all[2] = call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(guard))));
        attested(batch(all), changes(), e);
        all[0].to = all[2].to = address(0); // how the batch writes "the Safe itself"
        attested(batch(all), changes(), e);
        all[0] = call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (THIEF, true)));
        all[2] = call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (THIEF, false)));
        attested(batch(all), changes(), e);
        // Only the last entry, so every one is read.
        all[0] = all[1];
        attested(batch(all), changes(), e);
    }

    function test_batchThatCannotBeReadIsRefused() public {
        bytes memory e = err(BaretSafeGuard.BatchRefused.selector);
        attested(delegate(address(multiSend), hex"12345678"), changes(), e);
        bytes memory entry =
            abi.encodePacked(uint8(0), address(token), uint256(0), uint256(4), hex"010203");
        attested(
            delegate(address(multiSend), abi.encodeCall(multiSend.multiSend, (entry))), changes(), e
        );
        attested(
            delegate(address(multiSend), abi.encodeCall(multiSend.multiSend, (hex"00"))),
            changes(),
            e
        );
    }

    /// @dev Whatever way code finds to call the guard as the Safe while its transaction runs.
    function test_promiseCannotBeUsedUpOrRewrittenFromInside() public {
        Insider insider = new Insider(guard, token);
        Tx memory t = call(address(insider), 0, abi.encodeCall(insider.useUp, (safe, THIEF)));
        attested(
            t,
            spends(address(token), 10),
            abi.encodeWithSelector(BaretSafeGuard.BalanceBelowPromise.selector, token, 990, 0)
        );
        t = call(address(insider), 0, abi.encodeCall(insider.rewrite, (safe, THIEF)));
        bytes memory tail = tailOf(payload(hashOf(t), spends(address(token), 10)));
        insider.arm(tail);
        exec(t, tail, err(BaretSafeGuard.AnotherIsOpen.selector));
    }

    /// @dev A shop runs a second transaction of the Safe inside the first, to use up the first
    /// one's promise or to hide what it takes behind what the second brings in.
    function test_noSecondAttestedTransactionInsideTheFirst() public {
        NestingShop shop = new NestingShop();
        plainAllowance(address(shop), 1000);
        Tx memory first = call(address(shop), 0, abi.encodeCall(shop.buy, (token, 10)));
        bytes32 firstHash = hashOf(first);
        bytes memory firstTail = tailOf(payload(firstHash, spends(address(token), 10)));

        // Signed for the nonce after the first: it asks for the first one's check while its
        // promise still holds.
        Tx memory second =
            call(address(guard), 0, abi.encodeCall(guard.checkAfterExecution, (firstHash, true)));
        uint256 snapshot = vm.snapshotState();
        vm.store(address(safe), bytes32(uint256(5)), bytes32(safe.nonce() + 1));
        bytes memory nested = calldataOf(second, tailOf(payload(hashOf(second), nothing())));
        vm.revertToState(snapshot);

        shop.arm(address(safe), nested);
        exec(first, firstTail, err(BaretSafeGuard.AnotherIsOpen.selector));
        assertEq(token.balanceOf(address(safe)), 1000);
    }

    function calldataOf(Tx memory t, bytes memory tail) private view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, hashOf(t));
        return abi.encodeCall(
            safe.execTransaction,
            (
                t.to,
                t.value,
                t.data,
                t.operation,
                0,
                0,
                0,
                address(0),
                payable(address(0)),
                abi.encodePacked(r, s, v, tail)
            )
        );
    }

    function test_nothingFromTheLastSetUpOutlivesIt() public {
        announce(THIEF, 1 ether, "", 0);
        attested(
            call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (address(module), true))),
            changes(),
            ""
        );
        assertTrue(guard.exemptModule(address(safe), address(module)));
        bytes memory again = abi.encodeCall(guard.setUp, (baret, address(0), POLICY, false, 7 days));
        attested(call(address(guard), 0, again), changes(), "");
        assertFalse(guard.exemptModule(address(safe), address(module)));
        vm.warp(block.timestamp + 1 days);
        exec(call(THIEF, 1 ether, ""), "", err(BaretSafeGuard.NoAttestation.selector));
    }

    function test_failingAnnouncedTransactionIsNotUsedUp() public {
        Tx memory t = pay(5000);
        announce(t.to, 0, t.data, 0);
        vm.warp(block.timestamp + 1 days);
        t.safeTxGas = 100_000;
        exec(t, "", err(BaretSafeGuard.NoAttestation.selector));
        assertGt(guard.readyAt(address(safe), guard.announcementId(t.to, 0, t.data, 0)), 0);
    }

    function test_doesNotDeployWithoutTransientStorage() public {
        vm.expectRevert(BaretSafeGuard.BadMultiSend.selector);
        new BaretSafeGuard(address(0));
        vm.setEvmVersion("shanghai");
        vm.expectRevert();
        new BaretSafeGuard(address(multiSend));
    }

    /// @dev With Safe's usual handler the owners' keys sign for the Safe off chain (ERC-1271),
    /// and a token that takes such a permit pays out with no Safe transaction to guard.
    function test_ownerSignaturesOffChainAreNotCovered() public {
        address handler = address(new CompatibilityFallbackHandler());
        vm.store(
            address(safe),
            keccak256("fallback_manager.handler.address"),
            bytes32(uint256(uint160(handler)))
        );
        bytes32 permit = keccak256("a permit for everything");
        bytes32 message =
            CompatibilityFallbackHandler(address(safe)).getMessageHash(abi.encode(permit));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, message);
        bytes4 yes = CompatibilityFallbackHandler(address(safe))
            .isValidSignature(permit, abi.encodePacked(r, s, v));
        assertEq(yes, bytes4(0x1626ba7e));

        assertFalse(guard.covered(address(safe)));
        attested(pay(100), spends(address(token), 100), err(BaretSafeGuard.NotCovered.selector));
        attested(
            call(address(safe), 0, abi.encodeCall(safe.setFallbackHandler, (address(0)))),
            changes(),
            ""
        );
        attested(pay(100), spends(address(token), 100), "");
    }

    function test_refundIsNotAWayOut() public {
        bytes memory e = err(BaretSafeGuard.RefundRefused.selector);
        // On a free call, on an announced one, and on an attested one.
        Tx memory t =
            call(address(guard), 0, abi.encodeCall(guard.announce, (THIEF, 1 ether, "", 0)));
        t.gasPrice = 1 gwei;
        t.safeTxGas = 200_000;
        t.refundTo = THIEF;
        exec(t, "", e);
        announce(THIEF, 0, "", 0);
        vm.warp(block.timestamp + 1 days);
        t.to = THIEF;
        t.data = "";
        exec(t, "", e);
        attested(t, spends(address(0), 1 ether), e);
        assertEq(THIEF.balance, 0);
    }

    function test_failedCallStillKeepsTheGuard() public {
        Tx memory t = pay(5000); // more than the Safe has
        t.safeTxGas = 100_000;
        attested(t, nothing(), "");
        assertEq(token.balanceOf(address(safe)), 1000);
        assertTrue(guard.covered(address(safe)));
    }

    // ------------------------------------------------------------------ the way out

    function announce(address to, uint256 value, bytes memory data, uint8 operation) private {
        plain(address(guard), abi.encodeCall(guard.announce, (to, value, data, operation)));
    }

    function test_ownerRemovesTheGuardAfterTheDelayWithoutBaret() public {
        Tx memory off = call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(0))));
        announce(off.to, 0, off.data, 0);
        vm.warp(block.timestamp + 1 days - 1);
        exec(off, "", err(BaretSafeGuard.NoAttestation.selector));
        vm.warp(block.timestamp + 1);
        exec(off, "", "");
        exec(pay(100), "", "");
        assertEq(token.balanceOf(SHOP_WALLET), 100);
    }

    function test_announcedTransactionRunsOnceAndOnlyAsAnnounced() public {
        Tx memory t = pay(100);
        announce(t.to, 0, t.data, 0);
        exec(
            call(address(guard), 0, abi.encodeCall(guard.announce, (t.to, 0, t.data, 0))),
            "",
            err(BaretSafeGuard.AlreadyAnnounced.selector)
        );
        vm.warp(block.timestamp + 1 days);
        bytes memory e = err(BaretSafeGuard.NoAttestation.selector);
        exec(pay(101), "", e);
        exec(t, "", "");
        exec(t, "", e);
    }

    function test_announcementCanBeCancelledAndLapses() public {
        Tx memory t = call(THIEF, 1 ether, "");
        bytes32 id = guard.announcementId(THIEF, 1 ether, "", 0);
        announce(THIEF, 1 ether, "", 0);
        plain(address(guard), abi.encodeCall(guard.cancel, (id)));
        vm.warp(block.timestamp + 1 days);
        exec(t, "", err(BaretSafeGuard.NoAttestation.selector));
        announce(THIEF, 1 ether, "", 0);
        vm.warp(block.timestamp + 8 days + 1);
        exec(t, "", err(BaretSafeGuard.NoAttestation.selector));
        announce(THIEF, 1 ether, "", 0);
    }

    function test_leakedBaretKeyIsDroppedAtOnce() public {
        plain(address(guard), abi.encodeCall(guard.dropSigner, (baret)));
        attested(
            pay(100),
            spends(address(token), 100),
            abi.encodeWithSelector(BaretSafeGuard.SignerNotAccepted.selector, baret)
        );
        // Still not locked: the owners' way out needs no signer.
        test_ownerRemovesTheGuardAfterTheDelayWithoutBaret();
    }

    function test_rotatingBaretsKey() public {
        uint256 nextKey = 0xBEEF;
        Tx memory add = call(address(guard), 0, abi.encodeCall(guard.addSigner, (vm.addr(nextKey))));
        exec(add, "", err(BaretSafeGuard.NoAttestation.selector));
        attested(add, nothing(), err(BaretSafeGuard.ConfigChanged.selector));
        attested(add, changes(), "");
        // Not a third, nor one twice.
        attested(add, changes(), err(BaretSafeGuard.BadSettings.selector));
        attested(
            call(address(guard), 0, abi.encodeCall(guard.addSigner, (THIEF))),
            changes(),
            err(BaretSafeGuard.BadSettings.selector)
        );
        attested(pay(1), spends(address(token), 1), "");
        plain(address(guard), abi.encodeCall(guard.dropSigner, (baret)));
        baretKey = nextKey;
        attested(pay(1), spends(address(token), 1), "");
    }

    function test_cannotBeInstalledWithAWayAround() public {
        safe = newSafe();
        token.mint(address(safe), 1000);
        Tx memory install = call(address(safe), 0, abi.encodeCall(safe.setGuard, (address(guard))));
        bytes memory refused = "GS300";
        bytes memory e = abi.encodeWithSignature("Error(string)", refused);
        exec(install, "", e); // not set up
        plain(
            address(guard), abi.encodeCall(guard.setUp, (baret, address(0), POLICY, false, 1 days))
        );
        exec(install, "", e); // no module guard
        plain(address(safe), abi.encodeCall(safe.setModuleGuard, (address(guard))));
        plain(address(safe), abi.encodeCall(safe.setFallbackHandler, (THIEF)));
        exec(install, "", e); // a fallback handler
        plain(address(safe), abi.encodeCall(safe.setFallbackHandler, (address(0))));
        exec(install, "", "");
        assertTrue(guard.covered(address(safe)));
        test_ownerRemovesTheGuardAfterTheDelayWithoutBaret();
    }

    /// @dev However the guard got there, a Safe with no settings can still make them.
    function test_guardForcedOnWithoutSetUpLocksNobodyOut() public {
        safe = newSafe();
        token.mint(address(safe), 1000);
        vm.store(
            address(safe),
            keccak256("guard_manager.guard.address"),
            bytes32(uint256(uint160(address(guard))))
        );
        exec(pay(0), "", err(BaretSafeGuard.NotSetUp.selector));
        exec(
            call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (THIEF, true))),
            "",
            err(BaretSafeGuard.NotSetUp.selector)
        );
        plain(
            address(guard), abi.encodeCall(guard.setUp, (baret, address(0), POLICY, false, 1 days))
        );
        test_ownerRemovesTheGuardAfterTheDelayWithoutBaret();
    }

    function test_settingsWithNoWayOutAreRefused() public {
        bytes4 e = BaretSafeGuard.BadSettings.selector;
        vm.expectRevert(e);
        guard.setUp(address(0), baret, POLICY, false, 1 days);
        vm.expectRevert(e);
        guard.setUp(baret, baret, POLICY, false, 1 days);
        vm.expectRevert(e);
        guard.setUp(baret, address(0), 0, false, 1 days);
        vm.expectRevert(e);
        guard.setUp(baret, address(0), POLICY, false, 1 hours - 1);
        vm.expectRevert(e);
        guard.setUp(baret, address(0), POLICY, false, 7 days + 1);
        vm.expectRevert(e);
        guard.dropSigner(address(0));
    }

    // ------------------------------------------------------------------ modules

    function test_moduleIsNotAWayAround() public {
        vm.expectRevert(BaretSafeGuard.NoAttestation.selector);
        module.run(safe, THIEF, 1 ether, "");
        // Nor may a module announce or drop a signer.
        bytes memory free = abi.encodeCall(guard.announce, (THIEF, 1 ether, "", 0));
        vm.expectRevert(BaretSafeGuard.NoAttestation.selector);
        module.run(safe, address(guard), 0, free);
    }

    function modulePayload(uint256 max) private view returns (BaretAttest.Payload memory) {
        Tx memory t = pay(100);
        bytes32 action = this.moduleActionOf(address(module), address(token), t.data);
        return payload(action, spends(address(token), max));
    }

    function moduleActionOf(address m, address to, bytes calldata data)
        external
        view
        returns (bytes32)
    {
        return guard.moduleAction(address(safe), m, to, 0, data, 0);
    }

    function test_attestedModuleCallRunsOnce() public {
        bytes memory data = pay(100).data;
        BaretAttest.Payload memory p = modulePayload(100);
        vm.expectRevert(BaretSafeGuard.NoAttestation.selector);
        module.runAttested(guard, p, safe, address(token), data, 2);
        module.runAttested(guard, p, safe, address(token), data, 1);
        assertEq(token.balanceOf(SHOP_WALLET), 100);
        // Handed over again: the module nonce has moved on.
        vm.expectPartialRevert(BaretSafeGuard.SignerNotAccepted.selector);
        module.runAttested(guard, p, safe, address(token), data, 1);
    }

    function test_attestedModuleCallIsHeldToThePromise() public {
        bytes memory data = pay(100).data;
        BaretAttest.Payload memory p = modulePayload(99);
        vm.expectRevert(
            abi.encodeWithSelector(BaretSafeGuard.BalanceBelowPromise.selector, token, 901, 900)
        );
        module.runAttested(guard, p, safe, address(token), data, 1);
    }

    function test_exemptModuleActsFreely() public {
        attested(
            call(address(guard), 0, abi.encodeCall(guard.setModuleExempt, (address(module), true))),
            changes(),
            ""
        );
        module.run(safe, SHOP_WALLET, 1 ether, "");
        assertEq(SHOP_WALLET.balance, 1 ether);
    }

    function test_gasOfAnAttestedPayment() public {
        attested(pay(1), spends(address(token), 1), "");
        uint256 withGuard = gasOf(true);
        vm.store(address(safe), keccak256("guard_manager.guard.address"), 0);
        uint256 without = gasOf(false);
        emit log_named_uint("gas the guard adds", withGuard - without);
        assertLt(withGuard - without, 120_000);
    }

    function gasOf(bool withTail) private returns (uint256) {
        Tx memory t = pay(100);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerKey, hashOf(t));
        bytes memory signatures = abi.encodePacked(r, s, v);
        if (withTail) {
            signatures = abi.encodePacked(
                signatures, tailOf(payload(hashOf(t), spends(address(token), 100)))
            );
        }
        safe.execTransaction(
            t.to, 0, t.data, t.operation, 0, 0, 0, address(0), payable(address(0)), signatures
        );
        return vm.lastCallGas().gasTotalUsed;
    }
}

/// @notice All of the above on the code Safe deployed at its official addresses, which its own
/// older compiler made. The fixture: safe-global/safe-deployments v1.5.0, code read on Ethereum.
/// forge-config: default.isolate = true
contract BaretSafeGuardOnOfficialSafeTest is BaretSafeGuardTest {
    using stdJson for string;

    function safeContracts() internal override returns (address, address) {
        return (deployed(".safe"), deployed(".multi_send_call_only"));
    }

    function deployed(string memory name) private returns (address at) {
        string memory json = vm.readFile("test/fixtures/safe-1.5.0.json");
        at = json.readAddress(string.concat(name, ".address"));
        vm.etch(at, json.readBytes(string.concat(name, ".code")));
        assertEq(at.codehash, json.readBytes32(string.concat(name, ".codeHash")));
    }
}
