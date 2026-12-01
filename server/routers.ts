import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { User } from "../drizzle/schema";
import { canAccessSellerFulfillment } from "./_core/authorization";
import { ENV } from "./_core/env";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router, sellerProcedure, staffProcedure } from "./_core/trpc";
import { fulfillmentStatuses } from "./commerce/fulfillment";
import * as db from "./db";
import { activeCheckoutProvider, checkProviderPayment, isProviderConfigured, PAYMENT_PROVIDER_LABELS, startHostedCheckout } from "./payments/provider";
import { productStatuses } from "../drizzle/schema";
import { adminListingReviewRouter, adminProductManagementRouter } from "./admin/products";
import { adminOperationsRouter } from "./admin/operations";
import { adminSubmissionsRouter, publicSubmissionsRouter } from "./publicSubmissions";
import { adminPoliciesRouter, artisanRouter, publicPoliciesRouter, staffArtisanProcedures } from "./artisanRouter";
import { sendEmail } from "./_core/email";
import { adminFinanceRouter, sellerFinanceProcedures } from "./finance";

const reviewInput = z.object({
  applicationId: z.number().int().positive(),
  status: z.enum(["approved", "rejected", "suspended"]),
  reviewNote: z.string().trim().max(1_000).optional(),
}).refine(input => input.status === "approved" || (input.reviewNote?.length ?? 0) >= 5, {
  message: "Give a reason for this decision (at least 5 characters).",
  path: ["reviewNote"],
});
const profileInput = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(320),
  phone: z.string().trim().min(7).max(40),
  address: z.string().trim().min(5).max(300),
  city: z.string().trim().min(2).max(100),
});
const checkoutInput = profileInput.extend({
  idempotencyKey: z.uuid(),
  deliveryMethod: z.enum(["standard", "express"]),
  items: z.array(z.object({
    productId: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(20),
    size: z.string().trim().min(1).max(40),
  })).min(1).max(30),
});
const sellerProductFields = {
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().min(20).max(5_000),
  category: z.string().trim().min(2).max(80),
  priceNaira: z.number().int().min(1).max(21_000_000),
  sizes: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  inventoryCount: z.number().int().min(0).max(1_000_000),
};
const publicAccount = (user: Pick<User, "id" | "name" | "email" | "role" | "createdAt" | "lastSignedIn">) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  createdAt: user.createdAt,
  lastSignedIn: user.lastSignedIn,
});

async function rereadCustomerPaymentStatus(customerUserId: number, reference: string): Promise<"paid" | "failed" | "pending"> {
  const current = await db.getPaymentForCustomer(customerUserId, reference);
  if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Order payment was not found." });
  if (current.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(current.order.status)) return "paid";
  if (current.payment.status === "failed" || current.order.status === "payment_failed") return "failed";
  return "pending";
}

