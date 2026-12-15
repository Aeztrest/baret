import {
  Networks,
  scValToNative,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { buildAll, demoIds } from "../scripts/build.js";
import { REQUESTS, VIEWS } from "./generated.js";

function callOf(envelope: string) {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.PUBLIC) as Transaction;
  const op = tx.operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") {
    throw new Error("not a contract call");
  }
  const c = op.func.invokeContract;
  return {
    source: tx.source,
    fn: c.functionName.toString(),
    args: c.args.map((a) => scValToNative(a) as unknown),
    auth: op.auth?.length ?? 0,
  };
}

describe("the generated envelopes", () => {
  it("are current with the registry: run `generate` when this fails", () => {
    expect({ requests: REQUESTS, views: VIEWS }).toEqual(buildAll());
  });

  it("are the agent paying from the wallet, as the page says", () => {
    const ids = demoIds();
    expect(callOf(REQUESTS.pay)).toEqual({
      source: ids.agent,
      fn: "transfer",
      args: [ids.wallet, ids.merchant, 1_000_000n],
      auth: 0,
    });
    expect(callOf(REQUESTS["over-limit"]).args).toEqual([ids.wallet, ids.merchant, 6_000_000n]);
    expect(callOf(REQUESTS["wrong-receiver"]).args).toEqual([
      ids.wallet,
      ids.promptPayee,
      1_000_000n,
    ]);
    expect(callOf(VIEWS.allowance).fn).toBe("get_allowance");
    expect(callOf(VIEWS.balance).args).toEqual([ids.wallet]);
  });
});
