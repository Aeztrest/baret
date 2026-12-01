import type { FastifyRequest } from "fastify";

/** The few cookies the API reads and writes (ADR-0018), without a cookie plugin. */
export const SESSION_COOKIE = "baret_session";
export const STATE_COOKIE = "baret_oauth_state";

export function readCookie(req: FastifyRequest, name: string): string | null {
  const header = req.headers.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (part.slice(0, at).trim() === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * One Set-Cookie value: HttpOnly, SameSite=Lax, path "/", and Secure unless the API runs
 * locally over plain http. `maxAge` 0 deletes the cookie.
 */
export function cookie(name: string, value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
