import {
  type ApprovalView,
  approvalViewSchema,
  type GuardPolicy,
  guardPolicySchema,
} from "@baret/core";
import { z } from "zod";

/**
 * The account routes (ADR-0018), through the site's own /api rewrite, so the session cookie
 * is first-party. Every answer is read with a schema; anything else is an error.
 */
const BASE = "/api/v1";

const key = z.object({
  id: z.string(),
  prefix: z.string(),
  label: z.string(),
  plan: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type AccountKey = z.infer<typeof key>;

/** Paid plans, where this deployment sells them (TP.10). */
const billing = z.object({
  environment: z.enum(["sandbox", "live"]),
  clientToken: z.string(),
  plans: z.array(z.string()),
  subscription: z
    .object({
      plan: z.string(),
      status: z.string(),
      renewsAt: z.string().nullable(),
      endsAt: z.string().nullable(),
    })
    .nullable(),
});
export type Billing = z.infer<typeof billing>;

const accountAnswer = z.object({
  account: z.object({
    name: z.string(),
    createdAt: z.string(),
    /** Where approval requests go (TB.24g-2); null: none confirmed yet. */
    approvalEmail: z.string().nullable().default(null),
  }),
  keys: z.array(key),
  maxKeys: z.number().int().positive(),
  /** The plan all the account's keys share (TP.7b); an older API sends none. */
  plan: z
    .object({
      name: z.string(),
      monthlyChecks: z.number().int().positive().nullable(),
      usedThisMonth: z.number().int().nonnegative(),
    })
    .optional(),
  /** Null, or left out by an older API: no plan is sold here. */
  billing: billing.nullable().default(null),
  /** The current terms and when this account accepted them; an older API sends none. */
  terms: z.object({ version: z.string(), acceptedAt: z.string().nullable() }).optional(),
});
export type Account = z.infer<typeof accountAnswer>;

const created = key.extend({ key: z.string().regex(/^bk_[A-Za-z0-9_-]{43}$/) });
const count = z.number().int().nonnegative();
const usage = z.object({
  usedThisMonth: count,
  resetsAt: z.string(),
  usage: z.array(z.object({ day: z.string(), chain: z.string(), checks: count })),
});
export type KeyUsage = z.infer<typeof usage>;
const errorAnswer = z.object({ error: z.object({ code: z.string() }) });

/** The sign-in providers the API may offer (ADR-0018, ADR-0019). */
export const PROVIDERS = ["github", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];
const providersAnswer = z.object({ providers: z.array(z.string()) });

/** The account, or why there is none: signed out, sign-in not set up, or an error. */
export type AccountState =
  | { kind: "signedIn"; account: Account }
  | { kind: "signedOut"; providers: Provider[] }
  | { kind: "unavailable" }
  | { kind: "error" };

async function errorCode(res: Response): Promise<string | null> {
  const parsed = errorAnswer.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data.error.code : null;
}

/** Signed out: the buttons to show are the providers the API has set up; none is "not open". */
async function signedOut(signal?: AbortSignal): Promise<AccountState> {
  const res = await fetch(`${BASE}/auth/providers`, signal ? { signal } : {});
  const parsed = providersAnswer.safeParse(await res.json().catch(() => null));
  if (!res.ok || !parsed.success) return { kind: "error" };
  const providers = PROVIDERS.filter((p) => parsed.data.providers.includes(p));
  return providers.length > 0 ? { kind: "signedOut", providers } : { kind: "unavailable" };
}

export async function loadAccount(signal?: AbortSignal): Promise<AccountState> {
  try {
    const res = await fetch(`${BASE}/account`, {
      headers: { accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401) return signedOut(signal);
    if (res.status === 503 && (await errorCode(res)) === "sign_in_unavailable") {
      return { kind: "unavailable" };
    }
    if (!res.ok) return { kind: "error" };
    const parsed = accountAnswer.safeParse(await res.json());
    return parsed.success ? { kind: "signedIn", account: parsed.data } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

/** Account writes are JSON from this origin (the API checks the Origin, ADR-0018). */
// A JSON content type only with a body: the API refuses an empty JSON body (400), which
// once made sign-out and revoke do nothing.
const write = (method: "POST" | "PUT" | "DELETE", path: string, body?: object) =>
  fetch(`${BASE}${path}`, {
    method,
    headers: body
      ? { "content-type": "application/json", accept: "application/json" }
      : { accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** "changed": the texts moved on since the account was read, so they have to be shown again. */
export async function acceptTerms(version: string): Promise<"done" | "changed" | "failed"> {
  try {
    const res = await write("POST", "/account/terms", { version });
    return res.ok ? "done" : res.status === 409 ? "changed" : "failed";
  } catch {
    return "failed";
  }
}

export async function createKey(
  label: string,
): Promise<{ ok: true; key: string; row: AccountKey } | { ok: false; limit: boolean }> {
  try {
    const res = await write("POST", "/account/keys", { label });
    if (res.status === 409) return { ok: false, limit: true };
    const parsed = created.safeParse(await res.json().catch(() => null));
    if (res.status !== 201 || !parsed.success) return { ok: false, limit: false };
    const { key: secret, ...row } = parsed.data;
    return { ok: true, key: secret, row };
  } catch {
    return { ok: false, limit: false };
  }
}

export async function revokeKey(id: string): Promise<boolean> {
  try {
    return (await write("DELETE", `/account/keys/${encodeURIComponent(id)}`)).ok;
  } catch {
    return false;
  }
}

const keyPath = (id: string) => `${BASE}/account/keys/${encodeURIComponent(id)}`;

/** One own key's checks over the last days; null when it could not be read. */
export async function keyUsage(
  id: string,
  days: number,
  signal?: AbortSignal,
): Promise<KeyUsage | null> {
  try {
    const res = await fetch(`${keyPath(id)}/usage?days=${days}`, { ...(signal ? { signal } : {}) });
    const parsed = usage.safeParse(await res.json().catch(() => null));
    return res.ok && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const keyPolicies = z.object({
  policies: z.array(
    z.object({ chain: z.string(), policy: guardPolicySchema, updatedAt: z.string() }),
  ),
});
export type KeyPolicy = z.infer<typeof keyPolicies>["policies"][number];

/** The rules bound to one own key, per chain; null when they could not be read. */
export async function loadPolicies(id: string, signal?: AbortSignal): Promise<KeyPolicy[] | null> {
  try {
    const res = await fetch(`${keyPath(id)}/policies`, { ...(signal ? { signal } : {}) });
    const parsed = keyPolicies.safeParse(await res.json().catch(() => null));
    return res.ok && parsed.success ? parsed.data.policies : null;
  } catch {
    return null;
  }
}

/** Binds a policy to a key on one chain; null takes the binding away. */
export async function savePolicy(
  id: string,
  chain: string,
  policy: GuardPolicy | null,
): Promise<boolean> {
  try {
    return (await write("PUT", `/account/keys/${encodeURIComponent(id)}/policy`, { chain, policy }))
      .ok;
  } catch {
    return false;
  }
}

const units = z.string().regex(/^\d+$/);
const budget = z.object({
  chain: z.string(),
  asset: z.string(),
  hour: units,
  day: units,
  days30: units,
  payments30d: count,
  perTx: units.nullable(),
  perHour: units.nullable(),
  perDay: units.nullable(),
  approveAbove: units.nullable(),
  alertAtPercent: z.number().nullable(),
});
export type Budget = z.infer<typeof budget>;

const agent = z.object({
  keyId: z.string(),
  lastCheckAt: z.string().nullable(),
  lastCheckDay: z.string().nullable(),
  checksToday: count,
  checksMonth: count,
  checks30d: count,
  cautions30d: count.nullable(),
  blocked30d: count.nullable(),
  budgets: z.array(budget),
  rules: z.array(z.object({ chain: z.string(), readable: z.boolean() })),
});
export type Agent = z.infer<typeof agent>;

const ownApproval = approvalViewSchema.extend({ keyId: z.string(), createdAt: z.string() });
export type OwnApproval = z.infer<typeof ownApproval>;

const overview = z.object({
  now: z.string(),
  agents: z.array(agent),
  approvals: z.array(ownApproval),
  latestPayment: z.string().nullable(),
});
export type Overview = z.infer<typeof overview>;

async function readOwn<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) {
  const res = await fetch(`${BASE}/account/${path}`, { ...(signal ? { signal } : {}) });
  if (res.status === 401) return "signedOut" as const;
  const parsed = schema.safeParse(await res.json().catch(() => null));
  return res.ok && parsed.success ? parsed.data : null;
}

/** What the account's agents did and what waits; null when it could not be read. */
export async function loadOverview(signal?: AbortSignal): Promise<Overview | "signedOut" | null> {
  try {
    return await readOwn("overview", overview, signal);
  } catch {
    return null;
  }
}

const payment = z.object({
  id: z.string(),
  keyId: z.string(),
  chain: z.string(),
  asset: z.string(),
  payTo: z.string(),
  amount: units,
  origin: z.string(),
  decision: z.enum(["safe", "caution"]),
  at: z.string(),
});
export type Payment = z.infer<typeof payment>;
const paymentsPage = z.object({ payments: z.array(payment), next: z.string().nullable() });
export type PaymentsPage = z.infer<typeof paymentsPage>;

/** One page of allowed payments, newest first; null when it could not be read. */
export async function loadPayments(
  page: { key?: string | null; before?: string | null },
  signal?: AbortSignal,
): Promise<PaymentsPage | null> {
  const query = new URLSearchParams();
  if (page.key) query.set("key", page.key);
  if (page.before) query.set("before", page.before);
  try {
    const answer = await readOwn(`payments?${query}`, paymentsPage, signal);
    return answer === "signedOut" ? null : answer;
  } catch {
    return null;
  }
}

const spendingAnswer = z.object({
  spending: z.array(
    z.object({
      day: z.string(),
      keyId: z.string(),
      chain: z.string(),
      asset: z.string(),
      amount: units,
      payments: count,
    }),
  ),
});
export type DaySpending = z.infer<typeof spendingAnswer>["spending"][number];

export async function loadSpending(
  days: number,
  signal?: AbortSignal,
): Promise<DaySpending[] | null> {
  try {
    const answer = await readOwn(`spending?days=${days}`, spendingAnswer, signal);
    return answer === "signedOut" ? null : (answer?.spending ?? null);
  } catch {
    return null;
  }
}

/** The signed-in owner's answer (ADR-0035); "closed": decided or expired before this one. */
export async function decideOwnApproval(
  id: string,
  decision: "approve" | "reject",
): Promise<"done" | "closed" | "failed"> {
  try {
    const res = await write("POST", `/account/approvals/${encodeURIComponent(id)}`, { decision });
    return res.ok ? "done" : res.status === 409 ? "closed" : "failed";
  } catch {
    return "failed";
  }
}

export async function signOut(): Promise<void> {
  await write("POST", "/auth/logout").catch(() => {});
}

/** A full navigation, not a fetch: the API answers with a redirect to the provider. */
export const signInUrl = (provider: Provider) => `${BASE}/auth/${provider}`;

/**
 * The provider this browser last signed in with, kept in the browser only (never sent):
 * a convenience, so a missing or blocked storage just means no "last used" mark.
 */
const LAST_PROVIDER = "baret.account.lastProvider";

export function rememberProvider(provider: Provider): void {
  try {
    window.localStorage.setItem(LAST_PROVIDER, provider);
  } catch {}
}

export function lastProvider(): Provider | null {
  try {
    const value = window.localStorage.getItem(LAST_PROVIDER);
    return PROVIDERS.find((p) => p === value) ?? null;
  } catch {
    return null;
  }
}

/** The `signedin` query the API's callback adds after a sign-in that worked. */
export function signedInWith(search: string): Provider | null {
  const value = new URLSearchParams(search).get("signedin");
  return PROVIDERS.find((p) => p === value) ?? null;
}

/** Why an approval address was not asked for, by the API's answer. */
export type EmailAsk = "sent" | "invalid" | "tooMany" | "unavailable" | "failed";

export async function askApprovalEmail(email: string): Promise<EmailAsk> {
  try {
    const res = await write("PUT", "/account/approval-email", { email });
    if (res.status === 202) return "sent";
    if (res.status === 400) return "invalid";
    if (res.status === 429) return "tooMany";
    if (res.status === 503 && (await errorCode(res)) === "email_unavailable") return "unavailable";
    return "failed";
  } catch {
    return "failed";
  }
}

export async function removeApprovalEmail(): Promise<boolean> {
  try {
    return (await write("DELETE", "/account/approval-email")).ok;
  } catch {
    return false;
  }
}

/**
 * The token a link from Baret's e-mail carries in its fragment: never sent to the site's
 * host by the browser, and taken out of the address bar once read.
 */
export function takeLinkToken(): string | null {
  const token = window.location.hash.slice(1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  window.history.replaceState(window.history.state, "", window.location.pathname);
  return token;
}

const confirmed = z.object({ email: z.string() });

/** The confirmation link: the address it set, "invalid" or "error". */
export async function confirmApprovalEmail(
  token: string,
): Promise<{ email: string } | "invalid" | "error"> {
  try {
    const res = await write("POST", "/account/approval-email/confirm", { token });
    if (res.status === 404) return "invalid";
    const parsed = confirmed.safeParse(await res.json().catch(() => null));
    return res.ok && parsed.success ? parsed.data : "error";
  } catch {
    return "error";
  }
}

/** An approval as its link shows it; "invalid": no such link; "error": not read. */
export type OwnerApproval = ApprovalView | "invalid" | "error";

async function ownerCall(path: string, body: object): Promise<OwnerApproval | "closed"> {
  try {
    const res = await write("POST", `/approvals/owner/${path}`, body);
    if (res.status === 404) return "invalid";
    if (res.status === 409) return "closed";
    const parsed = approvalViewSchema.safeParse(await res.json().catch(() => null));
    return res.ok && parsed.success ? parsed.data : "error";
  } catch {
    return "error";
  }
}

export async function viewApproval(token: string): Promise<OwnerApproval> {
  const answer = await ownerCall("view", { token });
  return answer === "closed" ? "error" : answer;
}

/** The decision; "closed": it was decided, used or expired before this one. */
export function decideApproval(
  token: string,
  decision: "approve" | "reject",
): Promise<OwnerApproval | "closed"> {
  return ownerCall("decide", { token, decision });
}

const planChange = z.object({
  action: z.enum(["charge", "credit"]),
  amount: z.string().regex(/^\d+$/),
  currency: z.string().length(3),
});
export type PlanChange = z.infer<typeof planChange>;

/** Why a billing step did not work; each has its own sentence in the content. */
export type BillingFailure = "declined" | "changed" | "blocked" | "failed";
type BillingAnswer<T> = { ok: true; value: T } | { ok: false; why: BillingFailure };

async function billingStep<T>(
  step: string,
  answer: z.ZodType<T>,
  body?: object,
): Promise<BillingAnswer<T>> {
  try {
    const res = await write("POST", `/account/billing/${step}`, body);
    if (!res.ok) {
      const why = res.status === 402 ? "declined" : res.status === 409 ? "changed" : "failed";
      return { ok: false, why };
    }
    const parsed = answer.safeParse(await res.json());
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, why: "failed" };
  } catch {
    return { ok: false, why: "failed" };
  }
}

const accepted = z.object({ status: z.literal("accepted") });
/** The transaction Paddle's checkout opens. */
export const startCheckout = (plan: string) =>
  billingStep(
    "checkout",
    z.object({ transactionId: z.string() }).transform((a) => a.transactionId),
    {
      plan,
    },
  );
/** What moving to `plan` now costs or gives back; null: neither. */
export const previewPlan = (plan: string) =>
  billingStep(
    "preview",
    z.object({ change: planChange.nullable() }).transform((a) => a.change),
    {
      plan,
    },
  );
export const changePlan = (plan: string) => billingStep("change", accepted, { plan });
export const keepPlan = () => billingStep("keep", accepted);
/** Paddle's own page for the card, the invoices and cancelling. */
export const billingPortal = () =>
  billingStep(
    "portal",
    z.object({ url: z.url({ protocol: /^https$/ }) }).transform((a) => a.url),
  );
