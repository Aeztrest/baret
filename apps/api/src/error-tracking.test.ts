import { ChainUnavailableError, type Verdict } from "@baret/core";
import type { Engine } from "@baret/engine";
import { createTransport } from "@sentry/node";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { sentryTracker, trackLogged } from "./error-tracking.js";

const DSN = "https://abc123@o1.ingest.de.sentry.io/42";
const SECRET_URL = "https://node.example/secret-token/";
const ACCOUNT = "0x00000000000000000000000000000000000000a1";

/** A tracker whose transport keeps every envelope as the bytes that would leave the server. */
function recorder() {
  const sent: string[] = [];
  let at = 0;
  const tracker = sentryTracker({
    dsn: DSN,
    environment: "staging",
    release: "abc1234",
    now: () => at,
    transport: (o) =>
      createTransport(o, async (r) => {
        sent.push(typeof r.body === "string" ? r.body : new TextDecoder().decode(r.body));
        return { statusCode: 200 };
      }),
  });
  return { tracker, sent, tick: (ms: number) => (at += ms) };
}

/** An RPC failure as viem words it: the URL with its token and the request body. */
const rpcError = () =>
  new ChainUnavailableError(`HTTP request failed.\nURL: ${SECRET_URL}\nBody: ${ACCOUNT}`, {
    cause: Object.assign(new TypeError(`fetch failed ${SECRET_URL}`), { code: "ECONNREFUSED" }),
  });

describe("sentryTracker", () => {
  it("sends the kind of error and where, never the error's own words", async () => {
    const { tracker, sent } = recorder();
    tracker.report({
      err: rpcError(),
      message: "chain unavailable",
      level: "warning",
      fields: { chain: "eip155:1", key: "bk_secret", account: ACCOUNT },
      requestId: "0b6b9a4e-0000-4000-8000-000000000001",
    });
    await tracker.close(1000);
    expect(sent).toHaveLength(1);
    const event = JSON.parse((sent[0] as string).trim().split("\n").at(-1) as string);
    expect(event.exception.values[0]).toMatchObject({
      type: "ChainUnavailableError",
      value: "chain unavailable",
    });
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
    expect(event.tags).toEqual({
      chain: "eip155:1",
      code: "ECONNREFUSED",
      cause: "TypeError",
      request_id: "0b6b9a4e-0000-4000-8000-000000000001",
    });
    expect(event).toMatchObject({ environment: "staging", release: "abc1234", level: "warning" });
    for (const secret of ["secret-token", ACCOUNT, "bk_secret", "HTTP request failed"]) {
      expect(sent[0]).not.toContain(secret);
    }
    // The whole event: a field the SDK starts to add must be looked at before it is sent.
    expect(Object.keys(event).sort()).toEqual([
      "contexts",
      "environment",
      "event_id",
      "exception",
      "level",
      "platform",
      "release",
      "sdk",
      "tags",
      "timestamp",
    ]);
    expect(Object.keys(event.contexts).sort()).toEqual(["runtime", "trace"]);
    expect(event.sdk.settings.infer_ip).toBe("never");
  });

  it("sends one event per kind of error a minute", async () => {
    const { tracker, sent, tick } = recorder();
    const report = (chain: string) =>
      tracker.report({
        err: rpcError(),
        message: "chain unavailable",
        level: "warning",
        fields: { chain },
      });
    report("eip155:1");
    report("eip155:1");
    report("eip155:8453");
    tick(60_000);
    report("eip155:1");
    await tracker.close(1000);
    expect(sent).toHaveLength(3);
  });
});

describe("trackLogged", () => {
  it("tracks logged errors, keeps the log line, and drops a message that is the error's own", async () => {
    const { tracker, sent } = recorder();
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        level: "info",
        stream: { write: (l: string) => void lines.push(l) },
        hooks: { logMethod: trackLogged(tracker) },
      },
    });
    app.log.info({ err: rpcError() }, "only information");
    app.log.warn("no error");
    app.log.error({ err: rpcError() }, "store unreachable");
    const own = new RangeError(`bad ${SECRET_URL}`);
    app.log.error({ err: own }, own.message);
    await tracker.close(1000);
    expect(lines).toHaveLength(4);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("store unreachable");
    expect(sent[1]).toContain("logged error");
    expect(sent.join()).not.toContain("secret-token");
    await app.close();
  });

  it("never lets a failing tracker reach the request", async () => {
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        stream: { write: (l: string) => void lines.push(l) },
        hooks: {
          logMethod: trackLogged({
            report: () => {
              throw new Error("tracker down");
            },
            close: async () => {},
          }),
        },
      },
    });
    app.log.error({ err: new Error("x") }, "still logged");
    expect(lines).toHaveLength(1);
    await app.close();
  });
});

describe("the API with a tracker", () => {
  it("reports an unhandled error with its route and request, not its body", async () => {
    const { tracker, sent } = recorder();
    const engine = {
      chains: [],
      analyze: async (): Promise<Verdict> => {
        throw new Error(`boom ${ACCOUNT}`);
      },
    } as unknown as Engine;
    const app = await buildApp({
      config: {
        logLevel: "error",
        apiKeys: [],
        corsOrigins: [],
        rateLimitPerMinute: 100,
        proxyTrust: { directHops: null, edgeHops: null, edgeSecret: null },
      },
      engine,
      health: async () => ({ reachable: true, rightChain: true, simulation: "none" }),
      tracker,
    });
    const res = await app.inject({
      method: "POST",
      url: "/v1/analyze?x=private",
      payload: { chain: "eip155:1", account: ACCOUNT },
    });
    await tracker.close(1000);
    expect(res.statusCode).toBe(500);
    expect(sent).toHaveLength(1);
    const event = JSON.parse((sent[0] as string).trim().split("\n").at(-1) as string);
    expect(event.tags).toMatchObject({
      method: "POST",
      route: "/v1/analyze",
      request_id: res.headers["x-request-id"],
    });
    expect(sent[0]).not.toContain(ACCOUNT);
    expect(sent[0]).not.toContain("private");
    await app.close();
  });
});

describe("SENTRY_DSN", () => {
  it("is off when empty and refused when it is not a DSN", () => {
    expect(loadConfig({}).sentryDsn).toBeNull();
    expect(loadConfig({ SENTRY_DSN: DSN }).sentryDsn).toBe(DSN);
    expect(() => loadConfig({ SENTRY_DSN: "https://sentry.io" })).toThrow(/SENTRY_DSN/);
  });
});
