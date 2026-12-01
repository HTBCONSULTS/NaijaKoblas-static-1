import { describe, expect, it } from "vitest";
import { applicationReference, applicationStage, isApplicationEditable, isReadyForApproval, missingForSubmission } from "./artisan-application";

const submitted = { submittedAt: new Date(), infoRequestedAt: null };
const infoRequested = { submittedAt: new Date(), infoRequestedAt: new Date() };

describe("artisan application rules", () => {
  it("formats a stable unique reference", () => {
    expect(applicationReference(42)).toBe("NKA-000042");
  });

  it("allows edits only while drafting or after more information is requested", () => {
    expect(isApplicationEditable("pending", null)).toBe(true);
    expect(isApplicationEditable("pending", { submittedAt: null, infoRequestedAt: null })).toBe(true);
    expect(isApplicationEditable("pending", submitted)).toBe(false);
    expect(isApplicationEditable("pending", infoRequested)).toBe(true);
    expect(isApplicationEditable("approved", infoRequested)).toBe(false);
    expect(isApplicationEditable("rejected", null)).toBe(false);
  });

  it("blocks approval of drafts, legacy one-click requests, pending info and unsigned agreements", () => {
    expect(isReadyForApproval(null, true)).toBe(false);
    expect(isReadyForApproval({ submittedAt: null, infoRequestedAt: null }, true)).toBe(false);
    expect(isReadyForApproval(infoRequested, true)).toBe(false);
    expect(isReadyForApproval(submitted, false)).toBe(false);
    expect(isReadyForApproval(submitted, true)).toBe(true);
  });

  it("lists what blocks submission", () => {
    expect(missingForSubmission({ hasProfile: true, portfolioCount: 2, currentAgreementVersionId: 3, acceptedAgreementVersionId: 3 })).toEqual([]);
    expect(missingForSubmission({ hasProfile: false, portfolioCount: 0, currentAgreementVersionId: null, acceptedAgreementVersionId: null })).toHaveLength(3);
    expect(missingForSubmission({ hasProfile: true, portfolioCount: 1, currentAgreementVersionId: 4, acceptedAgreementVersionId: 3 }))
      .toEqual(["Read and accept the current seller agreement."]);
  });

  it("derives the applicant-facing stage", () => {
    expect(applicationStage("pending", null)).toBe("draft");
    expect(applicationStage("pending", submitted)).toBe("in_review");
    expect(applicationStage("pending", infoRequested)).toBe("info_requested");
    expect(applicationStage("approved", submitted)).toBe("approved");
  });
});
