/** The check, same origin: the dev proxy and Vercel send `/api` to the API. */
export const ANALYZE_URL = "/api/v1/analyze";

/** The visitor asked too often (429): nothing was checked, so it is shown as no verdict at all. */
export class RateLimited extends Error {}

/** Throws unless the API answered with a verdict. */
export function assertAnswered(res: Response): void {
  if (res.status === 429) throw new RateLimited();
  if (!res.ok) throw new Error(String(res.status));
}
