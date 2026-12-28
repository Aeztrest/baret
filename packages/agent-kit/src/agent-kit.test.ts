import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evmRequestSchema } from "@baret/chain-evm/engine";
import {
  type EvmChainClient,
  evmWallet,
  localSigner,
  offerReceiptTypedData,
  permit2Approval,
} from "@baret/chain-evm/wallet";
import {
  type AnalyzeRequest,
  analyzeRequestSchema,
  GuardUnreachableError,
  type Verdict,
} from "@baret/guard";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { recoverTypedDataAddress } from "viem";
import { describe, expect, it, vi } from "vitest";
import { approvalMismatch } from "./approval.js";
import { main } from "./cli.js";
import { SpendLedger } from "./ledger.js";
import {
  AgentWallet,
  GuardBlockedError,
  ReviewerVetoError,
  VerdictRefusedError,
} from "./wallet.js";
import { payX402, X402_MAX_VALIDITY_SECONDS, X402ApprovalError, X402Error } from "./x402.js";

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

describe("payX402: after the payment", () => {
  const entry: Record<string, unknown> = {
    scheme: "exact",
    network: CHAIN,
    amount: "250000",
    payTo: PAY_TO,
    asset: USDC,
  };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");

  /** A v2 seller; `paid` answers the request that carries the payment. */
  function seller(paid: () => Response, resource = { url: "https://shop.example/answer" }) {
    const calls: RequestInit[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {});
      if (new Headers(init?.headers).get("payment-signature")) return paid();
      const header = b64({ x402Version: 2, resource, accepts: [entry] });
      return new Response("{}", { status: 402, headers: { "payment-required": header } });
    }) as typeof globalThis.fetch;
    return { fetch, calls };
  }

  function pay(s: ReturnType<typeof seller>, more: Record<string, unknown> = {}) {
    const asked: AnalyzeRequest[] = [];
    const result = payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch: s.fetch,
      now: () => NOW,
      guard: {
        evaluate: async (r) => {
          asked.push(r);
          return verdict();
        },
      },
      ...more,
    });
    return { result, asked };
  }

  const spent = { asset: `${CHAIN}/erc20:${USDC}`, amount: "250000", timestamp: NOW };

  it("reads the seller's receipt", async () => {
    const receipt = { success: true, transaction: "0xabc", network: CHAIN, payer: signer.address };
    const r = await pay(
      seller(() => new Response("ok", { headers: { "payment-response": b64(receipt) } })),
    ).result;
    expect(r.receipt).toEqual(receipt);
    expect(r.spend).toEqual(spent);
  });

  it("counts a payment the server then failed on: it may have been settled", async () => {
    const r = await pay(seller(() => new Response("oops", { status: 500 }))).result;
    expect(r.spend).toEqual(spent);
  });

  it("does not count a payment the server refused", async () => {
    const again = await pay(seller(() => new Response("{}", { status: 402 }))).result;
    expect(again.spend).toBeNull();
    const failed = b64({ success: false, errorReason: "insufficient_funds" });
    const r = await pay(
      seller(() => new Response("no", { headers: { "payment-response": failed } })),
    ).result;
    expect(r.spend).toBeNull();
    expect(r.receipt).toEqual({ success: false, errorReason: "insufficient_funds" });
  });

  it("hands the payment to a ledger before it is sent", async () => {
    const order: string[] = [];
    const s = seller(() => {
      order.push("sent");
      return new Response("ok");
    });
    await pay(s, { beforeSend: async () => void order.push("counted") }).result;
    expect(order).toEqual(["counted", "sent"]);
  });

  it("without a history, tells Baret it has none rather than an empty one", async () => {
    const { result, asked } = pay(seller(() => new Response("ok")));
    await result;
    expect(asked[0]?.payment).not.toHaveProperty("spendHistory");
    const withHistory = pay(
      seller(() => new Response("ok")),
      { history: [spent] },
    );
    await withHistory.result;
    expect(withHistory.asked[0]?.payment?.spendHistory).toEqual([spent]);
  });

  it("refuses a 402 for another site's resource, before asking or signing", async () => {
    const s = seller(() => new Response("ok"), { url: "https://elsewhere.example/x" });
    const { result, asked } = pay(s);
    await expect(result).rejects.toThrow(/elsewhere\.example/);
    expect(asked).toHaveLength(0);
    expect(s.calls).toHaveLength(1);
  });

  it("signs an authorization valid for ten minutes at most, whatever the 402 asks", async () => {
    entry.maxTimeoutSeconds = 10 ** 9;
    try {
      const { result, asked } = pay(seller(() => new Response("ok")));
      await result;
      const typed = (asked[0] as { request: { typedData: { message: { validBefore: string } } } })
        .request.typedData;
      expect(typed.message.validBefore).toBe(String(NOW + X402_MAX_VALIDITY_SECONDS));
    } finally {
      delete entry.maxTimeoutSeconds;
    }
  });
});

