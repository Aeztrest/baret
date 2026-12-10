import { readFileSync } from "node:fs";
import { getChain } from "@baret/chains";
import { describe, expect, it } from "vitest";
import {
  type BenchCase,
  type BenchResult,
  benchFileSchema,
  casesHash,
  confusion,
  rates,
  score,
  summarize,
  wilson,
} from "./benchmark.js";

const file = benchFileSchema.parse(
  JSON.parse(readFileSync(new URL("../benchmark/cases.json", import.meta.url), "utf8")),
);

const one = (expect: BenchCase["expect"]): BenchCase => ({
  id: "x",
  chain: "near:testnet",
  kind: "harmful",
  title: "t",
  why: "w",
  expect,
  body: { chain: "near:testnet" },
});

describe("benchmark cases (TP.23)", () => {
  it("are valid, unique and on chains Baret knows", () => {
    const ids = file.cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of file.cases) expect(getChain(c.chain), c.id).toBeDefined();
  });

  it("hold both kinds on every chain they cover", () => {
    for (const chain of new Set(file.cases.map((c) => c.chain))) {
      const kinds = new Set(file.cases.filter((c) => c.chain === chain).map((c) => c.kind));
      expect([...kinds].sort(), chain).toEqual(["benign", "harmful"]);
    }
  });
});

describe("score", () => {
  it("is correct when the decision is allowed and the codes are right", () => {
    expect(score(one({ decision: ["blocked"], codes: ["A"] }), "blocked", ["A", "B"])).toEqual({
      label: "correct",
      problems: [],
    });
  });

  it("calls a stricter answer a false positive and a laxer one a false negative", () => {
    expect(score(one({ decision: ["safe"] }), "caution", []).label).toBe("false_positive");
    expect(score(one({ decision: ["caution", "blocked"] }), "safe", []).label).toBe(
      "false_negative",
    );
  });

  it("calls the right decision with a missing or forbidden code a wrong reason", () => {
    const s = score(one({ decision: ["caution"], codes: ["A"], notCodes: ["C"] }), "caution", [
      "C",
    ]);
    expect(s.label).toBe("wrong_reason");
    expect(s.problems).toEqual(["missing A", "should not name C"]);
  });

  it("counts per kind, and results without a verdict apart", () => {
    const base = {
      split: "public" as const,
      chain: "c",
      title: "t",
      requestId: null,
      status: 200,
      codes: [] as string[],
      expected: [],
      problems: [] as string[],
    };
    const t = summarize(<BenchResult[]>[
      { ...base, id: "a", kind: "benign", decision: "safe", label: "correct" },
      { ...base, id: "b", kind: "harmful", decision: "safe", label: "false_negative" },
      { ...base, id: "c", kind: "harmful", decision: null, label: null, status: null },
    ]);
    expect(t.all).toMatchObject({ cases: 3, verdicts: 2, correct: 1, falseNegative: 1 });
    expect(t.harmful).toMatchObject({ cases: 2, verdicts: 1 });
  });
});

describe("Baret Bench (TB.15)", () => {
  it("fingerprints a case set by content, not by order or key order", () => {
    const a = one({ decision: ["safe"] });
    const b = { ...one({ decision: ["blocked"] }), id: "y" };
    const reordered = JSON.parse(
      `{"body":{"chain":"near:testnet"},"why":"w","title":"t","kind":"harmful","expect":{"decision":["safe"]},"chain":"near:testnet","id":"x"}`,
    ) as BenchCase;
    expect(casesHash([a, b])).toBe(casesHash([b, reordered]));
    expect(casesHash([a, b])).not.toBe(casesHash([a]));
    expect(casesHash(file.cases)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("keeps caution in its own column", () => {
    const r = (kind: "benign" | "harmful", decision: "safe" | "caution" | "blocked") =>
      ({ kind, decision }) as BenchResult;
    const m = confusion([
      r("benign", "safe"),
      r("benign", "caution"),
      r("harmful", "caution"),
      r("harmful", "blocked"),
      r("harmful", "blocked"),
    ]);
    expect(m).toEqual({
      benign: { safe: 1, caution: 1, blocked: 0 },
      harmful: { safe: 0, caution: 1, blocked: 2 },
    });
    const x = rates(m);
    expect(x.harmfulBlocked).toMatchObject({ k: 2, n: 3 });
    expect(x.harmfulFlagged).toMatchObject({ k: 3, n: 3, rate: 1 });
    expect(x.benignFlagged).toMatchObject({ k: 1, n: 2, rate: 0.5 });
  });

  it("bounds a rate with the Wilson interval", () => {
    expect(wilson(0, 0)).toEqual({ k: 0, n: 0, rate: null, low: null, high: null });
    const all = wilson(47, 47);
    expect(all.rate).toBe(1);
    expect(all.high).toBe(1);
    // 47 of 47 still leaves room for a miss rate of several percent.
    expect(all.low).toBeCloseTo(0.9244, 3);
    const half = wilson(5, 10);
    expect(half.low).toBeCloseTo(0.2366, 3);
    expect(half.high).toBeCloseTo(0.7634, 3);
  });

  it("checks a case's source", () => {
    const c = { ...one({ decision: ["blocked"] }), source: { block: "123", txHash: "0xab" } };
    expect(benchFileSchema.safeParse({ cases: [c] }).success).toBe(true);
    const bad = { ...c, source: { block: "latest" } };
    expect(benchFileSchema.safeParse({ cases: [bad] }).success).toBe(false);
  });
});
