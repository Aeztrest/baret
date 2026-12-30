<p align="center">
  <img src="https://raw.githubusercontent.com/Aeztrest/baret/main/docs/assets/readme-hero.png" width="820" alt="Baret. Can you trust your agent with your money? The shop asked for one cent. Your agent is about to sign one cent to a thief. Baret says Blocked.">
</p>

# @baret/guard

**Check a payment before your AI agent or wallet signs it.**

Send Baret what is about to be signed: a transaction, a message or an x402 payment. It tells you who gets the money, what else would change, and answers `safe`, `caution` or `blocked` with the reasons. Your code decides what to do next. This package never signs, sends or holds anything.

[Website](https://usebaret.com) · [Docs](https://usebaret.com/docs) · [Free key](https://usebaret.com/account) · [Code](https://github.com/Aeztrest/baret)

## Install

```
npm install @baret/guard
```

## Your first check

Here we try to send 0.05 ETH to an address from the Ronin bridge theft.

```ts
import { TransactionGuard } from "@baret/guard";

const guard = new TransactionGuard({
  baseUrl: "https://api.usebaret.com",
  apiKey: process.env.BARET_API_KEY, // free: https://usebaret.com/account
});

const verdict = await guard.evaluate({
  chain: "eip155:1", // Ethereum
  request: {
    kind: "call",
    tx: {
      from: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      to: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96",
      value: "50000000000000000", // 0.05 ETH, in wei
      data: "0x",
    },
  },
  policyTemplate: "balanced", // or "strict", "permissive", or your own `policy`
});

verdict.decision; // "blocked"
verdict.findings.map((f) => f.code); // ["KNOWN_MALICIOUS_ADDRESS"]
```

What to do with the answer:

| Answer | What it means | Your agent |
|---|---|---|
| `safe` | No check found a problem | signs |
| `caution` | Something is worth a look | asks a person |
| `blocked` | It breaks a rule or looks like theft | does not sign |

It works on Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Smart Chain, Avalanche, HyperEVM, Monad, Stellar and NEAR. The list your server reads is at [`/v1/chains`](https://api.usebaret.com/v1/chains).

Good to know: the API is on staging and has not had an outside audit. `safe` means no check found a problem, not that nothing can go wrong.

## When something goes wrong

No clear answer means no. `evaluate` throws, and your agent does not sign.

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