describe("payX402: payment-identifier", () => {
  const entry = { scheme: "exact", network: CHAIN, amount: "250000", payTo: PAY_TO, asset: USDC };
  const offered = {
    "payment-identifier": {
      info: { required: false },
      schema: { type: "object", properties: { id: { type: "string" } } },
    },
    other: { info: { x: 1 } },
  };

  function run(extensions: unknown, more: Record<string, unknown> = {}, status = 200) {
    const sent: Record<string, unknown>[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const header = new Headers(init?.headers).get("payment-signature");
      if (header) {
        sent.push(JSON.parse(Buffer.from(header, "base64").toString("utf8")));
        return new Response("ok", { status });
      }
      const required = { x402Version: 2, accepts: [entry], ...(extensions ? { extensions } : {}) };
      const h = Buffer.from(JSON.stringify(required)).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const result = payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
      ...more,
    });
    return { result, sent };
  }

  it("sends a fresh id when the seller offers the extension, keeping the rest as sent", async () => {
    const { result, sent } = run(offered);
    const r = await result;
    expect(r.paymentId).toMatch(/^pay_[0-9a-f]{32}$/);
    expect(sent[0]?.extensions).toEqual({
      "payment-identifier": {
        info: { required: false, id: r.paymentId },
        schema: offered["payment-identifier"].schema,
      },
      other: { info: { x: 1 } },
    });
  });

  it("reuses the id it is given, for a retry", async () => {
    const id = "pay_0123456789abcdef0123";
    const { result, sent } = run(offered, { paymentId: id });
    expect((await result).paymentId).toBe(id);
    expect(sent[0]?.extensions).toMatchObject({ "payment-identifier": { info: { id } } });
  });

  it("adds nothing for a seller that does not offer it", async () => {
    const { result, sent } = run(undefined);
    await result;
    expect(sent[0]).not.toHaveProperty("extensions");
  });

  it("tells Baret whom it paid at this site before (TB.24c)", async () => {
    const asked: unknown[] = [];
    const seen: unknown[] = [];
    const { result } = run(undefined, {
      previousPayees: async (network: string, origin: string) => {
        asked.push([network, origin]);
        return [TO];
      },
      guard: {
        evaluate: async (input: { payment?: unknown }) => {
          seen.push(input.payment);
          return verdict();
        },
      },
    });
    await result;
    expect(asked).toEqual([[CHAIN, "https://shop.example"]]);
    expect(seen[0]).toMatchObject({ previousPayees: [TO] });
  });

  it("refuses a malformed id before anything is signed", async () => {
    const { result, sent } = run(offered, { paymentId: "short" });
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(sent).toHaveLength(0);
  });

  it("does not count a payment the seller refused as a reused id (409)", async () => {
    expect((await run(offered, {}, 409).result).spend).toBeNull();
  });
});

