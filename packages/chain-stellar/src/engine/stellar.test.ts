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
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  BASE_RESERVE,
  createStellarAdapter,
  type StellarAccount,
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
): StellarRpc {
  return {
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
  opts: { policy?: GuardPolicy; flagged?: Map<string, string> } = {},
) {
  const adapter = createStellarAdapter(() => ({ rpc, flagged: opts.flagged ?? new Map() }));
  const input: AdapterInput = {
    chain,
    request: adapter.requestSchema.parse({ kind: "transaction", xdr }),
    account: null,
    policy: opts.policy ?? balanced,
    payment: null,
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
    expect(r.codes).toEqual(["SIMULATION_FAILED"]);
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
    expect((await analyze(fresh, people())).codes).toEqual([]);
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
    const adapter = createStellarAdapter(() => ({ rpc: people(), flagged: new Map() }));
    expect(await adapter.health(chain)).toMatchObject({ reachable: true, rightChain: true });
    const pubnet = getChain("stellar:pubnet") as ChainConfig;
    expect(await adapter.health(pubnet)).toMatchObject({ reachable: true, rightChain: false });
  });
});
