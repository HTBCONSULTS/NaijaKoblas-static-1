import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  accountAuditEvents, fulfillmentEvents, orderDeliveryDetails, orderItems, orders, paymentTransactions,
  sellerProducts, sellerStores, shippingZones,
} from "../drizzle/schema";
import { NIGERIAN_STATES } from "@shared/const";
import { adminProcedure, protectedProcedure, publicProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { overdueReason, quoteShipping } from "./commerce/shipping";

async function requireDb() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

const stateInput = z.enum(NIGERIAN_STATES);

/** Quote shown before payment (LOG-04, US-LOG-01). The server recalculates the same figure at checkout. */
export async function shippingQuoteFor(input: { state: string; deliveryMethod: "standard" | "express"; productIds: string[] }) {
  const database = await requireDb();
  const zones = await database.select().from(shippingZones);
  const sellers = input.productIds.length
    ? await database.selectDistinct({ seller: sellerProducts.sellerUserId }).from(sellerProducts).where(inArray(sellerProducts.id, input.productIds))
    : [];
  return quoteShipping({ zones, state: input.state, deliveryMethod: input.deliveryMethod, sellerShipments: sellers.length || 1 });
}

/** Customer tracking (LOG-08, US-LOG-04): only the order's own customer can read it. */
export async function getOrderTracking(customerUserId: number, reference: string) {
  const database = await requireDb();
  const record = (await database.select({ order: orders, payment: paymentTransactions, delivery: orderDeliveryDetails }).from(orders)
    .innerJoin(paymentTransactions, eq(paymentTransactions.orderId, orders.id))
    .leftJoin(orderDeliveryDetails, eq(orderDeliveryDetails.orderId, orders.id))
    .where(and(eq(orders.reference, reference), eq(orders.customerUserId, customerUserId))).limit(1))[0];
  if (!record) return null;
  const items = await database.select({ item: orderItems, store: sellerStores.displayName }).from(orderItems)
    .leftJoin(sellerStores, eq(sellerStores.userId, orderItems.sellerUserId)).where(eq(orderItems.orderId, record.order.id));
  const events = items.length ? await database.select().from(fulfillmentEvents)
    .where(inArray(fulfillmentEvents.orderItemId, items.map(({ item }) => item.id))).orderBy(asc(fulfillmentEvents.createdAt)) : [];
  return {
    reference: record.order.reference,
    status: record.order.status,
    paymentStatus: record.payment.status,
    paidAt: record.payment.verifiedAt,
    createdAt: record.order.createdAt,
    deliveryMethod: record.order.deliveryMethod,
    address: `${record.order.address}, ${record.order.city}${record.delivery ? `, ${record.delivery.state}` : ""}`,
    estimate: record.delivery?.estimate ?? null,
    totalKobo: record.order.totalKobo,
    shippingKobo: record.order.shippingKobo,
    items: items.map(({ item, store }) => ({
      id: item.id, name: item.nameSnapshot, quantity: item.quantity, size: item.size, store, status: item.fulfillmentStatus,
      carrier: item.carrier, trackingNumber: item.trackingNumber,
      events: events.filter(event => event.orderItemId === item.id).map(event => ({ status: event.status, createdAt: event.createdAt, carrier: event.carrier, trackingNumber: event.trackingNumber })),
    })),
  };
}

const days = (name: string, fallback: number) => Math.max(1, Number(process.env[name] ?? fallback) || fallback);

/** Paid lines past the dispatch or delivery target (US-LOG-06). */
export async function listOverdueLines() {
  const database = await requireDb();
  const rows = await database.select({ item: orderItems, order: orders, paidAt: paymentTransactions.verifiedAt, store: sellerStores.displayName })
    .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(paymentTransactions, eq(paymentTransactions.orderId, orders.id))
    .leftJoin(sellerStores, eq(sellerStores.userId, orderItems.sellerUserId))
    .where(and(eq(paymentTransactions.status, "succeeded"), inArray(orderItems.fulfillmentStatus, ["unfulfilled", "processing", "shipped"])))
    .orderBy(asc(paymentTransactions.verifiedAt)).limit(500);
  const shipped = rows.length ? await database.select({ orderItemId: fulfillmentEvents.orderItemId, at: fulfillmentEvents.createdAt }).from(fulfillmentEvents)
    .where(and(eq(fulfillmentEvents.status, "shipped"), inArray(fulfillmentEvents.orderItemId, rows.map(row => row.item.id)))) : [];
  const now = new Date();
  const dispatchDays = days("DISPATCH_TARGET_DAYS", 3);
  const deliveryDays = days("DELIVERY_TARGET_DAYS", 7);
  return {
    dispatchDays, deliveryDays,
    lines: rows.flatMap(row => {
      const shippedAt = shipped.find(event => event.orderItemId === row.item.id)?.at ?? (row.item.fulfillmentStatus === "shipped" ? row.item.updatedAt : null);
      const reason = overdueReason({ status: row.item.fulfillmentStatus, paidAt: row.paidAt ?? row.order.createdAt, shippedAt, now, dispatchDays, deliveryDays });
      return reason ? [{
        orderReference: row.order.reference, item: `${row.item.nameSnapshot} × ${row.item.quantity}`, store: row.store ?? "Seller",
        status: row.item.fulfillmentStatus, reason, customer: `${row.order.firstName} ${row.order.lastName}`, phone: row.order.phone,
      }] : [];
    }),
  };
}

const zoneInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(2).max(80),
  states: z.array(stateInput).min(1),
  standardNaira: z.number().min(0).max(1_000_000),
  expressNaira: z.number().min(0).max(1_000_000).nullable(),
  standardEstimate: z.string().trim().min(2).max(40),
  expressEstimate: z.string().trim().max(40).nullable(),
  isActive: z.boolean(),
});

