// Runtime values are read at use time so Fly/Vercel secret updates take effect after restart.
export const ENV = {
  get clerkPublishableKey() { return process.env.CLERK_PUBLISHABLE_KEY ?? ""; },
  get clerkSecretKey() { return process.env.CLERK_SECRET_KEY ?? ""; },
  get ownerClerkUserId() { return process.env.OWNER_CLERK_USER_ID ?? ""; },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get databaseUrlUnpooled() { return process.env.DATABASE_URL_UNPOOLED ?? ""; },
  get paystackSecretKey() { return process.env.PAYSTACK_SECRET_KEY ?? ""; },
  get stripeSecretKey() { return process.env.STRIPE_SECRET_KEY ?? ""; },
  get stripeWebhookSecret() { return process.env.STRIPE_WEBHOOK_SECRET ?? ""; },
  // "stripe" or "paystack". When unset, Stripe is used once STRIPE_SECRET_KEY is configured.
  get paymentProvider() { return (process.env.PAYMENT_PROVIDER ?? "").trim().toLowerCase(); },
  get appBaseUrl() { return process.env.APP_BASE_URL ?? ""; },
  get cloudinaryCloudName() { return process.env.CLOUDINARY_CLOUD_NAME ?? ""; },
  get cloudinaryApiKey() { return process.env.CLOUDINARY_API_KEY ?? ""; },
  get cloudinaryApiSecret() { return process.env.CLOUDINARY_API_SECRET ?? ""; },
  // Transactional email: EMAIL_FROM plus either SMTP_* (the domain's own mailbox, e.g. cPanel) or RESEND_API_KEY.
  // Unset, email is skipped and in-app notifications still work.
  get smtpHost() { return process.env.SMTP_HOST ?? ""; },
  get smtpPort() { return Number(process.env.SMTP_PORT ?? 465) || 465; },
  get smtpUser() { return process.env.SMTP_USER ?? ""; },
  get smtpPass() { return process.env.SMTP_PASS ?? ""; },
  get resendApiKey() { return process.env.RESEND_API_KEY ?? ""; },
  get emailFrom() { return process.env.EMAIL_FROM ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  // These service credentials are unrelated to user sign-in and still power optional Manus services.
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
};
