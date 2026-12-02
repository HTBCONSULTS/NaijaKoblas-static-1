import { ENV } from "../_core/env";
import type { PaymentProvider } from "./provider";

/** Refund and bank-account calls to Stripe and Paystack. Amounts are in kobo; no card or bank data is logged. */

export type ProviderRefundStatus = "processing" | "succeeded" | "failed";

function secret(provider: PaymentProvider) {
  const key = provider === "stripe" ? ENV.stripeSecretKey : ENV.paystackSecretKey;
  if (!key) throw new Error(`${provider === "stripe" ? "STRIPE_SECRET_KEY" : "PAYSTACK_SECRET_KEY"} is not configured.`);
  return key;
}

export function mapStripeRefundStatus(status: string | undefined): ProviderRefundStatus {
  if (status === "succeeded") return "succeeded";
  if (status === "failed" || status === "canceled") return "failed";
  return "processing";
}

export function mapPaystackRefundStatus(status: string | undefined): ProviderRefundStatus {
  if (status === "processed") return "succeeded";
  if (status === "failed") return "failed";
  return "processing";
}

async function paystack<T>(path: string, init: { method: "GET" | "POST"; body?: unknown } = { method: "GET" }) {
  const response = await fetch(`https://api.paystack.co${path}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${secret("paystack")}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => null) as { status?: boolean; message?: string; data?: T } | null;
  if (!response.ok || !payload?.status || payload.data === undefined) throw new Error(payload?.message || `Paystack request failed (${response.status}).`);
  return payload.data;
}

async function stripe<T>(path: string, init: { method: "GET" | "POST"; form?: URLSearchParams; idempotencyKey?: string }) {
  const headers: Record<string, string> = { Authorization: `Bearer ${secret("stripe")}`, Accept: "application/json" };
  if (init.form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  const response = await fetch(`https://api.stripe.com/v1${path}`, { method: init.method, headers, body: init.form?.toString(), signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Stripe request failed (${response.status}).`);
  return await response.json() as T;
}

/** Starts a refund against the original payment. The idempotency key makes a retried request safe. */
export async function createProviderRefund(provider: PaymentProvider, input: {
  paymentReference: string; providerTransactionId: string | null; amountKobo: number; idempotencyKey: string;
}) {
  if (provider === "stripe") {
    if (!input.providerTransactionId?.startsWith("pi_")) throw new Error("The Stripe payment has no PaymentIntent to refund.");
    const refund = await stripe<{ id: string; status?: string }>("/refunds", {
      method: "POST",
      form: new URLSearchParams({ payment_intent: input.providerTransactionId, amount: String(input.amountKobo) }),
      idempotencyKey: input.idempotencyKey,
    });
    return { providerRefundId: refund.id, status: mapStripeRefundStatus(refund.status) };
  }
  const refund = await paystack<{ id: number | string; status?: string }>("/refund", {
    method: "POST", body: { transaction: input.paymentReference, amount: input.amountKobo },
  });
  return { providerRefundId: String(refund.id), status: mapPaystackRefundStatus(refund.status) };
}

export async function fetchProviderRefundStatus(provider: PaymentProvider, providerRefundId: string) {
  if (provider === "stripe") {
    const refund = await stripe<{ status?: string }>(`/refunds/${encodeURIComponent(providerRefundId)}`, { method: "GET" });
    return mapStripeRefundStatus(refund.status);
  }
  const refund = await paystack<{ status?: string }>(`/refund/${encodeURIComponent(providerRefundId)}`);
  return mapPaystackRefundStatus(refund.status);
}

export const isPaystackConfigured = () => Boolean(ENV.paystackSecretKey);

export async function listNigerianBanks() {
  const banks = await paystack<Array<{ name: string; code: string; active?: boolean }>>("/bank?country=nigeria&currency=NGN&perPage=200");
  return banks.filter(bank => bank.active !== false).map(bank => ({ name: bank.name, code: bank.code }));
}

/** Confirms the account exists and returns the name the bank holds for it. */
export async function resolveBankAccount(accountNumber: string, bankCode: string) {
  const data = await paystack<{ account_name: string }>(`/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`);
  return data.account_name;
}

/** Registers the account with Paystack so automated transfers can be added later without re-collecting details. */
export async function createTransferRecipient(input: { accountName: string; accountNumber: string; bankCode: string }) {
  const data = await paystack<{ recipient_code: string }>("/transferrecipient", {
    method: "POST",
    body: { type: "nuban", name: input.accountName, account_number: input.accountNumber, bank_code: input.bankCode, currency: "NGN" },
  });
  return data.recipient_code;
}
