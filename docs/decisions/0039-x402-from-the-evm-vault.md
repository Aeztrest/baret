# 0039 — x402 payments out of the EVM vault, within its limits

Status: Accepted (2026-12-30)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context
Baret's second line of defence is a limit on chain that holds even when the agent's key is stolen. On EVM that is `PaymentGuard`: the owner funds a vault and sets caps per merchant, and the agent's key can only call `pay()`.

x402 does not go through it. The usual x402 payment on EVM (`exact` with EIP-3009) is not a transaction by the payer: the payer signs a `TransferWithAuthorization` message, and the seller's facilitator sends it to the token. `@baret/agent-kit` signs that message with the agent's own key, so the money comes from the agent's own address. The caps on it are Baret's policy and ledger, off chain. An agent that skips Baret can spend all that its address holds. On Stellar this gap does not exist: the policy signer is asked during the payment itself.

What was checked on 2026-12-30:
- **The tokens accept a contract's signature.** USDC on Arbitrum One and Arbitrum Sepolia, and USDG on Robinhood Chain, ask the payer's ERC-1271 `isValidSignature` when the payer is a contract. Tried with `eth_call`, a transfer of 0 and a stand-in contract placed at the payer's address: accepted when the contract says yes, refused when it says no.
- **The reference facilitator accepts it too.** Its source (`x402-foundation/x402`, `verifySignature.ts`) asks `isValidSignature` for any payer with code, and does not fall back to ECDSA. Hosted facilitators were not tried.
- **`isValidSignature` cannot write.** It is a read, so it cannot count a payment against a rolling cap. The counting has to happen before it.

## Decision
1. **A new contract, `X402Vault`, with its own factory.** It keeps `PaymentGuard`'s model: one owner, one token, one agent key, caps per merchant (per payment, hour, day), pause, revoke, `pay()`. `PaymentGuard` stays as it is, because its source matches the code deployed on Monad testnet.
2. **An x402 payment takes two steps.**
   - The agent calls `authorize(payee, amount, validAfter, validBefore, nonce, commitment)`. The vault checks the caps as `pay()` does, counts the amount at once, and stores the hash of exactly that EIP-3009 message for its token.
   - The agent sends the seller the ordinary x402 payload with the vault as `from`. The facilitator settles it as usual, and the token asks the vault, which says yes only to a stored message.
3. **`isValidSignature` says yes only when all of these hold:** the hash is a stored authorization that was not cancelled; the agent who made it is still the vault's agent; the payee is active and not paused; and the signature opens the `commitment`. So a permit, a Permit2 transfer, a login message or any other signature in the vault's name is always refused.
4. **The signature is a one-time secret.** `commitment` is the hash of 32 random bytes, which only the x402 payload reveals. Without it, anyone who reads the `authorize` transaction could settle the payment before the seller does: the payee would be paid, but the seller could fail to match the payment and not deliver. The secret protects delivery, not money: payee and amount are fixed either way.
5. **An authorization lives at most 10 minutes** (`X402_MAX_VALIDITY_SECONDS` in the agent kit is already 600). Caps count when a payment is authorized, not when it settles, so the money that leaves in any hour or day can exceed that cap by at most what was authorized in the 10 minutes before it.
6. **Unused authorizations give their cap back.** `cancel(nonce)` removes one and takes its amount out of the windows, if the token says the nonce is unused. The owner may call it at any time; anyone may after it has expired. A nonce is never accepted twice.
7. **The owner's stop is immediate.** Pausing or revoking a merchant, or removing the agent, also stops authorizations that are not settled yet. No delay and nothing of Baret's is needed.
8. **Baret checks the `authorize` call**, since that is what the agent signs. The EVM adapter reads it as an x402 payment from the vault to `payee`, compares it with the 402 like any other, and tries the settlement in simulation. A vault that Baret's own factory did not make is an unknown contract, and the payment is not read as covered by a limit.
9. **Same contract on every EVM chain.** What differs is data: the token, and whether it passes the ERC-1271 test above. A token that does not is refused for x402 on that chain. Testnet first; no mainnet before an audit (T6.1).

## Consequences
- With an agent funded only for gas, a stolen agent key can pay only the owner's merchants, only within their caps. It cannot send the vault's money to a new address.
- It costs one transaction more per payment, and the agent needs gas. That suits cheap chains, and is poor for very small payments on Ethereum. To be measured.
- The payment waits until `authorize` is in a block the facilitator's node can see.
- The caps do not know whether the seller delivered. As with any x402 payment, what was settled is gone.
- `authorize` shows payee and amount on chain shortly before the payment. The settlement shows them anyway.
- The vault still holds the money, so it is custody by a contract the owner controls. T5.3 (a module on the owner's own smart account) stays open; the authorize-then-confirm pattern can move there.
- The token's owner can upgrade it (USDC and USDG are both proxies). If it stopped asking ERC-1271, x402 payments would fail; `pay()` and withdrawal would still work.
- Tasks: T5.4 to T5.7 in `TASKS.md`.

## Alternatives considered
- **Pay the agent just in time, then let it sign.** Works with today's vault. Rejected: the vault then limits only the amount, not the payee, and a stolen key takes every top-up.
- **Count in `isValidSignature`.** Not possible: the token calls it as a read.
- **x402's `transaction-proof` method**, where the payer sends the transfer itself and proves it afterwards. `pay()` already sends such a transfer. But the method was added to the specification on 2026-12-16, no implementation is in the x402 repository yet, the seller must offer it, and a contract payer still has to answer ERC-1271 for the proof. To revisit when sellers offer it.
- **ERC-7710 delegations.** x402 supports them and they need no transaction per payment. They need a smart account with that framework and sellers that accept the method. This is TB.3h, and complements the vault.
- **ERC-7579 session keys.** Non-custodial, but a session's signature check is also a read, so a rolling cap on x402 needs the same extra step. Left to T5.3.
- **Change `PaymentGuard` itself.** Rejected: its source would no longer match what is deployed.
- **Require Baret's attestation inside `authorize`** (ADR-0027). It would make the check as binding as the limit. Left out of the first version, because payments would stop whenever Baret is down; it can be added as the owner's choice.