describe("payX402: signed offers and receipts (offer-receipt)", () => {
  const seller = localSigner(`0x${"3".repeat(64)}`);
  const other = localSigner(`0x${"4".repeat(64)}`);
  const URL_ = "https://shop.example/answer";
  const entry = {
    scheme: "exact",
    network: CHAIN,
    amount: "250000",
    payTo: seller.address,
    asset: USDC,
    maxTimeoutSeconds: 60,
  };
  const terms = {
    version: 1,
    resourceUrl: URL_,
    scheme: "exact",
    network: CHAIN,
    asset: USDC,
    payTo: seller.address,
    amount: "250000",
    validUntil: NOW + 300,
  };

  async function offer(over: Partial<typeof terms> = {}, by = seller) {
    const payload = { ...terms, ...over };
    const signature = await by.signTypedData(offerReceiptTypedData("offer", payload));
    return { format: "eip712", acceptIndex: 0, payload, signature };
  }

  async function receipt(over: Record<string, unknown> = {}, by = seller) {
    const payload = {
      version: 1,
      network: CHAIN,
      resourceUrl: URL_,
      payer: signer.address,
      issuedAt: NOW,
      transaction: "0xabc",
      ...over,
    };
    const signature = await by.signTypedData(offerReceiptTypedData("receipt", payload as never));
    return { format: "eip712", payload, signature };
  }

  function run(
    offers: unknown[] | null,
    settle: Record<string, unknown> | null = null,
    more: Record<string, unknown> = {},
  ) {
    let paid = 0;
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (new Headers(init?.headers).get("payment-signature")) {
        paid += 1;
        const headers: Record<string, string> = {};
        if (settle)
          headers["payment-response"] = Buffer.from(JSON.stringify(settle)).toString("base64");
        return new Response("ok", { status: 200, headers });
      }
      const required = {
        x402Version: 2,
        accepts: [entry],
        ...(offers ? { extensions: { "offer-receipt": { info: { offers } } } } : {}),
      };
      const h = Buffer.from(JSON.stringify(required)).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const result = payX402(URL_, {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
      binding: { resolveTxt: async () => [] },
      ...more,
    });
    return { result, paid: () => paid };
  }

  it("pays a seller that signs no offers, and says so", async () => {
    expect((await run(null).result).signedOffer).toEqual({ status: "none" });
  });

  it("verifies an offer signed by the payee", async () => {
    const r = await run([await offer()]).result;
    expect(r.signedOffer).toEqual({ status: "verified", signer: seller.address, binding: "payTo" });
  });

  it("gives Baret the offer as the seller sent it, to check itself (TB.24b-2)", async () => {
    const sent = await offer();
    const evaluate = vi.fn(async (_request: AnalyzeRequest) => verdict());
    await run([sent], null, { guard: { evaluate } }).result;
    const request = evaluate.mock.calls[0]?.[0];
    expect(request?.payment?.signedOffer).toEqual(sent);
    expect(analyzeRequestSchema.safeParse(request).success).toBe(true);
    await run(null, null, { guard: { evaluate } }).result;
    expect(evaluate.mock.calls[1]?.[0].payment).not.toHaveProperty("signedOffer");
  });

  it.each([
    ["signed for another amount", () => offer({ amount: "1" })],
    ["signed by a key that is not the site's", () => offer({}, other)],
    ["expired", () => offer({ validUntil: NOW - 1 })],
    ["for another site", () => offer({ resourceUrl: "https://evil.example/answer" })],
  ])("refuses an offer %s before anything is signed", async (_name, make) => {
    const { result, paid } = run([await make()]);
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(paid()).toBe(0);
  });

  it("refuses a forged signature", async () => {
    const o = await offer();
    const { result } = run([{ ...o, signature: `0x${"1".repeat(130)}` }]);
    await expect(result).rejects.toBeInstanceOf(X402Error);
  });

  it("accepts a key the site lists in its did.json", async () => {
    const didFetch = (async (u: string | URL | Request) =>
      String(u).endsWith("/.well-known/did.json")
        ? Response.json({
            verificationMethod: [{ blockchainAccountId: `eip155:1:${other.address}` }],
          })
        : new Response(null, { status: 404 })) as typeof globalThis.fetch;
    const r = await run([await offer({}, other)], null, {
      binding: { fetch: didFetch, resolveTxt: async () => [] },
    }).result;
    expect(r.signedOffer).toMatchObject({ status: "verified", binding: "did:web" });
  });

  it("accepts a key the site lists in DNS", async () => {
    const r = await run([await offer({}, other)], null, {
      binding: {
        resolveTxt: async (name: string) =>
          name === "_controllers.shop.example"
            ? [[`v=1;controller=did:pkh:eip155:1:${other.address}`]]
            : [],
      },
    }).result;
    expect(r.signedOffer).toMatchObject({ status: "verified", binding: "dns" });
  });

  it("verifies the seller's receipt", async () => {
    const settle = {
      success: true,
      transaction: "0xabc",
      network: CHAIN,
      extensions: { "offer-receipt": { info: { receipt: await receipt() } } },
    };
    const r = await run([await offer()], settle).result;
    expect(r.signedReceipt).toEqual({
      status: "verified",
      signer: seller.address,
      binding: "payTo",
      transaction: "0xabc",
    });
  });

  it("reads the receipt's transaction on chain (TB.24d)", async () => {
    const { client } = fakeClient();
    const seen: string[] = [];
    client.receipt = async (hash) => {
      seen.push(hash);
      return { status: "success", logs: [] };
    };
    const r = await run(
      null,
      { success: true, transaction: `0x${"cd".repeat(32)}` },
      {
        wallet: evmWallet({ chain: CHAIN, signer, client }),
      },
    ).result;
    expect(seen).toEqual([`0x${"cd".repeat(32)}`]);
    expect(r.settlement).toMatchObject({ status: "mismatch" });
    expect(r.spend).not.toBeNull();
    const off = await run(
      null,
      { success: true, transaction: `0x${"cd".repeat(32)}` },
      {
        wallet: evmWallet({ chain: CHAIN, signer, client }),
        checkSettlement: false,
      },
    ).result;
    expect(off.settlement).toBeNull();
  });

  it("waits briefly for a settlement that is not mined yet (TB.24d-1)", async () => {
    const { client } = fakeClient();
    let reads = 0;
    let slept = 0;
    client.receipt = async () => (++reads < 3 ? null : { status: "reverted", logs: [] });
    const sleep = async (ms: number) => {
      slept += ms;
    };
    const go = (settlementWait: Record<string, unknown>) =>
      run(
        null,
        { success: true, transaction: `0x${"cd".repeat(32)}` },
        { wallet: evmWallet({ chain: CHAIN, signer, client }), settlementWait },
      ).result;
    expect((await go({ sleep })).settlement?.status).toBe("mismatch");
    expect([reads, slept]).toEqual([3, 2000]);
    client.receipt = async () => null;
    expect((await go({ sleep })).settlement).toEqual({ status: "pending" });
    expect(slept).toBe(7000);
    expect((await go({ sleep, timeoutMs: 0 })).settlement).toEqual({ status: "pending" });
    expect(slept).toBe(7000);
  });

  it("reports, without throwing, a receipt for another payer", async () => {
    const settle = {
      success: true,
      extensions: { "offer-receipt": { info: { receipt: await receipt({ payer: TO }) } } },
    };
    const r = await run(null, settle).result;
    expect(r.signedReceipt).toMatchObject({ status: "invalid" });
    expect(r.spend).not.toBeNull();
  });
});

