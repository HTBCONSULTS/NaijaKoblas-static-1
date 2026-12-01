import { useMemo, useState } from "react";
import { BadgeCheck, ChevronDown, ChevronUp } from "lucide-react";
import { trpc } from "@/lib/trpc";

type Filter = "in_review" | "info_requested" | "approved" | "suspended" | "rejected" | "draft" | "all";
const filters: Array<[Filter, string]> = [
  ["in_review", "Awaiting review"], ["info_requested", "Info requested"], ["approved", "Active"],
  ["suspended", "Suspended"], ["rejected", "Rejected"], ["draft", "Drafts"], ["all", "All"],
];
const stageLabels: Record<string, string> = {
  draft: "draft", in_review: "awaiting review", info_requested: "info requested", approved: "active", rejected: "rejected", suspended: "suspended",
};
const eventLabels: Record<string, string> = {
  seller_access_requested: "Requested seller access (one-click, legacy)",
  seller_application_submitted: "Submitted application (legacy form)",
  artisan_application_saved: "Saved application details",
  artisan_application_submitted: "Submitted for review",
  artisan_info_requested: "Reviewer requested more information",
  seller_application_status_changed: "Decision recorded",
};

function formatDate(value: string | Date) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

/** Verification queue for staff and administrators: search, status counts, evidence and recorded decisions. */
export function SellerApplicationsReview() {
  const [filter, setFilter] = useState<Filter>("in_review");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  // shortcut: loads every application and filters in the browser; move filtering to the server past a few thousand sellers.
  const all = trpc.staff.sellerApplications.useQuery(undefined, { retry: false });
  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const row of all.data ?? []) result[row.stage] = (result[row.stage] ?? 0) + 1;
    return result;
  }, [all.data]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (all.data ?? []).filter(row => (filter === "all" || row.stage === filter) && (!term || [
      row.reference, row.application.businessName, row.application.legalName, row.applicant.email ?? "", row.application.email, row.application.city, row.profile?.state ?? "",
    ].some(value => value.toLowerCase().includes(term))));
  }, [all.data, filter, search]);

  if (all.isLoading) return <p className="portal-loading-copy">Loading seller applications…</p>;
  if (all.error) return <p className="portal-error">Seller applications are temporarily unavailable.</p>;

  return <div>
    <div className="review-counts" role="group" aria-label="Filter by status">
      {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
        {label} ({key === "all" ? all.data?.length ?? 0 : counts[key] ?? 0})
      </button>)}
    </div>
    <input className="review-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email, reference, city or state" aria-label="Search seller applications" />
    {rows.length ? <div className="portal-list">{rows.map(row => <article className="portal-row" key={row.application.id} style={{ display: "block" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div><span className={`status-label status-label--${row.application.status}`}>{stageLabels[row.stage] ?? row.stage}</span>
          <h3>{row.application.businessName}</h3>
          <p>{row.reference} · {row.applicant.email ?? row.application.email} · {row.application.city}{row.profile?.state ? `, ${row.profile.state}` : ""}</p>
          {row.application.reviewNote && <small>{row.application.reviewNote}</small>}</div>
        <div className="portal-row-actions"><button className="button button--outline" type="button" aria-expanded={openId === row.application.id} onClick={() => setOpenId(openId === row.application.id ? null : row.application.id)}>
          {openId === row.application.id ? <><ChevronUp size={15} /> Close</> : <><ChevronDown size={15} /> Review</>}</button></div>
      </div>
      {openId === row.application.id && <ApplicationDetail applicationId={row.application.id} onDecided={() => void all.refetch()} />}
    </article>)}</div>
      : <div className="portal-card portal-empty"><BadgeCheck size={24} /><h3>Nothing here</h3><p>{search ? "No applications match your search." : "No applications in this status."}</p></div>}
  </div>;
}

function ApplicationDetail({ applicationId, onDecided }: { applicationId: number; onDecided: () => void }) {
  const utils = trpc.useUtils();
  const detail = trpc.staff.applicationDetail.useQuery({ applicationId }, { retry: false, staleTime: 0 });
  const [note, setNote] = useState("");
  const done = () => { setNote(""); void utils.staff.applicationDetail.invalidate({ applicationId }); onDecided(); };
  const review = trpc.staff.reviewSellerApplication.useMutation({ onSuccess: done });
  const requestInfo = trpc.staff.requestApplicationInfo.useMutation({ onSuccess: done });
  if (detail.isLoading) return <p className="portal-loading-copy">Loading application…</p>;
  if (detail.error || !detail.data) return <p className="portal-error">{detail.error?.message ?? "Application not found."}</p>;
  const { application: app, profile, evidence, agreements, history, stage } = detail.data;
  const busy = review.isPending || requestInfo.isPending;
  const decide = (status: "approved" | "rejected" | "suspended") => review.mutate({ applicationId, status, reviewNote: note.trim() || undefined });

  return <div className="review-detail">
    <dl>
      <dt>Full name</dt><dd>{app.legalName}</dd>
      <dt>Phone</dt><dd>{app.phone}</dd>
      <dt>Email</dt><dd>{app.email}</dd>
      <dt>Trading name</dt><dd>{app.businessName}</dd>
      <dt>Business</dt><dd>{app.craftSummary}</dd>
      {profile ? <>
        <dt>Registration</dt><dd>{profile.registrationStatus === "registered" ? `CAC registered · ${profile.cacNumber}` : "Not registered (informal)"}</dd>
        <dt>Location</dt><dd>{profile.workshopAddress}, {app.city}, {profile.state}</dd>
        <dt>Specialisation</dt><dd>{profile.specialisation} · {profile.yearsExperience} years</dd>
        <dt>Production methods</dt><dd>{profile.productionMethods}</dd>
        <dt>Links</dt><dd>{profile.socialLinks.length ? profile.socialLinks.map(link => <a key={link} href={link} target="_blank" rel="noopener noreferrer nofollow" style={{ display: "block" }}>{link}</a>) : "None"}</dd>
        <dt>Submitted</dt><dd>{profile.submittedAt ? formatDate(profile.submittedAt) : "Not yet submitted"}</dd>
      </> : <><dt>Verification file</dt><dd>None. This is a legacy one-click request; the applicant must complete the application before approval.</dd></>}
      <dt>Seller agreement</dt><dd>{agreements.length ? agreements.map(a => `${a.title} v${a.version}, accepted ${formatDate(a.acceptedAt)}`).join("\n") : "Not accepted"}</dd>
    </dl>
    <div><h4>Evidence ({evidence.length})</h4>
      {evidence.length ? <div className="review-evidence">{evidence.map(item => <a key={item.id} href={item.url} target="_blank" rel="noopener noreferrer"><img src={item.url} alt={`${item.kind} evidence`} loading="lazy" /><span>{item.kind}</span></a>)}</div>
        : <p className="portal-note">No files uploaded.</p>}
      <p className="portal-note">Links expire after 10 minutes. Opening this application is recorded in the audit log.</p></div>
    <div><h4>History</h4><ol>{history.map((event, index) => <li key={index}>{formatDate(event.createdAt)} · {eventLabels[event.eventType] ?? event.eventType}
      {event.eventType === "seller_application_status_changed" && event.metadata ? ` (${String(event.metadata.from)} → ${String(event.metadata.to)})` : ""}
      {event.eventType === "artisan_info_requested" && event.metadata?.note ? `: "${String(event.metadata.note)}"` : ""}
      {event.actorEmail ? ` · ${event.actorEmail}` : ""}</li>)}</ol></div>
    {(stage === "in_review" || app.status === "approved" || app.status === "suspended") && <div>
      <h4>Decision</h4>
      <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={1000} placeholder="Reason or note to the applicant (required to decline, suspend or request information)" aria-label="Decision note" />
      <div className="portal-row-actions" style={{ marginTop: 10 }}>
        {stage === "in_review" && <>
          <button className="button button--dark" type="button" disabled={busy} onClick={() => decide("approved")}><BadgeCheck size={15} /> Approve</button>
          <button className="button button--outline" type="button" disabled={busy || note.trim().length < 10} onClick={() => requestInfo.mutate({ applicationId, note: note.trim() })}>Request more information</button>
          <button className="button button--outline admin-products-danger" type="button" disabled={busy || note.trim().length < 5} onClick={() => decide("rejected")}>Decline</button>
        </>}
        {app.status === "approved" && <button className="button button--outline admin-products-danger" type="button" disabled={busy || note.trim().length < 5} onClick={() => decide("suspended")}>Suspend</button>}
        {app.status === "suspended" && <button className="button button--dark" type="button" disabled={busy} onClick={() => decide("approved")}>Reinstate</button>}
      </div>
    </div>}
    {(review.error || requestInfo.error) && <p className="portal-error" role="alert">{review.error?.message ?? requestInfo.error?.message}</p>}
  </div>;
}
