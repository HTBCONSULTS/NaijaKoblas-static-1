CREATE TABLE "sellerBankAccounts" (
	"userId" integer PRIMARY KEY NOT NULL,
	"bankCode" varchar(16) NOT NULL,
	"bankName" varchar(120) NOT NULL,
	"accountNumber" varchar(10) NOT NULL,
	"accountName" varchar(160) NOT NULL,
	"recipientCode" varchar(64),
	"verifiedAt" timestamp with time zone NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sellerBankAccounts_nuban" CHECK ("sellerBankAccounts"."accountNumber" ~ '^[0-9]{10}$')
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" serial PRIMARY KEY NOT NULL,
	"sellerUserId" integer NOT NULL,
	"amountKobo" integer NOT NULL,
	"transferReference" varchar(120) NOT NULL,
	"bankSnapshot" varchar(300) NOT NULL,
	"createdByUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payouts_positive_amount" CHECK ("payouts"."amountKobo" > 0)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" serial PRIMARY KEY NOT NULL,
	"orderId" integer NOT NULL,
	"paymentTransactionId" integer NOT NULL,
	"orderItemId" integer,
	"amountKobo" integer NOT NULL,
	"reason" text NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"providerRefundId" varchar(80),
	"createdByUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_positive_amount" CHECK ("refunds"."amountKobo" > 0),
	CONSTRAINT "refunds_status" CHECK ("refunds"."status" IN ('pending', 'processing', 'succeeded', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "sellerLedgerEntries" ADD COLUMN IF NOT EXISTS "payoutId" integer;--> statement-breakpoint
ALTER TABLE "sellerBankAccounts" ADD CONSTRAINT "sellerBankAccounts_user_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_seller_fk" FOREIGN KEY ("sellerUserId") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_creator_fk" FOREIGN KEY ("createdByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_fk" FOREIGN KEY ("orderId") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_fk" FOREIGN KEY ("paymentTransactionId") REFERENCES "public"."paymentTransactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_item_fk" FOREIGN KEY ("orderItemId") REFERENCES "public"."orderItems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_creator_fk" FOREIGN KEY ("createdByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sellerLedgerEntries" ADD CONSTRAINT "sellerLedgerEntries_payout_fk" FOREIGN KEY ("payoutId") REFERENCES "public"."payouts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refunds_order_idx" ON "refunds" USING btree ("orderId");
