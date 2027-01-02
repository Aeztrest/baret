import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getChain, policyContext } from "@baret/chains";
import { TERMS_VERSION } from "@baret/content";
import {
  applyPolicyChanges,
  type ChainConfig,
  createPolicy,
  guardPolicySchema,
  POLICY_TEMPLATE_NAMES,
  policyChangesSchema,
} from "@baret/core";
import {
  type AccountRow,
  type ApiKeyRow,
  EmailConfirmLimitError,
  KeyLimitError,
  MAX_ACCOUNT_KEYS,
  MAX_EMAIL_CONFIRMATIONS_PER_HOUR,
  MAX_USAGE_DAYS,
  nextMonthStart,
  SESSION_DAYS,
  type Store,
} from "@baret/store";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type Billing, type BillingStore, billingView, registerBilling } from "./billing.js";
import { cookie, readCookie, SESSION_COOKIE, STATE_COOKIE } from "./cookies.js";
import { type DashboardStore, registerDashboard } from "./dashboard.js";
import { type OAuthProvider, ProviderSignInError } from "./oauth.js";
import { confirmMail, type Mailer, welcomeMail } from "./owner-mail.js";

/**
 * Sign-in (GitHub, Google) and the developer's own keys (TP.9, ADR-0018, ADR-0019). Every
 * redirect goes to the configured public URL, never to one taken from the request.
 */
export const AUTH_PREFIX = "/v1/auth/";
export const ACCOUNT_PREFIX = "/v1/account";

export type AccountStore = Pick<
  Store,
  | "signIn"
  | "createSession"
  | "findSession"
  | "deleteSession"
  | "listAccountKeys"
  | "createAccountKey"
  | "termsAcceptedAt"
  | "acceptTerms"
  | "revokeAccountKey"
  | "ownsKey"
  | "usageOf"
  | "monthUsage"
  | "accountPlan"
  | "keyPolicies"
  | "setKeyPolicy"
  | "requestEmailConfirmation"
  | "dropEmailConfirmation"
  | "confirmEmail"
  | "approvalEmail"
  | "clearApprovalEmail"
> &
  BillingStore &
  DashboardStore;

export interface AuthDeps {
  store: AccountStore | null;
  /** The configured providers; none (or no public URL): 503 sign_in_unavailable. */
  providers: readonly OAuthProvider[];
  /** The site's URL: callbacks, redirects and the allowed Origin. */
  publicUrl: string | null;
  /** Secure cookies (off only for a local http run). */
  secureCookies: boolean;
  /** Sends the approval address's confirmation (TB.24g-2); null: 503 email_unavailable. */
  mailer?: Mailer | null;
  /** Paid plans (TP.10); null: none can be bought here, and the page shows no way to. */
  billing?: Billing | null;
}

type SendError = (reply: FastifyReply, status: number, code: string, message: string) => unknown;

const STATE_SECONDS = 600;
const keyBody = z.object({ label: z.string().trim().min(1).max(60) }).strict();
const emailBody = z
  .object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) })
  .strict();
const tokenBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const termsBody = z.object({ version: z.string() }).strict();
/** A policy to bind to a key on a chain (TB.3c): a template, a full policy, or null to unbind. */
const policyBody = z
  .object({
    chain: z.string(),
    template: z.enum(POLICY_TEMPLATE_NAMES).optional(),
    /** Single rules changed on top of `template` (ADR-0040). */
    changes: policyChangesSchema.optional(),
    policy: guardPolicySchema.nullable().optional(),
  })
  .strict()
  .refine((b) => (b.template === undefined) !== (b.policy === undefined), {
    message: "send `template` or `policy` (null to unbind), not both",
  })
  .refine((b) => b.changes === undefined || b.template !== undefined, {
    message: "`changes` go with a `template`",
  });
