import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";

const policyNames = {
  "seller-agreement": "Seller agreement",
  "customer-terms": "Customer terms and conditions",
  privacy: "Privacy notice",
  returns: "Returns and refunds",
  shipping: "Delivery and shipping",
  cookies: "Cookie policy",
  "prohibited-items": "Prohibited products",
} as const;
type PolicyKey = keyof typeof policyNames;

/** Publishing adds a new numbered version; earlier versions and who accepted them are kept. */
export function AdminPoliciesPage() {
  const versions = trpc.admin.policies.list.useQuery(undefined, { retry: false });
  const [policyKey, setPolicyKey] = useState<PolicyKey>("seller-agreement");
  const [confirming, setConfirming] = useState(false);
  const publish = trpc.admin.policies.publish.useMutation({ onSuccess: () => { setConfirming(false); void versions.refetch(); } });
  const current = versions.data?.find(version => version.policyKey === policyKey);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!confirming) { setConfirming(true); return; }
    const form = new FormData(event.currentTarget);
    publish.mutate({ policyKey, title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") });
  };

  return <section className="admin-workspace-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Marketplace policies</span><h2>Policies</h2>
      <p>Publish approved policy text here. Each publish creates a new version with its date and publisher; earlier versions are never changed, so every acceptance stays tied to the exact text that was agreed. The seller agreement is required before artisans can submit an application.</p></div></div>
    <form onSubmit={submit} className="form-grid" key={`${policyKey}-${current?.version ?? 0}`}>
      <label className="form-field"><span>Policy</span><select value={policyKey} onChange={event => { setPolicyKey(event.target.value as PolicyKey); setConfirming(false); }}>
        {Object.entries(policyNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      <label className="form-field"><span>Title</span><input name="title" required minLength={3} maxLength={180} defaultValue={current?.title ?? policyNames[policyKey]} /></label>
      <label className="form-field form-field--wide"><span>Policy text</span><textarea name="body" required minLength={50} rows={14} defaultValue={current?.body ?? ""} placeholder="Paste the approved policy text" /></label>
      <div className="form-field--wide">
        {confirming && <p className="portal-note" role="status">This publishes version {(current?.version ?? 0) + 1} of the {policyNames[policyKey].toLowerCase()} and takes effect immediately. Click again to confirm.</p>}
        <button className="button button--dark" type="submit" disabled={publish.isPending}>{publish.isPending ? "Publishing…" : confirming ? "Confirm and publish" : "Publish new version"}</button>
        {confirming && <button className="button button--outline" type="button" onClick={() => setConfirming(false)} style={{ marginLeft: 8 }}>Cancel</button>}
        {publish.error && <p className="portal-error" role="alert">{publish.error.message}</p>}
      </div>
    </form>
    <h3 style={{ marginTop: 32 }}>Version history</h3>
    {versions.isLoading ? <p className="portal-loading-copy">Loading…</p> : versions.error ? <p className="portal-error">Policies are temporarily unavailable.</p>
      : versions.data?.length ? <div className="portal-list">{versions.data.map(version => <article className="portal-row" key={version.id}><div>
        <h3>{policyNames[version.policyKey as PolicyKey] ?? version.policyKey} · v{version.version}</h3>
        <p>{version.title} · effective {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(version.effectiveAt))}{version.publishedBy ? ` · published by ${version.publishedBy}` : ""}</p>
      </div></article>)}</div>
      : <p className="portal-note">No policies published yet.</p>}
  </section>;
}
