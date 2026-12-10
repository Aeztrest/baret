import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { ReportedListSource } from "./registry.js";

const DRAINER = getAddress("0x00000000000000000000000000000000000000d1");
const OTHER = getAddress("0x00000000000000000000000000000000000000c3");

describe("the reported list (ADR-0021)", () => {
  it("flags a listed address as a blocklist entry, whatever its case, and clears the rest", async () => {
    const list = new ReportedListSource(new Map([[DRAINER.toLowerCase(), "DRAINER"]]));
    const answers = await list.lookup([DRAINER, OTHER]);
    expect(answers.get(DRAINER)).toEqual({ flagged: true, severity: 4, reasonCode: "DRAINER" });
    expect(answers.get(OTHER)).toEqual({ flagged: false, severity: 0, reasonCode: "" });
    expect(list.name).toBe("reported-list");
  });

  it("reads a list that changes, and fails when the list cannot be given (ADR-0025)", async () => {
    let current = new Map<string, string>();
    const list = new ReportedListSource(() => current);
    expect((await list.lookup([DRAINER])).get(DRAINER)?.flagged).toBe(false);
    current = new Map([[DRAINER.toLowerCase(), "SCAMSNIFFER_BLACKLIST"]]);
    expect((await list.lookup([DRAINER])).get(DRAINER)?.reasonCode).toBe("SCAMSNIFFER_BLACKLIST");
    const stale = new ReportedListSource(() => {
      throw new Error("too old");
    });
    await expect(stale.lookup([DRAINER])).rejects.toThrow("too old");
  });
});
