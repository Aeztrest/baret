/**
 * Reads the Stellar demo's agent wallet for the web panel (/stellar): JSON-RPC over plain
 * fetch to Stellar RPC, no Stellar SDK, so it runs in a browser bundle. Every read is a
 * simulated view call; nothing here signs or submits.
 */
import { getChain, getDeployment, getShowcase } from "@baret/chains";
import { REQUESTS, VIEWS } from "./generated.js";
import { readScVal, type Sc, strkey, struct } from "./xdr.js";

export const DEMO_CHAIN = "stellar:pubnet" as const;

/** The demo's accounts and contracts, from the registry (deployments/stellar-pubnet.json). */
export function demoAccounts(): {
  wallet: string;
  agent: string;
  merchant: string;
  promptPayee: string;
  policy: string;
} {
  const s = getShowcase(DEMO_CHAIN);
  const ids = {
    wallet: s.DemoAgentWallet?.address,
    agent: s.DemoAgent?.address,
    merchant: s.DemoMerchant?.address,
    promptPayee: s.DemoPromptPayee?.address,
    policy: getDeployment(DEMO_CHAIN, "MerchantSpendPolicy")?.address,
  };
  for (const [k, v] of Object.entries(ids)) {
    if (!v) throw new Error(`${DEMO_CHAIN}: no ${k} in the registry`);
  }
  return ids as Record<keyof typeof ids, string>;
}

export function demoRpcUrl(): string {
  const url = getChain(DEMO_CHAIN)?.publicRpcUrl;
  if (!url) throw new Error(`${DEMO_CHAIN} has no public RPC in the registry`);
  return url;
}

/** An account's or a contract's page on the chain's explorer. */
export function explorerAddress(id: string): string {
  const chain = getChain(DEMO_CHAIN);
  if (!chain) throw new Error(`${DEMO_CHAIN} is not in the registry`);
  const page = chain.explorer.address.replace("{address}", id);
  // stellar.expert names a contract's page /contract/, an account's /account/.
  return id.startsWith("C") ? page.replace("/account/", "/contract/") : page;
}

export const SCENARIOS = ["pay", "over-limit", "wrong-receiver"] as const;
export type ScenarioName = (typeof SCENARIOS)[number];

/** One request of the agent as Baret's /v1/analyze takes it. */
export function demoAnalyzeBody(name: ScenarioName): {
  chain: typeof DEMO_CHAIN;
  request: { kind: "transaction"; xdr: string };
  policyTemplate: "balanced";
} {
  return {
    chain: DEMO_CHAIN,
    request: { kind: "transaction", xdr: REQUESTS[name] },
    policyTemplate: "balanced",
  };
}

export type AllowanceStatus = "Active" | "Paused" | "Revoked";

export interface WalletState {
  /** The merchant's allowance on the policy; null: the owner granted none. */
  allowance: {
    status: AllowanceStatus;
    /** The key the allowance is bound to (the agent's). */
    signer: string;
    /** USDC base units (7 decimals). */
    capPerTx: bigint;
    capPerDay: bigint;
    /** Unix seconds: the agent may pay until then. */
    expiresAt: number;
    /** What the agent may still pay in the trailing 24 hours. */
    availableToday: bigint;
  } | null;
  /** The wallet's USDC, base units. */
  balance: bigint;
  /** The ledger the reads were simulated at. */
  ledger: number;
}

type Fetch = typeof fetch;

interface Simulated {
  error?: string;
  results?: { xdr: string }[];
  latestLedger: number;
}

async function simulate(url: string, transaction: string, f: Fetch): Promise<Simulated> {
  const res = await f(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "baret",
      method: "simulateTransaction",
      params: { transaction },
    }),
  });
  if (!res.ok) throw new Error(`Stellar RPC ${res.status}`);
  const body = (await res.json()) as { result?: Simulated; error?: unknown };
  if (body.error !== undefined || body.result === undefined) throw new Error("Stellar RPC error");
  return body.result;
}

function result(s: Simulated, what: string): Sc {
  const raw = s.results?.[0]?.xdr;
  if (s.error || !raw) throw new Error(`${what}: ${s.error ?? "no result"}`);
  return readScVal(raw);
}

function big(v: Sc | undefined, what: string): bigint {
  if (typeof v !== "bigint") throw new Error(`${what} is not an integer`);
  return v;
}

const STATUS: readonly AllowanceStatus[] = ["Active", "Paused", "Revoked"];

/** NoAllowance in the policy's errors: the owner granted this merchant nothing. */
const NO_ALLOWANCE = "Error(Contract, #3)";

/** The merchant's allowance and the wallet's USDC, read at one ledger each. */
export async function readWallet(
  url: string = demoRpcUrl(),
  f: Fetch = fetch,
): Promise<WalletState> {
  const [allowance, available, balance] = await Promise.all([
    simulate(url, VIEWS.allowance, f),
    simulate(url, VIEWS.availableToday, f),
    simulate(url, VIEWS.balance, f),
  ]);
  const state: WalletState = {
    allowance: null,
    balance: big(result(balance, "balance"), "balance"),
    ledger: Math.min(allowance.latestLedger, available.latestLedger, balance.latestLedger),
  };
  if (allowance.error?.includes(NO_ALLOWANCE)) return state;
  const a = struct(result(allowance, "get_allowance"));
  const status = typeof a.status === "number" ? STATUS[a.status] : undefined;
  if (!status) throw new Error("allowance status unknown");
  if (!(a.signer instanceof Uint8Array)) throw new Error("allowance signer is not a key");
  state.allowance = {
    status,
    signer: strkey("account", a.signer),
    capPerTx: big(a.cap_per_tx, "cap_per_tx"),
    capPerDay: big(a.cap_per_day, "cap_per_day"),
    expiresAt: Number(big(a.expires_at, "expires_at")),
    availableToday: big(result(available, "available_today"), "available_today"),
  };
  return state;
}

/** USDC base units (7 decimals) to a short amount: at most 2 decimals, cut, no trailing zeros. */
export function formatUsdc(units: bigint): string {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const whole = v / 10_000_000n;
  const frac = ((v % 10_000_000n) / 100_000n).toString().padStart(2, "0").replace(/0+$/, "");
  const s = frac ? `${whole}.${frac}` : `${whole}`;
  return neg && s !== "0" ? `-${s}` : s;
}
