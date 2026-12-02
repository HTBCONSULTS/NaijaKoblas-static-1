import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import {
  accountAuditEvents, caseAttachments, caseMessages, caseOutcomes, caseStatuses, orderItems, orders, paymentTransactions,
  policyAcceptances, sellerLedgerEntries, sellerProducts, supportCases, userNotifications, users, type SupportCase, type User,
} from "../drizzle/schema";
import { protectedProcedure, sellerProcedure, staffProcedure } from "./_core/trpc";
import { sendEmail } from "./_core/email";
import { getDb } from "./db";
import { getCurrentPolicy } from "./artisanApplications";
import { notificationEventKey } from "./commerce/notifications";
import { canViewCase, caseReference, nextStatusAfterReply } from "./commerce/case-rules";
import { privateEvidenceUrl } from "./uploads/routes";

async function requireDb() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

const typeLabels: Record<string, string> = {
  return: "Return request", refund: "Refund request", delivery_problem: "Delivery problem", failed_delivery: "Failed delivery",
  complaint: "Complaint", prohibited_item: "Prohibited item report", chargeback: "Chargeback",
};

async function notifyStaff(tx: { insert: Awaited<ReturnType<typeof requireDb>>["insert"]; select: Awaited<ReturnType<typeof requireDb>>["select"] }, caseRow: SupportCase, title: string) {
  const staff = await tx.select({ id: users.id }).from(users).where(inArray(users.role, ["staff", "admin"]));
  if (!staff.length) return;
  await tx.insert(userNotifications).values(staff.map(member => ({
    recipientUserId: member.id,
    eventKey: notificationEventKey("case", caseRow.id, "staff", title, Date.now()),
    category: "case",
    title,
    message: `${caseReference(caseRow.id)} · ${caseRow.subject}`.slice(0, 500),
    href: "/admin/cases",
  }))).onConflictDoNothing();
}

/** Opens a case from a customer about their own paid order (POL-07, POL-09, LOG-11, US-LOG-05, US-POL-03). */
export async function openCustomerCase(user: User, input: { type: "return" | "refund" | "delivery_problem" | "complaint"; orderReference: string; orderItemId: number | null; description: string }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const order = (await tx.select({ order: orders, payment: paymentTransactions }).from(orders)
      .innerJoin(paymentTransactions, eq(paymentTransactions.orderId, orders.id))
      .where(and(eq(orders.reference, input.orderReference), eq(orders.customerUserId, user.id))).limit(1))[0];
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "We couldn't find that order on your account." });
    if (order.payment.status !== "succeeded") throw new TRPCError({ code: "CONFLICT", message: "Cases can be opened once the order is paid." });
    const item = input.orderItemId
      ? (await tx.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.orderId, order.order.id))).limit(1))[0]
      : undefined;
    if (input.orderItemId && !item) throw new TRPCError({ code: "BAD_REQUEST", message: "That item isn't part of this order." });
    const created = (await tx.insert(supportCases).values({
      type: input.type,
      status: item ? "awaiting_artisan" : "open",
      subject: `${typeLabels[input.type]} · order ${order.order.reference}${item ? ` · ${item.nameSnapshot}` : ""}`.slice(0, 180),
      orderId: order.order.id, orderItemId: item?.id ?? null, reporterUserId: user.id, sellerUserId: item?.sellerUserId ?? null,
    }).returning())[0]!;
    await tx.insert(caseMessages).values({ caseId: created.id, authorUserId: user.id, authorRole: "customer", body: input.description });
    await tx.insert(accountAuditEvents).values({ actorUserId: user.id, targetUserId: user.id, eventType: "case_opened", metadata: { caseId: created.id, type: input.type, orderReference: order.order.reference } });
    await notifyStaff(tx, created, `New ${typeLabels[input.type].toLowerCase()}`);
    if (created.sellerUserId) {
      await tx.insert(userNotifications).values({
        recipientUserId: created.sellerUserId,
        eventKey: notificationEventKey("case", created.id, "seller-opened"),
        category: "case", title: `${typeLabels[input.type]} on one of your orders`,
        message: `${caseReference(created.id)}: the customer needs a response about ${item!.nameSnapshot}.`,
        href: "/seller/cases",
      }).onConflictDoNothing();
    }
    return { caseId: created.id, reference: caseReference(created.id) };
  });
}

