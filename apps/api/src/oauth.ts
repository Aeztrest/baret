import type { Provider } from "@baret/store";
import { z } from "zod";

/**
 * The sign-in providers (ADR-0018, ADR-0019). Each turns the callback's code into the
 * provider's stable user id and a name to show. An interface, so tests need no network.
 */
export interface OAuthProvider {
  readonly name: Provider;
  /** Where the browser goes to sign in. */
  authorizeUrl(state: string, redirectUri: string): string;
  /** The callback's code → the provider's stable user id and a name to show. */
  signIn(code: string, redirectUri: string): Promise<{ subject: string; name: string }>;
}

/** The provider refused or answered off contract: not Baret's fault, so said as "provider". */
export class ProviderSignInError extends Error {
  override name = "ProviderSignInError";
}

async function json(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

/** GitHub: no scope; the public profile's numeric id and login. */
export class GithubProvider implements OAuthProvider {
  readonly name = "github" as const;
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly timeoutMs: number,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", this.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("allow_signup", "true");
    return url.toString();
  }

  async signIn(code: string, redirectUri: string) {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    // GitHub answers 200 with an `error` field for a bad code: only a token is success.
    const token = z.object({ access_token: z.string().min(1) }).safeParse(await json(res));
    if (!res.ok || !token.success) throw new ProviderSignInError("code not exchanged");
    const user = await fetch("https://api.github.com/user", {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token.data.access_token}`,
        "user-agent": "baret-api",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const parsed = z
      .object({ id: z.number().int().positive(), login: z.string().min(1) })
      .safeParse(await json(user));
    if (!user.ok || !parsed.success) throw new ProviderSignInError("user not read");
    return { subject: String(parsed.data.id), name: parsed.data.login };
  }
}

/** Google: scopes `openid email`; the stable `sub` and the e-mail, shown as the name. */
export class GoogleProvider implements OAuthProvider {
  readonly name = "google" as const;
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly timeoutMs: number,
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", this.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email");
    url.searchParams.set("state", state);
    url.searchParams.set("prompt", "select_account");
    return url.toString();
  }

  async signIn(code: string, redirectUri: string) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const token = z.object({ access_token: z.string().min(1) }).safeParse(await json(res));
    if (!res.ok || !token.success) throw new ProviderSignInError("code not exchanged");
    const user = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.data.access_token}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const parsed = z
      .object({ sub: z.string().min(1), email: z.string().email() })
      .safeParse(await json(user));
    if (!user.ok || !parsed.success) throw new ProviderSignInError("user not read");
    return { subject: parsed.data.sub, name: parsed.data.email };
  }
}
