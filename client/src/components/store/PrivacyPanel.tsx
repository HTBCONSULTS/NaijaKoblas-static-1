import { useState } from "react";
import { trpc } from "@/lib/trpc";

const types = [["access", "Send me a copy of my data"], ["correction", "Correct my data"], ["deletion", "Delete my data"], ["objection", "Object to or restrict how my data is used"], ["other", "Other privacy request"]] as const;

/** "Your data" on the account page (POL-13, US-POL-06): instant download plus tracked requests. */
export function PrivacyPanel() {
  const requests = trpc.privacy.myDataRequests.useQuery(undefined, { retry: false });
  const submit = trpc.privacy.submitDataRequest.useMutation({ onSuccess: () => { setShowForm(false); void requests.refetch(); } });
  const exportData = trpc.privacy.exportMyData.useMutation({
    onSuccess: data => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "naijakoblas-my-data.json";
      link.click();
      URL.revokeObjectURL(url);
    },
  });
  const [showForm, setShowForm] = useState(false);
  return <section className="portal-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Privacy</span><h2>Your data</h2></div></div>
    <p className="portal-note">Download everything we hold about your account, or ask us to correct or delete it. Some records (such as paid orders) may have to be kept for legal and tax reasons; we'll explain if so.</p>
    <div className="portal-row-actions" style={{ justifyContent: "flex-start", marginTop: 10 }}>
      <button className="button button--outline" type="button" disabled={exportData.isPending} onClick={() => exportData.mutate()}>{exportData.isPending ? "Preparing…" : "Download my data"}</button>
      {!showForm && <button className="button button--outline" type="button" onClick={() => setShowForm(true)}>Make a privacy request</button>}
    </div>
    {exportData.error && <p className="portal-error">{exportData.error.message}</p>}
    {showForm && <form className="form-grid" style={{ marginTop: 14 }} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      submit.mutate({ type: String(form.get("type")) as (typeof types)[number][0], details: String(form.get("details") ?? "") });
    }}>
      <label className="form-field"><span>Request</span><select name="type" required defaultValue="">{[<option key="" value="" disabled>Choose</option>, ...types.map(([key, label]) => <option key={key} value={key}>{label}</option>)]}</select></label>
      <label className="form-field form-field--wide"><span>Details</span><textarea name="details" required minLength={10} maxLength={4000} rows={3} /></label>
      <div className="form-field--wide"><button className="button button--dark" type="submit" disabled={submit.isPending}>Send request</button> <button className="button button--outline" type="button" onClick={() => setShowForm(false)}>Cancel</button>
        {submit.error && <p className="portal-error" role="alert">{submit.error.message}</p>}</div>
    </form>}
    {requests.data && requests.data.length > 0 && <div className="portal-list" style={{ marginTop: 14 }}>{requests.data.map(request => <article className="portal-row" key={request.id}><div>
      <span className={`status-label status-label--${request.status === "completed" ? "approved" : request.status === "rejected" ? "rejected" : "pending"}`}>{request.status.replace("_", " ")}</span>
      <h3>PR-{request.id} · {types.find(([key]) => key === request.type)?.[1] ?? request.type}</h3>
      <p>Sent {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(request.createdAt))}</p>
      {request.response && <small>{request.response}</small>}</div></article>)}</div>}
  </section>;
}