/** Anyone signed in can report a listing they think breaks the prohibited-products policy (POL-11). */
export async function reportListing(user: User, input: { productId: string; description: string }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const product = (await tx.select().from(sellerProducts).where(eq(sellerProducts.id, input.productId)).limit(1))[0];
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
    const created = (await tx.insert(supportCases).values({
      type: "prohibited_item", status: "under_review", subject: `Listing reported: ${product.name}`.slice(0, 180),
      productId: product.id, reporterUserId: user.id, sellerUserId: product.sellerUserId,
    }).returning())[0]!;
    await tx.insert(caseMessages).values({ caseId: created.id, authorUserId: user.id, authorRole: "customer", body: input.description });
    await notifyStaff(tx, created, "Listing reported");
    return { reference: caseReference(created.id) };
  });
}

/** Chargeback from a provider webhook (PAY-12): opens a case once and holds the order's unpaid seller earnings. */
export async function openChargebackCase(input: { paymentReference?: string; providerTransactionId?: string; externalReference: string; amountKobo: number | null; reason: string }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const payment = (await tx.select().from(paymentTransactions).where(input.paymentReference
      ? eq(paymentTransactions.reference, input.paymentReference)
      : eq(paymentTransactions.providerTransactionId, input.providerTransactionId ?? "")).limit(1))[0];
    if (!payment) return null;
    const order = (await tx.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1))[0]!;
    const created = (await tx.insert(supportCases).values({
      type: "chargeback", status: "under_review", subject: `Chargeback · order ${order.reference}`,
      orderId: order.id, reporterUserId: null, externalReference: input.externalReference,
    }).onConflictDoNothing().returning())[0];
    if (!created) return null;
    await tx.insert(caseMessages).values({
      caseId: created.id, authorRole: "system",
      body: `The customer's bank opened a dispute${input.amountKobo ? ` for ₦${(input.amountKobo / 100).toLocaleString("en-NG")}` : ""}. Reason: ${input.reason || "not given"}. Respond in the payment provider's dashboard before its deadline. Seller earnings for this order are on hold.`,
    });
    await tx.update(sellerLedgerEntries).set({ settlementStatus: "on_hold", updatedAt: new Date() })
      .where(and(eq(sellerLedgerEntries.orderId, order.id), inArray(sellerLedgerEntries.settlementStatus, ["pending_eligibility", "eligible"])));
    await tx.insert(accountAuditEvents).values({ targetUserId: order.customerUserId, eventType: "chargeback_opened", metadata: { caseId: created.id, orderReference: order.reference, externalReference: input.externalReference } });
    await notifyStaff(tx, created, "Chargeback opened");
    return created.id;
  });
}

async function loadCaseFor(user: User, caseId: number) {
  const database = await requireDb();
  const row = (await database.select().from(supportCases).where(eq(supportCases.id, caseId)).limit(1))[0];
  if (!row || !canViewCase(user, row)) throw new TRPCError({ code: "NOT_FOUND", message: "Case not found." });
  return row;
}

export async function caseDetail(user: User, caseId: number) {
  const row = await loadCaseFor(user, caseId);
  const database = await requireDb();
  const staff = user.role === "staff" || user.role === "admin";
  const messages = await database.select({ message: caseMessages, author: users.name }).from(caseMessages)
    .leftJoin(users, eq(users.id, caseMessages.authorUserId))
    .where(and(eq(caseMessages.caseId, caseId), ...(staff ? [] : [eq(caseMessages.internal, false)]))).orderBy(asc(caseMessages.createdAt));
  const attachments = await database.select().from(caseAttachments).where(eq(caseAttachments.caseId, caseId)).orderBy(asc(caseAttachments.createdAt));
  const order = row.orderId ? (await database.select({ reference: orders.reference, email: orders.email, totalKobo: orders.totalKobo }).from(orders).where(eq(orders.id, row.orderId)).limit(1))[0] : null;
  const item = row.orderItemId ? (await database.select({ name: orderItems.nameSnapshot, quantity: orderItems.quantity, lineTotalKobo: orderItems.lineTotalKobo, status: orderItems.fulfillmentStatus }).from(orderItems).where(eq(orderItems.id, row.orderItemId)).limit(1))[0] : null;
  return {
    case: row, reference: caseReference(row.id), typeLabel: typeLabels[row.type] ?? row.type,
    order: order ? { reference: order.reference, totalKobo: order.totalKobo, ...(staff ? { email: order.email } : {}) } : null,
    item,
    messages: messages.map(({ message, author }) => ({ id: message.id, role: message.authorRole, author: message.authorRole === "customer" && !staff && message.authorUserId !== user.id ? "Customer" : author, body: message.body, internal: message.internal, createdAt: message.createdAt })),
    attachments: attachments.map(file => ({ id: file.id, url: privateEvidenceUrl(file.publicId, file.format), createdAt: file.createdAt })),
  };
}

