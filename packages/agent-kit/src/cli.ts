#!/usr/bin/env -S npx tsx
/**
 * baret: the agent wallet from a terminal. Ported from Metropolis `@baret/agent-kit` cli.ts
 * (Monad-only) onto the multichain contract; the chain is `BARET_CHAIN` (CAIP-2).
 * Settings come from the environment (and a .env in the current directory), never from
 * flags, so a key never lands in shell history.
 */
import { parseArgs } from "node:util";
import { getChain } from "@baret/chains";
import {
  caip19Schema,
  GuardUnreachableError,
  POLICY_TEMPLATE_NAMES,
  type PolicyTemplateName,
  type Verdict,
} from "@baret/guard";
import { onlyThisApproval } from "./approval.js";
import { DEFAULT_CATALOGUE, type FoundListing, findListing, searchCatalogue } from "./catalogue.js";
import { FAMILIES, UsageError, wholeNumber } from "./families.js";
import { defaultLedgerPath, type LedgerRecord, SpendLedger } from "./ledger.js";
import {
  AgentWallet,
  GuardBlockedError,
  ReviewerVetoError,
  VerdictRefusedError,
} from "./wallet.js";
import { payX402, X402ApprovalError, X402Error, X402ListingError } from "./x402.js";

const EXIT = { cleared: 0, refused: 1, error: 2 } as const;
const DEFAULT_API = "https://api.usebaret.com";
const DEFAULT_CHAIN = "eip155:10143";

export const HELP = `baret: an agent wallet that signs only what Baret clears.

Commands:
  baret address                                   the account the wallet protects
  baret analyze <call>                            Baret's answer on a call; nothing signed
  baret submit  <call>                            check, then sign and send when cleared
  baret pay <payment>                             pay through the agent's spend limit
  baret x402 <url> [--max <base units>] [--payment-id <id>]
                 [--asset <CAIP-19>]... [--allow-upfront]
                 [--found <words>] [--wait-approval] [--approval <id>]
                                                  pay an HTTP 402 (x402 v1 or v2) when
                                                  Baret clears it; to retry a payment,
                                                  give the paymentId it printed; above
                                                  your approval threshold, --wait-approval
                                                  asks you (the owner) and waits, and
                                                  --approval pays one you approved later;
                                                  --asset: the assets it may pay in, most
                                                  preferred first (default: those of the
                                                  policy bound to the API key);
                                                  --allow-upfront: also
                                                  sellers that settle before they serve;
                                                  --found: the service was found in the
                                                  catalogue with these words; refuse it if
                                                  its payee or price is not the listed one,
                                                  or far above the other results
  baret receipts                                  what came back for past x402 payments:
                                                  settlement and the seller's receipt
  baret approve-permit2 --token <addr> --amount <base units>
                                                  EVM: let Permit2 move at most this much
                                                  of the token, once, for x402 upto; signed
                                                  only if Baret sees exactly that approval
  baret policy list                               the policy templates

  <call>     EVM:     --to <addr> [--data 0x..] [--value <base units>]
             Stellar: --xdr <unsigned transaction, base64; source: the agent's key>
  <payment>  EVM:     --vault <addr> --merchant <addr> --amount <base units> --ref <text>
             Stellar: --merchant <G…|C…> --amount <base units> [--token <C…>, default USDC]
                      out of BARET_STELLAR_WALLET

Settings (environment or .env):
  BARET_CHAIN            CAIP-2 chain id (default ${DEFAULT_CHAIN}, Monad testnet)
  BARET_API_URL          Baret's API (default ${DEFAULT_API}, staging)
  BARET_API_KEY          your API key
  BARET_PUBLIC_KEYS      Baret's public keys (hex, comma-separated): clear only on a verdict
                         one of them signed
  BARET_POLICY_TEMPLATE  strict, balanced (default) or permissive
  BARET_ALLOW_CAUTION    1 to sign on Caution (off: a Caution is for a person to read)
  BARET_RPC_URL          RPC for preparing and sending (default: the chain's public RPC)
  BARET_AGENT_PRIVATE_KEY  the agent's key (EVM: 0x + 64 hex; Stellar: an S… secret)
  BARET_STELLAR_WALLET   Stellar: the smart wallet (C…) the key is a limited signer of
  BARET_SPEND_LEDGER     the file x402 payments are counted in for the hourly and daily
                         caps (default ~/.baret/spend.json)
  BARET_X402_CATALOGUE   the catalogue --found searches; it sees the words
                         (default ${DEFAULT_CATALOGUE})

Exit codes: 0 cleared (and, for submit, pay and x402, done); 1 not cleared, nothing
signed; 2 any other error.`;

