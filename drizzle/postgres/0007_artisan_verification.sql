CREATE TABLE "artisanProfiles" (
	"applicationId" integer PRIMARY KEY NOT NULL,
	"registrationStatus" varchar(16) NOT NULL,
	"cacNumber" varchar(40),
	"state" varchar(60) NOT NULL,
	"workshopAddress" varchar(300) NOT NULL,
	"specialisation" varchar(120) NOT NULL,
	"yearsExperience" integer NOT NULL,
	"productionMethods" text NOT NULL,
	"socialLinks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submittedAt" timestamp with time zone,
	"infoRequestNote" text,
	"infoRequestedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artisanProfiles_registration_status" CHECK ("artisanProfiles"."registrationStatus" IN ('registered', 'informal')),
	CONSTRAINT "artisanProfiles_experience_range" CHECK ("artisanProfiles"."yearsExperience" >= 0 AND "artisanProfiles"."yearsExperience" <= 80)
);
--> statement-breakpoint
CREATE TABLE "verificationEvidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"applicationId" integer NOT NULL,
	"kind" varchar(16) NOT NULL,
	"publicId" varchar(255) NOT NULL,
	"format" varchar(8) NOT NULL,
	"bytes" integer NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verificationEvidence_kind" CHECK ("verificationEvidence"."kind" IN ('portfolio', 'workshop', 'identity'))
);
--> statement-breakpoint
CREATE TABLE "policyVersions" (
	"id" serial PRIMARY KEY NOT NULL,
	"policyKey" varchar(48) NOT NULL,
	"version" integer NOT NULL,
	"title" varchar(180) NOT NULL,
	"body" text NOT NULL,
	"effectiveAt" timestamp with time zone DEFAULT now() NOT NULL,
	"publishedByUserId" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policyAcceptances" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"policyVersionId" integer NOT NULL,
	"acceptedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artisanProfiles" ADD CONSTRAINT "artisanProfiles_application_fk" FOREIGN KEY ("applicationId") REFERENCES "public"."sellerApplications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verificationEvidence" ADD CONSTRAINT "verificationEvidence_application_fk" FOREIGN KEY ("applicationId") REFERENCES "public"."sellerApplications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policyVersions" ADD CONSTRAINT "policyVersions_publisher_fk" FOREIGN KEY ("publishedByUserId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policyAcceptances" ADD CONSTRAINT "policyAcceptances_user_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policyAcceptances" ADD CONSTRAINT "policyAcceptances_version_fk" FOREIGN KEY ("policyVersionId") REFERENCES "public"."policyVersions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "verificationEvidence_publicId_unique" ON "verificationEvidence" USING btree ("publicId");--> statement-breakpoint
CREATE INDEX "verificationEvidence_application_idx" ON "verificationEvidence" USING btree ("applicationId");--> statement-breakpoint
CREATE UNIQUE INDEX "policyVersions_key_version_unique" ON "policyVersions" USING btree ("policyKey","version");--> statement-breakpoint
CREATE UNIQUE INDEX "policyAcceptances_user_version_unique" ON "policyAcceptances" USING btree ("userId","policyVersionId");