export const deliveryProcedures = {
  shippingQuote: publicProcedure.input(z.object({
    state: stateInput, deliveryMethod: z.enum(["standard", "express"]), productIds: z.array(z.string().min(1).max(64)).max(30),
  })).query(({ input }) => shippingQuoteFor(input)),
};

export const customerDeliveryProcedures = {
  track: protectedProcedure.input(z.object({ reference: z.string().trim().min(4).max(64) })).query(async ({ ctx, input }) => {
    const tracking = await getOrderTracking(ctx.user.id, input.reference);
    if (!tracking) throw new TRPCError({ code: "NOT_FOUND", message: "Order not found." });
    return tracking;
  }),
};

export const adminDeliveryProcedures = {
  zones: adminProcedure.query(async () => (await requireDb()).select().from(shippingZones).orderBy(desc(shippingZones.isActive), asc(shippingZones.name))),
  saveZone: adminProcedure.input(zoneInput).mutation(async ({ ctx, input }) => {
    const database = await requireDb();
    const all = await database.select().from(shippingZones).where(eq(shippingZones.isActive, true));
    const clash = input.isActive && all.find(zone => zone.id !== input.id && zone.states.some(state => input.states.includes(state as never)));
    if (clash) throw new TRPCError({ code: "CONFLICT", message: `Some of these states are already in the "${clash.name}" zone. Each state can be in one active zone.` });
    const values = {
      name: input.name, states: input.states, standardKobo: Math.round(input.standardNaira * 100),
      expressKobo: input.expressNaira === null ? null : Math.round(input.expressNaira * 100),
      standardEstimate: input.standardEstimate, expressEstimate: input.expressNaira === null ? null : input.expressEstimate || null,
      isActive: input.isActive, updatedAt: new Date(),
    };
    const saved = input.id
      ? (await database.update(shippingZones).set(values).where(eq(shippingZones.id, input.id)).returning())[0]
      : (await database.insert(shippingZones).values(values).returning())[0];
    if (!saved) throw new TRPCError({ code: "NOT_FOUND", message: "Zone not found." });
    await database.insert(accountAuditEvents).values({ actorUserId: ctx.user.id, eventType: "shipping_zone_saved", metadata: { zoneId: saved.id, ...values } });
    return saved;
  }),
  overdue: adminProcedure.query(() => listOverdueLines()),
};
