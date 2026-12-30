import { createPolicy, guardPolicySchema, parseCaip19 } from "@baret/core";
import { describe, expect, it } from "vitest";
import {
  CHAINS,
  chainEnvName,
  enabledChains,
  getChain,
  getDeployment,
  getDeployments,
  getShowcase,
  knownAddresses,
  policyContext,
  wellKnownContracts,
} from "./index.js";
import { ADDRESS_LISTS, REPORTED_LISTS, reportedAddresses } from "./reported.js";

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

describe("chain registry", () => {
  it("has unique ids and env slugs", () => {
    expect(new Set(CHAINS.map((c) => c.id)).size).toBe(CHAINS.length);
    expect(new Set(CHAINS.map((c) => c.envSlug)).size).toBe(CHAINS.length);
  });

  it("every asset id belongs to its own chain", () => {
    for (const c of CHAINS) {
      expect(parseCaip19(c.nativeAsset.id)?.chain).toBe(c.id);
      if (c.usdc) expect(parseCaip19(c.usdc.id)?.chain).toBe(c.id);
    }
  });

  it("names every EVM native asset slip44:60, the EVM derivation coin type (T1.11)", () => {
    for (const c of CHAINS.filter((x) => x.family === "evm")) {
      // Where the native balance is an ERC-20 (TB.12b), it goes by the ERC-20's name.
      expect(c.nativeAsset).toEqual(
        c.nativeErc20 ? c.usdc : { ...c.nativeAsset, id: `${c.id}/slip44:60` },
      );
    }
  });

  it("finds Monad testnet and refuses an unknown chain", () => {
    expect(getChain("eip155:10143")?.name).toBe("Monad testnet");
    expect(getChain("eip155:1")?.name).toBe("Ethereum");
    expect(getChain("eip155:999999")).toBeNull();
  });

  it("lists well-known contracts with addresses in the family's format, wrapped native first", () => {
    for (const c of CHAINS) {
      if (c.family !== "evm") continue;
      for (const a of wellKnownContracts(c.id)) expect(a, c.id).toMatch(EVM_ADDRESS);
    }
    const eth = wellKnownContracts("eip155:1");
    expect(eth[0]).toBe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
    expect(eth).toContain("0x000000000022D473030F116dDEE9F6B43aC78BA3");
    expect(wellKnownContracts("eip155:999999")).toEqual([]);
  });

  it("enables a chain only when its RPC URL is set", () => {
    expect(enabledChains({})).toEqual([]);
    expect(enabledChains({ CHAIN_MONAD_TESTNET_RPC_URL: "  " })).toEqual([]);
    expect(
      enabledChains({ CHAIN_MONAD_TESTNET_RPC_URL: "https://rpc.example" }).map((c) => c.id),
    ).toEqual(["eip155:10143"]);
  });

  it("names chain variables from the slug", () => {
    const testnet = getChain("eip155:10143");
    expect(testnet && chainEnvName(testnet, "TRACE_RPC_URL")).toBe(
      "CHAIN_MONAD_TESTNET_TRACE_RPC_URL",
    );
  });

  it("knows every EVM chain's block time, which its payment history is read by (TB.12a)", () => {
    for (const c of CHAINS.filter((x) => x.family === "evm")) {
      expect(c.blockTimeMs, c.id).toBeGreaterThan(0);
    }
  });

  it("fills a valid policy for every chain", () => {
    for (const c of CHAINS) {
      const p = createPolicy("balanced", policyContext(c));
      expect(() => guardPolicySchema.parse(p)).not.toThrow();
      if (c.usdc) expect(p.core.x402.allowedAssets).toEqual([c.usdc.id]);
      else expect(p.core.x402.allowedAssets).toEqual([]);
    }
  });
});

