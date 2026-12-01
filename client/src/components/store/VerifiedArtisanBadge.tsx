import { BadgeCheck } from "lucide-react";

/** Shown only for sellers approved through artisan verification (ART-11, US-ART-05). */
export function VerifiedArtisanBadge({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return <span className="verified-artisan" role="img" aria-label="Verified artisan" title="Verified artisan: identity and craftsmanship checked by NaijaKoblas">
      <BadgeCheck size={13} aria-hidden="true" />
    </span>;
  }
  return <span className="verified-artisan" title="Identity and craftsmanship checked by NaijaKoblas">
    <BadgeCheck size={15} aria-hidden="true" /> Verified artisan
  </span>;
}
