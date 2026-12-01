import { ENV } from "./env";

let warnedUnconfigured = false;

/**
 * Best-effort transactional email. Never throws: callers send after their database work has committed,
 * and in-app notifications remain the record of truth.
 */
export async function sendEmail(input: { to: string; subject: string; text: string }) {
  if (!ENV.resendApiKey || !ENV.emailFrom) {
    if (!warnedUnconfigured) console.warn("[Email] RESEND_API_KEY / EMAIL_FROM not set; emails are skipped.");
    warnedUnconfigured = true;
    return false;
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${ENV.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: ENV.emailFrom, to: [input.to], subject: input.subject, text: input.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`[Email] Provider rejected a message (HTTP ${response.status}).`);
    return response.ok;
  } catch {
    console.warn("[Email] Message could not be sent.");
    return false;
  }
}