async function assertSellerFulfillmentAccess(user: User) {
  if (user.role === "seller") return;
  const application = await db.getSellerApplicationByUserId(user.id);
  if (!canAccessSellerFulfillment(user.role, application?.status ?? null)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Active seller access is required to manage order fulfillment." });
  }
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(async opts => {
      const user = opts.ctx.user;
      if (!user) return null;
      // Admins can also run a store; the site uses this to offer the Admin / Seller switch.
      const hasStore = user.role === "seller" || (user.role === "admin" && await db.hasActiveSellerStore(user.id));
      return { ...publicAccount(user), hasStore };
    }),
  }),

  notifications: router({
    mine: protectedProcedure.query(({ ctx }) => db.listUserNotifications(ctx.user.id)),
    markRead: protectedProcedure.input(z.object({ notificationId: z.number().int().positive() }))
      .mutation(({ ctx, input }) => db.markUserNotificationRead(ctx.user.id, input.notificationId)),
    markAllRead: protectedProcedure.mutation(({ ctx }) => db.markAllUserNotificationsRead(ctx.user.id)),
  }),

  catalog: router({
    list: publicProcedure.query(() => db.listPublicSellerProducts()),
    store: publicProcedure.input(z.object({ storeId: z.number().int().positive() })).query(async ({ input }) => {
      const store = await db.getPublicStore(input.storeId);
      if (!store) throw new TRPCError({ code: "NOT_FOUND", message: "This store is not available." });
      return store;
    }),
  }),

  submissions: publicSubmissionsRouter,

  account: router({
    me: protectedProcedure.query(async ({ ctx }) => {
      const [sellerApplication, profile] = await Promise.all([
        db.getSellerApplicationByUserId(ctx.user.id),
        db.getCustomerProfile(ctx.user.id),
      ]);
      return { user: publicAccount(ctx.user), sellerApplication: sellerApplication ?? null, profile: profile ?? null };
    }),
    saveCustomerProfile: protectedProcedure.input(profileInput).mutation(({ ctx, input }) =>
      db.saveCustomerProfile(ctx.user.id, input),
    ),
    becomeSeller: protectedProcedure.mutation(async ({ ctx }) => {
      try {
        return await db.activateSellerAccount(ctx.user.id);
      } catch (error) {
        if (error instanceof db.CommerceValidationError) {
          throw new TRPCError({ code: "FORBIDDEN", message: error.message });
        }
        throw error;
      }
    }),
    submitSellerApplication: protectedProcedure.input(z.unknown()).mutation(() => {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Seller application forms have been retired. Use the one-click Become a seller action; no application details are required.",
      });
    }),
  }),

  orders: router({
    mine: protectedProcedure.query(({ ctx }) => db.listCustomerOrders(ctx.user.id)),
    createCheckout: protectedProcedure.input(checkoutInput).mutation(async ({ ctx, input }) => {
      const provider = activeCheckoutProvider();
      if (!isProviderConfigured(provider)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${PAYMENT_PROVIDER_LABELS[provider]} hosted checkout is not configured yet.` });
      }
      let created: Awaited<ReturnType<typeof db.createPendingOrder>>;
      try {
        created = await db.createPendingOrder(ctx.user.id, input, provider);
      } catch (error) {
        if (error instanceof db.CommerceValidationError) {
          const inactive = error.message.includes("no longer active");
          throw new TRPCError({ code: inactive ? "CONFLICT" : "BAD_REQUEST", message: inactive
            ? "The previous checkout attempt has finished. Review availability and start a fresh checkout."
            : error.message });
        }
        throw error;
      }
      if (created.authorizationUrl) {
        return { orderReference: created.order.reference, reference: created.paymentReference, authorizationUrl: created.authorizationUrl };
      }

      // A retried checkout keeps the provider it was created with, even if the active one changed.
      if (!isProviderConfigured(created.provider)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${PAYMENT_PROVIDER_LABELS[created.provider]} hosted checkout is not configured yet.` });
      }
      try {
        const started = await startHostedCheckout(created.provider, {
          reference: created.paymentReference,
          orderReference: created.order.reference,
          email: created.order.email,
          amountKobo: created.order.totalKobo,
          deliveryMethod: created.order.deliveryMethod,
        });
        const saved = await db.saveHostedCheckout({
          reference: created.paymentReference,
          checkoutUrl: started.authorizationUrl,
          stripeSessionId: started.stripeSessionId,
        });
        if (!saved) throw new Error("Checkout is no longer pending.");
        return { orderReference: created.order.reference, reference: created.paymentReference, authorizationUrl: started.authorizationUrl };
      } catch (error) {
        // A timeout may leave a provider transaction behind. Keep stock reserved
        // and require verification/reconciliation; never create a second order.
        console.warn(`[${PAYMENT_PROVIDER_LABELS[created.provider]}] Could not confirm hosted checkout:`, error instanceof Error ? error.message : "unknown error");
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Checkout could not be confirmed yet. Your order remains pending; retry the same checkout or contact support before submitting another order." });
      }
    }),
    verifyMyPayment: protectedProcedure.input(z.object({ reference: z.string().min(8).max(64) })).mutation(async ({ ctx, input }) => {
      const record = await db.getPaymentForCustomer(ctx.user.id, input.reference);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "Order payment was not found." });
      if (record.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(record.order.status)) {
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (record.payment.status === "succeeded") throw new TRPCError({ code: "CONFLICT", message: "Payment status needs manual review." });
      if (record.payment.status !== "pending") return { status: "failed" as const, orderReference: record.order.reference };

      const { provider, stripeSessionId } = db.paymentProviderOf(record);
      let check;
      try {
        check = await checkProviderPayment({ reference: record.payment.reference, provider, stripeSessionId });
      } catch {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Payment status is not available yet. Please try again shortly." });
      }
      const outcome = check.outcome;
      if (outcome === "mismatch") {
        throw new TRPCError({ code: "BAD_GATEWAY", message: `${PAYMENT_PROVIDER_LABELS[provider]} returned a transaction that does not match this order.` });
      }
      if (check.outcome === "success") {
        const result = await db.markPaymentSucceeded({
          reference: record.payment.reference,
          amountKobo: check.amountKobo,
          currency: check.currency,
          providerTransactionId: check.providerTransactionId,
        });
        if (!result.success) {
          const currentStatus = await rereadCustomerPaymentStatus(ctx.user.id, record.payment.reference);
          if (currentStatus !== "pending") return { status: currentStatus, orderReference: record.order.reference };
          throw new TRPCError({ code: "CONFLICT", message: "Payment needs manual review before this order can be confirmed." });
        }
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (outcome === "failed") {
        const failed = await db.markPaymentFailed(record.payment.reference);
        if (!failed) {
          const currentStatus = await rereadCustomerPaymentStatus(ctx.user.id, record.payment.reference);
          if (currentStatus !== "pending") return { status: currentStatus, orderReference: record.order.reference };
          throw new TRPCError({ code: "CONFLICT", message: "Payment changed while status was being confirmed. Refresh your order history." });
        }
        return { status: "failed" as const, orderReference: record.order.reference };
      }
      return { status: "pending" as const, orderReference: record.order.reference };
    }),
  }),

  seller: router({
    openAdminStore: adminProcedure.mutation(async ({ ctx }) => {
      try {
        const { store } = await db.openAdministratorStore(ctx.user.id);
        return { storeId: store.id };
      } catch (error) {
        if (error instanceof db.CommerceValidationError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        throw error;
      }
    }),
    dashboard: sellerProcedure.query(async ({ ctx }) => {
      const application = await db.getSellerApplicationByUserId(ctx.user.id);
      const [store, products, orders, settings] = await Promise.all([
        db.getSellerStoreByUserId(ctx.user.id),
        db.listSellerProducts(ctx.user.id),
        db.listOrdersForSeller(ctx.user.id),
        db.getSellerDashboardSettings(ctx.user.id),
      ]);
      return { user: publicAccount(ctx.user), application, store, products, orders, settings };
    }),
    updateDashboardSettings: sellerProcedure.input(z.object({
      dashboardName: z.string().trim().max(60).nullable(),
      accentColor: z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, "Choose a valid colour."),
      theme: z.enum(["light", "dark"]),
    })).mutation(({ ctx, input }) => db.saveSellerDashboardSettings(ctx.user.id, { ...input, dashboardName: input.dashboardName || null })),
    updateStoreProfile: sellerProcedure.input(z.object({
      displayName: z.string().trim().min(2).max(160),
      city: z.string().trim().min(2).max(100),
      description: z.string().trim().max(1_000).optional(),
    })).mutation(async ({ ctx, input }) => {
      try {
        return await db.updateSellerStoreProfile(ctx.user.id, input);
      } catch (error) {
        if (error instanceof db.CommerceValidationError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
        throw error;
      }
    }),
    products: sellerProcedure.query(({ ctx }) => db.listSellerProducts(ctx.user.id)),
    createProduct: sellerProcedure.input(z.object(sellerProductFields)).mutation(({ ctx, input }) => {
      const { priceNaira, ...product } = input;
      return db.createSellerProduct(ctx.user.id, { ...product, priceKobo: priceNaira * 100 });
    }),
    updateProduct: sellerProcedure.input(z.object({
      productId: z.string().min(1).max(64),
      changes: z.object({
        ...sellerProductFields,
        status: z.enum(["draft", "published", "archived"]),
      }).partial().refine(changes => Object.keys(changes).length > 0, "At least one change is required."),
    })).mutation(async ({ ctx, input }) => {
      const { priceNaira, ...rest } = input.changes;
      try {
        const product = await db.updateSellerProduct({
          sellerUserId: ctx.user.id,
          productId: input.productId,
          changes: { ...rest, ...(priceNaira === undefined ? {} : { priceKobo: priceNaira * 100 }) },
        });
        if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found." });
        return product;
      } catch (error) {
        if (error instanceof db.CommerceValidationError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        throw error;
      }
    }),
    setPrimaryImage: sellerProcedure.input(z.object({
      productId: z.string().min(1).max(64),
      imageId: z.number().int().positive(),
    })).mutation(async ({ ctx, input }) => {
      const image = await db.setSellerProductPrimaryImage({ sellerUserId: ctx.user.id, ...input });
      if (!image) throw new TRPCError({ code: "NOT_FOUND", message: "Product image not found for this listing." });
      return image;
    }),
    orders: sellerProcedure.query(({ ctx }) => db.listOrdersForSeller(ctx.user.id)),
    ...sellerFinanceProcedures,
    fulfillmentOrders: protectedProcedure.query(async ({ ctx }) => {
      await assertSellerFulfillmentAccess(ctx.user);
      return db.listOrdersForSeller(ctx.user.id);
    }),
    updateOrderItemFulfillment: protectedProcedure.input(z.object({
      orderItemId: z.number().int().positive(),
      status: z.enum(fulfillmentStatuses),
      carrier: z.string().trim().min(1).max(100).nullable().optional(),
      trackingNumber: z.string().trim().min(1).max(120).nullable().optional(),
    })).mutation(async ({ ctx, input }) => {
      await assertSellerFulfillmentAccess(ctx.user);
      const result = await db.updateSellerOrderItemFulfillment({
        sellerUserId: ctx.user.id,
        ...input,
      });
      if (!result.success) {
        const message = result.reason === "not_found"
          ? "Order item not found."
          : result.reason === "invalid_transition"
            ? "That fulfillment status change is not allowed."
            : "Only paid orders can be fulfilled.";
        throw new TRPCError({
          code: result.reason === "not_found" ? "NOT_FOUND" : "CONFLICT",
          message,
        });
      }
      return result;
    }),
  }),

  staff: router({
    activeSellers: staffProcedure.query(() => db.listActiveSellersForStaff()),
    createProductForSeller: staffProcedure.input(z.object({
      sellerUserId: z.number().int().positive(),
      product: z.object(sellerProductFields),
    })).mutation(async ({ ctx, input }) => {
      const { priceNaira, ...product } = input.product;
      try {
        return await db.createProductForStaff({
          actorUserId: ctx.user.id,
          sellerUserId: input.sellerUserId,
          product: { ...product, priceKobo: priceNaira * 100 },
        });
      } catch (error) {
        if (error instanceof db.CommerceValidationError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        throw error;
      }
    }),
    sellerApplications: staffProcedure.input(z.object({ status: z.enum(["pending", "approved", "rejected", "suspended"]).optional() }).optional()).query(async ({ input }) =>
      db.listSellerApplications(input?.status),
    ),
    reviewSellerApplication: staffProcedure.input(reviewInput).mutation(async ({ ctx, input }) => {
      const decision = await db.transitionSellerApplication({ ...input, reviewerUserId: ctx.user.id });
      if (!decision.success) {
        const message = {
          not_found: "Seller application not found.",
          invalid_transition: "That seller application status change is not allowed.",
          account_missing: "Applicant account not found.",
          privileged_account: "Privileged accounts cannot be reviewed as sellers.",
          concurrent_change: "This seller application changed before the review could be saved. Refresh and try again.",
          incomplete_application: "This application can't be approved yet: it must be submitted with the seller agreement accepted, and not waiting on more information from the applicant.",
        }[decision.reason];
        throw new TRPCError({ code: decision.reason === "not_found" ? "NOT_FOUND" : "CONFLICT", message });
      }
      const outcome = { approved: "approved", rejected: "not approved", suspended: "paused" }[input.status];
      void sendEmail({
        to: decision.application.email,
        subject: `Your NaijaKoblas seller application was ${outcome}`,
        text: `Hello ${decision.application.legalName},\n\nYour NaijaKoblas seller application was ${outcome}.${input.reviewNote ? `\n\nNote from our team: ${input.reviewNote}` : ""}\n\n${input.status === "approved" ? "Your seller workspace is ready: sign in and open Seller workspace to add products." : "Contact hello@naijakoblas.com if you have questions."}\n\nNaijaKoblas`,
      });
      return decision.application;
    }),
    ...staffArtisanProcedures,
  }),
  artisan: artisanRouter,
  policies: publicPoliciesRouter,

  admin: router({
    productManagement: adminProductManagementRouter,
    listingReviews: adminListingReviewRouter,
    operations: adminOperationsRouter,
    submissions: adminSubmissionsRouter,
    policies: adminPoliciesRouter,
    finance: adminFinanceRouter,
    users: adminProcedure.query(() => db.listUsersForAdmin()),
    products: adminProcedure.input(z.object({
      afterId: z.string().min(1).max(64).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      search: z.string().trim().max(120).optional(),
      status: z.enum(productStatuses).optional(),
    }).optional()).query(({ input }) => db.listProductsForAdmin(input ?? {})),
    audit: adminProcedure.input(z.object({
      afterId: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(100).optional(),
      eventType: z.string().trim().min(1).max(96).optional(),
    }).optional()).query(({ input }) => db.listAuditEventsForAdmin(input ?? {})),
    pendingPayments: adminProcedure.input(z.object({
      afterId: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }).optional()).query(({ input }) => db.listPendingPaymentsForAdmin(input ?? {})),
    reconcilePayment: adminProcedure.input(z.object({ reference: z.string().min(8).max(64) })).mutation(async ({ ctx, input }) => {
      const record = await db.getPaymentByReference(input.reference);
      if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "Payment reference was not found." });
      if (record.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(record.order.status)) {
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (record.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
      if (record.payment.status !== "pending" || record.order.status !== "pending_payment") {
        throw new TRPCError({ code: "CONFLICT", message: "This payment is no longer pending and needs manual review." });
      }

      const { provider, stripeSessionId } = db.paymentProviderOf(record);
      const label = PAYMENT_PROVIDER_LABELS[provider];
      let check;
      try {
        check = await checkProviderPayment({ reference: record.payment.reference, provider, stripeSessionId });
      } catch {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${label} status could not be retrieved. No payment or inventory state was changed.` });
      }
      const outcome = check.outcome;
      if (outcome === "mismatch") {
        throw new TRPCError({ code: "CONFLICT", message: `${label} reference, amount or NGN currency does not match. No state was changed; escalate this payment for review.` });
      }
      if (check.outcome === "success") {
        const result = await db.markPaymentSucceeded({
          reference: record.payment.reference,
          amountKobo: check.amountKobo,
          currency: check.currency,
          providerTransactionId: check.providerTransactionId,
          actorUserId: ctx.user.id,
        });
        if (!result.success) {
          const current = await db.getPaymentByReference(record.payment.reference);
          if (current?.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(current.order.status)) {
            return { status: "paid" as const, orderReference: record.order.reference };
          }
          if (current?.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
          throw new TRPCError({ code: "CONFLICT", message: "Payment could not be reconciled automatically; review the audit trail." });
        }
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (outcome === "failed") {
        const released = await db.markPaymentFailed(record.payment.reference, ctx.user.id);
        if (!released) {
          const current = await db.getPaymentByReference(record.payment.reference);
          if (current?.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(current.order.status)) {
            return { status: "paid" as const, orderReference: record.order.reference };
          }
          if (current?.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
          throw new TRPCError({ code: "CONFLICT", message: "Payment changed while reconciliation was running. Refresh and inspect the order." });
        }
        return { status: "failed" as const, orderReference: record.order.reference };
      }
      return { status: "pending" as const, orderReference: record.order.reference };
    }),
    setStaffAccess: adminProcedure.input(z.object({ userId: z.number().int().positive(), grant: z.boolean() })).mutation(async ({ ctx, input }) => {
      const result = await db.changeStaffAccess({ actorUserId: ctx.user.id, targetUserId: input.userId, grant: input.grant });
      if (!result.success) {
        const message = {
          not_found: "Account not found.",
          self_change: "Administrators cannot change their own access.",
          admin_protected: "Administrator access cannot be changed here.",
          invalid_role_transition: "Only customer accounts can be granted staff access, and only staff accounts can have it revoked.",
          concurrent_change: "This account changed before the role update could be saved. Refresh and try again.",
        }[result.reason];
        throw new TRPCError({ code: result.reason === "not_found" ? "NOT_FOUND" : "CONFLICT", message });
      }
      return publicAccount(result.user);
    }),
  }),
});

export type AppRouter = typeof appRouter;