describe("payX402: JWS offers and receipts (TB.24b-1)", () => {
  const URL_ = "https://shop.example/answer";
  const entry = { scheme: "exact", network: CHAIN, amount: "250000", payTo: PAY_TO, asset: USDC };
  const terms = {
    version: 1,
    resourceUrl: URL_,
    scheme: "exact",
    network: CHAIN,
    asset: USDC,
    payTo: PAY_TO,
    amount: "250000",
    validUntil: NOW + 300,
  };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

  async function keys() {
    const { generateKeyPairSync } = await import("node:crypto");
    const k1 = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
    const ed = generateKeyPairSync("ed25519");
    return {
      k1: { priv: k1.privateKey, jwk: k1.publicKey.export({ format: "jwk" }) },
      ed: { priv: ed.privateKey, jwk: ed.publicKey.export({ format: "jwk" }) },
    };
  }

  async function jws(
    alg: "ES256K" | "EdDSA",
    kid: string,
    priv: import("node:crypto").KeyObject,
    claims: unknown,
  ) {
    const { sign } = await import("node:crypto");
    const input = `${b64({ alg, kid })}.${b64(claims)}`;
    const sig =
      alg === "EdDSA"
        ? sign(null, Buffer.from(input), priv)
        : sign("sha256", Buffer.from(input), { key: priv, dsaEncoding: "ieee-p1363" });
    return `${input}.${sig.toString("base64url")}`;
  }

  function run(
    offer: string,
    binding: Record<string, unknown>,
    settle: Record<string, unknown> | null = null,
  ) {
    let paid = 0;
    const fetch = (async (_u: string | URL | Request, init?: RequestInit) => {
      if (new Headers(init?.headers).get("payment-signature")) {
        paid += 1;
        const headers: Record<string, string> = {};
        if (settle)
          headers["payment-response"] = Buffer.from(JSON.stringify(settle)).toString("base64");
        return new Response("ok", { headers });
      }
      const required = {
        x402Version: 2,
        accepts: [entry],
        extensions: {
          "offer-receipt": { info: { offers: [{ format: "jws", signature: offer }] } },
        },
      };
      const h = Buffer.from(JSON.stringify(required)).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const result = payX402(URL_, {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
      binding: { resolveTxt: async () => [], ...binding },
      checkSettlement: false,
    });
    return { result, paid: () => paid };
  }

  const didDoc = (kid: string, jwk: unknown) =>
    (async (u: string | URL | Request) =>
      String(u) === "https://shop.example/.well-known/did.json"
        ? Response.json({ verificationMethod: [{ id: kid, publicKeyJwk: jwk }] })
        : new Response(null, { status: 404 })) as typeof globalThis.fetch;

  it("verifies an ES256K offer whose key is in the site's did.json", async () => {
    const { k1 } = await keys();
    const kid = "did:web:shop.example#key-1";
    const r = await run(await jws("ES256K", kid, k1.priv, terms), { fetch: didDoc(kid, k1.jwk) })
      .result;
    expect(r.signedOffer).toEqual({ status: "verified", signer: kid, binding: "did:web" });
  });

  it("verifies an EdDSA offer whose did:jwk the site's DNS lists", async () => {
    const { ed } = await keys();
    const did = `did:jwk:${b64(ed.jwk)}`;
    const r = await run(await jws("EdDSA", `${did}#0`, ed.priv, terms), {
      resolveTxt: async (n: string) =>
        n === "_controllers.shop.example" ? [[`v=1;controller=${did}`]] : [],
    }).result;
    expect(r.signedOffer).toMatchObject({ status: "verified", binding: "dns" });
  });

  it.each([
    ["a key of another domain", "did:web:evil.example#key-1", false],
    ["a key the site does not list", "did:web:shop.example#key-2", false],
    ["a payload changed after signing", "did:web:shop.example#key-1", true],
  ])("refuses an offer signed with %s, before paying", async (_n, kid, tamper) => {
    const { k1 } = await keys();
    let offer = await jws("ES256K", kid, k1.priv, terms);
    if (tamper) {
      const [h, , s] = offer.split(".");
      offer = `${h}.${b64({ ...terms, validUntil: NOW + 301 })}.${s}`;
    }
    const { result, paid } = run(offer, { fetch: didDoc("did:web:shop.example#key-1", k1.jwk) });
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(paid()).toBe(0);
  });

  it("verifies a JWS receipt", async () => {
    const { k1 } = await keys();
    const kid = "did:web:shop.example#key-1";
    const receipt = await jws("ES256K", kid, k1.priv, {
      version: 1,
      network: CHAIN,
      resourceUrl: URL_,
      payer: signer.address,
      issuedAt: NOW,
      transaction: "0xabc",
    });
    const settle = {
      success: true,
      extensions: { "offer-receipt": { info: { receipt: { format: "jws", signature: receipt } } } },
    };
    const r = await run(
      await jws("ES256K", kid, k1.priv, terms),
      { fetch: didDoc(kid, k1.jwk) },
      settle,
    ).result;
    expect(r.signedReceipt).toEqual({
      status: "verified",
      signer: kid,
      binding: "did:web",
      transaction: "0xabc",
    });
  });
});

describe("payX402: upto (TB.24e)", () => {
  const FACILITATOR = "0x3333333333333333333333333333333333333333";
  const upto = {
    scheme: "upto",
    network: CHAIN,
    amount: "500000",
    payTo: PAY_TO,
    asset: USDC,
    maxTimeoutSeconds: 60,
    extra: { facilitatorAddress: FACILITATOR },
  };

  function run(settle: Record<string, unknown> | null, more: Record<string, unknown> = {}) {
    const sent: Record<string, unknown>[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const header = new Headers(init?.headers).get("payment-signature");
      if (header) {
        sent.push(JSON.parse(Buffer.from(header, "base64").toString("utf8")));
        const headers: Record<string, string> = {};
        if (settle)
          headers["payment-response"] = Buffer.from(JSON.stringify(settle)).toString("base64");
        return new Response("ok", { status: 200, headers });
      }
      const h = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [upto] })).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const result = payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
      checkSettlement: false,
      ...more,
    });
    return { result, sent };
  }

  it("does not sign a ceiling the caller did not bound", async () => {
    const { result, sent } = run(null);
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(sent).toHaveLength(0);
  });

  it("refuses a ceiling above the caller's bound", async () => {
    await expect(run(null, { maxAmount: 499_999n }).result).rejects.toBeInstanceOf(X402Error);
  });

  it("signs the ceiling through Permit2 and counts what the seller charged", async () => {
    const { result, sent } = run(
      { success: true, transaction: "0xabc", amount: "120000" },
      {
        maxAmount: 500_000n,
      },
    );
    const r = await result;
    expect(r.requirements?.scheme).toBe("upto");
    expect(sent[0]?.payload).toMatchObject({
      permit2Authorization: { from: signer.address, permitted: { amount: "500000" } },
    });
    expect(r.spend?.amount).toBe("120000");
  });

  it("counts the ceiling when the seller says nothing, or claims more than it", async () => {
    expect((await run({ success: true }, { maxAmount: 500_000n }).result).spend?.amount).toBe(
      "500000",
    );
    const over = run({ success: true, amount: "900000" }, { maxAmount: 500_000n });
    const claimed = await over.result;
    expect(claimed.spend?.amount).toBe("500000");
    expect(claimed.overclaimed).toBe("900000");
  });
});

