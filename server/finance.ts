import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { accountAuditEvents, commissionRules, orderItems, orders, sellerLedgerEntries, sellerStores, users } from "../drizzle/schema";
import { adminProcedure, router, sellerProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { MAX_COMMISSION_BPS, summariseLedger } from "./commerce/commission";
import { adminSettlementProcedures } from "./settlements";

async function requireDb() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

const ledgerSelection = {
  id: sellerLedgerEntries.id,
  orderReference: orders.reference,
  itemName: orderItems.nameSnapshot,
  quantity: orderItems.quantity,
  grossKobo: sellerLedgerEntries.grossKobo,
  commissionKobo: sellerLedgerEntries.commissionKobo,
  amountKobo: sellerLedgerEntries.amountKobo,
  settlementStatus: sellerLedgerEntries.settlementStatus,
  createdAt: sellerLedgerEntries.createdAt,
};

// shortcut: totals are summed in Node over every entry; switch to SQL aggregates once a seller has thousands of sales.
export async function getSellerEarnings(sellerUserId: number) {
  const database = await requireDb();
  const entries = await database.select(ledgerSelection).from(sellerLedgerEntries)
    .innerJoin(orders, eq(orders.id, sellerLedgerEntries.orderId))
    .innerJoin(orderItems, eq(orderItems.id, sellerLedgerEntries.orderItemId))
    .where(eq(sellerLedgerEntries.sellerUserId, sellerUserId))
    .orderBy(desc(sellerLedgerEntries.createdAt));
  return { totals: summariseLedger(entries), entries: entries.slice(0, 200) };
}

export async function getFinanceOverview() {
  const database = await requireDb();
  const rules = await database.select({
    id: commissionRules.id, rateBps: commissionRules.rateBps, note: commissionRules.note,
    effectiveFrom: commissionRules.effectiveFrom, createdBy: users.email,
  }).from(commissionRules).leftJoin(users, eq(users.id, commissionRules.createdByUserId)).orderBy(desc(commissionRules.id));
  const entries = await database.select({ ...ledgerSelection, store: sellerStores.displayName }).from(sellerLedgerEntries)
    .innerJoin(orders, eq(orders.id, sellerLedgerEntries.orderId))
    .innerJoin(orderItems, eq(orderItems.id, sellerLedgerEntries.orderItemId))
    .leftJoin(sellerStores, eq(sellerStores.userId, sellerLedgerEntries.sellerUserId))
    .orderBy(desc(sellerLedgerEntries.createdAt));
  return { currentRule: rules[0] ?? null, rules, totals: summariseLedger(entries), entries: entries.slice(0, 200) };
}

export async function setCommissionRate(input: { rateBps: number; note: string | null; createdByUserId: number }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const inserted = await tx.insert(commissionRules).values(input).returning();
    await tx.insert(accountAuditEvents).values({
      actorUserId: input.createdByUserId,
      eventType: "commission_rate_changed",
      metadata: { commissionRuleId: inserted[0]!.id, rateBps: input.rateBps, note: input.note },
    });
    return inserted[0]!;
  });
}

export const sellerFinanceProcedures = {
  earnings: sellerProcedure.query(({ ctx }) => getSellerEarnings(ctx.user.id)),
};

export const adminFinanceRouter = router({
  ...adminSettlementProcedures,
  overview: adminProcedure.query(() => getFinanceOverview()),
  setCommissionRate: adminProcedure.input(z.object({
    rateBps: z.number().int().min(0).max(MAX_COMMISSION_BPS),
    note: z.string().trim().max(500).nullable(),
  })).mutation(({ ctx, input }) => setCommissionRate({ ...input, createdByUserId: ctx.user.id })),
});
