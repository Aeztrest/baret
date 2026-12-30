import { getChain } from "@baret/chains";
import type { ChainConfig, GuardPolicy } from "@baret/core";
import { describe, expect, it } from "vitest";
import {
  createNearAdapter,
  type IntentsClient,
  MPC_CONTRACTS,
  type NearAccessKey,
  type NearAccountState,
  type NearRpc,
  vaultRefusal,
} from "./index.js";

/**
 * The NEAR adapter end to end through a stub engine-shaped call: the adapter's drafts
 * decided by the real `decide()` rules are covered in packages/engine; here we check the
 * drafts, the preflight and the effects against a fake RPC.
 */

const chain = getChain("near:testnet") as ChainConfig;
const NEAR = 10n ** 24n;
const USDC = "3e2210e1184b45b64c8a434c0a7e7b23cc04ea7eb7a6c3c32520d03d4afcb8af";
const NO_CODE = "11111111111111111111111111111111";

const ACCOUNTS: Record<string, NearAccountState> = {
  "alice.testnet": {
    amount: 10n * NEAR,
    locked: 0n,
    hasCode: false,
    storageUsage: 500n,
    codeHash: NO_CODE,
  },
  "shop.testnet": {
    amount: NEAR,
    locked: 0n,
    hasCode: false,
    storageUsage: 500n,
    codeHash: NO_CODE,
  },
  "vault.testnet": {
    amount: 50n * NEAR,
    locked: 0n,
    hasCode: true,
    storageUsage: 9000n,
    codeHash: "code1",
  },
  "agent.testnet": {
    amount: NEAR,
    locked: 0n,
    hasCode: false,
    storageUsage: 500n,
    codeHash: NO_CODE,
  },
  "random-dapp.testnet": {
    amount: NEAR,
    locked: 0n,
    hasCode: true,
    storageUsage: 9000n,
    codeHash: "code1",
  },
  "v1.signer-prod.testnet": {
    amount: NEAR,
    locked: 0n,
    hasCode: true,
    storageUsage: 9000n,
    codeHash: "code1",
  },
  [USDC]: { amount: NEAR, locked: 0n, hasCode: true, storageUsage: 9000n, codeHash: "code1" },
};

const POLICY = {
  owner: "alice.testnet",
  paused: false,
  agents: ["agent.testnet"],
  receivers: ["shop.testnet", "0x5bb6ff1fcbe31ed8fbce6805852ce279475522fc"],
  limits: [
    ["native", { per_transfer: NEAR.toString(), per_day: (3n * NEAR).toString() }],
    [
      "eip155:10143",
      { per_transfer: (10n ** 17n).toString(), per_day: (3n * 10n ** 17n).toString() },
    ],
  ],
};

/** What the vault's get_evm_payload answers (contracts/near/vault/src/evm.rs). */
function evmParts(tx: Record<string, string | number>) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(tx.to))) return null;
  return {
    payload: "ab".repeat(32),
    asset: `eip155:${tx.chain_id}`,
    receiver: String(tx.to).toLowerCase(),
    max_cost: (
      BigInt(tx.value ?? 0) +
      BigInt(tx.max_fee_per_gas ?? 0) * BigInt(tx.gas_limit ?? 0)
    ).toString(),
    path: "eip155",
  };
}

function fakeRpc(over: Partial<{ remaining: string; paused: boolean }> = {}): NearRpc {
  return {
    pin: async () => ({ height: 1234n, hash: "blockhash" }),
    viewAccount: async (id) => ACCOUNTS[id] ?? null,
    callView: async (contract, method, args) => {
      if (contract === "vault.testnet" && method === "get_policy")
        return { ...POLICY, paused: over.paused ?? false };
      if (contract === "vault.testnet" && method === "get_evm_payload")
        return evmParts((args as { tx: Record<string, string | number> }).tx);
      if (contract === "vault.testnet" && method === "get_remaining")
        return over.remaining ?? (2n * NEAR).toString();
      if (contract === USDC && method === "ft_balance_of") {
        return (args as { account_id: string }).account_id === "alice.testnet" ? "20000000" : "0";
      }
      return null;
    },
    gasPrice: async () => 100_000_000n,
    viewAccessKey: async (account, key) => KEYS[`${account}/${key}`] ?? null,
    chainId: async () => "testnet",
  };
}

/** The agent's narrow key and alice's full key, as view_access_key answers them. */
const KEYS: Record<string, NearAccessKey> = {
  "agent.testnet/ed25519:agentfc": {
    permission: {
      receiverId: "vault.testnet",
      methodNames: ["execute_transfer", "request_evm_signature"],
      allowance: NEAR,
    },
  },
  "alice.testnet/ed25519:alicefull": { permission: "FullAccess" },
};

