import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { asc, desc, eq, inArray } from "drizzle-orm";
import {
  accountAuditEvents, customerProfiles, dataRequestStatuses, dataRequestTypes, dataRequests, orderItems, orders,
  policyAcceptances, policyVersions, supportCases, userNotifications, users,
} from "../drizzle/schema";
import { protectedProcedure, staffProcedure } from "./_core/trpc";
import { sendEmail } from "./_core/email";
import { getDb } from "./db";
import { notificationEventKey } from "./commerce/notifications";

async function requireDb() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

// shortcut: 30 days is a planning target pending legal advice on NDPA 2023 / UK GDPR timelines; change here once confirmed.
export const DATA_REQUEST_TARGET_DAYS = 30;

const typeLabels: Record<string, string> = {
  access: "Copy of my data", correction: "Correct my data", deletion: "Delete my data", objection: "Object to or restrict use", other: "Other privacy request",
};

/** Everything NaijaKoblas holds about the signed-in person, as a downloadable record (access requests). */
export async function exportMyData(userId: number) {
  const database = await requireDb();
  const account = (await database.select({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt, lastSignedIn: users.lastSignedIn })
    .from(users).where(eq(users.id, userId)).limit(1))[0];
  const profile = (await database.select().from(customerProfiles).where(eq(customerProfiles.userId, userId)).limit(1))[0] ?? null;
  const myOrders = await database.select().from(orders).where(eq(orders.customerUserId, userId)).orderBy(asc(orders.createdAt));
  const items = myOrders.length ? await database.select().from(orderItems).where(inArray(orderItems.orderId, myOrders.map(order => order.id))) : [];
  const acceptances = await database.select({ policy: policyVersions.policyKey, version: policyVersions.version, acceptedAt: policyAcceptances.acceptedAt })
    .from(policyAcceptances).innerJoin(policyVersions, eq(policyVersions.id, policyAcceptances.policyVersionId)).where(eq(policyAcceptances.userId, userId));
  const cases = await database.select({ id: supportCases.id, type: supportCases.type, status: supportCases.status, subject: supportCases.subject, createdAt: supportCases.createdAt })
    .from(supportCases).where(eq(supportCases.reporterUserId, userId));
  const requests = await database.select().from(dataRequests).where(eq(dataRequests.userId, userId));
  await database.insert(accountAuditEvents).values({ actorUserId: userId, targetUserId: userId, eventType: "personal_data_exported" });
  return {
    exportedAt: new Date(),
    account,
    savedDeliveryProfile: profile,
    orders: myOrders.map(({ idempotencyKey: _key, idempotencyFingerprint: _fp, ...order }) => ({ ...order, items: items.filter(item => item.orderId === order.id) })),
    policyAcceptances: acceptances,
    supportCases: cases,
    privacyRequests: requests,
    note: "Payments are processed by Stripe or Paystack; NaijaKoblas never stores card details. Sign-in is provided by Clerk.",
  };
}

export const privacyProcedures = {
  myDataRequests: protectedProcedure.query(async ({ ctx }) =>
    (await requireDb()).select().from(dataRequests).where(eq(dataRequests.userId, ctx.user.id)).orderBy(desc(dataRequests.createdAt))),
  submitDataRequest: protectedProcedure.input(z.object({
    type: z.enum(dataRequestTypes),
    details: z.string().trim().min(10, "Tell us a little more (at least 10 characters).").max(4_000),
  })).mutation(async ({ ctx, input }) => {
    if (!ctx.user.email) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A verified email is needed so we can reply." });
    const database = await requireDb();
    const created = await database.transaction(async tx => {
      const row = (await tx.insert(dataRequests).values({ userId: ctx.user.id, email: ctx.user.email!, type: input.type, details: input.details }).returning())[0]!;
      await tx.insert(accountAuditEvents).values({ actorUserId: ctx.user.id, targetUserId: ctx.user.id, eventType: "data_request_submitted", metadata: { dataRequestId: row.id, type: input.type } });
      const staff = await tx.select({ id: users.id }).from(users).where(inArray(users.role, ["staff", "admin"]));
      if (staff.length) await tx.insert(userNotifications).values(staff.map(member => ({
        recipientUserId: member.id, eventKey: notificationEventKey("data-request", row.id, member.id), category: "privacy",
        title: "New personal data request", message: `${typeLabels[input.type]} from ${ctx.user.email}`, href: "/admin/privacy",
      }))).onConflictDoNothing();
      return row;
    });
    void sendEmail({ to: ctx.user.email, subject: "We received your NaijaKoblas privacy request", text: `We've received your request (${typeLabels[input.type]}, reference PR-${created.id}). We'll reply by email.\n\nNaijaKoblas` });
    return { id: created.id };
  }),
  exportMyData: protectedProcedure.mutation(({ ctx }) => exportMyData(ctx.user.id)),
};

export const staffPrivacyProcedures = {
  dataRequests: staffProcedure.query(async () => {
    const rows = await (await requireDb()).select().from(dataRequests).orderBy(asc(dataRequests.status), asc(dataRequests.createdAt)).limit(300);
    return rows.map(row => ({ ...row, typeLabel: typeLabels[row.type] ?? row.type, dueAt: new Date(row.createdAt.getTime() + DATA_REQUEST_TARGET_DAYS * 86_400_000) }));
  }),
  updateDataRequest: staffProcedure.input(z.object({
    id: z.number().int().positive(),
    status: z.enum(dataRequestStatuses),
    response: z.string().trim().max(4_000).optional(),
  }).refine(input => !["completed", "rejected"].includes(input.status) || (input.response?.length ?? 0) >= 10, {
    message: "Explain what was done (at least 10 characters) before completing or rejecting.", path: ["response"],
  })).mutation(async ({ ctx, input }) => {
    const database = await requireDb();
    const closing = input.status === "completed" || input.status === "rejected";
    const row = (await database.update(dataRequests).set({
      status: input.status, ...(input.response ? { response: input.response } : {}), handledByUserId: ctx.user.id,
      updatedAt: new Date(), completedAt: closing ? new Date() : null,
    }).where(eq(dataRequests.id, input.id)).returning())[0];
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Request not found." });
    await database.insert(accountAuditEvents).values({ actorUserId: ctx.user.id, targetUserId: row.userId, eventType: "data_request_updated", metadata: { dataRequestId: row.id, status: input.status } });
    if (closing) void sendEmail({ to: row.email, subject: `Your NaijaKoblas privacy request PR-${row.id}`, text: `Your request has been ${input.status}.\n\n${input.response}\n\nNaijaKoblas` });
    return row;
  }),
};
