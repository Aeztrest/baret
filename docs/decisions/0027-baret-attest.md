# 0027 — Baret Attest: signed verdicts that a contract can enforce

Status: Accepted (2026-12-29, with the owner's change to point 3: the key lives in Render, not in a KMS)
Date: 2026-12-28
Deciders: Ezgin (owner)

## Context
A Baret verdict is advice. `@baret/guard` and `@baret/agent-kit` refuse to sign on `blocked`, but a compromised agent simply does not call them. The spend limits (EVM vault, Stellar policy signer, NEAR vault) hold on chain, but they know amounts and receivers, not what a transaction does.

D15 made closing that gap the main bet for Q1 2027 (`docs/STRATEGY.md`, pillar 1): the account itself asks for Baret's signed yes, and checks the result it was promised. Before code, this decides what is signed, with which key, who verifies it, and what happens when Baret is wrong or down.

What the platforms give us:
- A **Safe** guard is called before and after each `execTransaction` and can revert either time (read in Safe 1.5.0's source, 2026-12-28). It is given the signatures; bytes past the ones the Safe needs are accepted and passed on. By then the Safe's nonce is already one higher than the one in the transaction hash.
- Calls made by a Safe's modules skip that guard. They have a separate module guard (`checkModuleTransaction`), which is given the call and the module but no signatures.
- A guard that always reverts locks the Safe, which Safe's own docs warn about.
- An **ERC-7579** hook has a check before and one after an execution on a smart account.
- On **Stellar** a policy signer runs inside the wallet's `__check_auth`. The **NEAR** vault is our own contract.

## Decision
1. **What is signed: an attestation**, a small fixed struct, never the whole verdict.

   | Field | Meaning |
   |---|---|
   | `chain` | CAIP-2 id |
   | `account` | the account that will act |
   | `action` | hash of exactly what will run, defined per enforcement point (point 5) |
   | `decision` | `safe` or `caution`. A blocked verdict gets no attestation at all |
   | `policy` | hash of the policy it was judged under |
   | `assertions` | hash of the promised result (point 4); zero: none |
   | `expiresAt` | Unix seconds |

   It binds one action of one account on one chain. An attestation for one transaction says nothing about another.
2. **How it is signed.** On EVM, EIP-712 with secp256k1; the domain names the chain and the verifying contract, so an attestation cannot be moved to another chain or guard. On Stellar, NEAR and Solana, Ed25519 over the same fields in one canonical byte encoding with a domain prefix. The engine stays free of chain code: each family adapter supplies `action` and the encoding, and the API's signer supplies the signature.
3. **Two keys, one per curve, as secrets of the API's host.** Render generates each one (`generateValue` in `render.yaml`: 256 random bits) and hands it to the API as an environment variable; nobody types, copies or sees it. The owner chose this over AWS KMS on 2026-12-29: no new account and no new cost now. Each environment has its own keys; a testnet attestation never verifies on mainnet. With no key configured, the API signs nothing and says so. What it gives up: anyone who controls the Render account, or runs code inside the API, can read the key, where a KMS would only let them use it while they are in. So the key's home is decided again before a contract on mainnet trusts it (T6.1); moving it is a rotation (point 8) and changes no contract.
   **The first form is for programs (TB.7):** a signed verdict, Ed25519 on every chain, over the SHA-256 of the request, of the applied policy and of the whole verdict. A client checks it with the platform's own WebCrypto, so `@baret/guard` needs no curve library. The struct of point 1 and the secp256k1 key come with the contracts that read them (TB.8).
4. **Assertions: the promised result.** Built from the simulation's effects, checked by the contract after execution. The first set, for tokens and native value:
   - the account's balance of an asset falls by at most X;
   - a spender's allowance is at most Y;
   - the account's owners, modules and guard are unchanged.

   The bound is what the simulation showed plus a tolerance from the policy (default 1% for swaps, 0 for transfers). They catch what a pre-check cannot: a contract that behaves differently after it was simulated.
5. **Enforcement on EVM first**, on testnet, as two contracts sharing one verifier library:
   - **`BaretSafeGuard`**, both a transaction guard and a module guard, so a module is not a way around it. `action` is the Safe transaction hash. The attestation travels at the end of the `signatures` bytes. A module call has no room for one, so it is refused unless the attestation was handed to the guard earlier in the same transaction (transient storage), or the owner listed that module as exempt.
   - **`BaretHook`** for ERC-7579 accounts. `action` is the hash of account, execution mode, execution data and an account nonce the hook keeps.

   Each account sets its own rules in the contract: the accepted signers, whether `caution` is enough, and an optional amount below which no attestation is needed. The signer list has an owner per account; Baret cannot change it.
6. **The owner can always get out.** Two ways, both without Baret:
   - **Remove the guard**, by announcing it on chain and waiting out a delay (default 24 hours, chosen at setup, never above 7 days). Anyone can see the announcement; the owner can cancel it.
   - **Run one announced transaction** without an attestation after the same delay.

   Announcing and cancelling are calls to the guard that it lets through without an attestation, and only those.

   The delay exists because an attacker holding the keys would otherwise remove the guard first. Setup refuses a configuration that has no way out.
7. **When Baret is down, nothing runs without an attestation** (hard rule 3), and the owner uses point 6. The contract does not fail open after a timeout: an attacker who can take the API offline must not gain from it.
8. **Key rotation.** An account accepts up to two signers per curve. The new key is published 30 days before it is used; accounts add it, then drop the old one. A stolen key is announced and removed by each owner at once, without a delay, since dropping a signer only tightens. Public keys are served at `/.well-known/baret-keys.json` and kept as data in `packages/chains`.
9. **No attestation replaces a check.** Baret signs what it found under the policy at that block. The docs and the site say that, and never "safe" as a guarantee. No mainnet use before an audit (T6.1).

10. **Learned while building the Safe guard (TB.8a, 2026-12-29).**
   - The account pins the hash of the one policy it accepts. Point 1 signs the policy but did not say who checks it; unchecked, a stolen key could have Baret judge under rules of its own.
   - A guard does not see what the owners' keys sign off chain. A Safe whose fallback handler answers ERC-1271 can pay out through a token permit with no transaction, so the guard refuses to count such a Safe as covered. A handler that checks an attestation too is TB.8d.
   - The amount below which no attestation is needed (point 5) is left out until it has a rolling cap: repeated, it empties the account.
   - Code that runs inside a Safe's transaction is also the Safe to the guard. So the promised result is never deleted or replaced during a transaction, a Safe gets one attested transaction per transaction of the chain, and an attested `delegatecall` may only go to Safe's own `MultiSendCallOnly`, in a batch that calls neither the Safe nor the guard.
   - Being the transaction guard is not enough: the guard refuses to be installed until it is the module guard too and there is no handler. This leaves out Safes before 1.5.0.
   - Dropping a signer (point 8) is let through like announcing and cancelling: it only tightens.

## Consequences
- TB.7 (signing and verifying) can ship first and is useful alone: `@baret/guard` can tell a verdict that Baret signed from one a proxy made up.
- TB.8 needs new Solidity with an audit before mainnet. Until then it runs on testnet and is labelled so.
- The verdict gains an optional `attestation`, sent only when the request asks (`attest: true`): the verdict schema is strict, so a client from before it would refuse an answer with a field it does not know.
- An x402 payment signed off chain (EIP-3009, Permit2) does not pass through a guard. A smart account can check it only in its ERC-1271 signature check; that is a later step, and until then those payments rely on the caps (TB.24g-3).
- Baret's key becomes the most valuable secret it has: a thief could approve anything for accounts that trust it. The per-environment keys, the assertions and the spend limits beside it each limit that; the Render account needs two-factor sign-in.
- No new running cost and no new account.
- An attested transaction costs more gas (one signature recovery and the assertion reads). To be measured in TB.8.

## Alternatives considered
- **Baret as a co-signer (a 2-of-n owner).** Simplest to build. Rejected as the main path: it checks nothing after execution, and in a Safe it counts as an owner, which makes Baret part of custody.
- **Sign the whole verdict JSON.** Rejected: a contract cannot read it, and every added field would break verification.
- **Fail open after a timeout.** Rejected: it turns an outage of Baret into the attack.
- **No delay on removal.** Rejected: a stolen owner key would remove the guard and then drain the account.
- **Start with a TEE.** Rejected for now: more to run and to explain than the first version needs. The key's home can change without changing any contract, since contracts know only public keys.
- **An on-chain oracle that posts verdicts.** Rejected: a transaction per check is slow and costly, and publishes what customers are about to do.
- **AWS KMS from the start** (this ADR's first draft: about $2 a month per environment plus signatures, and an AWS account). Put off by the owner on 2026-12-29; see point 3.

## Owner's decision (2026-12-29)
The design is accepted, with the default 24-hour delay before a guard is removed. The keys live in Render for now.
