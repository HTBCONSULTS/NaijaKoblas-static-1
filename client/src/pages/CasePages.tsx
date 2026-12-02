import { useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { CaseThread, caseStatusLabel } from "@/components/store/CaseThread";

/** The customer's (or artisan's) view of one case (US-POL-03, US-LOG-05). */
export function CaseDetailPage() {
  const [, params] = useRoute("/account/cases/:caseId");
  const caseId = Number(params?.caseId);
  return <main><section className="portal-shell container-wide artisan-apply">
    <Link href="/account/cases" className="text-link"><ArrowLeft size={15} /> All my cases</Link>
    <div className="portal-header"><div><span className="eyebrow">Support case</span><h1>Your case.</h1><p>Our team reviews every case and replies here. You'll also get a notification when something changes.</p></div></div>
    {Number.isSafeInteger(caseId) && caseId > 0 ? <CaseThread caseId={caseId} /> : <p className="portal-error">Case not found.</p>}
  </section></main>;
}

export function MyCasesPage() {
  const cases = trpc.cases.mine.useQuery(undefined, { retry: false });
  return <main><section className="portal-shell container-wide artisan-apply">
    <Link href="/account" className="text-link"><ArrowLeft size={15} /> Back to my account</Link>
    <div className="portal-header"><div><span className="eyebrow">Returns, refunds and complaints</span><h1>My cases.</h1><p>To start a new case, open the order from your account and choose "Report a problem".</p></div></div>
    {cases.isLoading ? <p>Loading…</p> : cases.error ? <p className="portal-error">Your cases are unavailable right now.</p>
      : cases.data?.length ? <div className="portal-list">{cases.data.map(row => <article className="portal-row" key={row.id}><div>
        <span className={`status-label status-label--${row.status === "resolved" || row.status === "closed" ? "approved" : "pending"}`}>{caseStatusLabel(row.status)}</span>
        <h3>{row.subject}</h3><p>{row.reference} · updated {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(row.updatedAt))}</p></div>
        <div className="portal-row-actions"><Link className="button button--outline" href={`/account/cases/${row.id}`}>Open <ArrowRight size={15} /></Link></div></article>)}</div>
      : <p className="portal-note">You have no cases.</p>}
  </section></main>;
}

/** "Report a problem" on a paid order: return, refund, delivery problem or complaint, against one item or the whole order. */
export function OpenCaseForm({ orderReference, items }: { orderReference: string; items: Array<{ id: number; name: string; quantity: number }> }) {
  const [, navigate] = useLocation();
  const [showing, setShowing] = useState(false);
  const open = trpc.cases.open.useMutation({ onSuccess: result => navigate(`/account/cases/${result.caseId}`) });
  if (!showing) return <button type="button" className="button button--outline" onClick={() => setShowing(true)}>Report a problem or request a return</button>;
  return <form className="form-grid review-detail" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const item = String(form.get("item") ?? "");
    open.mutate({
      type: String(form.get("type")) as "return" | "refund" | "delivery_problem" | "complaint",
      orderReference, orderItemId: item ? Number(item) : null, description: String(form.get("description") ?? ""),
    });
  }}>
    <label className="form-field"><span>What happened?</span><select name="type" required defaultValue="">
      <option value="" disabled>Choose one</option>
      <option value="delivery_problem">Not delivered, late or damaged in delivery</option>
      <option value="return">I want to return an item</option>
      <option value="refund">I want a refund</option>
      <option value="complaint">Another problem or complaint</option>
    </select></label>
    <label className="form-field"><span>Which item?</span><select name="item" defaultValue={items.length === 1 ? String(items[0]!.id) : ""}>
      <option value="">The whole order</option>
      {items.map(item => <option key={item.id} value={item.id}>{item.name} × {item.quantity}</option>)}
    </select></label>
    <label className="form-field form-field--wide"><span>Tell us what's wrong (you can add photos on the next screen)</span><textarea name="description" required minLength={20} maxLength={4000} rows={4} /></label>
    <div className="form-field--wide">
      <button className="button button--dark" type="submit" disabled={open.isPending}>{open.isPending ? "Sending…" : "Open case"}</button> <button className="button button--outline" type="button" onClick={() => setShowing(false)}>Cancel</button>
      <p className="portal-note">Return and refund eligibility follows the NaijaKoblas returns policy and the law; our team reviews every case.</p>
      {open.error && <p className="portal-error" role="alert">{open.error.message}</p>}
    </div>
  </form>;
}

/** Product page link to report a listing that may break the prohibited products policy (POL-11). */
export function ReportListingLink({ productId }: { productId: string }) {
  const auth = trpc.auth.me.useQuery(undefined, { retry: false });
  const [showing, setShowing] = useState(false);
  const report = trpc.cases.reportListing.useMutation();
  if (report.data) return <p className="portal-note" role="status">Thank you. Our team will review this listing (reference {report.data.reference}).</p>;
  if (!showing) return <button type="button" className="text-link" onClick={() => setShowing(true)} style={{ fontSize: 12 }}>Report this listing</button>;
  if (!auth.data) return <p className="portal-note"><Link href={`/login?returnTo=${encodeURIComponent(`/products/${productId}`)}`} className="text-link">Sign in</Link> to report a listing.</p>;
  return <form onSubmit={event => { event.preventDefault(); report.mutate({ productId, description: String(new FormData(event.currentTarget).get("why") ?? "") }); }} style={{ marginTop: 8 }}>
    <textarea name="why" required minLength={10} maxLength={2000} rows={3} placeholder="Why should we review this listing?" aria-label="Why should we review this listing?" style={{ width: "100%" }} />
    <button className="button button--outline" type="submit" disabled={report.isPending}>Send report</button>
    {report.error && <p className="form-error" role="alert">{report.error.message}</p>}
  </form>;
}
