import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { ArrowRight, BadgeCheck, Camera, FileText, Trash2 } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { useAuthRuntime } from "@/_core/auth-runtime";
import { NIGERIAN_STATES } from "@shared/const";

const stageCopy = {
  draft: ["Draft", "Complete your details, add photos of your work, accept the seller agreement and submit."],
  in_review: ["In review", "Your application is with our reviewers. We'll notify you of their decision."],
  info_requested: ["More information needed", "Our reviewers asked for more information. Update your application and submit it again."],
  approved: ["Approved", "You're a verified NaijaKoblas seller."],
  rejected: ["Not approved", "This application was not approved. Contact hello@naijakoblas.com if you have questions."],
  suspended: ["Paused", "Seller access is paused. Contact NaijaKoblas support to request reinstatement."],
} as const;

const evidenceKinds = [
  { kind: "portfolio", label: "Your work", hint: "Finished products you have made (at least one required)." },
  { kind: "workshop", label: "Your workshop", hint: "Where and how you make your products." },
  { kind: "identity", label: "Identity document", hint: "A government ID. Only NaijaKoblas reviewers can see this." },
] as const;

export function ArtisanApplicationPage() {
  const auth = trpc.auth.me.useQuery(undefined, { retry: false });
  const data = trpc.artisan.myApplication.useQuery(undefined, { enabled: Boolean(auth.data), retry: false });
  if (auth.isLoading || (auth.data && data.isLoading)) return <main><section className="portal-shell container-wide"><p>Loading your application…</p></section></main>;
  if (!auth.data) {
    return <main><section className="portal-shell container-wide artisan-apply"><div className="portal-header"><div><span className="eyebrow">Sell on NaijaKoblas</span><h1>Apply as an artisan.</h1><p>Sign in or create an account to start your application.</p></div></div><Link href="/login?returnTo=%2Fseller%2Fapply" className="button button--dark">Sign in to apply <ArrowRight size={17} /></Link></section></main>;
  }
  if (data.error || !data.data) return <main><section className="portal-shell container-wide"><p className="portal-error">Your application could not be loaded. Please refresh and try again.</p></section></main>;
  return <ApplicationForm state={data.data} refresh={() => void data.refetch()} />;
}

type State = inferRouterOutputs<AppRouter>["artisan"]["myApplication"];

