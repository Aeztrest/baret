import { getChain } from "@baret/chains";
import { type AdapterResult, type ChainConfig, FINDING_CODES } from "@baret/core";
import { createEngine } from "@baret/engine";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { Explainer, explainPrompt, parseExplanation } from "./explain.js";

const MONAD = getChain("eip155:10143") as ChainConfig;
const SPENDER = "0xd4a1000000000000000000000000000000000001";
const result: AdapterResult = {
  drafts: [
    {
      code: "APPROVAL_TO_WALLET",
      values: { spender: SPENDER, contract: MONAD.usdc?.id as string },
    },
  ],
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  pinnedAt: { kind: "block", value: "1" },
  simulation: "trace",
  confidence: "high",
};
const words = {
  headline: "Do not sign this",
  summary: "It lets a stranger take your tokens.",
  points: [],
  advice: "Decline.",
};
const completion = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }));
const LLM = { baseUrl: "https://llm.example/v1", apiKey: "k-secret", model: "m", dailyLimit: 2 };

let model: ReturnType<typeof vi.fn<typeof fetch>>;
let warnings: string[];
let now: Date;
let app: FastifyInstance;

const build = (explainer: Explainer | null, apiKeys: string[] = []) =>
  buildApp({
    config: {
      logLevel: "silent",
      apiKeys,
      corsOrigins: [],
      rateLimitPerMinute: 1000,
      proxyTrust: { directHops: null, edgeHops: null, edgeSecret: "edge" },
    },
    engine: createEngine({
      adapters: {
        evm: {
          family: "evm",
          version: "test",
          requestSchema: z.object({ kind: z.literal("call") }).passthrough(),
          analyze: async () => result,
          health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
        },
      },
      chains: [MONAD],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    explainer,
  });

beforeEach(() => {
  model = vi.fn<typeof fetch>(async () => completion(JSON.stringify(words)));
  warnings = [];
  now = new Date("2026-12-30T10:00:00Z");
});
afterEach(() => app?.close());

const explainer = () =>
  new Explainer(
    LLM,
    model,
    () => now,
    (w) => warnings.push(w),
  );
const verdict = (code: (typeof FINDING_CODES)[number]) => ({
  decision: "blocked" as const,
  findings: [{ code, blocking: true }],
});

const analyze = (headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: "/v1/analyze",
    headers,
    payload: {
      chain: MONAD.id,
      account: `${MONAD.id}:${SPENDER}`,
      request: { kind: "call" },
      policyTemplate: "balanced",
    },
  });
const explain = (requestId: string, headers: Record<string, string> = {}, language = "tr") =>
  app.inject({ method: "POST", url: "/v1/explain", headers, payload: { requestId, language } });

describe("/v1/explain", () => {
  it("words a verdict it gave, and sends the model no address, amount or request", async () => {
    app = await build(explainer());
    const checked = await analyze();
    expect(checked.statusCode, checked.body).toBe(200);
    const res = await explain(checked.json().meta.requestId);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      decision: checked.json().decision,
      explanation: words,
      language: "tr",
      model: { provider: "llm.example", name: "m" },
    });
    const [url, init] = model.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.example/v1/chat/completions");
    expect(init.body).not.toMatch(/0x[0-9a-f]{6}/i);
    expect(init.body).toContain("Turkish");
  });

  it("answers verdict_unknown for an id it never gave, and to anyone but the verdict's caller", async () => {
    app = await build(explainer(), ["owner-key"]);
    const owner = { "x-api-key": "owner-key" };
    const site = { "x-baret-edge": "edge" };
    const mine = (await analyze(owner)).json().meta.requestId;
    expect((await explain(crypto.randomUUID(), owner)).json().error.code).toBe("verdict_unknown");
    expect((await explain(mine, site)).statusCode).toBe(404);
    expect((await explain(mine)).statusCode).toBe(401);
    expect(model).not.toHaveBeenCalled();
    const visitors = (await analyze(site)).json().meta.requestId;
    expect((await explain(visitors, site)).statusCode).toBe(200);
  });

  it("never asks the model about a verdict with no findings", async () => {
    const e = explainer();
    app = await build(e);
    const id = crypto.randomUUID();
    e.remember(id, "open", { decision: "safe", findings: [] });
    const res = await explain(id);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("nothing_to_explain");
    expect(model).not.toHaveBeenCalled();
  });

  it("answers explain_unavailable with no model, and leaves the check alone", async () => {
    app = await build(null);
    const checked = await analyze();
    expect(checked.statusCode).toBe(200);
    const res = await explain(checked.json().meta.requestId);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("explain_unavailable");
    expect((await explain("not-an-id")).statusCode).toBe(400);
  });
});

