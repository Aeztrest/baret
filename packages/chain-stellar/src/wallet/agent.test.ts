import { getChain } from "@baret/chains";
import type { ChainConfig } from "@baret/core";
import {
  Account,
  Address,
  Asset,
  Keypair,
  Networks,
  nativeToScVal,
  Operation,
  StrKey,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { x402Asset } from "../engine/index.js";
import {
  agentKey,
  settledBy,
  stellarSettlement,
  stellarWallet,
  stellarX402Offer,
  usdcContract,
} from "./agent.js";
import { spendLimitNet } from "./spend-policy.js";

/**
 * The agent wallet's offline half: reading a 402, what it refuses to sign, and the
 * signature on a transaction it may sign. Preparing and sending need a network; they ran
 * against mainnet through a local API (docs/chains/stellar.md, T3.5).
 */

const CHAIN = "stellar:testnet";
// Throwaway keys made for the test; they hold nothing anywhere.
const key = Keypair.random();
const other = Keypair.random();
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 7));
const SAC = usdcContract(CHAIN) as string;
const RPC = "https://rpc.invalid";

const wallet = (smartWallet?: string) =>
  stellarWallet({ chain: CHAIN, key, rpcUrl: RPC, ...(smartWallet ? { smartWallet } : {}) });

function envelope(source: string, op: xdr.Operation): string {
  return new TransactionBuilder(new Account(source, "41"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(300)
    .build()
    .toXDR();
}

/** A token transfer whose `from` must authorise it with an address-credential entry. */
function transferFrom(from: string): xdr.Operation {
  const args = [
    new Address(from).toScVal(),
    new Address(other.publicKey()).toScVal(),
    nativeToScVal(5n, { type: "i128" }),
  ];
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(from).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(SAC).toScAddress(),
          functionName: "transfer",
          args,
        }),
      ),
      subInvocations: [],
    }),
  });
  return Operation.invokeContractFunction({
    contract: SAC,
    function: "transfer",
    args,
    auth: [auth],
  });
}

describe("Stellar agent wallet", () => {
  it("knows the network's USDC contract, the same as the spend limit's", () => {
    expect(SAC).toBe(spendLimitNet(CHAIN, RPC).usdc);
  });

  it("takes only an S… secret seed", () => {
    expect(agentKey(key.secret()).publicKey()).toBe(key.publicKey());
    expect(() => agentKey(key.publicKey())).toThrow(/secret seed/);
    expect(() => agentKey(`0x${"1".repeat(64)}`)).toThrow(/secret seed/);
  });

  it("protects the smart wallet when it has one, else the key's own account", () => {
    expect(wallet().account).toBe(`${CHAIN}:${key.publicKey()}`);
    expect(wallet(WALLET)).toMatchObject({ address: WALLET, agent: key.publicKey() });
    expect(() => wallet(key.publicKey())).toThrow(/C… contract/);
  });

  it("asks Baret about the exact transaction it would sign", () => {
    const xdr = envelope(key.publicKey(), Operation.bumpSequence({ bumpTo: "50" }));
    expect(wallet().callRequest({ xdr })).toEqual({ kind: "transaction", xdr });
  });

  it("signs a classic transaction from the agent's key", async () => {
    const xdr = envelope(
      key.publicKey(),
      Operation.payment({ destination: other.publicKey(), asset: Asset.native(), amount: "1" }),
    );
    const signed = TransactionBuilder.fromXDR(await wallet().sign({ xdr }), Networks.TESTNET);
    expect(signed.signatures).toHaveLength(1);
    const signature = signed.signatures[0]?.signature;
    if (!signature) throw new Error("not signed");
    expect(key.verify(signed.hash(), Buffer.from(signature.toBytes()))).toBe(true);
  });

  it("refuses a transaction from another source, and one needing another signature", async () => {
    const pay = Operation.payment({
      destination: other.publicKey(),
      asset: Asset.native(),
      amount: "1",
    });
    await expect(wallet().sign({ xdr: envelope(other.publicKey(), pay) })).rejects.toThrow(
      /source must be the agent's key/,
    );
    const theirs = envelope(key.publicKey(), transferFrom(other.publicKey()));
    await expect(wallet(WALLET).sign({ xdr: theirs })).rejects.toThrow(
      `needs a signature from ${other.publicKey()}`,
    );
    const tx = TransactionBuilder.fromXDR(theirs, Networks.TESTNET) as Transaction;
    expect(tx.signatures).toHaveLength(0);
  });

  it("pays x402 only out of a smart wallet", async () => {
    const offer = stellarX402Offer(CHAIN, [accept()]);
    if (!offer) throw new Error("no offer");
    await expect(wallet().x402.authorize(offer, 0)).rejects.toThrow(/smart wallet/);
  });
});

