import { findings } from "@baret/content";
import type { Decision, FINDING_CODES } from "@baret/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

/**
 * POST /v1/explain (ADR-0034): a verdict this server gave, in plain words, by a language model.
 *
 * The model never decides and never sees the request. It gets the decision, the finding codes
 * and Baret's own sentences for them, so no address, amount or token name can reach it: nothing
 * private leaves, and nothing an attacker wrote can steer it. The decision in the answer is
 * copied from the verdict. A verdict with no findings is never sent. Any failure is `explain_unavailable`, and the client shows nothing.
 */
export const EXPLAIN_PATH = "/v1/explain";
export const EXPLAIN_LANGUAGES = ["en", "tr", "zh"] as const;
type Language = (typeof EXPLAIN_LANGUAGES)[number];

/** Under the 32 s the client waits (packages/web-ui/src/lib/explain.ts). */
const TIMEOUT_MS = 28_000;
const MAX_VERDICTS = 5_000;
const MAX_ANSWERS = 1_000;

export interface LlmConfig {
  /** An OpenAI-compatible base URL; `/chat/completions` is added. */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Model calls a UTC day; answers from the cache are free. */
  dailyLimit: number;
}

/** The limits the client enforces too (`parseExplainAnswer`). */
const explanationSchema = z.object({
  headline: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(900),
  /** Not asked of the model: in trials its lists repeated the summary or made facts up. */
  points: z.array(z.string().trim().min(1).max(320)).max(8).default([]),
  advice: z.string().trim().min(1).max(320),
});
export type Explanation = z.infer<typeof explanationSchema>;

export const explainAnswerSchema = z.object({
  decision: z.enum(["safe", "caution", "blocked"]),
  explanation: explanationSchema,
  language: z.enum(EXPLAIN_LANGUAGES),
  model: z.object({ provider: z.string(), name: z.string() }),
});

export const explainRequestSchema = z
  .object({ requestId: z.uuid(), language: z.enum(EXPLAIN_LANGUAGES).default("en") })
  .strict();

const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

type Code = (typeof FINDING_CODES)[number];
interface Kept {
  readonly decision: Decision;
  readonly findings: readonly { readonly code: Code; readonly blocking: boolean }[];
  /** Who got the verdict; nobody else may have it explained. */
  readonly owner: string;
}

const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English",
  tr: "Turkish",
  zh: "Simplified Chinese",
};

const SYSTEM = `You put a finished security verdict on a blockchain transaction into plain words for someone who is not technical.
Nothing has been signed or sent yet: speak of what the transaction would do, never of what it did.
The verdict is final. Never question it, soften it or suggest a way around it.
Use only the facts given. Add no cause, consequence, check or number that is not in them. Never promise that anything is safe.
You are not shown addresses or amounts: speak of "another address" or "an amount", with no placeholder and no brackets.
Short everyday sentences, no jargon, no English terms in another language. Say each thing once.
Answer with one JSON object and nothing else: {"headline": string (at most 100 characters), "summary": string (at most 500 characters), "advice": string (at most 200 characters)}.`;

/** What a value is called where the value itself is not told. */
const UNTOLD: Readonly<Record<string, string>> = {
  spender: "another address",
  operator: "another address",
  contract: "a contract",
  recipient: "another address",
  address: "an address",
  origin: "the site",
  amount: "an amount of",
  asset: "a token",
  cap: "your limit",
  limit: "your limit",
  actual: "a different value",
  expected: "the value asked for",
};
/** The codes whose compared values are addresses, not amounts. */
const COMPARES_ADDRESSES: ReadonlySet<Code> = new Set([
  "X402_DESTINATION_MISMATCH",
  "LOOKALIKE_ADDRESS",
]);
const unfilled = (code: Code, sentence: string) =>
  sentence
    .replace(/\{(\w+)\}/g, (_, name: string) => {
      if (COMPARES_ADDRESSES.has(code)) {
        if (name === "expected") return "one address";
        if (name === "actual") return "a different address";
      }
      return UNTOLD[name] ?? "a value";
    })
    // An HTTP status, which a model took for an amount.
    .replace(/\b402 response\b/g, "payment request")
    .replace(/\bthe 402\b/gi, "the payment request");

/** What the model is sent: made only of the verdict's codes and packages/content. */
export function explainPrompt(verdict: Pick<Kept, "decision" | "findings">, language: Language) {
  const facts = verdict.findings.map(({ code, blocking }) => {
    const entry: { title: string; body: string; why: string; fix?: string } = findings[code];
    return {
      finding: unfilled(code, entry.title),
      what: unfilled(code, entry.body),
      why: unfilled(code, entry.why),
      ...(entry.fix ? { fix: unfilled(code, entry.fix) } : {}),
      blocksThePayment: blocking,
    };
  });
  return [
    { role: "system", content: `${SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]}.` },
    { role: "user", content: JSON.stringify({ verdict: verdict.decision, findings: facts }) },
  ];
}

/** The model's JSON, also when it is wrapped in prose or a code fence; else null. */
export function parseExplanation(content: string, facts: string): Explanation | null {
  const from = content.indexOf("{");
  const to = content.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try {
    const parsed = explanationSchema.safeParse(JSON.parse(content.slice(from, to + 1)));
    if (!parsed.success) return null;
    const text = Object.values(parsed.data).flat().join(" ");
    // No sentence of Baret's holds a link, so one in the answer is made up. So is a number
    // the model was not given.
    const given = new Set(facts.match(/\d+/g));
    const invented = (text.match(/\d+/g) ?? []).some((n) => !given.has(n));
    return invented || /https?:\/\/|www\./i.test(text) ? null : parsed.data;
  } catch {
    return null;
  }
}

