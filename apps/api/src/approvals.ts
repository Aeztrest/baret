import { createHash, randomBytes } from "node:crypto";
import { type PaymentContext, paymentContextSchema } from "@baret/core";
import {
  type Approval,
  ApprovalLimitError,
  type ApprovalTerms,
  MAX_PENDING_APPROVALS,
  type Store,
} from "@baret/store";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { StoreNotReadyError } from "./store-gate.js";

type SendError = (
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) => unknown;

/**
 * Approval of single x402 payments by the key's owner (TB.24g). An agent whose payment is
 * above the owner's `approveAbove` opens a request; Baret sends the owner a one-time link
 * (the notifier); the owner approves or rejects exactly those terms; the agent asks
 * `/v1/analyze` again with the approval's id and the API lets the engine clear the payment
 * once. The agent never sees the link's token, so it cannot approve itself.
 */

/** What the notifier gets: the token is the owner's, it goes in the link and nowhere else. */
export interface ApprovalNotice {
  approval: Approval;
  keyLabel: string;
  token: string;
}

/** Delivers the owner's link (e-mail first). Throws when it could not. */
export interface ApprovalNotifier {
  notify(notice: ApprovalNotice): Promise<void>;
}

export type ApprovalStore = Pick<
  Store,
  "createApproval" | "findApproval" | "approvalByToken" | "decideApproval" | "dropApproval"
>;

export interface ApprovalDeps {
  store: ApprovalStore;
  /** Null: no channel reaches owners yet, and no approval can be asked for. */
  notifier: ApprovalNotifier | null;
  now?: () => Date;
}

/** The owner's routes: the link's token is their only credential, no API key. */
export const APPROVAL_OWNER_PREFIX = "/v1/approvals/owner/";
/** How long the owner has to decide. */
export const APPROVAL_WAIT_SECONDS = 900;

/** The terms one approval covers, from the payment the agent is about to make. */
export function approvalTerms(payment: PaymentContext): ApprovalTerms {
  const r = payment.requirements;
  return {
    chain: r.network,
    asset: r.asset,
    payTo: r.payTo.toLowerCase(),
    amount: r.amount,
    origin: new URL(payment.origin).origin,
    scheme: r.scheme,
  };
}

export function approvalTermsHash(t: ApprovalTerms): string {
  return createHash("sha256")
    .update(JSON.stringify([t.chain, t.asset, t.payTo, t.amount, t.origin, t.scheme]))
    .digest("hex");
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const view = (a: Approval) => ({
  id: a.id,
  status: a.status,
  expiresAt: a.expiresAt.toISOString(),
  terms: a.terms,
});

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export async function registerApprovals(
  app: FastifyInstance,
  deps: ApprovalDeps,
  sendError: SendError,
): Promise<void> {
  const now = () => deps.now?.() ?? new Date();
  const unavailable = (err: unknown, log: { error(o: object, m: string): void }) => {
    if (!(err instanceof StoreNotReadyError)) log.error({ err }, "approval store call failed");
  };

  app.post("/v1/approvals", async (req, reply) => {
    const caller = req.caller;
    if (caller?.kind !== "managed") {
      return sendError(reply, 403, "managed_key_required", "approvals belong to a managed key");
    }
    const body = z.object({ payment: paymentContextSchema }).safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, "invalid_request", body.error.issues[0]?.message ?? "invalid");
    }
    if (!deps.notifier) {
      return sendError(reply, 503, "approval_unavailable", "no channel reaches the owner yet");
    }
    const terms = approvalTerms(body.data.payment);
    const token = randomBytes(32).toString("base64url");
    const at = now();
    let approval: Approval;
    try {
      approval = await deps.store.createApproval({
        keyId: caller.id,
        terms,
        termsHash: approvalTermsHash(terms),
        tokenHash: hashToken(token),
        expiresAt: new Date(at.getTime() + APPROVAL_WAIT_SECONDS * 1000),
        now: at,
      });
    } catch (err) {
      if (err instanceof ApprovalLimitError) {
        return sendError(reply, 429, "approvals_waiting", err.message, {
          limit: MAX_PENDING_APPROVALS,
        });
      }
      unavailable(err, req.log);
      return sendError(reply, 503, "store_unavailable", "the approval could not be opened");
    }
    try {
      await deps.notifier.notify({ approval, keyLabel: caller.label, token });
    } catch (err) {
      req.log.error({ err, approval: approval.id }, "approval notice not sent");
      // The agent is told no, so the request must not wait on the owner's dashboard. Left
      // behind, it only lapses: the agent does not know its id.
      await deps.store.dropApproval(hashToken(token)).catch(() => {});
      return sendError(reply, 503, "approval_unavailable", "the owner could not be reached");
    }
    return reply.code(201).send(view(approval));
  });

  app.get<{ Params: { id: string } }>("/v1/approvals/:id", async (req, reply) => {
    const caller = req.caller;
    if (caller?.kind !== "managed") {
      return sendError(reply, 403, "managed_key_required", "approvals belong to a managed key");
    }
    if (!z.uuid().safeParse(req.params.id).success) {
      return sendError(reply, 404, "not_found", "no such approval");
    }
    try {
      const a = await deps.store.findApproval(caller.id, req.params.id, now());
      return a ? view(a) : sendError(reply, 404, "not_found", "no such approval");
    } catch (err) {
      unavailable(err, req.log);
      return sendError(reply, 503, "store_unavailable", "the approval could not be read");
    }
  });

  app.post(`${APPROVAL_OWNER_PREFIX}view`, async (req, reply) => {
    const token = z.object({ token: tokenSchema }).safeParse(req.body);
    if (!token.success) return sendError(reply, 404, "not_found", "no such approval");
    try {
      const a = await deps.store.approvalByToken(hashToken(token.data.token), now());
      return a ? view(a) : sendError(reply, 404, "not_found", "no such approval");
    } catch (err) {
      unavailable(err, req.log);
      return sendError(reply, 503, "store_unavailable", "the approval could not be read");
    }
  });

  app.post(`${APPROVAL_OWNER_PREFIX}decide`, async (req, reply) => {
    const body = z
      .object({ token: tokenSchema, decision: z.enum(["approve", "reject"]) })
      .safeParse(req.body);
    if (!body.success) return sendError(reply, 404, "not_found", "no such approval");
    try {
      const hash = hashToken(body.data.token);
      const at = now();
      const decision = body.data.decision === "approve" ? "approved" : "rejected";
      const a = await deps.store.decideApproval(hash, decision, at);
      if (a) return view(a);
      const known = await deps.store.approvalByToken(hash, at);
      return known
        ? sendError(reply, 409, "approval_closed", `this approval is ${known.status}`)
        : sendError(reply, 404, "not_found", "no such approval");
    } catch (err) {
      unavailable(err, req.log);
      return sendError(reply, 503, "store_unavailable", "the decision could not be saved");
    }
  });
}
