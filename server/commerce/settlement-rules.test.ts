import { describe, expect, it } from "vitest";
import { ledgerStatusAfterRefund, refundableKobo } from "./settlement-rules";
import { mapPaystackRefundStatus, mapStripeRefundStatus } from "../payments/providerApi";

describe("settlement rules", () => {
  it("counts pending and processing refunds against what is refundable, but not failed ones", () => {
    expect(refundableKobo(10_000, [])).toBe(10_000);
    expect(refundableKobo(10_000, [{ amountKobo: 3_000, status: "succeeded" }, { amountKobo: 2_000, status: "processing" }, { amountKobo: 9_000, status: "failed" }])).toBe(5_000);
    expect(refundableKobo(10_000, [{ amountKobo: 12_000, status: "succeeded" }])).toBe(0);
  });

  it("reverses fully refunded lines, holds partial ones, and never rewrites paid-out lines", () => {
    expect(ledgerStatusAfterRefund("pending_eligibility", 5_000, 5_000)).toBe("reversed");
    expect(ledgerStatusAfterRefund("eligible", 5_000, 1_000)).toBe("on_hold");
    expect(ledgerStatusAfterRefund("settled", 5_000, 5_000)).toBe("settled");
    expect(ledgerStatusAfterRefund("processing", 5_000, 5_000)).toBe("processing");
  });

  it("maps provider refund states", () => {
    expect(mapStripeRefundStatus("succeeded")).toBe("succeeded");
    expect(mapStripeRefundStatus("pending")).toBe("processing");
    expect(mapStripeRefundStatus("canceled")).toBe("failed");
    expect(mapPaystackRefundStatus("processed")).toBe("succeeded");
    expect(mapPaystackRefundStatus("pending")).toBe("processing");
    expect(mapPaystackRefundStatus("failed")).toBe("failed");
  });
});
