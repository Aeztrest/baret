import {
  caip2Schema,
  FINDING_CODES,
  FINDING_SPECS,
  type FindingSpec,
  THREAT_CLASSES,
  THREAT_CONFIDENCE,
  THREAT_INDICATORS,
  type ThreatClass,
  type ThreatIndicatorSpec,
  threatClassOf,
  threatCodesOf,
} from "@baret/core";
import {
  decodeCursor,
  MAX_THREAT_DAYS,
  type Store,
  type ThreatIndicator,
  type ThreatQuery,
  type ThreatScope,
} from "@baret/store";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { StoreNotReadyError } from "./store-gate.js";

/**
 * The data product (TP.12, docs/architecture/api.md §7): the finding-code catalogue, the
 * threat feed and its trends. Codes and values only, never a sentence (CLAUDE.md rule 4);
 * the words for each code live in @baret/content and on /docs.
 */
export type ThreatStore = Pick<Store, "threatIndicators" | "threatStats">;

export interface ThreatDeps {
  store: ThreatStore | null;
  /** Origins of Baret's own sites: their (demo) calls are not threat intelligence. */
  ownOrigins: readonly string[];
}

type SendError = (
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) => unknown;

/** Who may read the feed: an owner key, or a managed key whose plan includes it. */
type FeedCaller = { kind: "owner" } | { kind: "managed"; plan: string; threatFeed: boolean } | null;

const SPECS = THREAT_INDICATORS as Record<string, ThreatIndicatorSpec>;

const list = <T extends string>(values: readonly [T, ...T[]]) =>
  z
    .string()
    .transform((s) =>
      s
        .split(",")
        .map((v) => v.trim())
        .filter((v) => v !== ""),
    )
    .pipe(z.array(z.enum(values)).min(1));

const feedQuery = z
  .object({
    chain: caip2Schema.optional(),
    class: list(THREAT_CLASSES).optional(),
    code: list(Object.keys(THREAT_INDICATORS) as [string, ...string[]]).optional(),
    since: z.iso.datetime({ offset: true }).optional(),
    minConfidence: z.enum(["low", "medium", "high"]).optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(100),
    cursor: z.string().max(500).optional(),
    format: z.enum(["json", "ndjson", "csv"]).default("json"),
    /** Owner keys only: also Baret's own calls and sites (to show the format with demo data). */
    include: z.literal("own").optional(),
  })
  .strict();

const statsQuery = z
  .object({
    days: z.coerce.number().int().min(1).max(MAX_THREAT_DAYS).default(30),
    chain: caip2Schema.optional(),
    include: z.literal("own").optional(),
  })
  .strict();

/** One indicator with each code's class, and its classes in the order its codes rank. */
function withClasses(i: ThreatIndicator) {
  const codes = i.codes.map((c) => ({ ...c, class: threatClassOf(c.code) }));
  const classes = [...new Set(codes.map((c) => c.class).filter((c) => c !== null))];
  return {
    chain: i.chain,
    address: i.address,
    classes,
    confidence: i.confidence,
    seen: i.seen,
    codes,
  };
}

const CSV_COLUMNS = [
  "chain",
  "address",
  "confidence",
  "classes",
  "codes",
  "named",
  "blocking",
  "callers",
  "first_seen",
  "last_seen",
] as const;

