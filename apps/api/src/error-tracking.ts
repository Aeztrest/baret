import { defaultStackParser, makeNodeTransport, NodeClient, Scope } from "@sentry/node";

/**
 * Error tracking (ADR-0033): what the API logs at `warn` or above with an `err` also goes to
 * Sentry. An error's own message never does: an RPC error quotes its URL (which holds the
 * access token) and the request body (a customer's transaction). An event is built here from
 * a fixed list of fields, so a new kind of error cannot bring a new kind of data.
 */

const WARN = 40;
const ERROR = 50;
/** One event per kind of error a minute: an RPC outage must not spend the month's quota. */
const REPEAT_MS = 60_000;
/** Log fields that may travel as tags. Their values are ours: ids, route patterns, names. */
const TAGS = ["chain", "route", "method", "source", "provider"] as const;
const SAFE_VALUE = /^[\w:/.*-]{1,100}$/;
const SAFE_NAME = /^[\w$.-]{1,60}$/;

export interface ErrorTracker {
  /** `message` must be a fixed string from this code base, never an error's own message. */
  report(e: {
    err: unknown;
    message: string;
    level: "warning" | "error" | "fatal";
    fields?: Record<string, unknown>;
    requestId?: unknown;
  }): void;
  /** Waits for what is queued, at most `ms`. */
  close(ms: number): Promise<void>;
}

/** An error's class and code, and its causes': enough to tell a timeout from a refusal. */
function chainOf(err: unknown): { names: string[]; code: string | null } {
  const names: string[] = [];
  let code: string | null = null;
  let e = err;
  for (let i = 0; i < 5 && e instanceof Error; i++) {
    names.push(SAFE_NAME.test(e.name) ? e.name : "Error");
    const c = (e as { code?: unknown }).code;
    if (code === null && typeof c === "string" && SAFE_NAME.test(c)) code = c;
    e = e.cause;
  }
  return { names, code };
}

/** The stack's frames without its first lines, which repeat the message (often many lines). */
function framesOf(err: unknown) {
  if (!(err instanceof Error) || typeof err.stack !== "string") return [];
  const lines = err.stack.split("\n").filter((l) => /^\s+at .+:\d+:\d+\)?$/.test(l));
  return defaultStackParser(lines.join("\n")).map((f) => ({
    ...(f.filename ? { filename: f.filename } : {}),
    ...(f.function ? { function: f.function } : {}),
    ...(f.lineno ? { lineno: f.lineno } : {}),
    ...(f.colno ? { colno: f.colno } : {}),
    in_app: f.in_app ?? false,
  }));
}

export function sentryTracker(o: {
  dsn: string;
  environment: string;
  release: string | null;
  transport?: ConstructorParameters<typeof NodeClient>[0]["transport"];
  now?: () => number;
}): ErrorTracker {
  const now = o.now ?? Date.now;
  // A client of its own, not `Sentry.init`: no global hooks, no request or console capture.
  const client = new NodeClient({
    dsn: o.dsn,
    environment: o.environment,
    ...(o.release ? { release: o.release } : {}),
    integrations: [],
    stackParser: defaultStackParser,
    transport: o.transport ?? makeNodeTransport,
    sendClientReports: false,
    includeServerName: false,
    dataCollection: { userInfo: false },
  });
  client.init();
  const sentAt = new Map<string, number>();

  return {
    report({ err, message, level, fields = {}, requestId }) {
      const { names, code } = chainOf(err);
      const type = names[0] ?? "Error";
      const tags: Record<string, string> = {};
      for (const t of TAGS) {
        const v = fields[t];
        if (typeof v === "string" && SAFE_VALUE.test(v)) tags[t] = v;
      }
      if (code) tags.code = code;
      if (names.length > 1) tags.cause = names.slice(1).join(" < ");
      if (typeof requestId === "string" && SAFE_VALUE.test(requestId)) tags.request_id = requestId;

      const kind = [message, type, tags.chain, tags.route, tags.source, tags.provider].join("|");
      const at = now();
      const last = sentAt.get(kind);
      if (last !== undefined && at - last < REPEAT_MS) return;
      if (sentAt.size >= 500) sentAt.clear();
      sentAt.set(kind, at);

      const frames = framesOf(err);
      client.captureEvent(
        {
          level,
          platform: "node",
          // Asks Sentry not to take a user address from the connection. It still shows the
          // place the event came from: this server's, never a caller's.
          sdk: { settings: { infer_ip: "never" } },
          exception: {
            values: [
              {
                type,
                value: message,
                ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
              },
            ],
          },
          tags,
        },
        {},
        new Scope(),
      );
    },
    async close(ms) {
      await client.close(ms);
    },
  };
}

type LogMethod = (this: unknown, ...args: unknown[]) => void;

/**
 * The logger hook (pino `hooks.logMethod`): one place that sees every logged error, so a new
 * `log.error({ err }, "…")` is tracked without another call. Logging is never changed by it.
 */
export function trackLogged(tracker: ErrorTracker) {
  return function logMethod(this: unknown, args: unknown[], method: LogMethod, level: number) {
    try {
      const [first, message] = args;
      if (level >= WARN && typeof first === "object" && first !== null && "err" in first) {
        const { err, ...fields } = first as { err: unknown } & Record<string, unknown>;
        // A library may log an error's own message as the text: that one is not ours to send.
        const own = err instanceof Error ? err.message : null;
        const bindings = (this as { bindings?: () => Record<string, unknown> }).bindings?.();
        tracker.report({
          err,
          message: typeof message === "string" && message !== own ? message : "logged error",
          level: level >= ERROR ? "error" : "warning",
          fields,
          requestId: bindings?.reqId,
        });
      }
    } catch {
      // Tracking must never break a request or hide the log line below.
    }
    method.apply(this, args);
  };
}
