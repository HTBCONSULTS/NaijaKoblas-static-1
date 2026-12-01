import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, publicProcedure, router, staffProcedure } from "./_core/trpc";
import { sendEmail } from "./_core/email";
import { ENV } from "./_core/env";
import * as artisan from "./artisanApplications";
import { CommerceValidationError } from "./db";
import { NIGERIAN_STATES } from "@shared/const";
import { privateEvidenceUrl, removePrivateEvidence } from "./uploads/routes";

export const POLICY_KEYS = ["seller-agreement", "customer-terms", "privacy", "returns", "shipping", "cookies", "prohibited-items"] as const;

const httpsUrl = z.string().trim().max(300).url().refine(value => value.startsWith("https://"), "Links must start with https://");

const applicationInput = z.object({
  legalName: z.string().trim().min(2).max(160),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number."),
  businessName: z.string().trim().min(2).max(160),
  craftSummary: z.string().trim().min(30, "Describe your business in at least 30 characters.").max(2_000),
  city: z.string().trim().min(2).max(100),
  registrationStatus: z.enum(["registered", "informal"]),
  cacNumber: z.string().trim().max(40).nullable(),
  state: z.enum(NIGERIAN_STATES),
  workshopAddress: z.string().trim().min(5).max(300),
  specialisation: z.string().trim().min(2).max(120),
  yearsExperience: z.number().int().min(0).max(80),
  productionMethods: z.string().trim().min(20, "Describe how you make your products in at least 20 characters.").max(2_000),
  socialLinks: z.array(httpsUrl).max(5),
}).refine(input => input.registrationStatus === "informal" || Boolean(input.cacNumber), {
  message: "Enter your CAC registration number, or choose 'Not registered'.",
  path: ["cacNumber"],
});

function asUserError(error: unknown): never {
  if (error instanceof CommerceValidationError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  throw error;
}

const appLink = (path: string) => (ENV.appBaseUrl ? `${ENV.appBaseUrl.replace(/\/$/, "")}${path}` : path);

const withUrls = <T extends { publicId: string; format: string }>(items: T[]) =>
  items.map(({ publicId, ...item }) => ({ ...item, url: privateEvidenceUrl(publicId, item.format) }));

export const artisanRouter = router({
  myApplication: protectedProcedure.query(async ({ ctx }) => {
    const result = await artisan.getMyArtisanApplication(ctx.user.id);
    return { ...result, evidence: withUrls(result.evidence) };
  }),
  saveApplication: protectedProcedure.input(applicationInput).mutation(({ ctx, input }) =>
    artisan.saveArtisanApplication(ctx.user.id, { ...input, cacNumber: input.registrationStatus === "registered" ? input.cacNumber : null })
      .catch(asUserError)),
  submitApplication: protectedProcedure.input(z.object({ agreementVersionId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const submitted = await artisan.submitArtisanApplication(ctx.user.id, input.agreementVersionId).catch(asUserError);
      void sendEmail({
        to: submitted.email,
        subject: `NaijaKoblas application ${submitted.reference} received`,
        text: `Hello ${submitted.name},\n\nThank you for applying to sell on NaijaKoblas. Your reference is ${submitted.reference}.\nOur team will review your details and photos and let you know the outcome.\n\nTrack your application: ${appLink("/seller/apply")}\n\nNaijaKoblas`,
      });
      return { reference: submitted.reference };
    }),
  deleteEvidence: protectedProcedure.input(z.object({ evidenceId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const removed = await artisan.deleteVerificationEvidence(ctx.user.id, input.evidenceId);
    if (!removed) throw new TRPCError({ code: "FORBIDDEN", message: "This photo can't be removed right now." });
    await removePrivateEvidence(removed.publicId);
    return { success: true };
  }),
});

export const publicPoliciesRouter = router({
  current: publicProcedure.input(z.object({ policyKey: z.enum(POLICY_KEYS) })).query(({ input }) => artisan.getCurrentPolicy(input.policyKey)),
});

export const adminPoliciesRouter = router({
  list: adminProcedure.query(() => artisan.listPolicyVersions()),
  publish: adminProcedure.input(z.object({
    policyKey: z.enum(POLICY_KEYS),
    title: z.string().trim().min(3).max(180),
    body: z.string().trim().min(50, "Policy text must be at least 50 characters.").max(100_000),
  })).mutation(({ ctx, input }) => artisan.publishPolicyVersion({ ...input, publishedByUserId: ctx.user.id })),
});

export const staffArtisanProcedures = {
  applicationDetail: staffProcedure.input(z.object({ applicationId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const detail = await artisan.getApplicationForReview(input.applicationId, ctx.user.id);
    if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Seller application not found." });
    return { ...detail, evidence: withUrls(detail.evidence) };
  }),
  requestApplicationInfo: staffProcedure.input(z.object({
    applicationId: z.number().int().positive(),
    note: z.string().trim().min(10, "Tell the applicant what is needed (at least 10 characters).").max(1_000),
  })).mutation(async ({ ctx, input }) => {
    const result = await artisan.requestApplicationInfo({ ...input, reviewerUserId: ctx.user.id });
    if (!result) throw new TRPCError({ code: "CONFLICT", message: "Only submitted applications in review can be sent back for more information." });
    void sendEmail({
      to: result.email,
      subject: `More information needed for NaijaKoblas application ${result.reference}`,
      text: `Hello ${result.name},\n\nOur reviewers need a little more information before deciding on your application ${result.reference}:\n\n${input.note}\n\nUpdate your application: ${appLink("/seller/apply")}\n\nNaijaKoblas`,
    });
    return { success: true };
  }),
};
