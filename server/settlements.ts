import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  accountAuditEvents, orderItems, orders, paymentTransactions, payouts, refunds, sellerBankAccounts,
  sellerLedgerEntries, sellerStores, userNotifications,
} from "../drizzle/schema";
import { adminProcedure, sellerProcedure } from "./_core/trpc";
import { ENV } from "./_core/env";
import { sendEmail } from "./_core/email";
import * as db from "./db";
import { notificationEventKey } from "./commerce/notifications";
import { refundableKobo, ledgerStatusAfterRefund } from "./commerce/settlement-rules";
import {
  createProviderRefund, createTransferRecipient, fetchProviderRefundStatus, isPaystackConfigured,
  listNigerianBanks, resolveBankAccount, type ProviderRefundStatus,
} from "./payments/providerApi";
import { reconcilePendingPayment } from "./payments/reconcile";

async function requireDb() {
  const database = await db.getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

const PAID_ORDER_STATUSES = ["paid", "partially_fulfilled", "fulfilled"] as const;
const settlementHoldDays = () => Math.max(0, Number(process.env.SETTLEMENT_HOLD_DAYS ?? 7) || 7);

// ---------- Refunds (PAY-10, US-PAY-06) ----------

export async function getOrderForRefund(orderReference: string) {
  const database = await requireDb();
  const rows = await database.select({ order: orders, payment: paymentTransactions }).from(orders)
    .innerJoin(paymentTransactions, eq(paymentTransactions.orderId, orders.id))
    .where(eq(orders.reference, orderReference)).limit(1);
  const record = rows[0];
  if (!record) return null;
  const items = await database.select({
    id: orderItems.id, name: orderItems.nameSnapshot, quantity: orderItems.quantity, lineTotalKobo: orderItems.lineTotalKobo,
    store: sellerStores.displayName, settlementStatus: sellerLedgerEntries.settlementStatus,
  }).from(orderItems)
    .leftJoin(sellerStores, eq(sellerStores.userId, orderItems.sellerUserId))
    .leftJoin(sellerLedgerEntries, and(eq(sellerLedgerEntries.orderItemId, orderItems.id), eq(sellerLedgerEntries.entryType, "sale")))
    .where(eq(orderItems.orderId, record.order.id));
  const history = await database.select().from(refunds).where(eq(refunds.orderId, record.order.id)).orderBy(desc(refunds.createdAt));
  return {
    orderReference: record.order.reference,
    customerEmail: record.order.email,
    orderStatus: record.order.status,
    paymentStatus: record.payment.status,
    totalKobo: record.order.totalKobo,
    shippingKobo: record.order.shippingKobo,
    refundableKobo: record.payment.status === "succeeded" ? refundableKobo(record.payment.amountKobo, history) : 0,
    items,
    refunds: history,
  };
}

async function applyRefundStatus(refundId: number, status: ProviderRefundStatus, providerRefundId?: string) {
  const database = await requireDb();
  const outcome = await database.transaction(async tx => {
    const current = (await tx.select().from(refunds).where(eq(refunds.id, refundId)).limit(1).for("update"))[0];
    if (!current || current.status === "succeeded" || current.status === "failed") return null;
    await tx.update(refunds).set({ status, providerRefundId: providerRefundId ?? current.providerRefundId, updatedAt: new Date() })
      .where(eq(refunds.id, refundId));
    if (status !== "succeeded") return null;
    const order = (await tx.select().from(orders).where(eq(orders.id, current.orderId)).limit(1))[0]!;
    if (current.orderItemId) {
      const entry = (await tx.select().from(sellerLedgerEntries)
        .where(and(eq(sellerLedgerEntries.orderItemId, current.orderItemId), eq(sellerLedgerEntries.entryType, "sale"))).limit(1).for("update"))[0];
      if (entry) {
        const refundedForItem = await tx.select({ total: sql<number>`COALESCE(SUM(${refunds.amountKobo}), 0)::int` }).from(refunds)
          .where(and(eq(refunds.orderItemId, current.orderItemId), eq(refunds.status, "succeeded")));
        const next = ledgerStatusAfterRefund(entry.settlementStatus, entry.grossKobo, Number(refundedForItem[0]?.total ?? 0));
        if (next !== entry.settlementStatus) {
          await tx.update(sellerLedgerEntries).set({ settlementStatus: next, updatedAt: new Date() }).where(eq(sellerLedgerEntries.id, entry.id));
        }
      }
    }
    await tx.insert(accountAuditEvents).values({
      targetUserId: order.customerUserId, eventType: "refund_succeeded",
      metadata: { refundId, orderReference: order.reference, amountKobo: current.amountKobo },
    });
    await tx.insert(userNotifications).values({
      recipientUserId: order.customerUserId,
      eventKey: notificationEventKey("refund", refundId, "succeeded"),
      category: "payment",
      title: "Refund processed",
      message: `A refund of ₦${(current.amountKobo / 100).toLocaleString("en-NG")} for order ${order.reference} has been processed to your original payment method.`,
      href: "/account",
    }).onConflictDoNothing();
    return { email: order.email, reference: order.reference, amountKobo: current.amountKobo };
  });
  if (outcome) {
    void sendEmail({
      to: outcome.email,
      subject: `Refund for NaijaKoblas order ${outcome.reference}`,
      text: `Your refund of ₦${(outcome.amountKobo / 100).toLocaleString("en-NG")} for order ${outcome.reference} has been processed to your original payment method. Your bank may take a few days to show it.\n\nNaijaKoblas`,
    });
  }
}

export async function createRefund(input: { orderReference: string; orderItemId: number | null; amountKobo: number; reason: string; actorUserId: number }) {
  const database = await requireDb();
  const created = await database.transaction(async tx => {
    const record = (await tx.select({ order: orders, payment: paymentTransactions }).from(orders)
      .innerJoin(paymentTransactions, eq(paymentTransactions.orderId, orders.id))
      .where(eq(orders.reference, input.orderReference)).limit(1).for("update", { of: paymentTransactions }))[0];
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
    if (record.payment.status !== "succeeded" || !PAID_ORDER_STATUSES.includes(record.order.status as never)) {
      throw new TRPCError({ code: "CONFLICT", message: "Only paid orders can be refunded." });
    }
    const existing = await tx.select().from(refunds).where(eq(refunds.orderId, record.order.id));
    const remaining = refundableKobo(record.payment.amountKobo, existing);
    if (input.amountKobo > remaining) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `At most ₦${(remaining / 100).toLocaleString("en-NG")} can still be refunded on this order.` });
    }
    if (input.orderItemId) {
      const item = (await tx.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.orderId, record.order.id))).limit(1))[0];
      if (!item) throw new TRPCError({ code: "BAD_REQUEST", message: "That item is not part of this order." });
      const itemRemaining = refundableKobo(item.lineTotalKobo, existing.filter(refund => refund.orderItemId === item.id));
      if (input.amountKobo > itemRemaining) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `At most ₦${(itemRemaining / 100).toLocaleString("en-NG")} can still be refunded for this item.` });
      }
    }
    const refund = (await tx.insert(refunds).values({
      orderId: record.order.id, paymentTransactionId: record.payment.id, orderItemId: input.orderItemId,
      amountKobo: input.amountKobo, reason: input.reason, createdByUserId: input.actorUserId,
    }).returning())[0]!;
    await tx.insert(accountAuditEvents).values({
      actorUserId: input.actorUserId, targetUserId: record.order.customerUserId, eventType: "refund_requested",
      metadata: { refundId: refund.id, orderReference: record.order.reference, amountKobo: input.amountKobo, orderItemId: input.orderItemId, reason: input.reason },
    });
    return { refund, paymentReference: record.payment.reference };
  });

  const payment = await db.getPaymentByReference(created.paymentReference);
  const { provider } = db.paymentProviderOf(payment!);
  try {
    const result = await createProviderRefund(provider, {
      paymentReference: created.paymentReference,
      providerTransactionId: payment!.payment.providerTransactionId,
      amountKobo: created.refund.amountKobo,
      idempotencyKey: `nk-refund-${created.refund.id}`,
    });
    await applyRefundStatus(created.refund.id, result.status, result.providerRefundId);
    return { refundId: created.refund.id, status: result.status };
  } catch (error) {
    await applyRefundStatus(created.refund.id, "failed");
    throw new TRPCError({ code: "BAD_GATEWAY", message: `The payment provider did not accept the refund: ${error instanceof Error ? error.message : "unknown error"}. Nothing was refunded.` });
  }
}