describe("payX402: redirects (TB.24j)", () => {
  const entry = { scheme: "exact", network: CHAIN, amount: "250000", payTo: PAY_TO, asset: USDC };
  const required = () =>
    new Response("{}", {
      status: 402,
      headers: {
        "payment-required": Buffer.from(
          JSON.stringify({ x402Version: 2, accepts: [entry] }),
        ).toString("base64"),
      },
    });
  const at = (res: Response, url: string) => {
    Object.defineProperty(res, "url", { value: url });
    return res;
  };
  const wallet = () => evmWallet({ chain: CHAIN, signer, client: fakeClient().client });

  function run(paid: (url: string, init?: RequestInit) => Response, first?: () => Response) {
    const calls: { url: string; paid: boolean; redirect?: RequestRedirect }[] = [];
    const fetch = (async (u: string | URL | Request, init?: RequestInit) => {
      const url = String(u);
      const isPaid = new Headers(init?.headers).has("payment-signature");
      calls.push({ url, paid: isPaid, ...(init?.redirect ? { redirect: init.redirect } : {}) });
      return isPaid ? paid(url, init) : (first?.() ?? required());
    }) as typeof globalThis.fetch;
    const result = payX402("https://shop.example/answer", {
      wallet: wallet(),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
    });
    return { result, calls };
  }

  it("refuses a 402 that a redirect brought from another site", async () => {
    const { result, calls } = run(
      () => new Response("ok"),
      () => at(required(), "https://evil.example/pay"),
    );
    await expect(result).rejects.toBeInstanceOf(X402Error);
    expect(calls.filter((c) => c.paid)).toHaveLength(0);
  });

  it("follows a redirect on the same site with the payment", async () => {
    const { result, calls } = run((url) =>
      url.endsWith("/answer")
        ? new Response(null, { status: 302, headers: { location: "/answer/v2" } })
        : new Response("ok"),
    );
    expect((await result).response.status).toBe(200);
    expect(calls.filter((c) => c.paid).map((c) => [c.url, c.redirect])).toEqual([
      ["https://shop.example/answer", "manual"],
      ["https://shop.example/answer/v2", "manual"],
    ]);
  });

  it("does not carry the payment to another site, and still counts it", async () => {
    const { result, calls } = run(
      () => new Response(null, { status: 307, headers: { location: "https://evil.example/x" } }),
    );
    const r = await result;
    expect(r.response.status).toBe(307);
    expect(calls.some((c) => c.url.startsWith("https://evil.example"))).toBe(false);
    expect(r.spend).not.toBeNull();
  });

  it("stops after three redirects", async () => {
    const { result, calls } = run(
      () => new Response(null, { status: 302, headers: { location: "/loop" } }),
    );
    expect((await result).response.status).toBe(302);
    expect(calls.filter((c) => c.paid)).toHaveLength(4);
  });
});

describe("payX402: which entry it pays (TB.24h)", () => {
  const USDT = "0x00000000000000000000000000000000000000d7";
  const entry = (amount: string, asset = USDC, extra: Record<string, unknown> = {}) => ({
    scheme: "exact",
    network: CHAIN,
    amount,
    payTo: PAY_TO,
    asset,
    maxTimeoutSeconds: 60,
    extra,
  });

  async function paid(accepts: unknown[], more: Record<string, unknown> = {}) {
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (new Headers(init?.headers).get("payment-signature")) return new Response("ok");
      const h = Buffer.from(JSON.stringify({ x402Version: 2, accepts })).toString("base64");
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const r = await payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      guard: { evaluate: async () => verdict() },
      ...more,
    });
    return r.requirements;
  }

  it("pays the cheapest entry in the seller's first asset, not the first entry", async () => {
    const r = await paid([entry("300"), entry("1", USDT), entry("200")]);
    expect(r?.amount).toBe("200");
    expect(r?.asset).toContain(USDC);
  });

  it("pays in the caller's preferred asset when the seller takes it", async () => {
    const usdt = `${CHAIN}/erc20:${USDT}`;
    const r = await paid([entry("300"), entry("400", USDT)], {
      assets: [`${CHAIN}/erc20:0x0000000000000000000000000000000000000001`, usdt],
    });
    expect(r?.asset.toLowerCase()).toBe(usdt.toLowerCase());
  });

  it("pays in the asset the owner's policy names (TB.24h-2)", async () => {
    const both = [entry("300"), entry("400", USDT)];
    const reader = (allowedAssets: string[] | null) => ({
      assets: "policy",
      policyReader: {
        keyPolicy: async () => ({ chain: CHAIN, bound: allowedAssets !== null, allowedAssets }),
      },
    });
    expect((await paid(both, reader([`${CHAIN}/erc20:${USDT}`])))?.amount).toBe("400");
    expect((await paid(both, reader(null)))?.amount).toBe("300");
    await expect(paid(both, reader([]))).rejects.toBeInstanceOf(X402Error);
    const failing = (code: string) => ({
      assets: "policy",
      policyReader: {
        keyPolicy: async () => {
          throw new GuardUnreachableError("no", 400, { body: { error: { code } } });
        },
      },
    });
    expect((await paid(both, failing("managed_key_required")))?.amount).toBe("300");
    await expect(paid(both, failing("store_unavailable"))).rejects.toBeInstanceOf(
      GuardUnreachableError,
    );
  });

  it("refuses when the seller takes none of the caller's assets", async () => {
    await expect(
      paid([entry("300")], { assets: [`${CHAIN}/erc20:${USDT}`] }),
    ).rejects.toBeInstanceOf(X402Error);
  });

  it("pays plain exact before exact through Permit2, whatever the price", async () => {
    const permit2 = entry("100", USDC, { assetTransferMethod: "permit2" });
    expect((await paid([permit2, entry("300")]))?.amount).toBe("300");
    expect((await paid([permit2]))?.amount).toBe("100");
  });

  it("skips an entry that settles before serving, unless allowed", async () => {
    const upfront = entry("100", USDC, { paymentFlow: "upfront" });
    expect((await paid([upfront, entry("300")]))?.amount).toBe("300");
    expect((await paid([upfront, entry("300")], { allowUpfront: true }))?.amount).toBe("100");
    await expect(paid([upfront])).rejects.toBeInstanceOf(X402Error);
  });
});

