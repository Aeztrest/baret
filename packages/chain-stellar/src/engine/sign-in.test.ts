import { getChain, policyContext } from "@baret/chains";
import { type ChainConfig, createPolicy } from "@baret/core";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createStellarAdapter, type StellarRpc } from "./index.js";

/** SEP-10 challenges (TB.4a). */

const chain = getChain("stellar:testnet") as ChainConfig;
const SERVER = Keypair.random().publicKey();
const ALICE = Keypair.random().publicKey();
const BOB = Keypair.random().publicKey();
// Any other read would throw: a challenge touches no account.
const rpc = { latestLedger: async () => 9 } as unknown as StellarRpc;
const adapter = createStellarAdapter(() => ({ rpc, flagged: new Map(), spendPolicy: null }));

function challenge(sequence = "-1", web: string | null = "auth.bank.com") {
  const b = new TransactionBuilder(new Account(SERVER, sequence), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  }).addOperation(
    Operation.manageData({ source: ALICE, name: "bank.com auth", value: "n".repeat(64) }),
  );
  if (web) {
    b.addOperation(Operation.manageData({ source: SERVER, name: "web_auth_domain", value: web }));
  }
  return b.setTimeout(900).build().toXDR();
}

const analyze = (origin: string | null, account = ALICE, xdr = challenge()) =>
  adapter.analyze({
    chain,
    request: adapter.requestSchema.parse({ kind: "transaction", xdr }),
    account: `${chain.id}:${account}`,
    policy: createPolicy("balanced", policyContext(chain)),
    payment: null,
    origin,
    now: 1_800_000_000,
  });
const codes = async (...a: Parameters<typeof analyze>) =>
  (await analyze(...a)).drafts.map((d) => d.code);

describe("SEP-10 sign-in challenges (TB.4a)", () => {
  it("clears a challenge at its home domain or at the host that issued it", async () => {
    expect(await codes("https://bank.com")).toEqual([]);
    expect(await codes("https://auth.bank.com")).toEqual([]);
    expect(await codes("https://bank.com", ALICE, challenge("-1", null))).toEqual([]);
  });

  it("blocks a challenge another site hands over, and warns when the site is not known", async () => {
    const r = await analyze("https://evil.example");
    expect(r.drafts).toMatchObject([
      { code: "SIGN_IN_DOMAIN_MISMATCH", values: { origin: "evil.example", expected: "bank.com" } },
    ]);
    expect(await codes(null)).toEqual(["SIGN_IN_ORIGIN_UNKNOWN"]);
  });

  it("blocks a challenge for another account", async () => {
    expect(await codes("https://bank.com", BOB)).toEqual(["SIGN_IN_ACCOUNT_MISMATCH"]);
  });

  it("does not take a transaction that can run for a challenge", async () => {
    // It goes on to read the ledger's accounts, which this RPC does not have.
    await expect(analyze("https://bank.com", ALICE, challenge("5"))).rejects.toThrow();
  });
});