export async function refreshRefund(refundId: number) {
  const database = await requireDb();
  const refund = (await database.select().from(refunds).where(eq(refunds.id, refundId)).limit(1))[0];
  if (!refund?.providerRefundId || refund.status !== "processing") return refund?.status ?? null;
  const payment = (await database.select({ reference: paymentTransactions.reference }).from(paymentTransactions)
    .where(eq(paymentTransactions.id, refund.paymentTransactionId)).limit(1))[0]!;
  const { provider } = db.paymentProviderOf((await db.getPaymentByReference(payment.reference))!);
  const status = await fetchProviderRefundStatus(provider, refund.providerRefundId);
  if (status !== "processing") await applyRefundStatus(refundId, status);
  return status;
}

// ---------- Payouts (PAY-07, US-PAY-05) ----------

export async function listSellerBalances() {
  const database = await requireDb();
  const rows = await database.select({
    sellerUserId: sellerLedgerEntries.sellerUserId,
    status: sellerLedgerEntries.settlementStatus,
    total: sql<number>`SUM(${sellerLedgerEntries.amountKobo})::int`,
    lines: sql<number>`COUNT(*)::int`,
  }).from(sellerLedgerEntries).where(ne(sellerLedgerEntries.settlementStatus, "reversed"))
    .groupBy(sellerLedgerEntries.sellerUserId, sellerLedgerEntries.settlementStatus);
  const sellerIds = [...new Set(rows.map(row => row.sellerUserId))];
  if (!sellerIds.length) return [];
  const stores = await database.select({ userId: sellerStores.userId, name: sellerStores.displayName }).from(sellerStores).where(inArray(sellerStores.userId, sellerIds));
  const banks = await database.select().from(sellerBankAccounts).where(inArray(sellerBankAccounts.userId, sellerIds));
  return sellerIds.map(id => {
    const byStatus = Object.fromEntries(rows.filter(row => row.sellerUserId === id).map(row => [row.status, { totalKobo: Number(row.total), lines: Number(row.lines) }]));
    const bank = banks.find(account => account.userId === id);
    return {
      sellerUserId: id,
      store: stores.find(store => store.userId === id)?.name ?? "Seller",
      byStatus,
      bank: bank ? { bankName: bank.bankName, accountNumber: bank.accountNumber, accountName: bank.accountName } : null,
    };
  });
}

