import type { Caip2 } from "@baret/core";
import { z } from "zod";
import ofacSdn from "../reported/ofac-sdn.json" with { type: "json" };
import stellarExpert from "../reported/stellar-expert.json" with { type: "json" };
import { getChain, getShowcase } from "./index.js";

/**
 * Public lists of reported addresses kept as data (ADR-0021, ADR-0032), and the list a chain is
 * checked against. Its own entry point (`@baret/chains/reported`): the lists run to a megabyte
 * and only the engine reads them, so a page or an SDK that needs a chain's settings must not
 * carry them.
 */
const family = z.enum(["evm", "near", "stellar", "casper"]);
const reasonCode = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

/**
 * A public list of addresses Baret blocks on every chain of a family (TB.2), rebuilt whole
 * by `tooling/reported-refresh.mjs`. Only sources whose licence lets the list sit in this
 * repository are kept here.
 */
export const reportedListSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    url: z.url(),
    licence: z.string().min(1),
    family,
    /** The registry reasonCode every entry carries. */
    reasonCode,
    /** The source's own publication date, and the day Baret fetched it. */
    published: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fetchedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    entries: z
      .array(
        z
          .object({
            address: z.string().min(1),
            sdnUid: z.number().int().positive().optional(),
            name: z.string(),
            programs: z.array(z.string()),
            coins: z.array(z.string()),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

/** A list too long to carry a name for every entry: the addresses alone. */
export const addressListSchema = reportedListSchema
  .omit({ entries: true })
  .extend({ addresses: z.array(z.string().min(1)).min(1) })
  .strict();

export type ReportedList = z.infer<typeof reportedListSchema>;
export type AddressList = z.infer<typeof addressListSchema>;

export const REPORTED_LISTS: readonly ReportedList[] = [reportedListSchema.parse(ofacSdn)];
export const ADDRESS_LISTS: readonly AddressList[] = [addressListSchema.parse(stellarExpert)];

/**
 * The addresses Baret's reported list blocks on a chain (ADR-0021): the showcase entries
 * marked `reported`, then every public list for the chain's family (TB.2). Address → reason
 * code; an address on two lists keeps the first reason.
 */
export function reportedAddresses(chain: Caip2): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of Object.values(getShowcase(chain))) {
    if (e.reported) out.set(e.address, e.reportedAs ?? "REPORTED");
  }
  const add = (address: string, reason: string) => {
    if (!out.has(address)) out.set(address, reason);
  };
  const of = getChain(chain)?.family;
  for (const l of REPORTED_LISTS) {
    if (l.family === of) for (const e of l.entries) add(e.address, l.reasonCode);
  }
  for (const l of ADDRESS_LISTS) {
    if (l.family === of) for (const a of l.addresses) add(a, l.reasonCode);
  }
  return out;
}
