import * as db from "../db";
import { checkProviderPayment, PAYMENT_PROVIDER_LABELS } from "./provider";

export class ReconcileError extends Error {
  constructor(public code: "NOT_FOUND" | "CONFLICT" | "PRECONDITION_FAILED", message: string) {
    super(message);
  }
}

/**
 * Asks the provider for a pending payment's state and applies it (paid, or failed with stock released).
 * Shared by the admin "Verify with provider" action and the abandoned-checkout sweep (actorUserId absent).
 */
export async function reconcilePendingPayment(reference: string, actorUserId?: number) {
  const record = await db.getPaymentByReference(reference);
  if (!record) throw new ReconcileError("NOT_FOUND", "Payment reference was not found.");
  if (record.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(record.order.status)) {
    return { status: "paid" as const, orderReference: record.order.reference };
  }
  if (record.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
  if (record.payment.status !== "pending" || record.order.status !== "pending_payment") {
    throw new ReconcileError("CONFLICT", "This payment is no longer pending and needs manual review.");
  }

  const { provider, stripeSessionId } = db.paymentProviderOf(record);
  const label = PAYMENT_PROVIDER_LABELS[provider];
  let check;
  try {
    check = await checkProviderPayment({ reference: record.payment.reference, provider, stripeSessionId });
  } catch {
    throw new ReconcileError("PRECONDITION_FAILED", `${label} status could not be retrieved. No payment or inventory state was changed.`);
  }
  const outcome = check.outcome;
  if (outcome === "mismatch") {
    throw new ReconcileError("CONFLICT", `${label} reference, amount or NGN currency does not match. No state was changed; escalate this payment for review.`);
  }
  if (check.outcome === "success") {
    const result = await db.markPaymentSucceeded({
      reference: record.payment.reference,
      amountKobo: check.amountKobo,
      currency: check.currency,
      providerTransactionId: check.providerTransactionId,
      actorUserId: actorUserId,
    });
    if (!result.success) {
      const current = await db.getPaymentByReference(record.payment.reference);
      if (current?.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(current.order.status)) {
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (current?.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
      throw new ReconcileError("CONFLICT", "Payment could not be reconciled automatically; review the audit trail.");
    }
    return { status: "paid" as const, orderReference: record.order.reference };
  }
  if (outcome === "failed") {
    const released = await db.markPaymentFailed(record.payment.reference, actorUserId);
    if (!released) {
      const current = await db.getPaymentByReference(record.payment.reference);
      if (current?.payment.status === "succeeded" && ["paid", "partially_fulfilled", "fulfilled"].includes(current.order.status)) {
        return { status: "paid" as const, orderReference: record.order.reference };
      }
      if (current?.payment.status === "failed") return { status: "failed" as const, orderReference: record.order.reference };
      throw new ReconcileError("CONFLICT", "Payment changed while reconciliation was running. Refresh and inspect the order.");
    }
    return { status: "failed" as const, orderReference: record.order.reference };
  }
  return { status: "pending" as const, orderReference: record.order.reference };
}
