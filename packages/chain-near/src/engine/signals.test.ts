import { getChain } from "@baret/chains";
import { type ChainConfig, InvalidRequestError } from "@baret/core";
import { describe, expect, it } from "vitest";
import type { NearHistory } from "./history.js";
import { createNearAdapter, type NearDeps } from "./index.js";
import type { NearAccountState, NearRpc } from "./rpc.js";
import { nearSignals } from "./signals.js";

/** TP.8a: live signals about one NEAR account for GET /v1/reputation. */
const chain = getChain("near:testnet") as ChainConfig;
const NO_CODE = "11111111111111111111111111111111";
const NOW = 1_800_000_000_000;
const DAY = 24 * 3600 * 1000;
const acct = (code = NO_CODE): NearAccountState => ({
  amount: 1n,
  locked: 0n,
  hasCode: code !== NO_CODE,
  codeHash: code,
  storageUsage: 1n,
});

function deps(over: Partial<NearDeps> = {}): NearDeps {
  const rpc: NearRpc = {
    pin: async () => ({ height: 2_000_000n, hash: "final" }),
    viewAccount: async (id) =>
      ({ "shop.testnet": acct(), "dapp.testnet": acct("v2"), "drain.testnet": acct() })[id] ?? null,
    callView: async (_c, method, args) =>
      method === "get_flags"
        ? (args as { accounts: string[] }).accounts
            .filter((a) => a === "drain.testnet")
            .map((account) => ({
              account,
              flagged: true,
              confirmed: true,
              reports: 2,
              reason: "drainer",
              evidence: "tx1",
            }))
        : null,
    gasPrice: async () => 100_000_000n,
    viewAccessKey: async () => null,
    chainId: async () => "testnet",
  };
  const history: NearHistory = {
    account: async (id) =>
      id === "new.testnet"
        ? { transactions: 1, firstSeenMs: NOW - DAY }
        : { transactions: 50, firstSeenMs: NOW - 90 * DAY },
    pastPayees: async () => [],
    dealtWith: async () => true,
  };
  return {
    rpc,
    knownContracts: [],
    flagged: new Map(),
    mpcContracts: [],
    history,
    archive: { ...rpc, viewAccount: async () => acct("v1") },
    blocklist: "blocklist.testnet",
    ...over,
  };
}

describe("nearSignals", () => {
  it("reads an old, plain account as facts and no signal", async () => {
    const r = await nearSignals(deps(), "shop.testnet", NOW);
    expect(r.signals).toEqual([]);
    expect(r.facts).toEqual({
      exists: true,
      hasCode: false,
      transactions: 50,
      firstSeenAt: new Date(NOW - 90 * DAY).toISOString(),
    });
    expect(r.sources.map((s) => `${s.name}:${s.status}`).sort()).toEqual([
      "near-blocklist:ok",
      "near-history:ok",
      "near-rpc:ok",
    ]);
  });

  it("flags the shared blocklist, a fresh account and a code change", async () => {
    expect((await nearSignals(deps(), "drain.testnet", NOW)).signals).toEqual([
      expect.objectContaining({
        code: "KNOWN_MALICIOUS_ADDRESS",
        values: { address: "drain.testnet" },
      }),
    ]);
    expect((await nearSignals(deps(), "new.testnet", NOW)).signals.map((s) => s.code)).toEqual([
      "REPUTATION_FRESH_ACCOUNT",
    ]);
    const dapp = await nearSignals(deps(), "dapp.testnet", NOW);
    expect(dapp.signals.map((s) => s.code)).toEqual(["CONTRACT_CODE_CHANGED_RECENTLY"]);
    expect(dapp.sources).toContainEqual({ name: "near-archival-rpc", status: "ok" });
  });

  it("reports a failed source as unavailable, never as clean", async () => {
    const down = deps({
      history: {
        account: async () => {
          throw new Error("down");
        },
        pastPayees: async () => [],
        dealtWith: async () => true,
      },
    });
    const r = await nearSignals(down, "new.testnet", NOW);
    expect(r.signals).toEqual([]);
    expect(r.sources).toContainEqual({ name: "near-history", status: "unavailable" });
    expect(r.facts.transactions).toBeUndefined();
  });

  it("refuses what is not a NEAR account id, and is the adapter's signals()", async () => {
    await expect(nearSignals(deps(), "0xABC", NOW)).rejects.toThrow(InvalidRequestError);
    const adapter = createNearAdapter(() => deps());
    expect((await adapter.signals?.(chain, "drain.testnet"))?.signals[0]?.code).toBe(
      "KNOWN_MALICIOUS_ADDRESS",
    );
  });
});
