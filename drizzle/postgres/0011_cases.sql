CREATE TABLE "supportCases" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" varchar(24) NOT NULL,
	"status" varchar(24) DEFAULT 'open' NOT NULL,
	"subject" varchar(180) NOT NULL,
	"orderId" integer,
	"orderItemId" integer,
	"productId" varchar(64),
	"reporterUserId" integer,
	"sellerUserId" integer,
	"assignedToUserId" integer,
	"outcome" varchar(24),
	"resolutionNote" text,
	"externalReference" varchar(120),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"resolvedAt" timestamp with time zone,
	CONSTRAINT "supportCases_type" CHECK ("supportCases"."type" IN ('return', 'refund', 'delivery_problem', 'failed_delivery', 'complaint', 'prohibited_item', 'chargeback')),
	CONSTRAINT "supportCases_status" CHECK ("supportCases"."status" IN ('open', 'awaiting_artisan', 'awaiting_customer', 'under_review', 'resolved', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "caseMessages" (
	"id" serial PRIMARY KEY NOT NULL,
	"caseId" integer NOT NULL,
	"authorUserId" integer,
	"authorRole" varchar(16) NOT NULL,
	"body" text NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "caseAttachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"caseId" integer NOT NULL,
	"uploadedByUserId" integer,
	"publicId" varchar(255) NOT NULL,
	"format" varchar(8) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_order_fk" FOREIGN KEY ("orderId") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_item_fk" FOREIGN KEY ("orderItemId") REFERENCES "public"."orderItems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_product_fk" FOREIGN KEY ("productId") REFERENCES "public"."sellerProducts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_reporter_fk" FOREIGN KEY ("reporterUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_seller_fk" FOREIGN KEY ("sellerUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supportCases" ADD CONSTRAINT "supportCases_assignee_fk" FOREIGN KEY ("assignedToUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caseMessages" ADD CONSTRAINT "caseMessages_case_fk" FOREIGN KEY ("caseId") REFERENCES "public"."supportCases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caseMessages" ADD CONSTRAINT "caseMessages_author_fk" FOREIGN KEY ("authorUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caseAttachments" ADD CONSTRAINT "caseAttachments_case_fk" FOREIGN KEY ("caseId") REFERENCES "public"."supportCases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caseAttachments" ADD CONSTRAINT "caseAttachments_uploader_fk" FOREIGN KEY ("uploadedByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supportCases_status_updatedAt_idx" ON "supportCases" USING btree ("status","updatedAt");--> statement-breakpoint
CREATE INDEX "supportCases_reporter_idx" ON "supportCases" USING btree ("reporterUserId");--> statement-breakpoint
CREATE INDEX "supportCases_seller_idx" ON "supportCases" USING btree ("sellerUserId");--> statement-breakpoint
CREATE UNIQUE INDEX "supportCases_external_unique" ON "supportCases" USING btree ("type","externalReference") WHERE "supportCases"."externalReference" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "caseMessages_case_createdAt_idx" ON "caseMessages" USING btree ("caseId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "caseAttachments_publicId_unique" ON "caseAttachments" USING btree ("publicId");--> statement-breakpoint
CREATE INDEX "caseAttachments_case_idx" ON "caseAttachments" USING btree ("caseId");
