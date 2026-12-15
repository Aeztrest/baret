import { nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { VIEWS } from "./generated.js";
import { demoAccounts, demoAnalyzeBody, explorerAddress, formatUsdc, readWallet } from "./view.js";

const AGENT_RAW = Buffer.alloc(32, 7);

function allowanceVal(status: number): string {
  const e = (k: string, v: xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
  return xdr.ScVal.scvMap([
    e("cap_per_day", nativeToScVal(20_000_000n, { type: "i128" })),
    e("cap_per_tx", nativeToScVal(5_000_000n, { type: "i128" })),
    e("expires_at", nativeToScVal(1_799_961_194n, { type: "u64" })),
    e("signer", xdr.ScVal.scvBytes(AGENT_RAW)),
    e("spend_log", xdr.ScVal.scvVec([])),
    e("status", xdr.ScVal.scvU32(status)),
  ]).toXDR("base64");
}

const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" }).toXDR("base64");

function rpc(answers: Record<string, { error?: string; xdr?: string }>, ok = true): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const { params } = JSON.parse(String(init?.body)) as { params: { transaction: string } };
    const name = Object.entries(VIEWS).find(([, v]) => v === params.transaction)?.[0] ?? "";
    const a = answers[name] ?? {};
    const result = {
      latestLedger: 100,
      ...(a.error ? { error: a.error } : { results: [{ xdr: a.xdr }] }),
    };
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: "baret", result }), {
      status: ok ? 200 : 503,
    });
  }) as typeof fetch;
}

describe("readWallet", () => {
  it("reads the allowance, what is left today and the balance", async () => {
    const w = await readWallet(
      "https://rpc.test",
      rpc({
        allowance: { xdr: allowanceVal(0) },
        availableToday: { xdr: i128(15_000_000n) },
        balance: { xdr: i128(48_000_000n) },
      }),
    );
    expect(w).toEqual({
      allowance: {
        status: "Active",
        signer: StrKey.encodeEd25519PublicKey(AGENT_RAW),
        capPerTx: 5_000_000n,
        capPerDay: 20_000_000n,
        expiresAt: 1_799_961_194,
        availableToday: 15_000_000n,
      },
      balance: 48_000_000n,
      ledger: 100,
    });
  });

  it("no allowance is an answer: the owner granted none", async () => {
    const w = await readWallet(
      "https://rpc.test",
      rpc({
        allowance: { error: "HostError: Error(Contract, #3)" },
        availableToday: { error: "HostError: Error(Contract, #3)" },
        balance: { xdr: i128(0n) },
      }),
    );
    expect(w.allowance).toBeNull();
  });

  it("anything else unread throws, so the panel shows no numbers", async () => {
    await expect(readWallet("https://rpc.test", rpc({}, false))).rejects.toThrow();
    await expect(
      readWallet(
        "https://rpc.test",
        rpc({
          allowance: { xdr: allowanceVal(9) },
          availableToday: { xdr: i128(1n) },
          balance: { xdr: i128(1n) },
        }),
      ),
    ).rejects.toThrow(/status/);
  });
});

describe("the demo's ids and bodies", () => {
  it("come from the registry", () => {
    const a = demoAccounts();
    expect(a.wallet).toMatch(/^C/);
    expect(explorerAddress(a.wallet)).toContain("/contract/");
    expect(explorerAddress(a.agent)).toContain("/account/");
    expect(demoAnalyzeBody("pay")).toMatchObject({
      chain: "stellar:pubnet",
      policyTemplate: "balanced",
    });
  });

  it("formats USDC to two decimals at most", () => {
    expect(formatUsdc(48_000_000n)).toBe("4.8");
    expect(formatUsdc(5_000_000n)).toBe("0.5");
    expect(formatUsdc(20_000_000n)).toBe("2");
    expect(formatUsdc(1n)).toBe("0");
  });
});
