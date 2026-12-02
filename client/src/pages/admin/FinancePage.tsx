import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { money } from "@/store";
import { PayoutsPanel, ReconciliationPanel, RefundPanel } from "./FinanceOperations";

const settlementLabels: Record<string, string> = {
  pending_eligibility: "Awaiting eligibility", eligible: "Ready to pay out", on_hold: "On hold", processing: "Payout in progress",
  settled: "Paid out", failed: "Payout failed", reversed: "Reversed",
};
const percent = (bps: number) => `${(bps / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 })}%`;
const formatDate = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

/** Commission setting (US-PAY-04) and the marketplace earnings ledger (PAY-05/07/08). */
export function AdminFinancePage() {
  const overview = trpc.admin.finance.overview.useQuery(undefined, { retry: false });
  const [confirming, setConfirming] = useState<number | null>(null);
  const setRate = trpc.admin.finance.setCommissionRate.useMutation({ onSuccess: () => { setConfirming(null); void overview.refetch(); } });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rateBps = Math.round(Number(form.get("rate")) * 100);
    if (confirming !== rateBps) { setConfirming(rateBps); return; }
    setRate.mutate({ rateBps, note: String(form.get("note") ?? "").trim() || null });
  };

  if (overview.isLoading) return <p className="portal-loading-copy">Loading finance…</p>;
  if (overview.error || !overview.data) return <p className="portal-error">Finance records are temporarily unavailable.</p>;
  const { currentRule, rules, totals, entries } = overview.data;

  return <section className="admin-workspace-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Marketplace finance</span><h2>Commission and earnings</h2>
      <p>Commission is taken on product value (shipping excluded) at the rate in force when the customer placed the order. Changing the rate affects new orders only. Seller earnings are recorded when payment is verified.</p></div></div>
    {!currentRule && <p className="portal-error" role="alert">No commission rate is set, so new orders currently record 0% commission. Set the approved rate below.</p>}
    <div className="admin-ops-stat-grid">
      <article className="portal-card admin-ops-stat-card"><span>Current rate</span><strong>{currentRule ? percent(currentRule.rateBps) : "Not set"}</strong><small>{currentRule ? `Since ${formatDate(currentRule.effectiveFrom)}` : "Applies to new orders"}</small></article>
      <article className="portal-card admin-ops-stat-card"><span>Gross sales</span><strong>{money(totals.grossKobo / 100)}</strong><small>Paid order lines</small></article>
      <article className="portal-card admin-ops-stat-card"><span>Platform commission</span><strong>{money(totals.commissionKobo / 100)}</strong><small>Gross platform revenue before fees</small></article>
      <article className="portal-card admin-ops-stat-card"><span>Owed to sellers</span><strong>{money((totals.netKobo - (totals.byStatus.settled ?? 0)) / 100)}</strong><small>Earnings not yet paid out</small></article>
    </div>

    <form onSubmit={submit} className="form-grid" style={{ marginTop: 28 }}>
      <label className="form-field"><span>New commission rate (%)</span><input name="rate" type="number" required min={0} max={50} step={0.01} defaultValue={currentRule ? currentRule.rateBps / 100 : ""} onChange={() => setConfirming(null)} /></label>
      <label className="form-field"><span>Reason or approval reference</span><input name="note" maxLength={500} placeholder="e.g. Approved by HTB, decision log ref" /></label>
      <div className="form-field--wide">
        {confirming !== null && <p className="portal-note" role="status">New orders from now on will record {percent(confirming)} commission. Existing orders keep their rate. Click again to confirm.</p>}
        <button className="button button--dark" type="submit" disabled={setRate.isPending}>{setRate.isPending ? "Saving…" : confirming !== null ? "Confirm new rate" : "Set commission rate"}</button>
        {setRate.error && <p className="portal-error" role="alert">{setRate.error.message}</p>}
      </div>
    </form>

    <h3 style={{ marginTop: 32 }}>Rate history</h3>
    {rules.length ? <div className="portal-list">{rules.map(rule => <article className="portal-row" key={rule.id}><div><h3>{percent(rule.rateBps)}</h3>
      <p>From {formatDate(rule.effectiveFrom)}{rule.createdBy ? ` · set by ${rule.createdBy}` : ""}{rule.note ? ` · ${rule.note}` : ""}</p></div></article>)}</div>
      : <p className="portal-note">No rate set yet.</p>}

    <h3 style={{ marginTop: 32 }}>Seller earnings ledger</h3>
    {entries.length ? <div className="portal-list">{entries.map(entry => <article className="portal-row" key={entry.id}><div>
      <span className={`status-label status-label--${entry.settlementStatus === "settled" ? "approved" : "pending"}`}>{settlementLabels[entry.settlementStatus] ?? entry.settlementStatus}</span>
      <h3>{entry.store ?? "Seller"} · {entry.itemName} × {entry.quantity}</h3>
      <p>Order {entry.orderReference} · {formatDate(entry.createdAt)}</p>
      <small>Sale {money(entry.grossKobo / 100)} · commission {money(entry.commissionKobo / 100)} · seller earns {money(entry.amountKobo / 100)}</small>
    </div></article>)}</div>
      : <p className="portal-note">No paid order lines yet.</p>}
    <PayoutsPanel />
    <RefundPanel />
    <ReconciliationPanel />
  </section>;
}
