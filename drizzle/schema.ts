import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

export const accountRoles = ["customer", "seller", "staff", "admin"] as const;
export const sellerApplicationStatuses = ["pending", "approved", "rejected", "suspended"] as const;
export const productStatuses = ["draft", "published", "archived"] as const;
export const orderStatuses = ["pending_payment", "paid", "partially_fulfilled", "payment_failed", "cancelled", "fulfilled"] as const;
export const orderItemStatuses = ["unfulfilled", "processing", "shipped", "fulfilled"] as const;
export const paymentStatuses = ["pending", "succeeded", "failed"] as const;
export const deliveryMethods = ["standard", "express"] as const;
export const sellerProductImageFormats = ["jpg", "png", "webp", "external"] as const;

export const accountRoleEnum = pgEnum("account_role", accountRoles);
export const sellerApplicationStatusEnum = pgEnum("seller_application_status", sellerApplicationStatuses);
export const productStatusEnum = pgEnum("product_status", productStatuses);
export const orderStatusEnum = pgEnum("order_status", orderStatuses);
export const orderItemStatusEnum = pgEnum("order_item_status", orderItemStatuses);
export const paymentStatusEnum = pgEnum("payment_status", paymentStatuses);
export const deliveryMethodEnum = pgEnum("delivery_method", deliveryMethods);
export const paymentProviderEnum = pgEnum("payment_provider", ["paystack"]);
export const contactMessageStatuses = ["new", "in_progress", "resolved"] as const;
export const contactMessageStatusEnum = pgEnum("contact_message_status", contactMessageStatuses);

