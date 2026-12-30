import { getChain, policyContext } from "@baret/chains";
import {
  type AdapterInput,
  type ChainConfig,
  createPolicy,
  type GuardPolicy,
  InvalidRequestError,
} from "@baret/core";
import {
  Account,
  Address,
  Asset,
  Keypair,
  Networks,
  nativeToScVal,
  Operation,
  StrKey,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { encodeSigner } from "../wallet/smart-wallet.js";
import {
  BASE_RESERVE,
  type ContractEvent,
  type ContractKind,
  createStellarAdapter,
  FRESH_LEDGERS,
  HorizonHistory,
  looksAlike,
  predictRefusal,
  type Simulation,
  type StellarAccount,
  type StellarDeps,
  type StellarRpc,
  type StellarTrustline,
} from "./index.js";

/**
 * The Stellar adapter against a fake RPC: real envelopes built with the SDK, the drafts,
 * the preflight result and the estimated changes it hands the engine.
 */

const chain = getChain("stellar:testnet") as ChainConfig;
const XLM = 10_000_000n;
const ALICE = Keypair.random().publicKey();
const SHOP = Keypair.random().publicKey();
const NOBODY = Keypair.random().publicKey();
const DRAINER = Keypair.random().publicKey();
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC = new Asset("USDC", USDC_ISSUER);

function account(id: string, xlm: bigint, more: Partial<StellarAccount> = {}): StellarAccount {
  return {
    id,
    balance: xlm * XLM,
    sequence: 1n << 32n,
    reserve: 2n * BASE_RESERVE,
    sellingLiabilities: 0n,
    subentries: 0,
    masterWeight: 1,
    thresholds: { low: 0, medium: 0, high: 0 },
    signers: [],
    ...more,
  };
}

const line = (balance: bigint, limit = 1_000_000n * XLM): StellarTrustline => ({
  balance,
  limit,
  sellingLiabilities: 0n,
  authorized: true,
});

function fakeRpc(
  accounts: StellarAccount[],
  lines: Record<string, StellarTrustline> = {},
  soroban: {
    kinds?: Record<string, ContractKind>;
    sim?: Simulation;
    simulate?: StellarRpc["simulate"];
    contractData?: StellarRpc["contractData"];
  } = {},
): StellarRpc {
  return {
    contracts: async (ids) => new Map(ids.map((id) => [id, soroban.kinds?.[id] ?? null])),
    simulate: soroban.simulate ?? (async () => soroban.sim ?? { error: null, events: [] }),
    contractData: soroban.contractData ?? (async (keys) => keys.map(() => null)),
    passphrase: async () => Networks.TESTNET,
    latestLedger: async () => 123_456,
    accounts: async (ids) =>
      new Map(ids.map((id) => [id, accounts.find((a) => a.id === id) ?? null])),
    trustlines: async (ls) =>
      new Map(ls.map((l) => [`${l.account} ${l.asset}`, lines[`${l.account} ${l.asset}`] ?? null])),
  };
}

function envelope(ops: ReturnType<typeof Operation.payment>[], source = ALICE): string {
  const b = new TransactionBuilder(new Account(source, "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  });
  for (const op of ops) b.addOperation(op);
  return b.setTimeout(300).build().toXDR();
}

const balanced = createPolicy("balanced", policyContext(chain));

async function analyze(
  xdr: string,
  rpc: StellarRpc,
  opts: {
    policy?: GuardPolicy;
    flagged?: StellarDeps["flagged"];
    history?: StellarDeps["history"];
    known?: string[];
    account?: string;
    payment?: AdapterInput["payment"];
    spendPolicy?: string;
  } = {},
) {
  const adapter = createStellarAdapter(() => ({
    rpc,
    flagged: opts.flagged ?? new Map(),
    spendPolicy: opts.spendPolicy ?? null,
    ...(opts.history ? { history: opts.history } : {}),
    knownAddresses: opts.known ?? [],
  }));
  const input: AdapterInput = {
    chain,
    request: adapter.requestSchema.parse({ kind: "transaction", xdr }),
    account: opts.account ? `${chain.id}:${opts.account}` : null,
    policy: opts.policy ?? balanced,
    payment: opts.payment ?? null,
    now: 1_800_000_000,
  };
  const r = await adapter.analyze(input);
  return { ...r, codes: r.drafts.map((d) => d.code) };
}

const people = () => fakeRpc([account(ALICE, 100n), account(SHOP, 5n)]);

describe("Stellar adapter", () => {
  it("a plain XLM payment: no findings, the payment and the fee in the changes", async () => {
    const xdr = envelope([
      Operation.payment({ destination: SHOP, asset: Asset.native(), amount: "10" }),
    ]);
    const r = await analyze(xdr, people());
    expect(r.codes).toEqual([]);
    expect(r.pinnedAt).toEqual({ kind: "ledger", value: "123456" });
    expect(r.simulation).toBe("preflight");
    expect(r.estimatedChanges).toEqual([
      {
        account: `stellar:testnet:${ALICE}`,
        asset: { id: "stellar:testnet/slip44:148", kind: "native", symbol: "XLM", decimals: 7 },
        before: (100n * XLM).toString(),
        after: (90n * XLM - 100n).toString(),
        delta: (-10n * XLM - 100n).toString(),
      },
    ]);
  });

  it("a payment to an account that does not exist fails on chain", async () => {
    const xdr = envelope([
      Operation.payment({ destination: NOBODY, asset: Asset.native(), amount: "1" }),
    ]);
    const r = await analyze(xdr, people());
    expect(r.codes).toEqual(["SIMULATION_FAILED", "REPUTATION_FRESH_ACCOUNT"]);
    expect(r.drafts[0]?.details).toEqual({ reason: "op_no_destination" });
    expect(r.estimatedChanges).toEqual([]);
  });

  it("spending into the reserve fails as underfunded", async () => {
    const xdr = envelope([
      Operation.payment({ destination: SHOP, asset: Asset.native(), amount: "99.5" }),
    ]);
    const r = await analyze(xdr, people());
    expect(r.drafts[0]?.details).toEqual({ reason: "op_underfunded" });
  });

  it("creating an account that exists fails; a new one is funded", async () => {
    const exists = envelope([Operation.createAccount({ destination: SHOP, startingBalance: "2" })]);
    expect((await analyze(exists, people())).drafts[0]?.details).toEqual({
      reason: "op_already_exists",
    });
    const fresh = envelope([
      Operation.createAccount({ destination: NOBODY, startingBalance: "2" }),
    ]);
    expect((await analyze(fresh, people())).codes).toEqual(["REPUTATION_FRESH_ACCOUNT"]);
  });

  it("a merge closes the account and moves its whole balance", async () => {
    const xdr = envelope([Operation.accountMerge({ destination: SHOP })]);
    const r = await analyze(xdr, people());
    expect(r.codes).toContain("ACCOUNT_MERGE_DETECTED");
    expect(r.drafts.find((d) => d.code === "ACCOUNT_MERGE_DETECTED")?.values).toEqual({
      recipient: SHOP,
    });
    expect(r.estimatedChanges[0]?.delta).toBe((-100n * XLM).toString());
  });

  it("a merge of an account that still has trustlines fails", async () => {
    const rpc = fakeRpc([account(ALICE, 100n, { subentries: 1 }), account(SHOP, 5n)]);
    const r = await analyze(envelope([Operation.accountMerge({ destination: SHOP })]), rpc);
    expect(r.drafts[0]?.details).toEqual({ reason: "op_has_sub_entries" });
  });

  it("a new signer is an authority change; master weight 0 removes the user's key", async () => {
    const xdr = envelope([
      Operation.setOptions({ signer: { ed25519PublicKey: DRAINER, weight: 1 } }),
      Operation.setOptions({ masterWeight: 0 }),
    ]);
    const r = await analyze(xdr, people());
    expect(r.codes).toEqual(["AUTHORITY_CHANGE", "MASTER_KEY_REMOVED"]);
    expect(r.drafts[0]?.values).toEqual({ contract: ALICE, recipient: DRAINER });
  });

  it("a medium threshold above the master key's weight also takes the account away", async () => {
    const xdr = envelope([Operation.setOptions({ medThreshold: 2, highThreshold: 2 })]);
    expect((await analyze(xdr, people())).codes).toEqual(["MASTER_KEY_REMOVED"]);
  });

  it("trustlines: an unlimited new one, and a removal", async () => {
    const add = await analyze(envelope([Operation.changeTrust({ asset: USDC })]), people());
    expect(add.codes).toEqual(["TRUSTLINE_CHANGE_DETECTED", "UNLIMITED_TRUSTLINE"]);
    expect(add.drafts[0]?.values).toEqual({ asset: "USDC" });

    const fake = new Asset("USDC", DRAINER);
    const other = await analyze(
      envelope([Operation.changeTrust({ asset: fake, limit: "10" })]),
      people(),
    );
    expect(other.drafts[0]?.values).toEqual({ asset: `USDC:${DRAINER}` });

    const rpc = fakeRpc([account(ALICE, 100n), account(SHOP, 5n)], {
      [`${ALICE} USDC:${USDC_ISSUER}`]: line(0n),
    });
    const remove = await analyze(
      envelope([Operation.changeTrust({ asset: USDC, limit: "0" })]),
      rpc,
    );
    expect(remove.codes).toEqual(["TRUSTLINE_REMOVED"]);
  });

  it("a USDC payment needs the payee's trustline", async () => {
    const xdr = envelope([Operation.payment({ destination: SHOP, asset: USDC, amount: "5" })]);
    const noLine = fakeRpc([account(ALICE, 100n), account(SHOP, 5n)], {
      [`${ALICE} USDC:${USDC_ISSUER}`]: line(20n * XLM),
    });
    expect((await analyze(xdr, noLine)).drafts[0]?.details).toEqual({ reason: "op_no_trust" });

    const both = fakeRpc([account(ALICE, 100n), account(SHOP, 5n)], {
      [`${ALICE} USDC:${USDC_ISSUER}`]: line(20n * XLM),
      [`${SHOP} USDC:${USDC_ISSUER}`]: line(0n),
    });
    const r = await analyze(xdr, both);
    expect(r.codes).toEqual([]);
    const usdc = r.estimatedChanges.find((c) => c.asset.kind === "fungible");
    expect(usdc).toMatchObject({
      asset: { id: `stellar:testnet/asset:USDC-${USDC_ISSUER}`, symbol: "USDC", decimals: 7 },
      before: (20n * XLM).toString(),
      after: (15n * XLM).toString(),
    });
  });

  it("an operation it does not read yet blocks (fail-closed)", async () => {
    const xdr = envelope([
      Operation.manageSellOffer({ selling: Asset.native(), buying: USDC, amount: "1", price: "1" }),
    ]);
    const r = await analyze(xdr, people());
    expect(r.codes).toContain("OPERATION_NOT_ANALYSED");
    expect(r.drafts.find((d) => d.code === "OPERATION_NOT_ANALYSED")?.values).toEqual({
      operation: "manageSellOffer",
    });
  });

  it("a payee on the reported list", async () => {
    const rpc = fakeRpc([account(ALICE, 100n), account(DRAINER, 5n)]);
    const xdr = envelope([
      Operation.payment({ destination: DRAINER, asset: Asset.native(), amount: "1" }),
    ]);
    const r = await analyze(xdr, rpc, { flagged: new Map([[DRAINER, "SANCTIONED"]]) });
    expect(r.codes).toEqual(["KNOWN_MALICIOUS_ADDRESS"]);
    expect(r.sources).toContainEqual({ name: "reported-list", status: "ok" });
  });

  it("the loss rule and the XLM floor", async () => {
    const xdr = envelope([
      Operation.payment({ destination: SHOP, asset: Asset.native(), amount: "97" }),
    ]);
    const strict = createPolicy("strict", policyContext(chain));
    const r = await analyze(xdr, people(), { policy: strict });
    expect(r.codes).toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
    expect(r.codes).toContain("POST_BALANCE_TOO_LOW");
  });

  it("a fee bump is read as the transaction it pays for", async () => {
    const inner = TransactionBuilder.fromXDR(
      envelope([Operation.payment({ destination: SHOP, asset: Asset.native(), amount: "1" })]),
      Networks.TESTNET,
    );
    const sponsor = Keypair.random();
    const bump = TransactionBuilder.buildFeeBumpTransaction(
      sponsor,
      "200",
      inner as never,
      Networks.TESTNET,
    ).toXDR();
    const r = await analyze(bump, people());
    expect(r.codes).toEqual([]);
    expect(r.estimatedChanges[0]?.delta).toBe((-1n * XLM - 100n).toString());
  });

  it("refuses bytes that are not an envelope", async () => {
    await expect(analyze("AAAA", people())).rejects.toBeInstanceOf(InvalidRequestError);
  });

  it("health: the right network, or says it is another", async () => {
    const adapter = createStellarAdapter(() => ({
      rpc: people(),
      flagged: new Map(),
      spendPolicy: null,
    }));
    expect(await adapter.health(chain)).toMatchObject({ reachable: true, rightChain: true });
    const pubnet = getChain("stellar:pubnet") as ChainConfig;
    expect(await adapter.health(pubnet)).toMatchObject({ reachable: true, rightChain: false });
  });
});

// ------------------------------------------------------------------ Soroban (T3.1a)

const SAC = USDC.contractId(Networks.TESTNET);
const contractId = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const FAKE = contractId();
const VAULT = contractId();
const FACILITATOR = Keypair.random().publicKey();
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const addr = (a: string) => new Address(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });

function transferEvent(
  contract: string,
  from: string,
  to: string,
  amount: bigint,
  sep11?: string,
): ContractEvent {
  const topics = [sym("transfer"), addr(from), addr(to)];
  if (sep11) topics.push(xdr.ScVal.scvString(sep11));
  return { contract, topics, data: i128(amount) };
}

function invoke(
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  opts: { source?: string; auth?: xdr.SorobanAuthorizationEntry[] } = {},
): string {
  return new TransactionBuilder(new Account(opts.source ?? ALICE, "1"), {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({ contract, function: fn, args, auth: opts.auth ?? [] }),
    )
    .setTimeout(300)
    .build()
    .toXDR();
}

/** An address-credential authorisation by `who` for `contract.fn(args)`, unsigned. */
function authBy(who: string, contract: string, fn: string, args: xdr.ScVal[]) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(who).toScAddress(),
        nonce: xdr.Int64.fromString("7"),
        signatureExpirationLedger: 200_000,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(contract).toScAddress(),
          functionName: fn,
          args,
        }),
      ),
      subInvocations: [],
    }),
  });
}

