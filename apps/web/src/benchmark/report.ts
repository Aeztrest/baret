import { z } from "zod";
import summary from "./summary.json";

/**
 * The benchmark run the site shows (docs/architecture/benchmark.md): the artifact of the daily
 * workflow (.github/workflows/benchmark.yml), cut to what the page prints by
 * scripts/benchmark-data.mjs. Every number on the site about accuracy comes from this file.
 */
const row = z.object({ safe: z.number(), caution: z.number(), blocked: z.number() });
const rate = z.object({ k: z.number(), n: z.number(), low: z.number(), high: z.number() });

export const report = z
  .object({
    api: z.url(),
    at: z.iso.datetime(),
    total: z.number().int().positive(),
    asExpected: z.number().int().nonnegative(),
    fingerprint: z.string().startsWith("sha256:"),
    matrix: z.object({ harmful: row, benign: row }),
    rates: z.object({
      harmfulBlocked: rate,
      harmfulFlagged: rate,
      harmfulMissed: rate,
      benignBlocked: rate,
      benignFlagged: rate,
    }),
  })
  .parse(summary);

export type Matrix = typeof report.matrix;
export const totalOf = (r: z.infer<typeof row>): number => r.safe + r.caution + r.blocked;
export const reportDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeZone: "UTC",
}).format(new Date(report.at));
