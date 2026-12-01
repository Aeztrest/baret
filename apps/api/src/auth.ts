import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  type AccountRow,
  type ApiKeyRow,
  KeyLimitError,
  MAX_ACCOUNT_KEYS,
  MAX_USAGE_DAYS,
  nextMonthStart,
  SESSION_DAYS,
  type Store,
} from "@baret/store";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { cookie, readCookie, SESSION_COOKIE, STATE_COOKIE } from "./cookies.js";
import { type GithubOAuth, GithubSignInError } from "./github.js";

/**
 * GitHub sign-in and the developer's own keys (TP.9, ADR-0018). Every redirect goes to the
 * configured public URL, never to one taken from the request.
 */
export const AUTH_PREFIX = "/v1/auth/";
export const ACCOUNT_PREFIX = "/v1/account";

export type AccountStore = Pick<
  Store,
  | "upsertGithubAccount"
  | "createSession"
  | "findSession"
  | "deleteSession"
  | "listAccountKeys"
  | "createAccountKey"
  | "revokeAccountKey"
  | "ownsKey"
  | "usageOf"
  | "monthUsage"
>;

export interface AuthDeps {
  store: AccountStore | null;
  /** Null: sign-in is not configured on this deployment (503 sign_in_unavailable). */
  github: { oauth: GithubOAuth; clientId: string; publicUrl: string } | null;
  /** Secure cookies (off only for a local http run). */
  secureCookies: boolean;
}

type SendError = (reply: FastifyReply, status: number, code: string, message: string) => unknown;

const STATE_SECONDS = 600;
const keyBody = z.object({ label: z.string().trim().min(1).max(60) }).strict();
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

export async function registerAuth(app: FastifyInstance, deps: AuthDeps, sendError: SendError) {
  const { github, store, secureCookies } = deps;
  const callbackUrl = github ? `${github.publicUrl}/api${AUTH_PREFIX}github/callback` : "";
  const accountPage = github ? `${github.publicUrl}/account` : "";
  const siteOrigin = github ? new URL(github.publicUrl).origin : "";
  const setCookies = (reply: FastifyReply, values: string[]) => reply.header("set-cookie", values);

  /** The signed-in account, or a reply already sent (401 / 503). */
  async function signedIn(req: FastifyRequest, reply: FastifyReply): Promise<AccountRow | null> {
    if (!github) {
      sendError(reply, 503, "sign_in_unavailable", "sign-in is not set up on this deployment");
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
    if (!github) {
      sendError(reply, 503, "sign_in_unavailable", "sign-in is not set up on this deployment");
      return false;
    }
    if (req.headers.origin === siteOrigin) return true;
    sendError(reply, 403, "origin_refused", "changes are accepted from the site only");
    return false;
  }

  app.get(`${AUTH_PREFIX}github`, async (_req, reply) => {
    if (!github) {
      return sendError(
        reply,
        503,
        "sign_in_unavailable",
        "sign-in is not set up on this deployment",
      );
    }
    const state = randomBytes(24).toString("base64url");
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", github.clientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("state", state);
    url.searchParams.set("allow_signup", "true");
    setCookies(reply, [cookie(STATE_COOKIE, state, STATE_SECONDS, secureCookies)]);
    return reply.redirect(url.toString(), 302);
  });

  app.get<{ Querystring: { code?: string; state?: string } }>(
    `${AUTH_PREFIX}github/callback`,
    async (req, reply) => {
      if (!github || !store) {
        return sendError(
          reply,
          503,
          "sign_in_unavailable",
          "sign-in is not set up on this deployment",
        );
      }
      const clearState = cookie(STATE_COOKIE, "", 0, secureCookies);
      const fail = (reason: string) => {
        setCookies(reply, [clearState]);
        return reply.redirect(`${accountPage}?signin=${reason}`, 302);
      };
      const expected = readCookie(req, STATE_COOKIE);
      const { code, state } = req.query;
      if (!expected || !state || !code || !sameText(expected, state)) return fail("state");
      try {
        const token = await github.oauth.exchangeCode(code, callbackUrl);
        const user = await github.oauth.user(token);
        const account = await store.upsertGithubAccount(user.id, user.login);
        const session = await store.createSession(account.id);
        setCookies(reply, [
          clearState,
          cookie(SESSION_COOKIE, session, SESSION_DAYS * 86_400, secureCookies),
        ]);
        return reply.redirect(accountPage, 302);
      } catch (err) {
        req.log.error({ err }, "sign-in failed");
        return fail(err instanceof GithubSignInError ? "github" : "store");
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
    const keys = await store.listAccountKeys(account.id);
    return {
      account: { login: account.login, createdAt: account.created_at.toISOString() },
      keys: keys.map(publicKey),
      maxKeys: MAX_ACCOUNT_KEYS,
    };
  });

  app.post(`${ACCOUNT_PREFIX}/keys`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await signedIn(req, reply);
    if (!account || !store) return;
    const body = keyBody.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, "invalid_request", "`label` must be 1 to 60 characters");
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
}
