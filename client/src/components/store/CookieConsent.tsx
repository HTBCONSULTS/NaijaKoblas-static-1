import { useEffect, useState } from "react";
import { Link } from "wouter";

const KEY = "nk-cookie-consent";
const OPEN_EVENT = "nk:open-cookie-settings";
type Consent = { optional: boolean; decidedAt: string };

function readConsent(): Consent | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) as Consent : null;
  } catch {
    return null;
  }
}

/** Any future analytics or marketing script must check this first (POL-12). Today the site sets only essential cookies. */
export function optionalCookiesAllowed() {
  return readConsent()?.optional === true;
}

export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Cookie notice and choice, shown until the visitor decides; reopened from the footer's "Cookie settings". */
export function CookieConsent() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(!readConsent());
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, reopen);
    return () => window.removeEventListener(OPEN_EVENT, reopen);
  }, []);
  if (!open) return null;
  const decide = (optional: boolean) => {
    try { localStorage.setItem(KEY, JSON.stringify({ optional, decidedAt: new Date().toISOString() })); } catch { /* private mode: ask again next visit */ }
    setOpen(false);
  };
  return <div className="cookie-consent" role="dialog" aria-live="polite" aria-label="Cookie choices">
    <p>We use essential cookies to keep you signed in, hold your cart and take payments securely. We don't use advertising cookies. With your permission we may later use optional cookies to understand how the site is used. <Link href="/info/cookies" className="text-link">Cookie policy</Link></p>
    <div className="cookie-consent__actions">
      <button type="button" className="button button--outline" onClick={() => decide(false)}>Essential only</button>
      <button type="button" className="button button--dark" onClick={() => decide(true)}>Allow optional cookies</button>
    </div>
  </div>;
}
