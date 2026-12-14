import { InvalidRequestError } from "@baret/core";
import {
  FeeBumpTransaction,
  Networks,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

/** The network passphrase per CAIP-2 chain: it is part of what a signature covers. */
export const PASSPHRASES: Record<string, string> = {
  "stellar:pubnet": Networks.PUBLIC,
  "stellar:testnet": Networks.TESTNET,
};

/**
 * A base64 TransactionEnvelope → the transaction that runs. A fee bump is unwrapped: its
 * outer layer only pays the fee, the inner transaction is what changes state.
 */
export function decodeEnvelope(xdr: string, chain: string): Transaction {
  const passphrase = PASSPHRASES[chain];
  if (!passphrase) throw new InvalidRequestError(`no Stellar network for ${chain}`);
  let env: Transaction | FeeBumpTransaction;
  try {
    env = TransactionBuilder.fromXDR(xdr, passphrase);
  } catch {
    throw new InvalidRequestError("xdr is not a Stellar transaction envelope");
  }
  return env instanceof FeeBumpTransaction ? env.innerTransaction : env;
}