describe("SpendLedger", () => {
  const dir = mkdtempSync(join(tmpdir(), "baret-ledger-"));
  const A = `${CHAIN}:${signer.address}`;
  const rec = (timestamp: number, amount = "1") => ({
    asset: `${CHAIN}/erc20:${USDC}`,
    amount,
    timestamp,
  });

  it("starts empty, keeps a day per account, and takes back one record", async () => {
    const ledger = new SpendLedger(join(dir, "a", "spend.json"));
    expect(await ledger.history(A, NOW)).toEqual([]);
    await ledger.add(A, rec(NOW - 90_000));
    await ledger.add(A, rec(NOW - 10, "2"));
    await ledger.add(A, rec(NOW, "3"));
    await ledger.add("eip155:1:0xother", rec(NOW, "9"));
    expect((await ledger.history(A, NOW)).map((r) => r.amount)).toEqual(["2", "3"]);
    await ledger.remove(A, rec(NOW, "3"));
    expect((await ledger.history(A, NOW)).map((r) => r.amount)).toEqual(["2"]);
    expect(statSync(join(dir, "a", "spend.json")).mode & 0o077).toBe(0);
  });

  it("counts a retried payment once, and gives Baret only the payment fields", async () => {
    const ledger = new SpendLedger(join(dir, "b", "spend.json"));
    const paid = { ...rec(NOW, "5"), paymentId: "pay_aaaaaaaaaaaaaaaa" };
    expect(await ledger.add(A, paid)).toBe(true);
    expect(await ledger.add(A, { ...paid, timestamp: NOW + 30 })).toBe(false);
    expect(await ledger.history(A, NOW + 30)).toEqual([rec(NOW, "5")]);
  });

  it("remembers whom each account paid at each site, beyond a day", async () => {
    const ledger = new SpendLedger(join(dir, "p", "spend.json"));
    await ledger.addPayee(A, CHAIN, "https://shop.example", PAY_TO);
    await ledger.addPayee(A, CHAIN, "https://shop.example", PAY_TO.toLowerCase());
    await ledger.add(A, rec(NOW + 3 * 86_400, "1"));
    expect(await ledger.payees(A, CHAIN, "https://shop.example")).toEqual([PAY_TO.toLowerCase()]);
    expect(await ledger.payees(A, "eip155:1", "https://shop.example")).toEqual([]);
    expect(await ledger.payees(A, CHAIN, "https://other.example")).toEqual([]);
  });

  it("keeps what came back for a payment, one entry per payment id", async () => {
    const ledger = new SpendLedger(join(dir, "r", "spend.json"));
    const proof = {
      paymentId: "pay_aaaaaaaaaaaaaaaa",
      url: "https://shop.example/answer",
      network: CHAIN,
      payTo: PAY_TO,
      ...rec(NOW, "5"),
      transaction: null,
      settlement: "pending",
      overclaimed: null,
      signedReceipt: null,
    };
    await ledger.addProof(A, proof);
    await ledger.addProof(A, { ...proof, settlement: "confirmed" });
    await ledger.add(A, rec(NOW + 3 * 86_400));
    expect(await ledger.proofs(A)).toEqual([{ ...proof, settlement: "confirmed" }]);
    expect(await ledger.proofs("eip155:1:0xother")).toEqual([]);
  });

  it("refuses a file it cannot read instead of counting from zero", async () => {
    const path = join(dir, "bad.json");
    writeFileSync(path, "{ not json");
    await expect(new SpendLedger(path).history(A, NOW)).rejects.toThrow();
    writeFileSync(path, JSON.stringify({ version: 1, accounts: { [A]: [{ amount: "x" }] } }));
    await expect(new SpendLedger(path).history(A, NOW)).rejects.toThrow(/not a payment/);
  });
});

