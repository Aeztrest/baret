import { afterEach, describe, expect, it, vi } from "vitest";
import { GithubProvider, GoogleProvider, ProviderSignInError } from "./oauth.js";

/** The real providers against canned answers: the right endpoints, and only a full answer counts. */
afterEach(() => vi.unstubAllGlobals());
const CB = "https://usebaret.com/api/v1/auth/x/callback";

function canned(answers: Record<string, { status?: number; body: unknown }>) {
  const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => {
    const a = answers[String(url)];
    if (!a) throw new Error(`unexpected ${url}`);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("GitHub", () => {
  const gh = new GithubProvider("gh-id", "gh-secret", 1000);

  it("asks only to read e-mail, and reads the id, login and verified primary e-mail", async () => {
    const url = new URL(gh.authorizeUrl("s1", CB));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("scope")).toBe("user:email");
    expect(url.searchParams.get("state")).toBe("s1");
    const user = {
      "https://github.com/login/oauth/access_token": { body: { access_token: "t" } },
      "https://api.github.com/user": { body: { id: 42, login: "octo" } },
    };
    canned({
      ...user,
      "https://api.github.com/user/emails": {
        body: [
          { email: "old@example.com", primary: false, verified: true },
          { email: "Octo@Example.com", primary: true, verified: true },
        ],
      },
    });
    expect(await gh.signIn("code", CB)).toEqual({
      subject: "42",
      name: "octo",
      email: "octo@example.com",
    });
    // Unverified, or a list GitHub would not give: signed in, with no e-mail.
    canned({
      ...user,
      "https://api.github.com/user/emails": {
        body: [{ email: "o@example.com", primary: true, verified: false }],
      },
    });
    expect((await gh.signIn("code", CB)).email).toBeNull();
    canned({ ...user, "https://api.github.com/user/emails": { status: 403, body: {} } });
    expect((await gh.signIn("code", CB)).email).toBeNull();
  });

  it("refuses GitHub's 200 with an error for a bad code", async () => {
    canned({
      "https://github.com/login/oauth/access_token": { body: { error: "bad_verification_code" } },
    });
    await expect(gh.signIn("bad", CB)).rejects.toThrow(ProviderSignInError);
  });
});

describe("Google", () => {
  const go = new GoogleProvider("go-id", "go-secret", 1000);

  it("asks for openid and e-mail only, and reads sub and e-mail", async () => {
    const url = new URL(go.authorizeUrl("s2", CB));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("response_type")).toBe("code");
    const fetchMock = canned({
      "https://oauth2.googleapis.com/token": { body: { access_token: "t", id_token: "x" } },
      "https://openidconnect.googleapis.com/v1/userinfo": {
        body: { sub: "1090", email: "dev@example.com", email_verified: true },
      },
    });
    expect(await go.signIn("code", CB)).toEqual({
      subject: "1090",
      name: "dev@example.com",
      email: "dev@example.com",
    });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const form = new URLSearchParams(String(init.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("redirect_uri")).toBe(CB);
  });

  it("keeps no e-mail Google has not verified", async () => {
    canned({
      "https://oauth2.googleapis.com/token": { body: { access_token: "t" } },
      "https://openidconnect.googleapis.com/v1/userinfo": {
        body: { sub: "1", email: "x@example.com", email_verified: false },
      },
    });
    expect((await go.signIn("code", CB)).email).toBeNull();
  });

  it("refuses a failed exchange and an answer without a user id", async () => {
    canned({
      "https://oauth2.googleapis.com/token": { status: 400, body: { error: "invalid_grant" } },
    });
    await expect(go.signIn("bad", CB)).rejects.toThrow(ProviderSignInError);
    canned({
      "https://oauth2.googleapis.com/token": { body: { access_token: "t" } },
      "https://openidconnect.googleapis.com/v1/userinfo": { body: { email: "dev@example.com" } },
    });
    await expect(go.signIn("code", CB)).rejects.toThrow(ProviderSignInError);
  });
});
