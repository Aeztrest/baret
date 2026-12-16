import { evmRequestSchema } from "@baret/chain-evm/engine";
import { type EvmChainClient, evmWallet, localSigner } from "@baret/chain-evm/wallet";
import {
  type AnalyzeRequest,
  analyzeRequestSchema,
  GuardUnreachableError,
  type Verdict,
} from "@baret/guard";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { recoverTypedDataAddress } from "viem";
import { describe, expect, it, vi } from "vitest";
import { main } from "./cli.js";
import {
  AgentWallet,
  GuardBlockedError,
  ReviewerVetoError,
  VerdictRefusedError,
} from "./wallet.js";
import { payX402, X402Error } from "./x402.js";

const CHAIN = "eip155:10143";
const NOW = 1_800_000_000;
// A throwaway key for signatures in tests; it holds nothing anywhere.
const KEY = `0x${"1".repeat(64)}` as const;
const signer = localSigner(KEY);
const TO = "0x1111111111111111111111111111111111111111";
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3";
const PAY_TO = "0x2222222222222222222222222222222222222222";

function verdict(over: Partial<Verdict> = {}): Verdict {
  return {
    decision: "safe",
    findings: [],
    firedRules: [],
    suggestions: [],
    confidence: "high",
    estimatedChanges: [],
    allowances: [],
    sources: [],
    chain: CHAIN,
    pinnedAt: { kind: "block", value: "1" },
    expiresAt: NOW + 30,
    meta: {
      requestId: "r",
      engineVersion: "0.2.0",
      adapterVersion: "0.2.0",
      simulation: "trace",
      analyzedAt: "2027-01-15T08:00:00.000Z",
    },
    ...over,
  };
}

const BLOCKED = verdict({
  decision: "blocked",
  findings: [{ code: "KNOWN_MALICIOUS_ADDRESS", severity: "critical", values: {}, blocking: true }],
});
const CAUTION = verdict({
  decision: "caution",
  findings: [{ code: "REPUTATION_FRESH_ACCOUNT", severity: "medium", values: {}, blocking: false }],
});

function fakeClient() {
  const sent: string[] = [];
  const client: EvmChainClient = {
    prepare: async (_from, call) => ({
      chainId: 10143,
      type: "eip1559",
      to: call.to,
      data: call.data ?? "0x",
      value: call.value ?? 0n,
      nonce: 0,
      gas: 21_000n,
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 1n,
    }),
    send: async (raw) => {
      sent.push(raw);
      return "0xabc";
    },
  };
  return { client, sent };
}

function setup(answer: Verdict | Error, extra: Record<string, unknown> = {}) {
  const { client, sent } = fakeClient();
  const asked: AnalyzeRequest[] = [];
  const wallet = evmWallet({ chain: CHAIN, signer, client });
  const agent = new AgentWallet({
    wallet,
    guard: {
      evaluate: async (r) => {
        asked.push(analyzeRequestSchema.parse(r));
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
    now: () => NOW,
    ...extra,
  });
  return { agent, asked, sent };
}

describe("AgentWallet", () => {
  it("asks Baret about the exact call, then signs and sends on Safe", async () => {
    const { agent, asked, sent } = setup(verdict());
    const { hash } = await agent.guardedSubmit({ to: TO, value: 5n });
    expect(hash).toBe("0xabc");
    expect(sent).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      chain: CHAIN,
      account: `${CHAIN}:${signer.address}`,
      policyTemplate: "balanced",
      request: { kind: "call", tx: { from: signer.address, to: TO, value: "5", data: "0x" } },
    });
    expect(evmRequestSchema.safeParse(asked[0]?.request).success).toBe(true);
  });

  it("signs nothing when Baret blocks", async () => {
    const { agent, sent } = setup(BLOCKED);
    await expect(agent.guardedSubmit({ to: TO })).rejects.toBeInstanceOf(GuardBlockedError);
    expect(sent).toHaveLength(0);
  });

  it("refuses Caution unless allowCaution is set", async () => {
    await expect(setup(CAUTION).agent.guardedSign({ to: TO })).rejects.toBeInstanceOf(
      GuardBlockedError,
    );
    const { raw } = await setup(CAUTION, { allowCaution: true }).agent.guardedSign({ to: TO });
    expect(raw).toMatch(/^0x02/);
  });

  it("signs nothing when Baret cannot be reached", async () => {
    const { agent, sent } = setup(new GuardUnreachableError("down"));
    await expect(agent.guardedSubmit({ to: TO })).rejects.toBeInstanceOf(GuardUnreachableError);
    expect(sent).toHaveLength(0);
  });

  it("refuses an answer for another chain or an expired one", async () => {
    const other = setup(verdict({ chain: "eip155:8453" })).agent.guardedSign({ to: TO });
    await expect(other).rejects.toMatchObject({ reason: "wrong_chain" });
    const old = setup(verdict({ expiresAt: NOW })).agent.guardedSign({ to: TO });
    await expect(old).rejects.toBeInstanceOf(VerdictRefusedError);
  });

  it("lets the reviewer veto a call Baret cleared, and only such a call", async () => {
    const reviewer = vi.fn(async () => ({ approved: false, reason: "not what you said" }));
    const veto = setup(verdict(), { reviewer }).agent.guardedSign({ to: TO }, { intent: "pay" });
    await expect(veto).rejects.toBeInstanceOf(ReviewerVetoError);
    expect(reviewer).toHaveBeenCalledWith(expect.objectContaining({ intent: "pay" }));

    const unseen = vi.fn(async () => ({ approved: true }));
    await expect(
      setup(BLOCKED, { reviewer: unseen }).agent.guardedSign({ to: TO }),
    ).rejects.toBeInstanceOf(GuardBlockedError);
    expect(unseen).not.toHaveBeenCalled();
  });
});