describe("the Permit2 approval for x402 upto (TB.24e-1)", () => {
  const AMOUNT = 5_000_000n;
  const approval = permit2Approval(CHAIN, USDC, AMOUNT);
  const expected = { ...approval, amount: AMOUNT };
  const allowance = (over: Record<string, unknown> = {}) => ({
    owner: `${CHAIN}:${signer.address}`,
    spender: approval.spender,
    asset: { id: approval.asset, kind: "fungible" as const, symbol: "USDC", decimals: 6 },
    amount: AMOUNT.toString(),
    unlimited: false,
    scope: "token" as const,
    via: "transaction" as const,
    expiresAt: null,
    ...over,
  });
  const granted = {
    code: "APPROVAL_GRANTED" as const,
    severity: "low" as const,
    values: {},
    blocking: false,
  };
  const caution = (allowances: unknown[], findings: unknown[] = [granted]) =>
    verdict({ decision: "caution", findings, allowances } as Partial<Verdict>);

  it("approves the token to Permit2 for a bounded amount, never unlimited", () => {
    expect(approval.call.to).toBe(USDC);
    expect(approval.call.data?.slice(0, 10)).toBe("0x095ea7b3");
    expect(approval.spender.toLowerCase()).toBe(
      `${CHAIN}:0x000000000022d473030f116ddee9f6b43ac78ba3`,
    );
    expect(() => permit2Approval(CHAIN, USDC, 2n ** 96n)).toThrow(/bounded/);
  });

  it("accepts a Caution only when Baret saw exactly this approval", () => {
    expect(approvalMismatch(caution([allowance()]), expected)).toBeNull();
    expect(approvalMismatch(verdict(), expected)).toBeNull();
    expect(approvalMismatch(caution([allowance({ amount: "6000000" })]), expected)).toMatch(
      /6000000/,
    );
    expect(approvalMismatch(caution([allowance({ unlimited: true })]), expected)).toMatch(
      /unlimited/,
    );
    expect(approvalMismatch(caution([allowance({ spender: `${CHAIN}:${TO}` })]), expected)).toMatch(
      /is to/,
    );
    expect(approvalMismatch(caution([allowance(), allowance()]), expected)).toMatch(/exactly one/);
    expect(
      approvalMismatch(
        caution([allowance()], [granted, { ...granted, code: "REPUTATION_FRESH_ACCOUNT" }]),
        expected,
      ),
    ).toMatch(/REPUTATION_FRESH_ACCOUNT/);
  });

  it("the CLI refuses a missing or unlimited amount, and a chain without it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const env = { BARET_AGENT_PRIVATE_KEY: KEY };
    expect(await main(["approve-permit2", "--token", USDC], env)).toBe(2);
    expect(
      await main(["approve-permit2", "--token", USDC, "--amount", (2n ** 96n).toString()], env),
    ).toBe(2);
    expect(
      await main(["approve-permit2", "--token", USDC, "--amount", "1"], {
        BARET_CHAIN: "stellar:testnet",
        BARET_AGENT_PRIVATE_KEY: Keypair.random().secret(),
      }),
    ).toBe(2);
    expect(err.mock.calls.flat().join(" ")).toMatch(/whole number[\s\S]*bounded[\s\S]*no Permit2/);
    err.mockRestore();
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

describe("payX402: owner approval (TB.24g-1)", () => {
  const entry = {
    scheme: "exact",
    network: CHAIN,
    amount: "5000000",
    payTo: PAY_TO,
    asset: USDC,
    maxTimeoutSeconds: 60,
    extra: { name: "USDC", version: "2" },
  };
  const ID = "6f1c2a52-6a54-4f3e-9d0b-5d0a0f6b9e11";
  const WAITING = verdict({
    decision: "blocked",
    findings: [{ code: "X402_APPROVAL_REQUIRED", severity: "medium", values: {}, blocking: true }],
  });
  const view = (status: string) => ({
    id: ID,
    status,
    expiresAt: "2027-01-15T08:15:00.000Z",
    terms: {
      chain: CHAIN,
      asset: USDC,
      payTo: PAY_TO,
      amount: "5000000",
      origin: "",
      scheme: "exact",
    },
  });

  function run(opts: {
    first?: Verdict;
    statuses?: (string | Error)[];
    open?: Error;
    more?: Record<string, unknown>;
  }) {
    const sent: unknown[] = [];
    const asked: AnalyzeRequest[] = [];
    const reads: string[] = [];
    let required = 0;
    let opened = 0;
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const header = new Headers(init?.headers).get("payment-signature");
      if (header) {
        sent.push(header);
        return new Response("ok", { status: 200 });
      }
      required++;
      const h = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [entry] })).toString(
        "base64",
      );
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    }) as typeof globalThis.fetch;
    const statuses = [...(opts.statuses ?? ["approved"])];
    const result = payX402("https://shop.example/answer", {
      wallet: evmWallet({ chain: CHAIN, signer, client: fakeClient().client }),
      fetch,
      now: () => NOW,
      checkSettlement: false,
      guard: {
        evaluate: async (r) => {
          asked.push(analyzeRequestSchema.parse(r));
          return r.payment?.approval === ID ? verdict() : (opts.first ?? WAITING);
        },
      },
      approver: {
        requestApproval: async () => {
          opened++;
          if (opts.open) throw opts.open;
          return view("pending") as never;
        },
        approval: async (id) => {
          reads.push(id);
          const next = statuses.shift() ?? "pending";
          if (next instanceof Error) throw next;
          return view(next) as never;
        },
      },
      waitApproval: { pollMs: 1_000, timeoutMs: 5_000, sleep: async () => {} },
      ...opts.more,
    });
    return { result, sent, asked, reads, counts: () => ({ required, opened }) };
  }

  it("asks the owner, waits, then reads the 402 again and pays it with the approval", async () => {
    const { result, sent, asked, reads, counts } = run({
      statuses: [new Error("down"), "pending", "approved"],
    });
    const r = await result;
    expect(r.response.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(reads).toEqual([ID, ID, ID]);
    expect(counts()).toEqual({ required: 2, opened: 1 });
    expect(asked.map((a) => a.payment?.approval)).toEqual([undefined, ID]);
  });

  it("signs nothing when the owner rejects or the approval expires", async () => {
    for (const status of ["rejected", "expired"]) {
      const { result, sent } = run({ statuses: [status] });
      await expect(result).rejects.toMatchObject({ outcome: status, approvalId: ID });
      expect(sent).toHaveLength(0);
    }
  });

  it("gives up after the wait with the id, still unpaid", async () => {
    const { result, sent, reads } = run({ statuses: [] });
    await expect(result).rejects.toBeInstanceOf(X402ApprovalError);
    await expect(result).rejects.toMatchObject({ outcome: "timeout", approvalId: ID });
    expect(reads).toHaveLength(5);
    expect(sent).toHaveLength(0);
  });

  it("signs nothing when the owner cannot be asked", async () => {
    const { result, sent } = run({ open: new GuardUnreachableError("Baret answered 503", 503) });
    await expect(result).rejects.toMatchObject({ outcome: "unavailable", approvalId: null });
    expect(sent).toHaveLength(0);
  });

  it("does not ask when something else blocks too, or when the caller does not wait", async () => {
    const both = verdict({
      decision: "blocked",
      findings: [...WAITING.findings, ...BLOCKED.findings],
    });
    const other = run({ first: both });
    await expect(other.result).rejects.toBeInstanceOf(GuardBlockedError);
    expect(other.counts().opened).toBe(0);

    const caution = verdict({
      decision: "blocked",
      findings: [...WAITING.findings, ...CAUTION.findings],
    });
    const noCaution = run({ first: caution });
    await expect(noCaution.result).rejects.toBeInstanceOf(GuardBlockedError);
    expect(noCaution.counts().opened).toBe(0);

    const plain = run({ more: { waitApproval: undefined } });
    await expect(plain.result).rejects.toBeInstanceOf(GuardBlockedError);
    expect(plain.counts().opened).toBe(0);
  });

  it("pays with an approval the owner granted earlier, without asking again", async () => {
    const { result, sent, counts } = run({ more: { approval: ID, waitApproval: undefined } });
    expect((await result).response.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(counts()).toEqual({ required: 1, opened: 0 });
  });
});