export async function recordPayout(input: { sellerUserId: number; transferReference: string; actorUserId: number }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const bank = (await tx.select().from(sellerBankAccounts).where(eq(sellerBankAccounts.userId, input.sellerUserId)).limit(1))[0];
    if (!bank) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This seller has no verified bank account yet." });
    const entries = await tx.select().from(sellerLedgerEntries)
      .where(and(eq(sellerLedgerEntries.sellerUserId, input.sellerUserId), eq(sellerLedgerEntries.settlementStatus, "eligible"))).for("update");
    const amountKobo = entries.reduce((sum, entry) => sum + entry.amountKobo, 0);
    if (!entries.length || amountKobo <= 0) throw new TRPCError({ code: "CONFLICT", message: "Nothing is currently eligible for payout to this seller." });
    const payout = (await tx.insert(payouts).values({
      sellerUserId: input.sellerUserId, amountKobo, transferReference: input.transferReference,
      bankSnapshot: `${bank.bankName} · ${bank.accountNumber} · ${bank.accountName}`, createdByUserId: input.actorUserId,
    }).returning())[0]!;
    await tx.update(sellerLedgerEntries).set({ settlementStatus: "settled", payoutId: payout.id, updatedAt: new Date() })
      .where(inArray(sellerLedgerEntries.id, entries.map(entry => entry.id)));
    await tx.insert(accountAuditEvents).values({
      actorUserId: input.actorUserId, targetUserId: input.sellerUserId, eventType: "payout_recorded",
      metadata: { payoutId: payout.id, amountKobo, lines: entries.length, transferReference: input.transferReference },
    });
    await tx.insert(userNotifications).values({
      recipientUserId: input.sellerUserId,
      eventKey: notificationEventKey("payout", payout.id),
      category: "payment",
      title: "Payout sent",
      message: `₦${(amountKobo / 100).toLocaleString("en-NG")} was sent to your ${bank.bankName} account (reference ${input.transferReference}).`,
      href: "/seller/earnings",
    }).onConflictDoNothing();
    return payout;
  });
}

/** Sale lines become eligible once delivered and the hold window has passed with no refund in progress. */
export async function markEligibleEarnings() {
  const database = await requireDb();
  const hold = settlementHoldDays();
  const changed = await database.update(sellerLedgerEntries).set({ settlementStatus: "eligible", updatedAt: new Date() })
    .where(and(
      eq(sellerLedgerEntries.settlementStatus, "pending_eligibility"),
      sql`EXISTS (SELECT 1 FROM "orderItems" oi WHERE oi."id" = ${sellerLedgerEntries.orderItemId}
        AND oi."fulfillmentStatus" = 'fulfilled' AND oi."fulfilledAt" < now() - make_interval(days => ${hold}))`,
      sql`NOT EXISTS (SELECT 1 FROM "refunds" r WHERE r."orderItemId" = ${sellerLedgerEntries.orderItemId} AND r."status" IN ('pending', 'processing'))`,
    )).returning({ id: sellerLedgerEntries.id });
  return changed.length;
}

