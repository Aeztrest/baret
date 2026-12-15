import {
  Address,
  buildAuthorizationEntryPreimage,
  hash,
  Keypair,
  Networks,
  StrKey,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import fx from "./fixtures/mainnet-agent-wallet.json" with { type: "json" };
import { contractErrors, SorobanRefusal } from "./send.js";
import {
  decodeStoredSigner,
  ed25519Signatures,
  encodeSigner,
  entryAddress,
  signWalletEntry,
  walletAddressOf,
} from "./smart-wallet.js";
import { parseAmount, refusalReasons, renewalPlan, spendLimitNet } from "./spend-policy.js";

const tx = (envelope: string) =>
  TransactionBuilder.fromXDR(envelope, Networks.PUBLIC) as Transaction;

function invoke(envelope: string) {
  const op = tx(envelope).operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") {
    throw new Error("fixture is not a contract call");
  }
  return { call: op.func.invokeContract, auth: op.auth ?? [] };
}

/** The wallet's address-bound credentials of a signed fixture entry. */
function boundCreds(entry: xdr.SorobanAuthorizationEntry) {
  const c = entry.credentials;
  if (c.type !== "sorobanCredentialsAddressV2") throw new Error(`fixture has ${c.type}`);
  return c.addressV2;
}

/** The one Ed25519 signature inside a `Signatures` value. */
function signatureOf(sig: xdr.ScVal): Buffer {
  if (sig.type !== "scvVec") throw new Error("not a Signatures value");
  const map = sig.vec?.[0];
  if (map?.type !== "scvMap" || map.map?.length !== 1) throw new Error("expected one signature");
  const val = map.map[0]?.val;
  if (val?.type !== "scvVec" || val.vec?.[1]?.type !== "scvBytes") throw new Error("bad signature");
  return Buffer.from(val.vec[1].bytes.toBytes());
}

function verifies(entry: xdr.SorobanAuthorizationEntry, signer: string): boolean {
  const creds = boundCreds(entry);
  const payload = hash(
    buildAuthorizationEntryPreimage(
      entry,
      creds.signatureExpirationLedger,
      Networks.PUBLIC,
    ).toXdr(),
  );
  return Keypair.fromPublicKey(signer).verify(payload, signatureOf(creds.signature));
}

describe("smart wallet encodings (checked against mainnet)", () => {
  it("derives the wallet a key deploys", () => {
    expect(walletAddressOf(fx.owner, Networks.PUBLIC)).toBe(fx.wallet);
    expect(walletAddressOf(fx.owner, Networks.TESTNET)).not.toBe(fx.wallet);
  });

  it("encodes the agent signer exactly as the mainnet add_signer call did", () => {
    const { call } = invoke(fx.addAgentSigner.envelope);
    expect(call.functionName.toString()).toBe("add_signer");
    const sent = call.args[0] as xdr.ScVal;
    const ours = encodeSigner({
      kind: "Ed25519",
      id: fx.agent,
      expiresAt: 1_793_996_253,
      limits: new Map([[fx.usdc, [fx.policy]]]),
      store: "Temporary",
    });
    expect(ours.toXdr("base64")).toBe(sent.toXdr("base64"));
  });

  it("builds the same Signatures value the agent's mainnet payment carried", () => {
    const [entry] = invoke(fx.agentPayment.envelope).auth;
    if (!entry) throw new Error("no auth entry");
    expect(entryAddress(entry)).toBe(fx.wallet);
    const creds = boundCreds(entry);
    const sig = signatureOf(creds.signature);
    expect(ed25519Signatures(fx.agent, sig).toXdr("base64")).toBe(creds.signature.toXdr("base64"));
  });

  it("hashes the payload the mainnet signers signed (address-bound preimage)", () => {
    const [payment] = invoke(fx.agentPayment.envelope).auth;
    const [grant] = invoke(fx.setAllowance.envelope).auth;
    if (!payment || !grant) throw new Error("no auth entry");
    expect(verifies(payment, fx.agent)).toBe(true);
    expect(verifies(grant, fx.owner)).toBe(true);
    expect(verifies(payment, fx.owner)).toBe(false);
  });
});

describe("signWalletEntry", () => {
  it("moves the entry to address-bound credentials and signs it", async () => {
    const key = Keypair.random();
    const [paid] = invoke(fx.agentPayment.envelope).auth;
    if (!paid) throw new Error("no auth entry");
    const unsigned = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(fx.wallet).toScAddress(),
          nonce: xdr.Int64.fromString("42"),
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: paid.rootInvocation,
    });
    const signed = await signWalletEntry(unsigned, key, 1_000_000, Networks.PUBLIC);
    expect(signed.credentials.type).toBe("sorobanCredentialsAddressV2");
    expect(boundCreds(signed).signatureExpirationLedger).toBe(1_000_000);
    expect(verifies(signed, key.publicKey())).toBe(true);
  });

  it("refuses to sign a source-account entry", async () => {
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: (invoke(fx.agentPayment.envelope).auth[0] as xdr.SorobanAuthorizationEntry)
        .rootInvocation,
    });
    expect(() => signWalletEntry(entry, Keypair.random(), 1, Networks.PUBLIC)).toThrow(
      /sorobanCredentialsSourceAccount/,
    );
  });
});