function ApplicationForm({ state, refresh }: { state: State; refresh: () => void }) {
  const { application: app, profile, editable, agreement } = state;
  const [registration, setRegistration] = useState<"registered" | "informal">((profile?.registrationStatus as "registered" | "informal") ?? "informal");
  const [agreed, setAgreed] = useState(Boolean(state.agreementAcceptedAt));
  const [notice, setNotice] = useState<string | null>(null);
  const save = trpc.artisan.saveApplication.useMutation({ onSuccess: result => { setNotice(`Details saved. Your reference is ${result.reference}.`); refresh(); } });
  const submit = trpc.artisan.submitApplication.useMutation({ onSuccess: result => { setNotice(`Application ${result.reference} submitted for review.`); refresh(); } });
  const stage = state.stage ?? "draft";
  const [stageLabel, stageText] = stageCopy[stage];

  const onSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    save.mutate({
      legalName: text("legalName"),
      phone: text("phone"),
      businessName: text("businessName"),
      craftSummary: text("craftSummary"),
      city: text("city"),
      registrationStatus: registration,
      cacNumber: registration === "registered" ? text("cacNumber") || null : null,
      state: text("state") as (typeof NIGERIAN_STATES)[number],
      workshopAddress: text("workshopAddress"),
      specialisation: text("specialisation"),
      yearsExperience: Number(text("yearsExperience") || 0),
      productionMethods: text("productionMethods"),
      socialLinks: text("socialLinks").split(/\s+/).filter(Boolean),
    });
  };

  return <main><section className="portal-shell container-wide artisan-apply">
    <div className="portal-header"><div><span className="eyebrow">Artisan verification{state.reference ? ` · ${state.reference}` : ""}</span><h1>Apply to sell on NaijaKoblas.</h1><p>Every seller is reviewed by our team so customers can trust who made what they buy.</p></div><span className={`status-label status-label--${stage === "in_review" || stage === "info_requested" || stage === "draft" ? "pending" : stage}`}>{stageLabel}</span></div>
    <p className="portal-callout"><BadgeCheck size={20} /><span>{stageText}</span></p>
    {stage === "info_requested" && profile?.infoRequestNote && <p className="portal-callout artisan-apply__request"><FileText size={20} /><span><strong>What our reviewers need:</strong> {profile.infoRequestNote}</span></p>}
    {stage === "approved" && <Link href="/seller" className="button button--dark">Open seller workspace <ArrowRight size={17} /></Link>}

    <form onSubmit={onSave} className="form-section">
      <h2>1. About you and your business</h2>
      <fieldset disabled={!editable || save.isPending} className="form-grid">
        <Field name="legalName" label="Full name" defaultValue={app?.legalName === "Not provided" ? "" : app?.legalName} />
        <Field name="phone" label="Phone number" type="tel" defaultValue={app?.phone === "Not provided" ? "" : app?.phone} placeholder="+234 800 000 0000" />
        <Field name="businessName" label="Trading name" defaultValue={app?.businessName} />
        <Field name="specialisation" label="Specialisation" defaultValue={profile?.specialisation} placeholder="e.g. hand-stitched leather bags" />
        <label className="form-field form-field--wide"><span>Business description</span><textarea name="craftSummary" required minLength={30} maxLength={2000} rows={4} defaultValue={profile ? app?.craftSummary : ""} /></label>
        <label className="form-field"><span>Business registration</span><select value={registration} onChange={event => setRegistration(event.target.value as typeof registration)}><option value="informal">Not registered (informal artisan)</option><option value="registered">Registered with CAC</option></select></label>
        {registration === "registered" ? <Field name="cacNumber" label="CAC registration number" defaultValue={profile?.cacNumber ?? ""} /> : <span className="portal-note">Informal artisans are welcome; CAC registration is not required to apply.</span>}
        <label className="form-field"><span>State</span><select name="state" required defaultValue={profile?.state ?? ""}><option value="" disabled>Choose a state</option>{NIGERIAN_STATES.map(name => <option key={name}>{name}</option>)}</select></label>
        <Field name="city" label="City or town" defaultValue={app?.city === "Nigeria" ? "" : app?.city} />
        <Field name="workshopAddress" label="Workshop address" wide defaultValue={profile?.workshopAddress} />
        <Field name="yearsExperience" label="Years of experience" type="number" defaultValue={profile ? String(profile.yearsExperience) : ""} />
        <label className="form-field form-field--wide"><span>How you make your products</span><textarea name="productionMethods" required minLength={20} maxLength={2000} rows={3} defaultValue={profile?.productionMethods} placeholder="Materials, tools and techniques you use" /></label>
        <label className="form-field form-field--wide"><span>Social or portfolio links (optional, one per line)</span><textarea name="socialLinks" rows={2} defaultValue={profile?.socialLinks.join("\n")} placeholder="https://instagram.com/yourbrand" /></label>
      </fieldset>
      {editable && <button className="button button--dark" type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : profile ? "Save changes" : "Save and continue"}</button>}
      {save.error && <p className="portal-error" role="alert">{save.error.message}</p>}
    </form>

    {app && <section className="form-section">
      <h2>2. Photos and documents</h2>
      <p className="portal-note">JPEG, PNG or WebP, up to 8 MB each, at most 12 files. Files are stored privately and shown only to you and NaijaKoblas reviewers.</p>
      <div className="artisan-evidence">{evidenceKinds.map(group => <EvidenceGroup key={group.kind} {...group} editable={editable} items={state.evidence.filter(item => item.kind === group.kind)} onChanged={refresh} />)}</div>
    </section>}

    {app && <section className="form-section">
      <h2>3. Seller agreement</h2>
      {agreement ? <>
        <details className="artisan-agreement"><summary>{agreement.title} (version {agreement.version})</summary><div>{agreement.body}</div></details>
        {state.agreementAcceptedAt && <p className="portal-note">You accepted this version on {new Date(state.agreementAcceptedAt).toLocaleDateString("en-GB")}.</p>}
        {editable && <label className="artisan-agree"><input type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} /> I have read and accept the {agreement.title}, version {agreement.version}.</label>}
      </> : <p className="portal-note">The seller agreement is being finalised. You can prepare your application now and submit it once the agreement is published.</p>}
    </section>}

    {app && editable && <section className="form-section">
      <h2>4. Submit for review</h2>
      {state.missing.length > 0 && <ul className="portal-note">{state.missing.map(item => <li key={item}>{item.replace("Read and accept the current seller agreement.", agreed ? "Submit to record your acceptance of the seller agreement." : item)}</li>)}</ul>}
      <button className="button button--dark" type="button"
        disabled={submit.isPending || !agreement || !agreed || state.missing.some(item => !item.includes("seller agreement"))}
        onClick={() => agreement && submit.mutate({ agreementVersionId: agreement.id })}>
        {submit.isPending ? "Submitting…" : stage === "info_requested" ? "Resubmit application" : "Submit application"} <ArrowRight size={17} />
      </button>
      {submit.error && <p className="portal-error" role="alert">{submit.error.message}</p>}
    </section>}
    {notice && <p className="form-success" role="status">{notice}</p>}
  </section></main>;
}

