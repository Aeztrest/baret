import { z } from "zod";
import { ADDRESS_VALUE_KEYS, EACH_FINDING, EACH_VALUE } from "./data-report.js";
import type { Queryable } from "./sql.js";

/**
 * What Baret has seen of one address on one chain (TP.8): how often a verdict's findings named
 * it, with which codes, when, and for how many distinct callers. No verdict and no sentence:
 * an address never named is "not seen", which is not "safe".
 *
 * Addresses are compared case-insensitively: the same EVM address may be logged checksummed or
 * lower case, and no supported family has two accounts that differ only by case.
 */
const int = z.coerce.number().int();
const totalsRow = z.object({
  named: int,
  blocking: int,
  callers: int,
  first: z.coerce.date().nullable(),
  last: z.coerce.date().nullable(),
});
const codeRow = z.object({ code: z.string(), named: int, blocking: int });

export interface Reputation {
  chain: string;
  address: string;
  seen: {
    /** Findings that named this address. */
    named: number;
    /** Of those, findings that blocked under the caller's policy. */
    blocking: number;
    /** Distinct callers (managed keys, or client addresses for open calls) behind those checks. */
    callers: number;
    firstSeen: string | null;
    lastSeen: string | null;
    codes: z.infer<typeof codeRow>[];
  };
}

export async function reputationOf(
  q: Queryable,
  chain: string,
  address: string,
): Promise<Reputation> {
  const where = `WHERE c.status = 200 AND c.chain = $1
    AND v.key = ANY($3::text[]) AND lower(v.value) = lower($2)`;
  const params = [chain, address, ADDRESS_VALUE_KEYS];
  const [totals] = z.array(totalsRow).parse(
    (
      await q.query(
        `SELECT count(*) AS named,
                count(*) FILTER (WHERE f->>'blocking' = 'true') AS blocking,
                count(DISTINCT coalesce(c.key_id::text, c.client_ip)) AS callers,
                min(c.at) AS first, max(c.at) AS last
         ${EACH_FINDING} ${EACH_VALUE} ${where}`,
        params,
      )
    ).rows,
  );
  const codes = z.array(codeRow).parse(
    (
      await q.query(
        `SELECT f->>'code' AS code, count(*) AS named,
                count(*) FILTER (WHERE f->>'blocking' = 'true') AS blocking
         ${EACH_FINDING} ${EACH_VALUE} ${where} AND f->>'code' IS NOT NULL
         GROUP BY f->>'code' ORDER BY named DESC, code`,
        params,
      )
    ).rows,
  );
  const t = totals as z.infer<typeof totalsRow>;
  return {
    chain,
    address,
    seen: {
      named: t.named,
      blocking: t.blocking,
      callers: t.callers,
      firstSeen: t.first?.toISOString() ?? null,
      lastSeen: t.last?.toISOString() ?? null,
      codes,
    },
  };
}