const usdcHolders = (
  sim: Simulation,
  kinds: Record<string, ContractKind> = { [SAC]: "stellar-asset" },
) =>
  fakeRpc(
    [account(ALICE, 100n), account(SHOP, 5n), account(FACILITATOR, 50n)],
    {
      [`${ALICE} USDC:${USDC_ISSUER}`]: line(100n * XLM),
      [`${SHOP} USDC:${USDC_ISSUER}`]: line(0n),
    },
    { kinds, sim },
  );

describe("Stellar adapter: Soroban", () => {
  const pay5 = [addr(ALICE), addr(SHOP), i128(5n * XLM)];
  const paid5 = {
    error: null,
    events: [transferEvent(SAC, ALICE, SHOP, 5n * XLM, `USDC:${USDC_ISSUER}`)],
  };

  it("a USDC transfer through its Stellar Asset Contract reads as USDC", async () => {
    const r = await analyze(invoke(SAC, "transfer", pay5), usdcHolders(paid5));
    expect(r.codes).toEqual([]);
    const usdc = r.estimatedChanges.find((c) => c.asset.symbol === "USDC");
    expect(usdc).toMatchObject({
      asset: { id: `stellar:testnet/asset:USDC-${USDC_ISSUER}`, decimals: 7 },
      before: (100n * XLM).toString(),
      delta: (-5n * XLM).toString(),
    });
  });

  it("a contract that is not the SAC but says USDC in its event is its own token", async () => {
    const sim = {
      error: null,
      events: [transferEvent(FAKE, ALICE, SHOP, 5n * XLM, `USDC:${USDC_ISSUER}`)],
    };
    const r = await analyze(invoke(FAKE, "transfer", pay5), usdcHolders(sim, { [FAKE]: "wasm" }));
    expect(r.codes).toContain("UNKNOWN_CONTRACT_EXPOSURE");
    expect(r.codes).toContain("LOSS_PERCENT_UNAVAILABLE");
    expect(r.estimatedChanges.find((c) => c.asset.id.includes("sep41"))).toMatchObject({
      asset: { id: `stellar:testnet/sep41:${FAKE}`, symbol: null, decimals: null },
      before: null,
    });
  });

  it("a call the host rejects fails, and moves nothing", async () => {
    const sim = { error: "HostError: Error(Contract, #10)", events: [] };
    const r = await analyze(invoke(SAC, "transfer", pay5), usdcHolders(sim));
    expect(r.codes).toEqual(["SIMULATION_FAILED"]);
    expect(r.drafts[0]?.details).toEqual({ reason: "Error(Contract, #10)" });
    expect(r.estimatedChanges).toEqual([]);
  });

  it("an unlimited approve to a plain account: the allowance, unlimited, to a wallet", async () => {
    const args = [
      addr(ALICE),
      addr(DRAINER),
      i128(2n ** 127n - 1n),
      nativeToScVal(123_456 + 720, { type: "u32" }),
    ];
    const r = await analyze(invoke(SAC, "approve", args), usdcHolders({ error: null, events: [] }));
    expect(r.codes).toEqual(["APPROVAL_UNLIMITED", "APPROVAL_TO_WALLET"]);
    expect(r.drafts[0]?.values).toEqual({ spender: DRAINER, asset: "USDC", amount: "" });
    expect(r.allowances).toEqual([
      {
        owner: `stellar:testnet:${ALICE}`,
        spender: `stellar:testnet:${DRAINER}`,
        asset: {
          id: `stellar:testnet/asset:USDC-${USDC_ISSUER}`,
          kind: "fungible",
          symbol: "USDC",
          decimals: 7,
        },
        amount: (2n ** 127n - 1n).toString(),
        unlimited: true,
        scope: "token",
        via: "transaction",
        expiresAt: 1_800_000_000 + 720 * 5,
      },
    ]);
  });

  it("value sent to an unknown contract that gives nothing back", async () => {
    const sim = {
      error: null,
      events: [transferEvent(SAC, ALICE, VAULT, 5n * XLM, `USDC:${USDC_ISSUER}`)],
    };
    const r = await analyze(
      invoke(VAULT, "deposit", [addr(ALICE), i128(5n * XLM)]),
      usdcHolders(sim, { [SAC]: "stellar-asset", [VAULT]: "wasm" }),
    );
    expect(r.codes).toContain("UNKNOWN_CONTRACT_EXPOSURE");
    expect(r.drafts.find((d) => d.code === "VALUE_KEPT_BY_UNKNOWN_CONTRACT")?.values).toEqual({
      contract: VAULT,
      amount: "5",
      asset: "USDC",
    });
  });

  it("an authorisation someone else still has to sign", async () => {
    const xdr = invoke(SAC, "transfer", [addr(SHOP), addr(ALICE), i128(1n)], {
      auth: [authBy(SHOP, SAC, "transfer", [addr(SHOP), addr(ALICE), i128(1n)])],
    });
    const sim = {
      error: null,
      events: [transferEvent(SAC, SHOP, ALICE, 1n, `USDC:${USDC_ISSUER}`)],
    };
    const r = await analyze(xdr, usdcHolders(sim));
    expect(r.codes).toEqual(["UNSIGNED_AUTH_ENTRY"]);
    expect(r.drafts[0]?.values).toEqual({ address: SHOP });
  });

  it("deploying a contract is not read yet (fail-closed)", async () => {
    const xdr = new TransactionBuilder(new Account(ALICE, "1"), {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.uploadContractWasm({ wasm: Buffer.from([0, 97, 115, 109]) }))
      .setTimeout(300)
      .build()
      .toXDR();
    const r = await analyze(xdr, people());
    expect(r.codes).toEqual(["OPERATION_NOT_ANALYSED"]);
    expect(r.drafts[0]?.values).toEqual({ operation: "uploadContractWasm" });
  });
});

describe("Stellar adapter: x402", () => {
  // x402 on Stellar: the facilitator is the transaction's source; the agent (ALICE) signs
  // an authorisation for the USDC transfer.
  const args = [addr(ALICE), addr(SHOP), i128(5n * XLM)];
  const xdr = invoke(SAC, "transfer", args, {
    source: FACILITATOR,
    auth: [authBy(ALICE, SAC, "transfer", args)],
  });
  const sim = {
    error: null,
    events: [transferEvent(SAC, ALICE, SHOP, 5n * XLM, `USDC:${USDC_ISSUER}`)],
  };
  const requirements = (over: Record<string, string> = {}) => ({
    origin: "https://shop.example",
    spendHistory: [],
    requirements: {
      scheme: "exact",
      network: "stellar:testnet",
      payTo: SHOP,
      asset: `stellar:testnet/asset:USDC-${USDC_ISSUER}`,
      amount: (5n * XLM).toString(),
      ...over,
    },
  });

  it("pays what the 402 asked: no x402 finding, the agent's own authorisation is not 'someone else's'", async () => {
    const r = await analyze(xdr, usdcHolders(sim), { account: ALICE, payment: requirements() });
    expect(r.codes.filter((c) => c.startsWith("X402_") || c === "UNSIGNED_AUTH_ENTRY")).toEqual([]);
  });

  it("the 402 may name USDC by its contract id", async () => {
    const r = await analyze(xdr, usdcHolders(sim), {
      account: ALICE,
      payment: requirements({ asset: `stellar:testnet/sep41:${SAC}` }),
    });
    expect(r.codes).not.toContain("X402_ASSET_MISMATCH");
  });

  it("another payee, another amount", async () => {
    const r = await analyze(xdr, usdcHolders(sim), {
      account: ALICE,
      payment: requirements({ payTo: DRAINER, amount: "1" }),
    });
    expect(r.codes).toEqual(
      expect.arrayContaining(["X402_DESTINATION_MISMATCH", "X402_AMOUNT_MISMATCH"]),
    );
  });

  it("a payment request with no transfer from the payer", async () => {
    const r = await analyze(xdr, usdcHolders({ error: null, events: [] }), {
      account: ALICE,
      payment: requirements(),
    });
    expect(r.codes).toContain("X402_SHAPE_INVALID");
  });
});

describe("Stellar adapter: smart-wallet spend limit (MerchantSpendPolicy)", () => {
  const WALLET = contractId();
  const POLICY = contractId();
  const OWNER = Keypair.random().publicKey();
  const NOW = 1_800_000_000;
  const STROOP = 1n;
  const half = 5_000_000n; // 0.5 USDC: the per-payment cap

  /** The wallet's stored value for a signer: SignerVal(expiration, limits). */
  function stored(spec: Parameters<typeof encodeSigner>[0]): xdr.ScVal {
    const f = encodeSigner(spec);
    const v = f.type === "scvVec" ? (f.vec ?? []) : [];
    return xdr.ScVal.scvVec([v[0], v[2], v[3]] as xdr.ScVal[]);
  }

  function allowanceVal(a: {
    signer: string;
    capPerTx: bigint;
    status: number;
    expiresAt: number;
  }) {
    const entry = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: sym(k), val: v });
    return xdr.ScVal.scvMap([
      entry("cap_per_day", i128(2n * XLM)),
      entry("cap_per_tx", i128(a.capPerTx)),
      entry("expires_at", xdr.ScVal.scvU64(xdr.Uint64.fromString(String(a.expiresAt)))),
      entry("signer", xdr.ScVal.scvBytes(StrKey.decodeEd25519PublicKey(a.signer))),
      entry("spend_log", xdr.ScVal.scvVec([])),
      entry("status", xdr.ScVal.scvU32(a.status)),
    ]);
  }

  interface World {
    /** Signers on the wallet, by G… key or the policy's C… id. */
    signers: Record<string, xdr.ScVal>;
    /** The merchant's allowance; null: none (NoAllowance). */
    allowance: xdr.ScVal | null;
    availableToday: bigint;
    broken?: boolean;
  }

  const agentKey = (expiresAt = NOW + 86_400) =>
    stored({
      kind: "Ed25519",
      id: ALICE,
      expiresAt,
      limits: new Map([[SAC, [POLICY]]]),
      store: "Temporary",
    });
  const policySigner = stored({
    kind: "Policy",
    id: POLICY,
    expiresAt: null,
    limits: new Map(),
    store: "Persistent",
  });
  const allowance = (more: Partial<Parameters<typeof allowanceVal>[0]> = {}) =>
    allowanceVal({ signer: ALICE, capPerTx: half, status: 0, expiresAt: NOW + 86_400, ...more });
  const world = (more: Partial<World> = {}): World => ({
    signers: { [ALICE]: agentKey(), [POLICY]: policySigner },
    allowance: allowance(),
    availableToday: 2n * XLM,
    ...more,
  });

  function rpcFor(w: World): StellarRpc {
    return fakeRpc(
      [account(ALICE, 100n), account(SHOP, 5n)],
      { [`${SHOP} USDC:${USDC_ISSUER}`]: line(0n) },
      {
        kinds: { [SAC]: "stellar-asset", [WALLET]: "wasm" },
        contractData: async (keys) => {
          if (w.broken) throw new Error("rpc down");
          return keys.map((k) => {
            if (k.contract !== WALLET || k.key.type !== "scvVec") return null;
            const [kind, id] = k.key.vec ?? [];
            const name =
              kind?.type === "scvSymbol" &&
              kind.sym.toString() === "Ed25519" &&
              id?.type === "scvBytes"
                ? StrKey.encodeEd25519PublicKey(Buffer.from(id.bytes.toBytes()))
                : id?.type === "scvAddress"
                  ? Address.fromScAddress(id.address).toString()
                  : "";
            const val = w.signers[name];
            if (!val) return null;
            const temporary = name !== POLICY;
            return (k.durability === "temporary") === temporary ? val : null;
          });
        },
        simulate: async (tx) => {
          const op = tx.operations[0];
          const fn =
            op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract"
              ? op.func.invokeContract.functionName.toString()
              : "";
          if (fn === "get_allowance")
            return w.allowance
              ? { error: null, events: [], result: w.allowance }
              : { error: "HostError: Error(Contract, #3)", events: [] };
          if (fn === "available_today")
            return { error: null, events: [], result: i128(w.availableToday) };
          const args =
            op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract"
              ? op.func.invokeContract.args
              : [];
          const amount = args[2] ? (scValToNative(args[2]) as bigint) : 0n;
          return {
            error: null,
            events: [transferEvent(SAC, WALLET, SHOP, amount, `USDC:${USDC_ISSUER}`)],
          };
        },
      },
    );
  }

  const pay = (amount: bigint, to = SHOP) =>
    invoke(SAC, "transfer", [addr(WALLET), addr(to), i128(amount)], {
      auth: [authBy(WALLET, SAC, "transfer", [addr(WALLET), addr(to), i128(amount)])],
    });
  const reason = (r: Awaited<ReturnType<typeof analyze>>) =>
    r.drafts.find((d) => d.code === "SIMULATION_FAILED")?.details?.reason ?? null;
  const run = (amount: bigint, w: World, to = SHOP) =>
    analyze(pay(amount, to), rpcFor(w), { spendPolicy: POLICY });

  it("within the caps: no refusal", async () => {
    const r = await run(4_000_000n, world());
    expect(reason(r)).toBeNull();
  });

  it("above the per-payment cap: the wallet's refusal is predicted", async () => {
    expect(reason(await run(half + STROOP, world()))).toBe("E_PER_TRANSFER_LIMIT");
  });

  it("above what is left today", async () => {
    expect(reason(await run(4_000_000n, world({ availableToday: 3_000_000n })))).toBe(
      "E_DAILY_LIMIT",
    );
  });

  it("a merchant the owner never granted", async () => {
    expect(reason(await run(STROOP, world({ allowance: null }), DRAINER))).toBe(
      "E_RECEIVER_NOT_ALLOWED",
    );
  });

  it("an expired mandate, on the allowance or on the key", async () => {
    expect(reason(await run(STROOP, world({ allowance: allowance({ expiresAt: NOW - 1 }) })))).toBe(
      "E_MANDATE_EXPIRED",
    );
    const w = world();
    w.signers[ALICE] = agentKey(NOW - 1);
    expect(reason(await run(STROOP, w))).toBe("E_MANDATE_EXPIRED");
  });

  it("a paused or revoked merchant, and a key the allowance is not bound to", async () => {
    expect(reason(await run(STROOP, world({ allowance: allowance({ status: 1 }) })))).toBe(
      "E_PAUSED",
    );
    expect(reason(await run(STROOP, world({ allowance: allowance({ status: 2 }) })))).toBe(
      "E_MANDATE_REVOKED",
    );
    expect(reason(await run(STROOP, world({ allowance: allowance({ signer: OWNER }) })))).toBe(
      "E_NOT_AGENT",
    );
  });

  it("not the policy's to decide: an admin key, no policy on the wallet", async () => {
    const admin = world();
    admin.signers[ALICE] = stored({
      kind: "Ed25519",
      id: ALICE,
      expiresAt: null,
      limits: null,
      store: "Persistent",
    });
    // An admin key is stored persistent; the fake serves it from temporary storage, which
    // the wallet reads first: the same answer.
    expect(reason(await run(10n * XLM, admin))).toBeNull();
    const bare = world();
    delete bare.signers[POLICY];
    expect(reason(await run(10n * XLM, bare))).toBeNull();
  });

  it("state that cannot be read fails closed", async () => {
    expect(reason(await run(STROOP, world({ broken: true })))).toBe("E_VAULT_UNREADABLE");
  });

  describe("the wallet as the account (agent-kit's x402 payment)", () => {
    /** The wallet's USDC in the SAC's `Balance(wallet)` entry; null: no entry. */
    function holding(rpc: StellarRpc, usdc: bigint | null): StellarRpc {
      const inner = rpc.contractData;
      return {
        ...rpc,
        contractData: async (keys) => {
          const vals = await inner(keys);
          return keys.map((k, i) => {
            const tag = k.key.type === "scvVec" ? k.key.vec?.[0] : undefined;
            const isBalance = tag?.type === "scvSymbol" && tag.sym.toString() === "Balance";
            if (!isBalance) return vals[i] ?? null;
            if (k.contract !== SAC || usdc === null) return null;
            const entry = (key: string, val: xdr.ScVal) =>
              new xdr.ScMapEntry({ key: sym(key), val });
            return xdr.ScVal.scvMap([
              entry("amount", i128(usdc)),
              entry("authorized", xdr.ScVal.scvBool(true)),
              entry("clawback", xdr.ScVal.scvBool(false)),
            ]);
          });
        },
      };
    }
    const payment = (payTo = SHOP) => ({
      origin: "https://shop.example",
      spendHistory: [],
      requirements: {
        scheme: "exact",
        network: "stellar:testnet",
        payTo,
        asset: `stellar:testnet/asset:USDC-${USDC_ISSUER}`,
        amount: "4000000",
      },
    });
    const x402 = (w: World, usdc: bigint | null, payTo = SHOP) =>
      analyze(pay(4_000_000n, payTo), holding(rpcFor(w), usdc), {
        spendPolicy: POLICY,
        account: WALLET,
        payment: payment(payTo),
      });

    it("pays what the 402 asked, priced from the wallet's SAC balance", async () => {
      const r = await x402(world(), 10n * XLM);
      expect(r.codes).toEqual([]);
      expect(r.estimatedChanges).toContainEqual(
        expect.objectContaining({
          account: `stellar:testnet:${WALLET}`,
          before: (10n * XLM).toString(),
          delta: "-4000000",
        }),
      );
    });

    it("the wallet's own authorisation is not someone else's to sign", async () => {
      const r = await x402(world(), 10n * XLM);
      expect(r.codes).not.toContain("UNSIGNED_AUTH_ENTRY");
    });

    it("no balance to price it against: the loss rule cannot run (fail-closed)", async () => {
      const r = await x402(world(), null);
      expect(r.codes).toContain("LOSS_PERCENT_UNAVAILABLE");
    });

    it("the policy's refusal still stands", async () => {
      const r = await x402(world({ allowance: null }), 10n * XLM);
      expect(reason(r)).toBe("E_RECEIVER_NOT_ALLOWED");
    });
  });
});