export async function replyToCase(user: User, input: { caseId: number; body: string; internal: boolean }) {
  const row = await loadCaseFor(user, input.caseId);
  const staff = user.role === "staff" || user.role === "admin";
  if (row.status === "closed") throw new TRPCError({ code: "CONFLICT", message: "This case is closed." });
  const role = staff ? "staff" : row.reporterUserId === user.id ? "customer" : "seller";
  const database = await requireDb();
  const notifyCustomer = await database.transaction(async tx => {
    await tx.insert(caseMessages).values({ caseId: row.id, authorUserId: user.id, authorRole: role, body: input.body, internal: staff && input.internal });
    const status = nextStatusAfterReply(row.status, role, staff && input.internal);
    await tx.update(supportCases).set({ status, updatedAt: new Date() }).where(eq(supportCases.id, row.id));
    const recipients = role === "staff" && !input.internal ? [row.reporterUserId, row.type === "prohibited_item" ? null : row.sellerUserId] : [];
    for (const recipient of recipients.filter((id): id is number => Boolean(id))) {
      await tx.insert(userNotifications).values({
        recipientUserId: recipient, eventKey: notificationEventKey("case", row.id, "reply", Date.now(), recipient), category: "case",
        title: `Update on ${caseReference(row.id)}`, message: input.body.slice(0, 300), href: recipient === row.sellerUserId ? "/seller/cases" : `/account/cases/${row.id}`,
      }).onConflictDoNothing();
    }
    if (role !== "staff") await notifyStaff(tx, row, `Reply on ${caseReference(row.id)}`);
    return role === "staff" && !input.internal && row.reporterUserId ? row.reporterUserId : null;
  });
  if (notifyCustomer) {
    const email = (await database.select({ email: users.email }).from(users).where(eq(users.id, notifyCustomer)).limit(1))[0]?.email;
    if (email) void sendEmail({ to: email, subject: `Update on your NaijaKoblas case ${caseReference(row.id)}`, text: `${input.body}\n\nReply from your NaijaKoblas account.\n\nNaijaKoblas` });
  }
}

const listSelection = {
  id: supportCases.id, type: supportCases.type, status: supportCases.status, subject: supportCases.subject,
  outcome: supportCases.outcome, updatedAt: supportCases.updatedAt, createdAt: supportCases.createdAt, assignedToUserId: supportCases.assignedToUserId,
};

