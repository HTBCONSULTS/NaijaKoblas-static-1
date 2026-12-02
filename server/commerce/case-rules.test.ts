import { describe, expect, it } from "vitest";
import { canViewCase, caseReference, nextStatusAfterReply } from "./case-rules";

describe("case rules", () => {
  it("formats references", () => expect(caseReference(7)).toBe("NKC-000007"));

  it("limits who can see a case", () => {
    const returnCase = { reporterUserId: 1, sellerUserId: 2, type: "return" };
    expect(canViewCase({ id: 1, role: "customer" }, returnCase)).toBe(true);
    expect(canViewCase({ id: 2, role: "seller" }, returnCase)).toBe(true);
    expect(canViewCase({ id: 3, role: "customer" }, returnCase)).toBe(false);
    expect(canViewCase({ id: 9, role: "staff" }, returnCase)).toBe(true);
    // An artisan never sees who reported their listing.
    expect(canViewCase({ id: 2, role: "seller" }, { ...returnCase, type: "prohibited_item" })).toBe(false);
  });

  it("moves the case to whoever needs to act next", () => {
    expect(nextStatusAfterReply("awaiting_customer", "customer", false)).toBe("under_review");
    expect(nextStatusAfterReply("awaiting_artisan", "seller", false)).toBe("under_review");
    expect(nextStatusAfterReply("under_review", "staff", false)).toBe("awaiting_customer");
    expect(nextStatusAfterReply("under_review", "staff", true)).toBe("under_review");
    expect(nextStatusAfterReply("resolved", "customer", false)).toBe("resolved");
  });
});
