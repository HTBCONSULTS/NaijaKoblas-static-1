type Viewer = { id: number; role: string };
type CaseAccess = { reporterUserId: number | null; sellerUserId: number | null; type: string };

export function caseReference(caseId: number) {
  return `NKC-${String(caseId).padStart(6, "0")}`;
}

/** Staff see everything; the customer sees their own case; the artisan sees cases about their items, never who reported a listing. */
export function canViewCase(viewer: Viewer, row: CaseAccess) {
  if (viewer.role === "staff" || viewer.role === "admin") return true;
  if (row.reporterUserId === viewer.id) return true;
  return row.sellerUserId === viewer.id && row.type !== "prohibited_item";
}

/** A reply from the customer or artisan puts the case back with reviewers; staff replies ask the customer to respond. */
export function nextStatusAfterReply(current: string, role: "customer" | "seller" | "staff", internal: boolean) {
  if (current === "resolved" || current === "closed" || internal) return current;
  if (role === "staff") return "awaiting_customer";
  return "under_review";
}