describe("Explainer", () => {
  const ask = (e: Explainer, code: (typeof FINDING_CODES)[number]) => {
    e.remember(code, "a", verdict(code));
    const kept = e.recall(code, "a");
    if (!kept) throw new Error("not kept");
    return e.explain(kept, "en");
  };

  it("asks once for the same decision, codes and language, also at the same time", async () => {
    const e = explainer();
    await Promise.all([ask(e, "APPROVAL_UNLIMITED"), ask(e, "APPROVAL_UNLIMITED")]);
    expect(await ask(e, "APPROVAL_UNLIMITED")).toEqual(words);
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("stops at the day's limit and starts again the next UTC day", async () => {
    const e = explainer();
    await ask(e, "APPROVAL_UNLIMITED");
    await ask(e, "APPROVAL_GRANTED");
    expect(await ask(e, "SIMULATION_FAILED")).toBeNull();
    expect(model).toHaveBeenCalledTimes(2);
    now = new Date("2026-12-31T00:00:01Z");
    expect(await ask(e, "SIMULATION_FAILED")).toEqual(words);
  });

  it("gives nothing for a refusal, a network error or an answer off the schema", async () => {
    model.mockResolvedValueOnce(new Response("no", { status: 429 }));
    expect(await ask(explainer(), "APPROVAL_GRANTED")).toBeNull();
    model.mockRejectedValueOnce(new TypeError("https://llm.example/v1 k-secret"));
    expect(await ask(explainer(), "APPROVAL_GRANTED")).toBeNull();
    model.mockResolvedValueOnce(completion("I cannot help with that."));
    expect(await ask(explainer(), "APPROVAL_GRANTED")).toBeNull();
    expect(warnings).toEqual(["status 429", "TypeError", "the answer is off the schema"]);
  });

  it("has a prompt for every finding code, with no value filled in", () => {
    for (const code of FINDING_CODES) {
      const text = JSON.stringify(explainPrompt(verdict(code), "en")[1]);
      expect(text, code).not.toMatch(/\{\w+\}|undefined/);
    }
  });

  it("reads JSON inside a code fence, and refuses a link or a number it was not given", () => {
    const say = (advice: string) => JSON.stringify({ ...words, advice });
    expect(
      parseExplanation(
        `Here:
\`\`\`json
${JSON.stringify(words)}
\`\`\``,
        "",
      ),
    ).toEqual(words);
    expect(parseExplanation(say("See https://evil.example"), "")).toBeNull();
    expect(parseExplanation(say("Wait 24 hours."), "the last 24 hours")).not.toBeNull();
    expect(parseExplanation(say("It takes 402 USDC."), "the last 24 hours")).toBeNull();
  });
});

describe("LLM settings", () => {
  const all = { LLM_BASE_URL: "https://llm.example/v1/", LLM_API_KEY: "k", LLM_MODEL: "m" };
  it("are set together or not at all, over https", () => {
    expect(loadConfig({}).llm).toBeNull();
    expect(loadConfig(all).llm).toEqual({ ...LLM, apiKey: "k", dailyLimit: 200 });
    expect(() => loadConfig({ LLM_API_KEY: "k" })).toThrow(/set together/);
    expect(() => loadConfig({ ...all, LLM_BASE_URL: "http://llm.example" })).toThrow(/https/);
  });
});