// ---------- Reconciliation (PAY-11, US-PAY-07) ----------

export async function reconciliationReport() {
  const database = await requireDb();
  const issues: Array<{ type: string; orderReference: string | null; detail: string }> = [];
  const add = (type: string, rows: Array<{ ref: string | null; detail: string }>) => rows.forEach(row => issues.push({ type, orderReference: row.ref, detail: row.detail }));
  const q = async (query: ReturnType<typeof sql>) => (await database.execute(query)).rows as Array<{ ref: string | null; detail: string }>;

  add("Paid order missing seller earnings", await q(sql`SELECT o."reference" AS ref, oi."nameSnapshot" AS detail FROM "orderItems" oi
    JOIN "orders" o ON o."id" = oi."orderId" JOIN "paymentTransactions" p ON p."orderId" = o."id"
    WHERE p."status" = 'succeeded' AND NOT EXISTS (SELECT 1 FROM "sellerLedgerEntries" l WHERE l."orderItemId" = oi."id")`));
  add("Earnings do not match the order line", await q(sql`SELECT o."reference" AS ref, oi."nameSnapshot" || ': line ' || oi."lineTotalKobo" || ' kobo, ledger ' || l."grossKobo" || ' kobo' AS detail
    FROM "sellerLedgerEntries" l JOIN "orderItems" oi ON oi."id" = l."orderItemId" JOIN "orders" o ON o."id" = oi."orderId"
    WHERE l."grossKobo" <> oi."lineTotalKobo" OR l."commissionKobo" + l."amountKobo" <> l."grossKobo"`));
  add("Payment does not match the order total", await q(sql`SELECT o."reference" AS ref, 'order ' || o."totalKobo" || ' kobo, payment ' || p."amountKobo" || ' kobo' AS detail
    FROM "orders" o JOIN "paymentTransactions" p ON p."orderId" = o."id" WHERE p."amountKobo" <> o."totalKobo"`));
  add("Refunds exceed the payment", await q(sql`SELECT o."reference" AS ref, 'refunded ' || SUM(r."amountKobo") || ' of ' || MAX(p."amountKobo") || ' kobo' AS detail
    FROM "refunds" r JOIN "orders" o ON o."id" = r."orderId" JOIN "paymentTransactions" p ON p."id" = r."paymentTransactionId"
    WHERE r."status" <> 'failed' GROUP BY o."reference" HAVING SUM(r."amountKobo") > MAX(p."amountKobo")`));
  add("Refunded after the seller was paid (recover from seller)", await q(sql`SELECT o."reference" AS ref, oi."nameSnapshot" || ': refunded ' || r."amountKobo" || ' kobo' AS detail
    FROM "refunds" r JOIN "orderItems" oi ON oi."id" = r."orderItemId" JOIN "orders" o ON o."id" = oi."orderId"
    JOIN "sellerLedgerEntries" l ON l."orderItemId" = oi."id" AND l."settlementStatus" = 'settled'
    WHERE r."status" = 'succeeded' AND r."createdAt" > l."updatedAt"`));
  add("Payout total does not match its earnings", await q(sql`SELECT NULL AS ref, 'payout #' || p."id" || ': ' || p."amountKobo" || ' kobo vs ' || COALESCE(SUM(l."amountKobo"), 0) || ' kobo' AS detail
    FROM "payouts" p LEFT JOIN "sellerLedgerEntries" l ON l."payoutId" = p."id" GROUP BY p."id" HAVING p."amountKobo" <> COALESCE(SUM(l."amountKobo"), 0)`));
  add("Refund still processing for over 3 days", await q(sql`SELECT o."reference" AS ref, 'refund #' || r."id" AS detail FROM "refunds" r JOIN "orders" o ON o."id" = r."orderId"
    WHERE r."status" IN ('pending', 'processing') AND r."createdAt" < now() - interval '3 days'`));
  return { checkedAt: new Date(), issues };
}

// ---------- Seller bank accounts (PAY-06) ----------

export async function getSellerBankAccount(userId: number) {
  const database = await requireDb();
  const bank = (await database.select().from(sellerBankAccounts).where(eq(sellerBankAccounts.userId, userId)).limit(1))[0];
  return {
    available: isPaystackConfigured(),
    account: bank ? { bankName: bank.bankName, accountName: bank.accountName, last4: bank.accountNumber.slice(-4), verifiedAt: bank.verifiedAt } : null,
  };
}

