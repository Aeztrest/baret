import type { AddressSignal, AddressSignals, SourceStatus } from "@baret/core";
import { InvalidRequestError } from "@baret/core";
import { CODE_WINDOW_BLOCKS, FRESH_ACCOUNT_MS, type NearDeps } from "./pipeline.js";
import { accountIdSchema } from "./request.js";

interface BlocklistFlag {
  account: string;
  flagged: boolean;
  confirmed: boolean;
  reports: number;
  reason: string;
  evidence: string;
}

/**
 * Live signals about one NEAR account (TP.8a): the reads a check makes about a counterparty
 * (docs/chains/near.md §2a), made now for this account alone. Baret's own list, the shared
 * blocklist, the account's age and activity, and whether its code changed in the last 72 h.
 * Each source that fails is reported unavailable and its signal is left out: never clean.
 */
export async function nearSignals(
  deps: NearDeps,
  address: string,
  nowMs: number = Date.now(),
): Promise<AddressSignals> {
  const id = accountIdSchema.safeParse(address);
  if (!id.success) throw new InvalidRequestError("`address` must be a NEAR account id");
  const account = id.data;
  const signals: AddressSignal[] = [];
  const sources: SourceStatus[] = [];
  const facts: AddressSignals["facts"] = {};

  const reason = deps.flagged.get(account);
  if (reason !== undefined) {
    signals.push({
      code: "KNOWN_MALICIOUS_ADDRESS",
      values: { address: account },
      details: { registry: { reasonCode: reason } },
    });
  }

  let pin: { height: bigint; hash: string };
  try {
    pin = await deps.rpc.pin();
  } catch {
    // Without a block nothing on chain can be read; the history index still can.
    sources.push({ name: "near-rpc", status: "unavailable" });
    await history(deps, account, nowMs, signals, sources, facts);
    return { signals, facts, sources };
  }

  const [state] = await Promise.all([
    deps.rpc.viewAccount(account, pin.hash).then(
      (s) => {
        sources.push({ name: "near-rpc", status: "ok" });
        facts.exists = s !== null;
        facts.hasCode = s?.hasCode ?? false;
        return s;
      },
      () => {
        sources.push({ name: "near-rpc", status: "unavailable" });
        return undefined;
      },
    ),
    blocklist(deps, account, pin.hash, signals, sources),
    history(deps, account, nowMs, signals, sources, facts),
  ]);

  if (state?.hasCode) {
    if (!deps.archive) {
      sources.push({ name: "near-archival-rpc", status: "skipped" });
    } else {
      const then = pin.height > CODE_WINDOW_BLOCKS ? pin.height - CODE_WINDOW_BLOCKS : 1n;
      try {
        const before = await codeThen(deps, account, then);
        if (before === null || before.codeHash !== state.codeHash) {
          signals.push({
            code: "CONTRACT_CODE_CHANGED_RECENTLY",
            values: { contract: account },
            details: { comparedWithBlock: then.toString() },
          });
        }
        sources.push({ name: "near-archival-rpc", status: "ok" });
      } catch {
        sources.push({ name: "near-archival-rpc", status: "unavailable" });
      }
    }
  }
  return { signals, facts, sources };
}

async function blocklist(
  deps: NearDeps,
  account: string,
  block: string,
  signals: AddressSignal[],
  sources: SourceStatus[],
): Promise<void> {
  if (!deps.blocklist) return;
  try {
    const got = await deps.rpc.callView(
      deps.blocklist,
      "get_flags",
      { accounts: [account] },
      block,
    );
    if (!Array.isArray(got)) throw new Error("get_flags");
    for (const f of got as BlocklistFlag[]) {
      if (f.account !== account) continue;
      const details = {
        registry: {
          source: deps.blocklist,
          reasonCode: f.reason,
          evidence: f.evidence,
          reports: f.reports,
          confirmed: f.confirmed,
        },
      };
      signals.push({
        code: f.flagged ? "KNOWN_MALICIOUS_ADDRESS" : "COUNTERPARTY_REPORTED",
        values: { address: account },
        details,
      });
    }
    sources.push({ name: "near-blocklist", status: "ok" });
  } catch {
    sources.push({ name: "near-blocklist", status: "unavailable" });
  }
}

async function history(
  deps: NearDeps,
  account: string,
  nowMs: number,
  signals: AddressSignal[],
  sources: SourceStatus[],
  facts: AddressSignals["facts"],
): Promise<void> {
  if (!deps.history) {
    sources.push({ name: "near-history", status: "skipped" });
    return;
  }
  try {
    const h = await deps.history.account(account);
    facts.transactions = h.transactions;
    facts.firstSeenAt = h.firstSeenMs === null ? null : new Date(h.firstSeenMs).toISOString();
    const fresh =
      h.transactions === 0 || (h.firstSeenMs !== null && nowMs - h.firstSeenMs < FRESH_ACCOUNT_MS);
    if (fresh) {
      signals.push({
        code: "REPUTATION_FRESH_ACCOUNT",
        values: { address: account },
        details: { transactions: h.transactions, firstSeenAt: facts.firstSeenAt },
      });
    }
    sources.push({ name: "near-history", status: "ok" });
  } catch {
    sources.push({ name: "near-history", status: "unavailable" });
  }
}

/** The account at a past height; NEAR skips heights, so a few lower ones are tried. */
async function codeThen(deps: NearDeps, account: string, height: bigint) {
  const archive = deps.archive as NonNullable<NearDeps["archive"]>;
  let last: unknown;
  for (let k = 0n; k < 5n; k++) {
    try {
      return await archive.viewAccount(account, height - k);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
