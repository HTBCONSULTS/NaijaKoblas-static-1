import { useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { CaseThread, caseStatusLabel } from "@/components/store/CaseThread";

const filters = [["active", "Active"], ["open", "Open"], ["awaiting_artisan", "Waiting for artisan"], ["awaiting_customer", "Waiting for customer"], ["under_review", "Under review"], ["resolved", "Resolved"], ["closed", "Closed"]] as const;
const outcomes = [["refund", "Full refund"], ["partial_refund", "Partial refund"], ["replacement", "Replacement"], ["repair", "Repair"], ["return_shipment", "Item returned to artisan"], ["listing_removed", "Listing removed"], ["no_action", "No action needed"], ["other", "Other"]] as const;

/** Returns, refunds, complaints, delivery problems, prohibited listings and chargebacks (US-POL-04). */
export function AdminCasesPage() {
  const [status, setStatus] = useState<(typeof filters)[number][0]>("active");
  const [openId, setOpenId] = useState<number | null>(null);
  const cases = trpc.staff.cases.useQuery({ status }, { retry: false });
  return <section className="admin-workspace-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Marketplace policies</span><h2>Cases</h2>
      <p>Every case has a reference, a full history and a recorded outcome. Oldest-updated first, so nothing waits too long. Refunds are issued from Finance; record the outcome here.</p></div></div>
    <div className="review-counts" role="group" aria-label="Filter cases">{filters.map(([key, label]) => <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>{label}</button>)}</div>
    {cases.isLoading ? <p className="portal-loading-copy">Loading…</p> : cases.error ? <p className="portal-error">Cases are unavailable.</p>
      : cases.data?.length ? <div className="portal-list">{cases.data.map(row => <article className="portal-row" key={row.id} style={{ display: "block" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><div>
          <span className={`status-label status-label--${row.status === "resolved" || row.status === "closed" ? "approved" : row.type === "chargeback" || row.type === "prohibited_item" ? "rejected" : "pending"}`}>{caseStatusLabel(row.status)}</span>
          <h3>{row.subject}</h3><p>{row.reference} · {row.typeLabel} · updated {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(row.updatedAt))}{row.assignee ? ` · ${row.assignee}` : " · unassigned"}</p></div>
          <div className="portal-row-actions"><button className="button button--outline" type="button" onClick={() => setOpenId(openId === row.id ? null : row.id)}>{openId === row.id ? "Close" : "Open"}</button></div></div>
        {openId === row.id && <><CaseThread caseId={row.id} staff /><CaseControls caseId={row.id} onChanged={() => void cases.refetch()} /></>}
      </article>)}</div> : <p className="portal-note">No cases in this view.</p>}
    <FailedDeliveryForm onCreated={() => void cases.refetch()} />
  </section>;
}

function CaseControls({ caseId, onChanged }: { caseId: number; onChanged: () => void }) {
  const utils = trpc.useUtils();
  const update = trpc.staff.updateCase.useMutation({ onSuccess: () => { onChanged(); void utils.cases.detail.invalidate({ caseId }); } });
  const [outcome, setOutcome] = useState<(typeof outcomes)[number][0] | "">("");
  const [note, setNote] = useState("");
  return <div className="review-detail" style={{ marginTop: 8 }}>
    <div className="portal-row-actions">
      <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ caseId, assignToMe: true })}>Assign to me</button>
      <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ caseId, status: "awaiting_artisan" })}>Ask the artisan</button>
      <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ caseId, status: "under_review" })}>Under review</button>
      <Link className="button button--outline" href="/admin/finance">Issue a refund in Finance</Link>
    </div>
    <h4 style={{ marginTop: 12 }}>Resolve</h4>
    <div className="form-grid">
      <label className="form-field"><span>Outcome</span><select value={outcome} onChange={event => setOutcome(event.target.value as typeof outcome)}><option value="" disabled>Choose</option>{outcomes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="form-field form-field--wide"><span>Resolution (sent to the customer)</span><textarea value={note} onChange={event => setNote(event.target.value)} rows={3} maxLength={2000} /></label>
    </div>
    <div className="portal-row-actions"><button className="button button--dark" type="button" disabled={update.isPending || !outcome || note.trim().length < 5} onClick={() => outcome && update.mutate({ caseId, status: "resolved", outcome, resolutionNote: note.trim() })}>Resolve case</button>
      <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ caseId, status: "closed" })}>Close without outcome</button></div>
    {update.error && <p className="portal-error" role="alert">{update.error.message}</p>}
  </div>;
}

/** Record a failed delivery or return shipment reported by a courier (LOG-12). */
function FailedDeliveryForm({ onCreated }: { onCreated: () => void }) {
  const create = trpc.staff.openFailedDelivery.useMutation({ onSuccess: onCreated });
  return <details style={{ marginTop: 28 }}><summary className="text-link">Record a failed delivery</summary>
    <form className="form-grid" style={{ marginTop: 10 }} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      create.mutate({ orderReference: String(form.get("ref") ?? ""), orderItemId: null, description: String(form.get("what") ?? "") });
    }}>
      <label className="form-field"><span>Order reference</span><input name="ref" required /></label>
      <label className="form-field form-field--wide"><span>What happened (courier notes, return shipment)</span><textarea name="what" required minLength={10} rows={3} /></label>
      <div className="form-field--wide"><button className="button button--dark" type="submit" disabled={create.isPending}>Open case</button>
        {create.data && <span className="form-success"> Opened {create.data.reference}.</span>}
        {create.error && <p className="portal-error" role="alert">{create.error.message}</p>}</div>
    </form></details>;
}