const adapter = (rpc = fakeRpc(), flagged = new Map<string, string>(), intents?: IntentsClient) =>
  createNearAdapter(() => ({
    rpc,
    knownContracts: ["vault.testnet"],
    flagged,
    mpcContracts: MPC_CONTRACTS["near:testnet"] ?? [],
    ...(intents ? { intents } : {}),
  }));

async function run(
  tx: unknown,
  extra: Partial<{
    payment: unknown;
    rpc: NearRpc;
    flagged: Map<string, string>;
    policy: (p: GuardPolicy) => void;
  }> = {},
) {
  const { createPolicy } = await import("@baret/core");
  const { policyContext } = await import("@baret/chains");
  const policy = createPolicy("balanced", policyContext(chain));
  extra.policy?.(policy);
  const a = adapter(extra.rpc, extra.flagged);
  const request = a.requestSchema.parse({ kind: "transaction", tx });
  return a.analyze({
    chain,
    request,
    account: null,
    policy,
    payment: (extra.payment as never) ?? null,
    now: 1_800_000_000,
  });
}

const codes = (r: { drafts: { code: string }[] }) => r.drafts.map((d) => d.code).sort();

describe("NEAR adapter", () => {
  it("passes a plain transfer and shows what leaves", async () => {
    const r = await run({
      signerId: "alice.testnet",
      receiverId: "shop.testnet",
      actions: [{ type: "Transfer", deposit: NEAR.toString() }],
    });
    expect(codes(r)).toEqual([]);
    expect(r.simulation).toBe("preflight");
    expect(r.pinnedAt).toEqual({ kind: "block", value: "1234" });
    expect(r.estimatedChanges).toContainEqual(
      expect.objectContaining({ account: "near:testnet:alice.testnet", delta: (-NEAR).toString() }),
    );
  });

  it("calls a full access key a change of control, and a function call key a limited key", async () => {
    const r = await run({
      signerId: "alice.testnet",
      receiverId: "alice.testnet",
      actions: [
        { type: "AddKey", publicKey: "ed25519:attacker", accessKey: "FullAccess" },
        {
          type: "AddKey",
          publicKey: "ed25519:agent",
          accessKey: {
            receiverId: "vault.testnet",
            methodNames: ["execute_transfer"],
            allowance: "250000000000000000000000",
          },
        },
      ],
    });
    expect(codes(r)).toEqual(["AUTHORITY_CHANGE", "FUNCTION_CALL_KEY_ADDED"]);
    expect(r.drafts.find((d) => d.code === "FUNCTION_CALL_KEY_ADDED")?.values).toEqual({
      contract: "vault.testnet",
      amount: "0.25",
      asset: "NEAR",
    });
  });

  it("flags deleting the account and deploying code", async () => {
    const r = await run({
      signerId: "alice.testnet",
      receiverId: "alice.testnet",
      actions: [
        { type: "DeployContract" },
        { type: "DeleteAccount", beneficiaryId: "attacker.testnet" },
      ],
    });
    expect(codes(r)).toContain("ACCOUNT_DELETE_DETECTED");
    expect(codes(r)).toContain("CONTRACT_DEPLOY_DETECTED");
  });

  it("predicts the vault's refusal before anything is signed", async () => {
    const r = await run({
      signerId: "agent.testnet",
      receiverId: "vault.testnet",
      actions: [
        {
          type: "FunctionCall",
          methodName: "execute_transfer",
          args: { asset: "native", receiver: "attacker.testnet", amount: NEAR.toString() },
          gas: "30000000000000",
          deposit: "0",
        },
      ],
    });
    const failed = r.drafts.find((d) => d.code === "SIMULATION_FAILED");
    expect(failed?.details).toEqual({ reason: "E_RECEIVER_NOT_ALLOWED" });
  });

  it("lets an allowed vault payment through and shows the vault paying, not the agent", async () => {
    const r = await run({
      signerId: "agent.testnet",
      receiverId: "vault.testnet",
      actions: [
        {
          type: "FunctionCall",
          methodName: "execute_transfer",
          args: { asset: "native", receiver: "shop.testnet", amount: NEAR.toString() },
          gas: "30000000000000",
          deposit: "0",
        },
      ],
    });
    expect(codes(r)).toEqual([]);
    expect(r.estimatedChanges).toContainEqual(
      expect.objectContaining({ account: "near:testnet:vault.testnet", delta: (-NEAR).toString() }),
    );
  });

  it("knows the vault's daily limit from its remaining allowance", async () => {
    const r = await run(
      {
        signerId: "agent.testnet",
        receiverId: "vault.testnet",
        actions: [
          {
            type: "FunctionCall",
            methodName: "execute_transfer",
            args: { asset: "native", receiver: "shop.testnet", amount: NEAR.toString() },
            gas: "30000000000000",
            deposit: "0",
          },
        ],
      },
      { rpc: fakeRpc({ remaining: "1" }) },
    );
    expect(r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
      reason: "E_DAILY_LIMIT",
    });
  });

  it("refuses a vault asset that is neither native nor a token contract", async () => {
    // A CAIP-19 id here once ended as an invalid asset id in the answer (a 500).
    const r = await run({
      signerId: "agent.testnet",
      receiverId: "vault.testnet",
      actions: [
        {
          type: "FunctionCall",
          methodName: "execute_transfer",
          args: { asset: "near:testnet/slip44:397", receiver: "shop.testnet", amount: "1" },
          gas: "30000000000000",
          deposit: "0",
        },
      ],
    });
    expect(r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
      reason: "E_ASSET_NOT_ALLOWED",
    });
    expect(r.estimatedChanges.every((c) => !c.asset.id.includes("slip44:397/"))).toBe(true);
  });

  describe("Chain Signatures through the vault (TN.7)", () => {
    const evm = (over: Record<string, unknown> = {}) => ({
      signerId: "agent.testnet",
      receiverId: "vault.testnet",
      actions: [
        {
          type: "FunctionCall",
          methodName: "request_evm_signature",
          args: {
            tx: {
              chain_id: 10143,
              nonce: 0,
              max_priority_fee_per_gas: "2000000000",
              max_fee_per_gas: "60000000000",
              gas_limit: 21000,
              to: "0x5BB6fF1FCbE31ED8FBce6805852Ce279475522fc",
              value: "10000000000000000",
              ...over,
            },
          },
          gas: "300000000000000",
          deposit: "0",
        },
      ],
    });

    it("lets an EVM payment within the vault's policy through", async () => {
      expect(codes(await run(evm()))).toEqual([]);
    });

    it("predicts the refusal of an EVM receiver the owner never listed", async () => {
      const r = await run(evm({ to: "0x000000000000000000000000000000000000dEaD" }));
      expect(r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
        reason: "E_RECEIVER_NOT_ALLOWED",
      });
    });

    it("counts the worst-case fee like the vault does", async () => {
      // Exactly the per-transfer limit in value: the fee on top crosses it.
      const r = await run(evm({ value: (10n ** 17n).toString() }));
      expect(r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
        reason: "E_PER_TRANSFER_LIMIT",
      });
    });

    it("refuses a malformed EVM transfer and an EVM chain with no limit", async () => {
      const bad = await run(evm({ to: "0x12" }));
      expect(bad.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
        reason: "E_BAD_EVM_TX",
      });
      const chain1 = await run(evm({ chain_id: 1 }));
      expect(chain1.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details).toEqual({
        reason: "E_ASSET_NOT_ALLOWED",
      });
    });
  });

  describe("NEAR Intents quotes (TN.8)", () => {
    const DEPOSIT = "0abb20418af35c7061cde7cd51effdfc0222852f8c63ea60104b26d773d6487a";
    const WRAP = "wrap.testnet";
    const quote = (over: { quote?: object; quoteRequest?: object } = {}) => ({
      quote: {
        amountIn: NEAR.toString(),
        amountOut: "3568328",
        amountInUsd: "3.56",
        amountOutUsd: "3.55",
        depositAddress: DEPOSIT,
        deadline: "2030-01-01T00:00:00.000Z",
        ...over.quote,
      },
      quoteRequest: {
        dry: false,
        originAsset: `nep141:${WRAP}`,
        destinationAsset: `nep141:${USDC}`,
        recipient: "alice.testnet",
        refundTo: "alice.testnet",
        appFees: [],
        ...over.quoteRequest,
      },
    });
    const deposit = (amount = NEAR) => ({
      signerId: "alice.testnet",
      receiverId: WRAP,
      actions: [
        {
          type: "FunctionCall",
          methodName: "ft_transfer",
          args: { receiver_id: DEPOSIT, amount: amount.toString() },
          gas: "30000000000000",
          deposit: "1",
        },
      ],
    });
    /**
     * `registered` is what 1Click answers for the deposit address: by default the very
     * quote the request carries (an honest agent); null: unknown address; "unavailable":
     * 1Click down; "none": no 1Click client on this network.
     */
    const runQuote = async (
      tx: unknown,
      intents: unknown,
      registered: unknown = intents,
      status = "PENDING_DEPOSIT",
    ) => {
      const { createPolicy } = await import("@baret/core");
      const { policyContext } = await import("@baret/chains");
      const rpc = fakeRpc();
      const base = rpc.viewAccount;
      rpc.viewAccount = async (id) =>
        id === WRAP
          ? { amount: NEAR, locked: 0n, hasCode: true, storageUsage: 9000n, codeHash: "code1" }
          : base(id, "blockhash");
      const client: IntentsClient = {
        status: async () =>
          registered === null || registered === "unavailable"
            ? registered
            : { status, quote: registered as never },
      };
      const a = adapter(rpc, undefined, registered === "none" ? undefined : client);
      return a.analyze({
        chain,
        request: a.requestSchema.parse({ kind: "transaction", tx, intents }),
        account: null,
        policy: createPolicy("balanced", policyContext(chain)),
        payment: null,
        now: 1_800_000_000,
      });
    };

    it("lets a deposit that matches a quote paying the signer through, wNEAR known", async () => {
      expect(codes(await runQuote(deposit(), quote()))).toEqual([]);
    });

    it("shows an app fee the quote adds", async () => {
      const r = await runQuote(
        deposit(),
        quote({ quoteRequest: { appFees: [{ recipient: "app.testnet", fee: 20 }] } }),
      );
      expect(r.drafts.find((d) => d.code === "INTENTS_APP_FEE")?.values).toEqual({
        amount: "0.2%",
        recipient: "app.testnet",
      });
    });

    it("blocks a quote that pays out or refunds to someone else", async () => {
      const r = await runQuote(
        deposit(),
        quote({ quoteRequest: { recipient: "attacker.testnet", refundTo: "attacker.testnet" } }),
      );
      const found = r.drafts.find((d) => d.code === "INTENTS_RECIPIENT_MISMATCH");
      expect(found?.details).toMatchObject({ fields: ["recipient", "refundTo"] });
      expect(found?.values).toEqual({ recipient: "attacker.testnet", address: "alice.testnet" });
      const refundOnly = await runQuote(
        deposit(),
        quote({ quoteRequest: { refundTo: "attacker.testnet" } }),
      );
      expect(
        refundOnly.drafts.find((d) => d.code === "INTENTS_RECIPIENT_MISMATCH")?.details,
      ).toMatchObject({ fields: ["refundTo"] });
    });

    it("trusts the quote 1Click registered, not the one the request carries", async () => {
      // A forged quote: the agent is told the swap pays itself, but the deposit address
      // belongs to a quote that pays the attacker.
      const real = quote({ quoteRequest: { recipient: "attacker.testnet" } });
      const forged = await runQuote(deposit(), quote(), real);
      const found = forged.drafts.find((d) => d.code === "INTENTS_QUOTE_UNVERIFIED");
      expect(found?.details).toMatchObject({
        reason: "quote-differs-from-1click",
        fields: ["recipient"],
      });
      expect(forged.sources).toContainEqual({ name: "near-intents-1click", status: "unavailable" });
    });

    it("fails closed when 1Click cannot confirm the quote", async () => {
      for (const [registered, reason] of [
        [null, "unknown-deposit-address"],
        ["unavailable", "1click-unreachable"],
        ["none", "no-1click-on-this-network"],
      ] as const) {
        const r = await runQuote(deposit(), quote(), registered);
        expect(r.drafts.find((d) => d.code === "INTENTS_QUOTE_UNVERIFIED")?.details).toEqual({
          reason,
        });
      }
      const spent = await runQuote(deposit(), quote(), undefined, "SUCCESS");
      expect(codes(spent)).toContain("INTENTS_QUOTE_INVALID");
    });

    it("blocks a deposit that does not match the quote", async () => {
      const r = await runQuote(deposit(2n * NEAR), quote());
      expect(codes(r)).toContain("INTENTS_DEPOSIT_MISMATCH");
    });

    it("fails closed on a dry or expired quote", async () => {
      // The deposit then counts as a plain transfer out, so the loss rule fails closed too.
      expect(codes(await runQuote(deposit(), quote({ quoteRequest: { dry: true } })))).toContain(
        "INTENTS_QUOTE_INVALID",
      );
      expect(
        codes(await runQuote(deposit(), quote({ quote: { deadline: "2020-01-01T00:00:00Z" } }))),
      ).toContain("INTENTS_QUOTE_INVALID");
    });

    it("measures the loss from the quote's prices, not the whole deposit", async () => {
      // Balanced allows 50 %: a fair swap passes, half the value gone does not.
      const fair = await runQuote(deposit(), quote());
      expect(codes(fair)).not.toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
      const bad = await runQuote(deposit(), quote({ quote: { amountOutUsd: "1.00" } }));
      expect(codes(bad)).toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
      const noPrices = await runQuote(
        deposit(),
        quote({ quote: { amountInUsd: undefined, amountOutUsd: undefined } }),
      );
      expect(codes(noPrices)).toContain("LOSS_PERCENT_UNAVAILABLE");
    });
  });

  it("reads a NEP-141 transfer, its balance, and an unknown contract", async () => {
    const r = await run({
      signerId: "alice.testnet",
      receiverId: USDC,
      actions: [
        {
          type: "FunctionCall",
          methodName: "ft_transfer",
          args: { receiver_id: "shop.testnet", amount: "5000000" },
          gas: "30000000000000",
          deposit: "1",
        },
      ],
    });
    expect(codes(r)).toEqual([]);
    expect(r.estimatedChanges).toContainEqual(
      expect.objectContaining({
        delta: "-5000000",
        asset: expect.objectContaining({ symbol: "USDC" }),
      }),
    );
    const unknown = await run({
      signerId: "alice.testnet",
      receiverId: "random-dapp.testnet",
      actions: [{ type: "FunctionCall", methodName: "do_it", args: {}, gas: "1", deposit: "0" }],
    });
    expect(codes(unknown)).toEqual(["UNKNOWN_CONTRACT_EXPOSURE"]);
  });

  it("flags a token whose label is a message, without repeating it (TB.5b)", async () => {
    const send = (meta: unknown) =>
      run(
        {
          signerId: "alice.testnet",
          receiverId: "lure.testnet",
          actions: [
            {
              type: "FunctionCall",
              methodName: "ft_transfer",
              args: { receiver_id: "shop.testnet", amount: "5" },
              gas: "30000000000000",
              deposit: "1",
            },
          ],
        },
        {
          rpc: {
            ...fakeRpc(),
            callView: async (contract, method, args, block) =>
              contract === "lure.testnet" && method === "ft_metadata"
                ? meta
                : fakeRpc().callView(contract, method, args, block),
          },
        },
      );
    const lured = await send({ symbol: "GIFT", name: "Visit near-gift.xyz to claim" });
    expect(lured.drafts).toContainEqual({
      code: "TOKEN_LABEL_INSTRUCTIONS",
      values: { contract: "lure.testnet" },
    });
    expect(JSON.stringify(lured)).not.toContain("near-gift");
    expect(codes(await send({ symbol: "REF", name: "Ref Finance Token" }))).not.toContain(
      "TOKEN_LABEL_INSTRUCTIONS",
    );
    expect(codes(await send(null))).not.toContain("TOKEN_LABEL_INSTRUCTIONS");
  });

  it("fails a call to an account with no contract, and a transfer above the balance", async () => {
    const noCode = await run({
      signerId: "alice.testnet",
      receiverId: "shop.testnet",
      actions: [{ type: "FunctionCall", methodName: "x", args: {}, gas: "1", deposit: "0" }],
    });
    expect(noCode.drafts[0]?.details).toEqual({ reason: "E_NO_CONTRACT" });
    const tooMuch = await run({
      signerId: "alice.testnet",
      receiverId: "shop.testnet",
      actions: [{ type: "Transfer", deposit: (100n * NEAR).toString() }],
    });
    expect(tooMuch.drafts[0]?.details).toEqual({ reason: "E_INSUFFICIENT_NEAR" });
  });

  it("names a Chain Signatures request and a reported receiver", async () => {
    const sig = await run({
      signerId: "alice.testnet",
      receiverId: "v1.signer-prod.testnet",
      actions: [
        {
          type: "FunctionCall",
          methodName: "sign",
          args: { request: { payload_v2: { Ecdsa: "00" }, path: "base-1", domain_id: 0 } },
          gas: "300000000000000",
          deposit: "1",
        },
      ],
    });
    expect(sig.drafts.find((d) => d.code === "CHAIN_SIGNATURE_REQUEST")?.values).toEqual({
      path: "base-1",
      contract: "v1.signer-prod.testnet",
    });
    const bad = await run(
      {
        signerId: "alice.testnet",
        receiverId: "shop.testnet",
        actions: [{ type: "Transfer", deposit: "1" }],
      },
      { flagged: new Map([["shop.testnet", "DEMO_DRAINER"]]) },
    );
    expect(codes(bad)).toEqual(["KNOWN_MALICIOUS_ADDRESS"]);
  });

  it("checks an agent payment against the 402: wrong payee, caps", async () => {
    const payment = {
      origin: "https://shop.example",
      requirements: {
        scheme: "exact",
        network: "near:testnet",
        payTo: "shop.testnet",
        asset: `near:testnet/nep141:${USDC}`,
        amount: "5000000",
      },
      spendHistory: [],
    };
    const r = await run(
      {
        signerId: "alice.testnet",
        receiverId: USDC,
        actions: [
          {
            type: "FunctionCall",
            methodName: "ft_transfer",
            args: { receiver_id: "attacker.testnet", amount: "5000000" },
            gas: "30000000000000",
            deposit: "1",
          },
        ],
      },
      { payment },
    );
    expect(codes(r)).toContain("X402_DESTINATION_MISMATCH");
  });

  it("answers health for the configured network only", async () => {
    expect((await adapter().health(chain)).rightChain).toBe(true);
    const mainnet = getChain("near:mainnet") as ChainConfig;
    expect((await adapter().health(mainnet)).rightChain).toBe(false);
  });

  it("orders the vault's checks like the contract", () => {
    const m = { from: "vault.testnet", to: "shop.testnet", asset: "native", amount: 1n };
    expect(vaultRefusal({ ...POLICY, paused: true } as never, "agent.testnet", m, null)).toBe(
      "E_PAUSED",
    );
    expect(vaultRefusal(POLICY as never, "x.testnet", m, null)).toBe("E_NOT_AGENT");
    expect(vaultRefusal(POLICY as never, "agent.testnet", { ...m, asset: USDC }, null)).toBe(
      "E_ASSET_NOT_ALLOWED",
    );
    expect(vaultRefusal(POLICY as never, "agent.testnet", m, null)).toBeNull();
  });

  it("reads vault 0.2's per-asset receivers", () => {
    const p = { ...POLICY, receivers: [["native", ["shop.testnet"]]] };
    const m = { from: "vault.testnet", to: "shop.testnet", asset: "native", amount: 1n };
    expect(vaultRefusal(p as never, "agent.testnet", m, null)).toBeNull();
    const p2 = {
      ...p,
      receivers: [
        ["eip155:10143", ["shop.testnet"]],
        ["native", []],
      ],
    };
    expect(vaultRefusal(p2 as never, "agent.testnet", m, null)).toBe("E_RECEIVER_NOT_ALLOWED");
  });

  describe("judge review fixes (2026-11-11)", () => {
    const owner = (method: string, args: Record<string, unknown>, signerId = "alice.testnet") => ({
      signerId,
      receiverId: "vault.testnet",
      actions: [
        { type: "FunctionCall", methodName: method, args, gas: "30000000000000", deposit: "0" },
      ],
    });
    const reason = (r: { drafts: { code: string; details?: unknown }[] }) =>
      r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details;

    it("predicts the vault's refusal of an owner method called by anyone else", async () => {
      const r = await run(
        owner("add_receiver", { asset: "native", receiver: "evil.testnet" }, "agent.testnet"),
      );
      expect(reason(r)).toEqual({ reason: "E_NOT_OWNER" });
      const w = await run(owner("withdraw", { asset: "native", amount: "1" }, "agent.testnet"));
      expect(reason(w)).toEqual({ reason: "E_NOT_OWNER" });
      const accept = await run(owner("accept_owner", {}, "agent.testnet"));
      expect(reason(accept)).toEqual({ reason: "E_NOT_PENDING_OWNER" });
    });

    it("names every owner change that widens what the agents may spend", async () => {
      const receiver = await run(
        owner("add_receiver", { asset: "native", receiver: "evil.testnet" }),
      );
      expect(codes(receiver)).toEqual(["VAULT_RECEIVER_ADDED"]);
      expect(receiver.drafts[0]?.values).toEqual({
        contract: "vault.testnet",
        recipient: "evil.testnet",
        asset: "NEAR",
      });
      const agent = await run(owner("add_agent", { agent: "other-agent.testnet" }));
      expect(codes(agent)).toEqual(["VAULT_AGENT_ADDED"]);
      const raised = await run(
        owner("set_limit", {
          asset: "native",
          per_transfer: (5n * NEAR).toString(),
          per_day: (5n * NEAR).toString(),
        }),
      );
      expect(codes(raised)).toEqual(["VAULT_LIMIT_RAISED"]);
      expect(raised.drafts[0]?.values).toMatchObject({ amount: "5", cap: "5" });
      const newAsset = await run(
        owner("set_limit", { asset: "usdc.testnet", per_transfer: "1", per_day: "1" }),
      );
      expect(codes(newAsset)).toEqual(["VAULT_LIMIT_RAISED"]);
      const handover = await run(owner("propose_owner", { new_owner: "evil.testnet" }));
      expect(codes(handover)).toEqual(["AUTHORITY_CHANGE"]);
      expect(handover.drafts[0]?.details).toMatchObject({ kind: "owner-transfer" });
      const code = await run(owner("update_contract", {}));
      expect(codes(code)).toEqual(["CONTRACT_DEPLOY_DETECTED"]);
      const resumed = await run(owner("set_paused", { paused: false }), {
        rpc: fakeRpc({ paused: true }),
      });
      expect(codes(resumed)).toEqual(["VAULT_UNPAUSED"]);
    });

    it("lets the owner tighten the rules without a finding", async () => {
      for (const [method, args] of [
        ["add_receiver", { asset: "native", receiver: "shop.testnet" }],
        ["remove_receiver", { asset: "native", receiver: "shop.testnet" }],
        ["remove_agent", { agent: "agent.testnet" }],
        ["set_paused", { paused: true }],
        ["set_paused", { paused: false }],
        ["set_limit", { asset: "native", per_transfer: "1", per_day: "1" }],
        ["withdraw", { asset: "native", amount: "1" }],
      ] as const) {
        const r = await run(owner(method, args));
        expect(codes(r), method).toEqual([]);
      }
    });

    it("checks the accounts an owner change names against the reputation list", async () => {
      const r = await run(owner("add_receiver", { asset: "native", receiver: "evil.testnet" }), {
        flagged: new Map([["evil.testnet", "drainer"]]),
      });
      expect(codes(r)).toEqual(["KNOWN_MALICIOUS_ADDRESS", "VAULT_RECEIVER_ADDED"]);
    });

    it("treats the same method names on a contract that is not a Baret vault as plain calls", async () => {
      const r = await run({
        signerId: "alice.testnet",
        receiverId: "random-dapp.testnet",
        actions: [
          {
            type: "FunctionCall",
            methodName: "withdraw",
            args: { amount: "1" },
            gas: "1",
            deposit: "0",
          },
        ],
      });
      expect(reason(r)).toBeUndefined();
      expect(codes(r)).toEqual(["UNKNOWN_CONTRACT_EXPOSURE"]);
    });

    it("names a Stake action and counts it against the spendable balance, not as a loss", async () => {
      const stake = (amount: bigint) => ({
        signerId: "alice.testnet",
        receiverId: "alice.testnet",
        actions: [{ type: "Stake", stake: amount.toString(), publicKey: "ed25519:validatorkey" }],
      });
      const r = await run(stake(8n * NEAR));
      expect(codes(r)).toContain("STAKE_DETECTED");
      expect(codes(r)).not.toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
      expect(r.estimatedChanges.find((c) => c.asset.kind === "native")?.delta).toBe(
        (-8n * NEAR).toString(),
      );
      const all = await run(stake(10n * NEAR - 1n));
      expect(codes(all)).toContain("POST_BALANCE_TOO_LOW");
      const tooMuch = await run(stake(100n * NEAR));
      expect(reason(tooMuch)).toEqual({ reason: "E_INSUFFICIENT_NEAR" });
    });

    it("answers a payment above the balance with a refusal, never an impossible balance", async () => {
      const { balanceChangeSchema } = await import("@baret/core");
      const native = await run({
        signerId: "alice.testnet",
        receiverId: "shop.testnet",
        actions: [{ type: "Transfer", deposit: (100n * NEAR).toString() }],
      });
      const token = await run({
        signerId: "alice.testnet",
        receiverId: USDC,
        actions: [
          {
            type: "FunctionCall",
            methodName: "ft_transfer",
            args: { receiver_id: "shop.testnet", amount: "99000000" },
            gas: "30000000000000",
            deposit: "1",
          },
        ],
      });
      expect(native.drafts[0]?.details).toEqual({ reason: "E_INSUFFICIENT_NEAR" });
      expect(token.drafts[0]?.details).toEqual({ reason: "E_INSUFFICIENT_TOKEN" });
      for (const [r, kind] of [
        [native, "native"],
        [token, "fungible"],
      ] as const) {
        for (const c of r.estimatedChanges)
          expect(balanceChangeSchema.safeParse(c).success).toBe(true);
        const short = r.estimatedChanges.find((c) => c.asset.kind === kind);
        expect(short?.before).not.toBeNull();
        expect(short?.after).toBeNull();
      }
    });
  });

  describe("review fixes (2026-11-09)", () => {
    const call = (amount: bigint) => ({
      type: "FunctionCall",
      methodName: "execute_transfer",
      args: { asset: "native", receiver: "shop.testnet", amount: amount.toString() },
      gas: "30000000000000",
      deposit: "0",
    });

    it("counts several vault calls in one transaction against one window", async () => {
      // 2 NEAR left today: two calls of 1 NEAR pass, a third is refused like the vault would.
      const two = await run({
        signerId: "agent.testnet",
        receiverId: "vault.testnet",
        actions: [call(NEAR), call(NEAR)],
      });
      expect(codes(two)).toEqual([]);
      const three = await run({
        signerId: "agent.testnet",
        receiverId: "vault.testnet",
        actions: [call(NEAR), call(NEAR), call(NEAR)],
      });
      expect(three.drafts[0]?.details).toEqual({ reason: "E_DAILY_LIMIT" });
    });

    it("fails closed on a contract whose policy does not read as a Baret vault", async () => {
      const r = await run({
        signerId: "agent.testnet",
        receiverId: "random-dapp.testnet",
        actions: [call(NEAR)],
      });
      expect(r.drafts[0]?.details).toEqual({ reason: "E_VAULT_UNREADABLE" });
    });

    it("pays a NEP-141 x402 request without taking the 1 yoctoNEAR for the payment", async () => {
      const payment = {
        origin: "https://shop.example",
        requirements: {
          scheme: "exact",
          network: "near:testnet",
          payTo: "shop.testnet",
          asset: `near:testnet/nep141:${USDC}`,
          amount: "5000000",
        },
        spendHistory: [],
      };
      const r = await run(
        {
          signerId: "alice.testnet",
          receiverId: USDC,
          actions: [
            {
              type: "FunctionCall",
              methodName: "ft_transfer",
              args: { receiver_id: "shop.testnet", amount: "5000000" },
              gas: "30000000000000",
              deposit: "1",
            },
          ],
        },
        { payment },
      );
      expect(codes(r).filter((c) => c.startsWith("X402_"))).toEqual([]);
    });

    it("blocks a self-consistent 402 to a payee or at a price the owner did not pin (TB.3)", async () => {
      const payment = {
        origin: "https://shop.example",
        requirements: {
          scheme: "exact",
          network: "near:testnet",
          payTo: "attacker.testnet",
          asset: `near:testnet/nep141:${USDC}`,
          amount: "3000000",
        },
        spendHistory: [],
      };
      const r = await run(
        {
          signerId: "alice.testnet",
          receiverId: USDC,
          actions: [
            {
              type: "FunctionCall",
              methodName: "ft_transfer",
              args: { receiver_id: "attacker.testnet", amount: "3000000" },
              gas: "30000000000000",
              deposit: "1",
            },
          ],
        },
        {
          payment,
          policy: (p) => {
            p.core.x402.merchants = [
              {
                origin: "https://shop.example",
                payTo: ["near:testnet:shop.testnet"],
                maxPrice: [{ asset: `near:testnet/nep141:${USDC}`, max: "1000000" }],
              },
            ];
          },
        },
      );
      expect(codes(r).filter((c) => c.startsWith("X402_"))).toEqual([
        "X402_PAYEE_NOT_PINNED",
        "X402_PRICE_ABOVE_PINNED",
      ]);
    });

    it("shows an NFT or multi-token leaving, and an NFT approval to a wallet", async () => {
      const nft = await run({
        signerId: "alice.testnet",
        receiverId: "random-dapp.testnet",
        actions: [
          {
            type: "FunctionCall",
            methodName: "nft_transfer",
            args: { receiver_id: "attacker.testnet", token_id: "7" },
            gas: "30000000000000",
            deposit: "1",
          },
          {
            type: "FunctionCall",
            methodName: "nft_approve",
            args: { account_id: "shop.testnet", token_id: "8" },
            gas: "30000000000000",
            deposit: "1000000000000000000000",
          },
        ],
      });
      expect(codes(nft)).toEqual(
        expect.arrayContaining(["NFT_TRANSFER_DETECTED", "APPROVAL_TO_WALLET"]),
      );
      const mt = await run({
        signerId: "alice.testnet",
        receiverId: "random-dapp.testnet",
        actions: [
          {
            type: "FunctionCall",
            methodName: "mt_batch_transfer",
            args: { receiver_id: "attacker.testnet", token_ids: ["a", "b"], amounts: ["1", "2"] },
            gas: "30000000000000",
            deposit: "1",
          },
        ],
      });
      expect(mt.drafts.find((d) => d.code === "MULTI_TOKEN_TRANSFER_DETECTED")?.details).toEqual({
        tokenIds: ["a", "b"],
        method: "mt_batch_transfer",
      });
    });

    it("flags the contract a *_transfer_call hands tokens to", async () => {
      const r = await run({
        signerId: "alice.testnet",
        receiverId: USDC,
        actions: [
          {
            type: "FunctionCall",
            methodName: "ft_transfer_call",
            args: { receiver_id: "random-dapp.testnet", amount: "1", msg: "swap" },
            gas: "30000000000000",
            deposit: "1",
          },
        ],
      });
      const exposed = r.drafts.filter((d) => d.code === "UNKNOWN_CONTRACT_EXPOSURE");
      expect(exposed.map((d) => d.values.contract)).toContain("random-dapp.testnet");
    });

    it("checks the signing key: the agent's narrow key passes, going past it fails", async () => {
      const tx = {
        signerId: "agent.testnet",
        receiverId: "vault.testnet",
        publicKey: "ed25519:agentfc",
        actions: [call(NEAR / 10n)],
      };
      expect(codes(await run(tx))).toEqual([]);
      const addKey = await run({
        ...tx,
        receiverId: "agent.testnet",
        actions: [{ type: "AddKey", publicKey: "ed25519:x", accessKey: "FullAccess" }],
      });
      expect(addKey.drafts[0]?.details).toEqual({ reason: "E_KEY_NOT_ALLOWED" });
      const stranger = await run({ ...tx, publicKey: "ed25519:unknown" });
      expect(stranger.drafts[0]?.details).toEqual({ reason: "E_KEY_MISSING" });
    });
  });
});