const publicKey = (k: ApiKeyRow) => ({
  id: k.id,
  prefix: k.prefix,
  label: k.label,
  plan: k.plan,
  createdAt: k.created_at.toISOString(),
  revokedAt: k.revoked_at?.toISOString() ?? null,
});

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function registerAuth(
  app: FastifyInstance,
  deps: AuthDeps,
  sendError: SendError,
  clientOf: (req: FastifyRequest) => string,
) {
  const { store, secureCookies } = deps;
  const publicUrl = deps.publicUrl;
  const providers = new Map(publicUrl ? deps.providers.map((p) => [p.name as string, p]) : []);
  const open = providers.size > 0 && publicUrl !== null;
  const callbackUrl = (p: OAuthProvider) => `${publicUrl}/api${AUTH_PREFIX}${p.name}/callback`;
  const accountPage = `${publicUrl}/account`;
  const siteOrigin = publicUrl ? new URL(publicUrl).origin : "";
  const setCookies = (reply: FastifyReply, values: string[]) => reply.header("set-cookie", values);
  const unavailable = (reply: FastifyReply) =>
    sendError(reply, 503, "sign_in_unavailable", "sign-in is not set up on this deployment");

  /** The signed-in account, or a reply already sent (401 / 503). */
  async function signedIn(req: FastifyRequest, reply: FastifyReply): Promise<AccountRow | null> {
    if (!open) {
      unavailable(reply);
      return null;
    }
    if (!store) {
      sendError(reply, 503, "store_unavailable", "no store on this deployment");
      return null;
    }
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) {
      sendError(reply, 401, "signed_out", "sign in first");
      return null;
    }
    try {
      const account = await store.findSession(token);
      if (!account) sendError(reply, 401, "signed_out", "sign in first");
      return account;
    } catch (err) {
      req.log.error({ err }, "session not read");
      sendError(reply, 503, "store_unavailable", "the session could not be checked");
      return null;
    }
  }

  /** Changes come from the site only (ADR-0018 §5), on top of SameSite=Lax. */
  function fromSite(req: FastifyRequest, reply: FastifyReply): boolean {
    if (!open) {
      unavailable(reply);
      return false;
    }
    if (req.headers.origin === siteOrigin) return true;
    sendError(reply, 403, "origin_refused", "changes are accepted from the site only");
    return false;
  }

  /** Which sign-in buttons the site shows. */
  app.get(`${AUTH_PREFIX}providers`, async () => ({ providers: [...providers.keys()] }));

  app.get<{ Params: { provider: string } }>(`${AUTH_PREFIX}:provider`, async (req, reply) => {
    const provider = providers.get(req.params.provider);
    if (!provider) return unavailable(reply);
    const state = randomBytes(24).toString("base64url");
    // The state is bound to its provider: a GitHub state cannot finish a Google sign-in.
    setCookies(reply, [
      cookie(STATE_COOKIE, `${provider.name}.${state}`, STATE_SECONDS, secureCookies),
    ]);
    return reply.redirect(provider.authorizeUrl(state, callbackUrl(provider)), 302);
  });

  app.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string } }>(
    `${AUTH_PREFIX}:provider/callback`,
    async (req, reply) => {
      const provider = providers.get(req.params.provider);
      if (!provider || !store) return unavailable(reply);
      const clearState = cookie(STATE_COOKIE, "", 0, secureCookies);
      const fail = (reason: string) => {
        setCookies(reply, [clearState]);
        return reply.redirect(`${accountPage}?signin=${reason}`, 302);
      };
      const expected = readCookie(req, STATE_COOKIE);
      const { code, state } = req.query;
      if (!expected || !state || !code || !sameText(expected, `${provider.name}.${state}`)) {
        return fail("state");
      }
      try {
        const user = await provider.signIn(code, callbackUrl(provider));
        const account = await store.signIn(provider.name, user.subject, user.name, user.email);
        const session = await store.createSession(account.id);
        if (account.created && account.email && deps.mailer && publicUrl) {
          // Once, for a new account. A welcome that fails never fails the sign-in.
          await deps.mailer
            .send(welcomeMail(account.email, account.name, publicUrl))
            .catch((err: unknown) => req.log.error({ err }, "welcome e-mail not sent"));
        }
        setCookies(reply, [
          clearState,
          cookie(SESSION_COOKIE, session, SESSION_DAYS * 86_400, secureCookies),
        ]);
        // The page learns which provider worked, to mark it "last used" in the browser.
        return reply.redirect(`${accountPage}?signedin=${provider.name}`, 302);
      } catch (err) {
        req.log.error({ err, provider: provider.name }, "sign-in failed");
        return fail(err instanceof ProviderSignInError ? "provider" : "store");
      }
    },
  );

  app.post(`${AUTH_PREFIX}logout`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const token = readCookie(req, SESSION_COOKIE);
    if (token && store) await store.deleteSession(token).catch(() => {});
    setCookies(reply, [cookie(SESSION_COOKIE, "", 0, secureCookies)]);
    return reply.code(204).send();
  });

  app.get(ACCOUNT_PREFIX, async (req, reply) => {
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const [keys, plan, approvalEmail, acceptedAt, billing] = await Promise.all([
      store.listAccountKeys(account.id),
      store.accountPlan(account.id),
      store.approvalEmail(account.id),
      store.termsAcceptedAt(account.id, TERMS_VERSION),
      deps.billing ? billingView(deps.billing, store, account.id) : null,
    ]);
    return {
      account: {
        name: account.name,
        createdAt: account.created_at.toISOString(),
        approvalEmail,
      },
      terms: { version: TERMS_VERSION, acceptedAt: acceptedAt?.toISOString() ?? null },
      plan: {
        name: plan.name,
        monthlyChecks: plan.monthly_checks,
        perMinute: plan.per_minute,
        usedThisMonth: plan.used,
        resetsAt: nextMonthStart(new Date()).toISOString(),
      },
      billing,
      keys: keys.map(publicKey),
      maxKeys: MAX_ACCOUNT_KEYS,
    };
  });

  // The terms and the privacy notice (ADR-0037). The page names the version it showed, so
  // nobody accepts a text they did not see.
  app.post(`${ACCOUNT_PREFIX}/terms`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const body = termsBody.safeParse(req.body);
    if (!body.success) return sendError(reply, 400, "invalid_request", "`version` is required");
    if (body.data.version !== TERMS_VERSION) {
      return sendError(reply, 409, "terms_changed", "this is not the current version");
    }
    const acceptedAt = await store.acceptTerms(account.id, TERMS_VERSION);
    return { version: TERMS_VERSION, acceptedAt: acceptedAt.toISOString() };
  });

  // The address approval requests go to (TB.24g-2): set only through a link sent to it.
  app.put(`${ACCOUNT_PREFIX}/approval-email`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const body = emailBody.safeParse(req.body);
    if (!body.success)
      return sendError(reply, 400, "invalid_request", "`email` must be an e-mail address");
    if (!deps.mailer || !publicUrl) {
      return sendError(reply, 503, "email_unavailable", "this deployment sends no e-mail");
    }
    const token = randomBytes(32).toString("base64url");
    let expiresAt: Date;
    try {
      ({ expiresAt } = await store.requestEmailConfirmation({
        accountId: account.id,
        email: body.data.email,
        tokenHash: sha256(token),
      }));
    } catch (err) {
      if (err instanceof EmailConfirmLimitError) {
        return sendError(
          reply,
          429,
          "too_many_confirmations",
          `at most ${MAX_EMAIL_CONFIRMATIONS_PER_HOUR} confirmation e-mails an hour`,
        );
      }
      throw err;
    }
    try {
      await deps.mailer.send(confirmMail(body.data.email, account.name, publicUrl, token));
    } catch (err) {
      // Unsent, nobody holds the token: take the link back so it does not count against
      // the hourly limit. Its own code, so the page does not say e-mail is not set up.
      req.log.error({ err }, "confirmation e-mail not sent");
      await store.dropEmailConfirmation(sha256(token)).catch(() => {});
      return sendError(reply, 502, "email_not_sent", "the confirmation e-mail could not be sent");
    }
    return reply.code(202).send({ email: body.data.email, expiresAt: expiresAt.toISOString() });
  });

  // The link's token is the only credential: the owner may open it signed out, on a phone.
  app.post(`${ACCOUNT_PREFIX}/approval-email/confirm`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    if (!store) return sendError(reply, 503, "store_unavailable", "no store on this deployment");
    const body = tokenBody.safeParse(req.body);
    if (!body.success) return sendError(reply, 404, "not_found", "this link is not valid");
    const confirmed = await store.confirmEmail(sha256(body.data.token));
    return (
      confirmed ?? sendError(reply, 404, "not_found", "this link is used, expired or not valid")
    );
  });

  app.delete(`${ACCOUNT_PREFIX}/approval-email`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    await store.clearApprovalEmail(account.id);
    return reply.code(204).send();
  });

  app.post(`${ACCOUNT_PREFIX}/keys`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const body = keyBody.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, "invalid_request", "`label` must be 1 to 60 characters");
    }
    if (!(await store.termsAcceptedAt(account.id, TERMS_VERSION))) {
      return sendError(reply, 403, "terms_not_accepted", "accept the terms first");
    }
    try {
      const { key, row } = await store.createAccountKey(account.id, body.data.label);
      return reply.code(201).send({ key, ...publicKey(row) });
    } catch (err) {
      if (err instanceof KeyLimitError) {
        return sendError(
          reply,
          409,
          "key_limit",
          `an account holds at most ${MAX_ACCOUNT_KEYS} live keys`,
        );
      }
      throw err;
    }
  });

  app.delete<{ Params: { id: string } }>(`${ACCOUNT_PREFIX}/keys/:id`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const revoked = await store.revokeAccountKey(account.id, req.params.id);
    if (!revoked) return sendError(reply, 404, "not_found", "no live key of yours has this id");
    return publicKey(revoked);
  });

  app.get<{ Params: { id: string }; Querystring: { days?: string } }>(
    `${ACCOUNT_PREFIX}/keys/:id/usage`,
    async (req, reply) => {
      const account = await signedIn(req, reply);
      if (!account || !store) return;
      const days = req.query.days === undefined ? 30 : Number(req.query.days);
      if (!Number.isInteger(days) || days < 1 || days > MAX_USAGE_DAYS) {
        return sendError(reply, 400, "invalid_request", `days must be 1..${MAX_USAGE_DAYS}`);
      }
      if (!(await store.ownsKey(account.id, req.params.id))) {
        return sendError(reply, 404, "not_found", "no key of yours has this id");
      }
      const [usage, usedThisMonth] = await Promise.all([
        store.usageOf(req.params.id, days),
        store.monthUsage(req.params.id),
      ]);
      return {
        days,
        total: usage.reduce((sum, r) => sum + r.checks, 0),
        usedThisMonth,
        resetsAt: nextMonthStart(new Date()).toISOString(),
        usage,
      };
    },
  );

  // The owner's policy bound to one of their keys (TB.3c, ADR-0024): requests with the key
  // on that chain are judged by it, whatever policy they carry. Only a signed-in owner can
  // change it; the agent holding the key cannot.
  app.get<{ Params: { id: string } }>(`${ACCOUNT_PREFIX}/keys/:id/policies`, async (req, reply) => {
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    if (!(await store.ownsKey(account.id, req.params.id))) {
      return sendError(reply, 404, "not_found", "no key of yours has this id");
    }
    const rows = await store.keyPolicies(req.params.id);
    return {
      policies: rows.map((r) => ({
        chain: r.chain,
        policy: r.policy,
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  });

  app.put<{ Params: { id: string } }>(`${ACCOUNT_PREFIX}/keys/:id/policy`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const body = policyBody.safeParse(req.body);
    if (!body.success) {
      return sendError(
        reply,
        400,
        "invalid_request",
        body.error.issues[0]?.message ?? "bad policy",
      );
    }
    const chain = getChain(body.data.chain) as ChainConfig | undefined;
    if (!chain) return sendError(reply, 400, "chain_unsupported", "not a chain Baret supports");
    if (!(await store.ownsKey(account.id, req.params.id))) {
      return sendError(reply, 404, "not_found", "no key of yours has this id");
    }
    const policy = body.data.template
      ? applyPolicyChanges(
          createPolicy(body.data.template, policyContext(chain)),
          body.data.changes ?? {},
        )
      : (body.data.policy ?? null);
    await store.setKeyPolicy(req.params.id, chain.id, policy);
    return { chain: chain.id, policy };
  });

  if (store && deps.billing) {
    registerBilling(app, { store, billing: deps.billing, signedIn, fromSite }, sendError);
  }
  if (store) registerDashboard(app, { store, signedIn, fromSite, clientOf }, sendError);
}
