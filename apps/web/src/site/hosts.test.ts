import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { routes } from "../routes.js";
import { APP_HOST, isAppPath, onOtherHost, SITE_HOST } from "./hosts.js";

interface Redirect {
  source: string;
  destination: string;
  permanent: boolean;
  has?: { type: string; value: string }[];
}
const { redirects } = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../vercel.json"), "utf8"),
) as { redirects: Redirect[] };
const on = (host: string) => redirects.filter((r) => r.has?.[0]?.value === host);

/** vercel.json's `/a/:path*` and `/:page(a|b)`, as far as this file uses them. */
function matches(source: string, path: string): boolean {
  const pattern = source.replace(/\/:\w+\*/g, "(?:/.*)?").replace(/:\w+\(([^)]+)\)/g, "(?:$1)");
  return new RegExp(`^${pattern}$`).test(path);
}

describe("the two addresses", () => {
  const paths = Object.values(routes)
    .map((r) => r.path)
    .filter((p) => !p.includes("*"));

  it.each(paths)(
    "%s is redirected from the address that does not serve it, and only there",
    (path) => {
      const wrong = isAppPath(path) ? SITE_HOST : APP_HOST;
      const right = isAppPath(path) ? APP_HOST : SITE_HOST;
      expect(on(wrong).filter((r) => matches(r.source, path))).toHaveLength(1);
      expect(on(right).filter((r) => matches(r.source, path))).toHaveLength(0);
    },
  );

  it("opens the dashboard at the app's own root", () => {
    expect(on(APP_HOST).find((r) => r.source === "/")?.destination).toBe("/account");
  });

  it("finishes a sign-in where it started, whichever address the provider returns to", () => {
    const [callback] = on(SITE_HOST).filter((r) =>
      matches(r.source, "/api/v1/auth/github/callback"),
    );
    expect(callback?.destination).toBe(`https://${APP_HOST}/api/v1/auth/:provider/callback`);
  });

  it("leaves localhost and previews alone", () => {
    expect(onOtherHost("localhost", "/account")).toBe(false);
    expect(onOtherHost("baret-nine.vercel.app", "/account")).toBe(false);
    expect(onOtherHost(SITE_HOST, "/account/")).toBe(true);
    expect(onOtherHost(APP_HOST, "/docs")).toBe(true);
    expect(onOtherHost(APP_HOST, "/approve")).toBe(false);
  });
});
