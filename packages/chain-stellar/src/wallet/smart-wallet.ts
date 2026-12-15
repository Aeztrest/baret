import {
  Address,
  authorizeEntry,
  hash,
  type Keypair,
  nativeToScVal,
  StrKey,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

/**
 * The passkey-kit smart wallet (a C-account) the spend limit runs on (T3.3): its signer
 * types as the contract encodes them, its address, and the signature its `__check_auth`
 * reads. Written against the stellar-sdk directly instead of the `passkey-kit` package,
 * which pins an older stellar-sdk whose XDR objects do not mix with this one. The
 * encodings are checked against real mainnet transactions in wallet.test.ts.
 */

/**
 * passkey-kit's smart-wallet wasm, already installed on testnet and mainnet (read from
 * both networks on 2026-10-02 in the legacy repo; the mainnet agent wallet runs it). Only
 * a new wallet's deploy uses it.
 */
export const SMART_WALLET_WASM_HASH =
  "fdefad64b96837147e1c333e51f537b696eab925e9f147e63d597c04e3c903f0";

export type SignerStore = "Persistent" | "Temporary";

/**
 * Which contracts a signer may authorise. null: anything (an admin key). A map: only
 * calls to those contracts, each needing the listed policy contracts to approve too
 * (null: no co-signer). An empty map: nothing at all.
 */
export type SignerLimits = ReadonlyMap<string, readonly string[] | null> | null;

export interface SignerSpec {
  kind: "Ed25519" | "Policy";
  /** `G…` for an Ed25519 key, `C…` for a policy contract. */
  id: string;
  /** Unix seconds, inclusive; null never expires. */
  expiresAt: number | null;
  limits: SignerLimits;
  store: SignerStore;
}

/** A signer as the wallet stores it (`SignerVal`). */
export interface StoredSigner {
  kind: "Ed25519" | "Policy";
  expiresAt: number | null;
  limits: SignerLimits;
  store: SignerStore;
}

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const vec = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
const opt = (v: xdr.ScVal | null) => v ?? xdr.ScVal.scvVoid();

/** `SignerKey`: how the wallet names a signer, and the key of its storage entry. */
export function signerKey(kind: SignerSpec["kind"], id: string): xdr.ScVal {
  return kind === "Ed25519"
    ? vec([sym("Ed25519"), xdr.ScVal.scvBytes(rawEd25519(id))])
    : vec([sym("Policy"), new Address(contractId(id)).toScVal()]);
}

/** `Signer`, the argument of `__constructor`, `add_signer` and `update_signer`. */
export function encodeSigner(s: SignerSpec): xdr.ScVal {
  const key =
    s.kind === "Ed25519"
      ? xdr.ScVal.scvBytes(rawEd25519(s.id))
      : new Address(contractId(s.id)).toScVal();
  return vec([sym(s.kind), key, ...signerFields(s)]);
}

function signerFields(s: Pick<SignerSpec, "expiresAt" | "limits" | "store">): xdr.ScVal[] {
  if (s.expiresAt !== null && (!Number.isSafeInteger(s.expiresAt) || s.expiresAt <= 0)) {
    throw new Error("a signer's expiry must be a positive unix time");
  }
  const expiration = vec([
    opt(s.expiresAt === null ? null : nativeToScVal(BigInt(s.expiresAt), { type: "u64" })),
  ]);
  const limits = vec([opt(s.limits === null ? null : limitsMap(s.limits))]);
  return [expiration, limits, vec([sym(s.store)])];
}

function limitsMap(limits: ReadonlyMap<string, readonly string[] | null>): xdr.ScVal {
  const entries = [...limits].map(
    ([contract, cosigners]) =>
      new xdr.ScMapEntry({
        key: new Address(contractId(contract)).toScVal(),
        val: opt(cosigners === null ? null : vec(cosigners.map((p) => signerKey("Policy", p)))),
      }),
  );
  return xdr.ScVal.scvMap(sortedEntries(entries));
}

/** The host rejects a map whose keys are not in order. */
function sortedEntries(entries: xdr.ScMapEntry[]): xdr.ScMapEntry[] {
  return entries.sort((a, b) => Buffer.compare(a.key.toXdr(), b.key.toXdr()));
}

/**
 * Reads a stored signer entry (`SignerVal` under the `SignerKey`). Throws on a shape this
 * module does not write: a signer the tooling cannot reason about is not trusted.
 */
export function decodeStoredSigner(val: xdr.ScVal, store: SignerStore): StoredSigner {
  const native = scValToNative(val) as unknown;
  if (!Array.isArray(native) || native.length !== 3) throw badSigner();
  const [kind, expiration, limits] = native as [unknown, unknown, unknown];
  if (kind !== "Ed25519" && kind !== "Policy") throw badSigner();
  return { kind, expiresAt: decodeExpiry(expiration), limits: decodeLimits(limits), store };
}

function decodeExpiry(v: unknown): number | null {
  if (!Array.isArray(v) || v.length !== 1) throw badSigner();
  const [at] = v as [unknown];
  if (at === null || at === undefined) return null;
  if (typeof at !== "bigint") throw badSigner();
  return Number(at);
}

function decodeLimits(v: unknown): SignerLimits {
  if (!Array.isArray(v) || v.length !== 1) throw badSigner();
  const [map] = v as [unknown];
  if (map === null || map === undefined) return null;
  if (typeof map !== "object") throw badSigner();
  const out = new Map<string, readonly string[] | null>();
  for (const [contract, cosigners] of Object.entries(map as Record<string, unknown>)) {
    if (cosigners === null || cosigners === undefined) {
      out.set(contract, null);
      continue;
    }
    if (!Array.isArray(cosigners)) throw badSigner();
    out.set(
      contract,
      cosigners.map((k: unknown) => {
        if (!Array.isArray(k) || k[0] !== "Policy" || typeof k[1] !== "string") throw badSigner();
        return k[1] as string;
      }),
    );
  }
  return out;
}

const badSigner = () => new Error("the wallet holds a signer of a shape this tool does not read");

/**
 * The wallet a `G…` admin key deploys: passkey-kit's rule, the deployer is the key's
 * account and the salt is the hash of its raw public key. The same key always maps to
 * the same wallet on a network.
 */
export function walletAddressOf(owner: string, networkPassphrase: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(networkPassphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(owner).toScAddress(),
          salt: walletSalt(owner),
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXdr()));
}

