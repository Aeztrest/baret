import { readFileSync } from "node:fs";
import { getChain } from "@baret/chains";
import { describe, expect, it } from "vitest";
import {
  type BenchCase,
  type BenchResult,
  benchFileSchema,
  score,
  summarize,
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
