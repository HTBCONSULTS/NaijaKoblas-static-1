import type { SettlementStatus } from "../../drizzle/schema";

/** What can still be refunded: failed refunds don't count; pending and processing ones do. */
export function refundableKobo(paidKobo: number, existing: Array<{ amountKobo: number; status: string }>) {
  const used = existing.filter(refund => refund.status !== "failed").reduce((sum, refund) => sum + refund.amountKobo, 0);
  return Math.max(0, paidKobo - used);
}

/**
 * Seller earnings after a refund on that line succeeds. A fully refunded line is reversed; a partial refund puts the
 * line on hold for a manual adjustment. Lines already paid out (or being paid) are left alone and flagged by reconciliation.
 */
export function ledgerStatusAfterRefund(current: string, grossKobo: number, refundedKobo: number): SettlementStatus {
  if (current === "settled" || current === "processing" || current === "reversed") return current as SettlementStatus;
  return refundedKobo >= grossKobo ? "reversed" : "on_hold";
}