function accept(over: Record<string, unknown> = {}) {
  return {
    scheme: "exact",
    network: CHAIN,
    amount: "1000000",
    asset: SAC,
    payTo: other.publicKey(),
    maxTimeoutSeconds: 60,
    extra: { areFeesSponsored: true },
    ...over,
  };
}

describe("stellarX402Offer", () => {
  it("reads USDC by its contract as the asset Baret's policies list", () => {
    expect(stellarX402Offer(CHAIN, [accept()])?.requirements).toEqual({
      scheme: "exact",
      network: CHAIN,
      payTo: other.publicKey(),
      asset: `${CHAIN}/asset:USDC-GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`,
      amount: "1000000",
    });
  });

  it("names any other token by its contract", () => {
    expect(stellarX402Offer(CHAIN, [accept({ asset: WALLET })])?.requirements.asset).toBe(
      `${CHAIN}/sep41:${WALLET}`,
    );
  });

  it("agrees with the engine on what an entry's asset is (TB.24b-2)", () => {
    const chain = getChain(CHAIN) as ChainConfig;
    for (const asset of [SAC, WALLET]) {
      const offer = stellarX402Offer(CHAIN, [accept({ asset })]);
      expect(x402Asset(chain, asset)).toBe(offer?.requirements.asset);
    }
  });

  it("skips what it cannot pay: another network, no fee sponsor, a bad amount or payee", () => {
    for (const bad of [
      { network: "stellar:pubnet" },
      { scheme: "upto" },
      { extra: {} },
      { amount: "0" },
      { amount: "1.5" },
      { payTo: "not-an-address" },
      { asset: other.publicKey() },
    ]) {
      expect(stellarX402Offer(CHAIN, [accept(bad)])).toBeNull();
    }
    expect(stellarX402Offer(CHAIN, [accept({ extra: {} }), accept()])?.accept).toEqual(accept());
  });
});

describe("x402 settlement on Stellar (TB.24d-1)", () => {
  const SAC = StrKey.encodeContract(Buffer.alloc(32, 1));
  const OTHER_TOKEN = StrKey.encodeContract(Buffer.alloc(32, 2));
  const WALLET = StrKey.encodeContract(Buffer.alloc(32, 3));
  const PAY_TO = Keypair.random().publicKey();
  const accept = { asset: SAC, payTo: PAY_TO, amount: "1000000" };
  const transfer = (from: string, to: string, amount: bigint, contract = SAC) => ({
    contract,
    topics: [
      xdr.ScVal.scvSymbol("transfer"),
      new Address(from).toScVal(),
      new Address(to).toScVal(),
    ],
    data: nativeToScVal(amount, { type: "i128" }),
  });

  it("confirms exactly the amount from the wallet to payTo on the asset", () => {
    expect(settledBy([transfer(WALLET, PAY_TO, 1_000_000n)], WALLET, accept)).toEqual({
      status: "confirmed",
      amount: "1000000",
    });
  });

  it.each([
    ["moved more", [transfer(WALLET, PAY_TO, 2_000_000n)]],
    ["paid someone else", [transfer(WALLET, Keypair.random().publicKey(), 1_000_000n)]],
    ["moved another token", [transfer(WALLET, PAY_TO, 1_000_000n, OTHER_TOKEN)]],
    ["moved nothing", []],
  ])("reports a transaction that %s", (_n, events) => {
    expect(settledBy(events, WALLET, accept).status).toBe("mismatch");
  });

  it("reads the transaction from RPC: missing is pending, failed or not a hash is a mismatch", async () => {
    const tx = "ab".repeat(32);
    const server = (status: string) => ({
      getTransaction: async () => ({ status }) as never,
    });
    expect(await stellarSettlement(server("NOT_FOUND"), WALLET, accept, tx)).toEqual({
      status: "pending",
    });
    expect((await stellarSettlement(server("FAILED"), WALLET, accept, tx)).status).toBe("mismatch");
    expect((await stellarSettlement(server("SUCCESS"), WALLET, accept, "nope")).status).toBe(
      "mismatch",
    );
    const down = {
      getTransaction: async () => {
        throw new Error("429");
      },
    };
    expect((await stellarSettlement(down, WALLET, accept, tx)).status).toBe("unavailable");
  });
});