describe("payX402", () => {
  const accepts = (network: string, amount = "250000") => [
    {
      scheme: "exact",
      network: "eip155:8453",
      maxAmountRequired: amount,
      payTo: PAY_TO,
      asset: USDC,
    },
    { scheme: "exact", network, maxAmountRequired: amount, payTo: PAY_TO, asset: USDC },
  ];

  function server(network: string, amount?: string) {
    const calls: RequestInit[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {});
      const paid = new Headers(init?.headers).get("x-payment");
      return paid
        ? new Response("the answer", { status: 200 })
        : Response.json({ x402Version: 1, accepts: accepts(network, amount) }, { status: 402 });
    });
    return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
  }

  function run(answer: Verdict, network = CHAIN, extra: Record<string, unknown> = {}) {
    const s = server(network, extra.amount as string | undefined);
    const asked: AnalyzeRequest[] = [];
    const wallet = evmWallet({ chain: CHAIN, signer, client: fakeClient().client });
    const result = payX402("https://shop.example/answer", {
      wallet,
      fetch: s.fetch,
      now: () => NOW,
      guard: {
        evaluate: async (r) => {
          asked.push(analyzeRequestSchema.parse(r));
          return answer;
        },
      },
      ...extra,
    });
    return { result, asked, calls: s.calls };
  }

  it("checks the message with the 402's terms, then pays with a header the payer signed", async () => {
    const { result, asked, calls } = run(verdict());
    const r = await result;
    expect(r.response.status).toBe(200);
    expect(r.spend).toEqual({ asset: `${CHAIN}/erc20:${USDC}`, amount: "250000", timestamp: NOW });
    expect(asked[0]?.payment).toMatchObject({
      origin: "https://shop.example",
      requirements: { scheme: "exact", network: CHAIN, payTo: PAY_TO, amount: "250000" },
    });
    const header = new Headers(calls[1]?.headers).get("x-payment") as string;
    const sent = JSON.parse(atob(header));
    expect(sent).toMatchObject({ x402Version: 1, scheme: "exact", network: CHAIN });
    const typed = (asked[0] as { request: { typedData: Record<string, unknown> } }).request
      .typedData;
    expect(sent.payload.authorization).toEqual(typed.message);
    const { signer: _s, ...message } = typed;
    const by = await recoverTypedDataAddress(<never>{
      ...(message as object),
      signature: sent.payload.signature,
    });
    expect(by).toBe(signer.address);
  });

  it("speaks x402 v2: terms in PAYMENT-REQUIRED, the payment in PAYMENT-SIGNATURE", async () => {
    const resource = { url: "https://shop.example/answer", description: "Une réponse" };
    const entry = { scheme: "exact", network: CHAIN, amount: "250000", payTo: PAY_TO, asset: USDC };
    const calls: RequestInit[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {});
      if (new Headers(init?.headers).get("payment-signature")) return new Response("ok");
      const required = { x402Version: 2, resource, accepts: [entry] };
      const header = Buffer.from(JSON.stringify(required)).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": header } });
    }) as unknown as typeof globalThis.fetch;
    const r = await payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
    });
    expect(r.response.status).toBe(200);
    const headers = new Headers(calls[1]?.headers);
    expect(headers.get("x-payment")).toBeNull();
    const sent = JSON.parse(
      Buffer.from(headers.get("payment-signature") as string, "base64").toString("utf8"),
    );
    expect(sent).toMatchObject({ x402Version: 2, resource, accepted: entry });
    expect(sent.payload.authorization.to).toBe(PAY_TO);
  });

  it("refuses an x402 version it does not know, before anything is signed", async () => {
    const fetch = (async () =>
      Response.json({ x402Version: 3, accepts: [] }, { status: 402 })) as typeof globalThis.fetch;
    await expect(
      payX402("https://shop.example/answer", {
        wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
        fetch,
        guard: { evaluate: async () => verdict() },
      }),
    ).rejects.toBeInstanceOf(X402Error);
  });

  it("reads an x402 v1 network name", async () => {
    expect((await run(verdict(), "monad-testnet").result).response.status).toBe(200);
  });

  it("signs nothing when Baret blocks the payment", async () => {
    const { result, calls } = run(BLOCKED);
    await expect(result).rejects.toBeInstanceOf(GuardBlockedError);
    expect(calls).toHaveLength(1);
  });

  it("refuses a 402 on another network or over the caller's maximum", async () => {
    await expect(run(verdict(), "eip155:1").result).rejects.toBeInstanceOf(X402Error);
    const { result, asked } = run(verdict(), CHAIN, { maxAmount: 100n });
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(asked).toHaveLength(0);
  });
});

