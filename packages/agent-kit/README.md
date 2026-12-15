# @baret/agent-kit

A guarded wallet for AI agents: every call and every x402 payment goes through Baret's `/v1/analyze` before it is signed, and a call Baret does not clear is never signed, not retried, not sent anyway. Ported from Metropolis `@baret/agent-kit` 0.1.x (Monad-only) onto the multichain contract (T2.8). Signs on EVM chains today; other families follow with their `chain-<family>/wallet` (Stellar: T3.5 step 3). Not published to npm yet (T2.6).

## In code

```ts
import { AgentWallet, GuardBlockedError } from "@baret/agent-kit";
import { evmWallet, localSigner } from "@baret/chain-evm/wallet";

const agent = new AgentWallet({
  wallet: evmWallet({
    chain: "eip155:10143", // Monad testnet
    signer: localSigner(process.env.BARET_AGENT_PRIVATE_KEY as `0x${string}`),
    rpcUrl: "https://testnet-rpc.monad.xyz",
  }),
  baretUrl: "https://baret-api-staging.onrender.com",
  rules: { policyTemplate: "balanced" },
});

try {
  const { hash } = await agent.guardedSubmit({ to: "0x…", value: 10n ** 16n });
} catch (err) {
  if (err instanceof GuardBlockedError) console.log(err.verdict.findings.map((f) => f.code));
  else throw err;
}
```

- `evaluate(call)` only asks. `guardedSign(call)` checks and signs; `guardedSubmit(call)` also sends.
- Signed only on Safe, or on Caution with `allowCaution: true` (a Caution is a finding for a person to read). Blocked → `GuardBlockedError`; no answer or an answer off the contract → `GuardUnreachableError`; an answer for another chain or past its `expiresAt` → `VerdictRefusedError`. In every case nothing is signed.
- `reviewer`: an optional second check that can only veto (`ReviewerVetoError`); it is asked only about calls Baret cleared.
- `payX402(url, { wallet, baretUrl, maxAmount?, history? })`: requests the URL; on 402, picks the "exact" entry for the wallet's chain (CAIP-2, or the x402 v1 name), builds the EIP-3009 `TransferWithAuthorization`, asks Baret about that message together with the 402's terms, and only then signs and retries with the `X-PAYMENT` header (x402 v1 wire). `spend` in the result goes into the next call's `history` for the hourly and daily caps.
- `paymentGuardPay({ vault, merchant, amount, reference })` in `@baret/chain-evm/wallet` is the call that pays through a `PaymentGuard` vault (the on-chain limit).

## From a terminal

```sh
# .env in the directory you run from (git-ignore it), or the environment
BARET_AGENT_PRIVATE_KEY=0x…
```

`pnpm --filter @baret/agent-kit baret --help` lists everything:

- `baret address`, `baret policy list`
- `baret analyze --to 0x.. [--data 0x..] [--value <base units>]`: Baret's answer; nothing signed
- `baret submit` (same flags): check, then sign and send when cleared
- `baret pay --vault 0x.. --merchant 0x.. --amount <base units> --ref <text>`
- `baret x402 <url> [--max <base units>]`

Settings: `BARET_CHAIN` (CAIP-2, default `eip155:10143`, Monad testnet), `BARET_API_URL` (default staging), `BARET_API_KEY`, `BARET_POLICY_TEMPLATE`, `BARET_ALLOW_CAUTION=1`, `BARET_RPC_URL` (default the chain's public RPC), `BARET_AGENT_PRIVATE_KEY`. Exit codes: `0` cleared (and done), `1` not cleared and nothing signed, `2` any other error.

Checked live against staging on Monad testnet (2026-12-16) with a fresh, unfunded key: a plain call is blocked (`POST_BALANCE_TOO_LOW`, `LOSS_PERCENT_UNAVAILABLE`: the key holds nothing), and `submit` to the demo drainer is refused with `KNOWN_MALICIOUS_ADDRESS`, exit `1`, nothing signed. `payX402` is checked in tests only: no live x402 seller runs on the new API yet (T2.13).

## Not ported yet

The Qwen reviewer and its transcript (`--transcript`, `--trace`), the Dynamic server-wallet signer, `baret wallet create`, x402 v2 headers and Permit2 signing: `TASKS.md` T2.8 follow-ups.
