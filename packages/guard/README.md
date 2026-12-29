# @baret/guard

A pre-sign check for any chain Baret serves. Send Baret the transaction (or the signed message, or the x402 payment) before you sign it; it answers `safe`, `caution` or `blocked` with the reasons and the balance changes. Your code decides what to do with the answer. It never signs or sends anything.

```
npm install @baret/guard
```

Built JavaScript with type declarations, plain Node or any bundler. No chain library inside; the only dependencies are `@baret/core` (the shared contract) and `zod`.

## The smallest working call

```ts
import { TransactionGuard } from "@baret/guard";

const guard = new TransactionGuard({ baseUrl: "https://<your Baret API>" });

const verdict = await guard.evaluate({
  chain: "eip155:10143", // Monad testnet (CAIP-2)
  request: {
    kind: "call",
    tx: {
      from: "0x306707be3CD50B1Cca5E27F838AfcfC4fD84C353",
      to: "0xac9517a70c88480c9fA7E9a280DA485F7f552C29",
      value: "100000000000000000", // 0.1 MON, in wei
      data: "0x",
    },
  },
  policyTemplate: "balanced", // or "strict" / "permissive", or a full `policy`
});

verdict.decision; // "blocked"
verdict.findings.map((f) => f.code); // ["KNOWN_MALICIOUS_ADDRESS"]
```

Checked on 2026-11-07 with the packed tarballs installed in an empty project, against `apps/api` on Monad testnet (locally, then the staging API `https://baret-api-staging.onrender.com`): the address above (where the NovaSwap drainer sends what it takes, listed in Baret's on-chain registry) comes back `blocked` with `KNOWN_MALICIOUS_ADDRESS`; the same transfer to a plain wallet comes back `safe` with no findings, high confidence.

## Fail-closed

| Situation | What `evaluate` does |
|---|---|
| The request is off the schema | throws a `ZodError` before sending |
| No answer, a timeout, a non-2xx status | throws `GuardUnreachableError` (`status`, and `body` with the server's `{ error: { code, message } }`) |
| A 200 that breaks the contract (including a decision that contradicts its findings) | throws `GuardUnreachableError` |

Treat every throw as **Blocked** ("Can't reach Baret").

## Signed verdicts

If the answer reaches you through something you do not fully trust (a gateway, a proxy, another agent), pin Baret's public key:

```ts
const guard = new TransactionGuard({ baseUrl, attestationKeys: ["<Baret's public key, hex>"] });
```

`evaluate` then asks Baret to sign, and throws `VerdictNotSignedError` (a `GuardUnreachableError`, so treat it as Blocked) unless a key you listed signed this verdict for exactly the request you sent. `problem` says why. A `blocked` verdict is never signed and is returned as it is.

- Baret's public keys: staging (`https://baret-api-staging.onrender.com`, `https://api.usebaret.com`), since 2026-12-29: `0342ec57af7cee41607e086582ebdffe2aff54770672e785ca2d7e600ac0a66e`. Production (`https://baret-api-production.onrender.com`), since 2026-12-30: `dd1e7382eab360e4f2b284ceb84293bbeb9ce1158970afc9a9610cc8c6ae975b`; no customer address points to it yet.
- Take the key from here, not from the same `baseUrl`: whoever can change a verdict can change the key list there too. List two during a key rotation.
- If your API key has a policy bound to it, compare `verdict.attestation.policy` with `policyHash(yourPolicy)` to see that yours was applied.
- A signature says that Baret gave this verdict. It does not make the verdict more certain, and it stops nobody who skips the check.

## Owner approvals (managed key)

When the owner's policy holds an x402 payment for their approval (`X402_APPROVAL_REQUIRED`):

- `requestApproval(payment)` asks the owner (Baret sends them a one-time link; you never see it) and returns `{ id, status, expiresAt, terms }`.
- `approval(id)` says where it stands: `pending`, `approved`, `rejected`, `expired` or `used`.
- Once approved, send the same payment to `evaluate` with `payment.approval: id`: it clears exactly those terms, once.

Both throw `GuardUnreachableError` like `evaluate` (503 `approval_unavailable` while no channel reaches the owner).

## Helpers

- `isSafe(verdict)` — no findings: sign without asking.
- `isSignable(verdict)` — not blocked: a person may sign after reading the findings.
- `verdictRefusal(verdict, { chain, now? })` — `"expired"` or `"wrong_chain"` when the verdict must not be signed on; call it right before signing.

Everything in `@baret/core` is re-exported: the request and verdict types and schemas, `GuardPolicy` v2, `createPolicy`, `migratePolicyV1`, chain identifiers.

## From 0.1.x (Monad only)

0.2.0 is the multichain line and breaks 0.1.x: `network: "testnet"` → `chain: "eip155:10143"`; `transaction` / `typedData` → `request: { kind: "call" | "raw" | "typed-data", … }`; `userWallet` → `account` (CAIP-10); policy v1 → v2 (`migratePolicyV1` converts saved ones); finding codes are unified (`ERC20_APPROVAL_UNLIMITED` → `APPROVAL_UNLIMITED`, map in `V1_FINDING_CODE_MAP`); `expiresAt` is Unix seconds.

License: MIT.
