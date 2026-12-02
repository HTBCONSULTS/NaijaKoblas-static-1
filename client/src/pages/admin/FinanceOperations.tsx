import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import { money } from "@/store";

const naira = (kobo: number) => money(kobo / 100);
const formatDate = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

/** Full or partial refund against the original payment (PAY-10). */
export function RefundPanel() {
  const [reference, setReference] = useState("");
  const [lookup, setLookup] = useState<string | null>(null);
  const order = trpc.admin.finance.orderForRefund.useQuery({ orderReference: lookup ?? "" }, { enabled: Boolean(lookup), retry: false });
  const [target, setTarget] = useState<string>("order");
  const [confirming, setConfirming] = useState(false);
  const refund = trpc.admin.finance.createRefund.useMutation({ onSuccess: () => { setConfirming(false); void order.refetch(); } });
  const refresh = trpc.admin.finance.refreshRefund.useMutation({ onSuccess: () => void order.refetch() });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!order.data) return;
    if (!confirming) { setConfirming(true); return; }
    const form = new FormData(event.currentTarget);
    refund.mutate({
      orderReference: order.data.orderReference,
      orderItemId: target === "order" ? null : Number(target),
      amountKobo: Math.round(Number(form.get("amount")) * 100),
      reason: String(form.get("reason") ?? ""),
    });
  };
  const selectedItem = order.data?.items.find(item => String(item.id) === target);

  return <section style={{ marginTop: 36 }}>
    <h3>Refunds</h3>
    <form className="form-grid" onSubmit={event => { event.preventDefault(); setConfirming(false); setLookup(reference.trim()); }}>
      <label className="form-field"><span>Order reference</span><input value={reference} onChange={event => setReference(event.target.value)} required placeholder="NK-…" /></label>
      <div className="form-field" style={{ alignSelf: "end" }}><button className="button button--outline" type="submit">Find order</button></div>
    </form>
    {order.error && <p className="portal-error">{order.error.message}</p>}
    {order.data && <div className="review-detail">
      <dl>
        <dt>Order</dt><dd>{order.data.orderReference} · {order.data.customerEmail} · {order.data.orderStatus}</dd>
        <dt>Paid</dt><dd>{naira(order.data.totalKobo)} (shipping {naira(order.data.shippingKobo)}) · payment {order.data.paymentStatus}</dd>
        <dt>Still refundable</dt><dd>{naira(order.data.refundableKobo)}</dd>
        <dt>Items</dt><dd>{order.data.items.map(item => `${item.name} × ${item.quantity}: ${naira(item.lineTotalKobo)} (${item.store ?? "seller"}${item.settlementStatus ? `, earnings ${item.settlementStatus.replace(/_/g, " ")}` : ""})`).join("\n")}</dd>
      </dl>
      {order.data.refunds.length > 0 && <div><h4>Refund history</h4><ol>{order.data.refunds.map(item => <li key={item.id}>
        {formatDate(item.createdAt)} · {naira(item.amountKobo)} · {item.status} · {item.reason}
        {item.status === "processing" && <> · <button type="button" className="text-link" onClick={() => refresh.mutate({ refundId: item.id })} disabled={refresh.isPending}>check status</button></>}
      </li>)}</ol></div>}
      {order.data.refundableKobo > 0 && <form className="form-grid" onSubmit={submit}>
        <label className="form-field"><span>Refund for</span><select value={target} onChange={event => { setTarget(event.target.value); setConfirming(false); }}>
          <option value="order">Whole order or shipping (no seller line)</option>
          {order.data.items.map(item => <option key={item.id} value={item.id}>{item.name} × {item.quantity} ({naira(item.lineTotalKobo)})</option>)}
        </select></label>
        <label className="form-field"><span>Amount (₦)</span><input name="amount" type="number" min={0.01} step={0.01} required
          max={(selectedItem ? Math.min(selectedItem.lineTotalKobo, order.data.refundableKobo) : order.data.refundableKobo) / 100}
          defaultValue={(selectedItem ? Math.min(selectedItem.lineTotalKobo, order.data.refundableKobo) : order.data.refundableKobo) / 100} key={target} onChange={() => setConfirming(false)} /></label>
        <label className="form-field form-field--wide"><span>Reason (recorded and kept with the refund)</span><input name="reason" required minLength={5} maxLength={1000} /></label>
        <div className="form-field--wide">
          {confirming && <p className="portal-note" role="status">This sends real money back to the customer's original payment method through the payment provider. Click again to confirm.</p>}
          <button className="button button--dark" type="submit" disabled={refund.isPending}>{refund.isPending ? "Refunding…" : confirming ? "Confirm refund" : "Refund"}</button>
          {refund.error && <p className="portal-error" role="alert">{refund.error.message}</p>}
          {refund.data && <p className="form-success" role="status">Refund {refund.data.status === "succeeded" ? "completed" : "submitted; the provider is processing it"}.</p>}
        </div>
      </form>}
    </div>}
  </section>;
}