function loadDotEnv() {
  try {
    process.loadEnvFile();
  } catch {}
}

function out(value: unknown) {
  console.log(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}

function template(env: NodeJS.ProcessEnv): PolicyTemplateName {
  const t = env.BARET_POLICY_TEMPLATE ?? "balanced";
  if (!(POLICY_TEMPLATE_NAMES as readonly string[]).includes(t)) {
    throw new UsageError(
      `BARET_POLICY_TEMPLATE must be one of ${POLICY_TEMPLATE_NAMES.join(", ")}`,
    );
  }
  return t as PolicyTemplateName;
}

function setup(env: NodeJS.ProcessEnv) {
  const chainId = env.BARET_CHAIN ?? DEFAULT_CHAIN;
  const chain = getChain(chainId);
  if (!chain) throw new UsageError(`BARET_CHAIN ${chainId} is not a chain Baret serves`);
  const family = FAMILIES[chain.family];
  if (!family) throw new UsageError(`the agent wallet does not sign on ${chain.family} chains yet`);
  const wallet = family.wallet(chain, env);
  const check = {
    baretUrl: env.BARET_API_URL ?? DEFAULT_API,
    ...(env.BARET_API_KEY ? { baretApiKey: env.BARET_API_KEY } : {}),
    ...(env.BARET_PUBLIC_KEYS?.trim()
      ? { baretKeys: env.BARET_PUBLIC_KEYS.split(",").map((k) => k.trim()) }
      : {}),
    rules: { policyTemplate: template(env) },
    allowCaution: env.BARET_ALLOW_CAUTION === "1",
  };
  return { chain, family, wallet, check };
}

/** Runs one command; returns the exit code. */
export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      to: { type: "string" },
      data: { type: "string" },
      value: { type: "string" },
      vault: { type: "string" },
      merchant: { type: "string" },
      amount: { type: "string" },
      ref: { type: "string" },
      token: { type: "string" },
      xdr: { type: "string" },
      max: { type: "string" },
      "payment-id": { type: "string" },
      "wait-approval": { type: "boolean" },
      approval: { type: "string" },
      found: { type: "string" },
      asset: { type: "string", multiple: true },
      "allow-upfront": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, sub] = positionals;
  if (!command || values.help) {
    console.log(HELP);
    return command || values.help ? EXIT.cleared : EXIT.error;
  }
  try {
    if (command === "policy" && sub === "list") {
      out(POLICY_TEMPLATE_NAMES);
      return EXIT.cleared;
    }
    const { chain, family, wallet, check } = setup(env);
    const agent = new AgentWallet({ wallet, ...check });
    switch (command) {
      case "address":
        console.log(wallet.address);
        return EXIT.cleared;
      case "analyze": {
        const verdict = await agent.evaluate(await family.call(values));
        out(verdict);
        return cleared(verdict, check.allowCaution) ? EXIT.cleared : EXIT.refused;
      }
      case "submit":
      case "pay": {
        const call = await (command === "submit"
          ? family.call(values)
          : family.pay(values, wallet));
        const { hash, verdict } = await agent.guardedSubmit(call);
        out({ hash, decision: verdict.decision, findings: verdict.findings });
        return EXIT.cleared;
      }
      case "approve-permit2": {
        if (!family.permit2Approve) {
          throw new UsageError(`${wallet.chain}: x402 upto needs no Permit2 approval here`);
        }
        const approval = family.permit2Approve(values, chain);
        // An approval is a Caution; this one is signed only if Baret saw exactly it.
        const approver = new AgentWallet({
          wallet,
          ...check,
          allowCaution: true,
          reviewer: onlyThisApproval(approval),
        });
        const { hash, verdict } = await approver.guardedSubmit(approval.call);
        out({ hash, decision: verdict.decision, allowances: verdict.allowances });
        return EXIT.cleared;
      }
      case "receipts":
        out(await new SpendLedger(defaultLedgerPath(env)).proofs(wallet.account));
        return EXIT.cleared;
      case "x402": {
        if (!sub) throw new UsageError("baret x402 <url>");
        for (const a of values.asset ?? []) {
          if (!caip19Schema.safeParse(a).success || !a.startsWith(`${chain.id}/`)) {
            throw new UsageError(`--asset must be a CAIP-19 id on ${chain.id}`);
          }
        }
        let found: FoundListing | null = null;
        if (values.found !== undefined) {
          const results = await searchCatalogue(values.found, {
            ...(env.BARET_X402_CATALOGUE ? { catalogue: env.BARET_X402_CATALOGUE } : {}),
          }).catch((err: unknown) => {
            throw new X402Error(`the catalogue could not be read: ${String(err)}`);
          });
          found = findListing(sub, results);
          if (!found) {
            throw new X402ListingError("not-listed", `${sub} is not in the catalogue's results`);
          }
        }
        const ledger = new SpendLedger(defaultLedgerPath(env));
        const now = Math.floor(Date.now() / 1000);
        const history = await ledger.history(wallet.account, now);
        let counted: LedgerRecord | null = null;
        const result = await payX402(sub, {
          wallet,
          ...check,
          history,
          now: () => now,
          beforeSend: async (spend, paymentId) => {
            const record = { ...spend, paymentId };
            // A retry of a payment already counted adds nothing, and is not taken back.
            if (await ledger.add(wallet.account, record)) counted = record;
          },
          previousPayees: (network, origin) => ledger.payees(wallet.account, network, origin),
          ...(values["payment-id"] ? { paymentId: values["payment-id"] } : {}),
          ...(values.approval ? { approval: values.approval } : {}),
          // Without --asset: what the owner's policy allows, when one is bound to the key.
          ...(values.asset
            ? { assets: values.asset }
            : check.baretApiKey
              ? { assets: "policy" as const }
              : {}),
          ...(found ? { found } : {}),
          ...(values["allow-upfront"] ? { allowUpfront: true } : {}),
          ...(values["wait-approval"]
            ? {
                waitApproval: {
                  // stderr: stdout stays the one JSON answer.
                  onRequested: (a) =>
                    console.error(
                      `waiting for the owner to approve ${a.id} (until ${a.expiresAt})`,
                    ),
                },
              }
            : {}),
          ...(values.max !== undefined ? { maxAmount: wholeNumber(values.max, "max") } : {}),
        });
        // Set inside beforeSend, which TypeScript does not follow.
        const before = counted as LedgerRecord | null;
        if (before && !result.spend) await ledger.remove(wallet.account, before);
        if (before && result.spend && result.spend.amount !== before.amount) {
          // upto: the ceiling was counted; the charge replaces it.
          await ledger.remove(wallet.account, before);
          await ledger.add(wallet.account, { ...before, amount: result.spend.amount });
        }
        if (result.spend && result.requirements) {
          const { network, payTo } = result.requirements;
          await ledger.addPayee(wallet.account, network, new URL(sub).origin, payTo);
          await ledger.addProof(wallet.account, {
            paymentId: result.paymentId ?? "",
            url: sub,
            network,
            payTo,
            ...result.spend,
            transaction: result.receipt?.transaction ?? null,
            settlement: result.settlement?.status ?? null,
            overclaimed: result.overclaimed,
            signedReceipt: result.signedReceiptRaw
              ? { check: result.signedReceipt?.status ?? "none", raw: result.signedReceiptRaw }
              : null,
          });
        }
        out({
          status: result.response.status,
          paid: result.spend,
          paymentId: result.paymentId,
          receipt: result.receipt,
          signedOffer: result.signedOffer,
          signedReceipt: result.signedReceipt,
          settlement: result.settlement,
          overclaimed: result.overclaimed,
          listing: result.listing,
          decision: result.verdict?.decision ?? null,
        });
        return result.response.ok ? EXIT.cleared : EXIT.error;
      }
      default:
        throw new UsageError(`unknown command: ${command}`);
    }
  } catch (err) {
    if (err instanceof GuardBlockedError) {
      out({ refused: "baret", decision: err.verdict.decision, findings: err.verdict.findings });
      return EXIT.refused;
    }
    if (err instanceof VerdictRefusedError || err instanceof ReviewerVetoError) {
      console.error(err.message);
      return EXIT.refused;
    }
    if (err instanceof X402ApprovalError) {
      out({ refused: "owner", outcome: err.outcome, approval: err.approvalId });
      return EXIT.refused;
    }
    if (err instanceof X402ListingError) {
      out({ refused: "listing", problem: err.problem, reason: err.message });
      return EXIT.refused;
    }
    if (err instanceof X402Error || err instanceof UsageError) {
      console.error(err.message);
      return EXIT.error;
    }
    if (err instanceof GuardUnreachableError) {
      // Fail-closed: no answer is not a yes.
      console.error(`${err.message}; nothing was signed`);
      return EXIT.error;
    }
    throw err;
  }
}

function cleared(verdict: Verdict, allowCaution: boolean): boolean {
  return verdict.decision === "safe" || (verdict.decision === "caution" && allowCaution);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadDotEnv();
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(EXIT.error);
    },
  );
}
