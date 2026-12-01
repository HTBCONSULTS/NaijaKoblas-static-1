export const MAX_COMMISSION_BPS = 5_000;

/**
 * Commission on a product line, in whole kobo. Rate is in basis points (1000 = 10%).
 * Shipping is excluded: commission applies to product value only until HTB decides otherwise.
 */
export function splitLineEarnings(grossKobo: number, rateBps: number) {
  if (!Number.isSafeInteger(grossKobo) || grossKobo < 0) throw new Error("Line amount is invalid.");
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_COMMISSION_BPS) throw new Error("Commission rate is invalid.");
  const commissionKobo = Math.round((grossKobo * rateBps) / 10_000);
  return { grossKobo, commissionKobo, sellerEarningsKobo: grossKobo - commissionKobo };
}

/** Summed earnings per settlement status, for the seller dashboard and finance view. */
export function summariseLedger(entries: Array<{ grossKobo: number; commissionKobo: number; amountKobo: number; settlementStatus: string }>) {
  const totals = { grossKobo: 0, commissionKobo: 0, netKobo: 0, byStatus: {} as Record<string, number> };
  for (const entry of entries) {
    totals.grossKobo += entry.grossKobo;
    totals.commissionKobo += entry.commissionKobo;
    totals.netKobo += entry.amountKobo;
    totals.byStatus[entry.settlementStatus] = (totals.byStatus[entry.settlementStatus] ?? 0) + entry.amountKobo;
  }
  return totals;
}