/** Eligible seller earnings and recording a payout made by bank transfer (US-PAY-05). */
export function PayoutsPanel() {
  const balances = trpc.admin.finance.sellerBalances.useQuery(undefined, { retry: false });
  const [payingId, setPayingId] = useState<number | null>(null);
  const record = trpc.admin.finance.recordPayout.useMutation({ onSuccess: () => { setPayingId(null); void balances.refetch(); } });
  const amount = (byStatus: Record<string, { totalKobo: number; lines: number }>, key: string) => byStatus[key]?.totalKobo ?? 0;
  return <section style={{ marginTop: 36 }}>
    <h3>Seller payouts</h3>
    <p className="portal-note">Earnings become payable once the item is delivered and the hold period has passed (7 days unless changed by HTB). Send the transfer from the NaijaKoblas bank or Paystack dashboard, then record it here with its reference.</p>
    {balances.isLoading ? <p className="portal-loading-copy">Loading…</p> : balances.error ? <p className="portal-error">Balances are unavailable.</p>
      : balances.data?.length ? <div className="portal-list">{balances.data.map(seller => <article className="portal-row" key={seller.sellerUserId} style={{ display: "block" }}>
        <h3>{seller.store}</h3>
        <p>Ready to pay: <strong>{naira(amount(seller.byStatus, "eligible"))}</strong> · awaiting delivery/hold {naira(amount(seller.byStatus, "pending_eligibility"))} · on hold {naira(amount(seller.byStatus, "on_hold"))} · paid out {naira(amount(seller.byStatus, "settled"))}</p>
        <small>{seller.bank ? `${seller.bank.bankName} · ${seller.bank.accountNumber} · ${seller.bank.accountName}` : "No verified bank account yet"}</small>
        {amount(seller.byStatus, "eligible") > 0 && seller.bank && (payingId === seller.sellerUserId
          ? <form className="form-grid" style={{ marginTop: 10 }} onSubmit={event => { event.preventDefault(); record.mutate({ sellerUserId: seller.sellerUserId, transferReference: String(new FormData(event.currentTarget).get("ref") ?? "") }); }}>
            <label className="form-field"><span>Transfer reference for {naira(amount(seller.byStatus, "eligible"))}</span><input name="ref" required minLength={4} maxLength={120} /></label>
            <div className="form-field" style={{ alignSelf: "end" }}><button className="button button--dark" type="submit" disabled={record.isPending}>Record payout</button> <button className="button button--outline" type="button" onClick={() => setPayingId(null)}>Cancel</button></div>
          </form>
          : <div style={{ marginTop: 10 }}><button className="button button--outline" type="button" onClick={() => setPayingId(seller.sellerUserId)}>I've paid this seller</button></div>)}
      </article>)}</div>
      : <p className="portal-note">No seller earnings yet.</p>}
    {record.error && <p className="portal-error" role="alert">{record.error.message}</p>}
  </section>;
}

/** Orders, payments, commission, refunds and payouts cross-checked (PAY-11, US-PAY-07). */
export function ReconciliationPanel() {
  const report = trpc.admin.finance.reconciliation.useQuery(undefined, { retry: false });
  return <section style={{ marginTop: 36 }}>
    <h3>Reconciliation</h3>
    {report.isLoading ? <p className="portal-loading-copy">Checking…</p> : report.error ? <p className="portal-error">The reconciliation check failed to run.</p>
      : <>
        <p className="portal-note">Checked {formatDate(report.data!.checkedAt)}. <button type="button" className="text-link" onClick={() => void report.refetch()}>Run again</button></p>
        {report.data!.issues.length
          ? <div className="portal-list">{report.data!.issues.map((issue, index) => <article className="portal-row" key={index}><div><span className="status-label status-label--rejected">needs review</span><h3>{issue.type}</h3><p>{issue.orderReference ? `Order ${issue.orderReference} · ` : ""}{issue.detail}</p></div></article>)}</div>
          : <p className="form-success">Everything matches: orders, payments, commission, refunds and payouts.</p>}
      </>}
  </section>;
}
