import { createEvmAdapter, MAX_TX_GAS } from "@baret/chain-evm/engine";
import { getChain } from "@baret/chains";
import type { ChainConfig, Verdict } from "@baret/core";
import { stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";
import { FakeRpc, NOW, USDC, USER } from "./parity/metropolis-fake.js";

/** TB.4: personal_sign messages, and sign-in messages checked against the site. */
const chain = getChain("eip155:10143") as ChainConfig;

function engine() {
  return createEngine({
    adapters: {
      evm: createEvmAdapter(() => ({
        network: {
          chain,
          chainId: 10143,
          usdcAddress: USDC,
          knownContracts: [],
          paymentGuardFactoryAddress: null,
          cleanverse: null,
        },
        rpc: new FakeRpc(),
        // A reported list that knows nothing: no source is down.
        sources: {
          reputation: null,
          registry: { name: "reported-list", lookup: async () => new Map() },
          compliance: null,
        },
        maxTxGas: MAX_TX_GAS[chain.id] ?? null,
      })),
    },
    chains: [chain],
    verdictTtlSeconds: 30,
    now: () => NOW,
  });
}

const siwe = (domain: string, address: string, uri = `https://${domain}/login`) =>
  [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    "",
    "Sign in to use the API.",
    "",
    `URI: ${uri}`,
    "Version: 1",
    "Chain ID: 10143",
    "Nonce: 8aZ3kq1pXv",
    "Issued At: 2027-01-15T08:00:00Z",
  ].join("\n");

async function check(data: string, origin?: string): Promise<Verdict> {
  return engine().analyze({
    chain: "eip155:10143",
    request: { kind: "message", message: { signer: USER, data } },
    ...(origin ? { origin } : {}),
  });
}
const codes = (v: Verdict) => v.findings.map((f) => f.code);

describe("sign-in messages (TB.4)", () => {
  it("passes a sign-in for the site the agent is on", async () => {
    const v = await check(siwe("api.example.com", USER), "https://api.example.com/pay");
    expect(v.decision).toBe("safe");
    expect(codes(v)).toEqual([]);
  });

  it("blocks a sign-in for another site, as text or as hex", async () => {
    for (const data of [siwe("bank.example", USER), stringToHex(siwe("bank.example", USER))]) {
      const v = await check(data, "https://api.example.com");
      expect(v.decision).toBe("blocked");
      const f = v.findings.find((x) => x.code === "SIGN_IN_DOMAIN_MISMATCH");
      expect(f?.values).toEqual({ origin: "api.example.com", expected: "bank.example" });
    }
  });

  it("blocks a message whose URI points at another site than its domain line", async () => {
    const v = await check(
      siwe("api.example.com", USER, "https://bank.example/session"),
      "https://api.example.com",
    );
    expect(codes(v)).toContain("SIGN_IN_DOMAIN_MISMATCH");
  });

  it("blocks a sign-in for another account", async () => {
    const v = await check(
      siwe("api.example.com", "0x00000000000000000000000000000000000000a9"),
      "https://api.example.com",
    );
    expect(v.decision).toBe("blocked");
    expect(codes(v)).toContain("SIGN_IN_ACCOUNT_MISMATCH");
  });

  it("cautions on a sign-in when the site is not given", async () => {
    const v = await check(siwe("api.example.com", USER));
    expect(v.decision).toBe("caution");
    expect(codes(v)).toEqual(["SIGN_IN_ORIGIN_UNKNOWN"]);
  });
});

describe("other personal_sign messages", () => {
  it("passes readable text", async () => {
    expect((await check("Hello from Baret")).decision).toBe("safe");
  });

  it("blocks bytes that are not text: a hash can stand for a transaction", async () => {
    const v = await check(`0x${"ab".repeat(32)}`);
    expect(v.decision).toBe("blocked");
    expect(codes(v)).toContain("SIGNATURE_NOT_UNDERSTOOD");
  });
});
