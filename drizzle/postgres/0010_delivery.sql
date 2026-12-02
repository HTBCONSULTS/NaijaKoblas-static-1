CREATE TABLE "shippingZones" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"states" jsonb NOT NULL,
	"standardKobo" integer NOT NULL,
	"expressKobo" integer,
	"standardEstimate" varchar(40) NOT NULL,
	"expressEstimate" varchar(40),
	"isActive" boolean DEFAULT true NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shippingZones_rates" CHECK ("shippingZones"."standardKobo" >= 0 AND ("shippingZones"."expressKobo" IS NULL OR "shippingZones"."expressKobo" >= 0))
);
--> statement-breakpoint
CREATE TABLE "fulfillmentEvents" (
	"id" serial PRIMARY KEY NOT NULL,
	"orderItemId" integer NOT NULL,
	"status" varchar(24) NOT NULL,
	"carrier" varchar(100),
	"trackingNumber" varchar(120),
	"note" varchar(300),
	"actorUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orderDeliveryDetails" (
	"orderId" integer PRIMARY KEY NOT NULL,
	"customerUserId" integer NOT NULL,
	"state" varchar(60) NOT NULL,
	"shippingZoneId" integer,
	"estimate" varchar(60),
	"sellerShipments" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orderDeliveryDetails" ADD CONSTRAINT "orderDeliveryDetails_order_fk" FOREIGN KEY ("orderId") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orderDeliveryDetails" ADD CONSTRAINT "orderDeliveryDetails_zone_fk" FOREIGN KEY ("shippingZoneId") REFERENCES "public"."shippingZones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orderDeliveryDetails_customer_idx" ON "orderDeliveryDetails" USING btree ("customerUserId");--> statement-breakpoint
ALTER TABLE "fulfillmentEvents" ADD CONSTRAINT "fulfillmentEvents_item_fk" FOREIGN KEY ("orderItemId") REFERENCES "public"."orderItems"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillmentEvents" ADD CONSTRAINT "fulfillmentEvents_actor_fk" FOREIGN KEY ("actorUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fulfillmentEvents_item_createdAt_idx" ON "fulfillmentEvents" USING btree ("orderItemId","createdAt");
