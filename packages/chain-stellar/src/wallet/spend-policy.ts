import { getChain, getDeployment } from "@baret/chains";
import { parseCaip19 } from "@baret/core";
import {
  Account,
  Address,
  Asset,
  type Keypair,
  nativeToScVal,
  Operation,
  rpc,
  StrKey,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { PASSPHRASES } from "../engine/decode.js";
import {
  readSoroban,
  type SendOptions,
  type Sent,
  SorobanRefusal,
  type StellarNet,
  sendSoroban,
} from "./send.js";
import {
  decodeStoredSigner,
  encodeSigner,
  type SignerSpec,
  SMART_WALLET_WASM_HASH,
  type StoredSigner,
  signerKey,
  walletAddressOf,
  walletSalt,
} from "./smart-wallet.js";

/**
 * The agent spend limit on Stellar (T3.3): a passkey-kit smart wallet holds the funds,
 * `MerchantSpendPolicy` (contracts/stellar) enforces the caps, and the agent's own
 * Ed25519 key is a wallet signer that may only `transfer` one token, with the policy
 * approving every use. The owner's key sets the limits; the agent's key only pays, and
 * cannot raise its own caps (every write here needs the wallet's admin signer).
 *
 * Ported from the legacy `Baret-Stellar` `packages/agent-guard/src/spend-policy.ts`.
 * Added: `renew`, which extends an expired or expiring mandate without touching its caps.
 */

export type StellarChain = "stellar:testnet" | "stellar:pubnet";

export interface SpendLimitNet extends StellarNet {
  /** The MerchantSpendPolicy deployment on this network. */
  policy: string;
  /** The network's USDC Stellar Asset Contract. */
  usdc: string;
}

/** Atomic units per token unit: SAC assets have 7 decimals. */
export const DECIMALS = 7;
/** The policy refuses a longer mandate (`MAX_MANDATE_SECONDS` in its source). */
export const MAX_MANDATE_SECONDS = 365 * 86_400;

/** `PolicyError` in contracts/stellar/merchant-spend-policy/src/lib.rs. */
export const POLICY_ERRORS: Readonly<Record<number, string>> = {
  1: "NotInstalled",
  2: "StillInstalled",
  3: "NoAllowance",
  4: "NotActive",
  5: "ExceedsPerTx",
  6: "ExceedsDailyCap",
  7: "InvalidAmount",
  8: "MandateExpired",
  9: "NotAllowed",
  10: "WrongSigner",
  11: "Revoked",
  12: "InvalidMandate",
};

/** The smart wallet's own errors (passkey-kit's interface, vendored in contracts/stellar). */
export const WALLET_ERRORS: Readonly<Record<number, string>> = {
  100: "SignerNotFound",
  101: "SignerAlreadyExists",
  102: "SignerExpired",
  103: "LastAdminSigner",
  104: "LastSigner",
  110: "MissingContext",
  111: "SignatureKeyValueMismatch",
};

/**
 * The rules that refused a call, by name where the contract is the policy or the wallet:
 * `["MerchantSpendPolicy.ExceedsPerTx", "wallet.MissingContext"]`. Other contracts'
 * codes stay numeric.
 */
export function refusalReasons(e: SorobanRefusal, net: SpendLimitNet, wallet: string): string[] {
  return e.contractErrors.map(({ contract, code }) => {
    if (contract === net.policy) return `MerchantSpendPolicy.${POLICY_ERRORS[code] ?? `#${code}`}`;
    if (contract === wallet) return `wallet.${WALLET_ERRORS[code] ?? `#${code}`}`;
    return `${contract}#${code}`;
  });
}

function refusedWith(e: unknown, policy: string, name: string): boolean {
  return (
    e instanceof SorobanRefusal &&
    e.contractErrors.some((c) => c.contract === policy && POLICY_ERRORS[c.code] === name)
  );
}

export type AllowanceStatus = "Active" | "Paused" | "Revoked";
const STATUS: readonly AllowanceStatus[] = ["Active", "Paused", "Revoked"];

export interface AllowanceView {
  /** The agent key (`G…`) the merchant's allowance is bound to. */
  signer: string;
  capPerTx: bigint;
  capPerDay: bigint;
  status: AllowanceStatus;
  /** Unix seconds. */
  expiresAt: number;
  availableToday: bigint;
}

export interface Grant {
  /** Who the agent may pay (`G…` or `C…`). */
  merchant: string;
  /** The agent's Ed25519 key (`G…`), added to the wallet as a limited signer. */
  agent: string;
  /** The SEP-41 token (`C…`) the agent's key is limited to. */
  token: string;
  capPerTx: bigint;
  capPerDay: bigint;
  mandateSeconds: number;
}

/** The settings of a network, from the chain registry. */
export function spendLimitNet(chain: StellarChain, rpcUrl: string): SpendLimitNet {
  const config = getChain(chain);
  const policy = getDeployment(chain, "MerchantSpendPolicy");
  const passphrase = PASSPHRASES[chain];
  const usdc = config?.usdc ? parseCaip19(config.usdc.id)?.assetReference : undefined;
  if (!config || !policy || !passphrase || !usdc) {
    throw new Error(`${chain} has no spend-limit deployment in packages/chains`);
  }
  const [code, issuer] = usdc.split("-");
  return {
    chain,
    passphrase,
    server: new rpc.Server(rpcUrl),
    policy: policy.address,
    usdc: new Asset(code as string, issuer).contractId(passphrase),
  };
}

/** "0.5" → 5000000 at 7 decimals. Refuses zero, signs, exponents and extra decimals. */
export function parseAmount(text: string, decimals: number): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m || (m[2]?.length ?? 0) > decimals) {
    throw new Error(`"${text}" is not an amount with at most ${decimals} decimals`);
  }
  const atomic =
    BigInt(m[1] as string) * 10n ** BigInt(decimals) +
    BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
  if (atomic <= 0n) throw new Error("the amount must be more than zero");
  return atomic;
}