describe("deployments", () => {
  it("are recorded only for known chains, with addresses in the family's format", () => {
    for (const c of CHAINS) {
      for (const [name, d] of Object.entries(getDeployments(c.id))) {
        if (c.family === "evm") expect(d.address, name).toMatch(EVM_ADDRESS);
        if (c.family === "stellar") expect(d.address, name).toMatch(/^C[A-Z2-7]{55}$/);
      }
    }
  });

  it("has the Stellar MerchantSpendPolicy on testnet and mainnet (T3.2)", () => {
    expect(getDeployment("stellar:testnet", "MerchantSpendPolicy")?.address).toBe(
      "CCL7DJY2VQAECASTCNG6JLFZRUG4B3BMCMEMNWFOWC47Y5UXIYS7MPNH",
    );
    expect(getDeployment("stellar:pubnet", "MerchantSpendPolicy")?.address).toBe(
      "CCFFBHBKOD3NBIUMLTS5LUJ5KSPA6HCVBEO5IRFAGCLZO7HXVMDKDNOS",
    );
  });

  it("keeps demo addresses in the family's format and never lists an attack address", () => {
    for (const c of CHAINS) {
      for (const [name, e] of Object.entries(getShowcase(c.id))) {
        if (c.family === "evm") expect(e.address, name).toMatch(EVM_ADDRESS);
        if (e.kind === "account") expect(e.listed, name).toBe(false);
      }
    }
    const known = knownAddresses("eip155:10143");
    expect(known).toContain("0xEB9EA352613D8545d70a586C112C30D23D5C1888");
    for (const attack of ["NovaSwapDrainer", "DemoDrainer", "OrbitPoolSilent", "LaunchSaleProxy"]) {
      expect(known).not.toContain(getShowcase("eip155:10143")[attack]?.address);
    }
    expect(knownAddresses("eip155:143")).toEqual([]);
  });

  it("has the Monad testnet vault factory and reputation registry", () => {
    expect(getDeployment("eip155:10143", "PaymentGuardFactory")?.address).toBe(
      "0xDe897d4dF6E1c34aB868948dE035AE29D32eA822",
    );
    expect(getDeployment("eip155:10143", "ReputationRegistry")).not.toBeNull();
    expect(getDeployment("eip155:143", "PaymentGuardFactory")).toBeNull();
  });

  it("has the NEAR testnet demo vault and the shared blocklist, known to the engine", () => {
    const vault = getDeployment("near:testnet", "BaretVault");
    const blocklist = getDeployment("near:testnet", "BaretBlocklist");
    expect(vault?.address).toBe("baret-vault.aeztrest-baret.testnet");
    expect(blocklist?.address).toBe("baret-blocklist.aeztrest-baret.testnet");
    expect(knownAddresses("near:testnet")).toEqual([vault?.address, blocklist?.address]);
  });

  it("has the NEAR mainnet demo vault and blocklist (ADR-0014), known to the engine", () => {
    expect(knownAddresses("near:mainnet")).toEqual(["vault.baret.near", "blocklist.baret.near"]);
    expect(getShowcase("near:mainnet").DemoShop?.address).toBe("shop.baret.near");
  });

  it("blocks the OFAC SDN addresses on every EVM chain, and nowhere else (TB.2)", () => {
    const ofac = REPORTED_LISTS.find((l) => l.id === "ofac-sdn");
    expect(ofac?.entries.length).toBeGreaterThan(50);
    const first = ofac?.entries[0]?.address as string;
    expect(first).toMatch(/^0x[0-9a-f]{40}$/);
    for (const id of [
      "eip155:1",
      "eip155:8453",
      "eip155:143",
      "eip155:42161",
      "eip155:10",
      "eip155:137",
      "eip155:56",
    ]) {
      expect(reportedAddresses(id).get(first), id).toBe("SANCTIONED");
    }
    expect(reportedAddresses("near:mainnet").has(first)).toBe(false);
    // Showcase reports keep their own reason.
    expect([...reportedAddresses("near:mainnet").values()]).not.toContain("SANCTIONED");
  });

  it("blocks StellarExpert's malicious accounts on Stellar, and nowhere else (ADR-0032)", () => {
    const list = ADDRESS_LISTS.find((l) => l.id === "stellar-expert");
    expect(list?.addresses.length).toBeGreaterThan(10_000);
    const first = list?.addresses[0] as string;
    expect(first).toMatch(/^[GC][A-Z2-7]{55}$/);
    expect(reportedAddresses("stellar:pubnet").get(first)).toBe("STELLAR_EXPERT_MALICIOUS");
    expect(reportedAddresses("eip155:1").has(first)).toBe(false);
    // The issuer of the USDC Baret pays with must never end up on it.
    const issuer = getChain("stellar:pubnet")?.usdc?.id.split("-")[1] as string;
    expect(issuer).toMatch(/^G/);
    expect(list?.addresses).not.toContain(issuer);
  });
});
