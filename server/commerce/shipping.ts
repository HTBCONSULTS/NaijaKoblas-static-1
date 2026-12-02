import type { DeliveryMethod } from "../../drizzle/schema";

type Zone = {
  id: number; name: string; states: string[]; isActive: boolean;
  standardKobo: number; expressKobo: number | null; standardEstimate: string; expressEstimate: string | null;
};

export type ShippingQuote =
  | { kind: "legacy" }
  | { kind: "unavailable"; reason: string }
  | { kind: "zone"; zoneId: number; shippingKobo: number; estimate: string; sellerShipments: number };

/**
 * Shipping for one order: the destination zone's rate, charged once per seller shipment (each artisan ships separately).
 * With no zones configured yet, the legacy flat rates apply so checkout keeps working.
 * shortcut: no origin, weight or size pricing yet; add when HTB approves a rate card that needs them.
 */
export function quoteShipping(input: { zones: Zone[]; state: string; deliveryMethod: DeliveryMethod; sellerShipments: number }): ShippingQuote {
  const active = input.zones.filter(zone => zone.isActive);
  if (!active.length) return { kind: "legacy" };
  const zone = active.find(candidate => candidate.states.includes(input.state));
  if (!zone) return { kind: "unavailable", reason: `We don't deliver to ${input.state} yet.` };
  const shipments = Math.max(1, input.sellerShipments);
  if (input.deliveryMethod === "express") {
    if (zone.expressKobo === null) return { kind: "unavailable", reason: `Express delivery isn't available to ${input.state}. Choose standard delivery.` };
    return { kind: "zone", zoneId: zone.id, shippingKobo: zone.expressKobo * shipments, estimate: zone.expressEstimate ?? "", sellerShipments: shipments };
  }
  return { kind: "zone", zoneId: zone.id, shippingKobo: zone.standardKobo * shipments, estimate: zone.standardEstimate, sellerShipments: shipments };
}

/** Lines overdue against dispatch and delivery targets (US-LOG-06). */
export function overdueReason(input: { status: string; paidAt: Date; shippedAt: Date | null; now: Date; dispatchDays: number; deliveryDays: number }) {
  const days = (from: Date) => (input.now.getTime() - from.getTime()) / 86_400_000;
  if ((input.status === "unfulfilled" || input.status === "processing") && days(input.paidAt) > input.dispatchDays) {
    return `Not shipped ${Math.floor(days(input.paidAt))} days after payment (target ${input.dispatchDays})`;
  }
  if (input.status === "shipped" && input.shippedAt && days(input.shippedAt) > input.deliveryDays) {
    return `In transit ${Math.floor(days(input.shippedAt))} days (target ${input.deliveryDays})`;
  }
  return null;
}
