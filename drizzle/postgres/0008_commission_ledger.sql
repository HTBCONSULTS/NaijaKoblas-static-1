CREATE TABLE "commissionRules" (
	"id" serial PRIMARY KEY NOT NULL,
	"rateBps" integer NOT NULL,
	"note" text,
	"createdByUserId" integer,
	"effectiveFrom" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commissionRules_rate_range" CHECK ("commissionRules"."rateBps" >= 0 AND "commissionRules"."rateBps" <= 5000)
);
--> statement-breakpoint
CREATE TABLE "orderItemCommissions" (
	"orderItemId" integer PRIMARY KEY NOT NULL,
	"commissionRuleId" integer,
	"rateBps" integer NOT NULL,
	"grossKobo" integer NOT NULL,
	"commissionKobo" integer NOT NULL,
	"sellerEarningsKobo" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orderItemCommissions_amounts" CHECK ("orderItemCommissions"."commissionKobo" >= 0 AND "orderItemCommissions"."sellerEarningsKobo" >= 0 AND "orderItemCommissions"."grossKobo" = "orderItemCommissions"."commissionKobo" + "orderItemCommissions"."sellerEarningsKobo")
);
--> statement-breakpoint
CREATE TABLE "sellerLedgerEntries" (
	"id" serial PRIMARY KEY NOT NULL,
	"sellerUserId" integer NOT NULL,
	"orderId" integer NOT NULL,
	"orderItemId" integer NOT NULL,
	"entryType" varchar(16) NOT NULL,
	"grossKobo" integer NOT NULL,
	"commissionKobo" integer NOT NULL,
	"amountKobo" integer NOT NULL,
	"settlementStatus" varchar(24) DEFAULT 'pending_eligibility' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sellerLedgerEntries_type" CHECK ("sellerLedgerEntries"."entryType" IN ('sale')),
	CONSTRAINT "sellerLedgerEntries_settlement" CHECK ("sellerLedgerEntries"."settlementStatus" IN ('pending_eligibility', 'eligible', 'on_hold', 'processing', 'settled', 'failed', 'reversed'))
);
--> statement-breakpoint
ALTER TABLE "commissionRules" ADD CONSTRAINT "commissionRules_creator_fk" FOREIGN KEY ("createdByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orderItemCommissions" ADD CONSTRAINT "orderItemCommissions_item_fk" FOREIGN KEY ("orderItemId") REFERENCES "public"."orderItems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orderItemCommissions" ADD CONSTRAINT "orderItemCommissions_rule_fk" FOREIGN KEY ("commissionRuleId") REFERENCES "public"."commissionRules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sellerLedgerEntries" ADD CONSTRAINT "sellerLedgerEntries_seller_fk" FOREIGN KEY ("sellerUserId") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sellerLedgerEntries" ADD CONSTRAINT "sellerLedgerEntries_order_fk" FOREIGN KEY ("orderId") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sellerLedgerEntries" ADD CONSTRAINT "sellerLedgerEntries_item_fk" FOREIGN KEY ("orderItemId") REFERENCES "public"."orderItems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sellerLedgerEntries_item_type_unique" ON "sellerLedgerEntries" USING btree ("orderItemId","entryType");--> statement-breakpoint
CREATE INDEX "sellerLedgerEntries_seller_createdAt_idx" ON "sellerLedgerEntries" USING btree ("sellerUserId","createdAt");
