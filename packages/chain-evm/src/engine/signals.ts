import type { AddressSignal, AddressSignals, SourceStatus } from "@baret/core";
import { InvalidRequestError } from "@baret/core";
import { getAddress, isAddress } from "viem";
import { REGISTRY_BLOCKLIST_SEVERITY } from "./analysis/context.js";
import type { EvmDeps } from "./pipeline.js";

/**
 * Live signals about one EVM address (TP.8a): what a check reads about a counterparty, read
 * now for this address alone. Baret's ReputationRegistry, the reputation provider (fresh
 * wallet, whale, flagged, trust level) and whether code is deployed there. Each source that
 * fails or is off is reported, and its signal is left out: never clean.
 */
export async function evmSignals(deps: EvmDeps, address: string): Promise<AddressSignals> {
  if (!isAddress(address, { strict: false })) {
    throw new InvalidRequestError("`address` must be a 0x address");
  }
  const a = getAddress(address);
  const signals: AddressSignal[] = [];
  const sources: SourceStatus[] = [];
  const facts: AddressSignals["facts"] = {};
  const { registry, reputation } = deps.sources;

  await Promise.all([
    deps.rpc
      .getBlockNumber()
      .then((block) => deps.rpc.getCode(a, block))
      .then(
        (code) => {
          facts.hasCode = code !== "0x" && code.length > 2;
          sources.push({ name: "rpc", status: "ok" });
        },
        () => sources.push({ name: "rpc", status: "unavailable" }),
      ),
    registry
      ? registry.lookup([a]).then(
          (m) => {
            const e = m.get(a);
            if (e?.flagged) {
              signals.push({
                code:
                  e.severity >= REGISTRY_BLOCKLIST_SEVERITY
                    ? "KNOWN_MALICIOUS_ADDRESS"
                    : "RISKY_CONTRACT_INTERACTION",
                values:
                  e.severity >= REGISTRY_BLOCKLIST_SEVERITY ? { address: a } : { contract: a },
                details: { registry: { severity: e.severity, reasonCode: e.reasonCode } },
              });
            }
            sources.push({ name: "reputation-registry", status: "ok" });
          },
          () => sources.push({ name: "reputation-registry", status: "unavailable" }),
        )
      : sources.push({ name: "reputation-registry", status: "skipped" }),
    reputation
      ? reputation.lookup([a]).then(
          (m) => {
            const p = m.get(a);
            if (p) {
              facts.trustLevel = p.trustLevel;
              if (p.flagged) {
                signals.push({
                  code: "KNOWN_MALICIOUS_ADDRESS",
                  values: { address: a },
                  details: { provider: reputation.name },
                });
              }
              if (p.freshWallet)
                signals.push({ code: "REPUTATION_FRESH_ACCOUNT", values: { address: a } });
              if (p.whale)
                signals.push({ code: "REPUTATION_WHALE_COUNTERPARTY", values: { address: a } });
            }
            sources.push({ name: reputation.name, status: "ok" });
          },
          () => sources.push({ name: reputation.name, status: "unavailable" }),
        )
      : sources.push({ name: "reputation-provider", status: "skipped" }),
  ]);
  return { signals, facts, sources };
}