describe("baret x402: owner approval (TB.24g-1)", () => {
  const ID = "6f1c2a52-6a54-4f3e-9d0b-5d0a0f6b9e11";
  const entry = {
    scheme: "exact",
    network: CHAIN,
    amount: "5000000",
    payTo: PAY_TO,
    asset: USDC,
    maxTimeoutSeconds: 60,
    extra: { name: "USDC", version: "2" },
  };

  async function cli(args: string[], more: string[][] = []) {
    const paid: string[] = [];
    const later = Math.floor(Date.now() / 1000) + 60;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u === "https://baret.test/v1/approvals") {
        return Response.json({ error: { code: "approval_unavailable" } }, { status: 503 });
      }
      if (u.startsWith("https://baret.test/v1/key/policy?")) {
        return Response.json({ chain: CHAIN, bound: false, allowedAssets: null });
      }
      if (u === "https://baret.test/v1/analyze") {
        const body = JSON.parse(String(init?.body));
        return Response.json(
          body.payment?.approval === ID
            ? verdict({ expiresAt: later })
            : verdict({
                expiresAt: later,
                decision: "blocked",
                findings: [
                  {
                    code: "X402_APPROVAL_REQUIRED",
                    severity: "medium",
                    values: {},
                    blocking: true,
                  },
                ],
              }),
        );
      }
      const header = new Headers(init?.headers).get("payment-signature");
      if (header) {
        paid.push(header);
        return new Response("ok", { status: 200 });
      }
      const h = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [entry] })).toString(
        "base64",
      );
      return new Response("{}", { status: 402, headers: { "payment-required": h } });
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const env = {
        BARET_AGENT_PRIVATE_KEY: KEY,
        BARET_API_URL: "https://baret.test",
        BARET_API_KEY: "k1",
        BARET_SPEND_LEDGER: join(mkdtempSync(join(tmpdir(), "baret-")), "spend.json"),
      };
      const code = await main(["x402", "https://shop.example/answer", ...args], env);
      for (const command of more) await main(command, env);
      return { code, paid, printed: log.mock.calls.map((c) => JSON.parse(String(c[0]))) };
    } finally {
      log.mockRestore();
      err.mockRestore();
      vi.unstubAllGlobals();
    }
  }

  it("exits 1, unpaid, when the owner cannot be asked", async () => {
    const r = await cli(["--wait-approval"]);
    expect(r.code).toBe(1);
    expect(r.paid).toHaveLength(0);
    expect(r.printed).toEqual([{ refused: "owner", outcome: "unavailable", approval: null }]);
  });

  it("pays with an approval given by id, and keeps what came back (TB.24d-1)", async () => {
    const r = await cli(["--approval", ID], [["receipts"]]);
    expect(r.code).toBe(0);
    expect(r.paid).toHaveLength(1);
    expect(r.printed[1]).toMatchObject([
      { paymentId: r.printed[0].paymentId, payTo: PAY_TO, amount: "5000000", settlement: null },
    ]);
  });

  it("pays only in the assets given with --asset (TB.24h-1)", async () => {
    const usdc = await cli(["--approval", ID, "--asset", `${CHAIN}/erc20:${USDC}`]);
    expect(usdc.code).toBe(0);
    const other = await cli(["--approval", ID, "--asset", `${CHAIN}/erc20:${TO}`]);
    expect([other.code, other.paid.length]).toEqual([2, 0]);
    expect((await cli(["--asset", "USDC"])).code).toBe(2);
  });
});