function Field({ name, label, type = "text", wide = false, defaultValue, placeholder }: { name: string; label: string; type?: string; wide?: boolean; defaultValue?: string | null; placeholder?: string }) {
  return <label className={`form-field${wide ? " form-field--wide" : ""}`}><span>{label}</span><input name={name} type={type} required defaultValue={defaultValue ?? ""} placeholder={placeholder} {...(type === "number" ? { min: 0, max: 80 } : {})} /></label>;
}

function EvidenceGroup({ kind, label, hint, items, editable, onChanged }: {
  kind: string; label: string; hint: string; editable: boolean; onChanged: () => void;
  items: State["evidence"];
}) {
  const runtime = useAuthRuntime();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = trpc.artisan.deleteEvidence.useMutation({ onSuccess: onChanged, onError: e => setError(e.message) });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      const token = await runtime.getToken?.();
      if (!token) throw new Error("Your secure session is not ready. Sign in again and retry.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, "") ?? "";
      for (const file of Array.from(files)) {
        const body = new FormData();
        body.append("image", file);
        const response = await fetch(`${apiBase}/api/uploads/artisan/evidence?kind=${kind}`, {
          method: "POST", credentials: "include", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, body,
        });
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        if (!response.ok) throw new Error(payload?.error ?? "The photo could not be uploaded.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The photo could not be uploaded.");
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  return <div className="artisan-evidence__group">
    <h3>{label}</h3><p className="portal-note">{hint}</p>
    <div className="artisan-evidence__items">
      {items.map(item => <figure key={item.id}><img src={item.url} alt={`${label} upload`} loading="lazy" />
        {editable && <button type="button" aria-label={`Remove this ${label.toLowerCase()} photo`} disabled={remove.isPending} onClick={() => remove.mutate({ evidenceId: item.id })}><Trash2 size={14} /></button>}</figure>)}
      {editable && <label className="artisan-evidence__add"><Camera size={18} /><span>{busy ? "Uploading…" : "Add photos"}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={event => { void upload(event.target.files); event.target.value = ""; }} /></label>}
    </div>
    {error && <p className="portal-error" role="alert">{error}</p>}
  </div>;
}
