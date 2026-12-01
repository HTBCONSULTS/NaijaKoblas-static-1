import type { SellerApplicationStatus } from "../../drizzle/schema";

export const SELLER_AGREEMENT_POLICY_KEY = "seller-agreement";
export const MIN_PORTFOLIO_PHOTOS = 1;
export const MAX_VERIFICATION_EVIDENCE_FILES = 12;

/** Human-facing application reference (US-ART-01); derived from the row id, so it is unique. */
export function applicationReference(applicationId: number) {
  return `NKA-${String(applicationId).padStart(6, "0")}`;
}

type ProfileState = { submittedAt: Date | null; infoRequestedAt: Date | null } | null;

/** An applicant can change details and evidence while drafting, or after a reviewer asked for more. */
export function isApplicationEditable(status: SellerApplicationStatus, profile: ProfileState) {
  return status === "pending" && (!profile?.submittedAt || Boolean(profile.infoRequestedAt));
}

/** Submitted, not waiting on the applicant, and the seller agreement accepted: only then may a reviewer approve. */
export function isReadyForApproval(profile: ProfileState, hasAcceptedSellerAgreement: boolean) {
  return Boolean(profile?.submittedAt) && !profile?.infoRequestedAt && hasAcceptedSellerAgreement;
}

/** What still blocks submission, in words the applicant sees. Empty means the application can be submitted. */
export function missingForSubmission(input: {
  hasProfile: boolean;
  portfolioCount: number;
  currentAgreementVersionId: number | null;
  acceptedAgreementVersionId: number | null;
}) {
  const missing: string[] = [];
  if (!input.hasProfile) missing.push("Save your business and craft details.");
  if (input.portfolioCount < MIN_PORTFOLIO_PHOTOS) missing.push("Add at least one photo of your work.");
  if (input.currentAgreementVersionId === null) {
    missing.push("The seller agreement has not been published yet. Please check back soon.");
  } else if (input.acceptedAgreementVersionId !== input.currentAgreementVersionId) {
    missing.push("Read and accept the current seller agreement.");
  }
  return missing;
}

/** Applicant-facing state that the single pending database status cannot express on its own. */
export function applicationStage(status: SellerApplicationStatus, profile: ProfileState) {
  if (status !== "pending") return status;
  if (!profile?.submittedAt) return "draft" as const;
  if (profile.infoRequestedAt) return "info_requested" as const;
  return "in_review" as const;
}