describe("baret CLI", () => {
  it("lists the templates without any setting", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["policy", "list"], {})).toBe(0);
    log.mockRestore();
  });

  it("refuses a chain it does not serve or cannot sign on, without a key or a call", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["address"], { BARET_CHAIN: "eip155:999999" })).toBe(2);
    expect(await main(["address"], { BARET_CHAIN: "near:testnet" })).toBe(2);
    expect(err.mock.calls.flat().join(" ")).toMatch(/does not sign on near chains yet/);
    expect(await main(["address"], {})).toBe(2);
    err.mockRestore();
  });

  it("prints the address of the configured key", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["address"], { BARET_AGENT_PRIVATE_KEY: KEY })).toBe(0);
    expect(log).toHaveBeenCalledWith(signer.address);
    log.mockRestore();
  });

  describe("on Stellar", () => {
    // Throwaway keys made for the test; they hold nothing anywhere.
    const key = Keypair.random();
    const WALLET = StrKey.encodeContract(Buffer.alloc(32, 7));
    const env = (more: Record<string, string> = {}) => ({
      BARET_CHAIN: "stellar:testnet",
      BARET_AGENT_PRIVATE_KEY: key.secret(),
      ...more,
    });

    it("prints the smart wallet when one is set, else the key's own account", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      expect(await main(["address"], env())).toBe(0);
      expect(await main(["address"], env({ BARET_STELLAR_WALLET: WALLET }))).toBe(0);
      expect(log.mock.calls.map((c) => c[0])).toEqual([key.publicKey(), WALLET]);
      log.mockRestore();
    });

    it("refuses an EVM key, EVM flags, and pay without a smart wallet", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await main(["address"], env({ BARET_AGENT_PRIVATE_KEY: KEY }))).toBe(2);
      expect(await main(["analyze", "--to", TO], env())).toBe(2);
      expect(await main(["pay", "--merchant", key.publicKey(), "--amount", "1"], env())).toBe(2);
      expect(err.mock.calls.flat().join(" ")).toMatch(
        /not a Stellar S… secret seed[\s\S]*EVM flags[\s\S]*through the smart wallet/,
      );
      err.mockRestore();
    });
  });
});