export function formatAmount(atomic: bigint, decimals: number): string {
  const s = atomic.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

function checkMandate(seconds: number): void {
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_MANDATE_SECONDS) {
    throw new Error("the mandate must be a whole number of seconds, at most a year");
  }
}

/**
 * What `renew` writes: the same key, caps and token limits, with a new expiry. Refuses
 * anything it would have to guess about: a paused or revoked merchant (renewing would
 * reopen it: `set_allowance` makes it active), a key that is no longer on the wallet, or
 * a key the policy does not gate.
 */
export function renewalPlan(
  allowance: AllowanceView,
  signer: StoredSigner | null,
  policy: string,
  mandateSeconds: number,
  now: number,
): {
  allowance: Pick<AllowanceView, "signer" | "capPerTx" | "capPerDay"> & { mandateSeconds: number };
  signer: SignerSpec;
} {
  checkMandate(mandateSeconds);
  if (allowance.status !== "Active") {
    throw new Error(
      `the merchant is ${allowance.status.toLowerCase()}: renewing would reopen it; grant it again on purpose`,
    );
  }
  if (signer?.kind !== "Ed25519") {
    throw new Error(`${allowance.signer} is not a signer on the wallet any more; grant it again`);
  }
  const limits = signer.limits;
  if (!limits || limits.size === 0 || [...limits.values()].some((c) => !c?.includes(policy))) {
    throw new Error(
      "the agent key is not limited by the spend policy on every token; not renewing it",
    );
  }
  return {
    allowance: {
      signer: allowance.signer,
      capPerTx: allowance.capPerTx,
      capPerDay: allowance.capPerDay,
      mandateSeconds,
    },
    signer: {
      kind: "Ed25519",
      id: allowance.signer,
      expiresAt: now + mandateSeconds,
      limits,
      store: signer.store,
    },
  };
}

/**
 * The owner's side: the wallet, the policy on it, and the merchant grants. Every call is
 * signed by `owner`, the wallet's admin key and the fee payer.
 */
export class SpendLimitOwner {
  /** The owner's wallet: derived from its key, the same before and after the deploy. */
  readonly wallet: string;

  constructor(
    private readonly net: SpendLimitNet,
    private readonly owner: Keypair,
    private readonly opts: SendOptions = {},
  ) {
    this.wallet = walletAddressOf(owner.publicKey(), net.passphrase);
  }

  async walletExists(): Promise<boolean> {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(this.wallet).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    return (await this.net.server.getLedgerEntries(key)).entries.length > 0;
  }

  /** Deploys the wallet with the owner as its only, unlimited admin signer. */
  deployWallet(): Promise<Sent | null> {
    const admin = encodeSigner({
      kind: "Ed25519",
      id: this.owner.publicKey(),
      expiresAt: null,
      limits: null,
      store: "Persistent",
    });
    return sendSoroban(
      this.net,
      "wallet deploy",
      this.owner,
      (auth) =>
        Operation.createCustomContract({
          address: new Address(this.owner.publicKey()),
          wasmHash: Buffer.from(SMART_WALLET_WASM_HASH, "hex"),
          salt: walletSalt(this.owner.publicKey()),
          constructorArgs: [admin],
          auth,
        }),
      null,
      this.opts,
    );
  }

