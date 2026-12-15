import type { WalletState } from "@baret/demo-stellar";
import { describe, expect, it } from "vitest";
import { stateOf } from "./StellarPage.js";

const wallet = (allowance: WalletState["allowance"]): WalletState => ({
  allowance,
  balance: 0n,
  ledger: 1,
});
const active = {
  status: "Active" as const,
  signer: "G",
  capPerTx: 1n,
  capPerDay: 2n,
  expiresAt: 1_000,
  availableToday: 2n,
};

describe("the Stellar panel's state", () => {
  it("an active permission until its end, then ended", () => {
    expect(stateOf(wallet(active), 999)).toBe("Active");
    expect(stateOf(wallet(active), 1_001)).toBe("Expired");
  });

  it("the owner's pause or withdrawal, and no permission at all", () => {
    expect(stateOf(wallet({ ...active, status: "Paused" }), 0)).toBe("Paused");
    expect(stateOf(wallet({ ...active, status: "Revoked" }), 0)).toBe("Revoked");
    expect(stateOf(wallet(null), 0)).toBe("None");
  });
});