describe("decodeStoredSigner", () => {
  it("reads back what encodeSigner wrote, minus the key and storage", () => {
    const written = encodeSigner({
      kind: "Ed25519",
      id: fx.agent,
      expiresAt: 1_800_000_000,
      limits: new Map([[fx.usdc, [fx.policy]]]),
      store: "Temporary",
    });
    const fields = written.type === "scvVec" ? (written.vec ?? []) : [];
    // SignerVal::Ed25519(expiration, limits): the variant, then the two middle fields.
    const stored = xdr.ScVal.scvVec([fields[0], fields[2], fields[3]] as xdr.ScVal[]);
    expect(decodeStoredSigner(stored, "Temporary")).toEqual({
      kind: "Ed25519",
      expiresAt: 1_800_000_000,
      limits: new Map([[fx.usdc, [fx.policy]]]),
      store: "Temporary",
    });
  });

  it("reads an admin key (no expiry, no limits)", () => {
    const written = encodeSigner({
      kind: "Ed25519",
      id: fx.owner,
      expiresAt: null,
      limits: null,
      store: "Persistent",
    });
    const fields = written.type === "scvVec" ? (written.vec ?? []) : [];
    const stored = xdr.ScVal.scvVec([fields[0], fields[2], fields[3]] as xdr.ScVal[]);
    expect(decodeStoredSigner(stored, "Persistent")).toMatchObject({
      expiresAt: null,
      limits: null,
    });
  });

  it("refuses a shape it does not know", () => {
    expect(() => decodeStoredSigner(xdr.ScVal.scvU32(1), "Persistent")).toThrow();
  });
});

describe("parseAmount", () => {
  it("reads decimal token amounts into atomic units", () => {
    expect(parseAmount("0.5", 7)).toBe(5_000_000n);
    expect(parseAmount("2", 7)).toBe(20_000_000n);
    expect(parseAmount("0.0000001", 7)).toBe(1n);
  });

  it("refuses zero, negatives, too many decimals and junk", () => {
    for (const bad of ["0", "-1", "0.00000001", "1e3", "", "abc", "1.2.3"]) {
      expect(() => parseAmount(bad, 7)).toThrow();
    }
  });
});

describe("renewalPlan", () => {
  const allowance = {
    signer: fx.agent,
    capPerTx: 5_000_000n,
    capPerDay: 20_000_000n,
    status: "Active" as const,
    expiresAt: 1_793_996_252,
    availableToday: 20_000_000n,
  };
  const signer = {
    kind: "Ed25519" as const,
    expiresAt: 1_793_996_253,
    limits: new Map([[fx.usdc, [fx.policy]]]),
    store: "Temporary" as const,
  };

  it("keeps the caps, the key and its limits; moves only the expiry", () => {
    const plan = renewalPlan(allowance, signer, fx.policy, 30 * 86_400, 1_800_000_000);
    expect(plan.allowance).toEqual({
      signer: fx.agent,
      capPerTx: 5_000_000n,
      capPerDay: 20_000_000n,
      mandateSeconds: 30 * 86_400,
    });
    expect(plan.signer).toEqual({
      kind: "Ed25519",
      id: fx.agent,
      expiresAt: 1_800_000_000 + 30 * 86_400,
      limits: signer.limits,
      store: "Temporary",
    });
  });

  it("refuses a paused or revoked merchant", () => {
    for (const status of ["Paused", "Revoked"] as const) {
      expect(() =>
        renewalPlan({ ...allowance, status }, signer, fx.policy, 86_400, 1_800_000_000),
      ).toThrow(new RegExp(status.toLowerCase()));
    }
  });

  it("refuses a missing key, an admin-like key, or one the policy does not gate", () => {
    expect(() => renewalPlan(allowance, null, fx.policy, 86_400, 1)).toThrow(/not a signer/);
    expect(() => renewalPlan(allowance, { ...signer, limits: null }, fx.policy, 86_400, 1)).toThrow(
      /policy/,
    );
    expect(() =>
      renewalPlan(
        allowance,
        { ...signer, limits: new Map([[fx.usdc, null]]) },
        fx.policy,
        86_400,
        1,
      ),
    ).toThrow(/policy/);
  });

  it("refuses a mandate the contract would refuse", () => {
    expect(() => renewalPlan(allowance, signer, fx.policy, 0, 1)).toThrow(/mandate/);
    expect(() => renewalPlan(allowance, signer, fx.policy, 366 * 86_400, 1)).toThrow(/mandate/);
  });
});

describe("refusals", () => {
  const net = spendLimitNet("stellar:pubnet", "https://example.invalid");
  const errorEvent = (contract: string, code: number) =>
    new xdr.DiagnosticEvent({
      inSuccessfulContractCall: false,
      event: new xdr.ContractEvent({
        ext: xdr.ExtensionPoint.v0(),
        contractId: new xdr.ContractId(StrKey.decodeContract(contract)),
        type: xdr.ContractEventType.diagnostic,
        body: xdr.ContractEventBody.v0(
          new xdr.ContractEventV0({
            topics: [
              xdr.ScVal.scvSymbol("error"),
              xdr.ScVal.scvError(xdr.ScError.sceContract(code)),
            ],
            data: xdr.ScVal.scvVoid(),
          }),
        ),
      }),
    });

  it("keeps each code where it began and names the policy's and the wallet's", () => {
    // The over-cap payment of the testnet rehearsal: the policy raises 5, the wallet
    // re-raises it, then adds its own 110.
    const errors = contractErrors([
      errorEvent(net.policy, 5),
      errorEvent(fx.wallet, 5),
      errorEvent(fx.wallet, 110),
    ]);
    expect(errors).toEqual([
      { contract: net.policy, code: 5 },
      { contract: fx.wallet, code: 110 },
    ]);
    const refusal = new SorobanRefusal("payment", "HostError: Error(Auth, InvalidAction)", errors);
    expect(refusalReasons(refusal, net, fx.wallet)).toEqual([
      "MerchantSpendPolicy.ExceedsPerTx",
      "wallet.MissingContext",
    ]);
    expect(refusal.message).toContain("#5 in");
  });
});