describe("predictRefusal", () => {
  const t = { token: SAC, wallet: VAULT, to: SHOP, amount: 10n };
  const key = {
    kind: "Ed25519" as const,
    expiresAt: null,
    limits: new Map([[SAC, [FAKE]]]),
    store: "Temporary" as const,
  };
  const ok = {
    signer: ALICE,
    capPerTx: 100n,
    status: "Active" as const,
    expiresAt: 2e9,
    availableToday: 100n,
  };

  it("checks the binding before the status, as policy__ does", () => {
    expect(predictRefusal(t, FAKE, ALICE, key, { ...ok, signer: SHOP, status: "Paused" }, 0)).toBe(
      "E_NOT_AGENT",
    );
  });

  it("a key limited to another token, or gated by another policy", () => {
    expect(predictRefusal({ ...t, token: FAKE }, FAKE, ALICE, key, ok, 0)).toBe(
      "E_ASSET_NOT_ALLOWED",
    );
    expect(predictRefusal(t, VAULT, ALICE, key, ok, 0)).toBeNull();
  });
});

describe("Stellar counterparties (ADR-0032)", () => {
  const pay = (destination: string, asset = Asset.native()) =>
    envelope([Operation.payment({ destination, asset, amount: "10" })]);
  /** Valid addresses that share their ends: only the middle bytes and the checksum differ. */
  const [REAL, COPY] = twins();
  const history = (pastPayees: string[], marks: string[] = []) => ({
    payments: async () => ({ pastPayees, marks }),
  });
  const world = (...ids: string[]) => fakeRpc([ALICE, SHOP, ...ids].map((id) => account(id, 100n)));

  /** Two addresses whose checksums end alike, found by trying keys. */
  function twins(): [string, string] {
    const seen = new Map<string, string>();
    for (let i = 0; ; i++) {
      const raw = Buffer.alloc(32, 7);
      raw.writeUInt32BE(i, 16);
      const id = StrKey.encodeEd25519PublicKey(raw);
      const end = id.slice(-3);
      const other = seen.get(end);
      if (other) return [other, id];
      seen.set(end, id);
    }
  }

  it("compares both ends of an address, not the letter every account starts with", () => {
    expect(looksAlike(REAL, COPY)).toBe(true);
    expect(looksAlike(REAL, REAL)).toBe(false);
    expect(looksAlike(ALICE, SHOP)).toBe(false);
  });

  it("names a copy of an account the user paid, and says when it was planted", async () => {
    const r = await analyze(pay(COPY), world(COPY), { history: history([REAL], [COPY]) });
    expect(r.codes).toEqual(["LOOKALIKE_ADDRESS"]);
    expect(r.drafts[0]).toMatchObject({
      values: { address: COPY, expected: REAL },
      details: { imitates: "history", planted: true },
    });
    expect(r.sources).toContainEqual({ name: "payment-history", status: "ok" });
    const real = await analyze(pay(REAL), world(REAL), { history: history([REAL], [COPY]) });
    expect(real.codes).toEqual([]);
  });

  it("names a copy of a known contract or account with no history configured", async () => {
    const r = await analyze(pay(COPY), world(COPY), { known: [REAL] });
    expect(r.drafts[0]?.details).toMatchObject({ imitates: "known" });
    expect(r.sources).toContainEqual({ name: "payment-history", status: "skipped" });
  });

  it("is a caution, never a pass, when the history does not load", async () => {
    const down = {
      payments: async () => {
        throw new Error("down");
      },
    };
    const r = await analyze(pay(SHOP), people(), { history: down });
    expect(r.codes).toEqual(["COUNTERPARTY_HISTORY_UNAVAILABLE"]);
    expect(r.sources).toContainEqual({ name: "payment-history", status: "unavailable" });
  });

  it("dates a payee by its sequence number, and calls one that does not exist new", async () => {
    const ledger = 123_456;
    const aged = (ledgers: number) =>
      fakeRpc([
        account(ALICE, 100n),
        account(SHOP, 5n, { sequence: (BigInt(ledger - ledgers) << 32n) + 9n }),
      ]);
    expect((await analyze(pay(SHOP), aged(FRESH_LEDGERS - 1))).codes).toEqual([
      "REPUTATION_FRESH_ACCOUNT",
    ]);
    expect((await analyze(pay(SHOP), aged(FRESH_LEDGERS))).codes).toEqual([]);
    const created = envelope([
      Operation.createAccount({ destination: NOBODY, startingBalance: "5" }),
    ]);
    const r = await analyze(created, people());
    expect(r.codes).toEqual(["REPUTATION_FRESH_ACCOUNT"]);
    expect(r.drafts[0]?.details).toEqual({ createdAtLedger: null });
  });

  it("blocks a trustline to an asset whose issuer is on a list", async () => {
    const xdr = envelope([Operation.changeTrust({ asset: new Asset("GIFT", DRAINER) })]);
    const r = await analyze(xdr, people(), { flagged: () => new Map([[DRAINER, "LISTED"]]) });
    expect(r.drafts).toContainEqual({
      code: "KNOWN_MALICIOUS_ADDRESS",
      values: { address: DRAINER },
      details: { registry: { reasonCode: "LISTED" } },
    });
  });

  it("fails closed when the fetched list is not there", async () => {
    const r = await analyze(pay(SHOP), people(), {
      flagged: () => {
        throw new Error("not loaded");
      },
    });
    expect(r.codes).toEqual(["REPUTATION_DATA_UNAVAILABLE"]);
    expect(r.sources).toContainEqual({ name: "reported-list", status: "unavailable" });
  });

  it("names a classic asset whose code is a call to act", async () => {
    const xdr = envelope([Operation.changeTrust({ asset: new Asset("CLAIM", SHOP) })]);
    expect((await analyze(xdr, people())).codes).toContain("TOKEN_LABEL_INSTRUCTIONS");
  });

  it("applies the fee rule, and blocks on rules whose source it does not have", async () => {
    const core = (more: object) => ({ ...balanced, core: { ...balanced.core, ...more } });
    const codes = async (more: object) =>
      (await analyze(pay(SHOP), people(), { policy: core(more) })).codes;
    expect(await codes({ maxFee: "99" })).toEqual(["EXCESSIVE_FEE"]);
    expect(await codes({ maxFee: "100" })).toEqual([]);
    expect(await codes({ minReputationTrust: "known" })).toEqual(["REPUTATION_DATA_UNAVAILABLE"]);
    expect(
      await codes({ compliance: { required: false, allowedCountries: ["TR"], minTier: null } }),
    ).toEqual(["COMPLIANCE_DATA_UNAVAILABLE"]);
  });

  it("reads payees and planted senders from Horizon's payments", async () => {
    const records = [
      { type: "payment", from: ALICE, to: SHOP, amount: "5.0" },
      { type: "payment", from: COPY, to: ALICE, amount: "0.0000001" },
      { type: "payment", from: SHOP, to: ALICE, amount: "1.0" },
      { type: "create_account", funder: ALICE, account: NOBODY, starting_balance: "1.0" },
      {
        type: "invoke_host_function",
        asset_balance_changes: [{ from: ALICE, to: REAL, amount: "2.0" }],
      },
    ];
    const api = (res: Response) =>
      new HorizonHistory("https://h.example", 1000, async () => res).payments(ALICE);
    expect(await api(Response.json({ _embedded: { records } }))).toEqual({
      pastPayees: [SHOP, NOBODY, REAL],
      marks: [COPY],
    });
    expect(await api(new Response("", { status: 404 }))).toEqual({ pastPayees: [], marks: [] });
    await expect(api(new Response("", { status: 429 }))).rejects.toThrow("429");
  });
});
