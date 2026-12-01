import { z } from "zod";

/** The two GitHub calls sign-in needs (ADR-0018). An interface, so tests need no network. */
export interface GithubOAuth {
  /** The code from the callback → a user access token. */
  exchangeCode(code: string, redirectUri: string): Promise<string>;
  /** The signed-in user's numeric id and login: the public profile, no scope needed. */
  user(token: string): Promise<{ id: number; login: string }>;
}

export class GithubSignInError extends Error {
  override name = "GithubSignInError";
}

const tokenAnswer = z.object({ access_token: z.string().min(1) });
const userAnswer = z.object({ id: z.number().int().positive(), login: z.string().min(1) });

export class GithubClient implements GithubOAuth {
  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly timeoutMs: number,
  ) {}

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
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
    const parsed = tokenAnswer.safeParse(await res.json().catch(() => null));
    if (!res.ok || !parsed.success) throw new GithubSignInError("code not exchanged");
    return parsed.data.access_token;
  }

  async user(token: string): Promise<{ id: number; login: string }> {
    const res = await fetch("https://api.github.com/user", {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "baret-api",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const parsed = userAnswer.safeParse(await res.json().catch(() => null));
    if (!res.ok || !parsed.success) throw new GithubSignInError("user not read");
    return parsed.data;
  }
}
