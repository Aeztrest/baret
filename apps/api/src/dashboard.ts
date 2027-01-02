import { balanceChangeSchema, guardPolicySchema, paymentRequirementsSchema } from "@baret/core";
import {
  type AccountCheck,
  type AccountRow,
  type Approval,
  type KeySpending,
  MAX_CHECKS_PAGE,
  MAX_PAYMENTS_PAGE,
  MAX_USAGE_DAYS,
  type Store,
} from "@baret/store";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

/**
 * What a signed-in owner sees of their own agents (TF.25): spending against the limits, the
 * payments Baret allowed and the ones that wait for a yes. An agent is a managed key. Codes
 * and values only; amounts are base units and are what Baret allowed, not what settled.
 */
const PREFIX = "/v1/account";
const APPROVALS_SHOWN = 30;

export type DashboardStore = Pick<
  Store,
  | "accountActivity"
  | "accountSpending"
  | "accountSpendingByDay"
  | "accountPayments"
  | "accountChecks"
  | "latestPaymentId"
  | "accountPolicies"
  | "accountApprovals"
  | "decideAccountApproval"
>;

interface Deps {
  store: DashboardStore;
  /** The signed-in account, or null with the refusal already sent. */
  signedIn(req: FastifyRequest, reply: FastifyReply): Promise<AccountRow | null>;
  /** Whether a change comes from the site; false with the refusal already sent. */
  fromSite(req: FastifyRequest, reply: FastifyReply): boolean;
  /** The client a limit counts, as the API resolves it behind its proxies. */
  clientOf(req: FastifyRequest): string;
}

type SendError = (reply: FastifyReply, status: number, code: string, message: string) => unknown;

interface Budget {
  chain: string;
  asset: string;
  /** Allowed in the last hour, the last 24 hours and the last 30 days. */
  hour: string;
  day: string;
  days30: string;
  payments30d: number;
  /** The owner's limits; null: none set. */
  perTx: string | null;
  perHour: string | null;
  perDay: string | null;
  approveAbove: string | null;
  alertAtPercent: number | null;
}

const NO_CAP = {
  perTx: null,
  perHour: null,
  perDay: null,
  approveAbove: null,
  alertAtPercent: null,
} as const;

/** What an agent spent beside what its owner allows, one entry per chain and asset. */
export function budgetsOf(
  spending: readonly KeySpending[],
  policies: readonly { chain: string; policy: unknown }[],
): { budgets: Budget[]; rules: { chain: string; readable: boolean }[] } {
  const budgets = new Map<string, Budget>();
  const at = (chain: string, asset: string) => `${chain} ${asset.toLowerCase()}`;
  for (const { keyId: _key, ...s } of spending) {
    budgets.set(at(s.chain, s.asset), { ...s, ...NO_CAP });
  }
  const rules = policies.map(({ chain, policy }) => {
    const parsed = guardPolicySchema.safeParse(policy);
    // Said as unreadable, never shown as "no limits": such a key gets no verdict (ADR-0024).
    if (!parsed.success) return { chain, readable: false };
    for (const cap of parsed.data.core.x402.caps) {
      const { asset, perTx, perHour, perDay, approveAbove, alertAtPercent } = cap;
      const known = budgets.get(at(chain, asset));
      budgets.set(at(chain, asset), {
        ...(known ?? { chain, asset, hour: "0", day: "0", days30: "0", payments30d: 0 }),
        ...{ perTx, perHour, perDay, approveAbove, alertAtPercent },
      });
    }
    return { chain, readable: true };
  });
  return {
    budgets: [...budgets.values()].filter(
      (b) =>
        b.payments30d > 0 || [b.perTx, b.perHour, b.perDay, b.approveAbove].some((c) => c !== null),
    ),
    rules,
  };
}

const approvalOf = (a: Approval) => ({
  id: a.id,
  keyId: a.keyId,
  status: a.status,
  createdAt: a.createdAt.toISOString(),
  expiresAt: a.expiresAt.toISOString(),
  terms: a.terms,
});

const daysQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAX_USAGE_DAYS).default(30),
});
const paymentsQuery = z.object({
  key: z.uuid().optional(),
  // A Postgres bigint has 19 digits; 18 always fit.
  before: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAYMENTS_PAGE).default(25),
});
const id = z.string().regex(/^\d{1,18}$/);
const checksQuery = z.object({
  key: z.uuid().optional(),
  after: id.optional(),
  before: id.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_CHECKS_PAGE).default(50),
});
/** The live view asks every few seconds, from every open tab: its own budget per client. */
const LIVE_PER_MINUTE = 240;
/** Read loosely: a record may be older than the codes this build knows. */
const loggedFinding = z.object({
  code: z.string(),
  severity: z.string(),
  blocking: z.boolean(),
  values: z.record(z.string(), z.string()),
});
const MAX_CHANGES = 10;

