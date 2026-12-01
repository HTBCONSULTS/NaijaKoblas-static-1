import { describe, expect, it } from "vitest";
import { splitLineEarnings, summariseLedger } from "./commission";

describe("marketplace commission", () => {
  it("matches the brief's example: ₦50,000 at 10% is ₦5,000 commission and ₦45,000 to the seller", () => {
    expect(splitLineEarnings(5_000_000, 1_000)).toEqual({ grossKobo: 5_000_000, commissionKobo: 500_000, sellerEarningsKobo: 4_500_000 });
  });

  it("rounds to whole kobo and always adds back up to the gross amount", () => {
    for (const [gross, rate] of [[333, 1_000], [999_999, 1_250], [1, 5_000], [12_345, 0]] as const) {
      const split = splitLineEarnings(gross, rate);
      expect(Number.isInteger(split.commissionKobo)).toBe(true);
      expect(split.commissionKobo + split.sellerEarningsKobo).toBe(gross);
    }
  });

  it("rejects rates outside 0–50% and invalid amounts", () => {
    expect(() => splitLineEarnings(1_000, -1)).toThrow();
    expect(() => splitLineEarnings(1_000, 5_001)).toThrow();
    expect(() => splitLineEarnings(1.5, 1_000)).toThrow();
  });

  it("summarises ledger entries by settlement status", () => {
    const totals = summariseLedger([
      { grossKobo: 100, commissionKobo: 10, amountKobo: 90, settlementStatus: "pending_eligibility" },
      { grossKobo: 200, commissionKobo: 20, amountKobo: 180, settlementStatus: "settled" },
      { grossKobo: 50, commissionKobo: 5, amountKobo: 45, settlementStatus: "pending_eligibility" },
    ]);
    expect(totals).toEqual({ grossKobo: 350, commissionKobo: 35, netKobo: 315, byStatus: { pending_eligibility: 135, settled: 180 } });
  });
});
