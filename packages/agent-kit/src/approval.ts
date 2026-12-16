import type { Verdict } from "@baret/guard";
import type { Reviewer } from "./wallet.js";

/**
 * A reviewer for an approval the caller asked for by name (TB.24e-1): Baret reads an
 * approval as Caution, which an agent does not sign by default. This one accepts a Caution
 * only when Baret saw exactly the approval asked, and nothing else: one allowance to
 * `spender` on `asset` for `amount`, not unlimited, and no finding but APPROVAL_GRANTED.
 * A Safe answer passes as it is.
 */
export function onlyThisApproval<Call>(expected: {
  spender: string;
  asset: string;
  amount: bigint;
}): Reviewer<Call> {
  return async ({ verdict }) => {
    const wrong = approvalMismatch(verdict, expected);
    return wrong ? { approved: false, reason: wrong } : { approved: true };
  };
}

export function approvalMismatch(
  verdict: Verdict,
  expected: { spender: string; asset: string; amount: bigint },
): string | null {
  if (verdict.decision === "safe") return null;
  const other = verdict.findings.filter((f) => f.code !== "APPROVAL_GRANTED");
  if (other.length > 0) return `Baret also found ${other.map((f) => f.code).join(", ")}`;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const [one, ...rest] = verdict.allowances;
  if (!one || rest.length > 0) return "Baret did not see exactly one approval";
  if (!same(one.spender, expected.spender)) return `the approval is to ${one.spender}`;
  if (!same(one.asset.id, expected.asset)) return `the approval is on ${one.asset.id}`;
  if (one.unlimited || BigInt(one.amount ?? "-1") !== expected.amount) {
    return `the approval is for ${one.unlimited ? "an unlimited amount" : one.amount}`;
  }
  return null;
}
