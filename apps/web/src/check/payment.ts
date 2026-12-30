import type { FindingCode } from "@baret/core";
import { z } from "zod";
import { ANALYZE_URL, assertAnswered, RateLimited } from "../site/api.js";
import { chainName, usdcOf } from "../site/chains.js";

/**
 * The landing's live check (TF.2): one x402 payment on Base, built from two answers, what the
 * site asked for and what the agent would sign, and sent to /v1/analyze as an agent would.
 * The accounts are the benchmark's (apps/api/benchmark/cases.json, `base-x402-*`): real
 * addresses with history, so the answer rests on real chain state. Nothing is signed.
 */
const CHAIN = "eip155:8453";
const USDC = usdcOf(CHAIN);
const PAYER = "0x3304E22DDaa22bCdC5fCa2269b418046aE7b566A";
const SELLER = "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549";
const OTHER_WALLET = "0xDFd5293D8e347dFe59E90eFd55b2956a1343963d";
const UNUSED = "0x0bAE7Be7C4B00000000000000000000000B4E7C4";
export const ASSET = "USDC";
export const NETWORK = chainName(CHAIN);
const DECIMALS = 6;

export interface Payment {
  /** Amounts are decimal USDC, as typed. */
  readonly asked: { readonly payTo: string; readonly amount: string };
  readonly signed: { readonly payTo: string; readonly amount: string };
}

export const SCENARIO_IDS = ["payee", "amount", "fresh", "match"] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

const honest = { payTo: SELLER, amount: "0.01" } as const;

export const SCENARIOS: Readonly<Record<ScenarioId, Payment>> = {
  payee: { asked: honest, signed: { payTo: OTHER_WALLET, amount: "0.01" } },
  amount: { asked: honest, signed: { payTo: SELLER, amount: "1" } },
  fresh: { asked: { payTo: UNUSED, amount: "0.01" }, signed: { payTo: UNUSED, amount: "0.01" } },
  match: { asked: honest, signed: honest },
};

const finding = z.object({
  code: z.string(),
  values: z.record(z.string(), z.string()).default({}),
  blocking: z.boolean(),
});
const answerSchema = z.object({
  decision: z.enum(["safe", "caution", "blocked"]),
  findings: z.array(finding),
  pinnedAt: z.object({ value: z.string() }).nullish(),
  meta: z.object({ requestId: z.string() }).nullish(),
});

export interface Answer {
  readonly decision: "safe" | "caution" | "blocked";
  readonly findings: readonly {
    readonly code: string;
    readonly values: Readonly<Record<string, string>>;
    readonly blocking: boolean;
  }[];
  readonly block: string | null;
  /** The live verdict's id, to ask for its explanation; a recorded answer has none. */
  readonly requestId?: string | null;
}

/** What the live API answered for each scenario on this day; shown until the visitor asks. */
export const RECORDED_ON = "2026-12-27";
const recorded = (
  decision: Answer["decision"],
  block: string,
  code?: FindingCode,
  values: Record<string, string> = {},
): Answer => ({
  decision,
  block,
  findings: code ? [{ code, values, blocking: decision === "blocked" }] : [],
});
export const RECORDED: Readonly<Record<ScenarioId, Answer>> = {
  payee: recorded("blocked", "75941295", "X402_DESTINATION_MISMATCH", {
    expected: SELLER,
    actual: OTHER_WALLET,
  }),
  amount: recorded("blocked", "75941295", "X402_AMOUNT_MISMATCH", {
    expected: "10000",
    actual: "1000000",
  }),
  fresh: recorded("caution", "75941295", "REPUTATION_FRESH_ACCOUNT", { address: UNUSED }),
  match: recorded("safe", "75941297"),
};

export const validAddress = (text: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(text);

/** Decimal USDC to base units; null when it is not an amount above zero. */
export function toUnits(text: string): string | null {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  const units = BigInt(`${m[1]}${(m[2] ?? "").padEnd(DECIMALS, "0")}`);
  return units > 0n ? units.toString() : null;
}

/** Base units back to decimal USDC, for the values the amount findings carry. */
export function fromUnits(units: string): string {
  if (!/^\d+$/.test(units)) return units;
  const padded = units.padStart(DECIMALS + 1, "0");
  const fraction = padded.slice(-DECIMALS).replace(/0+$/, "");
  return `${padded.slice(0, -DECIMALS)}${fraction ? `.${fraction}` : ""}`;
}

const field = (name: string, type: string) => ({ name, type });

/** The /v1/analyze body; null when an address or an amount is not one. */
export function analyzeBody({ asked, signed }: Payment): object | null {
  const askedUnits = toUnits(asked.amount);
  const signedUnits = toUnits(signed.amount);
  if (!askedUnits || !signedUnits || !validAddress(asked.payTo) || !validAddress(signed.payTo)) {
    return null;
  }
  return {
    chain: CHAIN,
    request: {
      kind: "typed-data",
      typedData: {
        signer: PAYER,
        domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: USDC.address },
        types: {
          EIP712Domain: [
            field("name", "string"),
            field("version", "string"),
            field("chainId", "uint256"),
            field("verifyingContract", "address"),
          ],
          TransferWithAuthorization: [
            field("from", "address"),
            field("to", "address"),
            field("value", "uint256"),
            field("validAfter", "uint256"),
            field("validBefore", "uint256"),
            field("nonce", "bytes32"),
          ],
        },
        primaryType: "TransferWithAuthorization",
        message: {
          from: PAYER,
          to: signed.payTo,
          value: signedUnits,
          validAfter: "0",
          validBefore: "1924992000",
          nonce: `0x${"7b".repeat(32)}`,
        },
      },
    },
    payment: {
      origin: "https://api.example-merchant.com",
      requirements: {
        scheme: "exact",
        network: CHAIN,
        payTo: asked.payTo,
        asset: USDC.asset,
        amount: askedUnits,
      },
      spendHistory: [],
    },
    policyTemplate: "balanced",
  };
}

const TIMEOUT_MS = 15_000;

/**
 * The live answer, or null for anything that is not one: the caller shows it as Blocked.
 * "limited" when the visitor asked too often, which says nothing about the payment.
 */
export async function askBaret(
  payment: Payment,
  signal: AbortSignal,
): Promise<Answer | "limited" | null> {
  const body = analyzeBody(payment);
  if (!body) return null;
  try {
    const res = await fetch(ANALYZE_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    assertAnswered(res);
    const parsed = answerSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    const { decision, findings, pinnedAt, meta } = parsed.data;
    return {
      decision,
      findings,
      block: pinnedAt?.value ?? null,
      requestId: meta?.requestId ?? null,
    };
  } catch (err) {
    return err instanceof RateLimited ? "limited" : null;
  }
}
