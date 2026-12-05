import { InvalidRequestError } from "@baret/core";
import { type Address, getAddress } from "viem";
import { describe, expect, it } from "vitest";
import type { RegistryEntry, ReputationProfile } from "./analysis/context.js";
import type { EvmDeps } from "./pipeline.js";
import type { EvmRpc } from "./rpc.js";
import { evmSignals } from "./signals.js";

/** TP.8a: live signals about one EVM address for GET /v1/reputation. */
const DRAINER = getAddress("0xd4a1000000000000000000000000000000000001");
const CONTRACT = getAddress("0xc0de000000000000000000000000000000000002");
const WALLET = getAddress("0x1111000000000000000000000000000000000003");

function deps(over: { registryDown?: boolean; noProvider?: boolean } = {}): EvmDeps {
  const rpc = {
    getBlockNumber: async () => 100n,
    getCode: async (a: Address) => (a === CONTRACT ? "0x6080" : "0x"),
  } as unknown as EvmRpc;
  const registry = new Map<Address, RegistryEntry>([
    [DRAINER, { flagged: true, severity: 4, reasonCode: "drainer" }],
    [CONTRACT, { flagged: true, severity: 2, reasonCode: "risky" }],
  ]);
  const profiles = new Map<Address, ReputationProfile>([
    [WALLET, { trustLevel: "new", flagged: false, freshWallet: true, whale: false }],
  ]);
  return {
    network: {} as EvmDeps["network"],
    rpc,
    maxTxGas: null,
    sources: {
      registry: {
        name: "reputation-registry",
        lookup: async (a) => {
          if (over.registryDown) throw new Error("down");
          return new Map(
            a.flatMap((x) => (registry.has(x) ? [[x, registry.get(x) as RegistryEntry]] : [])),
          );
        },
      },
      reputation: over.noProvider
        ? null
        : {
            name: "nansen",
            lookup: async (a) =>
              new Map(
                a.flatMap((x) =>
                  profiles.has(x) ? [[x, profiles.get(x) as ReputationProfile]] : [],
                ),
              ),
          },
      compliance: null,
    },
  };
}

describe("evmSignals", () => {
  it("names a registry blocklist entry, a risky contract and a fresh wallet", async () => {
    const drainer = await evmSignals(deps(), DRAINER.toLowerCase());
    expect(drainer.signals).toEqual([
      expect.objectContaining({ code: "KNOWN_MALICIOUS_ADDRESS", values: { address: DRAINER } }),
    ]);
    expect(drainer.facts).toEqual({ hasCode: false });
    const contract = await evmSignals(deps(), CONTRACT);
    expect(contract.signals.map((s) => s.code)).toEqual(["RISKY_CONTRACT_INTERACTION"]);
    expect(contract.facts.hasCode).toBe(true);
    const wallet = await evmSignals(deps(), WALLET);
    expect(wallet.signals.map((s) => s.code)).toEqual(["REPUTATION_FRESH_ACCOUNT"]);
    expect(wallet.facts.trustLevel).toBe("new");
  });

  it("reports a failed or missing source, never a clean answer from it", async () => {
    const r = await evmSignals(deps({ registryDown: true, noProvider: true }), DRAINER);
    expect(r.signals).toEqual([]);
    expect(r.sources).toContainEqual({ name: "reputation-registry", status: "unavailable" });
    expect(r.sources).toContainEqual({ name: "reputation-provider", status: "skipped" });
  });

  it("refuses what is not an address", async () => {
    await expect(evmSignals(deps(), "alice.near")).rejects.toThrow(InvalidRequestError);
  });
});
