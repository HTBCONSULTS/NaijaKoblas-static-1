import { ArrowRight } from "lucide-react";
import { Link } from "wouter";
import type { AccountRole, SellerApplicationStatus } from "../../../../drizzle/schema";

export function BecomeSellerButton({
  role,
  applicationStatus,
}: {
  role: AccountRole;
  applicationStatus: SellerApplicationStatus | null;
}) {
  if (applicationStatus === "rejected" || applicationStatus === "suspended") {
    return <p className="portal-error" role="status">
      {applicationStatus === "suspended"
        ? "Seller access is paused. Contact NaijaKoblas support to request reinstatement."
        : "Seller access was previously declined. Contact NaijaKoblas support if you believe this is an error."}
    </p>;
  }
  if (role === "seller" && applicationStatus === "approved") {
    return <Link href="/seller" className="button button--dark">Open seller workspace <ArrowRight size={17} /></Link>;
  }
  if (role === "seller" && applicationStatus === null) {
    return <p className="portal-error" role="status">The seller account record is incomplete. Contact NaijaKoblas support before continuing.</p>;
  }
  if (role !== "customer" && !(role === "seller" && applicationStatus === "pending")) {
    return <p className="portal-note">Administrator and staff roles cannot be changed through seller self-service.</p>;
  }

  return <div className="seller-activation-action">
    <Link href="/seller/apply" className="button button--dark">
      {applicationStatus === "pending" ? "View your application" : "Apply to sell"}<ArrowRight size={17} />
    </Link>
    <small>Every artisan is verified by our team. Once approved, your seller workspace opens and you can add products.</small>
  </div>;
}
