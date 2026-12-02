import { useState } from "react";
import { trpc } from "@/lib/trpc";

const formatDate = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(value));

/** Personal data rights requests, tracked to a response target (POL-13, US-POL-06). */
export function AdminPrivacyPage() {
  const requests = trpc.staff.dataRequests.useQuery(undefined, { retry: false });
  const update = trpc.staff.updateDataRequest.useMutation({ onSuccess: () => void requests.refetch() });
  const [responses, setResponses] = useState<Record<number, string>>({});
  return <section className="admin-workspace-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Privacy</span><h2>Personal data requests</h2>
      <p>Requests from signed-in customers and sellers. Customers can download a copy of their data themselves from their account. The due date is a 30-day planning target until legal advice confirms the timelines. Every change is in the audit log.</p></div></div>
    {requests.isLoading ? <p className="portal-loading-copy">Loading…</p> : requests.error ? <p className="portal-error">Requests are unavailable.</p>
      : requests.data?.length ? <div className="portal-list">{requests.data.map(request => {
        const open = request.status === "received" || request.status === "in_progress";
        const overdue = open && new Date(request.dueAt) < new Date();
        return <article className="portal-row" key={request.id} style={{ display: "block" }}>
          <span className={`status-label status-label--${overdue ? "rejected" : open ? "pending" : "approved"}`}>{overdue ? "overdue" : request.status.replace("_", " ")}</span>
          <h3>PR-{request.id} · {request.typeLabel}</h3>
          <p>{request.email} · received {formatDate(request.createdAt)} · due {formatDate(request.dueAt)}</p>
          <small style={{ whiteSpace: "pre-wrap" }}>{request.details}</small>
          {request.response && <p className="portal-note">Response: {request.response}</p>}
          {open && <div style={{ marginTop: 10 }}>
            <textarea value={responses[request.id] ?? ""} onChange={event => setResponses(current => ({ ...current, [request.id]: event.target.value }))} placeholder="What was done (sent to the person when completed or rejected)" aria-label="Response" style={{ width: "100%", minHeight: 70 }} />
            <div className="portal-row-actions" style={{ marginTop: 8 }}>
              {request.status === "received" && <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ id: request.id, status: "in_progress" })}>Start</button>}
              <button className="button button--dark" type="button" disabled={update.isPending} onClick={() => update.mutate({ id: request.id, status: "completed", response: responses[request.id] })}>Complete</button>
              <button className="button button--outline" type="button" disabled={update.isPending} onClick={() => update.mutate({ id: request.id, status: "rejected", response: responses[request.id] })}>Reject</button>
            </div>
          </div>}
        </article>;
      })}</div> : <p className="portal-note">No requests yet.</p>}
    {update.error && <p className="portal-error" role="alert">{update.error.message}</p>}
  </section>;
}
