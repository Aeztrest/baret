import { getChain } from "@baret/chains";
import { decodeFunctionData, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { effectsFromTypedData, x402Permit2Contracts } from "../engine/analysis/effects.js";
import { evmRequestSchema } from "../engine/request.js";
import {
  chainIdOf,
  type EvmChainClient,
  type EvmReceipt,
  evmSettlement,
  evmWallet,
  localSigner,
  PAYMENT_GUARD_ABI,
  paymentGuardPay,
  uptoContracts,
  x402Authorization,
  x402Offer,
  x402Payload,
} from "./index.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3";

describe("EVM wallet", () => {
  it("reads the chain id from CAIP-2 and refuses another family", () => {
    expect(chainIdOf("eip155:10143")).toBe(10143);
    expect(() => chainIdOf("stellar:pubnet")).toThrow();
  });

  it("picks the exact entry for this chain, by CAIP-2 or v1 name, v1 or v2 amount", () => {
    const entry = { scheme: "exact", payTo: PAY_TO, asset: USDC };
    const accepts = [
      { ...entry, network: "eip155:8453", maxAmountRequired: "1" },
      { ...entry, scheme: "upto", network: "eip155:10143", maxAmountRequired: "2" },
      { ...entry, network: "monad-testnet", amount: "3" },
    ];
    expect(x402Offer("eip155:10143", accepts)?.requirements).toEqual({
      scheme: "exact",
      network: "eip155:10143",
      payTo: PAY_TO,
      asset: `eip155:10143/erc20:${USDC}`,
      amount: "3",
    });
    expect(x402Offer("eip155:1", accepts)).toBeNull();
    expect(x402Offer("eip155:8453", [{ ...entry, network: "base", amount: "1.5" }])).toBeNull();
  });

  it("encodes PaymentGuard.pay with the reference's hash", () => {
    const call = paymentGuardPay({ vault: USDC, merchant: PAY_TO, amount: 7n, reference: "inv-1" });
    const { functionName, args } = decodeFunctionData({
      abi: PAYMENT_GUARD_ABI,
      data: call.data ?? "0x",
    });
    expect(functionName).toBe("pay");
    expect(args).toEqual([PAY_TO, 7n, keccak256(stringToHex("inv-1"))]);
  });
});

describe("x402 settlement on chain (TB.24d)", () => {
  const TOKEN = "0x534b2f3A21130d7a60830c2Df862319e593943A3";
  const PAYER = "0x1111111111111111111111111111111111111111";
  const PAY_TO = "0x2222222222222222222222222222222222222222";
  const TX = `0x${"ab".repeat(32)}`;
  const req = {
    scheme: "exact" as const,
    network: "eip155:10143",
    payTo: PAY_TO,
    asset: `eip155:10143/erc20:${TOKEN}`,
    amount: "250000",
  };
  const topic = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as const;
  const transfer = (from: string, to: string, value: bigint, token = TOKEN) => ({
    address: token as `0x${string}`,
    topics: [keccak256(stringToHex("Transfer(address,address,uint256)")), topic(from), topic(to)],
    data: `0x${value.toString(16).padStart(64, "0")}` as `0x${string}`,
  });
  const client = (r: EvmReceipt | null | Error): EvmChainClient => ({
    prepare: async () => {
      throw new Error("unused");
    },
    send: async () => "0x",
    receipt: async () => {
      if (r instanceof Error) throw r;
      return r;
    },
  });
  const check = (r: EvmReceipt | null | Error, tx = TX) =>
    evmSettlement(client(r), PAYER, req as never, tx);

  it("confirms a transaction that moved exactly the amount to payTo", async () => {
    expect(await check({ status: "success", logs: [transfer(PAYER, PAY_TO, 250_000n)] })).toEqual({
      status: "confirmed",
      amount: "250000",
    });
  });

  it("names the facilitator that settled, when it is a known one (TB.24d-2)", async () => {
    const logs = [transfer(PAYER, PAY_TO, 250_000n)];
    const coinbase = "0x8F5cb67b49555E614892b7233CFdDEBFB746E531";
    expect(await check({ status: "success", from: coinbase, logs })).toEqual({
      status: "confirmed",
      amount: "250000",
      settledBy: { account: coinbase, facilitator: "Coinbase" },
    });
    expect(await check({ status: "success", from: PAY_TO, logs: [] })).toMatchObject({
      status: "mismatch",
      settledBy: { account: PAY_TO, facilitator: null },
    });
  });

  it.each([
    ["moved more", [transfer(PAYER, PAY_TO, 300_000n)]],
    [
      "paid someone else",
      [transfer(PAYER, "0x3333333333333333333333333333333333333333", 250_000n)],
    ],
    [
      "moved another token",
      [transfer(PAYER, PAY_TO, 250_000n, "0x4444444444444444444444444444444444444444")],
    ],
    ["moved nothing", []],
  ])("reports a transaction that %s", async (_n, logs) => {
    expect((await check({ status: "success", logs })).status).toBe("mismatch");
  });

  it("upto: confirms a charge up to the ceiling that matches the seller's word", async () => {
    const r = { status: "success" as const, logs: [transfer(PAYER, PAY_TO, 100_000n)] };
    const up = { ...req, scheme: "upto" };
    const c = client(r);
    expect(await evmSettlement(c, PAYER, up as never, TX, "100000")).toEqual({
      status: "confirmed",
      amount: "100000",
    });
    expect((await evmSettlement(c, PAYER, up as never, TX, "90000")).status).toBe("mismatch");
    const over = client({ status: "success", logs: [transfer(PAYER, PAY_TO, 300_000n)] });
    expect((await evmSettlement(over, PAYER, up as never, TX)).status).toBe("mismatch");
  });

  it("reports a reverted transaction, a missing one as pending, a non-hash and an RPC error", async () => {
    expect((await check({ status: "reverted", logs: [] })).status).toBe("mismatch");
    expect(await check(null)).toEqual({ status: "pending" });
    expect((await check(null, "settled")).status).toBe("mismatch");
    expect((await check(new Error("429"))).status).toBe("unavailable");
  });
});

describe("x402 upto (TB.24e)", () => {
  const BASE = "eip155:8453";
  const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const PAYER = "0x1111111111111111111111111111111111111111";
  const PAY_TO = "0x2222222222222222222222222222222222222222";
  const FACILITATOR = "0x3333333333333333333333333333333333333333";
  const upto = {
    scheme: "upto",
    network: BASE,
    amount: "5000000",
    asset: USDC,
    payTo: PAY_TO,
    maxTimeoutSeconds: 3600,
    extra: { facilitatorAddress: FACILITATOR, name: "USDC", version: "2" },
  };
  const exact = { ...upto, scheme: "exact", amount: "1000" };

  it("takes upto only when allowed, exact first, and only with a facilitator", () => {
    expect(x402Offer(BASE, [upto])).toBeNull();
    expect(x402Offer(BASE, [upto], { upto: true })?.requirements.scheme).toBe("upto");
    expect(x402Offer(BASE, [upto, exact], { upto: true })?.requirements.scheme).toBe("exact");
    expect(x402Offer(BASE, [{ ...upto, extra: {} }], { upto: true })).toBeNull();
    const eip3009 = (chain: string, extra: Record<string, unknown> = {}) =>
      x402Offer(
        chain as typeof BASE,
        [
          {
            ...upto,
            network: chain,
            extra: { ...upto.extra, assetTransferMethod: "eip3009", ...extra },
          },
        ],
        { upto: true },
      );
    expect(eip3009(BASE)?.requirements.facilitatorAddress).toBe(FACILITATOR);
    // No proxy on this chain; no token domain to sign for.
    expect(eip3009("eip155:10")).toBeNull();
    expect(eip3009(BASE, { version: undefined })).toBeNull();
    expect(uptoContracts(BASE)?.proxy).toBe("0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002");
  });

  it("pays exact through Permit2 when the entry asks for it, and no method it cannot sign (TB.3f)", () => {
    const by = (assetTransferMethod: string) => ({
      ...exact,
      extra: { ...exact.extra, assetTransferMethod },
    });
    expect(x402Offer(BASE, [by("erc7710")])).toBeNull();
    expect(x402Offer(BASE, [by("transaction-proof")])).toBeNull();
    expect(x402Offer(BASE, [by("eip3009")])).not.toBeNull();
    const offer = x402Offer(BASE, [by("permit2")]);
    if (!offer) throw new Error("no offer");
    const auth = x402Authorization(BASE, PAYER, offer, 1_800_000_000);
    const request = evmRequestSchema.parse(auth.request);
    const chain = getChain(BASE);
    if (request.kind !== "typed-data" || !chain) throw new Error("not typed data");
    const effects = effectsFromTypedData(request.typedData, 8453, x402Permit2Contracts(chain));
    expect(effects.x402Permit2).toMatchObject({ scheme: "exact", facilitator: null });
    expect(effects.transfers).toEqual([
      { token: USDC, from: PAYER, to: PAY_TO, amount: 1000n, nft: false },
    ]);
  });

  it("signs a ceiling to the EIP-3009 proxy and reads what it settled (TB.24e-2)", async () => {
    const entry = { ...upto, extra: { ...upto.extra, assetTransferMethod: "eip3009" } };
    const offer = x402Offer(BASE, [entry], { upto: true });
    if (!offer) throw new Error("no offer");
    const PROXY = "0x4020ddd34dA855d0f7C1ab62f92C304015840006";
    const signer = localSigner(`0x${"1".repeat(64)}`);
    const word = (hex: string) => hex.replace("0x", "").toLowerCase().padStart(64, "0");
    let settledTo = PAY_TO;
    const wallet = evmWallet({
      chain: BASE,
      signer,
      client: {
        prepare: async () => ({}),
        send: async () => "0x",
        receipt: async () => ({
          status: "success",
          logs: [
            {
              address: PROXY,
              topics: [
                keccak256(stringToHex("Settled(address,address,address,bytes32,uint256,uint256)")),
                `0x${word(USDC)}`,
                `0x${word(signer.address)}`,
                `0x${word(settledTo)}`,
              ],
              data: `0x${"ab".repeat(32)}${word((1200).toString(16))}${word((4_998_800).toString(16))}`,
            },
          ],
        }),
      },
    });
    const auth = await wallet.x402.authorize(offer, 1_800_000_000);
    const payload = (await auth.sign()) as { salt: string; authorization: Record<string, string> };
    expect(auth.payment?.salt).toBe(payload.salt);
    expect(payload.authorization).toMatchObject({
      from: signer.address,
      to: PROXY,
      value: "5000000",
      validBefore: String(1_800_000_600),
    });
    const tx = `0x${"cd".repeat(32)}`;
    expect(await wallet.x402.settled(offer, tx, "1200")).toEqual({
      status: "confirmed",
      amount: "1200",
    });
    expect((await wallet.x402.settled(offer, tx, "900")).status).toBe("mismatch");
    settledTo = FACILITATOR;
    expect((await wallet.x402.settled(offer, tx, "1200")).status).toBe("mismatch");
  });

  it("signs a Permit2 witness Baret reads as a payment of at most the ceiling", () => {
    const offer = x402Offer(BASE, [upto], { upto: true });
    if (!offer) throw new Error("no offer");
    const now = 1_800_000_000;
    const auth = x402Authorization(BASE, PAYER, offer, now);
    const msg = auth.typed.message as Record<string, Record<string, string> & string>;
    expect(msg.deadline).toBe(String(now + 600));
    expect(msg.witness).toEqual({
      to: PAY_TO,
      facilitator: FACILITATOR,
      validAfter: String(now - 60),
    });

    const request = evmRequestSchema.parse(auth.request);
    if (request.kind !== "typed-data") throw new Error("not typed data");
    const chain = getChain(BASE);
    if (!chain) throw new Error("no chain");
    const effects = effectsFromTypedData(request.typedData, 8453, x402Permit2Contracts(chain));
    expect(effects.x402Permit2?.scheme).toBe("upto");
    expect(effects.transfers).toEqual([
      { token: USDC, from: PAYER, to: PAY_TO, amount: 5_000_000n, nft: false },
    ]);

    const payload = x402Payload(auth.typed, "0x01", PAYER);
    expect(payload).toMatchObject({
      signature: "0x01",
      permit2Authorization: {
        from: PAYER,
        permitted: { token: USDC, amount: "5000000" },
        spender: "0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002",
      },
    });
  });
});
