import { type Address, createPublicClient, http, parseAbi } from "viem";
import type { RegistryEntry } from "../analysis/context.js";

const REGISTRY_ABI = parseAbi([
  "function isFlagged(address target) view returns (bool flagged, uint8 severity, string reasonCode)",
]);

/**
 * Reads Baret's on-chain ReputationRegistry (contracts/evm, ported from Metropolis).
 * Throws if any read fails, so the pipeline reports the source as unavailable.
 */
export class OnchainRegistrySource {
  readonly name = "reputation-registry";
  private readonly client;

  constructor(
    rpcUrl: string,
    private readonly registry: Address,
    timeoutMs: number,
  ) {
    this.client = createPublicClient({ transport: http(rpcUrl, { timeout: timeoutMs }) });
  }

  async lookup(addresses: readonly Address[]): Promise<Map<Address, RegistryEntry>> {
    const results = await Promise.all(
      addresses.map((target) =>
        this.client.readContract({
          address: this.registry,
          abi: REGISTRY_ABI,
          functionName: "isFlagged",
          args: [target],
        }),
      ),
    );
    return new Map(
      addresses.map((a, i) => {
        const [flagged, severity, reasonCode] = results[i] as readonly [boolean, number, string];
        return [a, { flagged, severity, reasonCode }];
      }),
    );
  }
}

/** Severity a reported-list entry carries: critical, a blocklist entry. */
const REPORTED_SEVERITY = 4;

/**
 * Baret's reported addresses for a chain where no ReputationRegistry is deployed (ADR-0021):
 * a list kept as data in packages/chains, and the lists the API fetches into its store
 * (ADR-0025). It answers from memory; an address that is not on it is reported as not
 * flagged, and the verdict names this source (`reported-list`), so a reader sees which list
 * was checked.
 *
 * `reported` is the list, address → reason code, or a function that returns the current one.
 * A function must return lower-case addresses; when it throws (a fetched list that is too
 * old or was never loaded), the lookup fails and the verdict reports the source unavailable,
 * which fails closed.
 */
export class ReportedListSource {
  readonly name = "reported-list";
  private readonly current: () => ReadonlyMap<string, string>;

  constructor(reported: ReadonlyMap<string, string> | (() => ReadonlyMap<string, string>)) {
    if (typeof reported === "function") {
      this.current = reported;
    } else {
      const fixed = new Map([...reported].map(([a, why]) => [a.toLowerCase(), why]));
      this.current = () => fixed;
    }
  }

  async lookup(addresses: readonly Address[]): Promise<Map<Address, RegistryEntry>> {
    const reported = this.current();
    return new Map(
      addresses.map((a) => {
        const why = reported.get(a.toLowerCase());
        return [
          a,
          why
            ? { flagged: true, severity: REPORTED_SEVERITY, reasonCode: why }
            : { flagged: false, severity: 0, reasonCode: "" },
        ];
      }),
    );
  }
}
