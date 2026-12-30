# @baret/agent-kit

A guarded wallet for AI agents: every call and every x402 payment goes through Baret's `/v1/analyze` before it is signed, and a call Baret does not clear is never signed, not retried, not sent anyway. Ported from Metropolis `@baret/agent-kit` 0.1.x (Monad-only) onto the multichain contract (T2.8). Signs on EVM and Stellar chains (Stellar: T3.5); other families follow with their `chain-<family>/wallet`. Not published to npm yet (T2.6).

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
  baretUrl: "https://api.usebaret.com",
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
- `payX402(url, { wallet, baretUrl, maxAmount?, history? })`: requests the URL; on 402, picks the "exact" entry for the wallet's chain, builds the payment (EVM: an EIP-3009 `TransferWithAuthorization`; Stellar: a token transfer out of the smart wallet), asks Baret about it together with the 402's terms, and only then signs and retries. It speaks the server's version: x402 v1 (`accepts` in the body, `X-PAYMENT`) or v2 (`PAYMENT-REQUIRED` header, `PAYMENT-SIGNATURE`). `spend` in the result goes into the next call's `history` for the hourly and daily caps; without `history` Baret is told it has none and blocks on caps it cannot count. `spend` counts every payment sent unless the seller refused it, and `receipt` is the seller's settlement answer. A 402 for another site's resource, or one reached by a redirect to another site, is refused; the payment is never sent on to another site by a redirect; and an authorization is valid for ten minutes at most. Each payment carries a `paymentId` (x402 `payment-identifier`, sent when the seller offers it): pass it back as `paymentId` to retry the same payment without paying twice; the CLI prints it and takes `--payment-id`. A seller that signs its offers (x402 `offer-receipt`) is held to them: an offer that is forged, expired, for other terms or signed by a key the site does not list is refused before signing; the result's `signedOffer` and `signedReceipt` say what was checked. Of the entries a 402 offers, the wallet pays the cheapest in the asset you prefer (`assets`, else the seller's first), `exact` before `upto`, and skips sellers that settle before serving unless `allowUpfront`. With `maxAmount` set, an EVM wallet may also pay `upto` (a ceiling the seller charges up to, through Permit2; the wallet must have approved Permit2 for the token: `baret approve-permit2 --token <addr> --amount <base units>` does it, signed only if Baret sees exactly that bounded approval); what the seller charged is what counts. When the seller's receipt names a transaction, it is read on chain (waiting up to 5 s for it to be mined) and `settlement` says whether it really moved the amount to the payee; a receipt that claims more than you signed is reported as `overclaimed`. Give `previousPayees` (the CLI does, from its ledger) and Baret warns when a site you paid before names a different account (`X402_PAYEE_CHANGED`). For a service found in an x402 catalogue, give `found: findListing(url, await searchCatalogue(words))` (CLI: `--found <words>`): a 402 with another payee or a higher price than listed, or a price over ten times the other sellers' median, throws `X402ListingError` before anything is signed. When the owner's policy holds a payment for their approval (`approveAbove`, `X402_APPROVAL_REQUIRED`; managed key), `waitApproval` asks the owner and waits, then pays from a fresh 402 with the approval; rejected, expired, timed out or not reachable throws `X402ApprovalError` and nothing is signed. `approval: <id>` pays with one granted earlier.
- `paymentGuardPay({ vault, merchant, amount, reference })` in `@baret/chain-evm/wallet` is the call that pays through a `PaymentGuard` vault (the on-chain limit).

### On Stellar

```ts
import { agentKey, stellarWallet } from "@baret/chain-stellar/wallet";

const wallet = stellarWallet({
  chain: "stellar:testnet",
  key: agentKey(process.env.BARET_AGENT_PRIVATE_KEY as string), // an S… seed
  rpcUrl: "https://soroban-testnet.stellar.org",
  smartWallet: "C…", // the passkey wallet the key is a limited signer of
});
const agent = new AgentWallet({ wallet, baretUrl: "https://api.usebaret.com" });
const call = await wallet.transfer({ token: "C…", to: "G…", amount: 1_000_000n });
await agent.guardedSubmit(call);
```

A call is an unsigned transaction whose source is the agent's key (`{ xdr }`); the agent pays its own fee. With `smartWallet`, payments and x402 go out of the wallet under its `MerchantSpendPolicy`, and the wallet is the account Baret protects; x402 on Stellar needs one (`docs/chains/stellar.md` §3).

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
- `baret x402 <url> [--max <base units>] [--payment-id <id>] [--asset <CAIP-19>]... [--allow-upfront] [--found <words>] [--wait-approval] [--approval <id>]`
- `baret receipts`: what came back for past x402 payments (settlement, the seller's signed receipt)
- On Stellar: a call is `--xdr <unsigned transaction>`, and `baret pay --merchant G.. --amount <base units> [--token C..]` pays out of `BARET_STELLAR_WALLET` (default token: the network's USDC)

Settings: `BARET_CHAIN` (CAIP-2, default `eip155:10143`, Monad testnet), `BARET_API_URL` (default `https://api.usebaret.com`, which needs a key), `BARET_API_KEY`, `BARET_PUBLIC_KEYS` (Baret's public keys: clear only on a verdict one of them signed), `BARET_POLICY_TEMPLATE`, `BARET_ALLOW_CAUTION=1`, `BARET_RPC_URL` (default the chain's public RPC), `BARET_AGENT_PRIVATE_KEY` (EVM: 0x + 64 hex; Stellar: an `S…` seed), `BARET_STELLAR_WALLET` (Stellar: the smart wallet), `BARET_SPEND_LEDGER` (where `baret x402` counts payments for the caps; default `~/.baret/spend.json`). Exit codes: `0` cleared (and done), `1` not cleared and nothing signed, `2` any other error.

Checked live against staging on Monad testnet (2026-12-16) with a fresh, unfunded key: a plain call is blocked (`POST_BALANCE_TOO_LOW`, `LOSS_PERCENT_UNAVAILABLE`: the key holds nothing), and `submit` to the demo drainer is refused with `KNOWN_MALICIOUS_ADDRESS`, exit `1`, nothing signed. `payX402` is checked in tests only: no live x402 seller runs on the new API yet (T2.13).

On Stellar mainnet (2026-12-16, public keys only, nothing signed) the wallet built x402 payments out of the demo smart wallet and a local API answered them: 0.1 USDC to its merchant `safe`, 0.6 `blocked` (`E_PER_TRANSFER_LIMIT`), 0.1 to an account never granted `blocked` (`E_RECEIVER_NOT_ALLOWED`).

## Not ported yet

The Qwen reviewer and its transcript (`--transcript`, `--trace`), the Dynamic server-wallet signer, `baret wallet create`: `TASKS.md` T2.8a.