/** RFC 4180 field; a leading formula character is neutralised for spreadsheet imports. */
function csvField(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

function csvRow(i: ReturnType<typeof withClasses>): string {
  return [
    i.chain,
    i.address,
    i.confidence,
    i.classes.join("|"),
    i.codes.map((c) => c.code).join("|"),
    i.seen.named,
    i.seen.blocking,
    i.seen.callers,
    i.seen.firstSeen,
    i.seen.lastSeen,
  ]
    .map(csvField)
    .join(",");
}

export async function registerThreats(
  app: FastifyInstance,
  deps: ThreatDeps,
  sendError: SendError,
): Promise<void> {
  /** Every finding code with how the policy treats it and, for indicators, its threat class. */
  const catalogue = {
    codes: FINDING_CODES.map((code) => {
      const spec = (FINDING_SPECS as Record<string, FindingSpec>)[code] as FindingSpec;
      const threat = SPECS[code];
      return {
        code,
        severity: spec.severity,
        rule: spec.rule.kind,
        families: spec.families,
        threat: threat
          ? { class: threat.class, indicatorKeys: threat.keys, curated: threat.curated }
          : null,
      };
    }),
    threatClasses: THREAT_CLASSES.map((c) => ({ class: c, codes: threatCodesOf([c]) })),
    confidence: THREAT_CONFIDENCE,
  };
  app.get("/v1/codes", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=3600");
    return catalogue;
  });

  /** Baret's own scripts name themselves `baret-…` (benchmark, verify scripts, replays). */
  const BARET_USER_AGENTS = ["baret-"];

  const scopeFor = (own: boolean): ThreatScope => ({
    indicators: Object.entries(SPECS).flatMap(([code, s]) => s.keys.map((key) => ({ code, key }))),
    curated: Object.entries(SPECS)
      .filter(([, s]) => s.curated)
      .map(([code]) => code),
    confidence: THREAT_CONFIDENCE,
    excludeOrigins: own ? [] : deps.ownOrigins,
    excludeOwner: !own,
    excludeUserAgents: own ? [] : BARET_USER_AGENTS,
  });

  /** The feed is a data product: an owner key, or a managed key whose plan includes it. */
  const admit = (req: FastifyRequest, reply: FastifyReply, include: "own" | undefined) => {
    const caller = (req as unknown as { caller: FeedCaller }).caller;
    if (!caller) {
      sendError(reply, 401, "unauthorized", "this route needs an x-api-key");
      return null;
    }
    if (caller.kind === "managed" && !caller.threatFeed) {
      sendError(reply, 403, "plan_required", "this key's plan does not include the threat feed", {
        feature: "threats",
        plan: caller.plan,
      });
      return null;
    }
    if (include === "own" && caller.kind !== "owner") {
      sendError(reply, 403, "owner_only", "include=own is for owner keys");
      return null;
    }
    if (!deps.store) {
      sendError(reply, 503, "store_unavailable", "no store on this deployment");
      return null;
    }
    return deps.store;
  };

  const unavailable = (req: FastifyRequest, reply: FastifyReply, err: unknown) => {
    if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "threats not read");
    return sendError(reply, 503, "store_unavailable", "the threat feed could not be read");
  };

  app.get("/v1/threats", async (req, reply) => {
    const parsed = feedQuery.safeParse(req.query);
    if (!parsed.success) {
      return sendError(
        reply,
        400,
        "invalid_request",
        parsed.error.issues[0]?.message ?? "bad query",
        {
          path: parsed.error.issues[0]?.path.join("."),
        },
      );
    }
    const q = parsed.data;
    if (q.cursor && !decodeCursor(q.cursor)) {
      return sendError(reply, 400, "invalid_request", "`cursor` is not one this API gave");
    }
    const store = admit(req, reply, q.include);
    if (!store) return reply;
    const codes = [...(q.code ?? []), ...(q.class ? threatCodesOf(q.class as ThreatClass[]) : [])];
    const query: ThreatQuery = {
      limit: q.limit,
      ...(q.chain ? { chain: q.chain } : {}),
      ...(codes.length > 0 ? { codes } : {}),
      ...(q.since ? { since: new Date(q.since) } : {}),
      ...(q.minConfidence ? { minConfidence: q.minConfidence } : {}),
      ...(q.cursor ? { cursor: q.cursor } : {}),
    };
    let page: Awaited<ReturnType<ThreatStore["threatIndicators"]>>;
    try {
      page = await store.threatIndicators(scopeFor(q.include === "own"), query);
    } catch (err) {
      return unavailable(req, reply, err);
    }
    const indicators = page.indicators.map(withClasses);
    reply.header("cache-control", "private, max-age=60");
    if (page.nextCursor) reply.header("x-next-cursor", page.nextCursor);
    if (q.format === "ndjson") {
      reply.type("application/x-ndjson; charset=utf-8");
      return indicators.map((i) => `${JSON.stringify(i)}\n`).join("");
    }
    if (q.format === "csv") {
      reply.type("text/csv; charset=utf-8");
      return `${[CSV_COLUMNS.join(","), ...indicators.map(csvRow)].join("\r\n")}\r\n`;
    }
    return { indicators, nextCursor: page.nextCursor };
  });

  app.get("/v1/threats/stats", async (req, reply) => {
    const parsed = statsQuery.safeParse(req.query);
    if (!parsed.success) {
      return sendError(
        reply,
        400,
        "invalid_request",
        parsed.error.issues[0]?.message ?? "bad query",
        {
          path: parsed.error.issues[0]?.path.join("."),
        },
      );
    }
    const q = parsed.data;
    const store = admit(req, reply, q.include);
    if (!store) return reply;
    try {
      const stats = await store.threatStats(scopeFor(q.include === "own"), {
        days: q.days,
        ...(q.chain ? { chain: q.chain } : {}),
      });
      const byClass = THREAT_CLASSES.map((c) => {
        const rows = stats.byCode.filter((r) => threatClassOf(r.code) === c);
        return {
          class: c,
          findings: rows.reduce((n, r) => n + r.findings, 0),
          codes: rows.map((r) => r.code),
        };
      }).filter((c) => c.findings > 0);
      reply.header("cache-control", "private, max-age=300");
      return {
        days: q.days,
        ...stats,
        byClass,
        byCode: stats.byCode.map((r) => ({ ...r, class: threatClassOf(r.code) })),
        perDay: stats.perDay.map((r) => ({ ...r, class: threatClassOf(r.code) })),
      };
    } catch (err) {
      return unavailable(req, reply, err);
    }
  });
}
