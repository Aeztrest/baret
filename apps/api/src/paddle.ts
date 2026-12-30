import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PaddleConfig } from "./config.js";

/** Paddle refused a call or could not be reached. `code` is Paddle's own, when it sent one. */
export class PaddleError extends Error {
  override name = "PaddleError";
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

const failure = z.object({ error: z.object({ code: z.string() }) });
const money = z.object({
  action: z.enum(["charge", "credit"]),
  /** In the currency's smallest unit; Paddle writes a credit with a minus sign or without. */
  amount: z.string().regex(/^-?\d+$/),
  currency_code: z.string(),
});

export interface PlanChange {
  action: "charge" | "credit";
  /** Smallest unit of the currency, never negative. */
  amount: string;
  currency: string;
}

/** The five calls the dashboard needs (TP.10). Nothing here is retried: a person is waiting. */
export class PaddleClient {
  private readonly base: string;

  constructor(
    private readonly config: Pick<PaddleConfig, "apiKey" | "environment">,
    private readonly timeoutMs: number,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.base =
      config.environment === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
  }

  /** The transaction a checkout is opened for, carrying the signed-in account to the webhook. */
  async createCheckout(priceId: string, accountId: string): Promise<string> {
    const data = await this.call("POST", "/transactions", z.object({ id: z.string() }), {
      items: [{ price_id: priceId, quantity: 1 }],
      custom_data: { account_id: accountId },
    });
    return data.id;
  }

  /** A link that signs the customer in to Paddle's portal: card, invoices, cancelling. */
  async portalUrl(customerId: string): Promise<string> {
    const answer = z.object({
      urls: z.object({ general: z.object({ overview: z.url({ protocol: /^https$/ }) }) }),
    });
    const path = `/customers/${encodeURIComponent(customerId)}/portal-sessions`;
    return (await this.call("POST", path, answer)).urls.general.overview;
  }

  /** What changing to `priceId` now would cost or give back; null: nothing either way. */
  async previewChange(subscriptionId: string, priceId: string): Promise<PlanChange | null> {
    const answer = z.object({ update_summary: z.object({ result: money }).nullable() });
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}/preview`;
    const result = (await this.call("PATCH", path, answer, change(priceId))).update_summary?.result;
    return result
      ? {
          action: result.action,
          amount: result.amount.replace("-", ""),
          currency: result.currency_code,
        }
      : null;
  }

  async changePlan(subscriptionId: string, priceId: string): Promise<void> {
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
    await this.call("PATCH", path, z.object({ id: z.string() }), change(priceId));
  }

  /** Takes back a cancellation that has not taken effect. */
  async keep(subscriptionId: string): Promise<void> {
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
    await this.call("PATCH", path, z.object({ id: z.string() }), { scheduled_change: null });
  }

  private async call<T>(
    method: "POST" | "PATCH",
    path: string,
    answer: z.ZodType<T>,
    body?: object,
  ): Promise<T> {
    let res: Response;
    let json: unknown;
    try {
      res = await this.fetcher(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          "paddle-version": "1",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      json = await res.json();
    } catch (err) {
      throw new PaddleError(`Paddle did not answer: ${err instanceof Error ? err.name : "error"}`);
    }
    if (!res.ok) {
      const code = failure.safeParse(json).data?.error.code ?? null;
      throw new PaddleError(`Paddle answered ${res.status} ${code ?? ""}`.trim(), code);
    }
    const parsed = z.object({ data: answer }).safeParse(json);
    if (!parsed.success) throw new PaddleError("Paddle's answer has an unknown shape");
    return parsed.data.data;
  }
}

/** The rest of the paid month is charged or credited at once; a declined card changes nothing. */
const change = (priceId: string) => ({
  items: [{ price_id: priceId, quantity: 1 }],
  proration_billing_mode: "prorated_immediately",
  on_payment_failure: "prevent_change",
});

/** Wide enough for a clock that is off; a replay inside it changes nothing (`occurred_at`). */
const TOLERANCE_SECONDS = 300;

/** `Paddle-Signature: ts=…;h1=…`: HMAC-SHA256 of `<ts>:<raw body>`; two `h1` while a secret rotates. */
export function verifyPaddle(
  secret: string,
  header: string | undefined,
  raw: Buffer,
  now = Date.now() / 1000,
): boolean {
  const parts = (header ?? "").split(";").map((p) => p.split("="));
  const ts = parts.find(([k]) => k === "ts")?.[1] ?? "";
  if (!/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${ts}:`).update(raw).digest();
  return parts.some(([k, v]) => {
    if (k !== "h1" || !v || !/^[0-9a-f]{64}$/.test(v)) return false;
    return timingSafeEqual(expected, Buffer.from(v, "hex"));
  });
}