  /**
   * Adds the policy as a wallet signer, which runs its `install` hook. Its limits are an
   * empty map: it can authorise nothing alone, only approve a key that names it.
   */
  installPolicy(): Promise<Sent | null> {
    return this.walletCall("policy install", "add_signer", [
      encodeSigner({
        kind: "Policy",
        id: this.net.policy,
        expiresAt: null,
        limits: new Map(),
        store: "Persistent",
      }),
    ]);
  }

  /**
   * Grants the merchant's caps bound to the agent key, then adds (or updates) that key as
   * a signer limited to `token` and gated by the policy. The allowance goes first so the
   * key is never live without a cap behind it. The key expires with the mandate.
   */
  async grant(g: Grant, now = nowSeconds()): Promise<Sent[]> {
    if (!StrKey.isValidEd25519PublicKey(g.agent)) throw new Error("the agent must be a G… key");
    if (!StrKey.isValidContract(g.token)) throw new Error("the token must be a C… contract");
    if (g.capPerTx <= 0n || g.capPerDay <= 0n) throw new Error("caps must be more than zero");
    if (g.capPerTx > g.capPerDay) throw new Error("the per-payment cap is above the daily cap");
    checkMandate(g.mandateSeconds);
    const existing = await this.signer("Ed25519", g.agent);
    return this.writeGrant(
      g.merchant,
      {
        signer: g.agent,
        capPerTx: g.capPerTx,
        capPerDay: g.capPerDay,
        mandateSeconds: g.mandateSeconds,
      },
      {
        kind: "Ed25519",
        id: g.agent,
        expiresAt: now + g.mandateSeconds,
        limits: new Map([[g.token, [this.net.policy]]]),
        store: "Temporary",
      },
      existing !== null,
    );
  }

  /** Extends the merchant's mandate by `mandateSeconds` from now; caps and key unchanged. */
  async renew(merchant: string, mandateSeconds: number, now = nowSeconds()): Promise<Sent[]> {
    const allowance = await this.allowance(merchant);
    if (!allowance) throw new Error(`no allowance for ${merchant} on ${this.wallet}`);
    const signer = await this.signer("Ed25519", allowance.signer);
    const plan = renewalPlan(allowance, signer, this.net.policy, mandateSeconds, now);
    return this.writeGrant(merchant, plan.allowance, plan.signer, true);
  }

  private async writeGrant(
    merchant: string,
    a: { signer: string; capPerTx: bigint; capPerDay: bigint; mandateSeconds: number },
    signer: SignerSpec,
    update: boolean,
  ): Promise<Sent[]> {
    const sent: (Sent | null)[] = [];
    sent.push(
      await this.policyCall("set_allowance", [
        new Address(this.wallet).toScVal(),
        new Address(merchant).toScVal(),
        xdr.ScVal.scvBytes(Buffer.from(StrKey.decodeEd25519PublicKey(a.signer))),
        nativeToScVal(a.capPerTx, { type: "i128" }),
        nativeToScVal(a.capPerDay, { type: "i128" }),
        nativeToScVal(BigInt(a.mandateSeconds), { type: "u64" }),
      ]),
    );
    const fn = update ? "update_signer" : "add_signer";
    sent.push(await this.walletCall(`${fn} (agent key)`, fn, [encodeSigner(signer)]));
    return sent.filter((s): s is Sent => s !== null);
  }

  pause(merchant: string): Promise<Sent | null> {
    return this.policyCall("pause", this.pair(merchant));
  }

  resume(merchant: string): Promise<Sent | null> {
    return this.policyCall("resume", this.pair(merchant));
  }

  /** Final: only a new grant reopens the merchant. */
  revoke(merchant: string): Promise<Sent | null> {
    return this.policyCall("revoke", this.pair(merchant));
  }

  /** Moves `amount` of `token` from the owner's account into the wallet. */
  fund(token: string, amount: bigint): Promise<Sent | null> {
    return sendSoroban(
      this.net,
      "fund",
      this.owner,
      (auth) =>
        Operation.invokeContractFunction({
          contract: token,
          function: "transfer",
          args: [
            new Address(this.owner.publicKey()).toScVal(),
            new Address(this.wallet).toScVal(),
            nativeToScVal(amount, { type: "i128" }),
          ],
          auth,
        }),
      null,
      this.opts,
    );
  }

