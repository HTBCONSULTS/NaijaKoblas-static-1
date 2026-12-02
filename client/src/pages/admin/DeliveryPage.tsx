import { useState, type FormEvent } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { NIGERIAN_STATES } from "@shared/const";
import { trpc } from "@/lib/trpc";
import { money } from "@/store";

type Zone = inferRouterOutputs<AppRouter>["admin"]["delivery"]["zones"][number];

/** Delivery regions and rates (LOG-02/03) and overdue fulfilment (US-LOG-06). */
export function AdminDeliveryPage() {
  const zones = trpc.admin.delivery.zones.useQuery(undefined, { retry: false });
  const overdue = trpc.admin.delivery.overdue.useQuery(undefined, { retry: false });
  const [editing, setEditing] = useState<Zone | "new" | null>(null);
  return <section className="admin-workspace-section artisan-apply">
    <div className="section-heading"><div><span className="eyebrow">Delivery and logistics</span><h2>Delivery zones and rates</h2>
      <p>Customers pick their state at checkout and see the zone's price and timing before paying. The rate is charged once per artisan in the order, since each ships separately. States not in an active zone can't check out. Until the first zone is added, the old flat rates (₦2,500 standard, free over ₦50,000; ₦7,500 express) still apply.</p></div></div>
    {zones.isLoading ? <p className="portal-loading-copy">Loading…</p> : zones.error ? <p className="portal-error">Zones are unavailable.</p> : <>
      <div className="portal-list">{(zones.data ?? []).map(zone => <article className="portal-row" key={zone.id}><div>
        <span className={`status-label status-label--${zone.isActive ? "approved" : "suspended"}`}>{zone.isActive ? "active" : "off"}</span>
        <h3>{zone.name}</h3>
        <p>Standard {money(zone.standardKobo / 100)} ({zone.standardEstimate}) · Express {zone.expressKobo === null ? "not offered" : `${money(zone.expressKobo / 100)} (${zone.expressEstimate ?? "—"})`}</p>
        <small>{zone.states.join(", ")}</small></div>
        <div className="portal-row-actions"><button className="button button--outline" type="button" onClick={() => setEditing(zone)}>Edit</button></div></article>)}</div>
      {!editing && <button className="button button--dark" type="button" onClick={() => setEditing("new")} style={{ marginTop: 14 }}>Add a zone</button>}
      {editing && <ZoneForm zone={editing === "new" ? null : editing} usedStates={(zones.data ?? []).filter(zone => zone.isActive && (editing === "new" || zone.id !== editing.id)).flatMap(zone => zone.states)} onDone={() => { setEditing(null); void zones.refetch(); }} />}
    </>}

    <h3 style={{ marginTop: 36 }}>Overdue orders</h3>
    {overdue.isLoading ? <p className="portal-loading-copy">Checking…</p> : overdue.error ? <p className="portal-error">The overdue check failed.</p> : <>
      <p className="portal-note">Targets: shipped within {overdue.data!.dispatchDays} days of payment, delivered within {overdue.data!.deliveryDays} days of shipping.</p>
      {overdue.data!.lines.length ? <div className="portal-list">{overdue.data!.lines.map((line, index) => <article className="portal-row" key={index}><div>
        <span className="status-label status-label--rejected">overdue</span><h3>{line.item} · {line.store}</h3>
        <p>Order {line.orderReference} · {line.reason}</p><small>Customer {line.customer} · {line.phone}</small></div></article>)}</div>
        : <p className="form-success">No overdue orders.</p>}
    </>}
  </section>;
}

function ZoneForm({ zone, usedStates, onDone }: { zone: Zone | null; usedStates: string[]; onDone: () => void }) {
  const [states, setStates] = useState<string[]>(zone?.states ?? []);
  const [express, setExpress] = useState(zone ? zone.expressKobo !== null : true);
  const save = trpc.admin.delivery.saveZone.useMutation({ onSuccess: onDone });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      id: zone?.id,
      name: String(form.get("name") ?? ""),
      states: states as (typeof NIGERIAN_STATES)[number][],
      standardNaira: Number(form.get("standard")),
      expressNaira: express ? Number(form.get("express")) : null,
      standardEstimate: String(form.get("standardEstimate") ?? ""),
      expressEstimate: express ? String(form.get("expressEstimate") ?? "") : null,
      isActive: form.get("isActive") === "on",
    });
  };
  return <form className="form-grid review-detail" onSubmit={submit} style={{ marginTop: 14 }}>
    <label className="form-field"><span>Zone name</span><input name="name" required defaultValue={zone?.name} placeholder="e.g. Lagos" /></label>
    <label className="artisan-agree" style={{ alignSelf: "end" }}><input type="checkbox" name="isActive" defaultChecked={zone?.isActive ?? true} /> Active</label>
    <label className="form-field"><span>Standard price (₦)</span><input name="standard" type="number" min={0} step={1} required defaultValue={zone ? zone.standardKobo / 100 : ""} /></label>
    <label className="form-field"><span>Standard timing</span><input name="standardEstimate" required defaultValue={zone?.standardEstimate} placeholder="e.g. 2–4 working days" /></label>
    <label className="artisan-agree form-field--wide"><input type="checkbox" checked={express} onChange={event => setExpress(event.target.checked)} /> Offer express delivery in this zone</label>
    {express && <><label className="form-field"><span>Express price (₦)</span><input name="express" type="number" min={0} step={1} required defaultValue={zone?.expressKobo != null ? zone.expressKobo / 100 : ""} /></label>
      <label className="form-field"><span>Express timing</span><input name="expressEstimate" required defaultValue={zone?.expressEstimate ?? ""} placeholder="e.g. Next working day" /></label></>}
    <fieldset className="form-field--wide"><span className="portal-note">States in this zone (greyed states are already in another active zone)</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginTop: 8 }}>{NIGERIAN_STATES.map(name => {
        const taken = usedStates.includes(name);
        return <label key={name} className="artisan-agree" style={{ marginTop: 0, opacity: taken ? 0.45 : 1 }}><input type="checkbox" disabled={taken} checked={states.includes(name)}
          onChange={event => setStates(current => event.target.checked ? [...current, name] : current.filter(item => item !== name))} /> {name}</label>;
      })}</div></fieldset>
    <div className="form-field--wide"><button className="button button--dark" type="submit" disabled={save.isPending || !states.length}>{save.isPending ? "Saving…" : "Save zone"}</button> <button className="button button--outline" type="button" onClick={onDone}>Cancel</button>
      {save.error && <p className="portal-error" role="alert">{save.error.message}</p>}</div>
  </form>;
}