const createdAt = () => timestamp("createdAt", { withTimezone: true, mode: "date" }).defaultNow().notNull();
const updatedAt = () => timestamp("updatedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull();

/** One Clerk identity per person. Privileged roles are assigned only by trusted server operations. */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: varchar("openId", { length: 255 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: accountRoleEnum("role").default("customer").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
});

/** Server-only marker prevents a later login from silently re-promoting an owner account. */
export const adminBootstrap = pgTable("adminBootstrap", {
  key: varchar("key", { length: 64 }).primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
});

/** A customer may submit one seller application, reviewed by staff or an administrator. */
export const sellerApplications = pgTable("sellerApplications", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  legalName: varchar("legalName", { length: 160 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  businessName: varchar("businessName", { length: 160 }).notNull(),
  craftSummary: text("craftSummary").notNull(),
  phone: varchar("phone", { length: 40 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  status: sellerApplicationStatusEnum("status").default("pending").notNull(),
  reviewNote: text("reviewNote"),
  reviewedByUserId: integer("reviewedByUserId").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewedAt", { withTimezone: true, mode: "date" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  userUnique: uniqueIndex("sellerApplications_userId_unique").on(table.userId),
  statusUpdatedIdx: index("sellerApplications_status_updatedAt_idx").on(table.status, table.updatedAt),
  reviewerIdx: index("sellerApplications_reviewer_idx").on(table.reviewedByUserId),
}));

/** Append-only audit trail for privileged account and seller-review actions. */
export const accountAuditEvents = pgTable("accountAuditEvents", {
  id: serial("id").primaryKey(),
  actorUserId: integer("actorUserId").references(() => users.id, { onDelete: "set null" }),
  targetUserId: integer("targetUserId").references(() => users.id, { onDelete: "set null" }),
  eventType: varchar("eventType", { length: 96 }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown> | null>(),
  createdAt: createdAt(),
}, table => ({
  targetCreatedIdx: index("accountAuditEvents_target_createdAt_idx").on(table.targetUserId, table.createdAt),
  actorCreatedIdx: index("accountAuditEvents_actor_createdAt_idx").on(table.actorUserId, table.createdAt),
}));

/** Marketplace notifications are private to one recipient and deduplicated by business event. */
export const userNotifications = pgTable("userNotifications", {
  id: serial("id").primaryKey(),
  recipientUserId: integer("recipientUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  eventKey: varchar("eventKey", { length: 200 }).notNull(),
  category: varchar("category", { length: 48 }).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  message: text("message").notNull(),
  href: varchar("href", { length: 512 }).notNull(),
  readAt: timestamp("readAt", { withTimezone: true, mode: "date" }),
  createdAt: createdAt(),
}, table => ({
  recipientEventUnique: uniqueIndex("userNotifications_recipient_event_unique").on(table.recipientUserId, table.eventKey),
  recipientCreatedIdx: index("userNotifications_recipient_createdAt_idx").on(table.recipientUserId, table.createdAt),
  recipientUnreadIdx: index("userNotifications_recipient_unread_idx").on(table.recipientUserId, table.createdAt)
    .where(sql`${table.readAt} IS NULL`),
}));

/** Customer-owned contact and shipping profile. Checkout snapshots these fields onto each order. */
export const customerProfiles = pgTable("customerProfiles", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  firstName: varchar("firstName", { length: 100 }).notNull(),
  lastName: varchar("lastName", { length: 100 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 40 }).notNull(),
  address: varchar("address", { length: 300 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({ userUnique: uniqueIndex("customerProfiles_userId_unique").on(table.userId) }));

/** Approved sellers get a separate workspace bound to their authenticated account ID. */
export const sellerStores = pgTable("sellerStores", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: varchar("displayName", { length: 160 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  description: text("description"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({ userUnique: uniqueIndex("sellerStores_userId_unique").on(table.userId) }));

/** Every seller-created listing is owned by one seller account. Draft is the safe default. */
export const sellerProducts = pgTable("sellerProducts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  sellerUserId: integer("sellerUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  name: varchar("name", { length: 180 }).notNull(),
  description: text("description").notNull(),
  category: varchar("category", { length: 80 }).notNull(),
  priceKobo: integer("priceKobo").notNull(),
  imageUrl: text("imageUrl"),
  sizes: jsonb("sizes").$type<string[]>().notNull(),
  inventoryCount: integer("inventoryCount").default(0).notNull(),
  status: productStatusEnum("status").default("draft").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  sellerCreatedIdx: index("sellerProducts_seller_createdAt_idx").on(table.sellerUserId, table.createdAt),
  publicCatalogIdx: index("sellerProducts_status_category_idx").on(table.status, table.category),
  positivePrice: check("sellerProducts_positive_price", sql`${table.priceKobo} > 0`),
  nonnegativeInventory: check("sellerProducts_nonnegative_inventory", sql`${table.inventoryCount} >= 0`),
}));

/** Product photographs live in durable external object storage; ownership remains on the listing. */
export const sellerProductImages = pgTable("sellerProductImages", {
  id: serial("id").primaryKey(),
  productId: varchar("productId", { length: 64 }).notNull().references(() => sellerProducts.id, { onDelete: "cascade" }),
  createdByUserId: integer("createdByUserId").references(() => users.id, { onDelete: "set null" }),
  url: text("url").notNull(),
  publicId: varchar("publicId", { length: 255 }).unique(),
  assetId: varchar("assetId", { length: 64 }),
  width: integer("width"),
  height: integer("height"),
  format: varchar("format", { length: 16 }).notNull(),
  caption: varchar("caption", { length: 240 }),
  displayOrder: integer("displayOrder").default(0).notNull(),
  isPrimary: boolean("isPrimary").default(false).notNull(),
  createdAt: createdAt(),
}, table => ({
  productOrderIdx: index("sellerProductImages_product_order_idx").on(table.productId, table.displayOrder),
  productPrimaryUnique: uniqueIndex("sellerProductImages_product_primary_unique").on(table.productId)
    .where(sql`${table.isPrimary} = true`),
  nonnegativeOrder: check("sellerProductImages_nonnegative_order", sql`${table.displayOrder} >= 0`),
  supportedFormat: check("sellerProductImages_supported_format", sql`${table.format} IN ('jpg', 'png', 'webp', 'external')`),
  positiveDimensions: check("sellerProductImages_positive_dimensions", sql`(${table.width} IS NULL OR ${table.width} > 0) AND (${table.height} IS NULL OR ${table.height} > 0)`),
}));

/** Order records are private to the authenticated customer; amounts are stored in kobo. */
export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  reference: varchar("reference", { length: 64 }).notNull().unique(),
  customerUserId: integer("customerUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }).notNull(),
  idempotencyFingerprint: varchar("idempotencyFingerprint", { length: 64 }).notNull(),
  status: orderStatusEnum("status").default("pending_payment").notNull(),
  currency: varchar("currency", { length: 3 }).default("NGN").notNull(),
  firstName: varchar("firstName", { length: 100 }).notNull(),
  lastName: varchar("lastName", { length: 100 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 40 }).notNull(),
  address: varchar("address", { length: 300 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  deliveryMethod: deliveryMethodEnum("deliveryMethod").notNull(),
  subtotalKobo: integer("subtotalKobo").notNull(),
  shippingKobo: integer("shippingKobo").notNull(),
  totalKobo: integer("totalKobo").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  customerIdempotencyUnique: uniqueIndex("orders_customer_idempotency_unique").on(table.customerUserId, table.idempotencyKey),
  customerCreatedIdx: index("orders_customer_createdAt_idx").on(table.customerUserId, table.createdAt),
  statusCreatedIdx: index("orders_status_createdAt_idx").on(table.status, table.createdAt),
  totalsConsistent: check("orders_totals_consistent", sql`${table.subtotalKobo} >= 0 AND ${table.shippingKobo} >= 0 AND ${table.totalKobo} = ${table.subtotalKobo} + ${table.shippingKobo}`),
  ngnCurrency: check("orders_ngn_currency", sql`${table.currency} = 'NGN'`),
}));

/** Item and seller snapshots preserve what was purchased even if a listing later changes. */
export const orderItems = pgTable("orderItems", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId").notNull().references(() => orders.id, { onDelete: "cascade" }),
  productId: varchar("productId", { length: 64 }).notNull().references(() => sellerProducts.id, { onDelete: "restrict" }),
  sellerUserId: integer("sellerUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  nameSnapshot: varchar("nameSnapshot", { length: 180 }).notNull(),
  makerSnapshot: varchar("makerSnapshot", { length: 160 }).notNull(),
  unitPriceKobo: integer("unitPriceKobo").notNull(),
  quantity: integer("quantity").notNull(),
  size: varchar("size", { length: 40 }).notNull(),
  lineTotalKobo: integer("lineTotalKobo").notNull(),
  fulfillmentStatus: orderItemStatusEnum("fulfillmentStatus").default("unfulfilled").notNull(),
  carrier: varchar("carrier", { length: 100 }),
  trackingNumber: varchar("trackingNumber", { length: 120 }),
  fulfilledAt: timestamp("fulfilledAt", { withTimezone: true, mode: "date" }),
  updatedAt: updatedAt(),
}, table => ({
  orderIdx: index("orderItems_order_idx").on(table.orderId),
  sellerOrderIdx: index("orderItems_seller_order_idx").on(table.sellerUserId, table.orderId),
  lineTotalConsistent: check("orderItems_total_consistent", sql`${table.unitPriceKobo} > 0 AND ${table.quantity} > 0 AND ${table.lineTotalKobo} = ${table.unitPriceKobo} * ${table.quantity}`),
}));

/** Paystack transaction references and hosted URLs are server-owned; no card data is stored. */
export const paymentTransactions = pgTable("paymentTransactions", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId").notNull().references(() => orders.id, { onDelete: "restrict" }),
  provider: paymentProviderEnum("provider").default("paystack").notNull(),
  reference: varchar("reference", { length: 64 }).notNull().unique(),
  status: paymentStatusEnum("status").default("pending").notNull(),
  amountKobo: integer("amountKobo").notNull(),
  currency: varchar("currency", { length: 3 }).default("NGN").notNull(),
  checkoutUrl: text("checkoutUrl"),
  providerTransactionId: varchar("providerTransactionId", { length: 64 }),
  verifiedAt: timestamp("verifiedAt", { withTimezone: true, mode: "date" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  orderUnique: uniqueIndex("paymentTransactions_order_unique").on(table.orderId),
  statusCreatedIdx: index("paymentTransactions_status_createdAt_idx").on(table.status, table.createdAt),
  statusIdIdx: index("paymentTransactions_status_id_idx").on(table.status, table.id),
  providerTransactionIdUnique: uniqueIndex("paymentTransactions_providerTransactionId_unique")
    .on(table.providerTransactionId).where(sql`${table.providerTransactionId} IS NOT NULL`),
  positiveAmount: check("paymentTransactions_positive_amount", sql`${table.amountKobo} > 0`),
  ngnCurrency: check("paymentTransactions_ngn_currency", sql`${table.currency} = 'NGN'`),
}));

/**
 * Stripe Checkout state for a payment. Kept in its own table so the baseline
 * paymentTransactions table (and its fingerprint-verified enum) stays unchanged.
 * A row here means the payment is collected by Stripe; no row means Paystack.
 */
export const stripeCheckoutSessions = pgTable("stripeCheckoutSessions", {
  paymentTransactionId: integer("paymentTransactionId").primaryKey(),
  sessionId: varchar("sessionId", { length: 255 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  paymentFk: foreignKey({
    name: "stripeCheckoutSessions_payment_fk",
    columns: [table.paymentTransactionId],
    foreignColumns: [paymentTransactions.id],
  }).onDelete("restrict"),
  sessionIdUnique: uniqueIndex("stripeCheckoutSessions_sessionId_unique")
    .on(table.sessionId).where(sql`${table.sessionId} IS NOT NULL`),
}));

/** Public support messages are durable inbox records; no email delivery is implied. */
export const contactMessages = pgTable("contactMessages", {
  id: serial("id").primaryKey(),
  firstName: varchar("firstName", { length: 100 }).notNull(),
  lastName: varchar("lastName", { length: 100 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  subject: varchar("subject", { length: 180 }).notNull(),
  message: text("message").notNull(),
  status: contactMessageStatusEnum("status").default("new").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  statusCreatedIdx: index("contactMessages_status_createdAt_idx").on(table.status, table.createdAt),
  emailCreatedIdx: index("contactMessages_email_createdAt_idx").on(table.email, table.createdAt),
}));

/** Newsletter/waitlist subscriptions are stored for review; campaigns and delivery are not implemented. */
export const newsletterSubscriptions = pgTable("newsletterSubscriptions", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  source: varchar("source", { length: 32 }).default("newsletter").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  emailUnique: uniqueIndex("newsletterSubscriptions_email_unique").on(table.email),
  createdAtIdx: index("newsletterSubscriptions_createdAt_idx").on(table.createdAt),
}));

export const listingReviewStatuses = ["pending", "approved", "rejected"] as const;
export const listingReviewStatusEnum = pgEnum("listing_review_status", listingReviewStatuses);

/** Marketplace approval for a listing. Only `approved` listings are publicly visible or purchasable. */
export const sellerProductReviews = pgTable("sellerProductReviews", {
  productId: varchar("productId", { length: 64 }).primaryKey().references(() => sellerProducts.id, { onDelete: "cascade" }),
  status: listingReviewStatusEnum("status").default("pending").notNull(),
  note: text("note"),
  reviewedByUserId: integer("reviewedByUserId").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewedAt", { withTimezone: true, mode: "date" }),
  submittedAt: timestamp("submittedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  statusSubmittedIdx: index("sellerProductReviews_status_submittedAt_idx").on(table.status, table.submittedAt),
}));

/** Seller-chosen workspace appearance. A missing row means defaults. */
export const sellerDashboardSettings = pgTable("sellerDashboardSettings", {
  userId: integer("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  dashboardName: varchar("dashboardName", { length: 60 }),
  accentColor: varchar("accentColor", { length: 7 }).default("#22a35a").notNull(),
  theme: varchar("theme", { length: 8 }).default("dark").notNull(),
  backgroundImageUrl: varchar("backgroundImageUrl", { length: 500 }),
  backgroundPublicId: varchar("backgroundPublicId", { length: 255 }),
  updatedAt: updatedAt(),
}, table => ({
  hexAccent: check("sellerDashboardSettings_hex_accent", sql`${table.accentColor} ~ '^#[0-9a-f]{6}$'`),
  knownTheme: check("sellerDashboardSettings_theme", sql`${table.theme} IN ('light', 'dark')`),
}));

export const artisanRegistrationStatuses = ["registered", "informal"] as const;
export const verificationEvidenceKinds = ["portfolio", "workshop", "identity"] as const;

/**
 * Verification details for a seller application (1:1). Name, phone, trading name, description and city
 * stay on sellerApplications. submittedAt null = draft; infoRequestedAt set = reviewer asked for more.
 */
export const artisanProfiles = pgTable("artisanProfiles", {
  applicationId: integer("applicationId").primaryKey(),
  registrationStatus: varchar("registrationStatus", { length: 16 }).notNull(),
  cacNumber: varchar("cacNumber", { length: 40 }),
  state: varchar("state", { length: 60 }).notNull(),
  workshopAddress: varchar("workshopAddress", { length: 300 }).notNull(),
  specialisation: varchar("specialisation", { length: 120 }).notNull(),
  yearsExperience: integer("yearsExperience").notNull(),
  productionMethods: text("productionMethods").notNull(),
  socialLinks: jsonb("socialLinks").$type<string[]>().default([]).notNull(),
  submittedAt: timestamp("submittedAt", { withTimezone: true, mode: "date" }),
  infoRequestNote: text("infoRequestNote"),
  infoRequestedAt: timestamp("infoRequestedAt", { withTimezone: true, mode: "date" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  applicationFk: foreignKey({
    name: "artisanProfiles_application_fk",
    columns: [table.applicationId],
    foreignColumns: [sellerApplications.id],
  }).onDelete("cascade"),
  knownRegistration: check("artisanProfiles_registration_status", sql`${table.registrationStatus} IN ('registered', 'informal')`),
  experienceRange: check("artisanProfiles_experience_range", sql`${table.yearsExperience} >= 0 AND ${table.yearsExperience} <= 80`),
}));

/** Private evidence files (Cloudinary type "private"); reviewers see short-lived signed links only. */
export const verificationEvidence = pgTable("verificationEvidence", {
  id: serial("id").primaryKey(),
  applicationId: integer("applicationId").notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  publicId: varchar("publicId", { length: 255 }).notNull(),
  format: varchar("format", { length: 8 }).notNull(),
  bytes: integer("bytes").notNull(),
  createdAt: createdAt(),
}, table => ({
  applicationFk: foreignKey({
    name: "verificationEvidence_application_fk",
    columns: [table.applicationId],
    foreignColumns: [sellerApplications.id],
  }).onDelete("cascade"),
  publicIdUnique: uniqueIndex("verificationEvidence_publicId_unique").on(table.publicId),
  applicationIdx: index("verificationEvidence_application_idx").on(table.applicationId),
  knownKind: check("verificationEvidence_kind", sql`${table.kind} IN ('portfolio', 'workshop', 'identity')`),
}));

/** Immutable policy versions; a change is a new row so earlier acceptances keep pointing at what was agreed. */
export const policyVersions = pgTable("policyVersions", {
  id: serial("id").primaryKey(),
  policyKey: varchar("policyKey", { length: 48 }).notNull(),
  version: integer("version").notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  body: text("body").notNull(),
  effectiveAt: timestamp("effectiveAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
  publishedByUserId: integer("publishedByUserId"),
  createdAt: createdAt(),
}, table => ({
  publisherFk: foreignKey({
    name: "policyVersions_publisher_fk",
    columns: [table.publishedByUserId],
    foreignColumns: [users.id],
  }).onDelete("set null"),
  keyVersionUnique: uniqueIndex("policyVersions_key_version_unique").on(table.policyKey, table.version),
}));

export const policyAcceptances = pgTable("policyAcceptances", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  policyVersionId: integer("policyVersionId").notNull(),
  acceptedAt: timestamp("acceptedAt", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  userFk: foreignKey({ name: "policyAcceptances_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade"),
  versionFk: foreignKey({ name: "policyAcceptances_version_fk", columns: [table.policyVersionId], foreignColumns: [policyVersions.id] }).onDelete("restrict"),
  userVersionUnique: uniqueIndex("policyAcceptances_user_version_unique").on(table.userId, table.policyVersionId),
}));

/** Commission rate history. The latest row applies to new orders; earlier orders keep the rate they were bought at. */
export const commissionRules = pgTable("commissionRules", {
  id: serial("id").primaryKey(),
  rateBps: integer("rateBps").notNull(),
  note: text("note"),
  createdByUserId: integer("createdByUserId"),
  effectiveFrom: timestamp("effectiveFrom", { withTimezone: true, mode: "date" }).defaultNow().notNull(),
}, table => ({
  creatorFk: foreignKey({ name: "commissionRules_creator_fk", columns: [table.createdByUserId], foreignColumns: [users.id] }).onDelete("set null"),
  rateRange: check("commissionRules_rate_range", sql`${table.rateBps} >= 0 AND ${table.rateBps} <= 5000`),
}));

/** Commission snapshot per order line, taken at checkout so later rate changes never alter it (US-PAY-04). */
export const orderItemCommissions = pgTable("orderItemCommissions", {
  orderItemId: integer("orderItemId").primaryKey(),
  commissionRuleId: integer("commissionRuleId"),
  rateBps: integer("rateBps").notNull(),
  grossKobo: integer("grossKobo").notNull(),
  commissionKobo: integer("commissionKobo").notNull(),
  sellerEarningsKobo: integer("sellerEarningsKobo").notNull(),
  createdAt: createdAt(),
}, table => ({
  itemFk: foreignKey({ name: "orderItemCommissions_item_fk", columns: [table.orderItemId], foreignColumns: [orderItems.id] }).onDelete("cascade"),
  ruleFk: foreignKey({ name: "orderItemCommissions_rule_fk", columns: [table.commissionRuleId], foreignColumns: [commissionRules.id] }).onDelete("restrict"),
  amountsConsistent: check("orderItemCommissions_amounts", sql`${table.commissionKobo} >= 0 AND ${table.sellerEarningsKobo} >= 0 AND ${table.grossKobo} = ${table.commissionKobo} + ${table.sellerEarningsKobo}`),
}));

export const settlementStatuses = ["pending_eligibility", "eligible", "on_hold", "processing", "settled", "failed", "reversed"] as const;

/** Seller earnings, one entry per paid order line. Settlement status is separate from payment and delivery status. */
export const sellerLedgerEntries = pgTable("sellerLedgerEntries", {
  id: serial("id").primaryKey(),
  sellerUserId: integer("sellerUserId").notNull(),
  orderId: integer("orderId").notNull(),
  orderItemId: integer("orderItemId").notNull(),
  entryType: varchar("entryType", { length: 16 }).notNull(),
  grossKobo: integer("grossKobo").notNull(),
  commissionKobo: integer("commissionKobo").notNull(),
  amountKobo: integer("amountKobo").notNull(),
  settlementStatus: varchar("settlementStatus", { length: 24 }).default("pending_eligibility").notNull(),
  payoutId: integer("payoutId"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  sellerFk: foreignKey({ name: "sellerLedgerEntries_seller_fk", columns: [table.sellerUserId], foreignColumns: [users.id] }).onDelete("restrict"),
  orderFk: foreignKey({ name: "sellerLedgerEntries_order_fk", columns: [table.orderId], foreignColumns: [orders.id] }).onDelete("restrict"),
  itemFk: foreignKey({ name: "sellerLedgerEntries_item_fk", columns: [table.orderItemId], foreignColumns: [orderItems.id] }).onDelete("restrict"),
  itemTypeUnique: uniqueIndex("sellerLedgerEntries_item_type_unique").on(table.orderItemId, table.entryType),
  sellerCreatedIdx: index("sellerLedgerEntries_seller_createdAt_idx").on(table.sellerUserId, table.createdAt),
  knownType: check("sellerLedgerEntries_type", sql`${table.entryType} IN ('sale')`),
  knownSettlement: check("sellerLedgerEntries_settlement", sql`${table.settlementStatus} IN ('pending_eligibility', 'eligible', 'on_hold', 'processing', 'settled', 'failed', 'reversed')`),
}));

/** A seller's settlement account, verified by the payment provider's account-name lookup (PAY-06). */
export const sellerBankAccounts = pgTable("sellerBankAccounts", {
  userId: integer("userId").primaryKey(),
  bankCode: varchar("bankCode", { length: 16 }).notNull(),
  bankName: varchar("bankName", { length: 120 }).notNull(),
  accountNumber: varchar("accountNumber", { length: 10 }).notNull(),
  accountName: varchar("accountName", { length: 160 }).notNull(),
  recipientCode: varchar("recipientCode", { length: 64 }),
  verifiedAt: timestamp("verifiedAt", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: updatedAt(),
}, table => ({
  userFk: foreignKey({ name: "sellerBankAccounts_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade"),
  nubanFormat: check("sellerBankAccounts_nuban", sql`${table.accountNumber} ~ '^[0-9]{10}$'`),
}));

/** One payout to a seller covering a set of eligible ledger entries (settled manually until automated transfers). */
export const payouts = pgTable("payouts", {
  id: serial("id").primaryKey(),
  sellerUserId: integer("sellerUserId").notNull(),
  amountKobo: integer("amountKobo").notNull(),
  transferReference: varchar("transferReference", { length: 120 }).notNull(),
  bankSnapshot: varchar("bankSnapshot", { length: 300 }).notNull(),
  createdByUserId: integer("createdByUserId"),
  createdAt: createdAt(),
}, table => ({
  sellerFk: foreignKey({ name: "payouts_seller_fk", columns: [table.sellerUserId], foreignColumns: [users.id] }).onDelete("restrict"),
  creatorFk: foreignKey({ name: "payouts_creator_fk", columns: [table.createdByUserId], foreignColumns: [users.id] }).onDelete("set null"),
  positive: check("payouts_positive_amount", sql`${table.amountKobo} > 0`),
}));

export const refundStatuses = ["pending", "processing", "succeeded", "failed"] as const;

/** Full or partial refunds against the original payment (PAY-10, US-PAY-06). */
export const refunds = pgTable("refunds", {
  id: serial("id").primaryKey(),
  orderId: integer("orderId").notNull(),
  paymentTransactionId: integer("paymentTransactionId").notNull(),
  orderItemId: integer("orderItemId"),
  amountKobo: integer("amountKobo").notNull(),
  reason: text("reason").notNull(),
  status: varchar("status", { length: 16 }).default("pending").notNull(),
  providerRefundId: varchar("providerRefundId", { length: 80 }),
  createdByUserId: integer("createdByUserId"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, table => ({
  orderFk: foreignKey({ name: "refunds_order_fk", columns: [table.orderId], foreignColumns: [orders.id] }).onDelete("restrict"),
  paymentFk: foreignKey({ name: "refunds_payment_fk", columns: [table.paymentTransactionId], foreignColumns: [paymentTransactions.id] }).onDelete("restrict"),
  itemFk: foreignKey({ name: "refunds_item_fk", columns: [table.orderItemId], foreignColumns: [orderItems.id] }).onDelete("restrict"),
  creatorFk: foreignKey({ name: "refunds_creator_fk", columns: [table.createdByUserId], foreignColumns: [users.id] }).onDelete("set null"),
  orderIdx: index("refunds_order_idx").on(table.orderId),
  positive: check("refunds_positive_amount", sql`${table.amountKobo} > 0`),
  knownStatus: check("refunds_status", sql`${table.status} IN ('pending', 'processing', 'succeeded', 'failed')`),
}));

/** Delivery zones and rates set by NaijaKoblas (LOG-02/03). Charged once per seller shipment in an order. */
export const shippingZones = pgTable("shippingZones", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  states: jsonb("states").$type<string[]>().notNull(),
  standardKobo: integer("standardKobo").notNull(),
  expressKobo: integer("expressKobo"),
  standardEstimate: varchar("standardEstimate", { length: 40 }).notNull(),
  expressEstimate: varchar("expressEstimate", { length: 40 }),
  isActive: boolean("isActive").default(true).notNull(),
  updatedAt: updatedAt(),
}, table => ({
  nonNegative: check("shippingZones_rates", sql`${table.standardKobo} >= 0 AND (${table.expressKobo} IS NULL OR ${table.expressKobo} >= 0)`),
}));

/** Every fulfilment change on an order line, for the customer's tracking timeline and overdue checks (LOG-08). */
export const fulfillmentEvents = pgTable("fulfillmentEvents", {
  id: serial("id").primaryKey(),
  orderItemId: integer("orderItemId").notNull(),
  status: varchar("status", { length: 24 }).notNull(),
  carrier: varchar("carrier", { length: 100 }),
  trackingNumber: varchar("trackingNumber", { length: 120 }),
  note: varchar("note", { length: 300 }),
  actorUserId: integer("actorUserId"),
  createdAt: createdAt(),
}, table => ({
  itemFk: foreignKey({ name: "fulfillmentEvents_item_fk", columns: [table.orderItemId], foreignColumns: [orderItems.id] }).onDelete("cascade"),
  actorFk: foreignKey({ name: "fulfillmentEvents_actor_fk", columns: [table.actorUserId], foreignColumns: [users.id] }).onDelete("set null"),
  itemCreatedIdx: index("fulfillmentEvents_item_createdAt_idx").on(table.orderItemId, table.createdAt),
}));

/**
 * Delivery details for an order. Kept out of the baseline orders table, whose columns the migration runner
 * fingerprints on every deploy.
 */
export const orderDeliveryDetails = pgTable("orderDeliveryDetails", {
  orderId: integer("orderId").primaryKey(),
  customerUserId: integer("customerUserId").notNull(),
  state: varchar("state", { length: 60 }).notNull(),
  shippingZoneId: integer("shippingZoneId"),
  estimate: varchar("estimate", { length: 60 }),
  sellerShipments: integer("sellerShipments").notNull(),
  createdAt: createdAt(),
}, table => ({
  orderFk: foreignKey({ name: "orderDeliveryDetails_order_fk", columns: [table.orderId], foreignColumns: [orders.id] }).onDelete("cascade"),
  zoneFk: foreignKey({ name: "orderDeliveryDetails_zone_fk", columns: [table.shippingZoneId], foreignColumns: [shippingZones.id] }).onDelete("set null"),
  customerIdx: index("orderDeliveryDetails_customer_idx").on(table.customerUserId),
}));

export const caseTypes = ["return", "refund", "delivery_problem", "failed_delivery", "complaint", "prohibited_item", "chargeback"] as const;
export const caseStatuses = ["open", "awaiting_artisan", "awaiting_customer", "under_review", "resolved", "closed"] as const;
export const caseOutcomes = ["refund", "partial_refund", "replacement", "repair", "return_shipment", "listing_removed", "no_action", "other"] as const;

/** Returns, complaints, delivery problems, prohibited-item reports and chargebacks (POL-07..11, LOG-11/12, PAY-12). */
export const supportCases = pgTable("supportCases", {
  id: serial("id").primaryKey(),
  type: varchar("type", { length: 24 }).notNull(),
  status: varchar("status", { length: 24 }).default("open").notNull(),
  subject: varchar("subject", { length: 180 }).notNull(),
  orderId: integer("orderId"),
  orderItemId: integer("orderItemId"),
  productId: varchar("productId", { length: 64 }),
  reporterUserId: integer("reporterUserId"),
  sellerUserId: integer("sellerUserId"),
  assignedToUserId: integer("assignedToUserId"),
  outcome: varchar("outcome", { length: 24 }),
  resolutionNote: text("resolutionNote"),
  externalReference: varchar("externalReference", { length: 120 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  resolvedAt: timestamp("resolvedAt", { withTimezone: true, mode: "date" }),
}, table => ({
  orderFk: foreignKey({ name: "supportCases_order_fk", columns: [table.orderId], foreignColumns: [orders.id] }).onDelete("restrict"),
  itemFk: foreignKey({ name: "supportCases_item_fk", columns: [table.orderItemId], foreignColumns: [orderItems.id] }).onDelete("restrict"),
  productFk: foreignKey({ name: "supportCases_product_fk", columns: [table.productId], foreignColumns: [sellerProducts.id] }).onDelete("set null"),
  reporterFk: foreignKey({ name: "supportCases_reporter_fk", columns: [table.reporterUserId], foreignColumns: [users.id] }).onDelete("set null"),
  sellerFk: foreignKey({ name: "supportCases_seller_fk", columns: [table.sellerUserId], foreignColumns: [users.id] }).onDelete("set null"),
  assigneeFk: foreignKey({ name: "supportCases_assignee_fk", columns: [table.assignedToUserId], foreignColumns: [users.id] }).onDelete("set null"),
  statusIdx: index("supportCases_status_updatedAt_idx").on(table.status, table.updatedAt),
  reporterIdx: index("supportCases_reporter_idx").on(table.reporterUserId),
  sellerIdx: index("supportCases_seller_idx").on(table.sellerUserId),
  externalUnique: uniqueIndex("supportCases_external_unique").on(table.type, table.externalReference).where(sql`${table.externalReference} IS NOT NULL`),
  knownType: check("supportCases_type", sql`${table.type} IN ('return', 'refund', 'delivery_problem', 'failed_delivery', 'complaint', 'prohibited_item', 'chargeback')`),
  knownStatus: check("supportCases_status", sql`${table.status} IN ('open', 'awaiting_artisan', 'awaiting_customer', 'under_review', 'resolved', 'closed')`),
}));

/** Case history: every message and status change, with who wrote it. Internal notes are staff-only. */
export const caseMessages = pgTable("caseMessages", {
  id: serial("id").primaryKey(),
  caseId: integer("caseId").notNull(),
  authorUserId: integer("authorUserId"),
  authorRole: varchar("authorRole", { length: 16 }).notNull(),
  body: text("body").notNull(),
  internal: boolean("internal").default(false).notNull(),
  createdAt: createdAt(),
}, table => ({
  caseFk: foreignKey({ name: "caseMessages_case_fk", columns: [table.caseId], foreignColumns: [supportCases.id] }).onDelete("cascade"),
  authorFk: foreignKey({ name: "caseMessages_author_fk", columns: [table.authorUserId], foreignColumns: [users.id] }).onDelete("set null"),
  caseCreatedIdx: index("caseMessages_case_createdAt_idx").on(table.caseId, table.createdAt),
}));

/** Private photo evidence on a case (Cloudinary type "private"; short-lived signed links only). */
export const caseAttachments = pgTable("caseAttachments", {
  id: serial("id").primaryKey(),
  caseId: integer("caseId").notNull(),
  uploadedByUserId: integer("uploadedByUserId"),
  publicId: varchar("publicId", { length: 255 }).notNull(),
  format: varchar("format", { length: 8 }).notNull(),
  createdAt: createdAt(),
}, table => ({
  caseFk: foreignKey({ name: "caseAttachments_case_fk", columns: [table.caseId], foreignColumns: [supportCases.id] }).onDelete("cascade"),
  uploaderFk: foreignKey({ name: "caseAttachments_uploader_fk", columns: [table.uploadedByUserId], foreignColumns: [users.id] }).onDelete("set null"),
  publicIdUnique: uniqueIndex("caseAttachments_publicId_unique").on(table.publicId),
  caseIdx: index("caseAttachments_case_idx").on(table.caseId),
}));

export type SupportCase = typeof supportCases.$inferSelect;
export const dataRequestTypes = ["access", "correction", "deletion", "objection", "other"] as const;
export const dataRequestStatuses = ["received", "in_progress", "completed", "rejected"] as const;

/** Personal data rights requests (POL-13, US-POL-06), tracked by authorised staff. */
export const dataRequests = pgTable("dataRequests", {
  id: serial("id").primaryKey(),
  userId: integer("userId"),
  email: varchar("email", { length: 320 }).notNull(),
  type: varchar("type", { length: 16 }).notNull(),
  details: text("details").notNull(),
  status: varchar("status", { length: 16 }).default("received").notNull(),
  response: text("response"),
  handledByUserId: integer("handledByUserId"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  completedAt: timestamp("completedAt", { withTimezone: true, mode: "date" }),
}, table => ({
  userFk: foreignKey({ name: "dataRequests_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("set null"),
  handlerFk: foreignKey({ name: "dataRequests_handler_fk", columns: [table.handledByUserId], foreignColumns: [users.id] }).onDelete("set null"),
  statusIdx: index("dataRequests_status_createdAt_idx").on(table.status, table.createdAt),
  knownType: check("dataRequests_type", sql`${table.type} IN ('access', 'correction', 'deletion', 'objection', 'other')`),
  knownStatus: check("dataRequests_status", sql`${table.status} IN ('received', 'in_progress', 'completed', 'rejected')`),
}));

export type ShippingZone = typeof shippingZones.$inferSelect;
export type AccountRole = (typeof accountRoles)[number];
export type SettlementStatus = (typeof settlementStatuses)[number];
export type ArtisanProfile = typeof artisanProfiles.$inferSelect;
export type VerificationEvidence = typeof verificationEvidence.$inferSelect;
export type VerificationEvidenceKind = (typeof verificationEvidenceKinds)[number];
export type PolicyVersion = typeof policyVersions.$inferSelect;
export type SellerApplicationStatus = (typeof sellerApplicationStatuses)[number];
export type ProductStatus = (typeof productStatuses)[number];
export type OrderStatus = (typeof orderStatuses)[number];
export type PaymentStatus = (typeof paymentStatuses)[number];
export type DeliveryMethod = (typeof deliveryMethods)[number];
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type SellerApplication = typeof sellerApplications.$inferSelect;
export type InsertSellerApplication = typeof sellerApplications.$inferInsert;
export type AccountAuditEvent = typeof accountAuditEvents.$inferSelect;
export type UserNotification = typeof userNotifications.$inferSelect;
export type CustomerProfile = typeof customerProfiles.$inferSelect;
export type SellerStore = typeof sellerStores.$inferSelect;
export type SellerProduct = typeof sellerProducts.$inferSelect;
export type SellerProductImage = typeof sellerProductImages.$inferSelect;
export type SellerProductImageFormat = (typeof sellerProductImageFormats)[number];
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type PaymentTransaction = typeof paymentTransactions.$inferSelect;
export type StripeCheckoutSession = typeof stripeCheckoutSessions.$inferSelect;
export type ContactMessage = typeof contactMessages.$inferSelect;
export type NewsletterSubscription = typeof newsletterSubscriptions.$inferSelect;
export type ListingReviewStatus = (typeof listingReviewStatuses)[number];
export type SellerProductReview = typeof sellerProductReviews.$inferSelect;
export type SellerDashboardSettings = typeof sellerDashboardSettings.$inferSelect;
