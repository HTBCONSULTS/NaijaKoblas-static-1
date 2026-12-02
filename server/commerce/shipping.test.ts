import { describe, expect, it } from "vitest";
import { overdueReason, quoteShipping } from "./shipping";
import { calculateCheckoutAmounts } from "./pricing";

const lagos = { id: 1, name: "Lagos", states: ["Lagos"], isActive: true, standardKobo: 250_000, expressKobo: 500_000, standardEstimate: "1–2 days", expressEstimate: "Same day" };
const north = { id: 2, name: "North", states: ["Kano", "Kaduna"], isActive: true, standardKobo: 400_000, expressKobo: null, standardEstimate: "4–6 days", expressEstimate: null };

describe("shipping quotes", () => {
  it("falls back to legacy flat rates until zones are configured", () => {
    expect(quoteShipping({ zones: [], state: "Lagos", deliveryMethod: "standard", sellerShipments: 1 })).toEqual({ kind: "legacy" });
    expect(quoteShipping({ zones: [{ ...lagos, isActive: false }], state: "Lagos", deliveryMethod: "standard", sellerShipments: 1 })).toEqual({ kind: "legacy" });
  });

  it("charges the zone rate once per seller shipment", () => {
    expect(quoteShipping({ zones: [lagos, north], state: "Kano", deliveryMethod: "standard", sellerShipments: 2 }))
      .toEqual({ kind: "zone", zoneId: 2, shippingKobo: 800_000, estimate: "4–6 days", sellerShipments: 2 });
  });

  it("refuses unsupported states and express where it isn't offered", () => {
    expect(quoteShipping({ zones: [lagos], state: "Borno", deliveryMethod: "standard", sellerShipments: 1 }).kind).toBe("unavailable");
    expect(quoteShipping({ zones: [north], state: "Kano", deliveryMethod: "express", sellerShipments: 1 }).kind).toBe("unavailable");
  });

  it("uses the zone shipping in order totals when given, keeping legacy pricing otherwise", () => {
    expect(calculateCheckoutAmounts([{ unitPriceKobo: 5_000_000, quantity: 1 }], "standard", 400_000))
      .toMatchObject({ subtotalKobo: 5_000_000, shippingKobo: 400_000, totalKobo: 5_400_000 });
    expect(calculateCheckoutAmounts([{ unitPriceKobo: 5_000_000, quantity: 1 }], "standard").shippingKobo).toBe(0);
  });

  it("flags overdue dispatch and delivery", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(overdueReason({ status: "processing", paidAt: new Date("2026-12-05T12:00:00Z"), shippedAt: null, now, dispatchDays: 3, deliveryDays: 7 })).toMatch(/Not shipped 5 days/);
    expect(overdueReason({ status: "shipped", paidAt: new Date("2026-11-20"), shippedAt: new Date("2026-12-08T12:00:00Z"), now, dispatchDays: 3, deliveryDays: 7 })).toBeNull();
    expect(overdueReason({ status: "fulfilled", paidAt: new Date("2026-11-01"), shippedAt: null, now, dispatchDays: 3, deliveryDays: 7 })).toBeNull();
  });
});
