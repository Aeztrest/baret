import { z } from "zod";
import data from "./cases.json";

const decision = z.enum(["safe", "caution", "blocked"]);

/** Every case of the run in report.ts. Apart from it, so only /benchmark loads the list. */
export const cases = z
  .array(
    z.object({
      id: z.string(),
      chain: z.string(),
      kind: z.enum(["harmful", "benign"]),
      title: z.string(),
      expected: z.array(decision),
      decision: decision.nullable(),
      codes: z.array(z.string()),
      label: z.string(),
    }),
  )
  .parse(data);