  allowance(merchant: string): Promise<AllowanceView | null> {
    return readAllowance(this.net, this.wallet, merchant, this.owner.publicKey());
  }

  signer(kind: SignerSpec["kind"], id: string): Promise<StoredSigner | null> {
    return readSigner(this.net, this.wallet, kind, id);
  }

  private pair(merchant: string): xdr.ScVal[] {
    return [new Address(this.wallet).toScVal(), new Address(merchant).toScVal()];
  }

  private policyCall(fn: string, args: xdr.ScVal[]): Promise<Sent | null> {
    return this.call(fn, this.net.policy, fn, args);
  }

  private walletCall(label: string, fn: string, args: xdr.ScVal[]): Promise<Sent | null> {
    return this.call(label, this.wallet, fn, args);
  }

  private call(label: string, contract: string, fn: string, args: xdr.ScVal[]) {
    return sendSoroban(
      this.net,
      label,
      this.owner,
      (auth) => Operation.invokeContractFunction({ contract, function: fn, args, auth }),
      { wallet: this.wallet, key: this.owner },
      this.opts,
    );
  }
}

/**
 * The agent's side: pays `amount` of `token` from the wallet to `merchant`, authorised
 * only by the agent's key, which also pays the fee. The wallet asks the policy, so a
 * payment over a cap, to another merchant, while paused or after the mandate fails in
 * simulation and nothing is sent.
 */
export function payMerchant(
  net: SpendLimitNet,
  agent: Keypair,
  p: { wallet: string; token: string; merchant: string; amount: bigint },
  opts: SendOptions = {},
): Promise<Sent | null> {
  if (p.amount <= 0n) throw new Error("the amount must be more than zero");
  return sendSoroban(
    net,
    "payment",
    agent,
    (auth) =>
      Operation.invokeContractFunction({
        contract: p.token,
        function: "transfer",
        args: [
          new Address(p.wallet).toScVal(),
          new Address(p.merchant).toScVal(),
          nativeToScVal(p.amount, { type: "i128" }),
        ],
        auth,
      }),
    { wallet: p.wallet, key: agent },
    opts,
  );
}

/** The merchant's allowance on the wallet; null when there is none. `viewer`: any `G…`. */
export async function readAllowance(
  net: SpendLimitNet,
  wallet: string,
  merchant: string,
  viewer: string,
): Promise<AllowanceView | null> {
  const source = new Account(viewer, "0");
  const call = (fn: string) =>
    Operation.invokeContractFunction({
      contract: net.policy,
      function: fn,
      args: [new Address(wallet).toScVal(), new Address(merchant).toScVal()],
    });
  let raw: xdr.ScVal;
  try {
    raw = await readSoroban(net, "get_allowance", source, call("get_allowance"));
  } catch (e) {
    if (refusedWith(e, net.policy, "NoAllowance")) return null;
    throw e;
  }
  const a = scValToNative(raw) as {
    signer: Uint8Array;
    cap_per_tx: bigint;
    cap_per_day: bigint;
    status: number;
    expires_at: bigint;
  };
  const status = STATUS[a.status];
  if (!status) throw new Error(`unknown allowance status ${a.status}`);
  const available = scValToNative(
    await readSoroban(net, "available_today", source, call("available_today")),
  ) as bigint;
  return {
    signer: StrKey.encodeEd25519PublicKey(Buffer.from(a.signer)),
    capPerTx: a.cap_per_tx,
    capPerDay: a.cap_per_day,
    status,
    expiresAt: Number(a.expires_at),
    availableToday: available,
  };
}

/** A signer entry of the wallet (temporary storage first, as the wallet reads it). */
export async function readSigner(
  net: StellarNet,
  wallet: string,
  kind: SignerSpec["kind"],
  id: string,
): Promise<StoredSigner | null> {
  const stores = ["Temporary", "Persistent"] as const;
  const keys = stores.map((store) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(wallet).toScAddress(),
        key: signerKey(kind, id),
        durability:
          store === "Temporary"
            ? xdr.ContractDataDurability.temporary
            : xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const { entries } = await net.server.getLedgerEntries(...keys);
  for (const [i, store] of stores.entries()) {
    const want = (keys[i] as xdr.LedgerKey).toXdr("base64");
    const entry = entries.find((e) => e.key.toXdr("base64") === want);
    if (!entry) continue;
    const val = entry.val;
    if (val.type !== "contractData") throw new Error("unexpected ledger entry for a signer");
    return decodeStoredSigner(val.contractData.val, store);
  }
  return null;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