export function walletSalt(owner: string): Buffer {
  return Buffer.from(hash(rawEd25519(owner)));
}

/** `Signatures`: one Ed25519 signature, keyed by the signer that made it. */
export function ed25519Signatures(publicKey: string, signature: Uint8Array): xdr.ScVal {
  if (signature.length !== 64) throw new Error("an Ed25519 signature is 64 bytes");
  return vec([
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: signerKey("Ed25519", publicKey),
        val: vec([sym("Ed25519"), xdr.ScVal.scvBytes(Buffer.from(signature))]),
      }),
    ]),
  ]);
}

/**
 * Signs one of the wallet's authorisation entries with an Ed25519 signer of the wallet.
 * The entry moves to address-bound credentials first (CAP-71), as passkey-kit does: the
 * wallet's address is then part of what is signed, so the signature cannot be replayed
 * on another wallet with the same signer.
 */
export function signWalletEntry(
  entry: xdr.SorobanAuthorizationEntry,
  key: Keypair,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<xdr.SorobanAuthorizationEntry> {
  const creds = entry.credentials;
  const bound =
    creds.type === "sorobanCredentialsAddress"
      ? new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(creds.address),
          rootInvocation: entry.rootInvocation,
        })
      : entry;
  if (bound.credentials.type !== "sorobanCredentialsAddressV2") {
    throw new Error(`cannot sign ${bound.credentials.type} credentials for the wallet`);
  }
  return authorizeEntry(
    bound,
    async (_preimage, payload) => ({
      signatureScVal: ed25519Signatures(key.publicKey(), key.sign(Buffer.from(payload))),
    }),
    validUntilLedger,
    networkPassphrase,
  );
}

/** The address an address-credential entry authorises for; null for the source account. */
export function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = entry.credentials;
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return Address.fromScAddress(c.address.address).toString();
    case "sorobanCredentialsAddressV2":
      return Address.fromScAddress(c.addressV2.address).toString();
    case "sorobanCredentialsSourceAccount":
      return null;
    default:
      throw new Error(`unsupported credentials ${c.type}`);
  }
}

function rawEd25519(id: string): Buffer {
  if (!StrKey.isValidEd25519PublicKey(id)) throw new Error(`${id} is not a G… public key`);
  return Buffer.from(StrKey.decodeEd25519PublicKey(id));
}

function contractId(id: string): string {
  if (!StrKey.isValidContract(id)) throw new Error(`${id} is not a C… contract address`);
  return id;
}