export async function saveSellerBankAccount(userId: number, input: { bankCode: string; accountNumber: string }) {
  if (!isPaystackConfigured()) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Bank account verification isn't switched on yet. Please try again later." });
  }
  const banks = await listNigerianBanks();
  const bank = banks.find(item => item.code === input.bankCode);
  if (!bank) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose your bank from the list." });
  let accountName: string;
  try {
    accountName = await resolveBankAccount(input.accountNumber, input.bankCode);
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "We couldn't confirm that account number with your bank. Check it and try again." });
  }
  const recipientCode = await createTransferRecipient({ accountName, accountNumber: input.accountNumber, bankCode: input.bankCode }).catch(() => null);
  const database = await requireDb();
  const values = { bankCode: bank.code, bankName: bank.name, accountNumber: input.accountNumber, accountName, recipientCode, verifiedAt: new Date(), updatedAt: new Date() };
  await database.transaction(async tx => {
    await tx.insert(sellerBankAccounts).values({ userId, ...values }).onConflictDoUpdate({ target: sellerBankAccounts.userId, set: values });
    await tx.insert(accountAuditEvents).values({
      actorUserId: userId, targetUserId: userId, eventType: "seller_bank_account_verified",
      metadata: { bankName: bank.name, last4: input.accountNumber.slice(-4) },
    });
  });
  return { bankName: bank.name, accountName, last4: input.accountNumber.slice(-4) };
}

// ---------- Background sweep: abandoned checkouts (PAY-04), eligibility, refund status ----------

const ABANDONED_AFTER_MS = 3 * 60 * 60 * 1000;
let sweeping = false;

export async function runFinanceSweep() {
  if (sweeping || !ENV.databaseUrl) return;
  sweeping = true;
  try {
    const pending = await db.listPendingPaymentsForAdmin({ limit: 100 });
    for (const payment of pending.items) {
      if (Date.now() - new Date(payment.createdAt).getTime() < ABANDONED_AFTER_MS) continue;
      await reconcilePendingPayment(payment.reference).catch(() => undefined);
    }
    await markEligibleEarnings();
    const database = await requireDb();
    const processing = await database.select({ id: refunds.id }).from(refunds).where(eq(refunds.status, "processing")).limit(50);
    for (const refund of processing) await refreshRefund(refund.id).catch(() => undefined);
  } catch (error) {
    console.warn("[Finance sweep] Skipped a run:", error instanceof Error ? error.message : "unknown error");
  } finally {
    sweeping = false;
  }
}

export function startFinanceSweeps() {
  const timer = setInterval(() => void runFinanceSweep(), 30 * 60 * 1000);
  timer.unref();
  setTimeout(() => void runFinanceSweep(), 60 * 1000).unref();
}

// ---------- API ----------

export const sellerSettlementProcedures = {
  banks: sellerProcedure.query(async () => (isPaystackConfigured() ? listNigerianBanks().catch(() => []) : [])),
  bankAccount: sellerProcedure.query(({ ctx }) => getSellerBankAccount(ctx.user.id)),
  saveBankAccount: sellerProcedure.input(z.object({
    bankCode: z.string().trim().min(2).max(16),
    accountNumber: z.string().trim().regex(/^[0-9]{10}$/, "Enter your 10-digit NUBAN account number."),
  })).mutation(({ ctx, input }) => saveSellerBankAccount(ctx.user.id, input)),
};

export const adminSettlementProcedures = {
  orderForRefund: adminProcedure.input(z.object({ orderReference: z.string().trim().min(4).max(64) })).query(async ({ input }) => {
    const order = await getOrderForRefund(input.orderReference);
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "No order with that reference." });
    return order;
  }),
  createRefund: adminProcedure.input(z.object({
    orderReference: z.string().trim().min(4).max(64),
    orderItemId: z.number().int().positive().nullable(),
    amountKobo: z.number().int().positive(),
    reason: z.string().trim().min(5, "Give a reason for the refund.").max(1_000),
  })).mutation(({ ctx, input }) => createRefund({ ...input, actorUserId: ctx.user.id })),
  refreshRefund: adminProcedure.input(z.object({ refundId: z.number().int().positive() })).mutation(({ input }) => refreshRefund(input.refundId)),
  sellerBalances: adminProcedure.query(() => listSellerBalances()),
  recordPayout: adminProcedure.input(z.object({
    sellerUserId: z.number().int().positive(),
    transferReference: z.string().trim().min(4, "Enter the bank transfer reference.").max(120),
  })).mutation(({ ctx, input }) => recordPayout({ ...input, actorUserId: ctx.user.id })),
  reconciliation: adminProcedure.query(() => reconciliationReport()),
};