/** One check as the owner sees it. What does not parse is left out, never guessed. */
function checkOf({ findings, changes, requirements, ...c }: AccountCheck) {
  const payment = paymentRequirementsSchema.safeParse(requirements);
  const moved = z.array(balanceChangeSchema).safeParse(changes);
  return {
    ...c,
    at: c.at.toISOString(),
    findings: z.array(loggedFinding).safeParse(findings).data ?? [],
    payment: payment.success
      ? { payTo: payment.data.payTo, asset: payment.data.asset, amount: payment.data.amount }
      : null,
    changes: moved.success
      ? moved.data.slice(0, MAX_CHANGES).map(({ account, asset, delta }) => ({
          account,
          asset,
          delta,
        }))
      : null,
  };
}
const decisionBody = z.object({ decision: z.enum(["approve", "reject"]) }).strict();

export function registerDashboard(app: FastifyInstance, deps: Deps, sendError: SendError): void {
  const { store, signedIn, fromSite, clientOf } = deps;
  /** Personal data behind a cookie: no cache on the way keeps it. */
  const own = (reply: FastifyReply) => reply.header("cache-control", "private, no-store");

  app.get(`${PREFIX}/overview`, async (req, reply) => {
    const account = await signedIn(req, reply);
    if (!account) return;
    const now = new Date();
    const [activity, spending, policies, approvals, latestPayment] = await Promise.all([
      store.accountActivity(account.id, now),
      store.accountSpending(account.id, now),
      store.accountPolicies(account.id),
      store.accountApprovals(account.id, APPROVALS_SHOWN, now),
      store.latestPaymentId(account.id),
    ]);
    own(reply);
    return {
      now: now.toISOString(),
      agents: activity.map(({ keyId, lastCheckAt, ...a }) => ({
        keyId,
        lastCheckAt: lastCheckAt?.toISOString() ?? null,
        ...a,
        ...budgetsOf(
          spending.filter((s) => s.keyId === keyId),
          policies.filter((p) => p.keyId === keyId),
        ),
      })),
      approvals: approvals.map(approvalOf),
      latestPayment,
    };
  });

  app.get(`${PREFIX}/spending`, async (req, reply) => {
    const account = await signedIn(req, reply);
    if (!account) return;
    const query = daysQuery.safeParse(req.query);
    if (!query.success) {
      return sendError(reply, 400, "invalid_request", `days must be 1..${MAX_USAGE_DAYS}`);
    }
    own(reply);
    return {
      days: query.data.days,
      spending: await store.accountSpendingByDay(account.id, query.data.days),
    };
  });

  app.get(`${PREFIX}/payments`, async (req, reply) => {
    const account = await signedIn(req, reply);
    if (!account) return;
    const query = paymentsQuery.safeParse(req.query);
    if (!query.success) {
      return sendError(
        reply,
        400,
        "invalid_request",
        `key is a key's id, before a payment's id, limit 1..${MAX_PAYMENTS_PAGE}`,
      );
    }
    const { key, before, limit } = query.data;
    // Another account's key gives an empty list: the query starts from this account.
    const page = await store.accountPayments(account.id, { keyId: key, before, limit });
    own(reply);
    return {
      payments: page.payments.map((p) => ({ ...p, at: p.at.toISOString() })),
      next: page.next,
    };
  });

  // What the agents are doing now (ADR-0040): every check, the blocked and refused ones too.
  app.get(
    `${PREFIX}/checks`,
    {
      config: {
        rateLimit: {
          max: LIVE_PER_MINUTE,
          keyGenerator: (req: FastifyRequest) => `live:${clientOf(req)}`,
        },
      },
    },
    async (req, reply) => {
      const account = await signedIn(req, reply);
      if (!account) return;
      const query = checksQuery.safeParse(req.query);
      if (!query.success) {
        return sendError(
          reply,
          400,
          "invalid_request",
          `key is a key's id, after and before a check's id, limit 1..${MAX_CHECKS_PAGE}`,
        );
      }
      const { key, ...page } = query.data;
      // Another account's key gives an empty list: the query starts from this account.
      const { checks, more } = await store.accountChecks(account.id, { keyId: key, ...page });
      own(reply);
      return {
        checks: checks.map(checkOf),
        more,
        next: more ? (checks.at(-1)?.id ?? null) : null,
      };
    },
  );

  app.post<{ Params: { id: string } }>(`${PREFIX}/approvals/:id`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account) return;
    const body = decisionBody.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, "invalid_request", "`decision` must be approve or reject");
    }
    const decided = z.uuid().safeParse(req.params.id).success
      ? await store.decideAccountApproval(
          account.id,
          req.params.id,
          body.data.decision === "approve" ? "approved" : "rejected",
        )
      : null;
    if (decided === null) return sendError(reply, 404, "not_found", "no such approval");
    if (decided === "closed") {
      return sendError(reply, 409, "approval_closed", "this approval is not waiting any more");
    }
    return approvalOf(decided);
  });
}