/** Adds to a map that forgets its oldest entry once it is full. */
function keep<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as string);
}

/**
 * Verdicts, answers and the day's count live in memory: a restart forgets them, and then an
 * old verdict is `verdict_unknown`. The provider's own daily limit stays behind the count.
 */
export class Explainer {
  private readonly verdicts = new Map<string, Kept>();
  private readonly answers = new Map<string, Explanation>();
  private readonly asking = new Map<string, Promise<Explanation | null>>();
  private day = "";
  private asked = 0;
  readonly model: { provider: string; name: string };

  constructor(
    private readonly llm: LlmConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly warn: (reason: string) => void = () => undefined,
  ) {
    this.model = { provider: new URL(llm.baseUrl).hostname, name: llm.model };
  }

  /** Keeps what an explanation needs of a verdict: its decision and codes, no values. */
  remember(
    requestId: string,
    owner: string,
    verdict: { decision: Decision; findings: readonly { code: Code; blocking: boolean }[] },
  ): void {
    // One entry per code: the model is told what was found, not how often.
    const codes = new Map<Code, boolean>();
    for (const f of verdict.findings) codes.set(f.code, f.blocking || codes.get(f.code) === true);
    const found = [...codes]
      .map(([code, blocking]) => ({ code, blocking }))
      .sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.code.localeCompare(b.code));
    keep(
      this.verdicts,
      requestId,
      { decision: verdict.decision, findings: found, owner },
      MAX_VERDICTS,
    );
  }

  recall(requestId: string, owner: string): Kept | null {
    const kept = this.verdicts.get(requestId);
    return kept?.owner === owner ? kept : null;
  }

  /** The words for one verdict. Verdicts with the same decision and codes share one answer. */
  async explain(verdict: Kept, language: Language): Promise<Explanation | null> {
    const key = JSON.stringify([
      language,
      verdict.decision,
      verdict.findings.map((f) => [f.code, f.blocking]),
    ]);
    const known = this.answers.get(key);
    if (known) return known;
    const waiting = this.asking.get(key);
    if (waiting) return waiting;
    if (!this.spend()) return null;
    const ask = this.ask(verdict, language)
      .then((answer) => {
        if (answer) keep(this.answers, key, answer, MAX_ANSWERS);
        return answer;
      })
      .finally(() => this.asking.delete(key));
    this.asking.set(key, ask);
    return ask;
  }

  private spend(): boolean {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.asked = 0;
    }
    if (this.asked >= this.llm.dailyLimit) return false;
    this.asked += 1;
    return true;
  }

  private async ask(verdict: Kept, language: Language): Promise<Explanation | null> {
    const messages = explainPrompt(verdict, language);
    try {
      const res = await this.fetchImpl(`${this.llm.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.llm.apiKey}`,
        },
        body: JSON.stringify({
          model: this.llm.model,
          messages,
          temperature: 0.2,
          // The facts are given, so little reasoning is needed; more made some answers run out.
          reasoning_effort: "low",
          // Room for a reasoning model to think before the short JSON.
          max_tokens: 2_000,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        this.warn(`status ${res.status}`);
        return null;
      }
      const body = completionSchema.safeParse(await res.json());
      const answer = body.success
        ? parseExplanation(body.data.choices[0]?.message.content ?? "", messages[1]?.content ?? "")
        : null;
      if (!answer) this.warn("the answer is off the schema");
      return answer;
    } catch (err) {
      // The error's name only: a message can carry the URL, which holds the account id.
      this.warn(err instanceof Error ? err.name : "failed");
      return null;
    }
  }
}

type SendError = (reply: FastifyReply, status: number, code: string, message: string) => unknown;

export function registerExplain(
  app: FastifyInstance,
  explainer: Explainer | null,
  ownerOf: (req: FastifyRequest) => string,
  sendError: SendError,
): void {
  app.post(EXPLAIN_PATH, async (req, reply) => {
    const body = explainRequestSchema.safeParse(req.body);
    if (!body.success) {
      return sendError(reply, 400, "invalid_request", "send { requestId, language }");
    }
    if (!explainer) {
      return sendError(reply, 503, "explain_unavailable", "this deployment has no language model");
    }
    const verdict = explainer.recall(body.data.requestId, ownerOf(req));
    if (!verdict) {
      return sendError(reply, 404, "verdict_unknown", "no recent verdict of yours has this id");
    }
    // With nothing found there is nothing to word, and a model asked anyway promises safety
    // Baret never stated ("proceed with confidence", tried on 2026-12-30).
    if (verdict.findings.length === 0) {
      return sendError(reply, 422, "nothing_to_explain", "this verdict has no findings");
    }
    const explanation = await explainer.explain(verdict, body.data.language);
    if (!explanation) {
      return sendError(reply, 503, "explain_unavailable", "the language model gave no answer");
    }
    return {
      decision: verdict.decision,
      explanation,
      language: body.data.language,
      model: explainer.model,
    } satisfies z.infer<typeof explainAnswerSchema>;
  });
}
