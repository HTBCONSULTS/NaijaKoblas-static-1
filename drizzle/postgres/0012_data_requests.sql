CREATE TABLE "dataRequests" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer,
	"email" varchar(320) NOT NULL,
	"type" varchar(16) NOT NULL,
	"details" text NOT NULL,
	"status" varchar(16) DEFAULT 'received' NOT NULL,
	"response" text,
	"handledByUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"completedAt" timestamp with time zone,
	CONSTRAINT "dataRequests_type" CHECK ("dataRequests"."type" IN ('access', 'correction', 'deletion', 'objection', 'other')),
	CONSTRAINT "dataRequests_status" CHECK ("dataRequests"."status" IN ('received', 'in_progress', 'completed', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "dataRequests" ADD CONSTRAINT "dataRequests_user_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataRequests" ADD CONSTRAINT "dataRequests_handler_fk" FOREIGN KEY ("handledByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dataRequests_status_createdAt_idx" ON "dataRequests" USING btree ("status","createdAt");
