import nodemailer, { type Transporter } from "nodemailer";
import { ENV } from "./env";

let warnedUnconfigured = false;
let smtp: Transporter | null = null;

function smtpTransport() {
  smtp ??= nodemailer.createTransport({
    host: ENV.smtpHost,
    port: ENV.smtpPort,
    // 465 is implicit TLS; 587 upgrades with STARTTLS. Either way credentials never travel in clear text.
    secure: ENV.smtpPort === 465,
    requireTLS: ENV.smtpPort !== 465,
    auth: { user: ENV.smtpUser, pass: ENV.smtpPass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return smtp;
}

/**
 * Best-effort transactional email through the domain's own mailbox (SMTP, e.g. cPanel) or Resend.
 * Never throws: callers send after their database work has committed, and in-app notifications remain the record.
 */
export async function sendEmail(input: { to: string; subject: string; text: string }) {
  if (!ENV.emailFrom || !(ENV.smtpHost || ENV.resendApiKey)) {
    if (!warnedUnconfigured) console.warn("[Email] EMAIL_FROM with SMTP_* or RESEND_API_KEY is not set; emails are skipped.");
    warnedUnconfigured = true;
    return false;
  }
  try {
    if (ENV.smtpHost) {
      await smtpTransport().sendMail({ from: ENV.emailFrom, to: input.to, subject: input.subject, text: input.text });
      return true;
    }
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
