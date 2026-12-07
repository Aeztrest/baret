# 0022 — An x402 payment that differs from its 402 blocks; an authorization is tried before it is signed

Status: Accepted
Date: 2026-12-07
Deciders: Ezgin (owner)

## Context
The Base benchmark (TP.23, 2026-12-05) sent ten real cases through the API on Base mainnet, eight of them x402 payments signed as EIP-3009 `TransferWithAuthorization`. Three answers were wrong (TP.24):

1. A payment to someone other than the 402's `payTo`, and one for 100 times the asked amount, got `caution` under Balanced. `X402_DESTINATION_MISMATCH`, `X402_ASSET_MISMATCH`, `X402_AMOUNT_MISMATCH` and `X402_NETWORK_MISMATCH` were warnings, which block only when `allowWarnings` is off (Strict). An agent pays without a person reading the caution, so for an agent a caution is a pass.
2. An authorization whose `payTo` Circle has blacklisted was `safe`. A signed authorization is not a transaction, so nothing simulated it: a payment that can never settle (a blacklisted payer or payee, a paused token, too little balance, an expired or used authorization) looked clean.

## Decision
1. **A new policy field, `core.x402.blockMismatch`**, governs the four mismatch codes (a toggle, no longer a warning). On in Strict and Balanced, off in Permissive (the difference is then shown, not blocked). A policy saved without the field, and every policy migrated from v1, gets `true` (fail-closed).
2. **Every EIP-3009 authorization is tried before it is signed** (`packages/chain-evm/src/engine/simulation/settlement.ts`): the validity window against the request's time, the nonce against the token's `authorizationState`, and the same transfer sent by the payer with `eth_call`, which meets the token's own checks. A failure is `AUTHORIZATION_WOULD_FAIL` with the reason (`reverts` with the token's revert reason, `nonce-used`, `expired`, `not-yet-valid`), under the same rule as `SIMULATION_FAILED` (`core.requireSuccessfulSimulation`). An unreachable node fails the request, like every other read.

## Consequences
- Base benchmark: 10/10 on mainnet after the change (before: 7/10).
- The same mismatch codes from the NEAR adapter follow the new field too: the rule belongs to the code, not to the family.
- The transfer is tried from the payer, not through `transferWithAuthorization` itself (that needs the signature, which does not exist yet). The token's checks on the payer, the payee, the pause switch and the balance are the same for both; a check that exists only in the authorization path (a wrong domain separator) is not caught.
- Each authorization costs two `eth_call`s more.

## Alternatives considered
- **Always block a mismatch (fail-closed with no field).** Rejected: an owner who wants a person to decide can keep the difference visible with Permissive.
- **Keep the warnings and tell integrators to use Strict.** Rejected: Balanced is the default an agent gets, and the benchmark shows it passing payments to the wrong recipient.
- **Simulate only when a payment context is sent.** Rejected: any EIP-3009 authorization moves money, with or without a 402.