export const customerCaseProcedures = {
  mine: protectedProcedure.query(async ({ ctx }) => {
    const rows = await (await requireDb()).select(listSelection).from(supportCases).where(eq(supportCases.reporterUserId, ctx.user.id)).orderBy(desc(supportCases.updatedAt));
    return rows.map(row => ({ ...row, reference: caseReference(row.id), typeLabel: typeLabels[row.type] ?? row.type }));
  }),
  open: protectedProcedure.input(z.object({
    type: z.enum(["return", "refund", "delivery_problem", "complaint"]),
    orderReference: z.string().trim().min(4).max(64),
    orderItemId: z.number().int().positive().nullable(),
    description: z.string().trim().min(20, "Describe the problem in at least 20 characters.").max(4_000),
  })).mutation(({ ctx, input }) => openCustomerCase(ctx.user, input)),
  reportListing: protectedProcedure.input(z.object({ productId: z.string().min(1).max(64), description: z.string().trim().min(10).max(2_000) }))
    .mutation(({ ctx, input }) => reportListing(ctx.user, input)),
  detail: protectedProcedure.input(z.object({ caseId: z.number().int().positive() })).query(({ ctx, input }) => caseDetail(ctx.user, input.caseId)),
  reply: protectedProcedure.input(z.object({ caseId: z.number().int().positive(), body: z.string().trim().min(2).max(4_000), internal: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => { await replyToCase(ctx.user, input); return { success: true }; }),
};

export const sellerCaseProcedures = {
  cases: sellerProcedure.query(async ({ ctx }) => {
    const rows = await (await requireDb()).select(listSelection).from(supportCases)
      .where(and(eq(supportCases.sellerUserId, ctx.user.id), ne(supportCases.type, "prohibited_item"))).orderBy(desc(supportCases.updatedAt));
    return rows.map(row => ({ ...row, reference: caseReference(row.id), typeLabel: typeLabels[row.type] ?? row.type }));
  }),
};

export const staffCaseProcedures = {
  cases: staffProcedure.input(z.object({ status: z.enum([...caseStatuses, "active"]).default("active") })).query(async ({ input }) => {
    const database = await requireDb();
    const rows = await database.select({ ...listSelection, assignee: users.email }).from(supportCases)
      .leftJoin(users, eq(users.id, supportCases.assignedToUserId))
      .where(input.status === "active" ? inArray(supportCases.status, ["open", "awaiting_artisan", "awaiting_customer", "under_review"]) : eq(supportCases.status, input.status))
      .orderBy(asc(supportCases.updatedAt)).limit(300);
    return rows.map(row => ({ ...row, reference: caseReference(row.id), typeLabel: typeLabels[row.type] ?? row.type }));
  }),
  updateCase: staffProcedure.input(z.object({
    caseId: z.number().int().positive(),
    status: z.enum(caseStatuses).optional(),
    assignToMe: z.boolean().optional(),
    outcome: z.enum(caseOutcomes).optional(),
    resolutionNote: z.string().trim().min(5).max(2_000).optional(),
  }).refine(input => input.status !== "resolved" || (input.outcome && input.resolutionNote), {
    message: "Choose an outcome and explain the resolution before resolving.", path: ["resolutionNote"],
  })).mutation(async ({ ctx, input }) => {
    const row = await loadCaseFor(ctx.user, input.caseId);
    const database = await requireDb();
    const now = new Date();
    await database.transaction(async tx => {
      await tx.update(supportCases).set({
        ...(input.status ? { status: input.status } : {}),
        ...(input.assignToMe ? { assignedToUserId: ctx.user.id } : {}),
        ...(input.status === "resolved" ? { outcome: input.outcome, resolutionNote: input.resolutionNote, resolvedAt: now } : {}),
        updatedAt: now,
      }).where(eq(supportCases.id, row.id));
      const summary = input.status === "resolved"
        ? `Resolved: ${input.outcome?.replaceAll("_", " ")}. ${input.resolutionNote}`
        : input.status ? `Status changed to ${input.status.replaceAll("_", " ")}.` : "Assigned.";
      await tx.insert(caseMessages).values({ caseId: row.id, authorUserId: ctx.user.id, authorRole: "staff", body: summary, internal: input.status !== "resolved" });
      await tx.insert(accountAuditEvents).values({ actorUserId: ctx.user.id, targetUserId: row.reporterUserId, eventType: "case_updated", metadata: { ...input } });
      if (input.status === "resolved") {
        for (const recipient of [row.reporterUserId, row.type === "prohibited_item" ? null : row.sellerUserId].filter((id): id is number => Boolean(id))) {
          await tx.insert(userNotifications).values({
            recipientUserId: recipient, eventKey: notificationEventKey("case", row.id, "resolved", recipient), category: "case",
            title: `${caseReference(row.id)} resolved`, message: summary.slice(0, 400), href: recipient === row.sellerUserId ? "/seller/cases" : `/account/cases/${row.id}`,
          }).onConflictDoNothing();
        }
      }
    });
    if (input.status === "resolved" && row.reporterUserId) {
      const email = (await database.select({ email: users.email }).from(users).where(eq(users.id, row.reporterUserId)).limit(1))[0]?.email;
      if (email) void sendEmail({ to: email, subject: `Your NaijaKoblas case ${caseReference(row.id)} is resolved`, text: `Outcome: ${input.outcome?.replaceAll("_", " ")}.\n\n${input.resolutionNote}\n\nNaijaKoblas` });
    }
    return { success: true };
  }),
  openFailedDelivery: staffProcedure.input(z.object({
    orderReference: z.string().trim().min(4).max(64), orderItemId: z.number().int().positive().nullable(), description: z.string().trim().min(10).max(4_000),
  })).mutation(async ({ ctx, input }) => {
    const database = await requireDb();
    const order = (await database.select().from(orders).where(eq(orders.reference, input.orderReference)).limit(1))[0];
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
    const item = input.orderItemId ? (await database.select().from(orderItems).where(and(eq(orderItems.id, input.orderItemId), eq(orderItems.orderId, order.id))).limit(1))[0] : undefined;
    const created = (await database.insert(supportCases).values({
      type: "failed_delivery", status: "under_review", subject: `Failed delivery · order ${order.reference}${item ? ` · ${item.nameSnapshot}` : ""}`.slice(0, 180),
      orderId: order.id, orderItemId: item?.id ?? null, reporterUserId: order.customerUserId, sellerUserId: item?.sellerUserId ?? null, assignedToUserId: ctx.user.id,
    }).returning())[0]!;
    await database.insert(caseMessages).values({ caseId: created.id, authorUserId: ctx.user.id, authorRole: "staff", body: input.description, internal: true });
    return { caseId: created.id, reference: caseReference(created.id) };
  }),
};

const MAX_CASE_ATTACHMENTS = 10;

/** Upload target check: the viewer must be allowed to see the case and it must still be open. */
export async function getCaseUploadTarget(user: User, caseId: number) {
  const database = await requireDb();
  const row = (await database.select().from(supportCases).where(eq(supportCases.id, caseId)).limit(1))[0];
  if (!row || !canViewCase(user, row)) return { ok: false as const, status: 404, error: "Case not found." };
  if (row.status === "resolved" || row.status === "closed") return { ok: false as const, status: 409, error: "This case is closed to new photos." };
  const existing = await database.select({ id: caseAttachments.id }).from(caseAttachments).where(eq(caseAttachments.caseId, caseId));
  if (existing.length >= MAX_CASE_ATTACHMENTS) return { ok: false as const, status: 409, error: `A case can hold up to ${MAX_CASE_ATTACHMENTS} photos.` };
  return { ok: true as const };
}

export async function addCaseAttachment(input: { caseId: number; userId: number; publicId: string; format: string }) {
  const database = await requireDb();
  await database.insert(caseAttachments).values({ caseId: input.caseId, uploadedByUserId: input.userId, publicId: input.publicId, format: input.format });
}

// ---------- Policy acceptance (POL-03, POL-04, POL-06, US-POL-01/02) ----------

export async function hasAcceptedCurrent(userId: number, policyKey: string) {
  const current = await getCurrentPolicy(policyKey);
  if (!current) return { current: null, accepted: true };
  const database = await requireDb();
  const row = (await database.select({ id: policyAcceptances.id }).from(policyAcceptances)
    .where(and(eq(policyAcceptances.userId, userId), eq(policyAcceptances.policyVersionId, current.id))).limit(1))[0];
  return { current, accepted: Boolean(row) };
}

export async function recordAcceptance(userId: number, policyKey: string, versionId: number) {
  const current = await getCurrentPolicy(policyKey);
  if (!current) return;
  if (current.id !== versionId) throw new TRPCError({ code: "CONFLICT", message: "This policy was just updated. Please read the current version and accept it." });
  const database = await requireDb();
  await database.insert(policyAcceptances).values({ userId, policyVersionId: versionId }).onConflictDoNothing();
}

/** Selling stays disabled until the current seller agreement is accepted (US-POL-02), including after an update. */
export async function assertSellerAgreementAccepted(user: User) {
  if (user.role === "admin") return;
  const { accepted } = await hasAcceptedCurrent(user.id, "seller-agreement");
  if (!accepted) throw new TRPCError({ code: "FORBIDDEN", message: "Accept the updated seller agreement (shown at the top of your workspace) before changing listings." });
}

export const sellerAgreementProcedures = {
  agreementStatus: sellerProcedure.query(async ({ ctx }) => {
    const { current, accepted } = await hasAcceptedCurrent(ctx.user.id, "seller-agreement");
    return { accepted, current: current ? { id: current.id, title: current.title, version: current.version, body: current.body } : null };
  }),
  acceptAgreement: sellerProcedure.input(z.object({ versionId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    await recordAcceptance(ctx.user.id, "seller-agreement", input.versionId);
    return { success: true };
  }),
};

